import { PERMISSIONS, hasPermission, redactContactDetails, type DraftContextItem, type FollowUpRecordType } from '@growspark/shared';
import { prisma } from '../../../db/prisma.js';
import { ApiError } from '../../../middleware/error-handler.js';
import { scoped } from '../../../lib/scoped.js';
import type { RequestContext } from '../../../lib/context.js';
import { clip, neutralise } from './untrusted.js';

/**
 * The whitelisted facts the follow-up email may be written from (guardrails
 * 2 and 3). Every field below is picked by name in a `select`; nothing is
 * ever spread from a database row, so a new column can never leak into a
 * prompt by accident. Never included: phone numbers, other leads, internal
 * user emails, audit data, anything credential-like.
 *
 * D170: free text (the enquiry, activity subjects and notes) has every email
 * address and phone number removed before it is used, and the context also
 * carries the latest contact date and, for a lead, its score.
 *
 * Fields that carry customer-written text are marked `untrusted`; the prompt
 * wraps them in <untrusted_enquiry> tags.
 */

export interface FollowUpActivity {
  type: string;
  date: string;
  subject: string; // staff-written, but kept short
  /** untrusted: notes may quote the customer. First 300 characters only. */
  notes: string | null;
}

export interface FollowUpQuotation {
  number: string;
  status: string;
  validUntil: string;
  total: string;
  currency: string;
  lineItemNames: string[];
}

/** A lead's saved score (D116) and any staff priority (D118). */
export interface FollowUpLeadScore {
  value: number;
  band: string;
  override: string | null;
}

export type FollowUpRecordFacts =
  | {
      type: 'lead';
      firstName: string;
      lastName: string | null;
      company: string | null;
      jobTitle: string | null;
      source: string;
      status: string;
      score: FollowUpLeadScore | null;
    }
  | {
      type: 'deal';
      name: string;
      stage: string;
      value: string;
      currency: string;
      expectedCloseDate: string | null;
      company: string;
      primaryContactName: string | null;
    };

export interface FollowUpContext {
  organisation: { name: string; website: string | null; phone: string | null; email: string | null; timezone: string };
  sender: { name: string };
  record: FollowUpRecordFacts;
  /** untrusted: the lead's original website enquiry, contact details removed. */
  enquiry: string | null;
  activities: FollowUpActivity[];
  /** The most recent CALL or MEETING on the record (any status), or null. */
  lastContact: { date: string; type: string } | null;
  quotation: FollowUpQuotation | null;
  /** From the record in our database, never from the model. */
  to: string | null;
  /** Human labels for the "Based on: ..." line. */
  contextUsed: string[];
}

const ACTIVITY_LIMIT = 5;
const NOTES_LIMIT = 300;
const ENQUIRY_LIMIT = 2000;

const isoDate = (value: Date) => value.toISOString().slice(0, 10);
/** Emails and phone numbers out of free text (D170), then our tag and control characters. */
const scrub = (text: string) => neutralise(redactContactDetails(text).text);

async function loadActivities(ctx: RequestContext, owner: { leadId: string } | { dealId: string }): Promise<FollowUpActivity[]> {
  // Staff without permission to see activities do not get them summarised for them.
  if (!hasPermission(ctx.role, PERMISSIONS.ACTIVITIES_READ)) return [];
  const rows = await prisma.activity.findMany({
    where: { ...scoped(ctx), ...owner },
    orderBy: { createdAt: 'desc' },
    take: ACTIVITY_LIMIT,
    select: { type: true, subject: true, description: true, createdAt: true },
  });
  return rows.map((row) => ({
    type: row.type,
    date: isoDate(row.createdAt),
    subject: clip(scrub(row.subject), 150),
    notes: row.description ? clip(scrub(row.description), NOTES_LIMIT) : null,
  }));
}

/** The latest call or meeting, even if it is older than the last five activities. */
async function loadLastContact(ctx: RequestContext, owner: { leadId: string } | { dealId: string }): Promise<FollowUpContext['lastContact']> {
  if (!hasPermission(ctx.role, PERMISSIONS.ACTIVITIES_READ)) return null;
  const row = await prisma.activity.findFirst({
    where: { ...scoped(ctx), ...owner, type: { in: ['CALL', 'MEETING'] } },
    orderBy: { createdAt: 'desc' },
    select: { type: true, createdAt: true },
  });
  return row ? { date: isoDate(row.createdAt), type: row.type } : null;
}

const activityCountLabel = (count: number) => `Last ${count} ${count === 1 ? 'activity' : 'activities'}`;

