import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

const replaceMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn() }),
  usePathname: () => "/leads",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { BatchScoreDialog, chunk } from "@/components/ai/batch-score-dialog";
import { HotLeadsCard } from "@/components/ai/hot-leads-card";
import { LeadQualityPanel } from "@/components/ai/lead-quality-panel";
import { LeadsPageClient } from "@/components/leads/leads-page-client";
import { AI_SCORE, jsonResponse, leadFixture, renderWithClient, stubFetch } from "./lead-score-fixtures";
import { DRAFT_COPY } from "@/lib/draft-presentation";

/** Part C (D124, D129, D131): batch dialog, Today card, Reports lead quality panel. */

const result = (leadId: string, name: string, previousScore: number | null, score: number, band: "HOT" | "WARM" | "COLD", method: "AI" | "RULES_ONLY" = "AI") => ({
  leadId,
  name,
  previousScore,
  score,
  band,
  method,
});
const batch = (data: Record<string, unknown>) =>
  jsonResponse(200, { data: { scored: 0, rulesOnly: 0, skipped: 0, stoppedByLimit: false, remaining: 0, results: [], ...data } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("chunk", () => {
  it("splits into consecutive groups", () => {
    expect(chunk([1, 2, 3, 4, 5, 6, 7], 5)).toEqual([[1, 2, 3, 4, 5], [6, 7]]);
    expect(chunk([], 5)).toEqual([]);
  });
});

describe("BatchScoreDialog", () => {
  it("selected leads: runs in steps of five with real progress, then shows counts per band, a distribution bar and old -> new", async () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g"];
    const calls = stubFetch({
      batchReplies: [
        batch({ scored: 5, rulesOnly: 1, results: [result("a", "Asha Rao", 20, 76, "HOT"), result("b", "Ravi", null, 55, "WARM", "RULES_ONLY"), result("c", "C", null, 30, "COLD"), result("d", "D", null, 72, "HOT"), result("e", "E", null, 45, "WARM")] }),
        batch({ scored: 1, skipped: 1, results: [result("f", "F", 60, 64, "WARM")] }),
      ],
    });
    renderWithClient(<BatchScoreDialog target={{ kind: "selected", ids }} onClose={() => {}} />);

    const results = await screen.findByTestId("batch-results");
    const batchCalls = calls.filter((c) => c.url.endsWith("/ai/leads/score-batch")).map((c) => c.body);
    expect(batchCalls).toEqual([{ leadIds: ["a", "b", "c", "d", "e"] }, { leadIds: ["f", "g"] }]);
    const progress = screen.getByRole("progressbar", { name: "Scoring progress" });
    expect(progress.getAttribute("aria-valuenow")).toBe("7");
    expect(progress.getAttribute("aria-valuemax")).toBe("7");
    expect(within(results).getByRole("img", { name: "New scores by band: Hot 2, Warm 3, Cold 1" })).toBeTruthy();
    expect(results.textContent).toContain("6 scored, 1 rules only, 1 skipped");
    const rows = within(within(results).getByRole("list", { name: "New scores" })).getAllByRole("listitem");
    expect(rows).toHaveLength(6);
    expect(rows[0]!.textContent).toBe("Asha Rao2076Hot");
    expect(rows[1]!.textContent).toContain("Rules only");
    expect(within(rows[0]!).getByRole("link", { name: "Asha Rao" }).getAttribute("href")).toBe("/leads/a");
  });

  it("stopped by the limit: friendly note with how many are left, and Continue scores exactly those", async () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g"];
    const calls = stubFetch({
      batchReplies: [
        batch({ scored: 3, stoppedByLimit: true, remaining: 2, results: [result("a", "A", null, 70, "HOT"), result("b", "B", null, 50, "WARM"), result("c", "C", null, 20, "COLD")] }),
        batch({ scored: 4, results: [] }),
      ],
    });
    renderWithClient(<BatchScoreDialog target={{ kind: "selected", ids }} onClose={() => {}} />);
    const note = await screen.findByRole("status");
    expect(note.textContent).toContain("4 leads are left");
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/ai/leads/score-batch")).length).toBe(2));
    expect(calls.filter((c) => c.url.endsWith("/ai/leads/score-batch"))[1]!.body).toEqual({ leadIds: ["d", "e", "f", "g"] });
  });

  it("unscored: steps with mode 'unscored' and limit 5 up to 20, and stops when nothing is left", async () => {
    const calls = stubFetch({
      batchReplies: [batch({ scored: 5, results: [] }), batch({ scored: 2, results: [] }), batch({ scored: 0, results: [] })],
    });
    renderWithClient(<BatchScoreDialog target={{ kind: "unscored", total: 30 }} onClose={() => {}} />);
    await screen.findByTestId("batch-results");
    expect(calls.filter((c) => c.url.endsWith("/ai/leads/score-batch")).map((c) => c.body)).toEqual([
      { mode: "unscored", limit: 5 },
      { mode: "unscored", limit: 5 },
      { mode: "unscored", limit: 5 },
    ]);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuemax")).toBe("20");
  });

  it("an error is shown in plain words and the dialog can be closed", async () => {
    const onClose = vi.fn();
    stubFetch({ batchReplies: [jsonResponse(503, { error: { code: "AI_DISABLED", message: "AI features are turned off.", requestId: "r" } })] });
    renderWithClient(<BatchScoreDialog target={{ kind: "selected", ids: ["a"] }} onClose={onClose} />);
    expect(await screen.findByText("AI features are turned off.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("the leads list opens it for selected leads and for 'Score N unscored leads'", async () => {
    // Stale, so the D132 confirmation keeps it (an unchanged one would be skipped by default).
    const calls = stubFetch({
      leads: [leadFixture({ score: AI_SCORE, effectivePriority: "HOT", scoreStale: true })],
      batchReplies: [batch({ scored: 1, results: [result("lead-1", "Asha Rao", 76, 78, "HOT")] })],
    });
    renderWithClient(<LeadsPageClient />);
    fireEvent.click(await screen.findByLabelText("Select Asha Rao"));
    fireEvent.click(screen.getByRole("button", { name: /Score with AI \(1\)/ }));
    expect(await screen.findByRole("dialog", { name: /Score leads with AI/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Score 1 lead" }));
    await screen.findByTestId("batch-results");
    expect(calls.find((c) => c.url.endsWith("/ai/leads/score-batch"))?.body).toEqual({ leadIds: ["lead-1"] });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(await screen.findByRole("button", { name: "Score 4 unscored leads" }));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/ai/leads/score-batch")).at(-1)?.body).toEqual({ mode: "unscored", limit: 4 }));
  });
});

describe("Today: Hot leads needing attention", () => {
  const hot = leadFixture({ id: "h1", firstName: "Meera", lastName: "Iyer", score: AI_SCORE, effectivePriority: "HOT", companyName: "Iyer Textiles" });

  it("lists top Hot leads from the NEEDS_ATTENTION quick filter (one request), with a link and a Draft shortcut", async () => {
    const calls = stubFetch({ leads: [hot] });
    renderWithClient(<HotLeadsCard />);
    expect(await screen.findByRole("heading", { name: /Hot leads needing attention/ })).toBeTruthy();
    expect((await screen.findByRole("link", { name: "Meera Iyer" })).getAttribute("href")).toBe("/leads/h1");
    expect(screen.getByRole("img", { name: "Lead score 76 out of 100, Hot" })).toBeTruthy();
    const listCall = calls.find((c) => c.url.includes("/api/v1/leads?"))!.url;
    expect(listCall).toContain("quick=NEEDS_ATTENTION");
    expect(listCall).toContain("sort=aiScore%3Adesc");
    expect(listCall).toContain("pageSize=5");
    fireEvent.click(screen.getByRole("button", { name: "Draft message to Meera" }));
    expect(await screen.findByRole("dialog", { name: new RegExp(DRAFT_COPY.title) })).toBeTruthy();
  });

  it("'Mine' narrows to leads I own", async () => {
    const calls = stubFetch({ leads: [hot] });
    renderWithClient(<HotLeadsCard mineOnly />);
    await screen.findByRole("link", { name: "Meera Iyer" });
    expect(calls.find((c) => c.url.includes("/api/v1/leads?"))!.url).toContain("ownerId=u1");
  });

  it("an empty list says so", async () => {
    stubFetch({ leads: [] });
    renderWithClient(<HotLeadsCard />);
    expect(await screen.findByText(/No Hot leads are waiting/)).toBeTruthy();
  });

  it.each([
    ["AI is off", { enabled: false }],
    ["the user lacks ai:use", { permissions: ["leads:read"] }],
  ])("hidden (and no list request) when %s", async (_label, options) => {
    const calls = stubFetch({ ...options, leads: [hot] });
    renderWithClient(<HotLeadsCard />);
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("heading", { name: /Hot leads needing attention/ })).toBeNull();
    expect(calls.some((c) => c.url.includes("/api/v1/leads?"))).toBe(false);
  });
});

describe("Reports: Lead quality", () => {
  const params = { scope: "all" as const };
  const QUALITY = {
    range: { from: "2026-11-01", to: "2026-11-30" },
    scope: "all",
    rows: [
      { sourceId: "s1", sourceName: "Website", scored: 4, hot: 2, warm: 1, cold: 1, averageScore: "62.5" },
      { sourceId: "s2", sourceName: "Referral", scored: 1, hot: 1, warm: 0, cold: 0, averageScore: "81.0" },
    ],
    totals: { scored: 5, hot: 3, warm: 1, cold: 1, averageScore: "66.2", unscored: 7 },
  };
  const extra = (url: string) => (url.includes("/reports/lead-quality") ? jsonResponse(200, { data: QUALITY }) : undefined);

  it("a stacked bar per source, average scores, a full table, and a clear 'scored leads only' label", async () => {
    const calls = stubFetch({ extra });
    renderWithClient(<LeadQualityPanel params={params} />);
    expect(await screen.findByRole("heading", { name: /Lead quality/ })).toBeTruthy();
    expect(await screen.findByText(/Covers scored leads only \(7 leads in this range are not scored\)/)).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(table.textContent).toContain("62.5");
    expect(table.textContent).toContain("66.2");
    expect(calls.find((c) => c.url.includes("/reports/lead-quality"))!.url).toContain("scope=all");
  });

  it("no scored leads: says so", async () => {
    stubFetch({ extra: (url) => (url.includes("/reports/lead-quality") ? jsonResponse(200, { data: { ...QUALITY, rows: [], totals: { ...QUALITY.totals, scored: 0, averageScore: null } } }) : undefined) });
    renderWithClient(<LeadQualityPanel params={params} />);
    expect(await screen.findByText("No scored leads in this range yet.")).toBeTruthy();
  });

  it("hidden (and not requested) without AI", async () => {
    const calls = stubFetch({ enabled: false, extra });
    renderWithClient(<LeadQualityPanel params={params} />);
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("heading", { name: /Lead quality/ })).toBeNull();
    expect(calls.some((c) => c.url.includes("/reports/lead-quality"))).toBe(false);
  });
});
