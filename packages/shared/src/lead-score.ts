import { z } from 'zod';
import { LEAD_SCORE_SIGNALS } from './lead-score-config.js';
import { OPEN_LEAD_STATUSES } from './lead-statuses.js';

/**
 * AI lead scoring (AI Integration plan, Day 2; decisions D109, D110, D116+).
 * Shared by the API and the web app. The rule weights themselves live in the
 * API (apps/api/src/modules/ai/leadScore/scoring-config.ts), not here: the
 * web app never computes a score.
 */

export const SCORE_BANDS = ['HOT', 'WARM', 'COLD'] as const;
export const scoreBandSchema = z.enum(SCORE_BANDS);
export type ScoreBand = z.infer<typeof scoreBandSchema>;

/** AI = the rules score plus an AI adjustment; RULES_ONLY = AI was off, failed, or returned unusable output. */
export const SCORE_METHODS = ['AI', 'RULES_ONLY'] as const;
export const scoreMethodSchema = z.enum(SCORE_METHODS);
export type ScoreMethod = z.infer<typeof scoreMethodSchema>;

export const SCORE_REASON_IMPACTS = ['positive', 'negative'] as const;

export const LEAD_SCORE_ADJUSTMENT_MAX = 15;
export const LEAD_SCORE_REASONS_MIN = 2;
export const LEAD_SCORE_REASONS_MAX = 4;
export const LEAD_SCORE_REASON_TEXT_MAX = 120;
export const LEAD_SCORE_BATCH_MAX = 20;
export const PRIORITY_OVERRIDE_REASON_MAX = 200;

/**
 * D132: the statuses a lead can be scored in: every open status (New,
 * Contacted, Qualified, Unqualified). Converted and archived leads are never
 * scored. The single source for the API's "unscored" count, the batch
 * "unscored" mode, the "Not scored" filter and the list's row checkboxes.
 */
export const LEAD_SCOREABLE_STATUSES = OPEN_LEAD_STATUSES;

export const leadScoreReasonSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1)
    .max(LEAD_SCORE_REASON_TEXT_MAX)
    .refine((value) => !/<\/?[a-z][^>]*>/i.test(value), 'Plain text only'),
  impact: z.enum(SCORE_REASON_IMPACTS),
});
export type LeadScoreReason = z.infer<typeof leadScoreReasonSchema>;

/**
 * What the model must return. Anything else (out-of-range adjustment, a
 * fraction, too few or too many reasons, a reason over 120 characters) is bad
 * output, and the score falls back to rules only.
 */
export const leadScoreModelOutputSchema = z.object({
  adjustment: z.number().int().min(-LEAD_SCORE_ADJUSTMENT_MAX).max(LEAD_SCORE_ADJUSTMENT_MAX),
  reasons: z.array(leadScoreReasonSchema).min(LEAD_SCORE_REASONS_MIN).max(LEAD_SCORE_REASONS_MAX),
});
export type LeadScoreModelOutput = z.infer<typeof leadScoreModelOutputSchema>;

/** The saved score, as every lead response carries it (null until the lead is first scored). */
export const leadScoreSchema = z.object({
  value: z.number().int().min(0).max(100),
  band: scoreBandSchema,
  rulePoints: z.number().int(),
  /** null when the score is rules only. */
  adjustment: z.number().int().nullable(),
  reasons: z.array(leadScoreReasonSchema),
  method: scoreMethodSchema,
  model: z.string().nullable(),
  scoredAt: z.string(),
});
export type LeadScore = z.infer<typeof leadScoreSchema>;

export const leadPriorityOverrideSchema = z.object({
  band: scoreBandSchema,
  reason: z.string().nullable(),
  byId: z.string().nullable(),
  byName: z.string().nullable(),
  at: z.string().nullable(),
});
export type LeadPriorityOverride = z.infer<typeof leadPriorityOverrideSchema>;

/** Effective priority = the staff override if set, otherwise the score's band (plan, Day 2). */
export function effectivePriority(override: ScoreBand | null | undefined, band: ScoreBand | null | undefined): ScoreBand | null {
  return override ?? band ?? null;
}

// --- Leads list filter: ?priorityBand=HOT,WARM,COLD,UNSCORED ---------------

export const PRIORITY_BAND_FILTERS = ['HOT', 'WARM', 'COLD', 'UNSCORED'] as const;
export type PriorityBandFilter = (typeof PRIORITY_BAND_FILTERS)[number];

