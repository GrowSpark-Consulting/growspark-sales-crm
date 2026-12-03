import type { Application } from 'express';
import {
  PERMISSIONS,
  aiStatusResponseSchema,
  aiUsageResponseSchema,
  assistantFeedbackRequestSchema,
  assistantRequestSchema,
  assistantResponseSchema,
  type AssistantFeedbackRequest,
  type AssistantRequest,
  followUpRecipientQuerySchema,
  followUpRecipientResponseSchema,
  followUpRequestSchema,
  followUpResponseSchema,
  hasPermission,
  idParamSchema,
  listLeadsQuerySchema,
  leadScoreSummaryResponseSchema,
  type ListLeadsQuery,
  scoreBatchRequestSchema,
  scoreBatchResponseSchema,
  scoreLeadResponseSchema,
  type IdParam,
  type ScoreBatchRequest,
  type FollowUpRecipientQuery,
  type FollowUpRecordType,
  type FollowUpRequest,
  createEmailTemplateSchema,
  draftContextResponseSchema,
  emailTemplateResponseSchema,
  emailTemplatesListResponseSchema,
  renameEmailTemplateSchema,
  type CreateEmailTemplateInput,
  type RenameEmailTemplateInput,
} from '@growspark/shared';
import type { RequestContext } from '../../lib/context.js';
import { loadFollowUpRecipient } from './context/recipient.js';
import { defineRoute } from '../../lib/route-registry.js';
import { ApiError } from '../../middleware/error-handler.js';
import { isAiAvailable } from './config.js';
import { generateFollowUp, getFollowUpContextSummary } from './followUp/follow-up.service.js';
import { createEmailTemplate, deleteEmailTemplate, listEmailTemplates, renameEmailTemplate } from './templates/email-templates.service.js';
import { scoreLead, scoreLeadsBatch } from './leadScore/lead-score.service.js';
import { getLeadScoreSummary } from '../leads/leads.service.js';
import { getAiUsageSummary } from './usage.js';
import { askAssistant } from './assistant/assistant.service.js';
import { recordAssistantFeedback } from './assistant/feedback.service.js';

/**
 * /api/v1/ai/* (the plan says /api/ai/*; this API's convention is /api/v1).
 * Every AI route needs `ai:use`; the follow-up route also needs the normal
 * view permission for the record it is about (D112).
 */
function requireRecordView(ctx: RequestContext, recordType: FollowUpRecordType): void {
  const viewPermission = recordType === 'lead' ? PERMISSIONS.LEADS_READ : PERMISSIONS.DEALS_READ;
  if (!hasPermission(ctx.role, viewPermission)) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
  }
}

/** Scoring saves to the lead, so it needs lead write permission on top of ai:use (plan, Day 2). */
function requireLeadUpdate(ctx: RequestContext): void {
  if (!hasPermission(ctx.role, PERMISSIONS.LEADS_WRITE)) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
  }
}

