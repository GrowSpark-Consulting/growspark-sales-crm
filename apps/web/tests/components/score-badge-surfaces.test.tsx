import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/today",
  useSearchParams: () => new URLSearchParams(""),
}));

import { GlobalSearch, SEARCH_DEBOUNCE_MS } from "@/components/search/global-search";
import { TodayPageClient } from "@/components/workspace/today-page-client";
import { jsonResponse, renderWithClient, stubFetch } from "./lead-score-fixtures";

/** D125: the ScoreBadge on search results and Today's new leads, from data already in those responses. */

const SCORE = { value: 81, band: "HOT", scoreBand: "HOT", overridden: false, reasons: [] };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ScoreBadge on other surfaces", () => {
  it("global search: lead results show a static badge from the search response itself", async () => {
    const calls = stubFetch({
      extra: (url) =>
        url.includes("/api/v1/search")
          ? jsonResponse(200, {
              data: {
                query: "asha",
                groups: [{ type: "lead", label: "Leads", results: [{ id: "l1", title: "Asha Rao", subtitle: "", href: "/leads/l1", score: SCORE }], hasMore: false, seeAllHref: "/leads?q=asha" }],
              },
            })
          : undefined,
    });
    renderWithClient(<GlobalSearch />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "asha" } });
    fireEvent.focus(input);
    await act(async () => new Promise((resolve) => setTimeout(resolve, SEARCH_DEBOUNCE_MS + 50)));
    const badge = await screen.findByRole("img", { name: "Lead score 81 out of 100, Hot" });
    expect(badge.getAttribute("tabindex")).toBeNull();
    // No per-row request: only search, auth/me and AI status were fetched.
    expect(calls.every((c) => /\/search|\/auth\/me|\/ai\/status/.test(c.url))).toBe(true);
  });

  it("Today: new lead items show the badge", async () => {
    const empty = { items: [], total: 0 };
    stubFetch({
      leads: [], // the Hot leads card (D131) shares the page; keep it empty here
      extra: (url) =>
        url.includes("/api/v1/today")
          ? jsonResponse(200, {
              data: {
                tasksDueToday: empty, overdueTasks: empty, meetings: empty, closingDeals: empty, dealsWithoutActivity: empty, recentlyUpdatedDeals: empty,
                newLeads: { items: [{ id: "l1", title: "Asha Rao", href: "/leads/l1", type: "LEAD", recordType: "leads", recordId: "l1", score: SCORE }], total: 1 },
              },
            })
          : undefined,
    });
    renderWithClient(<TodayPageClient />);
    await waitFor(() => expect(screen.getByText("Asha Rao")).toBeTruthy());
    expect(await screen.findByRole("img", { name: "Lead score 81 out of 100, Hot" })).toBeTruthy();
  });
});