/** A comma-separated list in the query string, e.g. `HOT,WARM`. Unknown values are a 422. */
export const priorityBandFilterSchema = z
  .string()
  .transform((value) => [...new Set(value.split(',').map((part) => part.trim()).filter(Boolean))])
  .pipe(z.array(z.enum(PRIORITY_BAND_FILTERS)).min(1, 'Pick at least one priority'));

// --- POST /ai/leads/:id/score ----------------------------------------------

export const scoreLeadResponseSchema = z.object({
  data: z.object({
    leadId: z.string(),
    score: leadScoreSchema,
    effectivePriority: scoreBandSchema,
    /**
     * Why the AI part is missing, when the score is rules only (AI_DISABLED,
     * AI_TIMEOUT, AI_BAD_OUTPUT, ...). null when AI contributed.
     */
    aiError: z.string().nullable(),
  }),
});
export type ScoreLeadResponse = z.infer<typeof scoreLeadResponseSchema>;

// --- POST /ai/leads/score-batch --------------------------------------------

export const scoreBatchRequestSchema = z.union([
  z.strictObject({
    leadIds: z
      .array(z.uuid())
      .min(1, 'Select at least one lead')
      .max(LEAD_SCORE_BATCH_MAX, `At most ${LEAD_SCORE_BATCH_MAX} leads per run`),
  }),
  z.strictObject({
    mode: z.literal('unscored'),
    /** D124: how many to pick this call (default and maximum 20), so the web app can show progress in small steps. */
    limit: z.number().int().min(1).max(LEAD_SCORE_BATCH_MAX).optional(),
  }),
]);
export type ScoreBatchRequest = z.infer<typeof scoreBatchRequestSchema>;

// --- Batch results per lead (D124) ------------------------------------------

export const scoreBatchResultSchema = z.object({
  leadId: z.string(),
  name: z.string(),
  previousScore: z.number().int().nullable(),
  score: z.number().int(),
  band: scoreBandSchema,
  method: scoreMethodSchema,
});
export type ScoreBatchResult = z.infer<typeof scoreBatchResultSchema>;

export const scoreBatchResponseSchema = z.object({
  data: z.object({
    /** Leads whose score was saved (AI or rules only). */
    scored: z.number().int().nonnegative(),
    /** Of `scored`, how many are rules only. */
    rulesOnly: z.number().int().nonnegative(),
    /** Not found, archived or converted: not scored. */
    skipped: z.number().int().nonnegative(),
    /** True when an AI limit (ours or the provider's) stopped the run early. */
    stoppedByLimit: z.boolean(),
    /** Leads not reached because the run stopped. */
    remaining: z.number().int().nonnegative(),
    /** D124: one row per saved score, in the order they were scored (old -> new). */
    results: z.array(scoreBatchResultSchema),
  }),
});
export type ScoreBatchResponse = z.infer<typeof scoreBatchResponseSchema>;

// --- PUT /leads/:id/priority-override --------------------------------------

export const priorityOverrideRequestSchema = z
  .object({
    band: scoreBandSchema.nullable(),
    reason: z.string().trim().max(PRIORITY_OVERRIDE_REASON_MAX, `Keep the reason under ${PRIORITY_OVERRIDE_REASON_MAX} characters`).optional(),
  })
  .refine((data) => data.band === null || Boolean(data.reason), {
    message: 'Give a reason for the priority',
    path: ['reason'],
  });
export type PriorityOverrideRequest = z.infer<typeof priorityOverrideRequestSchema>;

// --- AI Day 2 UI upgrade (D121+): insight data computed from the rules ------

/** One scoring rule's points for the lead's current details (never stored; computed on read). */
export const leadScoreFactorSchema = z.object({
  signal: z.enum(LEAD_SCORE_SIGNALS),
  label: z.string(),
  points: z.number().int(),
  max: z.number().int(),
});
export type LeadScoreFactor = z.infer<typeof leadScoreFactorSchema>;

/** What the web app does when a "Boost this score" item is clicked. */
export const BOOST_ACTIONS = ['EDIT', 'LOG_ACTIVITY', 'LOG_CALL', 'QUALIFY'] as const;
export const leadScoreBoostSchema = z.object({
  key: z.string(),
  label: z.string(),
  /** Rule points this would add (before any AI adjustment). */
  points: z.number().int().positive(),
  action: z.enum(BOOST_ACTIONS),
});
export type LeadScoreBoost = z.infer<typeof leadScoreBoostSchema>;