export async function buildFollowUpContext(
  ctx: RequestContext,
  target: { recordType: FollowUpRecordType; recordId: string },
): Promise<FollowUpContext> {
  const [organisation, sender] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: ctx.orgId },
      select: { name: true, website: true, phone: true, email: true, timezone: true },
    }),
    prisma.user.findFirstOrThrow({ where: { id: ctx.userId, ...scoped(ctx) }, select: { name: true } }),
  ]);

  const base = {
    organisation: {
      name: organisation.name,
      website: organisation.website,
      phone: organisation.phone,
      email: organisation.email,
      timezone: organisation.timezone,
    },
    sender: { name: sender.name },
  };

  if (target.recordType === 'lead') {
    const lead = await prisma.lead.findFirst({
      where: { id: target.recordId, ...scoped(ctx) },
      select: {
        firstName: true,
        lastName: true,
        companyName: true,
        jobTitle: true,
        status: true,
        email: true,
        requirement: true,
        aiScore: true,
        aiScoreBand: true,
        priorityOverride: true,
        source: { select: { name: true } },
      },
    });
    if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Lead not found');

    const owner = { leadId: target.recordId };
    const [activities, lastContact] = await Promise.all([loadActivities(ctx, owner), loadLastContact(ctx, owner)]);
    const enquiry = lead.requirement ? clip(redactContactDetails(lead.requirement).text, ENQUIRY_LIMIT) : null;
    return {
      ...base,
      record: {
        type: 'lead',
        firstName: neutralise(lead.firstName),
        lastName: lead.lastName ? neutralise(lead.lastName) : null,
        company: lead.companyName ? neutralise(lead.companyName) : null,
        jobTitle: lead.jobTitle ? neutralise(lead.jobTitle) : null,
        source: lead.source.name,
        status: lead.status,
        score:
          lead.aiScore !== null && lead.aiScoreBand !== null
            ? { value: lead.aiScore, band: lead.aiScoreBand, override: lead.priorityOverride }
            : null,
      },
      enquiry,
      activities,
      lastContact,
      quotation: null,
      to: lead.email,
      contextUsed: [...(enquiry ? ['Original submission'] : []), ...(activities.length > 0 ? [activityCountLabel(activities.length)] : [])],
    };
  }

  const deal = await prisma.deal.findFirst({
    where: { id: target.recordId, ...scoped(ctx) },
    select: {
      name: true,
      value: true,
      currency: true,
      expectedCloseDate: true,
      stage: { select: { name: true } },
      company: { select: { name: true } },
      dealContacts: {
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        take: 1,
        select: { contact: { select: { firstName: true, lastName: true, email: true } } },
      },
    },
  });
  if (!deal) throw new ApiError(404, 'NOT_FOUND', 'Deal not found');

  const contact = deal.dealContacts[0]?.contact ?? null;
  const owner = { dealId: target.recordId };
  const [activities, lastContact] = await Promise.all([loadActivities(ctx, owner), loadLastContact(ctx, owner)]);

  let quotation: FollowUpQuotation | null = null;
  if (hasPermission(ctx.role, PERMISSIONS.QUOTATIONS_READ)) {
    const latest = await prisma.quotation.findFirst({
      where: { ...scoped(ctx), dealId: target.recordId, archivedAt: null },
      orderBy: { createdAt: 'desc' },
      select: {
        number: true,
        status: true,
        validUntil: true,
        total: true,
        currency: true,
        lineItems: { orderBy: { position: 'asc' }, select: { description: true } },
      },
    });
    if (latest) {
      quotation = {
        number: latest.number,
        status: latest.status,
        validUntil: isoDate(latest.validUntil),
        total: latest.total.toFixed(2),
        currency: latest.currency,
        lineItemNames: latest.lineItems.map((item) => clip(scrub(item.description), 100)),
      };
    }
  }

  return {
    ...base,
    record: {
      type: 'deal',
      name: neutralise(deal.name),
      stage: deal.stage.name,
      value: deal.value.toFixed(2),
      currency: deal.currency,
      expectedCloseDate: deal.expectedCloseDate ? isoDate(deal.expectedCloseDate) : null,
      company: neutralise(deal.company.name),
      primaryContactName: contact ? neutralise([contact.firstName, contact.lastName].filter(Boolean).join(' ')) : null,
    },
    enquiry: null,
    activities,
    lastContact,
    quotation,
    to: contact?.email ?? null,
    contextUsed: [
      ...(activities.length > 0 ? [activityCountLabel(activities.length)] : []),
      ...(quotation ? [`Quotation ${quotation.number}`] : []),
    ],
  };
}

// --- "Context used", in plain words (D170) --------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-11-28 -> "28 Nov 2026". Fixed English wording, independent of the server's locale. */
export function plainDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  return `${day} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}
const titleCase = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();

/**
 * What the "Context used" strip lists, built from the very context the model
 * gets, so the two cannot disagree. Every value is a date, a type, a stage,
 * a quotation number and status, or a score; the activity subject has had
 * every email and phone number removed already. No address or number appears.
 */
export function describeFollowUpContext(context: FollowUpContext): DraftContextItem[] {
  const items: DraftContextItem[] = [];
  const record = context.record;
  if (record.type === 'lead') {
    if (context.enquiry) items.push({ key: 'enquiry', label: 'Original enquiry', value: 'Included, without contact details' });
  } else {
    items.push({ key: 'dealStage', label: 'Deal stage', value: record.stage });
  }
  const latest = context.activities[0];
  items.push({
    key: 'latestActivity',
    label: 'Latest activity',
    value: latest ? `${titleCase(latest.type)} on ${plainDate(latest.date)}: ${latest.subject}` : 'None logged yet',
  });
  items.push({
    key: 'lastContact',
    label: 'Last contact',
    value: context.lastContact ? `${plainDate(context.lastContact.date)} (${context.lastContact.type.toLowerCase()})` : 'No call or meeting logged yet',
  });
  if (record.type === 'deal') {
    const q = context.quotation;
    items.push({
      key: 'quotation',
      label: 'Quotation',
      value: q ? `${q.number}, ${titleCase(q.status)}, valid until ${plainDate(q.validUntil)}` : 'None on this deal',
    });
  } else {
    const score = record.score;
    items.push({
      key: 'leadScore',
      label: 'Lead score',
      value: score
        ? `${score.value}/100, ${titleCase(score.band)}${score.override ? ` (priority set to ${titleCase(score.override)})` : ''}`
        : 'Not scored yet',
    });
  }
  return items;
}

/** The panel header's record line: what it is called and who it is with. */
export function describeFollowUpRecord(context: FollowUpContext): { name: string; companyName: string | null; contactName: string | null } {
  const record = context.record;
  if (record.type === 'lead') {
    return { name: [record.firstName, record.lastName].filter(Boolean).join(' '), companyName: record.company, contactName: null };
  }
  return { name: record.name, companyName: record.company, contactName: record.primaryContactName };
}
