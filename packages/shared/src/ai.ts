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
    /** Assistant answers rated helpful (UP) or not (DOWN) in the last 7 days (D180). */
    feedback: z.object({ up: z.number().int().nonnegative(), down: z.number().int().nonnegative() }),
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

/**
 * The draft's language (D169). English is the default; anything missing or
 * unknown falls back to English instead of failing the request.
 */
export const DRAFT_LANGUAGES = ['ENGLISH', 'TAMIL', 'HINDI'] as const;
export const draftLanguageSchema = z.enum(DRAFT_LANGUAGES);
export type DraftLanguage = z.infer<typeof draftLanguageSchema>;
export const DEFAULT_DRAFT_LANGUAGE: DraftLanguage = 'ENGLISH';
export function toDraftLanguage(value: unknown): DraftLanguage {
  return typeof value === 'string' && (DRAFT_LANGUAGES as readonly string[]).includes(value) ? (value as DraftLanguage) : DEFAULT_DRAFT_LANGUAGE;
}

/** "New follow-up" or "Reply to customer" (D171). */
export const DRAFT_MODES = ['NEW', 'REPLY'] as const;
export const draftModeSchema = z.enum(DRAFT_MODES);
export type DraftMode = z.infer<typeof draftModeSchema>;

/** The quick edit chips (D168): each re-runs on the current draft. CUSTOM carries the sender's own words. */
export const QUICK_EDITS = ['SHORTER', 'MORE_FORMAL', 'FRIENDLIER', 'ADD_URGENCY', 'CUSTOM'] as const;
export const quickEditSchema = z.enum(QUICK_EDITS);
export type QuickEdit = z.infer<typeof quickEditSchema>;

/** How the customer sounds in the message being replied to (D171). */
export const CUSTOMER_TONES = ['POSITIVE', 'NEUTRAL', 'CONCERNED'] as const;
export const customerToneSchema = z.enum(CUSTOMER_TONES);
export type CustomerTone = z.infer<typeof customerToneSchema>;

/** A pasted customer message (D171). */
export const CUSTOMER_MESSAGE_MAX = 4000;
/** The one-line "Aira understood" summary. */
export const UNDERSTOOD_MAX = 160;
/** Subject line plus alternatives shown as chips (D172). */
export const SUBJECT_VARIANT_COUNT = 3;

/** The draft being changed by a quick edit: whatever is on screen, edits included. */
export const followUpRevisionSchema = z.object({
  subject: z.string().trim().max(FOLLOW_UP_SUBJECT_MAX).optional(),
  body: z.string().trim().min(1).max(FOLLOW_UP_BODY_MAX),
  edit: quickEditSchema,
  /** Required for CUSTOM ("Change it to..."). */
  instruction: z.string().trim().min(1).max(FOLLOW_UP_INSTRUCTIONS_MAX).optional(),
});
export type FollowUpRevision = z.infer<typeof followUpRevisionSchema>;

