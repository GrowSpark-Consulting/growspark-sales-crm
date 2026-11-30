import type { LeadScoreReason, LeadStatus, ScoreBand } from '@growspark/shared';
import { LEAD_SCORE_CONFIG as C, type LeadScoreSignal } from './scoring-config.js';

/**
 * The rules half of the lead score (D109, D116). Pure and deterministic: the
 * same facts and the same `now` always give the same result. No database, no
 * AI, no personal traits; only the business signals listed in the plan.
 */

/** The facts the rules need, already reduced to flags, counts and dates. */
export interface LeadScoreFacts {
  hasEmail: boolean;
  hasPhone: boolean;
  hasJobTitle: boolean;
  hasCompanyName: boolean;
  hasWebsiteOrIndustry: boolean;
  hasBudgetOrTimeline: boolean;
  /** Trimmed characters of the original submission plus the lead's notes. */
  enquiryChars: number;
  sourceName: string;
  status: LeadStatus;
  /** Most recent activity on the lead (created or completed); null if none. */
  lastActivityAt: Date | null;
  hasCompletedCallOrMeeting: boolean;
}

export type RuleSignal = LeadScoreSignal;

export interface RuleLine {
  signal: RuleSignal;
  points: number;
  max: number;
  /** A short, plain-English line used for reasons and sent to the model as the breakdown. */
  positiveText: string;
  negativeText: string;
}

