import type { AiFeature, AiUsageResponse, AiUsageStatus } from '@growspark/shared';
import { prisma } from '../../db/prisma.js';
import { logger } from '../../logger.js';
import { scoped } from '../../lib/scoped.js';
import { addOrgDays, orgDayBounds } from '../../lib/org-time.js';
import type { RequestContext } from '../../lib/context.js';
import { configuredModelName, getAiConfig, isAiAvailable } from './config.js';
import { AiError } from './errors.js';
import type { AiUsage } from './provider/types.js';

/**
 * One AiUsageLog row per AI call: who, which feature, model, tokens, time,
 * status. Never the prompt or the response (D113).
 */

export interface AiCallMeta {
  feature: AiFeature;
  recordType?: string;
  recordId?: string;
}

interface RecordUsageInput extends AiCallMeta {
  model: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs: number;
  status: AiUsageStatus;
  errorCode?: string;
}

/** Best effort: failing to write a log row must never break the user's request. */
async function recordAiUsage(ctx: RequestContext, input: RecordUsageInput): Promise<void> {
  try {
    await prisma.aiUsageLog.create({
      data: {
        organizationId: ctx.orgId,
        userId: ctx.userId,
        feature: input.feature,
        model: input.model,
        inputTokens: input.inputTokens ?? null,
        outputTokens: input.outputTokens ?? null,
        latencyMs: Math.max(0, Math.round(input.latencyMs)),
        status: input.status,
        errorCode: input.errorCode ?? null,
        recordType: input.recordType ?? null,
        recordId: input.recordId ?? null,
      },
    });
  } catch (err) {
    logger.error({ err, feature: input.feature }, 'could not write AI usage row');
  }
}

/**
 * The limit check (plan: guard). Counts come from the database, not memory,
 * so they stay correct across restarts. Calls we blocked ourselves
 * (RATE_LIMITED) are logged but do not count towards the limits: otherwise a
 * blocked user's retries would keep extending their own block.
 */
export async function assertAiAllowed(ctx: RequestContext, meta: AiCallMeta): Promise<void> {
  const config = getAiConfig();
  if (!isAiAvailable(config)) throw new AiError('AI_DISABLED');

  const organization = await prisma.organization.findUniqueOrThrow({
    where: { id: ctx.orgId },
    select: { timezone: true },
  });
  const now = new Date();
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const today = orgDayBounds(now, organization.timezone);
  const counted = { ...scoped(ctx), status: { not: 'RATE_LIMITED' as const } };

  const [userLastHour, orgToday] = await Promise.all([
    prisma.aiUsageLog.count({ where: { ...counted, userId: ctx.userId, createdAt: { gte: hourAgo } } }),
    prisma.aiUsageLog.count({ where: { ...counted, createdAt: { gte: today.start, lt: today.end } } }),
  ]);

  if (userLastHour >= config.userHourlyLimit || orgToday >= config.orgDailyLimit) {
    await recordAiUsage(ctx, {
      ...meta,
      model: configuredModelName(config),
      latencyMs: 0,
      status: 'RATE_LIMITED',
      errorCode: 'AI_RATE_LIMITED',
    });
    throw new AiError('AI_RATE_LIMITED');
  }
}

/**
 * Wraps one provider call: limits first, then the work, then the usage row.
 * `work` builds context and calls the provider. Only AI failures are logged as
 * ERROR rows; anything else (for example a 404 for a missing record, which
 * happens before the provider is reached) is rethrown without a row.
 */
export async function runAiCall<T>(
  ctx: RequestContext,
  meta: AiCallMeta,
  work: () => Promise<{ value: T; usage: AiUsage }>,
): Promise<{ value: T; usage: AiUsage }> {
  await assertAiAllowed(ctx, meta);
  const started = Date.now();
  try {
    const result = await work();
    await recordAiUsage(ctx, {
      ...meta,
      model: result.usage.model,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      latencyMs: Date.now() - started,
      status: 'OK',
    });
    return result;
  } catch (err) {
    if (err instanceof AiError) {
      logger.warn({ aiCode: err.code, providerStatus: err.providerStatus, feature: meta.feature }, 'AI call failed');
      await recordAiUsage(ctx, {
        ...meta,
        model: configuredModelName(),
        latencyMs: Date.now() - started,
        status: 'ERROR',
        errorCode: err.code,
      });
    }
    throw err;
  }
}

/** Admin summary: counts by feature and status for today and the last 7 days, plus the limits. */
export async function getAiUsageSummary(ctx: RequestContext): Promise<AiUsageResponse['data']> {
  const config = getAiConfig();
  const organization = await prisma.organization.findUniqueOrThrow({
    where: { id: ctx.orgId },
    select: { timezone: true },
  });
  const now = new Date();
  const today = orgDayBounds(now, organization.timezone);
  const weekStart = addOrgDays(now, -6, organization.timezone);

  const group = async (from: Date) => {
    const rows = await prisma.aiUsageLog.groupBy({
      by: ['feature', 'status'],
      where: { ...scoped(ctx), createdAt: { gte: from } },
      _count: { _all: true },
      orderBy: [{ feature: 'asc' }, { status: 'asc' }],
    });
    return rows.map((row) => ({ feature: row.feature, status: row.status, count: row._count._all }));
  };

  const [todayRows, weekRows] = await Promise.all([group(today.start), group(weekStart)]);
  return {
    enabled: isAiAvailable(config),
    today: todayRows,
    last7Days: weekRows,
    limits: { userHourly: config.userHourlyLimit, orgDaily: config.orgDailyLimit },
  };
}