export function registerAiRoutes(app: Application): void {
  // Any signed-in user may ask whether AI is on (the web app uses it to show or
  // hide buttons). The web app also checks the user's own `ai:use`.
  defineRoute({
    app,
    method: 'get',
    path: '/api/v1/ai/status',
    auth: 'authenticated',
    handler: (_req, res, next) => {
      try {
        const enabled = isAiAvailable();
        // Each flag turns true only once that day's work ships.
        res.status(200).json(
          aiStatusResponseSchema.parse({ data: { enabled, features: { followUp: enabled, leadScore: enabled, assistant: enabled } } }),
        );
      } catch (err) {
        next(err);
      }
    },
  });

  defineRoute({
    app,
    method: 'get',
    path: '/api/v1/ai/usage',
    auth: PERMISSIONS.SETTINGS_MANAGE,
    handler: async (req, res, next) => {
      try {
        res.status(200).json(aiUsageResponseSchema.parse({ data: await getAiUsageSummary(req.ctx!) }));
      } catch (err) {
        next(err);
      }
    },
  });

  defineRoute({
    app,
    method: 'post',
    path: '/api/v1/ai/follow-up',
    auth: PERMISSIONS.AI_USE,
    validate: { body: followUpRequestSchema },
    handler: async (req, res, next) => {
      try {
        const ctx = req.ctx!;
        const body = req.body as FollowUpRequest;
        requireRecordView(ctx, body.recordType);
        res.status(200).json(followUpResponseSchema.parse({ data: await generateFollowUp(ctx, body) }));
      } catch (err) {
        next(err);
      }
    },
  });

  // Which contact details the record has (booleans only), so the panel can
  // enable Email / WhatsApp before anything is generated (D114). Not an AI call.
  defineRoute({
    app,
    method: 'get',
    path: '/api/v1/ai/recipient',
    auth: PERMISSIONS.AI_USE,
    validate: { query: followUpRecipientQuerySchema },
    handler: async (req, res, next) => {
      try {
        const ctx = req.ctx!;
        const query = req.validatedQuery as FollowUpRecipientQuery;
        requireRecordView(ctx, query.recordType);
        const recipient = await loadFollowUpRecipient(ctx, query);
        res
          .status(200)
          .json(followUpRecipientResponseSchema.parse({ data: { hasEmail: recipient.email !== null, hasPhone: recipient.phone !== null } }));
      } catch (err) {
        next(err);
      }
    },
  });

  // The AI draft panel (D170): the record line and the "Context used" items,
  // built by the same code as the prompt. Not an AI call, not counted.
  defineRoute({
    app,
    method: 'get',
    path: '/api/v1/ai/follow-up/context',
    auth: PERMISSIONS.AI_USE,
    validate: { query: followUpRecipientQuerySchema },
    handler: async (req, res, next) => {
      try {
        const ctx = req.ctx!;
        const query = req.validatedQuery as FollowUpRecipientQuery;
        requireRecordView(ctx, query.recordType);
        res.status(200).json(draftContextResponseSchema.parse({ data: await getFollowUpContextSummary(ctx, query) }));
      } catch (err) {
        next(err);
      }
    },
  });

  // The AI draft panel (D173): saved favourite templates, the signed-in user's own only.
  defineRoute({
    app,
    method: 'get',
    path: '/api/v1/ai/templates',
    auth: PERMISSIONS.AI_USE,
    handler: async (req, res, next) => {
      try {
        res.status(200).json(emailTemplatesListResponseSchema.parse({ data: await listEmailTemplates(req.ctx!) }));
      } catch (err) {
        next(err);
      }
    },
  });

  defineRoute({
    app,
    method: 'post',
    path: '/api/v1/ai/templates',
    auth: PERMISSIONS.AI_USE,
    validate: { body: createEmailTemplateSchema },
    handler: async (req, res, next) => {
      try {
        const data = await createEmailTemplate(req.ctx!, req.body as CreateEmailTemplateInput);
        res.status(201).json(emailTemplateResponseSchema.parse({ data }));
      } catch (err) {
        next(err);
      }
    },
  });

  defineRoute({
    app,
    method: 'patch',
    path: '/api/v1/ai/templates/:id',
    auth: PERMISSIONS.AI_USE,
    validate: { params: idParamSchema, body: renameEmailTemplateSchema },
    handler: async (req, res, next) => {
      try {
        const { id } = req.params as unknown as IdParam;
        const data = await renameEmailTemplate(req.ctx!, id, req.body as RenameEmailTemplateInput);
        res.status(200).json(emailTemplateResponseSchema.parse({ data }));
      } catch (err) {
        next(err);
      }
    },
  });

  defineRoute({
    app,
    method: 'delete',
    path: '/api/v1/ai/templates/:id',
    auth: PERMISSIONS.AI_USE,
    validate: { params: idParamSchema },
    handler: async (req, res, next) => {
      try {
        const { id } = req.params as unknown as IdParam;
        await deleteEmailTemplate(req.ctx!, id);
        res.status(204).end();
      } catch (err) {
        next(err);
      }
    },
  });

  // AI Day 2 UI (D123): band, quick-filter and unscored counts for the leads
  // list's summary strip. Counts only: no AI call, not counted against limits.
  defineRoute({
    app,
    method: 'get',
    path: '/api/v1/ai/leads/summary',
    auth: PERMISSIONS.AI_USE,
    validate: { query: listLeadsQuerySchema },
    handler: async (req, res, next) => {
      try {
        const ctx = req.ctx!;
        if (!hasPermission(ctx.role, PERMISSIONS.LEADS_READ)) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
        }
        const data = await getLeadScoreSummary(ctx, req.validatedQuery as ListLeadsQuery);
        res.status(200).json(leadScoreSummaryResponseSchema.parse({ data }));
      } catch (err) {
        next(err);
      }
    },
  });

  // AI Day 2: score up to 20 leads, one at a time (D116). Registered before
  // the single-lead route only for readability; the paths cannot collide.
  defineRoute({
    app,
    method: 'post',
    path: '/api/v1/ai/leads/score-batch',
    auth: PERMISSIONS.AI_USE,
    validate: { body: scoreBatchRequestSchema },
    handler: async (req, res, next) => {
      try {
        const ctx = req.ctx!;
        requireLeadUpdate(ctx);
        res.status(200).json(scoreBatchResponseSchema.parse({ data: await scoreLeadsBatch(ctx, req.body as ScoreBatchRequest) }));
      } catch (err) {
        next(err);
      }
    },
  });

  // AI Day 3 (D111, D134-D141; D178-D181): the assistant. Needs ai:use; each
  // tool then checks its own data permission. It never writes: a proposed task
  // is saved only by the person's confirmation through the activities API.
  // Nothing is stored except one metadata-only usage row per model call.
  defineRoute({
    app,
    method: 'post',
    path: '/api/v1/ai/assistant',
    auth: PERMISSIONS.AI_USE,
    validate: { body: assistantRequestSchema },
    handler: async (req, res, next) => {
      try {
        const data = await askAssistant(req.ctx!, req.body as AssistantRequest);
        res.status(200).json(assistantResponseSchema.parse({ data }));
      } catch (err) {
        next(err);
      }
    },
  });

  // Thumbs up or down on an answer (D180). Not an AI call. The body is strict:
  // a rating, an optional reason, the question's length and tool names only,
  // never the question or the answer text. Limited per user per hour.
  defineRoute({
    app,
    method: 'post',
    path: '/api/v1/ai/assistant/feedback',
    auth: PERMISSIONS.AI_USE,
    validate: { body: assistantFeedbackRequestSchema },
    handler: async (req, res, next) => {
      try {
        await recordAssistantFeedback(req.ctx!, req.body as AssistantFeedbackRequest);
        res.status(204).end();
      } catch (err) {
        next(err);
      }
    },
  });

  // AI Day 2: score one lead and save it. Always answers with a saved score;
  // when AI is unavailable the score is rules only and `aiError` says why.
  defineRoute({
    app,
    method: 'post',
    path: '/api/v1/ai/leads/:id/score',
    auth: PERMISSIONS.AI_USE,
    validate: { params: idParamSchema },
    handler: async (req, res, next) => {
      try {
        const ctx = req.ctx!;
        requireLeadUpdate(ctx);
        const { id } = req.params as unknown as IdParam;
        res.status(200).json(scoreLeadResponseSchema.parse({ data: await scoreLead(ctx, id) }));
      } catch (err) {
        next(err);
      }
    },
  });
}
