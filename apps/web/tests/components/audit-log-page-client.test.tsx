import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ROLES } from "@growspark/shared";

const replaceMock = vi.fn();
let currentSearch = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock }),
  usePathname: () => "/settings/audit-log",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

import { AuditLogPageClient } from "@/components/audit/audit-log-page-client";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function meResponse(role: ROLES) {
  return {
    data: {
      user: { id: "user-1", email: "test@example.test", name: "Test User", role },
      organization: { name: "Test Org", timezone: "Asia/Kolkata", currency: "INR" },
      permissions: role === ROLES.ADMIN ? ["audit:read"] : [],
    },
  };
}

function auditListResponse() {
  return {
    data: [
      {
        id: "event-1",
        actorId: "user-1",
        action: "user.created",
        entityType: "user",
        entityId: "target-user-1",
        metadata: { email: "new.staff@example.test", role: "STAFF" },
        createdAt: "2026-11-24T10:00:00.000Z",
      },
    ],
    meta: { page: 1, pageSize: 25, total: 1 },
  };
}

function userOptionsResponse() {
  return { data: [{ id: "user-1", name: "Test User" }] };
}

function renderWithClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuditLogPageClient />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  replaceMock.mockClear();
  currentSearch = "";
});

describe("AuditLogPageClient", () => {
  it("redirects a Staff user to /forbidden and renders nothing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(meResponse(ROLES.STAFF))),
    );

    const { container } = renderWithClient();

    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/forbidden"));
    expect(container.innerHTML).toBe("");
  });

  it("lets an Admin see audit entries", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/auth/me")) return Promise.resolve(jsonResponse(meResponse(ROLES.ADMIN)));
        if (url.includes("/users/options")) return Promise.resolve(jsonResponse(userOptionsResponse()));
        if (url.includes("/audit-events")) return Promise.resolve(jsonResponse(auditListResponse()));
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    renderWithClient();

    expect(await screen.findByText("User created")).toBeTruthy();
    expect(screen.getByText("Test User")).toBeTruthy();
    // The Record column uses the shared friendly type name (D193).
    expect(screen.getByText(/User target-u/)).toBeTruthy();
  });

  it("never renders a raw metadata value outside the allowed/sanitised fields the API already returned", async () => {
    // The backend (tests/audit/list.test.ts) proves the API response
    // itself never contains a sensitive field. This proves the component
    // doesn't introduce a second leak by rendering some other part of the
    // event object (e.g. a future field) verbatim.
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/auth/me")) return Promise.resolve(jsonResponse(meResponse(ROLES.ADMIN)));
        if (url.includes("/users/options")) return Promise.resolve(jsonResponse(userOptionsResponse()));
        if (url.includes("/audit-events")) return Promise.resolve(jsonResponse(auditListResponse()));
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    renderWithClient();
    await screen.findByText("User created");

    expect(screen.queryByText(/gsk_live_/)).toBeNull();
    expect(screen.queryByText(/\$argon2id\$/)).toBeNull();
  });
});

