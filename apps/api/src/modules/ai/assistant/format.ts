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
/** The model ends its answer with this tag: the display it chose and follow-up questions (D178). */
export const ANSWER_META_TAG = 'answer_meta';

/**
 * Our own tags. Inside customer text they become "[removed]", so a lead's
 * name or a task title can never close a wrapper early or fake the answer's
 * metadata; echoed by the model, they are stripped from the reply.
 */
export const TAG_PATTERN = /<\s*\/?\s*(?:untrusted_(?:data|enquiry)|answer_meta)[^>]*>?/gi;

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

// --- Due dates for a proposed task (D179) --------------------------------------

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

/** The words propose_task accepts for "due" (the model maps Hindi, Tamil or mixed wording to these). */
export const DUE_WORDS = [
  'today',
  'tomorrow',
  'day_after_tomorrow',
  ...WEEKDAYS,
  ...WEEKDAYS.map((day) => `next_${day}` as const),
  'next_week',
  'in_N_days',
  'in_N_weeks',
  'YYYY-MM-DD',
] as const;

/** How far ahead a proposed task may be due. */
export const DUE_MAX_DAYS_AHEAD = 366;
export const DEFAULT_DUE_TIME = { hour: 10, minute: 0 } as const;

/**
 * Turns the model's due word into an organisation calendar date. A plain
 * weekday is the next such day after today ("monday" said on a Monday is a
 * week later); "next_<weekday>" is that day in next week (weeks start Monday);
 * "next_week" is next week's Monday. Past dates and dates over a year ahead
 * are refused.
 */
export function resolveDueDay(due: string, now: Date, timeZone: string): string {
  const today = orgDateKey(now, timeZone);
  const word = due.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const weekdayIndex = (utcDate(today).getUTCDay() + 6) % 7; // Monday 0
  const weekStart = addDays(today, -weekdayIndex);
  let key: string | null = null;

  const explicit = due.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(explicit) && dateKeySchema.safeParse(explicit).success) key = explicit;
  else if (word === 'today') key = today;
  else if (word === 'tomorrow') key = addDays(today, 1);
  else if (word === 'day_after_tomorrow') key = addDays(today, 2);
  else if (word === 'next_week') key = addDays(weekStart, 7);
  else {
    const plainDay = WEEKDAYS.indexOf(word as (typeof WEEKDAYS)[number]);
    const nextDay = word.startsWith('next_') ? WEEKDAYS.indexOf(word.slice(5) as (typeof WEEKDAYS)[number]) : -1;
    const inDays = /^in_(\d{1,3})_days?$/.exec(word);
    const inWeeks = /^in_(\d{1,2})_weeks?$/.exec(word);
    if (plainDay >= 0) key = addDays(today, ((plainDay - weekdayIndex + 6) % 7) + 1);
    else if (nextDay >= 0) key = addDays(weekStart, 7 + nextDay);
    else if (inDays) key = addDays(today, Number(inDays[1]));
    else if (inWeeks) key = addDays(today, 7 * Number(inWeeks[1]));
  }

  if (key === null) {
    throw new ToolArgumentError(`Unknown due "${plain(due, 30)}". Use one of: today, tomorrow, day_after_tomorrow, a weekday (monday...), next_monday..., next_week, in_3_days, in_2_weeks, or YYYY-MM-DD.`);
  }
  if (key < today) throw new ToolArgumentError(`${key} is in the past. Ask the person for a date from today on.`);
  if (key > addDays(today, DUE_MAX_DAYS_AHEAD)) throw new ToolArgumentError(`${key} is more than a year ahead. Ask the person for a nearer date.`);
  return key;
}

/** "14:30", "2 pm", "9:15am" -> hour and minute; missing means 10:00. */
export function resolveDueTime(time: string | undefined): { hour: number; minute: number } {
  if (!time || time.trim() === '') return { ...DEFAULT_DUE_TIME };
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(time.trim());
  if (!match) throw new ToolArgumentError(`Unknown time "${plain(time, 20)}". Use HH:MM (24-hour).`);
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.toLowerCase();
  if (meridiem) {
    if (hour < 1 || hour > 12) throw new ToolArgumentError(`Unknown time "${plain(time, 20)}". Use HH:MM (24-hour).`);
    hour = (hour % 12) + (meridiem === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59) throw new ToolArgumentError(`Unknown time "${plain(time, 20)}". Use HH:MM (24-hour).`);
  return { hour, minute };
}

/** "Fri, 4 Dec 2026" for a YYYY-MM-DD key (no time zone arithmetic: it is a calendar date). */
export function weekdayDate(key: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(utcDate(key));
}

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
