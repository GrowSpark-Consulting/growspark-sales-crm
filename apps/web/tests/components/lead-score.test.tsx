import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";

const replaceMock = vi.fn();
let currentSearch = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn() }),
  usePathname: () => "/leads",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { LeadScoreCard } from "@/components/ai/lead-score-card";
import { ScoreBadge } from "@/components/ai/score-badge";
import { LeadsPageClient } from "@/components/leads/leads-page-client";
import { useLead } from "@/hooks/use-leads";
import { AI_SCORE, DETAILS, ME_ID, jsonResponse, leadFixture, renderWithClient, stubFetch } from "./lead-score-fixtures";

/** The card fed by the real detail query, so a PUT followed by a refetch is exercised end to end. */
function LiveCard() {
  const query = useLead("lead-1");
  return query.data ? <LeadScoreCard lead={query.data.data} /> : null;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  currentSearch = "";
});

describe("LeadScoreCard: visibility", () => {
  it("shows when AI and lead scoring are on and the user holds ai:use", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture()} />);
    expect(await screen.findByRole("heading", { name: /Lead score/ })).toBeTruthy();
  });

  it.each([
    ["AI is off", { enabled: false }],
    ["lead scoring is not live", { leadScore: false }],
    ["the user lacks ai:use", { permissions: ["leads:read", "leads:write"] }],
  ])("is hidden when %s", async (_label, options) => {
    stubFetch(options);
    renderWithClient(<LeadScoreCard lead={leadFixture()} />);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("heading", { name: /Lead score/ })).toBeNull();
  });
});

describe("LeadScoreCard: empty, converted and archived states", () => {
  it("unscored: one-line explanation and the prominent Score with AI button", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture()} />);
    expect(await screen.findByText(/Not scored yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Score with AI/ }).className).toContain("gs-ai-button");
  });

  it.each([
    ["Converted leads aren't scored", { status: "CONVERTED" as const, convertedAt: "2026-11-25T00:00:00Z" }],
    ["Archived leads aren't scored", { archivedAt: "2026-11-25T00:00:00Z" }],
  ])("%s, and offer no Score button", async (text, overrides) => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture(overrides)} />);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Score with AI|Rescore/ })).toBeNull();
  });

  it("a converted lead that was scored before still shows its score, read-only", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture({ status: "CONVERTED", convertedAt: "2026-11-25T00:00:00Z", score: AI_SCORE, effectivePriority: "HOT" })} />);
    expect(await screen.findByRole("img", { name: "Lead score 76 out of 100, Hot" })).toBeTruthy();
    expect(screen.getByText("Converted leads aren't scored")).toBeTruthy();
  });
});

