import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/leads/lead-1",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { LEAD_SCORE_CONFIG } from "@growspark/shared";
import { LeadScoreCard } from "@/components/ai/lead-score-card";
import { scoringRuleRows } from "@/components/ai/how-score-is-calculated";
import { AI_SCORE, DETAILS, leadFixture, renderWithClient, stubFetch } from "./lead-score-fixtures";
import { DRAFT_COPY } from "@/lib/draft-presentation";

/** Part B (D126-D128): recommended next action, "Boost this score", "How is this calculated?". */

const BOOST = [
  { key: "recentActivity", label: "Log an activity this week", points: 15, action: "LOG_ACTIVITY" as const },
  { key: "callOrMeeting", label: "Complete a call or meeting", points: 10, action: "LOG_CALL" as const },
  { key: "qualify", label: "Mark as Qualified once confirmed", points: 7, action: "QUALIFY" as const },
  { key: "budgetOrTimeline", label: "Add a budget or purchase timeline", points: 5, action: "EDIT" as const },
];

const sixDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString();
const hotQuiet = () =>
  leadFixture({ score: AI_SCORE, effectivePriority: "HOT", nextActivity: null, scoreDetails: { ...DETAILS, lastActivityAt: sixDaysAgo, boost: BOOST } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Recommended next action", () => {
  it("rules-based text from band and last activity, with the suggested action as the primary button", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={hotQuiet()} />);
    const box = await screen.findByTestId("next-action");
    expect(box.textContent).toContain("Hot, no activity for 6 days. Call today.");
    const call = within(box).getByRole("button", { name: /Log a call/ });
    const task = within(box).getByRole("button", { name: /Create task/ });
    expect(call.getAttribute("data-variant") ?? call.className).not.toBe(task.getAttribute("data-variant") ?? task.className);
  });

  it("Log a call opens the existing activity form, prefilled as a Call to this lead", async () => {
    const calls = stubFetch();
    renderWithClient(<LeadScoreCard lead={hotQuiet()} />);
    fireEvent.click(within(await screen.findByTestId("next-action")).getByRole("button", { name: /Log a call/ }));
    const dialog = await screen.findByRole("dialog", { name: "Log a call" });
    expect(within(dialog).getByRole("tab", { name: "Call" }).getAttribute("aria-selected")).toBe("true");
    expect((within(dialog).getByLabelText(/Subject/) as HTMLInputElement).value).toBe("Call Asha");
    expect(calls.some((c) => c.method === "POST" && c.url.includes("/activities"))).toBe(false);
  });

  it("Create task prefills a Task", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={hotQuiet()} />);
    fireEvent.click(within(await screen.findByTestId("next-action")).getByRole("button", { name: /Create task/ }));
    const dialog = await screen.findByRole("dialog", { name: "Create a task" });
    expect(within(dialog).getByRole("tab", { name: "Task" }).getAttribute("aria-selected")).toBe("true");
    expect((within(dialog).getByLabelText(/Subject/) as HTMLInputElement).value).toBe("Follow up with Asha");
  });

  it("Draft with the assistant opens the existing draft panel (no AI call until Generate)", async () => {
    const calls = stubFetch();
    renderWithClient(<LeadScoreCard lead={hotQuiet()} />);
    fireEvent.click(within(await screen.findByTestId("next-action")).getByRole("button", { name: DRAFT_COPY.button }));
    expect(await screen.findByRole("dialog", { name: new RegExp(DRAFT_COPY.title) })).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith("/ai/follow-up"))).toBe(false);
  });
});

describe("Boost this score", () => {
  it("lists what is missing with the points each adds; edit items link to the edit page; activity items open the form", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={hotQuiet()} />);
    const list = within(await screen.findByTestId("boost")).getByRole("list", { name: "Boost this score" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "Log an activity this week+15",
      "Complete a call or meeting+10",
      "Mark as Qualified once confirmed (Change status, below)+7",
      "Add a budget or purchase timeline+5",
    ]);
    expect(within(list).getByRole("link", { name: "Add a budget or purchase timeline" }).getAttribute("href")).toBe("/leads/lead-1/edit");
    fireEvent.click(within(list).getByRole("button", { name: "Complete a call or meeting" }));
    const dialog = await screen.findByRole("dialog", { name: "Log a call" });
    expect(within(dialog).getByRole("tab", { name: "Call" }).getAttribute("aria-selected")).toBe("true");
  });

  it("also shows for an unscored lead that can be scored, but not for converted or archived leads", async () => {
    stubFetch();
    const { unmount } = renderWithClient(<LeadScoreCard lead={leadFixture({ scoreDetails: { ...DETAILS, boost: BOOST } })} />);
    expect(await screen.findByTestId("boost")).toBeTruthy();
    expect(screen.queryByTestId("next-action")).toBeNull();
    unmount();
    renderWithClient(<LeadScoreCard lead={leadFixture({ archivedAt: "2026-11-01T00:00:00Z", score: AI_SCORE, effectivePriority: "HOT", scoreDetails: { ...DETAILS, boost: BOOST } })} />);
    await screen.findByText("Archived leads aren't scored");
    expect(screen.queryByTestId("boost")).toBeNull();
    expect(screen.queryByTestId("next-action")).toBeNull();
  });

  it("hidden when nothing is missing and there is no action to suggest", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture({ status: "UNQUALIFIED", score: { ...AI_SCORE, value: 20, band: "COLD" }, effectivePriority: "COLD", scoreDetails: DETAILS })} />);
    await screen.findByRole("img", { name: /Lead score 20/ });
    expect(screen.queryByTestId("boost")).toBeNull();
    expect(screen.queryByTestId("next-action")).toBeNull();
  });
});

describe("How is this calculated?", () => {
  it("rows come from the shared scoring config and their maximums add up to 100", () => {
    const rows = scoringRuleRows();
    expect(rows.reduce((sum, row) => sum + row.max, 0)).toBe(100);
    expect(rows[0]!.points).toBe(`Email ${LEAD_SCORE_CONFIG.contact.email}, phone ${LEAD_SCORE_CONFIG.contact.phone}, job title ${LEAD_SCORE_CONFIG.contact.jobTitle}`);
    expect(rows[3]!.points).toBe("Website 15, Referral 15, Manual 10, Import 5, any other 5");
  });

  it("opens a drawer with the rule table, the ±15 AI step, the bands and the privacy note", async () => {
    stubFetch();
    renderWithClient(<LeadScoreCard lead={leadFixture({ score: AI_SCORE, effectivePriority: "HOT" })} />);
    fireEvent.click(await screen.findByRole("button", { name: /How is this calculated/ }));
    const drawer = await screen.findByRole("dialog", { name: "How the lead score is calculated" });
    expect(within(drawer).getAllByRole("row")).toHaveLength(7);
    expect(drawer.textContent).toContain("−15 to +15");
    expect(drawer.textContent).toContain("Hot 70–100");
    expect(drawer.textContent).toContain("Cold 0–39");
    expect(drawer.textContent).toContain("name, email, phone and location are never sent to the AI");
    expect(drawer.textContent).toContain("indicative, not a guarantee");
  });

  it("is available even without edit permission (read-only explanation)", async () => {
    stubFetch({ permissions: ["leads:read", "ai:use"] });
    renderWithClient(<LeadScoreCard lead={leadFixture({ score: AI_SCORE, effectivePriority: "HOT" })} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /How is this calculated/ })).toBeTruthy());
  });
});
