import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let currentSearch = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/form-submissions",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

import { EnquiriesPageClient } from "@/components/enquiries/enquiries-page-client";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  currentSearch = "";
});

describe("EnquiriesPageClient date range (D196)", () => {
  it("sends the Received from/to days as picked; the API reads them in the organisation's time zone", async () => {
    currentSearch = "receivedFrom=2026-12-03&receivedTo=2026-12-03";
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse({ data: [], meta: { page: 1, pageSize: 25, total: 0 } })));
    vi.stubGlobal("fetch", fetchMock);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <EnquiriesPageClient />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const urls = fetchMock.mock.calls.map((call) => String((call as unknown[])[0]));
    const list = urls.find((url) => url.includes("/api/v1/enquiries?"))!;
    expect(list).toContain("receivedFrom=2026-12-03");
    expect(list).toContain("receivedTo=2026-12-03");
    expect(list).not.toMatch(/received(From|To)=2026-12-0\dT/);
    expect((screen.getByLabelText("Received from") as HTMLInputElement).value).toBe("2026-12-03");
    expect((screen.getByLabelText("Received to") as HTMLInputElement).value).toBe("2026-12-03");
  });
});
