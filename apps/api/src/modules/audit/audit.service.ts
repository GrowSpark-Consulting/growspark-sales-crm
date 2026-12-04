import {
  AUDIT_SEARCH_STRIP_PATTERN,
  auditActionsMatching,
  auditEntityTypesMatching,
  auditSearchWords,
  type ListAuditEventsQuery,
  type AuditEventResponse,
} from '@growspark/shared';
import { prisma } from '../../db/prisma.js';
import { scoped } from '../../lib/scoped.js';
import { toSkipTake, buildPaginationMeta } from '../../lib/pagination.js';
import { ALLOWED_METADATA_KEYS, sanitizeAuditMetadata } from '../../lib/audit-metadata.js';
import { resolveDateRangeFilter, type InstantRangeFilter } from '../../lib/date-range-filter.js';
import type { RequestContext } from '../../lib/context.js';
import { Prisma, type AuditEvent } from '../../generated/prisma/client.js';

function toAuditEventResponse(event: AuditEvent): AuditEventResponse {
  return {
    id: event.id,
    actorId: event.actorId,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    metadata: sanitizeAuditMetadata(event.metadata),
    createdAt: event.createdAt.toISOString(),
  };
}

export interface ListAuditEventsResult {
  data: AuditEventResponse[];
  meta: { page: number; pageSize: number; total: number };
}

export async function listAuditEvents(
  ctx: RequestContext,
  query: ListAuditEventsQuery,
): Promise<ListAuditEventsResult> {
  // D196: a picked day is that whole day in the organisation's time zone, both ends inclusive.
  const createdAt = await resolveDateRangeFilter(ctx, query.from, query.to);
  if (query.q) {
    return searchAuditEvents(ctx, query, query.q, createdAt);
  }

  const where: Prisma.AuditEventWhereInput = {
    ...scoped(ctx),
    ...(query.action ? { action: query.action } : {}),
    ...(query.entityType ? { entityType: query.entityType } : {}),
    ...(query.actorId ? { actorId: query.actorId } : {}),
    ...(createdAt ? { createdAt } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.auditEvent.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(query) }),
    prisma.auditEvent.count({ where }),
  ]);

  return { data: rows.map(toAuditEventResponse), meta: buildPaginationMeta(query, total) };
}

/** Lower case and strip ASCII spaces/punctuation in SQL, the same rule as normalizeAuditText in @growspark/shared. */
function normalized(expression: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`regexp_replace(lower(${expression}), ${AUDIT_SEARCH_STRIP_PATTERN}, '', 'g')`;
}

/**
 * The plain-words search (D193). Each word must match (AND, any order) at
 * least one of: the action code or its table label, the record type or its
 * names, the actor's name ("System" when there is none) or id, the record
 * id, or the shown details (allowlisted metadata keys and their values; a
 * hidden key is never searched). Labels are resolved in TypeScript from the
 * same table the web renders with, and passed in as code lists; everything
 * else is compared after the same normalisation, with strpos, so the term
 * is always a bound parameter and never a LIKE pattern. Scoped to the
 * caller's organisation like the list; the other filters still apply.
 */
async function searchAuditEvents(
  ctx: RequestContext,
  query: ListAuditEventsQuery,
  term: string,
  createdAt: InstantRangeFilter | undefined,
): Promise<ListAuditEventsResult> {
  const words = auditSearchWords(term);
  if (words.length === 0) {
    // Only punctuation (for example "%" or "_"): nothing to look for, so nothing matches.
    return { data: [], meta: buildPaginationMeta(query, 0) };
  }

  const allowedKeys = [...ALLOWED_METADATA_KEYS];
  const filters: Prisma.Sql[] = [Prisma.sql`a.organization_id = ${ctx.orgId}::uuid`];
  if (query.action) filters.push(Prisma.sql`a.action = ${query.action}`);
  if (query.entityType) filters.push(Prisma.sql`a.entity_type = ${query.entityType}`);
  if (query.actorId) filters.push(Prisma.sql`a.actor_id = ${query.actorId}::uuid`);
  if (createdAt?.gte) filters.push(Prisma.sql`a.created_at >= ${createdAt.gte}`);
  if (createdAt?.lte) filters.push(Prisma.sql`a.created_at <= ${createdAt.lte}`);

  const wordConditions = words.map((word) => {
    const actions = auditActionsMatching(word);
    const entityTypes = auditEntityTypesMatching(word);
    return Prisma.sql`(strpos(s.haystack, ${word}) > 0
      OR s.action = ANY(${actions}::text[])
      OR s.entity_type = ANY(${entityTypes}::text[]))`;
  });

  // One normalised text per row; '|' between fields so a word cannot match across two fields.
  const searchable = Prisma.sql`
    SELECT a.id, a.created_at, a.action, a.entity_type,
      ${normalized(Prisma.sql`a.action`)} || '|' ||
      ${normalized(Prisma.sql`a.entity_type`)} || '|' ||
      ${normalized(Prisma.sql`coalesce(u.name, CASE WHEN a.actor_id IS NULL THEN 'System' ELSE '' END)`)} || '|' ||
      ${normalized(Prisma.sql`coalesce(a.actor_id::text, '')`)} || '|' ||
      ${normalized(Prisma.sql`coalesce(a.entity_id::text, '')`)} || '|' ||
      ${normalized(Prisma.sql`coalesce((
        SELECT string_agg(concat_ws(' ', m.key, m.value), ' ')
        FROM jsonb_each_text(CASE WHEN jsonb_typeof(a.metadata) = 'object' THEN a.metadata ELSE '{}'::jsonb END) AS m
        WHERE m.key = ANY(${allowedKeys}::text[])
      ), '')`)} AS haystack
    FROM audit_events a
    LEFT JOIN users u ON u.id = a.actor_id AND u.organization_id = a.organization_id
    WHERE ${Prisma.join(filters, ' AND ')}`;
  const matches = Prisma.join(wordConditions, ' AND ');
  const { skip, take } = toSkipTake(query);

  const [idRows, countRows] = await Promise.all([
    prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM (${searchable}) AS s
      WHERE ${matches}
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT ${take} OFFSET ${skip}`,
    prisma.$queryRaw<{ total: bigint }[]>`
      SELECT count(*) AS total FROM (${searchable}) AS s
      WHERE ${matches}`,
  ]);

  const ids = idRows.map((row) => row.id);
  const rows =
    ids.length > 0 ? await prisma.auditEvent.findMany({ where: { ...scoped(ctx), id: { in: ids } } }) : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ordered = ids.map((id) => byId.get(id)).filter((row): row is AuditEvent => row !== undefined);

  return {
    data: ordered.map(toAuditEventResponse),
    meta: buildPaginationMeta(query, Number(countRows[0]?.total ?? 0)),
  };
}