describe("LeadScoreCard: scored", () => {
  const scored = () => leadFixture({ score: AI_SCORE, effectivePriority: "HOT", scoreDetails: DETAILS, nextActivity: null });

  it("gauge with a text alternative, headline, how-it-was-built strip, factor bars, reasons and the quiet footer", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={scored()} />);
    expect(await screen.findByRole("img", { name: "Lead score 76 out of 100, Hot" })).toBeTruthy();
    expect(screen.getByTestId("score-headline").textContent).toBe("Hot lead, no next step planned");
    expect(screen.getByRole("img", { name: "Rules 68 points, AI adjustment +8, total 76" })).toBeTruthy();
    const factors = within(screen.getByRole("list", { name: "Scoring rules" })).getAllByRole("listitem");
    expect(factors).toHaveLength(6);
    expect(within(factors[1]!).getByLabelText("10 of 15 points")).toBeTruthy();
    const reasons = within(screen.getByRole("list", { name: "Reasons" })).getAllByRole("listitem");
    expect(within(reasons[0]!).getByLabelText("In favour")).toBeTruthy();
    expect(within(reasons[1]!).getByLabelText("Against")).toBeTruthy();
    expect(screen.getByText("Indicative, not a guarantee")).toBeTruthy();
    expect(screen.getByText("AI-generated, please review")).toBeTruthy();
    expect(screen.getByText("Scored 2 days ago")).toBeTruthy();
  });

  it("a Hot gauge glows; a Warm one does not", async () => {
    stubFetch();
    const { container, rerender } = renderWithClient(<LeadScoreCard lead={scored()} />);
    await screen.findByRole("img", { name: /Lead score 76/ });
    expect(container.querySelector("svg[style*='drop-shadow']")).not.toBeNull();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <LeadScoreCard lead={leadFixture({ score: { ...AI_SCORE, value: 50, band: "WARM" }, effectivePriority: "WARM" })} />
      </QueryClientProvider>,
    );
    await screen.findByRole("img", { name: /Lead score 50/ });
    expect(container.querySelector("svg[style*='drop-shadow']")).toBeNull();
  });

  it("rules only: the strip says Rules only and there is no AI note", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture({ score: { ...AI_SCORE, method: "RULES_ONLY", adjustment: null, value: 68 }, effectivePriority: "WARM" })} />);
    expect(await screen.findByRole("img", { name: "Rules 68 points, rules only" })).toBeTruthy();
    expect(screen.getByText("Rules only")).toBeTruthy();
    expect(screen.queryByText("AI-generated, please review")).toBeNull();
  });

  it("stale: shows the quiet hint, and says when the rules now give a different number", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture({ score: AI_SCORE, effectivePriority: "HOT", scoreStale: true, scoreDetails: { ...DETAILS, rulePointsNow: 73 } })} />);
    expect(await screen.findByText("Details changed since last score")).toBeTruthy();
    expect(screen.getByText(/rules now give 73 \(the saved score used 68\)/)).toBeTruthy();
  });

  it("Rescore is a smaller secondary button; while scoring the card shimmers, then it shows Scored", async () => {
    let resolve!: (value: Response) => void;
    stubFetch({ scoreReply: () => new Promise<Response>((r) => (resolve = r)) });
    renderWithClient(<LeadScoreCard lead={scored()} />);
    const rescore = await screen.findByRole("button", { name: /Rescore/ });
    expect(rescore.className).not.toContain("gs-ai-button");
    fireEvent.click(rescore);
    expect(await screen.findByTestId("score-shimmer")).toBeTruthy();
    expect(screen.getByRole("region", { name: /Lead score/ }).getAttribute("aria-busy")).toBe("true");
    await act(async () => resolve(jsonResponse(200, { data: { leadId: "lead-1", score: AI_SCORE, effectivePriority: "HOT", aiError: null } })));
    expect(await screen.findByRole("button", { name: /Scored/ })).toBeTruthy();
    expect(screen.queryByTestId("score-shimmer")).toBeNull();
  });

  it("a rules-only result explains why in plain words", async () => {
    stubFetch({
      scoreReply: () =>
        Promise.resolve(jsonResponse(200, { data: { leadId: "lead-1", score: { ...AI_SCORE, method: "RULES_ONLY", adjustment: null, model: null }, effectivePriority: "HOT", aiError: "AI_TIMEOUT" } })),
    });
    renderWithClient(<LeadScoreCard lead={leadFixture()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Score with AI/ }));
    expect(await screen.findByText("AI took too long. Please try again. This score uses the rules only.")).toBeTruthy();
  });

  it("without leads:write: shows the score but no buttons", async () => {
    stubFetch({ permissions: ["leads:read", "ai:use"] });
    renderWithClient(<LeadScoreCard lead={leadFixture({ score: AI_SCORE, effectivePriority: "HOT", scoreStale: true })} />);
    expect(await screen.findByRole("img", { name: /Lead score 76/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Rescore/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Set priority" })).toBeNull();
    expect(screen.queryByText("Details changed since last score")).toBeNull();
  });

  it("a failed request shows the friendly error and keeps the card usable", async () => {
    stubFetch({ scoreReply: () => Promise.resolve(jsonResponse(403, { error: { code: "FORBIDDEN", message: "You do not have permission to perform this action.", requestId: "r" } })) });
    renderWithClient(<LeadScoreCard lead={leadFixture()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Score with AI/ }));
    expect(await screen.findByText("You do not have permission to perform this action.")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Score with AI/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("LeadScoreCard: priority override", () => {
  const override = (byId: string, byName: string) => ({ band: "WARM" as const, reason: "Budget not approved yet", byId, byName, at: "2026-11-29T10:00:00Z" });

  it("says 'by you' for your own override, with what the score said and the reason", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture({ score: AI_SCORE, effectivePriority: "WARM", priorityOverride: override(ME_ID, "Me") })} />);
    const row = await screen.findByTestId("override-row");
    await waitFor(() => expect(row.textContent).toContain("Priority set to Warm by you (score said Hot)"));
    expect(row.textContent).toContain("Budget not approved yet");
  });

  it("names someone else; Clear sends band null and offers Undo, which restores the previous override", async () => {
    const calls = stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture({ score: AI_SCORE, effectivePriority: "WARM", priorityOverride: override("u2", "Priya") })} />);
    expect((await screen.findByTestId("override-row")).textContent).toContain("by Priya (score said Hot)");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([{ band: null }]));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [message, options] = vi.mocked(toast.success).mock.calls.at(-1)!;
    expect(message).toBe("Priority override cleared.");
    const action = (options as unknown as { action: { label: string; onClick: () => void } }).action;
    expect(action.label).toBe("Undo");
    action.onClick();
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT").at(-1)?.body).toEqual({ band: "WARM", reason: "Budget not approved yet" }));
  });

  it("Set priority: a segmented Hot / Warm / Cold selector (arrow keys work); Save needs a reason; Undo clears again", async () => {
    const calls = stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Set priority" }));
    const dialog = await screen.findByRole("dialog");
    const group = within(dialog).getByRole("radiogroup", { name: "Priority" });
    const save = within(dialog).getByRole("button", { name: "Save priority" }) as HTMLButtonElement;
    fireEvent.click(within(group).getByRole("radio", { name: "Hot" }));
    fireEvent.keyDown(within(group).getByRole("radio", { name: "Hot" }), { key: "ArrowRight" });
    expect(within(group).getByRole("radio", { name: "Warm" }).getAttribute("aria-checked")).toBe("true");
    expect(save.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "  Met at the expo  " } });
    fireEvent.click(save);
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ band: "WARM", reason: "Met at the expo" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [message, options] = vi.mocked(toast.success).mock.calls.at(-1)!;
    expect(message).toBe("Priority set to Warm.");
    (options as unknown as { action: { onClick: () => void } }).action.onClick();
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT").at(-1)?.body).toEqual({ band: null }));
  });

  it("regression: after Set priority the refetched lead shows the override row", async () => {
    let current = leadFixture({ score: { ...AI_SCORE, value: 40, band: "WARM" }, effectivePriority: "WARM" });
    const calls = stubFetch({ detail: () => current });
    renderWithClient(<LiveCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Set priority" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Hot" }));
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "Founder asked for a demo" } });
    current = { ...current, effectivePriority: "HOT", priorityOverride: { band: "HOT", reason: "Founder asked for a demo", byId: ME_ID, byName: "Me", at: new Date().toISOString() } };
    fireEvent.click(within(dialog).getByRole("button", { name: "Save priority" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const row = await screen.findByTestId("override-row");
    await waitFor(() => expect(row.textContent).toContain("Priority set to Hot by you (score said Warm)"));
  });
});

