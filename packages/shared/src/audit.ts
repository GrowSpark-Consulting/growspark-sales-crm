import { z } from 'zod';
import { dateRangeBoundQueryParam, pageQuerySchema, paginationMetaSchema } from './common.js';
import { AUDIT_SEARCH_MAX_LENGTH } from './audit-labels.js';

export const listAuditEventsQuerySchema = pageQuerySchema.extend({
  action: z.string().trim().min(1).optional(),
  entityType: z.string().trim().min(1).optional(),
  actorId: z.uuid().optional(),
  /** A calendar day is the whole day in the organisation's time zone, both ends inclusive (D196). */
  from: dateRangeBoundQueryParam.optional(),
  to: dateRangeBoundQueryParam.optional(),
  /** Plain-words search across action, record type, actor, record id and details (D193). Blank means no search. */
  q: z
    .string()
    .trim()
    .max(AUDIT_SEARCH_MAX_LENGTH)
    .optional()
    .transform((value) => (value ? value : undefined)),
});
export type ListAuditEventsQuery = z.infer<typeof listAuditEventsQuerySchema>;

export const auditEventResponseSchema = z.object({
  id: z.string(),
  actorId: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  metadata: z.unknown().nullable(),
  createdAt: z.string(),
});
export type AuditEventResponse = z.infer<typeof auditEventResponseSchema>;

export const auditEventsListResponseSchema = z.object({
  data: z.array(auditEventResponseSchema),
  meta: paginationMetaSchema,
});
