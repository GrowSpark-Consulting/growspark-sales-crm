import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/leads",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { LeadScoreSummaryStrip, NOTHING_TO_SCORE_HINT } from "@/components/ai/lead-score-summary-strip";
import { LeadsPageClient } from "@/components/leads/leads-page-client";
import { AI_SCORE, SUMMARY, leadFixture, renderWithClient, stubFetch } from "./lead-score-fixtures";

/** D133: the redesigned summary card and the "Rescore (n)" label. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

type StripProps = Partial<Parameters<typeof LeadScoreSummaryStrip>[0]>;

function renderStrip(props: StripProps = {}) {
  const onBand = vi.fn();
  const onQuick = vi.fn();
  const onScoreUnscored = vi.fn();
  renderWithClient(
    <LeadScoreSummaryStrip
      summaryQuery=""
      band={undefined}
      quick={undefined}
      onBand={onBand}
      onQuick={onQuick}
      canScore
      onScoreUnscored={onScoreUnscored}
      running={false}
      {...props}
    />,
  );
  return { onBand, onQuick, onScoreUnscored };
}

const legend = () => screen.getByRole("list", { name: "Leads by score priority" });

describe("Summary card: legend pills are the band filters", () => {
  it("Hot, Warm, Cold and Not scored are toggle buttons with counts; Converted is listed but is not a button", async () => {
    stubFetch({ summary: { ...SUMMARY, bands: { ...SUMMARY.bands, CONVERTED: 3 } } });
    renderStrip();
    await screen.findByRole("img", { name: /Leads by score priority/ });

    const buttons = within(legend()).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Hot2", "Warm3", "Cold1", "Not scored4"]);
    expect(buttons.every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
    const items = within(legend()).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[4]!.textContent).toBe("Converted3");
    expect(within(items[4]!).queryByRole("button")).toBeNull();
  });

  it("clicking a pill filters to that band", async () => {
    stubFetch();
    const { onBand } = renderStrip();
    await screen.findByRole("img", { name: /Leads by score priority/ });
    fireEvent.click(within(legend()).getByRole("button", { name: /Warm/ }));
    expect(onBand).toHaveBeenLastCalledWith("WARM");
    fireEvent.click(within(legend()).getByRole("button", { name: /Not scored/ }));
    expect(onBand).toHaveBeenLastCalledWith("UNSCORED");
  });

  it("the active band is pressed, and clicking it again clears the filter", async () => {
    stubFetch();
    const { onBand } = renderStrip({ band: "WARM" });
    await screen.findByRole("img", { name: /Leads by score priority/ });
    const warm = within(legend()).getByRole("button", { name: /Warm/ });
    expect(warm.getAttribute("aria-pressed")).toBe("true");
    expect(within(legend()).getByRole("button", { name: /Hot/ }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(warm);
    expect(onBand).toHaveBeenLastCalledWith(undefined);
  });

  it("the pills work from the keyboard (real buttons)", async () => {
    stubFetch();
    renderStrip();
    await screen.findByRole("img", { name: /Leads by score priority/ });
    const hot = within(legend()).getByRole("button", { name: /Hot/ });
    hot.focus();
    expect(document.activeElement).toBe(hot);
    expect(hot.tagName).toBe("BUTTON");
  });
});

describe("Summary card: quick filters", () => {
  it("has only Needs attention, Going cold and Stale score (no duplicate Hot or Not scored chips)", async () => {
    stubFetch();
    const { onQuick } = renderStrip({ quick: "GOING_COLD" });
    const group = await screen.findByRole("group", { name: "Quick filters" });
    const chips = within(group).getAllByRole("button");
    expect(chips.map((c) => c.textContent)).toEqual(["Needs attention1", "Going cold2", "Stale score3"]);
    expect(within(group).queryByRole("button", { name: /Hot/ })).toBeNull();
    expect(within(group).queryByRole("button", { name: /Not scored/ })).toBeNull();
    // Each band name appears once, on the legend.
    expect(screen.getAllByRole("button", { name: /^Hot/ })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /^Not scored/ })).toHaveLength(1);
    expect(chips[1]!.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(chips[1]!);
    expect(onQuick).toHaveBeenLastCalledWith(undefined);
    fireEvent.click(chips[2]!);
    expect(onQuick).toHaveBeenLastCalledWith("STALE_SCORE");
  });
});

describe('Summary card: "Score N unscored leads" in the header', () => {
  it("sits in the card header next to the title and starts the run with the count", async () => {
    stubFetch();
    const { onScoreUnscored } = renderStrip();
    const button = await screen.findByRole("button", { name: "Score 4 unscored leads" });
    const region = screen.getByRole("region", { name: "Lead score summary" });
    const heading = within(region).getByRole("heading", { name: "Lead score summary" });
    expect(heading.parentElement!.contains(button)).toBe(true);
    fireEvent.click(button);
    expect(onScoreUnscored).toHaveBeenCalledWith(4);
  });

  it("is disabled when nothing is left to score, with a tooltip saying why", async () => {
    stubFetch({ summary: { ...SUMMARY, unscoredToScore: 0 } });
    const { onScoreUnscored } = renderStrip();
    const button = (await screen.findByRole("button", { name: "Score 0 unscored leads" })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.parentElement!.getAttribute("title")).toBe(NOTHING_TO_SCORE_HINT);
    expect(NOTHING_TO_SCORE_HINT).toBe("Everything that can be scored has a score");
    fireEvent.click(button);
    expect(onScoreUnscored).not.toHaveBeenCalled();
  });

  it("not shown without leads:write", async () => {
    stubFetch();
    renderStrip({ canScore: false });
    await screen.findByRole("img", { name: /Leads by score priority/ });
    expect(screen.queryByRole("button", { name: /unscored lead/ })).toBeNull();
  });

  it("while loading, a skeleton of the same card is shown (title, busy), then the counts", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    stubFetch({ extra: () => undefined });
    const realFetch = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes("/ai/leads/summary")) await gate;
        return realFetch(url, init);
      }),
    );
    renderStrip();
    const region = await screen.findByRole("region", { name: "Lead score summary" });
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(within(region).getByRole("heading", { name: "Quick filters" })).toBeTruthy();
    release();
    await waitFor(() => expect(screen.getByRole("region", { name: "Lead score summary" }).getAttribute("aria-busy")).toBeNull());
    expect(screen.getByRole("img", { name: /Leads by score priority/ })).toBeTruthy();
  });
});

describe('Bulk button: "Rescore (n)" when every selected lead is up to date', () => {
  const rows = () => [
    leadFixture({ id: "u1", firstName: "Same", lastName: "One", score: AI_SCORE, effectivePriority: "HOT", scoreStale: false }),
    leadFixture({ id: "u2", firstName: "Same", lastName: "Two", score: AI_SCORE, effectivePriority: "HOT", scoreStale: false }),
    leadFixture({ id: "n1", firstName: "New", lastName: "One" }),
  ];

  it("only already-scored, unchanged leads selected: says Rescore (n) with an explanation, and the confirmation really opens", async () => {
    const calls = stubFetch({ leads: rows() });
    renderWithClient(<LeadsPageClient />);
    fireEvent.click(await screen.findByLabelText("Select Same One"));
    fireEvent.click(screen.getByLabelText("Select Same Two"));

    const button = screen.getByRole("button", { name: /Rescore \(2\)/ });
    expect(screen.queryByRole("button", { name: /Score with AI \(/ })).toBeNull();
    expect(button.parentElement!.getAttribute("title")).toBe("These leads already have an up-to-date score. Rescoring uses one AI call per lead.");

    fireEvent.click(button);

    const dialog = await screen.findByRole("dialog", { name: /Score leads with AI/ });
    expect(within(dialog).getByTestId("batch-review").textContent).toContain("Already scored and unchanged2");
    // D133: Rescore means rescore: skip starts unticked and the dialog says so.
    expect((within(dialog).getByRole("checkbox", { name: "Skip leads already scored and unchanged" }) as HTMLInputElement).checked).toBe(false);
    expect(within(dialog).getByTestId("batch-review-calls").textContent).toBe(
      "These leads already have an up-to-date score and will be re-scored. This will use 2 AI calls (one per lead).",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Score 2 leads" }));
    await within(dialog).findByTestId("batch-results");
    expect(calls.filter((c) => c.url.endsWith("/ai/leads/score-batch")).map((c) => c.body)).toEqual([{ leadIds: ["u1", "u2"] }]);
  });

  it("a mix with a new lead keeps the usual Score with AI (n) label", async () => {
    stubFetch({ leads: rows() });
    renderWithClient(<LeadsPageClient />);
    fireEvent.click(await screen.findByLabelText("Select Same One"));
    fireEvent.click(screen.getByLabelText("Select New One"));
    expect(screen.getByRole("button", { name: /Score with AI \(2\)/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Rescore/ })).toBeNull();
  });
});
