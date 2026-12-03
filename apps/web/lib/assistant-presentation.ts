import {
  AI_ASSISTANT_NAME,
  ASSISTANT_MAX_MESSAGES,
  ASSISTANT_PRIOR_ANSWER_MAX,
  ASSISTANT_TOOL_SOURCE_LABELS,
  type AssistantBlock,
  type AssistantContext,
  type AssistantFallbackReason,
  type AssistantLink,
  type AssistantLinkType,
  type AssistantTaskProposal,
  type AssistantToolName,
} from "@growspark/shared";
import type { TaskCardState } from "@/lib/assistant-task";

/**
 * Pure helpers for the assistant panel (AI Day 3, D147-D151). No React here,
 * so each rule is unit-tested on its own. The assistant's name always comes
 * from AI_ASSISTANT_NAME (D147).
 */

/** "Ask <name>": the top-bar button, the launcher's label and aria-label. */
export const ASK_LABEL = `Ask ${AI_ASSISTANT_NAME}`;
/**
 * The panel header's second line (D162, D183): short, so it fits on one line
 * beside the header buttons at the panel's width and on a phone.
 */
export const ASSISTANT_SUBTITLE = "Insights, answers and tasks";
/**
 * The empty panel's introduction (D183). Truthful: the assistant looks things
 * up and explains, and the only thing it can prepare is a task, which nothing
 * saves until the person confirms it on the card.
 */
export const ASSISTANT_GREETING =
  "I can look up your leads, deals, pipeline, revenue and tasks, explain how to use the CRM, and add follow-up tasks for you once you confirm. Plain words are fine.";
/** The loading line in the panel header and the waiting bubble (D160). */
export const WORKING_LABEL = `${AI_ASSISTANT_NAME} is working on it`;

/** The button under our own fallback answer that asks the same question again (D186). */
export const TRY_AGAIN_LABEL = "Try again";
/** What a screen reader hears for that button. */
export const TRY_AGAIN_ARIA_LABEL = "Try again: ask the same question again";

/**
 * "Try again" shows under a fallback answer unless the AI limit was reached,
 * where asking again at once would only be refused (D186).
 */
export function canTryAgain(turn: Pick<ChatTurn, "fallback" | "fallbackReason">): boolean {
  return Boolean(turn.fallback) && turn.fallbackReason !== "limit";
}

/** A table with no rows or a chart with fewer than two points is not shown (D186). */
export function blockHasData(block: AssistantBlock | null | undefined): block is AssistantBlock {
  if (!block) return false;
  return block.kind === "table" ? block.rows.length > 0 : block.points.length >= 2;
}

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  links?: AssistantLink[];
  toolsUsed?: AssistantToolName[];
  /** True when the server wrote the reply from tool results because the AI could not finish. */
  fallback?: boolean;
  /** Why the AI could not finish (D186); the reply's first line already says it in words. */
  fallbackReason?: AssistantFallbackReason | null;
  /** One table or chart built by the server from real rows (D178). */
  block?: AssistantBlock | null;
  /** Up to three suggested next questions (D178); shown under the latest answer only. */
  followUps?: string[];
  /** A task to confirm on a card (D179); nothing is saved until the person clicks Create task. */
  action?: AssistantTaskProposal | null;
  /** The question's length, for feedback (D180): the text itself is never sent with a rating. */
  questionLength?: number;
  /**
   * The task card's state (D190), kept here so it survives closing the panel
   * and moving between pages. Absent until the card is first touched.
   */
  taskCard?: TaskCardState;
  /** The thumbs state (D190), kept here for the same reason. */
  feedback?: FeedbackState;
}

/** Thumbs up/down on one answer (D180, D190). "done" keeps the chosen rating selected. */
export type FeedbackState =
  | { kind: "idle" }
  | { kind: "reason" }
  | { kind: "sending"; rating: "UP" | "DOWN" }
  | { kind: "done"; rating: "UP" | "DOWN" }
  | { kind: "failed" };

/** One answer's fields replaced, every other turn untouched; an id no longer in the list (New chat) changes nothing. */
export function updateTurn(turns: ChatTurn[], id: string, patch: Partial<Pick<ChatTurn, "taskCard" | "feedback">>): ChatTurn[] {
  if (!turns.some((turn) => turn.id === id)) return turns;
  return turns.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn));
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

