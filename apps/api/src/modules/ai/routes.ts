import type { Application } from 'express';
import {
  PERMISSIONS,
  aiStatusResponseSchema,
  aiUsageResponseSchema,
  followUpRecipientQuerySchema,
  followUpRecipientResponseSchema,
  followUpRequestSchema,
  followUpResponseSchema,
  hasPermission,
  type FollowUpRecipientQuery,
  type FollowUpRecordType,
  type FollowUpRequest,
} from '@growspark/shared';
import type { RequestContext } from '../../lib/context.js';
import { loadFollowUpRecipient } from './context/recipient.js';
import { defineRoute } from '../../lib/route-registry.js';
import { ApiError } from '../../middleware/error-handler.js';
import { isAiAvailable } from './config.js';
import { generateFollowUp } from './followUp/follow-up.service.js';
import { getAiUsageSummary } from './usage.js';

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
          aiStatusResponseSchema.parse({ data: { enabled, features: { followUp: enabled, leadScore: false, assistant: false } } }),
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
}
