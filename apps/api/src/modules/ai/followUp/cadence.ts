import type { DraftMode, FollowUpPurpose, NextFollowUp, NextFollowUpBasis } from '@growspark/shared';
import { orgDateKey, orgDateTimeToUtc } from '../../../lib/org-time.js';

/**
 * The suggested next follow-up after a draft (D174). Rules in our own code,
 * not the model's, so the date is predictable and testable. Nothing is saved:
 * the panel creates a task only after the user confirms.
 *
 * - The usual gap, in working days (Monday to Friday): 2 after a first reply,
 *   a meeting follow-up or a reply to the customer; 3 after a gentle
 *   follow-up or a quotation follow-up.
 * - A hot lead (its effective priority, so a staff override counts) is one
 *   working day sooner, never less than one; a cold lead two days later.
 * - On a deal whose latest quotation is still valid, never later than the
 *   working day before it expires (when that is still in the future).
 * - Due at 10:00 on that day, in the organisation's time zone.
 */
export const CADENCE = {
  workingDays: { FIRST_REPLY: 2, FOLLOW_UP: 3, MEETING_FOLLOW_UP: 2, PROPOSAL_FOLLOW_UP: 3, REPLY: 2 },
  hotLeadShift: -1,
  coldLeadShift: 2,
  minWorkingDays: 1,
  dueHour: 10,
} as const;

const DAY_MS = 86_400_000;
const toUtcDay = (key: string) => Date.parse(`${key}T00:00:00Z`);
const toKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const isWeekend = (ms: number) => {
  const day = new Date(ms).getUTCDay();
  return day === 0 || day === 6;
};

/** YYYY-MM-DD plus `days` working days (Monday to Friday). */
export function addWorkingDays(dateKey: string, days: number): string {
  let ms = toUtcDay(dateKey);
  let left = days;
  while (left > 0) {
    ms += DAY_MS;
    if (!isWeekend(ms)) left -= 1;
  }
  return toKey(ms);
}

/** The last working day strictly before `dateKey`. */
export function workingDayBefore(dateKey: string): string {
  let ms = toUtcDay(dateKey) - DAY_MS;
  while (isWeekend(ms)) ms -= DAY_MS;
  return toKey(ms);
}

/** Working days after `from` up to and including `to` (0 when `to` is not later). */
export function workingDaysBetween(from: string, to: string): number {
  let count = 0;
  for (let ms = toUtcDay(from) + DAY_MS; ms <= toUtcDay(to); ms += DAY_MS) if (!isWeekend(ms)) count += 1;
  return count;
}

export function suggestNextFollowUp(input: {
  now: Date;
  timeZone: string;
  mode: DraftMode;
  purpose: FollowUpPurpose;
  /** The lead's effective priority band, when it has one. */
  band?: string | null;
  /** The deal's latest quotation, when it has one: YYYY-MM-DD. */
  quotationValidUntil?: string | null;
}): NextFollowUp {
  const today = orgDateKey(input.now, input.timeZone);
  let days: number = input.mode === 'REPLY' ? CADENCE.workingDays.REPLY : CADENCE.workingDays[input.purpose];
  let basis: NextFollowUpBasis = 'STANDARD';
  if (input.band === 'HOT') {
    days = Math.max(CADENCE.minWorkingDays, days + CADENCE.hotLeadShift);
    basis = 'HOT_LEAD';
  } else if (input.band === 'COLD') {
    days += CADENCE.coldLeadShift;
    basis = 'COLD_LEAD';
  }
  let date = addWorkingDays(today, days);
  if (input.quotationValidUntil && input.quotationValidUntil > today) {
    const latest = workingDayBefore(input.quotationValidUntil);
    if (latest > today && latest < date) {
      date = latest;
      basis = 'QUOTATION_EXPIRY';
    }
  }
  return {
    date,
    dueAt: orgDateTimeToUtc(date, CADENCE.dueHour, 0, input.timeZone).toISOString(),
    workingDays: Math.max(1, workingDaysBetween(today, date)),
    basis,
  };
}