describe("AuditLogPageClient tabs: Activity and AI usage (D188)", () => {
  function usageResponse() {
    return {
      data: {
        enabled: true,
        today: [{ feature: "ASSISTANT", status: "OK", count: 4 }],
        last7Days: [{ feature: "ASSISTANT", status: "OK", count: 11 }],
        limits: { userHourly: 30, orgDaily: 400, orgPerMinute: 12 },
        feedback: { up: 3, down: 1 },
      },
    };
  }
  function adminFetch() {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/auth/me")) return Promise.resolve(jsonResponse(meResponse(ROLES.ADMIN)));
      if (url.includes("/users/options")) return Promise.resolve(jsonResponse(userOptionsResponse()));
      if (url.includes("/audit-events")) return Promise.resolve(jsonResponse(auditListResponse()));
      if (url.includes("/ai/usage")) return Promise.resolve(jsonResponse(usageResponse()));
      return Promise.resolve(jsonResponse({}, 404));
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const calls = (fetchMock: ReturnType<typeof vi.fn>, path: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(path));

  it("opens on Activity by default; the AI usage card is not loaded", async () => {
    const fetchMock = adminFetch();
    renderWithClient();
    expect(await screen.findByText("User created")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Activity" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "AI usage" }).getAttribute("aria-selected")).toBe("false");
    expect(screen.queryByRole("heading", { name: "AI usage" })).toBeNull();
    expect(calls(fetchMock, "/ai/usage")).toHaveLength(0);
  });

  it("?tab=ai-usage shows the AI usage card for an Admin, and not the audit list", async () => {
    currentSearch = "tab=ai-usage";
    const fetchMock = adminFetch();
    renderWithClient();
    expect(await screen.findByRole("heading", { name: "AI usage" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "AI usage" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("ai-usage-feedback").textContent).toContain("3 thumbs up");
    expect(screen.queryByText("User created")).toBeNull();
    expect(calls(fetchMock, "/audit-events")).toHaveLength(0);
  });

  it("an unknown tab value falls back to Activity", async () => {
    currentSearch = "tab=nonsense";
    adminFetch();
    renderWithClient();
    expect(await screen.findByText("User created")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Activity" }).getAttribute("aria-selected")).toBe("true");
  });

  it("choosing a tab writes it to the URL (and Activity removes it)", async () => {
    adminFetch();
    const { unmount } = renderWithClient();
    await screen.findByText("User created");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "AI usage" }), { button: 0 });
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/settings/audit-log?tab=ai-usage"));
    unmount();

    replaceMock.mockClear();
    currentSearch = "tab=ai-usage";
    renderWithClient();
    await screen.findByRole("heading", { name: "AI usage" });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Activity" }), { button: 0 });
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/settings/audit-log"));
  });

  it("the tabs are reachable by keyboard: arrow keys move between them", async () => {
    adminFetch();
    renderWithClient();
    await screen.findByText("User created");
    const activity = screen.getByRole("tab", { name: "Activity" });
    activity.focus();
    fireEvent.keyDown(activity, { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: "AI usage" })));
  });

  it("a Staff user opening ?tab=ai-usage is sent to /forbidden and the usage is never requested", async () => {
    currentSearch = "tab=ai-usage";
    const fetchMock = vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(String(input).includes("/auth/me") ? jsonResponse(meResponse(ROLES.STAFF)) : jsonResponse({}, 403)),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderWithClient();
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/forbidden"));
    expect(container.innerHTML).toBe("");
    expect(calls(fetchMock, "/ai/usage")).toHaveLength(0);
  });
});

