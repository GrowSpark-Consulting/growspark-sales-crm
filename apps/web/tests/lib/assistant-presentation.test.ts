import { describe, expect, it } from "vitest";
import { ASSISTANT_MAX_MESSAGES, ASSISTANT_PRIOR_ANSWER_MAX } from "@growspark/shared";
import { buildRequestMessages, HOW_TO_STARTERS, parseReply, recordHref, sourcesLabel, STARTER_QUESTIONS } from "@/lib/assistant-presentation";

describe("assistant presentation helpers", () => {
  it("builds record links for every type", () => {
    expect(recordHref({ type: "lead", id: "a" })).toBe("/leads/a");
    expect(recordHref({ type: "deal", id: "b" })).toBe("/deals/b");
    expect(recordHref({ type: "contact", id: "c" })).toBe("/contacts/c");
    expect(recordHref({ type: "company", id: "d" })).toBe("/companies/d");
    expect(recordHref({ type: "quotation", id: "e" })).toBe("/quotations/e");
  });

  it("names the data sources once each, in order", () => {
    expect(sourcesLabel(["list_leads", "list_deals", "list_leads"])).toBe("Based on: Leads, Deals");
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

  it("turns bullets into lists and drops markdown emphasis (never HTML)", () => {
    expect(parseReply("You have **two** deals:\n- Acme\n* Beta\n\n1. Gamma\nThat is all.")).toEqual([
      { kind: "paragraph", text: "You have two deals:" },
      { kind: "list", items: ["Acme", "Beta", "Gamma"] },
      { kind: "paragraph", text: "That is all." },
    ]);
    expect(parseReply("<b>bold</b>")).toEqual([{ kind: "paragraph", text: "<b>bold</b>" }]);
  });

  it("offers 4-6 data starters and 2 how-to starters", () => {
    expect(STARTER_QUESTIONS.length).toBeGreaterThanOrEqual(4);
    expect(STARTER_QUESTIONS.length).toBeLessThanOrEqual(6);
    expect(HOW_TO_STARTERS).toEqual(["How do I convert a lead?", "What is the Reports module for?"]);
  });
});
