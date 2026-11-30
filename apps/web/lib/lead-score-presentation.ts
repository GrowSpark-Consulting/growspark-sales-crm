import {
  AI_ERRORS,
  LEAD_SCORE_CONFIG,
  effectivePriority,
  isAiErrorCode,
  type LeadResponse,
  type LeadScoreSummary,
  type ScoreBand,
} from "@growspark/shared";

/**
 * AI lead scoring presentation (Day 2, D120; UI upgrade D121-D126). Small pure
 * functions only, so every mapping (band colours, gauge geometry, count-up,
 * headline, next action) is unit-tested without rendering anything.
 */

// --- Bands ------------------------------------------------------------------

const BAND_LABELS: Record<ScoreBand, string> = { HOT: "Hot", WARM: "Warm", COLD: "Cold" };

/**
 * Band tones (D121): Hot = clay accent, Warm = ochre warning, Cold = slate
 * info. Design tokens only, so light and dark themes both repaint; the badge
 * and gauge always show the word as well, so colour is never the only signal.
 */
const BAND_VARIANTS: Record<ScoreBand, "accent" | "warning" | "info"> = { HOT: "accent", WARM: "warning", COLD: "info" };
const BAND_COLORS: Record<ScoreBand, { solid: string; soft: string }> = {
  HOT: { solid: "var(--accent)", soft: "var(--accent-soft)" },
  WARM: { solid: "var(--warning)", soft: "var(--warning-soft)" },
  COLD: { solid: "var(--info)", soft: "var(--info-soft)" },
};

export function scoreBandLabel(band: ScoreBand): string {
  return BAND_LABELS[band];
}

export function scoreBandBadgeVariant(band: ScoreBand): "accent" | "warning" | "info" {
  return BAND_VARIANTS[band];
}

export function scoreBandColor(band: ScoreBand): { solid: string; soft: string } {
  return BAND_COLORS[band];
}

/** The band a plain number falls in (thresholds from the shared config). Status rules are the API's job. */
export function bandForValue(value: number): ScoreBand {
  if (value >= LEAD_SCORE_CONFIG.bands.hotMin) return "HOT";
  if (value >= LEAD_SCORE_CONFIG.bands.warmMin) return "WARM";
  return "COLD";
}

/** The three gauge zones, from the shared band thresholds so they never drift from the API. */
export function gaugeZones(): { band: ScoreBand; from: number; to: number }[] {
  const { warmMin, hotMin } = LEAD_SCORE_CONFIG.bands;
  return [
    { band: "COLD", from: 0, to: warmMin },
    { band: "WARM", from: warmMin, to: hotMin },
    { band: "HOT", from: hotMin, to: 100 },
  ];
}

// --- Gauge geometry (semicircle, 0 on the left, 100 on the right) -------------

export function clampScore(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** Angle in degrees: 180 at 0, 90 at 50, 0 at 100. */
export function gaugeAngle(value: number): number {
  return 180 - (clampScore(value) / 100) * 180;
}

export function gaugePoint(cx: number, cy: number, r: number, value: number): { x: number; y: number } {
  const radians = (gaugeAngle(value) * Math.PI) / 180;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return { x: round(cx + r * Math.cos(radians)), y: round(cy - r * Math.sin(radians)) };
}

/** SVG path for the arc between two values. Never more than a half circle, so the large-arc flag is always 0. */
export function gaugeArcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  const start = gaugePoint(cx, cy, r, from);
  const end = gaugePoint(cx, cy, r, to);
  return `M ${start.x} ${start.y} A ${r} ${r} 0 0 1 ${end.x} ${end.y}`;
}

// --- Count-up animation -------------------------------------------------------

export function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - clamped, 3);
}

/** The value shown at progress `t` (0..1) of an animation from `from` to `to`, rounded. */
export function countUpValue(from: number, to: number, t: number): number {
  return Math.round(from + (to - from) * easeOutCubic(t));
}

/** True when the user asked for less motion. False without matchMedia (tests, server render). */
export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

// --- Time ---------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days between `iso` and `now` (0 for today or the future); null without a date. */
export function daysSince(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / DAY_MS));
}

/** "Scored just now" / "Scored 5 minutes ago" / "Scored 2 days ago". */
export function scoredAgo(iso: string, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "Scored just now";
  const units: [number, string][] = [
    [60 * 60 * 24 * 365, "year"],
    [60 * 60 * 24 * 30, "month"],
    [60 * 60 * 24, "day"],
    [60 * 60, "hour"],
    [60, "minute"],
  ];
  for (const [size, unit] of units) {
    if (seconds >= size) {
      const count = Math.floor(seconds / size);
      return `Scored ${count} ${unit}${count === 1 ? "" : "s"} ago`;
    }
  }
  return "Scored just now";
}

