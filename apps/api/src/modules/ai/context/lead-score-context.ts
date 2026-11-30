import { PERMISSIONS, hasPermission, type LeadStatus } from '@growspark/shared';
import { prisma } from '../../../db/prisma.js';
import { ApiError } from '../../../middleware/error-handler.js';
import { scoped } from '../../../lib/scoped.js';
import type { RequestContext } from '../../../lib/context.js';
import type { LeadScoreFacts } from '../leadScore/rules.js';
import { LEAD_SCORE_CONFIG } from '../leadScore/scoring-config.js';
import { clip, neutralise } from './untrusted.js';

/**
 * What lead scoring may see (guardrails 2, 3 and 7; D110). Every field is
 * picked by name in a `select`; nothing is spread from a database row.
 *
 * Sent to the model: presence flags (has email / phone / company name /
 * website / budget / timeline), job title, industry, source, status,
 * activity counts and dates, the rules breakdown, the enquiry text and recent
 * activity notes (both wrapped as untrusted).
 *
 * NEVER sent: the person's name, email address, phone number or location
 * (no address or captured form fields), the company name or website, the
 * owner, or anything about other leads. The enquiry and notes are free text
 * that may still mention the person, so the lead's own name, email and phone,
 * and anything shaped like an email or phone number, are redacted from them
 * before they are wrapped.
 */

export interface LeadScoreAiContext {
  organisationName: string;
  hasEmail: boolean;
  hasPhone: boolean;
  jobTitle: string | null;
  industry: string | null;
  hasCompanyName: boolean;
  hasWebsite: boolean;
  hasBudget: boolean;
  hasTimeline: boolean;
  source: string;
  status: LeadStatus;
  activity: {
    total: number;
    byType: Record<string, number>;
    lastActivityDate: string | null;
    completedCallsOrMeetings: number;
  };
  /** untrusted, redacted: the lead's original website enquiry. */
  enquiry: string | null;
  /** untrusted, redacted: the most recent activity notes. */
  activityNotes: { date: string; type: string; text: string }[];
}

export interface LeadScoreInput {
  leadId: string;
  status: LeadStatus;
  archived: boolean;
  facts: LeadScoreFacts;
  ai: LeadScoreAiContext;
}

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** Anything that looks like a phone number: 7+ digits, allowing spaces, dots, dashes, brackets and a leading +. */
const PHONE_PATTERN = /\+?\d[\d\s().-]{5,}\d/g;
const DATE_PATTERN = /^(\d{4}[-.]\d{1,2}[-.]\d{1,2}|\d{1,2}[-.]\d{1,2}[-.]\d{2,4})$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Matches `text` case-insensitively, only where it is not part of a longer word (Unicode-aware). */
function wholeWord(text: string): RegExp {
  return new RegExp(String.raw`(?<![\p{L}\p{N}])` + escapeRegExp(text) + String.raw`(?![\p{L}\p{N}])`, 'giu');
}

/**
 * Removes the lead's own name, email and phone, and any other email- or
 * phone-shaped text, from customer-written text. Exported for tests.
 */
export function redactPersonalDetails(
  text: string,
  person: {
    names: (string | null | undefined)[];
    email: string | null | undefined;
    phone: string | null | undefined;
    /** Place names the CRM holds for this lead (from captured form fields); removed as whole phrases. */
    locations?: string[];
  },
): string {
  let result = text.replace(EMAIL_PATTERN, '[email]');
  if (person.email) result = result.replace(new RegExp(escapeRegExp(person.email), 'gi'), '[email]');
  result = result.replace(PHONE_PATTERN, (match) =>
    // Dates such as 2026-12-01 or 01.12.2026 are timeline signals, not phone numbers.
    DATE_PATTERN.test(match.trim()) || match.replace(/\D/g, '').length < 7 ? match : '[phone]',
  );
  if (person.phone) {
    const digits = person.phone.replace(/\D/g, '');
    // The national part of the number on its own, e.g. 9876543210 out of +919876543210.
    for (const candidate of [digits, digits.slice(-10)]) {
      if (candidate.length >= 7) result = result.replace(new RegExp(escapeRegExp(candidate), 'g'), '[phone]');
    }
  }
  for (const place of person.locations ?? []) {
    const phrase = place.trim();
    if (phrase.length < 2) continue;
    result = result.replace(wholeWord(phrase), '[location]');
  }
  for (const raw of person.names) {
    for (const part of (raw ?? '').split(/\s+/)) {
      const name = part.trim();
      if (name.length < 2) continue;
      result = result.replace(wholeWord(name), '[name]');
    }
  }
  return result;
}

const isoDate = (value: Date) => value.toISOString().slice(0, 10);

/** Captured website-form keys that hold a place (city, address, pincode, ...). */
const LOCATION_KEY = /city|town|village|state|province|address|location|country|region|district|area|locality|pin|zip|postal/i;

