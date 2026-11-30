import {
  followUpModelOutputSchema,
  followUpWhatsappOutputSchema,
  toWhatsAppNumber,
  type FollowUpRequest,
  type FollowUpResponse,
} from '@growspark/shared';
import { ApiError } from '../../../middleware/error-handler.js';
import type { RequestContext } from '../../../lib/context.js';
import { buildFollowUpContext } from '../context/follow-up-context.js';
import { loadFollowUpRecipient } from '../context/recipient.js';
import { getAiProvider } from '../provider/index.js';
import { runAiCall } from '../usage.js';
import { buildFollowUpPrompt, getFollowUpSystemPrompt } from './prompt.js';

/**
 * Drafts an email or a WhatsApp message for a lead or deal (Day 1; channels
 * D114). It only ever returns text for a person to review: nothing is saved
 * and nothing is sent here. Saving the draft as a note goes through the
 * normal activities endpoint.
 *
 * Path: limits -> context builder -> provider -> Zod-validated output -> usage log.
 * (Authentication and permissions are already enforced by the route.)
 */
export async function generateFollowUp(ctx: RequestContext, input: FollowUpRequest): Promise<FollowUpResponse['data']> {
  if (input.purpose === 'PROPOSAL_FOLLOW_UP' && input.recordType !== 'deal') {
    throw new ApiError(400, 'BAD_REQUEST', 'Proposal follow-up is only available on deals.');
  }

  const { value, usage } = await runAiCall(
    ctx,
    { feature: 'FOLLOW_UP', recordType: input.recordType, recordId: input.recordId },
    async () => {
      const context = await buildFollowUpContext(ctx, input);
      const provider = await getAiProvider();
      const request = {
        system: getFollowUpSystemPrompt(input.channel),
        prompt: buildFollowUpPrompt(context, {
          channel: input.channel,
          purpose: input.purpose,
          tone: input.tone,
          instructions: input.instructions,
        }),
        temperature: 0.6,
      };
      const draft =
        input.channel === 'WHATSAPP'
          ? {
              subject: null,
              ...(await provider.generateJson({ ...request, schema: followUpWhatsappOutputSchema, maxOutputTokens: 512 })),
            }
          : await provider
              .generateJson({ ...request, schema: followUpModelOutputSchema, maxOutputTokens: 1024 })
              .then((result) => ({ subject: result.data.subject as string | null, ...result }));
      // The recipient's number is read only after the prompt is built, and never goes to the model.
      const recipient = await loadFollowUpRecipient(ctx, input);
      return {
        value: { body: draft.data.body, subject: draft.subject, context, phone: recipient.phone },
        usage: draft.usage,
      };
    },
  );

  return {
    channel: input.channel,
    subject: value.subject,
    body: value.body,
    // The recipient comes from our own record, never from the model.
    to: value.context.to,
    toPhone: toWhatsAppNumber(value.phone),
    contextUsed: value.context.contextUsed,
    model: usage.model,
  };
}
