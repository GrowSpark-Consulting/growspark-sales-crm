import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantTaskProposal } from "@growspark/shared";
import {
  DUPLICATE_WINDOW_MS,
  cardDraft,
  duplicateCheckPath,
  findRecentDuplicate,
  initialTaskCardState,
  orgDateTimeToIso,
  taskDayLabel,
  taskRequestBody,
} from "@/lib/assistant-task";
import { chartSummary, linePoints } from "@/lib/assistant-blocks";
import { sourcesLabel, splitFigures, updateTurn, type ChatTurn } from "@/lib/assistant-presentation";
import {
  DEFAULT_VOICE_LANGUAGE,
  VOICE_LANGUAGE_KEY,
  joinTranscript,
  readVoiceLanguage,
  saveVoiceLanguage,
  speechRecognitionConstructor,
  voiceErrorMessage,
} from "@/lib/voice-input";

/** Pure helpers behind the assistant's tables, charts, task card and voice input (D178-D183). */

const PROPOSAL: AssistantTaskProposal = {
  kind: "task",
  title: "Follow up on the proposal",
  date: "2026-12-04",
  time: "10:00",
  dueAt: "2026-12-04T04:30:00.000Z",
  timeZone: "Asia/Kolkata",
  record: { type: "lead", id: "3f2b8c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b", label: "Meera Iyer" },
};

const NOW = new Date("2026-12-03T06:00:00Z");

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("task card helpers (D179)", () => {
  it("turns the organisation's date and time into an instant, whatever the browser's zone", () => {
    expect(orgDateTimeToIso("2026-12-04", "10:00", "Asia/Kolkata")).toBe("2026-12-04T04:30:00.000Z");
    expect(orgDateTimeToIso("2026-12-04", "00:15", "Asia/Kolkata")).toBe("2026-12-03T18:45:00.000Z");
    // Across a daylight-saving change: New York is UTC-5 in January, UTC-4 in July.
    expect(orgDateTimeToIso("2027-01-15", "09:00", "America/New_York")).toBe("2027-01-15T14:00:00.000Z");
    expect(orgDateTimeToIso("2027-07-15", "09:00", "America/New_York")).toBe("2027-07-15T13:00:00.000Z");
    expect(orgDateTimeToIso("2026-02-30", "10:00", "Asia/Kolkata")).toBeNull();
    expect(orgDateTimeToIso("2026-12-04", "25:00", "Asia/Kolkata")).toBeNull();
    expect(orgDateTimeToIso("", "10:00", "Asia/Kolkata")).toBeNull();
    expect(taskDayLabel("2026-12-04")).toBe("Fri, 4 Dec 2026");
  });

  it("builds the activities request from the card, linked record and time zone from the proposal", () => {
    expect(taskRequestBody(PROPOSAL, { title: "  Call Meera  ", date: "2026-12-07", time: "15:30" }, NOW)).toEqual({
      ok: true,
      body: { type: "TASK", subject: "Call Meera", dueAt: "2026-12-07T10:00:00.000Z", leadId: PROPOSAL.record.id },
    });
    const deal = { ...PROPOSAL, record: { type: "deal" as const, id: "d1", label: "Acme" } };
    expect(taskRequestBody(deal, PROPOSAL, NOW)).toMatchObject({ ok: true, body: { dealId: "d1" } });
    const company = { ...PROPOSAL, record: { type: "company" as const, id: "c1", label: "Acme" } };
    expect(taskRequestBody(company, PROPOSAL, NOW)).toMatchObject({ ok: true, body: { companyId: "c1" } });
  });

  it("asks for a fix instead of sending: empty title, bad date, a time already passed", () => {
    expect(taskRequestBody(PROPOSAL, { ...PROPOSAL, title: "   " }, NOW)).toEqual({ ok: false, message: "Give the task a title." });
    expect(taskRequestBody(PROPOSAL, { ...PROPOSAL, date: "" }, NOW)).toEqual({ ok: false, message: "Pick a valid date and time." });
    expect(taskRequestBody(PROPOSAL, { ...PROPOSAL, date: "2026-12-03", time: "09:00" }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining("passed") });
  });
});

describe("chart helpers (D178)", () => {
  const points = [
    { label: "Oct 2026", value: 50000, display: "₹ 50,000.00" },
    { label: "Nov 2026", value: 0, display: "₹ 0.00" },
    { label: "Dec 2026", value: 100000, display: "₹ 1,00,000.00" },
  ];

  it("the accessible summary reads every point exactly as the CRM wrote it", () => {
    expect(chartSummary({ title: "Won revenue by month", chart: "line", points })).toBe(
      "Line chart, Won revenue by month. Oct 2026: ₹ 50,000.00; Nov 2026: ₹ 0.00; Dec 2026: ₹ 1,00,000.00.",
    );
  });

  it("places line points from a zero baseline, evenly across the width", () => {
    const placed = linePoints(points, { width: 320, height: 132, top: 22, bottom: 22, side: 10 });
    expect(placed.map((point) => point.x)).toEqual([10, 160, 310]);
    expect(placed[1]!.y).toBe(110); // zero sits on the baseline
    expect(placed[2]!.y).toBe(22); // the peak touches the top
    expect(placed[0]!.y).toBe(66);
    expect(placed.map((point) => point.display)).toEqual(points.map((point) => point.display));
  });
});

describe("answer text and sources (D183)", () => {
  it("marks amounts, percentages and large numbers without changing the text", () => {
    const text = "Won ₹ 2,50,000.00 (42%) from 1,20,000 visits in 3 deals, Rs.500 more.";
    const runs = splitFigures(text);
    expect(runs.map((run) => run.text).join("")).toBe(text);
    expect(runs.filter((run) => run.figure).map((run) => run.text)).toEqual(["₹ 2,50,000.00", "42%", "1,20,000", "Rs.500"]);
  });

  it("preparing a task is not a data source", () => {
    expect(sourcesLabel(["propose_task"])).toBeNull();
    expect(sourcesLabel(["get_record", "propose_task"])).toBe("Sources: Record details");
  });
});

