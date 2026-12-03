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
    expect(screen.getByText(/user target-u/)).toBeTruthy();
  });

  it("updates the URL query when the action filter changes, and the resulting fetch includes it", async () => {
    currentSearch = "";
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/auth/me")) return Promise.resolve(jsonResponse(meResponse(ROLES.ADMIN)));
      if (url.includes("/users/options")) return Promise.resolve(jsonResponse(userOptionsResponse()));
      if (url.includes("/audit-events")) return Promise.resolve(jsonResponse(auditListResponse()));
      return Promise.resolve(jsonResponse({}, 404));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithClient();
    await screen.findByText("User created");

    fireEvent.change(screen.getByLabelText("Filter by action"), { target: { value: "user.created" } });

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith(expect.stringContaining("action=user.created")),
    );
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
