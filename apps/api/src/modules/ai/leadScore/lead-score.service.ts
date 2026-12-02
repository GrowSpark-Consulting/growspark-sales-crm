import {
  LEAD_SCORE_BATCH_MAX,
  effectivePriority,
  leadScoreModelOutputSchema,
  type AiErrorCode,
  type LeadScore,
  type LeadScoreReason,
  type ScoreBatchRequest,
  type ScoreBatchResponse,
  type ScoreLeadResponse,
} from '@growspark/shared';
import type { Prisma } from '../../../generated/prisma/client.js';
import { prisma } from '../../../db/prisma.js';
import { ApiError } from '../../../middleware/error-handler.js';
import { scoped } from '../../../lib/scoped.js';
import { writeAudit } from '../../../lib/audit.js';
import type { RequestContext } from '../../../lib/context.js';
import { NOT_SCORED_WHERE, toLeadScore } from '../../leads/leads.service.js';
import { buildLeadScoreInput } from '../context/lead-score-context.js';
import { AiError } from '../errors.js';
import { getAiProvider } from '../provider/index.js';
import { runAiCall } from '../usage.js';
import { buildLeadScorePrompt, LEAD_SCORE_SYSTEM_PROMPT } from './prompt.js';
import { combineScore, computeRulesScore, rulesOnlyReasons, withUnqualifiedReason } from './rules.js';
import { LEAD_SCORE_CONFIG } from './scoring-config.js';

/**
 * AI lead scoring (Day 2; D109, D110, D116-D118).
 *
 * Path: lead facts (whitelisted) -> rules score -> limits -> provider ->
 * Zod-validated adjustment -> save + audit in one transaction. Authentication
 * and permissions (ai:use + leads:write) are enforced by the route.
 *
 * Scoring never fails because of AI: if AI is off, rate limited, busy, slow
 * or returns bad output, the rules score is saved alone ("Rules only") and
 * the result says why (`aiError`). Only on demand, never automatic.
 */

/** In a batch, these stop the run instead of falling back: carrying on would only burn more quota. */
const LIMIT_CODES: ReadonlySet<AiErrorCode> = new Set(['AI_RATE_LIMITED', 'AI_PROVIDER_BUSY', 'AI_ORG_BUSY']);

type ScoreOutcome =
  | { kind: 'scored'; result: ScoreLeadResponse['data']; name: string; previousScore: number | null }
  | { kind: 'stopped'; code: AiErrorCode };

async function scoreOne(ctx: RequestContext, leadId: string, onLimit: 'fallback' | 'stop'): Promise<ScoreOutcome> {
  const input = await buildLeadScoreInput(ctx, leadId);
  if (input.archived) throw new ApiError(409, 'CONFLICT', 'Archived leads are not scored. Restore the lead first.');
  if (input.status === 'CONVERTED') throw new ApiError(409, 'CONFLICT', 'Converted leads are not scored.');

  const now = new Date();
  const rules = computeRulesScore(input.facts, now);

  let adjustment: number | null = null;
  let reasons: LeadScoreReason[];
  let model: string | null = null;
  let aiError: AiErrorCode | null = null;

  try {
    const { value, usage } = await runAiCall(ctx, { feature: 'LEAD_SCORE', recordType: 'lead', recordId: leadId }, async () => {
      const provider = await getAiProvider();
      const result = await provider.generateJson({
        system: LEAD_SCORE_SYSTEM_PROMPT,
        prompt: buildLeadScorePrompt(input.ai, rules),
        schema: leadScoreModelOutputSchema,
        temperature: LEAD_SCORE_CONFIG.ai.temperature,
        maxOutputTokens: LEAD_SCORE_CONFIG.ai.maxOutputTokens,
      });
      return { value: result.data, usage: result.usage };
    });
    adjustment = value.adjustment;
    reasons = withUnqualifiedReason(value.reasons, input.status);
    model = usage.model;
  } catch (err) {
    if (!(err instanceof AiError)) throw err;
    const code = err.code as AiErrorCode;
    if (onLimit === 'stop' && LIMIT_CODES.has(code)) return { kind: 'stopped', code };
    aiError = code;
    reasons = rulesOnlyReasons(rules, input.status);
  }

  const { value: finalScore, band } = combineScore(rules.points, adjustment, input.status);
  const method = adjustment === null ? 'RULES_ONLY' : 'AI';

  const saved = await prisma.$transaction(async (tx) => {
    const existing = await tx.lead.findFirst({
      where: { id: leadId, ...scoped(ctx) },
      select: { id: true, updatedAt: true, priorityOverride: true, aiScore: true, firstName: true, lastName: true },
    });
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Lead not found');
    const lead = await tx.lead.update({
      where: { id: existing.id },
      data: {
        aiScore: finalScore,
        aiScoreBand: band,
        aiScoreRulePoints: rules.points,
        aiScoreAdjustment: adjustment,
        aiScoreReasons: reasons as unknown as Prisma.InputJsonValue,
        aiScoreMethod: method,
        aiScoreModel: model,
        aiScoredAt: now,
        // Saving a score is not an edit of the lead's details: keep updatedAt,
        // so "Details changed since last score" only reacts to real changes (D117).
        updatedAt: existing.updatedAt,
      },
    });
    await writeAudit(tx, ctx, {
      action: 'lead.scored',
      entityType: 'lead',
      entityId: lead.id,
      metadata: { aiScore: finalScore, aiScoreBand: band, aiScoreMethod: method },
    });
    return { lead, previousScore: existing.aiScore, name: [existing.firstName, existing.lastName].filter(Boolean).join(' ') };
  });

  const score = toLeadScore(saved.lead) as LeadScore;
  return {
    kind: 'scored',
    name: saved.name,
    previousScore: saved.previousScore,
    result: {
      leadId,
      score,
      effectivePriority: effectivePriority(saved.lead.priorityOverride, band)!,
      aiError,
    },
  };
}