/** Why a score is rules only, in plain words, from the API's `aiError` code. */
export function rulesOnlyExplanation(aiError: string | null): string | null {
  if (!aiError) return null;
  if (aiError === "AI_DISABLED") return "AI is turned off, so this score uses the rules only.";
  const reason = isAiErrorCode(aiError) ? AI_ERRORS[aiError].message : AI_ERRORS.AI_PROVIDER_ERROR.message;
  return `${reason} This score uses the rules only.`;
}

// --- Accessible text ------------------------------------------------------------

/** "Lead score 72 out of 100, Hot" (or "Lead not scored"). Used as the gauge's and badge's text alternative. */
export function scoreAriaLabel(value: number | null, band: ScoreBand | null): string {
  if (value === null) return band ? `Lead not scored, priority set to ${scoreBandLabel(band)}` : "Lead not scored";
  return `Lead score ${value} out of 100${band ? `, ${scoreBandLabel(band)}` : ""}`;
}

/** The compact badge data from a full lead (the list response already carries all of it). */
export function toScoreSummary(lead: Pick<LeadResponse, "score" | "priorityOverride">): LeadScoreSummary {
  return {
    value: lead.score?.value ?? null,
    band: effectivePriority(lead.priorityOverride?.band, lead.score?.band),
    scoreBand: lead.score?.band ?? null,
    overridden: lead.priorityOverride !== null,
    reasons: (lead.score?.reasons ?? []).slice(0, 2),
  };
}

// --- Headline and recommended next action (deterministic, no AI) ---------------

type InsightLead = Pick<LeadResponse, "status" | "score" | "priorityOverride" | "nextActivity" | "scoreDetails">;

function insightFacts(lead: InsightLead, now: Date) {
  const band = effectivePriority(lead.priorityOverride?.band, lead.score?.band);
  const next = lead.nextActivity ?? null;
  const quietDays = daysSince(lead.scoreDetails?.lastActivityAt ?? null, now);
  return { band, next, overdue: next?.isOverdue === true, quietDays };
}

/** One line under the gauge, e.g. "Warm lead, follow-up overdue". */
export function scoreHeadline(lead: InsightLead, now: Date = new Date()): string {
  const { band, next, overdue, quietDays } = insightFacts(lead, now);
  if (!band) return "Not scored yet";
  if (lead.status === "UNQUALIFIED") return "Cold lead, marked Unqualified";
  const word = `${scoreBandLabel(band)} lead`;
  if (overdue) return `${word}, follow-up overdue`;
  if (band !== "COLD" && quietDays !== null && quietDays >= 7) return `${word}, quiet for ${quietDays} days`;
  if (!next) return band === "COLD" ? `${word}, low priority for now` : `${word}, no next step planned`;
  return band === "HOT" ? `${word}, next step planned` : `${word}, on track`;
}

export type NextActionKind = "CALL" | "MESSAGE" | "TASK";