/** GET /leads/:id only: the rules applied to the lead's details as they are now. */
export const leadScoreDetailsSchema = z.object({
  factors: z.array(leadScoreFactorSchema),
  /** Sum of `factors`; differs from the saved rulePoints when details changed since scoring. */
  rulePointsNow: z.number().int(),
  /** Most recent activity on the lead (created or completed), or null. */
  lastActivityAt: z.string().nullable(),
  boost: z.array(leadScoreBoostSchema),
});
export type LeadScoreDetails = z.infer<typeof leadScoreDetailsSchema>;

/**
 * The compact score a badge needs, carried by search results and Today items
 * so a ScoreBadge never triggers its own request.
 */
export const leadScoreSummarySchema = z.object({
  value: z.number().int().nullable(),
  /** The effective priority (override, else the score's band). */
  band: scoreBandSchema.nullable(),
  scoreBand: scoreBandSchema.nullable(),
  overridden: z.boolean(),
  /** At most two, strongest first. */
  reasons: z.array(leadScoreReasonSchema),
});
export type LeadScoreSummary = z.infer<typeof leadScoreSummarySchema>;

// --- Leads list quick filters: ?quick= -------------------------------------

export const LEAD_QUICK_FILTERS = ['NEEDS_ATTENTION', 'GOING_COLD', 'STALE_SCORE'] as const;
export const leadQuickFilterSchema = z.enum(LEAD_QUICK_FILTERS);
export type LeadQuickFilter = z.infer<typeof leadQuickFilterSchema>;

/** Days without any activity after which a Hot or Warm lead counts as "going cold". */
export const GOING_COLD_DAYS = 7;

// --- GET /ai/leads/summary --------------------------------------------------

export const leadScoreSummaryResponseSchema = z.object({
  data: z.object({
    /** Effective priority counts for the current filters (ignoring the priority and quick filters themselves). */
    bands: z.object({
      HOT: z.number().int().nonnegative(),
      WARM: z.number().int().nonnegative(),
      COLD: z.number().int().nonnegative(),
      /** D132: open, not archived, no score and no priority set (exactly what "Score unscored leads" picks up, before filters). */
      UNSCORED: z.number().int().nonnegative(),
      /** D132: converted leads with no score and no priority. They cannot be scored, so they are not "Not scored". */
      CONVERTED: z.number().int().nonnegative(),
    }),
    total: z.number().int().nonnegative(),
    quick: z.object({
      NEEDS_ATTENTION: z.number().int().nonnegative(),
      GOING_COLD: z.number().int().nonnegative(),
      STALE_SCORE: z.number().int().nonnegative(),
    }),
    /**
     * Organisation-wide: how many leads "Score unscored leads" would pick up
     * over all runs. Same rule as `bands.UNSCORED` (D132), without the list filters.
     */
    unscoredToScore: z.number().int().nonnegative(),
  }),
});
export type LeadScoreSummaryResponse = z.infer<typeof leadScoreSummaryResponseSchema>;

// --- GET /reports/lead-quality (D129) ---------------------------------------

const leadQualityRowSchema = z.object({
  sourceId: z.string(),
  sourceName: z.string(),
  scored: z.number().int().nonnegative(),
  hot: z.number().int().nonnegative(),
  warm: z.number().int().nonnegative(),
  cold: z.number().int().nonnegative(),
  /** One decimal place, e.g. "62.5". */
  averageScore: z.string(),
});

export const leadQualityResponseSchema = z.object({
  data: z.object({
    range: z.object({ from: z.string(), to: z.string() }),
    scope: z.enum(['mine', 'all']),
    rows: z.array(leadQualityRowSchema),
    totals: z.object({
      scored: z.number().int().nonnegative(),
      hot: z.number().int().nonnegative(),
      warm: z.number().int().nonnegative(),
      cold: z.number().int().nonnegative(),
      averageScore: z.string().nullable(),
      /** Leads created in the range that have no score: not in the figures above. */
      unscored: z.number().int().nonnegative(),
    }),
  }),
});
export type LeadQualityResponse = z.infer<typeof leadQualityResponseSchema>;
