import type { FollowUpRecordType } from '@growspark/shared';
import { prisma } from '../../../db/prisma.js';
import { ApiError } from '../../../middleware/error-handler.js';
import { scoped } from '../../../lib/scoped.js';
import type { RequestContext } from '../../../lib/context.js';

/**
 * The recipient's own contact details, read from our database. Deliberately
 * separate from the follow-up context: the context is what the model sees,
 * and the model never sees an address or a phone number (guardrail 3, D114).
 * The lead's own fields, or the deal's primary contact.
 */
export interface FollowUpRecipient {
  email: string | null;
  phone: string | null;
}

const clean = (value: string | null | undefined) => (value?.trim() ? value.trim() : null);

export async function loadFollowUpRecipient(
  ctx: RequestContext,
  target: { recordType: FollowUpRecordType; recordId: string },
): Promise<FollowUpRecipient> {
  if (target.recordType === 'lead') {
    const lead = await prisma.lead.findFirst({
      where: { id: target.recordId, ...scoped(ctx) },
      select: { email: true, phone: true },
    });
    if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Lead not found');
    return { email: clean(lead.email), phone: clean(lead.phone) };
  }

  const deal = await prisma.deal.findFirst({
    where: { id: target.recordId, ...scoped(ctx) },
    select: {
      dealContacts: {
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        take: 1,
        select: { contact: { select: { email: true, phone: true } } },
      },
    },
  });
  if (!deal) throw new ApiError(404, 'NOT_FOUND', 'Deal not found');
  const contact = deal.dealContacts[0]?.contact;
  return { email: clean(contact?.email), phone: clean(contact?.phone) };
}