describe("voice input helpers (D182)", () => {
  it("finds the browser's recognition, standard or webkit-prefixed, and nothing elsewhere", () => {
    class Recognition {}
    expect(speechRecognitionConstructor({ SpeechRecognition: Recognition })).toBe(Recognition);
    expect(speechRecognitionConstructor({ webkitSpeechRecognition: Recognition })).toBe(Recognition);
    expect(speechRecognitionConstructor({})).toBeNull();
    expect(speechRecognitionConstructor(undefined)).toBeNull();
  });

  it("remembers the language, ignores junk, and survives blocked storage", () => {
    expect(readVoiceLanguage()).toBe(DEFAULT_VOICE_LANGUAGE);
    saveVoiceLanguage("ta-IN");
    expect(window.localStorage.getItem(VOICE_LANGUAGE_KEY)).toBe("ta-IN");
    expect(readVoiceLanguage()).toBe("ta-IN");
    window.localStorage.setItem(VOICE_LANGUAGE_KEY, "fr-FR");
    expect(readVoiceLanguage()).toBe(DEFAULT_VOICE_LANGUAGE);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readVoiceLanguage()).toBe(DEFAULT_VOICE_LANGUAGE);
    expect(() => saveVoiceLanguage("hi-IN")).not.toThrow();
  });

  it("friendly lines for each problem; none when the person stopped it", () => {
    expect(voiceErrorMessage("not-allowed")).toContain("Microphone access is blocked");
    expect(voiceErrorMessage("no-speech")).toContain("didn't catch anything");
    expect(voiceErrorMessage("audio-capture")).toContain("No microphone");
    expect(voiceErrorMessage("aborted")).toBeNull();
    expect(voiceErrorMessage("something-new")).toContain("type your question");
  });

  it("adds what was heard after what was already typed", () => {
    expect(joinTranscript("", "  show my   deals ")).toBe("show my deals");
    expect(joinTranscript("Hello ", "show my deals")).toBe("Hello show my deals");
    expect(joinTranscript("Hello", "   ")).toBe("Hello");
  });
});

describe("task card state on the conversation (D190)", () => {
  const proposal: AssistantTaskProposal = {
    kind: "task",
    title: "Follow up with Meera Iyer",
    date: "2099-12-04",
    time: "10:00",
    dueAt: "2099-12-04T04:30:00.000Z",
    timeZone: "Asia/Kolkata",
    record: { type: "deal", id: "d-1", label: "Acme rollout" },
  };

  it("starts from the proposal; created and cancelled cards have no draft", () => {
    const start = initialTaskCardState(proposal);
    expect(start).toEqual({ kind: "editing", draft: { title: "Follow up with Meera Iyer", date: "2099-12-04", time: "10:00" }, problem: null });
    expect(cardDraft(start)).toEqual(start.kind === "editing" ? start.draft : null);
    expect(cardDraft({ kind: "created", taskId: "t1", title: "x", date: "2099-12-04", time: "10:00" })).toBeNull();
    expect(cardDraft({ kind: "cancelled" })).toBeNull();
  });

  it("updateTurn changes one answer only, and ignores an id New chat already cleared", () => {
    const turns: ChatTurn[] = [
      { id: "a", role: "user", content: "q" },
      { id: "b", role: "assistant", content: "r" },
    ];
    const next = updateTurn(turns, "b", { taskCard: { kind: "cancelled" }, feedback: { kind: "done", rating: "UP" } });
    expect(next[0]).toBe(turns[0]);
    expect(next[1]).toMatchObject({ taskCard: { kind: "cancelled" }, feedback: { kind: "done", rating: "UP" } });
    expect(updateTurn(turns, "gone", { taskCard: { kind: "cancelled" } })).toBe(turns);
  });

  it("the duplicate check asks for open tasks at that exact moment on that record, for this person", () => {
    const query = new URL(duplicateCheckPath(proposal, proposal.dueAt, "u1"), "http://x").searchParams;
    expect(Object.fromEntries(query)).toEqual({
      type: "TASK",
      status: "OPEN",
      dueFrom: proposal.dueAt,
      dueTo: proposal.dueAt,
      dealId: "d-1",
      sort: "createdAt:desc",
      pageSize: "20",
      assigneeId: "u1",
    });
  });

  it("a duplicate is the same title (any case or spacing at the ends), same due moment, same creator, within 10 minutes", () => {
    const now = new Date("2026-12-03T10:00:00.000Z");
    const task = { id: "t1", subject: "  follow up with meera iyer ", dueAt: "2099-12-04T04:30:00.000Z", createdById: "u1", createdAt: "2026-12-03T09:55:00.000Z" };
    const match = { title: "Follow up with Meera Iyer", dueAt: proposal.dueAt, userId: "u1" };
    expect(findRecentDuplicate([task], match, now)).toBe(task);
    expect(findRecentDuplicate([{ ...task, createdById: "u2" }], match, now)).toBeNull();
    expect(findRecentDuplicate([{ ...task, subject: "Something else" }], match, now)).toBeNull();
    expect(findRecentDuplicate([{ ...task, dueAt: "2099-12-04T05:30:00.000Z" }], match, now)).toBeNull();
    expect(findRecentDuplicate([{ ...task, createdAt: new Date(now.getTime() - DUPLICATE_WINDOW_MS - 1000).toISOString() }], match, now)).toBeNull();
    expect(findRecentDuplicate([{ ...task, dueAt: null }], match, now)).toBeNull();
  });
});