export const followUpRequestSchema = z
  .object({
    recordType: followUpRecordTypeSchema,
    recordId: z.uuid(),
    channel: followUpChannelSchema.default('EMAIL'),
    purpose: followUpPurposeSchema,
    tone: followUpToneSchema.default('PROFESSIONAL'),
    instructions: z.string().trim().max(FOLLOW_UP_INSTRUCTIONS_MAX).optional(),
    mode: draftModeSchema.default('NEW'),
    language: draftLanguageSchema.catch(DEFAULT_DRAFT_LANGUAGE),
    /** REPLY only: the customer's message. Contact details are removed before the model sees it. */
    customerMessage: z.string().trim().min(1).max(CUSTOMER_MESSAGE_MAX).optional(),
    revision: followUpRevisionSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.mode === 'REPLY' && !value.customerMessage) {
      ctx.addIssue({ code: 'custom', path: ['customerMessage'], message: "Paste the customer's message to reply to." });
    }
    if (value.revision?.edit === 'CUSTOM' && !value.revision.instruction) {
      ctx.addIssue({ code: 'custom', path: ['revision', 'instruction'], message: 'Say how the draft should change.' });
    }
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

/**
 * Extra fields the model may add: alternative subjects (D172) and, when
 * replying, what it understood and how the customer sounds (D171). Any of
 * them missing or unusable is simply dropped; it never fails the draft.
 */
const understoodField = z.string().optional().catch(undefined);
const customerToneField = z
  .preprocess((value) => (typeof value === 'string' ? value.trim().toUpperCase() : value), customerToneSchema)
  .optional()
  .catch(undefined);

/** What the model must return. The recipient is never part of it. */
export const followUpModelOutputSchema = z.object({
  subject: plainText(FOLLOW_UP_SUBJECT_MAX),
  body: plainText(FOLLOW_UP_BODY_MAX),
  altSubjects: z.array(z.string()).max(6).optional().catch(undefined),
  understood: understoodField,
  customerTone: customerToneField,
});
export type FollowUpModelOutput = z.infer<typeof followUpModelOutputSchema>;

/** WhatsApp: a message body only, no subject. */
export const followUpWhatsappOutputSchema = z.object({
  body: plainText(FOLLOW_UP_WHATSAPP_MAX),
  understood: understoodField,
  customerTone: customerToneField,
});
export type FollowUpWhatsappOutput = z.infer<typeof followUpWhatsappOutputSchema>;

/**
 * The subject plus up to two usable alternatives: plain text, 1-120
 * characters, no repeats (ignoring case and spacing), the model's own subject first.
 */
export function cleanSubjectVariants(subject: string, alternatives: readonly unknown[] | undefined): string[] {
  const usable = plainText(FOLLOW_UP_SUBJECT_MAX);
  const seen = new Set<string>();
  const variants: string[] = [];
  for (const candidate of [subject, ...(alternatives ?? [])]) {
    const parsed = usable.safeParse(candidate);
    if (!parsed.success) continue;
    const key = parsed.data.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    variants.push(parsed.data);
    if (variants.length === SUBJECT_VARIANT_COUNT) break;
  }
  return variants;
}

/** What the strip "Context used" lists (D170), in plain words. Never an email address or a phone number. */
export const DRAFT_CONTEXT_KEYS = ['enquiry', 'latestActivity', 'lastContact', 'dealStage', 'quotation', 'leadScore'] as const;
export const draftContextItemSchema = z.object({
  key: z.enum(DRAFT_CONTEXT_KEYS),
  label: z.string(),
  value: z.string(),
});
export type DraftContextItem = z.infer<typeof draftContextItemSchema>;

/**
 * Why that date (D174): the usual gap for the purpose, sooner for a hot lead,
 * later for a cold one, or the working day before the quotation expires.
 * The web app turns the code into words.
 */
export const NEXT_FOLLOW_UP_BASES = ['STANDARD', 'HOT_LEAD', 'COLD_LEAD', 'QUOTATION_EXPIRY'] as const;
export const nextFollowUpBasisSchema = z.enum(NEXT_FOLLOW_UP_BASES);
export type NextFollowUpBasis = z.infer<typeof nextFollowUpBasisSchema>;

/** The suggested next follow-up (D174): a working day, and 10:00 that day in the organisation's time zone. */
export const nextFollowUpSchema = z.object({
  /** YYYY-MM-DD in the organisation's time zone. */
  date: z.string(),
  dueAt: z.string(),
  workingDays: z.number().int().positive(),
  basis: nextFollowUpBasisSchema,
});
export type NextFollowUp = z.infer<typeof nextFollowUpSchema>;

export const followUpResponseSchema = z.object({
  data: z.object({
    channel: followUpChannelSchema,
    mode: draftModeSchema,
    language: draftLanguageSchema,
    /** null for WhatsApp. */
    subject: z.string().nullable(),
    /** The subject first, then up to two alternatives (D172); empty for WhatsApp. */
    subjectVariants: z.array(z.string()),
    body: z.string(),
    to: z.string().nullable(),
    /** Digits only with country code, from our own record; null if none or not safely usable. Never from the model. */
    toPhone: z.string().nullable(),
    /** REPLY only: the customer's intent in one line and their tone (from the same model call, D171). */
    understood: z.object({ intent: z.string(), tone: customerToneSchema }).nullable(),
    contextUsed: z.array(z.string()),
    contextItems: z.array(draftContextItemSchema),
    nextFollowUp: nextFollowUpSchema.nullable(),
    model: z.string(),
  }),
});
export type FollowUpResponse = z.infer<typeof followUpResponseSchema>;

// --- GET /ai/follow-up/context (D170) -------------------------------------

/** The panel header's record line and the "Context used" strip. Not an AI call. */
export const draftContextResponseSchema = z.object({
  data: z.object({
    record: z.object({
      type: followUpRecordTypeSchema,
      name: z.string(),
      companyName: z.string().nullable(),
      contactName: z.string().nullable(),
    }),
    items: z.array(draftContextItemSchema),
  }),
});
export type DraftContextResponse = z.infer<typeof draftContextResponseSchema>;

// --- /ai/templates: saved favourite templates, per user (D173) ------------------

export const EMAIL_TEMPLATE_NAME_MAX = 80;
/** Per user, to keep the list short and the table small. */
export const EMAIL_TEMPLATE_LIMIT = 50;
export const EMAIL_TEMPLATE_PURPOSES = [...FOLLOW_UP_PURPOSES, 'REPLY'] as const;
export const emailTemplatePurposeSchema = z.enum(EMAIL_TEMPLATE_PURPOSES);
export type EmailTemplatePurpose = z.infer<typeof emailTemplatePurposeSchema>;

const templateName = z.string().trim().min(1).max(EMAIL_TEMPLATE_NAME_MAX);

export const createEmailTemplateSchema = z.object({
  name: templateName,
  /** Blank for a WhatsApp template. */
  subject: z
    .string()
    .trim()
    .max(FOLLOW_UP_SUBJECT_MAX)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null)),
  body: z.string().trim().min(1).max(FOLLOW_UP_BODY_MAX),
  language: draftLanguageSchema.default(DEFAULT_DRAFT_LANGUAGE),
  purpose: emailTemplatePurposeSchema
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});
export type CreateEmailTemplateInput = z.infer<typeof createEmailTemplateSchema>;

