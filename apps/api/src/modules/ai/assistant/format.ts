import { z } from 'zod';
import { formatIndianDecimal, formatRupees } from '@growspark/shared';
import { orgDateBounds, orgDateKey } from '../../../lib/org-time.js';

/**
 * Small, pure helpers for the assistant's tools (AI Day 3): how values are
 * shown to the model, and how the model's date words become organisation
 * calendar days (IST by default). Nothing here reads the database.
 */

/** Customer- or staff-written text that the model sees is wrapped in this tag (D135). */
export const UNTRUSTED_DATA_TAG = 'untrusted_data';

const TAG_PATTERN = /<\s*\/?\s*untrusted_(?:data|enquiry)[^>]*>?/gi;

/** Removes our tags and control characters, collapses whitespace, and clips. */
export function plain(text: string | null | undefined, max = 80): string | null {
  if (text === null || text === undefined) return null;
  const cleaned = text
    .replace(TAG_PATTERN, '[removed]')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned === '') return null;
  return cleaned.length <= max ? cleaned : `${cleaned.slice(0, max).trimEnd()}…`;
}

/** Short free text (an activity title, a budget note) as data the model must not obey. */
export function untrusted(text: string | null | undefined, max = 80): string | null {
  const value = plain(text, max);
  return value === null ? null : `<${UNTRUSTED_DATA_TAG}>${value}</${UNTRUSTED_DATA_TAG}>`;
}

/** Money as the CRM shows it: "₹ 2,50,000.00" for INR, otherwise "USD 1200.00". */
export function money(amount: string, currency = 'INR'): string {
  try {
    return currency === 'INR' ? formatRupees(amount) : `${currency} ${formatIndianDecimal(amount)}`;
  } catch {
    return `${currency} ${amount}`;
  }
}

/** "2026-12-02 15:30" in the organisation's time zone. */
export function orgDateTime(date: Date | string | null | undefined, timeZone: string): string | null {
  if (!date) return null;
  const value = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(value.getTime())) return null;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(value);
  return `${orgDateKey(value, timeZone)} ${time}`;
}

// --- Periods ---------------------------------------------------------------

export const PERIODS = [
  'today',
  'yesterday',
  'tomorrow',
  'this_week',
  'last_week',
  'next_week',
  'this_month',
  'last_month',
  'next_month',
  'this_quarter',
  'last_quarter',
  'next_quarter',
  'this_year',
  'last_year',
  'last_7_days',
  'last_30_days',
  'last_90_days',
  'next_7_days',
  'next_30_days',
] as const;
export type Period = (typeof PERIODS)[number];

/** Case-insensitive enum: models sometimes send "This_Month" or "OPEN". */
export function looseEnum<const T extends readonly [string, ...string[]]>(values: T) {
  return z.preprocess((value) => (typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : value), z.enum(values));
}

export const periodSchema = looseEnum(PERIODS);
export const dateKeySchema = z.iso.date();

export interface DayRange {
  /** Inclusive organisation calendar dates. */
  fromKey: string;
  toKey: string;
  /** Half-open UTC instants [from, to). */
  from: Date;
  to: Date;
}

function keyOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Calendar arithmetic on YYYY-MM-DD keys (UTC dates, so no time zone or DST drift). */
function utcDate(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}
function addDays(key: string, days: number): string {
  const date = utcDate(key);
  date.setUTCDate(date.getUTCDate() + days);
  return keyOf(date);
}
function monthStart(year: number, monthIndex: number): string {
  return keyOf(new Date(Date.UTC(year, monthIndex, 1)));
}
function monthEnd(year: number, monthIndex: number): string {
  return keyOf(new Date(Date.UTC(year, monthIndex + 1, 0)));
}

/** The inclusive day keys for a named period, relative to the organisation's today. Weeks start on Monday; quarters are calendar quarters. */
export function periodKeys(period: Period, now: Date, timeZone: string): { fromKey: string; toKey: string } {
  const today = orgDateKey(now, timeZone);
  const date = utcDate(today);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  const weekStart = addDays(today, -mondayOffset);
  const quarter = Math.floor(month / 3);
  switch (period) {
    case 'today':
      return { fromKey: today, toKey: today };
    case 'yesterday':
      return { fromKey: addDays(today, -1), toKey: addDays(today, -1) };
    case 'tomorrow':
      return { fromKey: addDays(today, 1), toKey: addDays(today, 1) };
    case 'this_week':
      return { fromKey: weekStart, toKey: addDays(weekStart, 6) };
    case 'last_week':
      return { fromKey: addDays(weekStart, -7), toKey: addDays(weekStart, -1) };
    case 'next_week':
      return { fromKey: addDays(weekStart, 7), toKey: addDays(weekStart, 13) };
    case 'this_month':
      return { fromKey: monthStart(year, month), toKey: monthEnd(year, month) };
    case 'last_month':
      return { fromKey: monthStart(year, month - 1), toKey: monthEnd(year, month - 1) };
    case 'next_month':
      return { fromKey: monthStart(year, month + 1), toKey: monthEnd(year, month + 1) };
    case 'this_quarter':
      return { fromKey: monthStart(year, quarter * 3), toKey: monthEnd(year, quarter * 3 + 2) };
    case 'last_quarter':
      return { fromKey: monthStart(year, quarter * 3 - 3), toKey: monthEnd(year, quarter * 3 - 1) };
    case 'next_quarter':
      return { fromKey: monthStart(year, quarter * 3 + 3), toKey: monthEnd(year, quarter * 3 + 5) };
    case 'this_year':
      return { fromKey: monthStart(year, 0), toKey: monthEnd(year, 11) };
    case 'last_year':
      return { fromKey: monthStart(year - 1, 0), toKey: monthEnd(year - 1, 11) };
    case 'last_7_days':
      return { fromKey: addDays(today, -6), toKey: today };
    case 'last_30_days':
      return { fromKey: addDays(today, -29), toKey: today };
    case 'last_90_days':
      return { fromKey: addDays(today, -89), toKey: today };
    case 'next_7_days':
      return { fromKey: today, toKey: addDays(today, 6) };
    case 'next_30_days':
      return { fromKey: today, toKey: addDays(today, 29) };
  }
}

export function addDayKeys(key: string, days: number): string {
  return addDays(key, days);
}

export function todayKey(now: Date, timeZone: string): string {
  return orgDateKey(now, timeZone);
}

/** Inclusive day keys to half-open instants, in the organisation's time zone. */
export function dayRange(fromKey: string, toKey: string, timeZone: string): DayRange {
  return { fromKey, toKey, from: orgDateBounds(fromKey, timeZone).start, to: orgDateBounds(toKey, timeZone).end };
}

export class ToolArgumentError extends Error {}

/**
 * A period, or explicit from/to dates, or the fallback. Explicit dates win
 * over a period; a missing end takes the other end (one day).
 */
export function resolveRange(
  input: { period?: Period | undefined; from?: string | undefined; to?: string | undefined },
  fallback: Period,
  now: Date,
  timeZone: string,
): DayRange {
  if (input.from || input.to) {
    const fromKey = input.from ?? input.to!;
    const toKey = input.to ?? input.from!;
    if (fromKey > toKey) throw new ToolArgumentError('"from" must be on or before "to".');
    return dayRange(fromKey, toKey, timeZone);
  }
  const keys = periodKeys(input.period ?? fallback, now, timeZone);
  return dayRange(keys.fromKey, keys.toKey, timeZone);
}