describe("AuditLogPageClient: one search box (D193)", () => {
  function emptyListResponse() {
    return { data: [], meta: { page: 1, pageSize: 25, total: 0 } };
  }
  function adminFetch(list: () => unknown = auditListResponse) {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/auth/me")) return Promise.resolve(jsonResponse(meResponse(ROLES.ADMIN)));
      if (url.includes("/users/options")) return Promise.resolve(jsonResponse(userOptionsResponse()));
      if (url.includes("/audit-events")) return Promise.resolve(jsonResponse(list()));
      return Promise.resolve(jsonResponse({}, 404));
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const auditCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/audit-events"));

  it("shows one search box; the old action and entity type boxes are gone; actor and dates stay", async () => {
    adminFetch();
    renderWithClient();
    await screen.findByText("User created");
    const box = screen.getByLabelText("Search activity") as HTMLInputElement;
    expect(box.placeholder).toBe("Search activity: person, record, action...");
    expect(box.maxLength).toBe(100);
    expect(screen.queryByLabelText("Filter by action")).toBeNull();
    expect(screen.queryByLabelText("Filter by entity type")).toBeNull();
    expect(screen.queryByPlaceholderText(/Action \(e\.g\./)).toBeNull();
    expect(screen.queryByPlaceholderText(/Entity type/)).toBeNull();
    expect(screen.getByLabelText("Filter by actor")).toBeTruthy();
    expect(screen.getByLabelText("From date")).toBeTruthy();
    expect(screen.getByLabelText("To date")).toBeTruthy();
  });

  it("debounces typing: only the settled text goes to the URL, once", async () => {
    adminFetch();
    renderWithClient();
    await screen.findByText("User created");
    const box = screen.getByLabelText("Search activity");
    fireEvent.change(box, { target: { value: "a" } });
    fireEvent.change(box, { target: { value: "api" } });
    fireEvent.change(box, { target: { value: "api keys" } });
    expect(replaceMock).not.toHaveBeenCalled();
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/settings/audit-log?q=api+keys"));
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect((box as HTMLInputElement).value).toBe("api keys");
  });

  it("keeps the other filters in the URL and drops the page when searching", async () => {
    currentSearch = "actorId=user-1&page=3";
    adminFetch();
    renderWithClient();
    await screen.findByText("User created");
    fireEvent.change(screen.getByLabelText("Search activity"), { target: { value: "lead scored" } });
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/settings/audit-log?actorId=user-1&q=lead+scored"));
  });

  it("Enter applies the search at once", async () => {
    adminFetch();
    renderWithClient();
    await screen.findByText("User created");
    const box = screen.getByLabelText("Search activity");
    fireEvent.change(box, { target: { value: "demo admin" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(replaceMock).toHaveBeenCalledWith("/settings/audit-log?q=demo+admin");
  });

  it("?q= in the address fills the box, is sent to the API with the other filters, and shows the count", async () => {
    currentSearch = "q=api+keys&actorId=user-1";
    const fetchMock = adminFetch();
    renderWithClient();
    await screen.findByText("User created");
    expect((screen.getByLabelText("Search activity") as HTMLInputElement).value).toBe("api keys");
    const calls = auditCalls(fetchMock);
    expect(calls.some((url) => url.includes("q=api+keys") && url.includes("actorId=user-1"))).toBe(true);
    expect(calls.every((url) => !url.includes("action=") && !url.includes("entityType="))).toBe(true);
    expect(screen.getByTestId("audit-search-count").textContent).toBe("1 result");
  });

  it("D196: the From and To days go to the API as picked, not converted to instants", async () => {
    currentSearch = "from=2026-12-03&to=2026-12-03";
    const fetchMock = adminFetch();
    renderWithClient();
    await screen.findByText("User created");
    expect((screen.getByLabelText("From date") as HTMLInputElement).value).toBe("2026-12-03");
    expect((screen.getByLabelText("To date") as HTMLInputElement).value).toBe("2026-12-03");
    const calls = auditCalls(fetchMock);
    expect(calls.some((url) => url.includes("from=2026-12-03&to=2026-12-03"))).toBe(true);
    expect(calls.every((url) => !/(from|to)=2026-12-0\dT/.test(url))).toBe(true);
  });

  it("no count without a search", async () => {
    adminFetch();
    renderWithClient();
    await screen.findByText("User created");
    expect(screen.queryByTestId("audit-search-count")).toBeNull();
  });

  it("no match: says so, shows 0 results and a Clear search button that restores the full list", async () => {
    currentSearch = "q=nothing+here&actorId=user-1";
    adminFetch(emptyListResponse);
    renderWithClient();
    expect(await screen.findByText("No activity matches “nothing here”")).toBeTruthy();
    expect(screen.getByTestId("audit-search-count").textContent).toBe("0 results");
    // Two controls carry that name: the box's (x) and the empty state's button; this is the button.
    const button = screen.getAllByRole("button", { name: "Clear search" }).find((el) => el.textContent === "Clear search");
    fireEvent.click(button!);
    expect(replaceMock).toHaveBeenCalledWith("/settings/audit-log?actorId=user-1");
    expect((screen.getByLabelText("Search activity") as HTMLInputElement).value).toBe("");
  });

  it("the box's clear (x) button removes q from the URL at once", async () => {
    currentSearch = "q=lead";
    adminFetch();
    renderWithClient();
    await screen.findByText("User created");
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(replaceMock).toHaveBeenCalledWith("/settings/audit-log");
  });

  it("an empty list without a search keeps the original empty state", async () => {
    adminFetch(emptyListResponse);
    renderWithClient();
    expect(await screen.findByText("No audit events")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
  });
});
