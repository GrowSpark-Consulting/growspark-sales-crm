import { prisma } from '../db/prisma.js';
import { ApiError } from '../middleware/error-handler.js';
import { isCalendarDate, rangeEndInstant, rangeStartInstant } from './org-time.js';

/** Inclusive UTC bounds for a Prisma DateTime filter; either end may be absent. */
export interface InstantRangeFilter {
  gte?: Date;
  lte?: Date;
}

/** The organisation's time zone, as saved in its settings (Asia/Kolkata unless changed). */
export async function organizationTimeZone(ctx: { orgId: string }): Promise<string> {
  const organization = await prisma.organization.findUnique({ where: { id: ctx.orgId }, select: { timezone: true } });
  if (!organization) throw new ApiError(404, 'NOT_FOUND', 'Organisation not found');
  return organization.timezone;
}

/**
 * A list's date-range filter (D196) as inclusive UTC instants. A calendar
 * date (what the pages send) is that whole day in the organisation's time
 * zone: "from" starts at 00:00:00.000 and "to" ends at 23:59:59.999 local
 * time. An ISO instant (what the assistant's tools send) is used as is.
 * The time zone is read from the organisation only when a calendar date
 * needs it. Undefined when neither end is given.
 */
export async function resolveDateRangeFilter(
  ctx: { orgId: string },
  from: string | undefined,
  to: string | undefined,
): Promise<InstantRangeFilter | undefined> {
  if (from === undefined && to === undefined) return undefined;
  const needsTimeZone = [from, to].some((value) => value !== undefined && isCalendarDate(value));
  // Without a calendar date the zone is never used: instants pass through unchanged.
  const timeZone = needsTimeZone ? await organizationTimeZone(ctx) : 'UTC';
  return {
    ...(from !== undefined ? { gte: rangeStartInstant(from, timeZone) } : {}),
    ...(to !== undefined ? { lte: rangeEndInstant(to, timeZone) } : {}),
  };
}
