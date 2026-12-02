import { z } from 'zod';

/**
 * AI features (docs: AI Integration plan, decisions D106-D113). Schemas and
 * constants shared by the API and the web app. Nothing here knows which AI
 * vendor is behind the API.
 */

export const AI_FEATURES = ['FOLLOW_UP', 'LEAD_SCORE', 'ASSISTANT'] as const;
export const aiFeatureSchema = z.enum(AI_FEATURES);
export type AiFeature = z.infer<typeof aiFeatureSchema>;

export const AI_USAGE_STATUSES = ['OK', 'ERROR', 'RATE_LIMITED'] as const;
export const aiUsageStatusSchema = z.enum(AI_USAGE_STATUSES);
export type AiUsageStatus = z.infer<typeof aiUsageStatusSchema>;

/** Error codes and the exact message shown to the user (plan: "Error codes"). */
export const AI_ERRORS = {
  AI_DISABLED: { status: 503, message: 'AI features are turned off.' },
  AI_RATE_LIMITED: { status: 429, message: "You've reached the AI limit for now. Try again later." },
  AI_PROVIDER_BUSY: { status: 429, message: 'AI is busy. Try again in a minute.' },
  /** Our own per-organisation per-minute limit (D137); Gemini's own 429 stays AI_PROVIDER_BUSY. */
  AI_ORG_BUSY: { status: 429, message: 'AI is busy. Try again in a minute.' },
  AI_TIMEOUT: { status: 504, message: 'AI took too long. Please try again.' },
  AI_BAD_OUTPUT: { status: 502, message: "AI returned something we couldn't use. Please try again." },
  AI_PROVIDER_ERROR: { status: 502, message: 'AI is unavailable right now.' },
} as const;
export type AiErrorCode = keyof typeof AI_ERRORS;
export const AI_ERROR_CODES = Object.keys(AI_ERRORS) as AiErrorCode[];

export function isAiErrorCode(code: string): code is AiErrorCode {
  return Object.prototype.hasOwnProperty.call(AI_ERRORS, code);
}

// --- GET /ai/status -------------------------------------------------------

export const aiStatusResponseSchema = z.object({
  data: z.object({
    enabled: z.boolean(),
    features: z.object({ followUp: z.boolean(), leadScore: z.boolean(), assistant: z.boolean() }),
  }),
});
export type AiStatusResponse = z.infer<typeof aiStatusResponseSchema>;

// --- GET /ai/usage (Admin) ------------------------------------------------

const usageCountsSchema = z.object({
  feature: aiFeatureSchema,
  status: aiUsageStatusSchema,
  count: z.number().int().nonnegative(),
});
export const aiUsageResponseSchema = z.object({
  data: z.object({
    enabled: z.boolean(),
    today: z.array(usageCountsSchema),
    last7Days: z.array(usageCountsSchema),
    limits: z.object({ userHourly: z.number().int(), orgDaily: z.number().int(), orgPerMinute: z.number().int() }),
  }),
});
export type AiUsageResponse = z.infer<typeof aiUsageResponseSchema>;

// --- POST /ai/follow-up ---------------------------------------------------

export const FOLLOW_UP_PURPOSES = ['FIRST_REPLY', 'FOLLOW_UP', 'MEETING_FOLLOW_UP', 'PROPOSAL_FOLLOW_UP'] as const;
export const followUpPurposeSchema = z.enum(FOLLOW_UP_PURPOSES);
export type FollowUpPurpose = z.infer<typeof followUpPurposeSchema>;

export const FOLLOW_UP_TONES = ['PROFESSIONAL', 'FRIENDLY'] as const;
export const followUpToneSchema = z.enum(FOLLOW_UP_TONES);
export type FollowUpTone = z.infer<typeof followUpToneSchema>;

export const FOLLOW_UP_RECORD_TYPES = ['lead', 'deal'] as const;
export const followUpRecordTypeSchema = z.enum(FOLLOW_UP_RECORD_TYPES);
export type FollowUpRecordType = z.infer<typeof followUpRecordTypeSchema>;

/** Which app the user will send the draft from. The CRM sends nothing (D108, D114). */
export const FOLLOW_UP_CHANNELS = ['EMAIL', 'WHATSAPP'] as const;
export const followUpChannelSchema = z.enum(FOLLOW_UP_CHANNELS);
export type FollowUpChannel = z.infer<typeof followUpChannelSchema>;

export const FOLLOW_UP_INSTRUCTIONS_MAX = 300;
export const FOLLOW_UP_SUBJECT_MAX = 120;
export const FOLLOW_UP_BODY_MAX = 2500;
export const FOLLOW_UP_WHATSAPP_MAX = 1000;

export const followUpRequestSchema = z.object({
  recordType: followUpRecordTypeSchema,
  recordId: z.uuid(),
  channel: followUpChannelSchema.default('EMAIL'),
  purpose: followUpPurposeSchema,
  tone: followUpToneSchema.default('PROFESSIONAL'),
  instructions: z.string().trim().max(FOLLOW_UP_INSTRUCTIONS_MAX).optional(),
});
export type FollowUpRequest = z.infer<typeof followUpRequestSchema>;

/** Plain text only: anything that looks like an HTML tag counts as bad output. */
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/<\/?[a-z][^>]*>/i.test(value), 'Plain text only');

/** What the model must return. The recipient is never part of it. */
export const followUpModelOutputSchema = z.object({
  subject: plainText(FOLLOW_UP_SUBJECT_MAX),
  body: plainText(FOLLOW_UP_BODY_MAX),
});
export type FollowUpModelOutput = z.infer<typeof followUpModelOutputSchema>;