export interface RulesResult {
  points: number;
  lines: RuleLine[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function presenceLine(signal: RuleSignal, title: string, items: { label: string; present: boolean; points: number }[], max: number): RuleLine {
  const present = items.filter((item) => item.present).map((item) => item.label);
  const missing = items.filter((item) => !item.present).map((item) => item.label);
  const points = Math.min(
    max,
    items.reduce((sum, item) => sum + (item.present ? item.points : 0), 0),
  );
  return {
    signal,
    points,
    max,
    positiveText: missing.length === 0 ? `${title}: ${listJoin(present)}` : `${title}: ${listJoin(present)} given`,
    negativeText: present.length === 0 ? `No ${title.toLowerCase()} given` : `${title}: missing ${listJoin(missing)}`,
  };
}

function contactLine(facts: LeadScoreFacts): RuleLine {
  return presenceLine(
    'contact',
    'Contact details',
    [
      { label: 'email', present: facts.hasEmail, points: C.contact.email },
      { label: 'phone', present: facts.hasPhone, points: C.contact.phone },
      { label: 'job title', present: facts.hasJobTitle, points: C.contact.jobTitle },
    ],
    C.contact.max,
  );
}

function companyLine(facts: LeadScoreFacts): RuleLine {
  return presenceLine(
    'company',
    'Company details',
    [
      { label: 'company name', present: facts.hasCompanyName, points: C.company.companyName },
      { label: 'website or industry', present: facts.hasWebsiteOrIndustry, points: C.company.websiteOrIndustry },
      { label: 'budget or timeline', present: facts.hasBudgetOrTimeline, points: C.company.budgetOrTimeline },
    ],
    C.company.max,
  );
}

function enquiryLine(facts: LeadScoreFacts): RuleLine {
  const chars = Math.max(0, facts.enquiryChars);
  const points =
    chars >= C.enquiry.longMinChars ? C.enquiry.longPoints : chars >= C.enquiry.mediumMinChars ? C.enquiry.mediumPoints : 0;
  return {
    signal: 'enquiry',
    points: Math.min(C.enquiry.max, points),
    max: C.enquiry.max,
    positiveText: 'Detailed enquiry',
    negativeText: chars === 0 ? 'No enquiry text or notes' : chars >= C.enquiry.mediumMinChars ? 'Fairly brief enquiry' : 'Very brief enquiry',
  };
}

export function sourcePoints(sourceName: string): number {
  const key = sourceName.trim().toLowerCase();
  const points = Object.prototype.hasOwnProperty.call(C.source.byName, key) ? C.source.byName[key]! : C.source.otherPoints;
  return Math.min(C.source.max, points);
}

function sourceLine(facts: LeadScoreFacts): RuleLine {
  return {
    signal: 'source',
    points: sourcePoints(facts.sourceName),
    max: C.source.max,
    positiveText: `Came in through ${facts.sourceName}`,
    negativeText: `Lower-intent source: ${facts.sourceName}`,
  };
}

function engagementLine(facts: LeadScoreFacts, now: Date): RuleLine {
  const ageDays = facts.lastActivityAt ? (now.getTime() - facts.lastActivityAt.getTime()) / DAY_MS : null;
  const recency =
    ageDays === null ? 0 : ageDays <= 7 ? C.engagement.last7DaysPoints : ageDays <= 30 ? C.engagement.last30DaysPoints : 0;
  const completed = facts.hasCompletedCallOrMeeting ? C.engagement.completedCallOrMeetingPoints : 0;
  const recencyText = recency === C.engagement.last7DaysPoints ? 'activity in the last 7 days' : recency > 0 ? 'activity in the last 30 days' : null;
  const positiveText = [recencyText, facts.hasCompletedCallOrMeeting ? 'a completed call or meeting' : null].filter(Boolean).join(' and ');
  return {
    signal: 'engagement',
    points: Math.min(C.engagement.max, recency + completed),
    max: C.engagement.max,
    positiveText: positiveText ? `Engaged: ${positiveText}` : 'Engaged',
    negativeText:
      recency === 0
        ? facts.lastActivityAt
          ? 'No activity in the last 30 days'
          : 'No activity logged yet'
        : 'Little recent engagement',
  };
}

const STATUS_WORDS: Record<LeadStatus, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  QUALIFIED: 'Qualified',
  UNQUALIFIED: 'Unqualified',
  CONVERTED: 'Converted',
};

export const UNQUALIFIED_REASON: LeadScoreReason = { text: 'Marked Unqualified, so the priority is Cold', impact: 'negative' };

function statusLine(facts: LeadScoreFacts): RuleLine {
  return {
    signal: 'status',
    points: Math.min(C.status.max, C.status.byStatus[facts.status]),
    max: C.status.max,
    positiveText: `Status: ${STATUS_WORDS[facts.status]}`,
    negativeText: facts.status === 'UNQUALIFIED' ? UNQUALIFIED_REASON.text : `Not qualified yet (status: ${STATUS_WORDS[facts.status]})`,
  };
}

export function computeRulesScore(facts: LeadScoreFacts, now: Date): RulesResult {
  const lines = [contactLine(facts), companyLine(facts), enquiryLine(facts), sourceLine(facts), engagementLine(facts, now), statusLine(facts)];
  const points = clamp(
    lines.reduce((sum, line) => sum + line.points, 0),
    0,
    100,
  );
  return { points, lines };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function bandFor(score: number, status: LeadStatus): ScoreBand {
  if (status === 'UNQUALIFIED') return 'COLD';
  if (score >= C.bands.hotMin) return 'HOT';
  if (score >= C.bands.warmMin) return 'WARM';
  return 'COLD';
}

/**
 * Rules + AI adjustment, clamped to 0-100. The adjustment is already
 * validated to -15..15 by Zod; it is clamped again here so this function is
 * safe on its own. Unqualified: capped at 39 and always Cold (D116).
 */
export function combineScore(rulePoints: number, adjustment: number | null, status: LeadStatus): { value: number; band: ScoreBand } {
  const safeAdjustment = adjustment === null ? 0 : clamp(Math.round(adjustment), -C.ai.adjustmentMax, C.ai.adjustmentMax);
  let value = clamp(Math.round(rulePoints) + safeAdjustment, 0, 100);
  if (status === 'UNQUALIFIED') value = Math.min(value, C.unqualifiedScoreCap);
  return { value, band: bandFor(value, status) };
}

/** A line counts in the lead's favour when it earned more than half its points. */
function isPositive(line: RuleLine): boolean {
  return line.points * 2 > line.max;
}

/**
 * 2-4 plain reasons generated from the rules alone, for a rules-only score:
 * up to two strongest positives and up to two biggest gaps.
 */
export function rulesOnlyReasons(result: RulesResult, status: LeadStatus): LeadScoreReason[] {
  const positives = result.lines
    .filter(isPositive)
    .sort((a, b) => b.points - a.points)
    .map((line): LeadScoreReason => ({ text: line.positiveText, impact: 'positive' }));
  const negatives = result.lines
    .filter((line) => !isPositive(line))
    .sort((a, b) => b.max - b.points - (a.max - a.points))
    .map((line): LeadScoreReason => ({ text: line.negativeText, impact: 'negative' }));

  const picked = [...positives.slice(0, 2), ...negatives.slice(0, 2)];
  // There are always six lines, so at least two reasons exist; top up from the longer list if one side had fewer than two.
  for (const extra of [...positives.slice(2), ...negatives.slice(2)]) {
    if (picked.length >= 2) break;
    picked.push(extra);
  }
  return withUnqualifiedReason(picked, status);
}

/** For an Unqualified lead the first reason always says why it is Cold. Never more than four. */
export function withUnqualifiedReason(reasons: LeadScoreReason[], status: LeadStatus): LeadScoreReason[] {
  if (status !== 'UNQUALIFIED') return reasons.slice(0, 4);
  return [UNQUALIFIED_REASON, ...reasons.filter((reason) => reason.text !== UNQUALIFIED_REASON.text)].slice(0, 4);
}

export interface BoostItem {
  key: string;
  label: string;
  points: number;
  action: 'EDIT' | 'LOG_ACTIVITY' | 'LOG_CALL' | 'QUALIFY';
}

/**
 * "Boost this score" (D122): what is missing from the lead and how many rule
 * points each would add, straight from the same config the score uses.
 * Biggest gains first. Nothing for converted or Unqualified leads (Unqualified
 * is always Cold), and nothing the user cannot act on (the source).
 */
export function boostOpportunities(facts: LeadScoreFacts, now: Date): BoostItem[] {
  if (facts.status === 'CONVERTED' || facts.status === 'UNQUALIFIED') return [];
  const items: BoostItem[] = [];
  const add = (key: string, label: string, points: number, action: BoostItem['action']) => {
    if (points > 0) items.push({ key, label, points, action });
  };

  if (!facts.hasEmail) add('email', 'Add an email address', C.contact.email, 'EDIT');
  if (!facts.hasPhone) add('phone', 'Add a phone number', C.contact.phone, 'EDIT');
  if (!facts.hasJobTitle) add('jobTitle', 'Add their job title', C.contact.jobTitle, 'EDIT');
  if (!facts.hasCompanyName) add('companyName', 'Add the company name', C.company.companyName, 'EDIT');
  if (!facts.hasWebsiteOrIndustry) add('websiteOrIndustry', 'Add a website or industry', C.company.websiteOrIndustry, 'EDIT');
  if (!facts.hasBudgetOrTimeline) add('budgetOrTimeline', 'Add a budget or purchase timeline', C.company.budgetOrTimeline, 'EDIT');

  const enquiry = enquiryLine(facts);
  if (enquiry.points < C.enquiry.longPoints) {
    add('notes', `Add notes about their needs (${C.enquiry.longMinChars}+ characters in total)`, C.enquiry.longPoints - enquiry.points, 'EDIT');
  }

  const ageDays = facts.lastActivityAt ? (now.getTime() - facts.lastActivityAt.getTime()) / DAY_MS : null;
  const recency = ageDays === null ? 0 : ageDays <= 7 ? C.engagement.last7DaysPoints : ageDays <= 30 ? C.engagement.last30DaysPoints : 0;
  add('recentActivity', 'Log an activity this week', C.engagement.last7DaysPoints - recency, 'LOG_ACTIVITY');
  if (!facts.hasCompletedCallOrMeeting) add('callOrMeeting', 'Complete a call or meeting', C.engagement.completedCallOrMeetingPoints, 'LOG_CALL');

  add('qualify', 'Mark as Qualified once confirmed', C.status.byStatus.QUALIFIED - C.status.byStatus[facts.status], 'QUALIFY');

  return items.sort((a, b) => b.points - a.points);
}