/** POST /ai/leads/:id/score — always returns a saved score (AI or rules only). */
export async function scoreLead(ctx: RequestContext, leadId: string): Promise<ScoreLeadResponse['data']> {
  const outcome = await scoreOne(ctx, leadId, 'fallback');
  // 'fallback' never stops; this keeps the type honest.
  if (outcome.kind !== 'scored') throw new AiError(outcome.code);
  return outcome.result;
}

/**
 * POST /ai/leads/score-batch — up to 20 leads, one at a time. Leads that are
 * missing, archived or converted are skipped. An AI limit (ours or the
 * provider's 429) stops the run cleanly; the lead that hit it is left
 * unchanged so a later run can score it with AI.
 */
export async function scoreLeadsBatch(ctx: RequestContext, input: ScoreBatchRequest): Promise<ScoreBatchResponse['data']> {
  const ids =
    'leadIds' in input
      ? [...new Set(input.leadIds)].slice(0, LEAD_SCORE_BATCH_MAX)
      : (
          await prisma.lead.findMany({
            // D132: exactly the leads the "Not scored" count and the "Score N unscored leads" button count.
            where: { ...scoped(ctx), ...NOT_SCORED_WHERE },
            orderBy: { createdAt: 'desc' },
            take: input.limit ?? LEAD_SCORE_BATCH_MAX,
            select: { id: true },
          })
        ).map((lead) => lead.id);

  const summary: ScoreBatchResponse['data'] = { scored: 0, rulesOnly: 0, skipped: 0, stoppedByLimit: false, remaining: 0, results: [] };
  for (const [index, id] of ids.entries()) {
    let outcome: ScoreOutcome;
    try {
      outcome = await scoreOne(ctx, id, 'stop');
    } catch (err) {
      if (err instanceof ApiError && (err.statusCode === 404 || err.statusCode === 409)) {
        summary.skipped += 1;
        continue;
      }
      throw err;
    }
    if (outcome.kind === 'stopped') {
      summary.stoppedByLimit = true;
      summary.remaining = ids.length - index;
      break;
    }
    summary.scored += 1;
    if (outcome.result.score.method === 'RULES_ONLY') summary.rulesOnly += 1;
    // D124: old -> new for the batch dialog. The name is our own record's, for our own UI; it never goes to the AI.
    summary.results.push({
      leadId: id,
      name: outcome.name,
      previousScore: outcome.previousScore,
      score: outcome.result.score.value,
      band: outcome.result.score.band,
      method: outcome.result.score.method,
    });
  }
  return summary;
}