export const renameEmailTemplateSchema = z.object({ name: templateName });
export type RenameEmailTemplateInput = z.infer<typeof renameEmailTemplateSchema>;

export const emailTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  subject: z.string().nullable(),
  body: z.string(),
  language: draftLanguageSchema,
  purpose: emailTemplatePurposeSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EmailTemplate = z.infer<typeof emailTemplateSchema>;
export const emailTemplateResponseSchema = z.object({ data: emailTemplateSchema });
export const emailTemplatesListResponseSchema = z.object({ data: z.array(emailTemplateSchema) });
export type EmailTemplatesListResponse = z.infer<typeof emailTemplatesListResponseSchema>;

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
  /** Writes nothing: it prepares a task the person confirms on a card (D179). */
  'propose_task',
] as const;
export const assistantToolNameSchema = z.enum(ASSISTANT_TOOL_NAMES);
export type AssistantToolName = z.infer<typeof assistantToolNameSchema>;

/** The words under an answer ("Sources: Leads, Deals"). Display only; propose_task is not a source of data. */
export const ASSISTANT_TOOL_SOURCE_LABELS: Record<AssistantToolName, string> = {
  search_records: 'Search',
  list_leads: 'Leads',
  lead_stats: 'Lead stats',
  list_deals: 'Deals',
  pipeline_summary: 'Pipeline',
  revenue_summary: 'Revenue',
  list_tasks: 'Tasks',
  get_record: 'Record details',
  propose_task: 'Task proposal',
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

// --- Rich answers (D178): one table or chart, built by our code from tool rows ---

/** Rows in a table and points in a chart, whatever the tool returned. */
export const ASSISTANT_BLOCK_ROW_MAX = 10;

const assistantTableColumnSchema = z.object({
  key: z.string(),
  label: z.string(),
  /** Numbers and money are right-aligned. */
  align: z.enum(['start', 'end']),
});

export const assistantTableBlockSchema = z.object({
  kind: z.literal('table'),
  title: z.string(),
  columns: z.array(assistantTableColumnSchema).min(1).max(5),
  rows: z
    .array(
      z.object({
        /** One display string per column, from the tool's own rows (never the model's text). */
        cells: z.array(z.string()),
        /** "View lead" / "View deal": the record the row is about. */
        link: assistantLinkSchema.nullable(),
      }),
    )
    .max(ASSISTANT_BLOCK_ROW_MAX),
  /** "Showing 10 of 24 leads." when the list is longer than the table. */
  note: z.string().nullable(),
});
export type AssistantTableBlock = z.infer<typeof assistantTableBlockSchema>;

export const assistantChartBlockSchema = z.object({
  kind: z.literal('chart'),
  /** bar: counts or money by group; line: a monthly trend. */
  chart: z.enum(['bar', 'line']),
  title: z.string(),
  /** What the values are, for the axis and the data table ("Won revenue", "Leads"). */
  valueLabel: z.string(),
  /** What each point is ("Stage", "Month", "Source"). */
  categoryLabel: z.string(),
  unit: z.enum(['count', 'money']),
  points: z
    .array(
      z.object({
        label: z.string(),
        /** For drawing only (bar length, line height). */
        value: z.number().finite(),
        /** Exactly as the tool result shows it ("₹ 2,50,000.00", "12"). */
        display: z.string(),
      }),
    )
    .min(1)
    .max(24),
  note: z.string().nullable(),
});
export type AssistantChartBlock = z.infer<typeof assistantChartBlockSchema>;

export const assistantBlockSchema = z.discriminatedUnion('kind', [assistantTableBlockSchema, assistantChartBlockSchema]);
export type AssistantBlock = z.infer<typeof assistantBlockSchema>;

// --- Suggested follow-up questions (D178) -------------------------------------

export const ASSISTANT_FOLLOW_UP_MAX = 3;
export const ASSISTANT_FOLLOW_UP_LENGTH_MAX = 80;

// --- A task proposal, confirmed by the person (D179) ------------------------------

export const ASSISTANT_TASK_TITLE_MAX = 120;
export const ASSISTANT_TASK_RECORD_TYPES = ['lead', 'deal', 'contact', 'company'] as const;

/**
 * What propose_task prepared. Nothing is saved: the panel shows it as a card
 * and only "Create task" calls the normal activities API as the signed-in user.
 */
export const assistantTaskProposalSchema = z.object({
  kind: z.literal('task'),
  title: z.string().min(1).max(ASSISTANT_TASK_TITLE_MAX),
  /** YYYY-MM-DD in the organisation's time zone. */
  date: z.string(),
  /** HH:MM, 24-hour, in the organisation's time zone. */
  time: z.string(),
  /** The same moment in UTC. */
  dueAt: z.string(),
  timeZone: z.string(),
  record: z.object({
    type: z.enum(ASSISTANT_TASK_RECORD_TYPES),
    id: z.string(),
    label: z.string(),
  }),
});
export type AssistantTaskProposal = z.infer<typeof assistantTaskProposalSchema>;

/**
 * Why our own fallback answer was written (D186): busy (a 503, or our own
 * per-minute guard), slow (a timeout), limit (a 429 quota or our own hourly or
 * daily limit), error (anything else). The wording below is the only copy for
 * it; the server puts it at the top of the reply.
 */
export const ASSISTANT_FALLBACK_REASONS = ['busy', 'slow', 'limit', 'error'] as const;
export const assistantFallbackReasonSchema = z.enum(ASSISTANT_FALLBACK_REASONS);
export type AssistantFallbackReason = z.infer<typeof assistantFallbackReasonSchema>;

export const ASSISTANT_FALLBACK_LEAD: Record<AssistantFallbackReason, string> = {
  busy: 'I could not finish that one, the AI service was busy. Here is what I found:',
  slow: 'I could not finish that one, the AI service took too long. Here is what I found:',
  limit: 'I could not finish that one, the AI service has reached its usage limit for now. Here is what I found:',
  error: 'I could not finish that one, the AI service had a problem. Here is what I found:',
};

export const assistantResponseSchema = z.object({
  data: z.object({
    reply: z.string(),
    /** Records found by the tools, never taken from the model's text. */
    links: z.array(assistantLinkSchema),
    /** Tool names used, in order, without repeats (for "Sources: ..."). */
    toolsUsed: z.array(assistantToolNameSchema),
    /** True when the reply was written by our code from the tool results because the AI could not finish. */
    fallback: z.boolean(),
    /** Set only when `fallback` is true: why the AI could not finish (D186). */
    fallbackReason: assistantFallbackReasonSchema.nullable(),
    /** At most one table or chart per answer, built from real tool rows (D178). */
    block: assistantBlockSchema.nullable(),
    /** Up to three next questions, from the same model call (D178). */
    followUps: z.array(z.string().min(1).max(ASSISTANT_FOLLOW_UP_LENGTH_MAX)).max(ASSISTANT_FOLLOW_UP_MAX),
    /** A task to confirm (D179); nothing has been saved. */
    action: assistantTaskProposalSchema.nullable(),
  }),
});
export type AssistantResponse = z.infer<typeof assistantResponseSchema>;

// --- POST /ai/assistant/feedback (D180) ---------------------------------------------

export const ASSISTANT_FEEDBACK_RATINGS = ['UP', 'DOWN'] as const;
export const assistantFeedbackRatingSchema = z.enum(ASSISTANT_FEEDBACK_RATINGS);
export type AssistantFeedbackRating = z.infer<typeof assistantFeedbackRatingSchema>;

export const ASSISTANT_FEEDBACK_REASONS = ['WRONG_NUMBERS', 'NOT_HELPFUL', 'TOO_LONG', 'OTHER'] as const;
export const assistantFeedbackReasonSchema = z.enum(ASSISTANT_FEEDBACK_REASONS);
export type AssistantFeedbackReason = z.infer<typeof assistantFeedbackReasonSchema>;

/** Per user per hour; counted from the table (D180). */
export const ASSISTANT_FEEDBACK_HOURLY_LIMIT = 60;

/**
 * Strict on purpose: only a rating, an optional reason, the question's length
 * and the tool names. Any other key (a question or answer text) is refused, so
 * customer data can never be stored through this route.
 */
export const assistantFeedbackRequestSchema = z
  .object({
    rating: assistantFeedbackRatingSchema,
    reason: assistantFeedbackReasonSchema.nullable().optional(),
    questionLength: z.number().int().min(0).max(ASSISTANT_QUESTION_MAX),
    toolsUsed: z
      .array(assistantToolNameSchema)
      .max(ASSISTANT_TOOL_NAMES.length)
      .refine((names) => new Set(names).size === names.length, 'Each tool once'),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.rating === 'UP' && value.reason) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'A reason goes with a thumbs down only.' });
    }
  });
export type AssistantFeedbackRequest = z.infer<typeof assistantFeedbackRequestSchema>;
