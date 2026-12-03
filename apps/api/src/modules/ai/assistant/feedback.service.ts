import { ASSISTANT_FEEDBACK_HOURLY_LIMIT, type AssistantFeedbackRequest } from '@growspark/shared';
import { prisma } from '../../../db/prisma.js';
import { addOrgDays } from '../../../lib/org-time.js';
import type { RequestContext } from '../../../lib/context.js';
import { scoped } from '../../../lib/scoped.js';
import { ApiError } from '../../../middleware/error-handler.js';

/**
 * Thumbs up or down on an assistant answer (D180). Stored: the rating, an
 * optional reason (thumbs down only), the question's length and the tool
 * names. Never the question or the answer: the request schema is strict, so
 * text cannot even reach this function. Not an AI call (no usage row, no
 * limit counted) and not an audited business record, like the AI usage log.
 */

const HOUR_MS = 60 * 60 * 1000;

export async function recordAssistantFeedback(ctx: RequestContext, input: AssistantFeedbackRequest, now = new Date()): Promise<void> {
  // Rate limit from the table itself, so it holds across restarts (as the AI limits do, D113).
  const recent = await prisma.assistantFeedback.count({
    where: { ...scoped(ctx), userId: ctx.userId, createdAt: { gte: new Date(now.getTime() - HOUR_MS) } },
  });
  if (recent >= ASSISTANT_FEEDBACK_HOURLY_LIMIT) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many ratings for now. Try again later.');
  }
  await prisma.assistantFeedback.create({
    data: {
      organizationId: ctx.orgId,
      userId: ctx.userId,
      rating: input.rating,
      reason: input.rating === 'DOWN' ? (input.reason ?? null) : null,
      questionLength: input.questionLength,
      toolsUsed: input.toolsUsed,
    },
  });
}

/** Admin usage card: ratings in the last 7 days (the same window as the usage counts). */
export async function assistantFeedbackCounts(ctx: RequestContext, timeZone: string, now = new Date()): Promise<{ up: number; down: number }> {
  const since = addOrgDays(now, -6, timeZone);
  const rows = await prisma.assistantFeedback.groupBy({
    by: ['rating'],
    where: { ...scoped(ctx), createdAt: { gte: since } },
    _count: { _all: true },
  });
  const count = (rating: 'UP' | 'DOWN') => rows.find((row) => row.rating === rating)?._count._all ?? 0;
  return { up: count('UP'), down: count('DOWN') };
}