/**
 * The lead has no location columns, but a website form may have captured
 * one. Those values are never sent, and are also redacted from free text.
 */
export function capturedLocations(capturedFields: unknown): string[] {
  if (!capturedFields || typeof capturedFields !== 'object' || Array.isArray(capturedFields)) return [];
  const places: string[] = [];
  for (const [key, value] of Object.entries(capturedFields as Record<string, unknown>)) {
    if (LOCATION_KEY.test(key) && (typeof value === 'string' || typeof value === 'number')) {
      const text = String(value).trim();
      if (text) places.push(text);
    }
  }
  // Longest first, so "12 Mill Road, Coimbatore" goes before "Coimbatore".
  return places.sort((a, b) => b.length - a.length);
}

export async function buildLeadScoreInput(ctx: RequestContext, leadId: string): Promise<LeadScoreInput> {
  const [organisation, lead] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { name: true } }),
    prisma.lead.findFirst({
      where: { id: leadId, ...scoped(ctx) },
      select: {
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        companyName: true,
        website: true,
        industry: true,
        jobTitle: true,
        estimatedBudget: true,
        purchaseTimeline: true,
        requirement: true,
        notes: true,
        capturedFields: true,
        status: true,
        archivedAt: true,
        source: { select: { name: true } },
      },
    }),
  ]);
  if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Lead not found');

  const activities = await prisma.activity.findMany({
    where: { ...scoped(ctx), leadId },
    orderBy: { createdAt: 'desc' },
    select: { type: true, status: true, description: true, createdAt: true, completedAt: true },
  });

  const lastActivityAt = activities.reduce<Date | null>((latest, activity) => {
    const candidates = [activity.createdAt, activity.completedAt].filter((value): value is Date => value !== null);
    for (const candidate of candidates) if (!latest || candidate > latest) latest = candidate;
    return latest;
  }, null);
  const completedCallsOrMeetings = activities.filter(
    (activity) => (activity.type === 'CALL' || activity.type === 'MEETING') && activity.status === 'DONE',
  ).length;
  const byType: Record<string, number> = {};
  for (const activity of activities) byType[activity.type] = (byType[activity.type] ?? 0) + 1;

  const requirement = lead.requirement?.trim() ?? '';
  const notes = lead.notes?.trim() ?? '';
  const person = { names: [lead.firstName, lead.lastName], email: lead.email, phone: lead.phone, locations: capturedLocations(lead.capturedFields) };
  const redact = (text: string) => redactPersonalDetails(neutralise(text), person);
  const config = LEAD_SCORE_CONFIG.ai;

  // Same rule as the follow-up context: activity text is only summarised for users allowed to see activities.
  const activityNotes = hasPermission(ctx.role, PERMISSIONS.ACTIVITIES_READ)
    ? activities
        .filter((activity) => activity.description && activity.description.trim() !== '')
        .slice(0, config.activityNotesCount)
        .map((activity) => ({
          date: isoDate(activity.createdAt),
          type: activity.type,
          text: clip(redact(activity.description!), config.activityNoteMaxChars),
        }))
    : [];

  const hasWebsite = Boolean(lead.website?.trim());
  const hasIndustry = Boolean(lead.industry?.trim());
  const hasBudget = lead.estimatedBudget !== null;
  const hasTimeline = Boolean(lead.purchaseTimeline?.trim());

  return {
    leadId,
    status: lead.status,
    archived: lead.archivedAt !== null,
    facts: {
      hasEmail: Boolean(lead.email?.trim()),
      hasPhone: Boolean(lead.phone?.trim()),
      hasJobTitle: Boolean(lead.jobTitle?.trim()),
      hasCompanyName: Boolean(lead.companyName?.trim()),
      hasWebsiteOrIndustry: hasWebsite || hasIndustry,
      hasBudgetOrTimeline: hasBudget || hasTimeline,
      enquiryChars: requirement.length + notes.length,
      sourceName: lead.source.name,
      status: lead.status,
      lastActivityAt,
      hasCompletedCallOrMeeting: completedCallsOrMeetings > 0,
    },
    ai: {
      organisationName: organisation.name,
      hasEmail: Boolean(lead.email?.trim()),
      hasPhone: Boolean(lead.phone?.trim()),
      jobTitle: lead.jobTitle?.trim() ? clip(redact(lead.jobTitle), 100) : null,
      industry: hasIndustry ? clip(redact(lead.industry!), 100) : null,
      hasCompanyName: Boolean(lead.companyName?.trim()),
      hasWebsite,
      hasBudget,
      hasTimeline,
      source: lead.source.name,
      status: lead.status,
      activity: {
        total: activities.length,
        byType,
        lastActivityDate: lastActivityAt ? isoDate(lastActivityAt) : null,
        completedCallsOrMeetings,
      },
      enquiry: requirement ? clip(redact(requirement), config.enquiryMaxChars) : null,
      activityNotes,
    },
  };
}
