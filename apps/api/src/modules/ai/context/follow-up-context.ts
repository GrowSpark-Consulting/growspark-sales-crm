import { PERMISSIONS, hasPermission, type FollowUpRecordType } from '@growspark/shared';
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

export type FollowUpRecordFacts =
  | {
      type: 'lead';
      firstName: string;
      lastName: string | null;
      company: string | null;
      jobTitle: string | null;
      source: string;
      status: string;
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
  organisation: { name: string; website: string | null; phone: string | null; email: string | null };
  sender: { name: string };
  record: FollowUpRecordFacts;
  /** untrusted: the lead's original website enquiry. */
  enquiry: string | null;
  activities: FollowUpActivity[];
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

async function loadActivities(
  ctx: RequestContext,
  owner: { leadId: string } | { dealId: string },
): Promise<FollowUpActivity[]> {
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
    subject: clip(row.subject, 150),
    notes: row.description ? clip(row.description, NOTES_LIMIT) : null,
  }));
}

export async function buildFollowUpContext(
  ctx: RequestContext,
  target: { recordType: FollowUpRecordType; recordId: string },
): Promise<FollowUpContext> {
  const [organisation, sender] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: ctx.orgId },
      select: { name: true, website: true, phone: true, email: true },
    }),
    prisma.user.findFirstOrThrow({ where: { id: ctx.userId, ...scoped(ctx) }, select: { name: true } }),
  ]);

  const base = {
    organisation: {
      name: organisation.name,
      website: organisation.website,
      phone: organisation.phone,
      email: organisation.email,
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
        source: { select: { name: true } },
      },
    });
    if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Lead not found');

    const activities = await loadActivities(ctx, { leadId: target.recordId });
    const enquiry = lead.requirement ? clip(lead.requirement, ENQUIRY_LIMIT) : null;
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
      },
      enquiry,
      activities,
      quotation: null,
      to: lead.email,
      contextUsed: [
        ...(enquiry ? ['Original submission'] : []),
        ...(activities.length > 0 ? [`Last ${activities.length} ${activities.length === 1 ? 'activity' : 'activities'}`] : []),
      ],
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
  const activities = await loadActivities(ctx, { dealId: target.recordId });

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
        lineItemNames: latest.lineItems.map((item) => clip(neutralise(item.description), 100)),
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
    quotation,
    to: contact?.email ?? null,
    contextUsed: [
      ...(activities.length > 0 ? [`Last ${activities.length} ${activities.length === 1 ? 'activity' : 'activities'}`] : []),
      ...(quotation ? [`Quotation ${quotation.number}`] : []),
    ],
  };
}