/** WhatsApp: a message body only, no subject. */
export const followUpWhatsappOutputSchema = z.object({
  body: plainText(FOLLOW_UP_WHATSAPP_MAX),
});
export type FollowUpWhatsappOutput = z.infer<typeof followUpWhatsappOutputSchema>;

export const followUpResponseSchema = z.object({
  data: z.object({
    channel: followUpChannelSchema,
    /** null for WhatsApp. */
    subject: z.string().nullable(),
    body: z.string(),
    to: z.string().nullable(),
    /** Digits only with country code, from our own record; null if none or not safely usable. Never from the model. */
    toPhone: z.string().nullable(),
    contextUsed: z.array(z.string()),
    model: z.string(),
  }),
});
export type FollowUpResponse = z.infer<typeof followUpResponseSchema>;

// --- GET /ai/recipient ----------------------------------------------------

/** Which contact details the record has, so the panel can enable the right channels before drafting. Booleans only: no address or number leaves the server here. */
export const followUpRecipientQuerySchema = z.object({
  recordType: followUpRecordTypeSchema,
  recordId: z.uuid(),
});
export type FollowUpRecipientQuery = z.infer<typeof followUpRecipientQuerySchema>;

export const followUpRecipientResponseSchema = z.object({
  data: z.object({ hasEmail: z.boolean(), hasPhone: z.boolean() }),
});
export type FollowUpRecipientResponse = z.infer<typeof followUpRecipientResponseSchema>;

// --- POST /ai/assistant (AI Day 3, D111, D134-D141) -------------------------

/**
 * The assistant's name (D147). The ONLY place it is written: the web app
 * (buttons, panel, labels) and the API (system prompt, product guide) read
 * it from here, and tests fail if the name or the old label is hard-coded
 * anywhere else. Renaming the assistant is a one-line edit.
 */
export const AI_ASSISTANT_NAME = 'Aira';

/** The web app keeps the last turns; the server accepts at most this many per question. */
export const ASSISTANT_MAX_MESSAGES = 10;
/** A user question. */
export const ASSISTANT_QUESTION_MAX = 1000;
/** An earlier answer sent back as context (the web app trims longer ones). */
export const ASSISTANT_PRIOR_ANSWER_MAX = 4000;
/** Our cap on one answer. */
export const ASSISTANT_REPLY_MAX = 4000;
/** Worst case per question: 4 tool rounds plus the forced final answer. */
export const ASSISTANT_MAX_TOOL_ROUNDS = 4;
export const ASSISTANT_MAX_CALLS_PER_QUESTION = ASSISTANT_MAX_TOOL_ROUNDS + 1;

export const ASSISTANT_TOOL_NAMES = [
  'search_records',
  'list_leads',
  'lead_stats',
  'list_deals',
  'pipeline_summary',
  'revenue_summary',
  'list_tasks',
  'get_record',
] as const;
export const assistantToolNameSchema = z.enum(ASSISTANT_TOOL_NAMES);
export type AssistantToolName = z.infer<typeof assistantToolNameSchema>;

/** The words under an answer ("Based on: Leads, Deals"). Display only. */
export const ASSISTANT_TOOL_SOURCE_LABELS: Record<AssistantToolName, string> = {
  search_records: 'Search',
  list_leads: 'Leads',
  lead_stats: 'Lead stats',
  list_deals: 'Deals',
  pipeline_summary: 'Pipeline',
  revenue_summary: 'Revenue',
  list_tasks: 'Tasks',
  get_record: 'Record details',
};

export const ASSISTANT_LINK_TYPES = ['lead', 'deal', 'contact', 'company', 'quotation'] as const;
export const assistantLinkTypeSchema = z.enum(ASSISTANT_LINK_TYPES);
export type AssistantLinkType = z.infer<typeof assistantLinkTypeSchema>;

const assistantMessageSchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('user'), content: z.string().trim().min(1).max(ASSISTANT_QUESTION_MAX) }),
  z.object({ role: z.literal('assistant'), content: z.string().trim().min(1).max(ASSISTANT_PRIOR_ANSWER_MAX) }),
]);

/**
 * The record page the user is on (D150): only the type and id from the URL.
 * The server checks the permission and organisation before using it and
 * ignores it otherwise; no text from the page is ever sent.
 */
export const ASSISTANT_CONTEXT_TYPES = ['lead', 'deal'] as const;
export const assistantContextSchema = z.object({
  recordType: z.enum(ASSISTANT_CONTEXT_TYPES),
  recordId: z.uuid(),
});
export type AssistantContext = z.infer<typeof assistantContextSchema>;

export const assistantRequestSchema = z
  .object({
    messages: z.array(assistantMessageSchema).min(1).max(ASSISTANT_MAX_MESSAGES),
    context: assistantContextSchema.optional(),
  })
  .refine((value) => value.messages[value.messages.length - 1]?.role === 'user', {
    message: 'The last message must be the question',
    path: ['messages'],
  });
export type AssistantRequest = z.infer<typeof assistantRequestSchema>;

export const assistantLinkSchema = z.object({
  type: assistantLinkTypeSchema,
  id: z.string(),
  label: z.string(),
});
export type AssistantLink = z.infer<typeof assistantLinkSchema>;

export const assistantResponseSchema = z.object({
  data: z.object({
    reply: z.string(),
    /** Records found by the tools, never taken from the model's text. */
    links: z.array(assistantLinkSchema),
    /** Tool names used, in order, without repeats (for "Based on: ..."). */
    toolsUsed: z.array(assistantToolNameSchema),
    /** True when the reply was written by our code from the tool results because the AI could not finish. */
    fallback: z.boolean(),
  }),
});
export type AssistantResponse = z.infer<typeof assistantResponseSchema>;
