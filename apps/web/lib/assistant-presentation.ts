import {
  ASSISTANT_MAX_MESSAGES,
  ASSISTANT_PRIOR_ANSWER_MAX,
  ASSISTANT_TOOL_SOURCE_LABELS,
  type AssistantLink,
  type AssistantLinkType,
  type AssistantToolName,
} from "@growspark/shared";

/**
 * Pure helpers for the "Ask AI" panel (AI Day 3). No React here, so each
 * rule is unit-tested on its own.
 */

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  links?: AssistantLink[];
  toolsUsed?: AssistantToolName[];
  /** True when the server wrote the reply from tool results because the AI could not finish. */
  fallback?: boolean;
}

const RECORD_PATHS: Record<AssistantLinkType, string> = {
  lead: "/leads",
  deal: "/deals",
  contact: "/contacts",
  company: "/companies",
  quotation: "/quotations",
};

export const RECORD_TYPE_LABELS: Record<AssistantLinkType, string> = {
  lead: "Lead",
  deal: "Deal",
  contact: "Contact",
  company: "Company",
  quotation: "Quotation",
};

export function recordHref(link: Pick<AssistantLink, "type" | "id">): string {
  return `${RECORD_PATHS[link.type]}/${encodeURIComponent(link.id)}`;
}

/** "Based on: Leads, Deals" — tool names in the order used, as plain words. */
export function sourcesLabel(tools: AssistantToolName[] | undefined): string | null {
  if (!tools || tools.length === 0) return null;
  const labels = [...new Set(tools.map((tool) => ASSISTANT_TOOL_SOURCE_LABELS[tool] ?? tool))];
  return `Based on: ${labels.join(", ")}`;
}

/**
 * What the server receives: the last turns (at most ASSISTANT_MAX_MESSAGES),
 * starting with a question, earlier answers clipped to the server's limit.
 * Links and sources stay in the browser.
 */
export function buildRequestMessages(turns: Pick<ChatTurn, "role" | "content">[]): { role: "user" | "assistant"; content: string }[] {
  let recent = turns.slice(-ASSISTANT_MAX_MESSAGES);
  while (recent.length > 0 && recent[0]!.role !== "user") recent = recent.slice(1);
  return recent.map((turn) => ({
    role: turn.role,
    content: turn.role === "assistant" && turn.content.length > ASSISTANT_PRIOR_ANSWER_MAX ? turn.content.slice(0, ASSISTANT_PRIOR_ANSWER_MAX) : turn.content,
  }));
}

export type ReplyBlock = { kind: "paragraph"; text: string } | { kind: "list"; items: string[] };

/**
 * The model is told to write plain text with "- " bullets. Bullets ("- ",
 * "* ", "• ", "1. ") become a list; everything else is a paragraph. Markdown
 * emphasis markers are dropped, never interpreted as HTML.
 */
export function parseReply(text: string): ReplyBlock[] {
  const blocks: ReplyBlock[] = [];
  const clean = (line: string) => line.replace(/\*\*|__|`/g, "").trim();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") continue;
    const bullet = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      const item = clean(bullet[1]!);
      const last = blocks[blocks.length - 1];
      if (last?.kind === "list") last.items.push(item);
      else blocks.push({ kind: "list", items: [item] });
    } else {
      blocks.push({ kind: "paragraph", text: clean(line) });
    }
  }
  return blocks;
}

/** Questions about the user's data (answered with lookups). */
export const STARTER_QUESTIONS = [
  "What's overdue for me?",
  "Which leads need attention today?",
  "Which deals close this month?",
  "What is my pipeline worth by stage?",
  "How much revenue did we win last quarter?",
  "How many leads came from the website this week?",
] as const;

/** Questions about using the app (answered from the built-in guide, no lookups; D142). */
export const HOW_TO_STARTERS = ["How do I convert a lead?", "What is the Reports module for?"] as const;