/** "Sources: Leads, Deals" — tool names in the order used, as plain words. */
export function sourcesLabel(tools: AssistantToolName[] | undefined): string | null {
  // Preparing a task reads no data, so it is not a source (D179).
  const data = (tools ?? []).filter((tool) => tool !== "propose_task");
  if (data.length === 0) return null;
  const labels = [...new Set(data.map((tool) => ASSISTANT_TOOL_SOURCE_LABELS[tool] ?? tool))];
  return `Sources: ${labels.join(", ")}`;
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

// --- Answer text ------------------------------------------------------------

/** A run of text; `strong` when the model wrapped it in **double asterisks**. */
export interface InlineSpan {
  text: string;
  strong?: true;
}

export type ReplyBlock =
  | { kind: "paragraph"; spans: InlineSpan[] }
  | { kind: "bullets"; items: InlineSpan[][] }
  | { kind: "steps"; items: InlineSpan[][] };

/**
 * **bold** becomes a strong span; other markdown markers (__, `) are
 * dropped. The result is plain strings that React escapes, so HTML in a
 * reply is always shown as text, never interpreted (D151).
 */
export function parseInline(line: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  const parts = line.replace(/__|`/g, "").split(/\*\*(.+?)\*\*/g);
  parts.forEach((part, index) => {
    const text = index % 2 === 1 ? part : part.replace(/\*\*/g, "");
    if (text === "") return;
    spans.push(index % 2 === 1 ? { text, strong: true } : { text });
  });
  return spans;
}

/**
 * The model writes plain text with "- " bullets and "1. " steps. Bullets
 * ("- ", "* ", "• ") become a bulleted list, numbered lines become numbered
 * steps, everything else a paragraph.
 */
export function parseReply(text: string): ReplyBlock[] {
  const blocks: ReplyBlock[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") continue;
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const step = /^\d+[.)]\s+(.*)$/.exec(line);
    const kind = bullet ? "bullets" : step ? "steps" : null;
    if (kind) {
      const item = parseInline((bullet ?? step)![1]!);
      const last = blocks[blocks.length - 1];
      if (last?.kind === kind) last.items.push(item);
      else blocks.push({ kind, items: [item] });
    } else {
      blocks.push({ kind: "paragraph", spans: parseInline(line) });
    }
  }
  return blocks;
}

/** A run of answer text, with figures marked so they can be set in tabular numerals (D183). */
export interface TextRun {
  text: string;
  figure?: true;
}

/** Money (₹ 2,50,000.00, Rs 500, $1,200), percentages (42%) and grouped numbers (1,20,000). */
const FIGURE = /((?:₹|Rs\.?|INR|\$|€|£)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?%|\d{1,3}(?:,\d{2,3})+(?:\.\d+)?)/g;

/** Splits text so amounts, percentages and large numbers stand out a little; never changes the text. */
export function splitFigures(text: string): TextRun[] {
  const runs: TextRun[] = [];
  text.split(FIGURE).forEach((part, index) => {
    if (part === "") return;
    runs.push(index % 2 === 1 ? { text: part, figure: true } : { text: part });
  });
  return runs;
}

// --- Starter questions (D150) -------------------------------------------------

export type StarterIcon = "tasks" | "leads" | "deals" | "pipeline" | "revenue" | "record" | "guide";

export interface Starter {
  question: string;
  icon: StarterIcon;
}

const OVERDUE: Starter = { question: "What's overdue for me?", icon: "tasks" };
const LEADS_TODAY: Starter = { question: "Which leads need attention today?", icon: "leads" };
const DEALS_MONTH: Starter = { question: "Which deals close this month?", icon: "deals" };
const REVENUE: Starter = { question: "How much revenue did we win last quarter?", icon: "revenue" };
const PIPELINE: Starter = { question: "What is my pipeline worth by stage?", icon: "pipeline" };
const HOT_LEADS: Starter = { question: "Show my hot leads", icon: "leads" };
const SOURCES: Starter = { question: "Which lead sources converted best this quarter?", icon: "pipeline" };
const OPEN_DEALS: Starter = { question: "Show my open deals", icon: "deals" };
const DUE_TODAY: Starter = { question: "What's due today?", icon: "tasks" };
const UPCOMING: Starter = { question: "Show my upcoming tasks", icon: "tasks" };
const REVENUE_MONTHS: Starter = { question: "Show won revenue by month this year", icon: "revenue" };

/** List pages get their own questions first (D183). */
const PAGE_STARTERS: Record<string, readonly Starter[]> = {
  "/leads": [LEADS_TODAY, HOT_LEADS, SOURCES],
  "/deals": [DEALS_MONTH, OPEN_DEALS, PIPELINE],
  "/tasks": [OVERDUE, DUE_TODAY, UPCOMING],
  "/reports": [REVENUE, REVENUE_MONTHS, PIPELINE],
};

/** On a lead or deal page: a catch-up and a task for this record (D181, D179). */
export function recordStarters(recordType: AssistantContext["recordType"]): Starter[] {
  return [
    { question: `Catch me up on this ${recordType}`, icon: "record" },
    { question: "Add a follow-up task for tomorrow", icon: "tasks" },
  ];
}

/** The general data starters, in order. */
export const STARTER_QUESTIONS: readonly Starter[] = [OVERDUE, LEADS_TODAY, DEALS_MONTH, PIPELINE];

/** Questions about using the app (answered from the built-in guide, no lookups; D142). */
export const HOW_TO_STARTERS: readonly Starter[] = [
  { question: "How do I convert a lead?", icon: "guide" },
  { question: "What is the Reports module for?", icon: "guide" },
];

/** How many data starters the empty state shows. */
const DATA_STARTER_COUNT = 4;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The lead or deal page the user is on, from the URL only: /leads/<id> or
 * /deals/<id> with a real id (not /leads/import). Only the type and id are
 * ever sent; the server checks both (D150).
 */
export function recordContextFromPath(pathname: string): AssistantContext | null {
  const match = /^\/(leads|deals)\/([^/]+)\/?$/.exec(pathname);
  if (!match || !UUID.test(match[2]!)) return null;
  return { recordType: match[1] === "leads" ? "lead" : "deal", recordId: match[2]!.toLowerCase() };
}

/** The page's own questions first, then the general set, without repeats. */
export function startersForPath(pathname: string): Starter[] {
  const record = recordContextFromPath(pathname);
  const path = pathname.replace(/\/+$/, "") || "/";
  const first: readonly Starter[] = record ? recordStarters(record.recordType) : (PAGE_STARTERS[path] ?? []);
  const seen = new Set(first.map((starter) => starter.question));
  const rest = STARTER_QUESTIONS.filter((starter) => !seen.has(starter.question));
  return [...first, ...rest].slice(0, DATA_STARTER_COUNT);
}

// --- Small helpers ----------------------------------------------------------------

/** The first word of the signed-in user's name, for "Hi Priya". Null when there is none. */
export function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
}

export function isMacPlatform(platform: string | undefined): boolean {
  return /mac|iphone|ipad/i.test(platform ?? "");
}

/** "Ctrl+J" or "⌘J". */
export function shortcutLabel(mac: boolean): string {
  return mac ? "⌘J" : "Ctrl+J";
}

/** The launcher's keycap (D156): "Ctrl J", or "Cmd J" on a Mac. */
export function keycapLabel(mac: boolean): string {
  return mac ? "Cmd J" : "Ctrl J";
}

/** The launcher's second line (D156): about this record on a lead or deal page. */
export function launcherSubtitle(pathname: string): string {
  const record = recordContextFromPath(pathname);
  return record ? `Ask about this ${record.recordType}` : "Your CRM assistant";
}

/**
 * Ctrl+J (Cmd+J on a Mac) toggles the panel (D149). It does nothing while the
 * user types in another field (an input, a select, a text area or an
 * editable region outside the panel), so it never fights a form.
 */
export function isToggleShortcut(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  mac: boolean,
  target: EventTarget | null,
  ownInput: Element | null,
): boolean {
  if (event.key.toLowerCase() !== "j" || event.altKey || event.shiftKey) return false;
  if (mac ? !event.metaKey : !event.ctrlKey) return false;
  if (target instanceof Element && target !== ownInput) {
    if (target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return false;
  }
  return true;
}

/** localStorage key: the first-visit welcome card has been shown (D157). */
export const WELCOME_SEEN_KEY = "growspark.airaWelcomeSeen";

/**
 * Browser storage can be missing or blocked (private window); never let that
 * break anything. Unknown counts as seen, so a browser that cannot remember
 * is not greeted again on every page load.
 */
export function readWelcomeSeen(): boolean {
  try {
    return window.localStorage.getItem(WELCOME_SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function markWelcomeSeen(): void {
  try {
    window.localStorage.setItem(WELCOME_SEEN_KEY, "1");
  } catch {
    // Remembering is a convenience only.
  }
}