describe("ScoreBadge", () => {
  const summary = { value: 72, band: "HOT" as const, scoreBand: "WARM" as const, overridden: true, reasons: AI_SCORE.reasons };

  it("hidden when AI is off", async () => {
    stubFetch({ enabled: false });
    renderWithClient(<ScoreBadge score={summary} />);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("ring + number + band word + pin, with a text alternative; focus opens the hover card with the top reasons", async () => {
    stubFetch();
    renderWithClient(<ScoreBadge score={summary} />);
    const badge = await screen.findByRole("img", { name: "Lead score 72 out of 100, Hot, priority set by staff" });
    expect(badge.getAttribute("tabindex")).toBe("0");
    expect(badge.textContent).toContain("72");
    expect(badge.textContent).toContain("Hot");
    act(() => badge.focus());
    expect(await screen.findByText("Clear need: automating order tracking", {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.getByText("Priority set by staff (score said Warm)")).toBeTruthy();
    expect(screen.getByText("72 / 100")).toBeTruthy();
  });

  it("unscored shows a quiet Not scored state", async () => {
    stubFetch();
    renderWithClient(<ScoreBadge score={{ value: null, band: null, scoreBand: null, overridden: false, reasons: [] }} />);
    expect(await screen.findByText("Not scored")).toBeTruthy();
  });

  it("non-interactive (inside a search option): no tab stop", async () => {
    stubFetch();
    renderWithClient(<ScoreBadge score={summary} interactive={false} />);
    expect((await screen.findByRole("img", { name: /Lead score 72/ })).getAttribute("tabindex")).toBeNull();
  });
});

describe("Leads list: summary strip, quick filters, Score column and bulk scoring", () => {
  const scored = leadFixture({ id: "lead-1", score: AI_SCORE, effectivePriority: "HOT" });
  const overridden = leadFixture({
    id: "lead-2",
    firstName: "Ravi",
    score: { ...AI_SCORE, value: 30, band: "COLD" },
    effectivePriority: "WARM",
    priorityOverride: { band: "WARM", reason: "Referral", byId: "u2", byName: "Priya", at: null },
  });

  it("Score column uses ScoreBadge (with the override marker in its label)", async () => {
    stubFetch({ leads: [scored, overridden] });
    renderWithClient(<LeadsPageClient />);
    expect(await screen.findByRole("img", { name: "Lead score 76 out of 100, Hot" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Lead score 30 out of 100, Warm, priority set by staff" })).toBeTruthy();
  });

  it("summary strip: donut with a text alternative and counts; a segment filters by priority band", async () => {
    stubFetch({ leads: [scored] });
    renderWithClient(<LeadsPageClient />);
    expect(await screen.findByRole("img", { name: "Leads by score priority: Hot 2, Warm 3, Cold 1, Not scored 4, Converted 0" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("list", { name: "Leads by score priority" })).getByRole("button", { name: /Warm/ }));
    expect(replaceMock).toHaveBeenLastCalledWith(expect.stringContaining("priorityBand=WARM"));
  });

  it("the summary request carries the list's other filters but not the band or quick filter", async () => {
    currentSearch = "status=NEW&priorityBand=HOT&quick=GOING_COLD";
    const calls = stubFetch({ leads: [scored] });
    renderWithClient(<LeadsPageClient />);
    await waitFor(() => expect(calls.some((c) => c.url.includes("/ai/leads/summary"))).toBe(true));
    const url = calls.find((c) => c.url.includes("/ai/leads/summary"))!.url;
    expect(url).toContain("status=NEW");
    expect(url).not.toContain("priorityBand");
    expect(url).not.toContain("quick");
    expect(calls.some((c) => c.url.includes("/api/v1/leads?") && c.url.includes("quick=GOING_COLD"))).toBe(true);
  });

  it("D196: the Created range goes to the list, the summary and the CSV link as the picked days, not converted", async () => {
    currentSearch = "createdFrom=2026-12-03&createdTo=2026-12-03";
    const calls = stubFetch({ leads: [scored] });
    renderWithClient(<LeadsPageClient />);
    await waitFor(() => expect(calls.some((c) => c.url.includes("/ai/leads/summary"))).toBe(true));
    const list = calls.find((c) => c.url.includes("/api/v1/leads?"))!.url;
    const summary = calls.find((c) => c.url.includes("/ai/leads/summary"))!.url;
    const csv = screen.getByRole("link", { name: /Download CSV/ }).getAttribute("href")!;
    for (const url of [list, summary, csv]) {
      expect(url).toContain("createdFrom=2026-12-03");
      expect(url).toContain("createdTo=2026-12-03");
      expect(url).not.toMatch(/created(From|To)=2026-12-0\dT/);
    }
  });

  it("quick filter chips show counts and set ?quick= (and clear the band)", async () => {
    currentSearch = "priorityBand=HOT";
    stubFetch({ leads: [scored] });
    renderWithClient(<LeadsPageClient />);
    const group = await screen.findByRole("group", { name: "Quick filters" });
    // D133: the band filter shows as pressed on the legend, not as a chip.
    expect(within(screen.getByRole("list", { name: "Leads by score priority" })).getByRole("button", { name: /Hot/ }).getAttribute("aria-pressed")).toBe("true");
    expect(within(group).getByRole("button", { name: /Stale score/ }).textContent).toContain("3");
    fireEvent.click(within(group).getByRole("button", { name: /Needs attention/ }));
    const last = replaceMock.mock.calls.at(-1)![0] as string;
    expect(last).toContain("quick=NEEDS_ATTENTION");
    expect(last).not.toContain("priorityBand");
  });

  it("'Score N unscored leads' shows the count", async () => {
    stubFetch({ leads: [scored] });
    renderWithClient(<LeadsPageClient />);
    expect(await screen.findByRole("button", { name: "Score 4 unscored leads" })).toBeTruthy();
  });

  it("hides the strip, column and bulk actions when lead scoring is off", async () => {
    stubFetch({ leadScore: false, leads: [scored] });
    renderWithClient(<LeadsPageClient />);
    expect(await screen.findByText("Asha Rao")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("region", { name: "Lead score summary" })).toBeNull();
    expect(screen.queryByRole("img", { name: /Lead score/ })).toBeNull();
    expect(screen.queryByLabelText("Select all leads on this page")).toBeNull();
  });

  it("a malformed summary response hides the strip instead of breaking the page", async () => {
    stubFetch({ leads: [scored], summary: { unexpected: true } });
    renderWithClient(<LeadsPageClient />);
    expect(await screen.findByText("Asha Rao")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("region", { name: "Lead score summary" })).toBeNull();
  });

  it("sorting by Score asks the API for sort=aiScore", async () => {
    stubFetch({ leads: [scored] });
    renderWithClient(<LeadsPageClient />);
    fireEvent.click(await screen.findByRole("button", { name: "Score" }));
    expect(replaceMock).toHaveBeenCalledWith(expect.stringContaining("sort=aiScore%3Aasc"));
  });

  it("select all on the page skips archived and converted leads", async () => {
    stubFetch({ leads: [scored, leadFixture({ id: "lead-3", firstName: "Old", archivedAt: "2026-11-01T00:00:00Z" })] });
    renderWithClient(<LeadsPageClient />);
    fireEvent.click(await screen.findByLabelText("Select all leads on this page"));
    // "scored" is up to date, so D133 labels the button Rescore; the count is what this test is about.
    expect(await screen.findByRole("button", { name: /Rescore \(1\)/ })).toBeTruthy();
    expect(screen.queryByLabelText("Select Old Rao")).toBeNull();
  });
});
