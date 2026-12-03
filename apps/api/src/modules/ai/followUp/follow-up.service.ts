import {
  UNDERSTOOD_MAX,
  cleanSubjectVariants,
  followUpModelOutputSchema,
  followUpWhatsappOutputSchema,
  redactContactDetails,
  toWhatsAppNumber,
  type CustomerTone,
  type DraftContextResponse,
  type FollowUpRecordType,
  type FollowUpRequest,
  type FollowUpResponse,
} from '@growspark/shared';
import { ApiError } from '../../../middleware/error-handler.js';
import type { RequestContext } from '../../../lib/context.js';
import { buildFollowUpContext, describeFollowUpContext, describeFollowUpRecord, type FollowUpContext } from '../context/follow-up-context.js';
import { clip } from '../context/untrusted.js';
import { loadFollowUpRecipient } from '../context/recipient.js';
import { getAiProvider } from '../provider/index.js';
import { runAiCall } from '../usage.js';
import { suggestNextFollowUp } from './cadence.js';
import { buildFollowUpPrompt, getFollowUpSystemPrompt } from './prompt.js';

/** Output budgets: Tamil and Hindi need more tokens for the same text. */
const MAX_OUTPUT_TOKENS = {
  EMAIL: { ENGLISH: 1280, OTHER: 3072 },
  WHATSAPP: { ENGLISH: 640, OTHER: 1536 },
} as const;

const looksLikeHtml = (value: string) => /<\/?[a-z][^>]*>/i.test(value);

/**
 * Drafts an email or a WhatsApp message for a lead or deal (Day 1; channels
 * D114; D168-D174): a new follow-up or a reply to a pasted customer message,
 * in English, Tamil or Hindi, or a quick edit of the draft on screen. It only
 * ever returns text for a person to review: nothing is saved and nothing is
 * sent here. Logging it or creating the suggested task goes through the
 * normal activities endpoint, after the user confirms.
 *
 * No email address or phone number reaches the model (D110, D170): free
 * text from the record, the pasted message, the sender's instruction and the
 * draft being revised are all redacted first; only the organisation's own
 * public email and phone (already part of the context) are kept.
 *
 * Path: limits -> context builder -> redaction -> provider -> Zod-validated
 * output -> usage log. (Authentication and permissions are enforced by the route.)
 */
export async function generateFollowUp(ctx: RequestContext, input: FollowUpRequest): Promise<FollowUpResponse['data']> {
  if (input.purpose === 'PROPOSAL_FOLLOW_UP' && input.recordType !== 'deal') {
    throw new ApiError(400, 'BAD_REQUEST', 'Proposal follow-up is only available on deals.');
  }
  const reply = input.mode === 'REPLY';

  const { value, usage } = await runAiCall(
    ctx,
    { feature: 'FOLLOW_UP', recordType: input.recordType, recordId: input.recordId },
    async () => {
      const context = await buildFollowUpContext(ctx, input);
      const keep = [context.organisation.email, context.organisation.phone];
      const clean = (text: string | undefined) => (text ? redactContactDetails(text, { keep }).text : undefined);
      const revision = input.revision
        ? { edit: input.revision.edit, subject: clean(input.revision.subject), body: clean(input.revision.body)!, instruction: clean(input.revision.instruction) }
        : undefined;

      const provider = await getAiProvider();
      const budget = MAX_OUTPUT_TOKENS[input.channel][input.language === 'ENGLISH' ? 'ENGLISH' : 'OTHER'];
      const request = {
        system: getFollowUpSystemPrompt(input.channel, input.mode),
        prompt: buildFollowUpPrompt(context, {
          channel: input.channel,
          purpose: input.purpose,
          tone: input.tone,
          instructions: clean(input.instructions),
          mode: input.mode,
          language: input.language,
          // The customer's message is redacted with no exceptions.
          customerMessage: reply && input.customerMessage ? redactContactDetails(input.customerMessage).text : undefined,
          revision,
        }),
        temperature: 0.6,
        maxOutputTokens: budget,
      };
      const draft =
        input.channel === 'WHATSAPP'
          ? await provider.generateJson({ ...request, schema: followUpWhatsappOutputSchema }).then((result) => ({
              subject: null as string | null,
              subjectVariants: [] as string[],
              body: result.data.body,
              understood: result.data.understood,
              customerTone: result.data.customerTone,
              usage: result.usage,
            }))
          : await provider.generateJson({ ...request, schema: followUpModelOutputSchema }).then((result) => ({
              subject: result.data.subject as string | null,
              subjectVariants: cleanSubjectVariants(result.data.subject, result.data.altSubjects),
              body: result.data.body,
              understood: result.data.understood,
              customerTone: result.data.customerTone,
              usage: result.usage,
            }));
      // The recipient's number is read only after the prompt is built, and never goes to the model.
      const recipient = await loadFollowUpRecipient(ctx, input);
      return { value: { draft, context, phone: recipient.phone }, usage: draft.usage };
    },
  );

  const { draft, context } = value;
  return {
    channel: input.channel,
    mode: input.mode,
    language: input.language,
    subject: draft.subject,
    subjectVariants: draft.subjectVariants,
    body: draft.body,
    // The recipient comes from our own record, never from the model.
    to: context.to,
    toPhone: toWhatsAppNumber(value.phone),
    understood: reply ? understoodFrom(draft.understood, draft.customerTone) : null,
    contextUsed: context.contextUsed,
    contextItems: describeFollowUpContext(context),
    nextFollowUp: nextFollowUpFor(context, input),
    model: usage.model,
  };
}

/** The "<name> understood" line (D171): one short plain-text line, or nothing if the model gave none usable. */
function understoodFrom(intent: string | undefined, tone: CustomerTone | undefined): FollowUpResponse['data']['understood'] {
  const text = intent?.replace(/\s+/g, ' ').trim();
  if (!text || looksLikeHtml(text)) return null;
  return { intent: clip(text, UNDERSTOOD_MAX), tone: tone ?? 'NEUTRAL' };
}

function nextFollowUpFor(context: FollowUpContext, input: FollowUpRequest): FollowUpResponse['data']['nextFollowUp'] {
  const record = context.record;
  return suggestNextFollowUp({
    now: new Date(),
    timeZone: context.organisation.timezone,
    mode: input.mode,
    purpose: input.purpose,
    band: record.type === 'lead' && record.score ? (record.score.override ?? record.score.band) : null,
    quotationValidUntil: context.quotation?.validUntil ?? null,
  });
}

/**
 * GET /ai/follow-up/context (D170): the record line for the panel header and
 * the "Context used" items, from the same builder the draft uses. Not an AI
 * call and not counted against the limits.
 */
export async function getFollowUpContextSummary(
  ctx: RequestContext,
  target: { recordType: FollowUpRecordType; recordId: string },
): Promise<DraftContextResponse['data']> {
  const context = await buildFollowUpContext(ctx, target);
  return { record: { type: target.recordType, ...describeFollowUpRecord(context) }, items: describeFollowUpContext(context) };
}