export interface NextAction {
  text: string;
  primary: NextActionKind;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * "Recommended next action" (D126): a rules-based suggestion from the band,
 * the last activity date and the next planned activity. Null when there is
 * nothing useful to say (unscored, converted, Unqualified).
 */
export function recommendedNextAction(lead: InsightLead, now: Date = new Date()): NextAction | null {
  const { band, next, overdue, quietDays } = insightFacts(lead, now);
  if (!band || lead.status === "CONVERTED" || lead.status === "UNQUALIFIED") return null;
  const quiet = quietDays === null ? "no activity logged yet" : `no activity for ${plural(quietDays, "day")}`;

  if (band === "HOT") {
    if (overdue) return { text: "Hot, follow-up overdue. Call today.", primary: "CALL" };
    if (quietDays === null || quietDays >= 3) return { text: `Hot, ${quiet}. Call today.`, primary: "CALL" };
    if (!next) return { text: "Hot, no next step planned. Schedule a call.", primary: "TASK" };
    return { text: "Hot and moving. Keep the next step on time.", primary: "MESSAGE" };
  }
  if (band === "WARM") {
    if (overdue) return { text: "Warm, follow-up overdue. Send a quick message.", primary: "MESSAGE" };
    if (quietDays === null || quietDays >= 7) return { text: `Warm, ${quiet}. Send a check-in.`, primary: "MESSAGE" };
    if (!next) return { text: "Warm, no next step planned. Create a follow-up task.", primary: "TASK" };
    return { text: "Warm and on track. Prepare for the next step.", primary: "MESSAGE" };
  }
  if (quietDays !== null && quietDays >= 30) return { text: `Cold, ${quiet}. A short check-in, or archive it.`, primary: "MESSAGE" };
  return { text: "Cold for now. A light-touch follow-up task is enough.", primary: "TASK" };
}

// --- How this score was built -------------------------------------------------

/**
 * The stacked bar under the gauge: widths in percent of 100 points. A positive
 * adjustment extends past the rules segment; a negative one is carved out of
 * its end. Widths always add up to the final score (or the rules score).
 */
export function scoreBuildSegments(rulePoints: number, adjustment: number | null): { rules: number; plus: number; minus: number } {
  const rules = clampScore(rulePoints);
  if (adjustment === null || adjustment === 0) return { rules, plus: 0, minus: 0 };
  if (adjustment > 0) return { rules, plus: clampScore(rules + adjustment) - rules, minus: 0 };
  const minus = rules - clampScore(rules + adjustment);
  return { rules: rules - minus, plus: 0, minus };
}

// --- Distribution (donut / stacked bar) ----------------------------------------

/**
 * The donut's parts. D132: CONVERTED is converted leads with no score: they
 * cannot be scored, so they get their own neutral part instead of counting as
 * "Not scored". It is not a filter.
 */
export type DistributionKey = ScoreBand | "UNSCORED" | "CONVERTED";

export const DISTRIBUTION_KEYS: DistributionKey[] = ["HOT", "WARM", "COLD", "UNSCORED", "CONVERTED"];

/** The parts that filter the list when picked (CONVERTED does not). */
export const FILTERABLE_DISTRIBUTION_KEYS: DistributionKey[] = ["HOT", "WARM", "COLD", "UNSCORED"];

export type DistributionCounts = Record<Exclude<DistributionKey, "CONVERTED">, number> & { CONVERTED?: number };

export function distributionLabel(key: DistributionKey): string {
  if (key === "UNSCORED") return "Not scored";
  if (key === "CONVERTED") return "Converted";
  return scoreBandLabel(key);
}

export function distributionColor(key: DistributionKey): string {
  if (key === "UNSCORED") return "var(--line-strong)";
  if (key === "CONVERTED") return "var(--ink-muted)";
  return scoreBandColor(key).solid;
}

/**
 * Donut segments as fractions of the total with their starting offset (both
 * 0..1), in the fixed Hot, Warm, Cold, Not scored, Converted order. Empty segments are
 * dropped; an all-zero total gives no segments.
 */
export function distributionSegments(counts: DistributionCounts): { key: DistributionKey; count: number; fraction: number; offset: number }[] {
  const total = DISTRIBUTION_KEYS.reduce((sum, key) => sum + Math.max(0, counts[key] ?? 0), 0);
  if (total === 0) return [];
  let offset = 0;
  const segments: { key: DistributionKey; count: number; fraction: number; offset: number }[] = [];
  for (const key of DISTRIBUTION_KEYS) {
    const count = Math.max(0, counts[key] ?? 0);
    if (count === 0) continue;
    const fraction = count / total;
    segments.push({ key, count, fraction, offset });
    offset += fraction;
  }
  return segments;
}

// --- Bulk "Score with AI" on selected leads (D132) ------------------------------

/** What the leads list remembers about each selected lead, so the dialog can count without another request. */
export interface ScoreSelectionItem {
  id: string;
  /** Has a saved score. */
  scored: boolean;
  /** The lead or its activities changed after that score (D117). */
  stale: boolean;
}

export function scoreSelectionItem(lead: { id: string; score: unknown; scoreStale?: boolean }): ScoreSelectionItem {
  const scored = lead.score != null;
  return { id: lead.id, scored, stale: scored && lead.scoreStale === true };
}

/** Splits a selection into new (never scored), stale (changed since scored) and already scored and unchanged. */
export function classifyScoreSelection(items: ScoreSelectionItem[]): { unscored: number; stale: number; unchanged: number } {
  const counts = { unscored: 0, stale: 0, unchanged: 0 };
  for (const item of items) {
    if (!item.scored) counts.unscored += 1;
    else if (item.stale) counts.stale += 1;
    else counts.unchanged += 1;
  }
  return counts;
}

/**
 * The ids to send, in selection order. New and stale leads are always scored;
 * scored, unchanged leads only when `skipUnchanged` is off. One AI call per id.
 */
export function idsToScore(items: ScoreSelectionItem[], skipUnchanged: boolean): string[] {
  return items.filter((item) => !skipUnchanged || !item.scored || item.stale).map((item) => item.id);
}
