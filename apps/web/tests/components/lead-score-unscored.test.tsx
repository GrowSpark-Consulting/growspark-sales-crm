import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

const replaceMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn() }),
  usePathname: () => "/leads",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { BatchScoreDialog } from "@/components/ai/batch-score-dialog";
import { LeadScoreSummaryStrip } from "@/components/ai/lead-score-summary-strip";
import { LeadsPageClient } from "@/components/leads/leads-page-client";
import { classifyScoreSelection, idsToScore, scoreSelectionItem, type ScoreSelectionItem } from "@/lib/lead-score-presentation";
import { AI_SCORE, leadFixture, renderWithClient, stubFetch } from "./lead-score-fixtures";

/**
 * D132: "Not scored" counts only leads that can be scored (converted leads get
 * their own neutral "Converted" part), and bulk "Score with AI (n)" asks first,
 * skipping leads already scored and unchanged by default.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const batchCalls = (calls: { url: string; body: unknown }[]) => calls.filter((c) => c.url.endsWith("/ai/leads/score-batch")).map((c) => c.body);
const item = (id: string, scored: boolean, stale = false): ScoreSelectionItem => ({ id, scored, stale });

describe("Summary strip: the reported 10-lead example", () => {
  // 3 converted (never scored), 3 scored, 4 open and unscored: what GET /ai/leads/summary now returns.
  const EXAMPLE = {
    bands: { HOT: 1, WARM: 1, COLD: 1, UNSCORED: 4, CONVERTED: 3 },
    total: 10,
    quick: { NEEDS_ATTENTION: 0, GOING_COLD: 0, STALE_SCORE: 0 },
    unscoredToScore: 4,
  };

  it('"Not scored" legend pill and the button both say 4; converted leads are a separate, non-filter "Converted 3"', async () => {
    stubFetch({ summary: EXAMPLE });
    renderWithClient(
      <LeadScoreSummaryStrip summaryQuery="" band={undefined} quick={undefined} onBand={() => {}} onQuick={() => {}} canScore onScoreUnscored={() => {}} running={false} />,
    );

    expect(await screen.findByRole("button", { name: "Score 4 unscored leads" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Leads by score priority: Hot 1, Warm 1, Cold 1, Not scored 4, Converted 3" })).toBeTruthy();
    const legend = screen.getByRole("list", { name: "Leads by score priority" });
    expect(within(legend).getByRole("button", { name: /Not scored/ }).textContent).toBe("Not scored4");
    // Converted is shown, but is not a filter button.
    expect(within(legend).getByText("Converted")).toBeTruthy();
    expect(within(legend).queryByRole("button", { name: /Converted/ })).toBeNull();
  });

  it('no converted leads: "Converted 0" stays in the legend (D133: a stable layout), still not a filter', async () => {
    stubFetch({ summary: { ...EXAMPLE, bands: { ...EXAMPLE.bands, CONVERTED: 0 } } });
    renderWithClient(
      <LeadScoreSummaryStrip summaryQuery="" band={undefined} quick={undefined} onBand={() => {}} onQuick={() => {}} canScore onScoreUnscored={() => {}} running={false} />,
    );
    expect(await screen.findByRole("img", { name: "Leads by score priority: Hot 1, Warm 1, Cold 1, Not scored 4, Converted 0" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Converted/ })).toBeNull();
  });
});

describe("Selection helpers (pure)", () => {
  const items = [item("a", false), item("b", true), item("c", true, true), item("d", false), item("e", true)];

  it("counts new, stale and already scored and unchanged", () => {
    expect(classifyScoreSelection(items)).toEqual({ unscored: 2, stale: 1, unchanged: 2 });
    expect(classifyScoreSelection([])).toEqual({ unscored: 0, stale: 0, unchanged: 0 });
  });

  it("skipping keeps new and stale leads in selection order; not skipping keeps all", () => {
    expect(idsToScore(items, true)).toEqual(["a", "c", "d"]);
    expect(idsToScore(items, false)).toEqual(["a", "b", "c", "d", "e"]);
    expect(idsToScore([item("b", true)], true)).toEqual([]);
  });

  it("reads a list row: unscored is never stale; scored uses scoreStale", () => {
    expect(scoreSelectionItem(leadFixture())).toEqual({ id: "lead-1", scored: false, stale: false });
    expect(scoreSelectionItem(leadFixture({ score: AI_SCORE }))).toEqual({ id: "lead-1", scored: true, stale: false });
    expect(scoreSelectionItem(leadFixture({ score: AI_SCORE, scoreStale: true }))).toEqual({ id: "lead-1", scored: true, stale: true });
    expect(scoreSelectionItem(leadFixture({ scoreStale: true }))).toEqual({ id: "lead-1", scored: false, stale: false });
  });
});

describe('BatchScoreDialog: confirmation for "Score with AI (n)"', () => {
  const items = [item("a", false), item("b", true), item("c", true, true), item("d", false), item("e", true), item("f", true), item("g", false)];

  it("shows the three counts and the AI calls; skip is ticked by default and only new and stale leads are sent", async () => {
    const onConfirm = vi.fn();
    const calls = stubFetch();
    renderWithClient(<BatchScoreDialog target={{ kind: "review", items }} onClose={() => {}} onConfirm={onConfirm} />);

    const review = await screen.findByTestId("batch-review");
    const rows = within(within(review).getByRole("list", { name: "Selected leads" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual(["New (not scored yet)3", "Details changed since last score1", "Already scored and unchanged3"]);
    const skip = screen.getByRole("checkbox", { name: "Skip leads already scored and unchanged" }) as HTMLInputElement;
    expect(skip.checked).toBe(true);
    expect(screen.getByTestId("batch-review-calls").textContent).toBe("This will use 4 AI calls (one per lead).");
    expect(batchCalls(calls)).toEqual([]); // nothing runs before confirming

    fireEvent.click(screen.getByRole("button", { name: "Score 4 leads" }));

    await screen.findByTestId("batch-results");
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(batchCalls(calls)).toEqual([{ leadIds: ["a", "c", "d", "g"] }]);
  });

  it("unticking skip rescores everything selected, and the AI call count follows", async () => {
    const calls = stubFetch();
    renderWithClient(<BatchScoreDialog target={{ kind: "review", items }} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Skip leads already scored and unchanged" }));
    expect(screen.getByTestId("batch-review-calls").textContent).toBe("This will use 7 AI calls (one per lead).");

    fireEvent.click(screen.getByRole("button", { name: "Score 7 leads" }));

    await screen.findByTestId("batch-results");
    expect(batchCalls(calls)).toEqual([{ leadIds: ["a", "b", "c", "d", "e"] }, { leadIds: ["f", "g"] }]);
  });

  it("all already scored and unchanged (Rescore): skip starts unticked, says they will be re-scored and the AI calls", async () => {
    const calls = stubFetch();
    renderWithClient(<BatchScoreDialog target={{ kind: "review", items: [item("b", true), item("e", true)] }} onClose={() => {}} />);

    const skip = (await screen.findByRole("checkbox", { name: "Skip leads already scored and unchanged" })) as HTMLInputElement;
    expect(skip.checked).toBe(false);
    expect(screen.getByTestId("batch-review-calls").textContent).toBe(
      "These leads already have an up-to-date score and will be re-scored. This will use 2 AI calls (one per lead).",
    );
    fireEvent.click(screen.getByRole("button", { name: "Score 2 leads" }));
    await screen.findByTestId("batch-results");
    expect(batchCalls(calls)).toEqual([{ leadIds: ["b", "e"] }]);
  });

  it("one up-to-date lead: singular wording", async () => {
    stubFetch();
    renderWithClient(<BatchScoreDialog target={{ kind: "review", items: [item("b", true)] }} onClose={() => {}} />);
    expect((await screen.findByTestId("batch-review-calls")).textContent).toBe(
      "This lead already has an up-to-date score and will be re-scored. This will use 1 AI call (one per lead).",
    );
  });

  it("all up to date and skip ticked by hand: nothing to score, and the confirm button is disabled", async () => {
    const calls = stubFetch();
    renderWithClient(<BatchScoreDialog target={{ kind: "review", items: [item("b", true), item("e", true)] }} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Skip leads already scored and unchanged" }));

    expect(screen.getByTestId("batch-review-calls").textContent).toContain("Nothing to score");
    const confirm = screen.getByRole("button", { name: "Score 0 leads" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(batchCalls(calls)).toEqual([]);
  });

  it("a mix (one new, one up to date) starts ticked and does not show the re-score line", async () => {
    stubFetch();
    renderWithClient(<BatchScoreDialog target={{ kind: "review", items: [item("a", false), item("b", true)] }} onClose={() => {}} />);
    const skip = (await screen.findByRole("checkbox", { name: "Skip leads already scored and unchanged" })) as HTMLInputElement;
    expect(skip.checked).toBe(true);
    expect(screen.getByTestId("batch-review-calls").textContent).toBe("This will use 1 AI call (one per lead).");
  });

  it("Cancel closes without scoring", async () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const calls = stubFetch();
    renderWithClient(<BatchScoreDialog target={{ kind: "review", items }} onClose={onClose} onConfirm={onConfirm} />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(batchCalls(calls)).toEqual([]);
  });
});

describe("Leads list: Score with AI (n) asks first", () => {
  const rows = () => [
    leadFixture({ id: "n1", firstName: "New", lastName: "One" }),
    leadFixture({ id: "s1", firstName: "Stale", lastName: "One", score: AI_SCORE, effectivePriority: "HOT", scoreStale: true }),
    leadFixture({ id: "u1", firstName: "Same", lastName: "One", score: AI_SCORE, effectivePriority: "HOT", scoreStale: false }),
    leadFixture({ id: "c1", firstName: "Conv", lastName: "One", status: "CONVERTED", convertedAt: "2026-11-21T00:00:00Z" }),
  ];

  it("counts the selected leads from their rows, sends only new and stale ones, and clears the selection once started", async () => {
    const calls = stubFetch({ leads: rows() });
    renderWithClient(<LeadsPageClient />);
    fireEvent.click(await screen.findByLabelText("Select New One"));
    fireEvent.click(screen.getByLabelText("Select Stale One"));
    fireEvent.click(screen.getByLabelText("Select Same One"));
    // Converted leads have no checkbox.
    expect(screen.queryByLabelText("Select Conv One")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Score with AI \(3\)/ }));

    const review = await screen.findByTestId("batch-review");
    expect(review.textContent).toContain("New (not scored yet)1");
    expect(review.textContent).toContain("Details changed since last score1");
    expect(review.textContent).toContain("Already scored and unchanged1");
    expect(screen.getByTestId("batch-review-calls").textContent).toBe("This will use 2 AI calls (one per lead).");
    fireEvent.click(screen.getByRole("button", { name: "Score 2 leads" }));
    await screen.findByTestId("batch-results");
    expect(batchCalls(calls)).toEqual([{ leadIds: ["n1", "s1"] }]);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Score with AI \(/ })).toBeNull());
  });

  it("Cancel keeps the selection", async () => {
    stubFetch({ leads: rows() });
    renderWithClient(<LeadsPageClient />);
    fireEvent.click(await screen.findByLabelText("Select New One"));
    fireEvent.click(screen.getByRole("button", { name: /Score with AI \(1\)/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: /Score with AI \(1\)/ })).toBeTruthy();
  });
});
