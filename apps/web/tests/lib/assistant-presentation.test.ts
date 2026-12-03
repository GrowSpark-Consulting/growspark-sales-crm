import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_ASSISTANT_NAME, ASSISTANT_MAX_MESSAGES, ASSISTANT_PRIOR_ANSWER_MAX } from "@growspark/shared";
import {
  ASK_LABEL,
  ASSISTANT_SUBTITLE,
  WORKING_LABEL,
  HOW_TO_STARTERS,
  STARTER_QUESTIONS,
  buildRequestMessages,
  firstName,
  isMacPlatform,
  isToggleShortcut,
  keycapLabel,
  launcherSubtitle,
  markWelcomeSeen,
  readWelcomeSeen,
  WELCOME_SEEN_KEY,
  parseInline,
  parseReply,
  recordContextFromPath,
  recordHref,
  shortcutLabel,
  sourcesLabel,
  startersForPath,
} from "@/lib/assistant-presentation";

const ID = "3f2b8c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b";

describe("assistant presentation helpers", () => {
  it("the button label reads the name constant", () => {
    expect(ASK_LABEL).toBe(`Ask ${AI_ASSISTANT_NAME}`);
    expect(WORKING_LABEL).toBe(`${AI_ASSISTANT_NAME} is working on it`);
    expect(ASSISTANT_SUBTITLE).toBe("Insights, answers and tasks");
  });

  it("builds record links for every type", () => {
    expect(recordHref({ type: "lead", id: "a" })).toBe("/leads/a");
    expect(recordHref({ type: "deal", id: "b" })).toBe("/deals/b");
    expect(recordHref({ type: "contact", id: "c" })).toBe("/contacts/c");
    expect(recordHref({ type: "company", id: "d" })).toBe("/companies/d");
    expect(recordHref({ type: "quotation", id: "e" })).toBe("/quotations/e");
  });

  it("names the data sources once each, in order", () => {
    expect(sourcesLabel(["list_leads", "list_deals", "list_leads"])).toBe("Sources: Leads, Deals");
    expect(sourcesLabel([])).toBeNull();
    expect(sourcesLabel(undefined)).toBeNull();
  });

  it("sends at most the last 10 turns, starting with a question, earlier answers clipped", () => {
    const turns = Array.from({ length: 13 }, (_, index) => ({
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content: index === 11 ? "x".repeat(ASSISTANT_PRIOR_ANSWER_MAX + 50) : `turn ${index}`,
    }));
    const sent = buildRequestMessages(turns);
    expect(sent.length).toBeLessThanOrEqual(ASSISTANT_MAX_MESSAGES);
    expect(sent[0]!.role).toBe("user");
    expect(sent[sent.length - 1]).toEqual({ role: "user", content: "turn 12" });
    expect(sent.find((turn) => turn.content.startsWith("xxx"))!.content).toHaveLength(ASSISTANT_PRIOR_ANSWER_MAX);
  });

  it("parses paragraphs, bullets and numbered steps; **bold** becomes a strong span", () => {
    expect(parseReply("You have **two** deals:\n- Acme\n* Beta\n\n1. Gamma\n2) Delta\nThat is all.")).toEqual([
      { kind: "paragraph", spans: [{ text: "You have " }, { text: "two", strong: true }, { text: " deals:" }] },
      { kind: "bullets", items: [[{ text: "Acme" }], [{ text: "Beta" }]] },
      { kind: "steps", items: [[{ text: "Gamma" }], [{ text: "Delta" }]] },
      { kind: "paragraph", spans: [{ text: "That is all." }] },
    ]);
  });

  it("keeps HTML as plain text and drops stray markdown markers", () => {
    expect(parseReply("<b>bold</b>")).toEqual([{ kind: "paragraph", spans: [{ text: "<b>bold</b>" }] }]);
    expect(parseInline("a **b `c` ** __d__ **unclosed")).toEqual([{ text: "a " }, { text: "b c ", strong: true }, { text: " d unclosed" }]);
  });

  it("reads a lead or deal page from the URL only, with a real id", () => {
    expect(recordContextFromPath(`/leads/${ID}`)).toEqual({ recordType: "lead", recordId: ID });
    expect(recordContextFromPath(`/deals/${ID.toUpperCase()}/`)).toEqual({ recordType: "deal", recordId: ID });
    for (const path of ["/leads", "/leads/import", `/leads/${ID}/edit`, `/companies/${ID}`, "/deals/not-an-id", "/"]) {
      expect(recordContextFromPath(path), path).toBeNull();
    }
  });

  it("chooses starters by page: the page's questions first, then the general set, 4 in all, no repeats", () => {
    const first = (path: string) => startersForPath(path)[0]!.question;
    expect(first("/leads")).toBe("Which leads need attention today?");
    expect(first("/deals")).toBe("Which deals close this month?");
    expect(first("/tasks")).toBe("What's overdue for me?");
    expect(first("/reports")).toBe("How much revenue did we win last quarter?");
    expect(first(`/leads/${ID}`)).toBe("Catch me up on this lead");
    expect(first(`/deals/${ID}`)).toBe("Catch me up on this deal");
    // Record pages: a catch-up and a task for this record (D181, D179).
    expect(startersForPath(`/deals/${ID}`)[1]!.question).toBe("Add a follow-up task for tomorrow");
    // List pages: three of their own (D183).
    expect(startersForPath("/tasks").slice(0, 3).map((starter) => starter.question)).toEqual(["What's overdue for me?", "What's due today?", "Show my upcoming tasks"]);
    expect(startersForPath("/reports/").slice(0, 2).map((starter) => starter.question)).toEqual([
      "How much revenue did we win last quarter?",
      "Show won revenue by month this year",
    ]);
    expect(startersForPath("/companies").map((starter) => starter.question)).toEqual(STARTER_QUESTIONS.map((starter) => starter.question));
    for (const path of ["/", "/leads", "/deals", "/tasks", "/reports", `/leads/${ID}`, `/deals/${ID}`]) {
      const questions = startersForPath(path).map((starter) => starter.question);
      expect(questions).toHaveLength(4);
      expect(new Set(questions).size).toBe(4);
    }
    expect(HOW_TO_STARTERS.map((starter) => starter.question)).toEqual(["How do I convert a lead?", "What is the Reports module for?"]);
  });

  it("first name for the greeting", () => {
    expect(firstName("Priya Shah")).toBe("Priya");
    expect(firstName("  Ravi ")).toBe("Ravi");
    expect(firstName("")).toBeNull();
    expect(firstName(undefined)).toBeNull();
  });

  it("Ctrl+J (Cmd+J on a Mac), not with Shift or Alt, not in another text field", () => {
    const key = (extra: Partial<KeyboardEvent>) => ({ key: "j", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra });
    const own = document.createElement("textarea");
    const other = document.createElement("input");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const plainButton = document.createElement("button");

    expect(isToggleShortcut(key({ ctrlKey: true }), false, document.body, own)).toBe(true);
    expect(isToggleShortcut(key({ key: "J", ctrlKey: true }), false, plainButton, own)).toBe(true);
    expect(isToggleShortcut(key({ ctrlKey: true }), false, own, own)).toBe(true);
    expect(isToggleShortcut(key({ ctrlKey: true }), false, other, own)).toBe(false);
    expect(isToggleShortcut(key({ ctrlKey: true }), false, editable, own)).toBe(false);
    expect(isToggleShortcut(key({ ctrlKey: true, shiftKey: true }), false, document.body, own)).toBe(false);
    expect(isToggleShortcut(key({ metaKey: true }), false, document.body, own)).toBe(false);
    expect(isToggleShortcut(key({ metaKey: true }), true, document.body, own)).toBe(true);
    expect(isToggleShortcut(key({ ctrlKey: true }), true, document.body, own)).toBe(false);
    expect(isToggleShortcut(key({ key: "k", ctrlKey: true }), false, document.body, own)).toBe(false);

    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("Win32")).toBe(false);
    expect(shortcutLabel(true)).toBe("⌘J");
    expect(shortcutLabel(false)).toBe("Ctrl+J");
    expect(keycapLabel(false)).toBe("Ctrl J");
    expect(keycapLabel(true)).toBe("Cmd J");
  });

  it("the launcher's second line follows the page", () => {
    expect(launcherSubtitle("/")).toBe("Your CRM assistant");
    expect(launcherSubtitle("/leads")).toBe("Your CRM assistant");
    expect(launcherSubtitle(`/leads/${ID}`)).toBe("Ask about this lead");
    expect(launcherSubtitle(`/deals/${ID}`)).toBe("Ask about this deal");
  });

  describe("welcome 'seen' flag", () => {
    afterEach(() => {
      vi.restoreAllMocks();
      window.localStorage.clear();
    });

    it("is remembered in localStorage under its own key", () => {
      expect(WELCOME_SEEN_KEY).toBe("growspark.airaWelcomeSeen");
      expect(readWelcomeSeen()).toBe(false);
      markWelcomeSeen();
      expect(window.localStorage.getItem(WELCOME_SEEN_KEY)).toBe("1");
      expect(readWelcomeSeen()).toBe(true);
    });

    it("blocked storage counts as seen and never throws", () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      expect(readWelcomeSeen()).toBe(true);
      expect(() => markWelcomeSeen()).not.toThrow();
    });
  });
});
