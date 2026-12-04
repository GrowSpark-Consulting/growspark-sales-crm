import {
  normalizeEmail,
  normalizePhone,
  normalizeCompanyName,
  effectivePriority,
  leadScoreReasonSchema,
  GOING_COLD_DAYS,
  LEAD_SCORE_SIGNAL_LABELS,
  LEAD_SCOREABLE_STATUSES,
} from '@growspark/shared';
import type {
  CreateLeadInput,
  UpdateLeadInput,
  UpdateLeadStatusInput,
  ListLeadsQuery,
  LeadDuplicateCheckQuery,
  LeadResponse,
  LeadStatusHistoryResponse,
  DuplicateMatch,
  NextActivitySummary,
  LeadScore,
  LeadPriorityOverride,
  PriorityOverrideRequest,
  LeadScoreDetails,
  LeadScoreSummary,
  LeadScoreSummaryResponse,
} from '@growspark/shared';
import { prisma } from '../../db/prisma.js';
import { Prisma as PrismaRuntime } from '../../generated/prisma/client.js';
import { ApiError } from '../../middleware/error-handler.js';
import { scoped } from '../../lib/scoped.js';
import { writeAudit } from '../../lib/audit.js';
import { toSkipTake, buildPaginationMeta } from '../../lib/pagination.js';
import { buildOrderBy } from '../../lib/list-query.js';
import { CSV_EXPORT_ROW_LIMIT, type CsvColumn } from '../../lib/csv.js';
import { findDuplicateLeads } from '../../lib/duplicates.js';
import { findNextActivity } from '../../lib/next-activity.js';
import { orgDayBounds } from '../../lib/org-time.js';
import { resolveDateRangeFilter } from '../../lib/date-range-filter.js';
import { buildLeadScoreInput } from '../ai/context/lead-score-context.js';
import { boostOpportunities, computeRulesScore } from '../ai/leadScore/rules.js';
import { notifyAssignment } from '../notifications/notifications.service.js';
import type { RequestContext } from '../../lib/context.js';
import type { Lead, Prisma } from '../../generated/prisma/client.js';

type LeadConversionSummary = { companyId: string; contactId: string; dealId: string | null } | null;

/** A lead row, optionally with the name of whoever set its priority override (D118). */
type LeadRow = Lead & { priorityOverrideBy?: { name: string } | null };

/** Read every list/detail row with this, so the override's author name comes along in the same query. */
const WITH_OVERRIDE_AUTHOR = { priorityOverrideBy: { select: { name: true } } } as const;

/**
 * AI Day 2: the saved score, or null when never scored. Stored reasons are
 * re-validated on the way out, so a malformed JSON value can never reach a
 * client; it simply shows no reasons.
 */
export function toLeadScore(lead: Lead): LeadScore | null {
  if (lead.aiScore === null || lead.aiScoreBand === null || lead.aiScoredAt === null) return null;
  const reasons = leadScoreReasonSchema.array().safeParse(lead.aiScoreReasons);
  return {
    value: lead.aiScore,
    band: lead.aiScoreBand,
    rulePoints: lead.aiScoreRulePoints ?? lead.aiScore,
    adjustment: lead.aiScoreAdjustment,
    reasons: reasons.success ? reasons.data : [],
    method: lead.aiScoreMethod ?? 'RULES_ONLY',
    model: lead.aiScoreModel,
    scoredAt: lead.aiScoredAt.toISOString(),
  };
}

function toPriorityOverride(lead: LeadRow): LeadPriorityOverride | null {
  if (lead.priorityOverride === null) return null;
  return {
    band: lead.priorityOverride,
    reason: lead.priorityOverrideReason,
    byId: lead.priorityOverrideById,
    byName: lead.priorityOverrideBy?.name ?? null,
    at: lead.priorityOverrideAt ? lead.priorityOverrideAt.toISOString() : null,
  };
}

/**
 * The compact score a ScoreBadge needs (D125), for search results and Today
 * items. Built from columns already on the row: no extra query.
 */
export function toLeadScoreSummary(lead: Pick<Lead, 'aiScore' | 'aiScoreBand' | 'aiScoreReasons' | 'priorityOverride'>): LeadScoreSummary {
  const reasons = leadScoreReasonSchema.array().safeParse(lead.aiScoreReasons);
  return {
    value: lead.aiScore,
    band: effectivePriority(lead.priorityOverride, lead.aiScoreBand),
    scoreBand: lead.aiScoreBand,
    overridden: lead.priorityOverride !== null,
    reasons: reasons.success ? reasons.data.slice(0, 2) : [],
  };
}

function toLeadResponse(
  lead: LeadRow,
  conversion: LeadConversionSummary = null,
  nextActivity?: NextActivitySummary | null,
  scoreStale?: boolean,
  scoreDetails?: LeadScoreDetails,
): LeadResponse {
  return {
    id: lead.id,
    firstName: lead.firstName,
    lastName: lead.lastName,
    email: lead.email,
    phone: lead.phone,
    companyName: lead.companyName,
    website: lead.website,
    jobTitle: lead.jobTitle,
    industry: lead.industry,
    sourceId: lead.sourceId,
    sourceDetail: lead.sourceDetail,
    status: lead.status,
    priority: lead.priority,
    ownerId: lead.ownerId,
    requirement: lead.requirement,
    estimatedBudget: lead.estimatedBudget ? lead.estimatedBudget.toString() : null,
    purchaseTimeline: lead.purchaseTimeline,
    nextFollowUpAt: lead.nextFollowUpAt ? lead.nextFollowUpAt.toISOString() : null,
    notes: lead.notes,
    capturedFields: lead.capturedFields,
    convertedAt: lead.convertedAt ? lead.convertedAt.toISOString() : null,
    archivedAt: lead.archivedAt ? lead.archivedAt.toISOString() : null,
    createdAt: lead.createdAt.toISOString(),
    updatedAt: lead.updatedAt.toISOString(),
    conversion,
    score: toLeadScore(lead),
    priorityOverride: toPriorityOverride(lead),
    effectivePriority: effectivePriority(lead.priorityOverride, lead.aiScoreBand),
    ...(nextActivity !== undefined ? { nextActivity } : {}),
    ...(scoreStale !== undefined ? { scoreStale } : {}),
    ...(scoreDetails !== undefined ? { scoreDetails } : {}),
  };
}

// Only called at a call site that already checked `input.field !== undefined`
// — see companies.service.ts's identical helper for why the signature stays
// on a plain `string`, not `string | undefined` (exactOptionalPropertyTypes).
function blankToNull(value: string): string | null {
  return value === '' ? null : value;
}

async function assertOwnerInOrg(
  tx: Prisma.TransactionClient,
  organizationId: string,
  ownerId: string | null | undefined,
): Promise<void> {
  if (!ownerId) return;
  const owner = await tx.user.findFirst({ where: { id: ownerId, organizationId } });
  if (!owner) {
    throw new ApiError(404, 'NOT_FOUND', 'Owner not found');
  }
}

/**
 * The source must belong to the organisation (404 otherwise) and be active
 * (422), unless it is the record's own current source: an edit that resends
 * an inactive source the record already has must keep working (D93).
 */
async function assertSourceInOrg(
  tx: Prisma.TransactionClient,
  organizationId: string,
  sourceId: string,
  currentSourceId?: string | null,
): Promise<void> {
  const source = await tx.leadSource.findFirst({ where: { id: sourceId, organizationId } });
  if (!source) {
    throw new ApiError(404, 'NOT_FOUND', 'Lead source not found');
  }
  if (!source.isActive && source.id !== currentSourceId) {
    throw new ApiError(422, 'VALIDATION_FAILED', 'This lead source is no longer active', [
      { path: 'sourceId', message: 'This lead source is no longer active' },
    ]);
  }
}

export interface ListLeadsResult {
  data: LeadResponse[];
  meta: { page: number; pageSize: number; total: number };
}

/**
 * AI Day 2: ?priorityBand= filters on the effective priority: the staff
 * override when set, otherwise the score's band. UNSCORED = neither.
 */
/**
 * D132: "Not scored" — the one definition behind the "Not scored" chip, donut
 * segment and filter, the "Score N unscored leads" count, and the leads the
 * batch "unscored" mode picks. A lead that can be scored (open: New,
 * Contacted, Qualified or Unqualified; not archived) with no score and no
 * priority set. Converted and archived leads are never "Not scored".
 * Not organisation-scoped by itself: always combine with `scoped(ctx)`.
 */
export const NOT_SCORED_WHERE = {
  archivedAt: null,
  status: { in: [...LEAD_SCOREABLE_STATUSES] },
  aiScoredAt: null,
  aiScoreBand: null,
  priorityOverride: null,
} satisfies Prisma.LeadWhereInput;

/** D132: converted leads with no score and no priority (their own, neutral segment; they cannot be scored). */
const CONVERTED_UNSCORED_WHERE = { status: 'CONVERTED', aiScoreBand: null, priorityOverride: null } satisfies Prisma.LeadWhereInput;

function priorityBandWhere(bands: NonNullable<ListLeadsQuery['priorityBand']>): Prisma.LeadWhereInput {
  return {
    OR: bands.map((band): Prisma.LeadWhereInput =>
      band === 'UNSCORED' ? NOT_SCORED_WHERE : { OR: [{ priorityOverride: band }, { priorityOverride: null, aiScoreBand: band }] },
    ),
  };
}

/** sort=aiScore puts unscored leads last in both directions; every other field sorts as before. */
function buildLeadsOrderBy(sort: ListLeadsQuery['sort']): Prisma.LeadOrderByWithRelationInput[] {
  if (sort?.field === 'aiScore') {
    return [{ aiScore: { sort: sort.direction, nulls: 'last' } }, { createdAt: 'desc' }];
  }
  return [buildOrderBy(sort, { field: 'createdAt', direction: 'desc' })];
}

const OPEN_ACTIVITY = { status: 'OPEN' as const, type: { in: ['TASK', 'CALL', 'MEETING'] as ('TASK' | 'CALL' | 'MEETING')[] } };

/**
 * Leads whose details or activities changed after they were scored (the same
 * rule as `scoreStale`, D117). Comparing two columns, and one across a
 * relation, is not expressible in a Prisma `where`, so this one query is SQL.
 * Organisation-scoped like every other query.
 */
async function staleScoreLeadIds(ctx: RequestContext): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT l.id FROM leads l
    WHERE l.organization_id = ${ctx.orgId}::uuid
      AND l.ai_scored_at IS NOT NULL
      AND (
        l.updated_at > l.ai_scored_at
        OR EXISTS (
          SELECT 1 FROM activities a
          WHERE a.organization_id = ${ctx.orgId}::uuid AND a.lead_id = l.id AND a.updated_at > l.ai_scored_at
        )
      )`;
  return rows.map((row) => row.id);
}

/**
 * AI Day 2 UI (D123): the leads list quick filters.
 * - NEEDS_ATTENTION: effective priority Hot, and no open task/call/meeting or
 *   one that is overdue (due before today in the organisation's time zone).
 * - GOING_COLD: effective priority Hot or Warm, open, and no activity created
 *   or completed in the last 7 days.
 * - STALE_SCORE: details changed since the lead was scored.
 */
async function quickFilterWhere(ctx: RequestContext, quick: NonNullable<ListLeadsQuery['quick']>, now = new Date()): Promise<Prisma.LeadWhereInput> {
  if (quick === 'STALE_SCORE') return { id: { in: await staleScoreLeadIds(ctx) } };
  if (quick === 'NEEDS_ATTENTION') {
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { timezone: true } });
    const todayStart = orgDayBounds(now, organization.timezone).start;
    return {
      AND: [
        priorityBandWhere(['HOT']),
        { status: { notIn: ['CONVERTED', 'UNQUALIFIED'] } },
        { OR: [{ activities: { none: OPEN_ACTIVITY } }, { activities: { some: { ...OPEN_ACTIVITY, dueAt: { lt: todayStart } } } }] },
      ],
    };
  }
  const since = new Date(now.getTime() - GOING_COLD_DAYS * 24 * 60 * 60 * 1000);
  return {
    AND: [
      priorityBandWhere(['HOT', 'WARM']),
      { status: { notIn: ['CONVERTED', 'UNQUALIFIED'] } },
      { activities: { none: { OR: [{ createdAt: { gte: since } }, { completedAt: { gte: since } }] } } },
    ],
  };
}

/** Shared by listLeads, exportLeads and the score summary so they never drift out of sync. */
async function buildLeadsWhere(ctx: RequestContext, query: ListLeadsQuery): Promise<Prisma.LeadWhereInput> {
  const and: Prisma.LeadWhereInput[] = [];
  if (query.priorityBand) and.push(priorityBandWhere(query.priorityBand));
  if (query.quick) and.push(await quickFilterWhere(ctx, query.quick));
  // D196: a picked day is that whole day in the organisation's time zone, both ends inclusive.
  const createdAt = await resolveDateRangeFilter(ctx, query.createdFrom, query.createdTo);
  return {
    ...scoped(ctx),
    ...(and.length > 0 ? { AND: and } : {}),
    archivedAt: query.archived ? { not: null } : null,
    ...(query.status ? { status: query.status } : {}),
    ...(query.sourceId ? { sourceId: query.sourceId } : {}),
    ...(query.ownerId ? { ownerId: query.ownerId } : {}),
    ...(query.priority ? { priority: query.priority } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(query.q
      ? {
          OR: [
            { firstName: { contains: query.q, mode: 'insensitive' } },
            { lastName: { contains: query.q, mode: 'insensitive' } },
            { email: { contains: query.q, mode: 'insensitive' } },
            { phone: { contains: query.q, mode: 'insensitive' } },
            { companyName: { contains: query.q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
}

export async function listLeads(ctx: RequestContext, query: ListLeadsQuery): Promise<ListLeadsResult> {
  const where = await buildLeadsWhere(ctx, query);
  const orderBy = buildLeadsOrderBy(query.sort);

  const [rows, total] = await Promise.all([
    prisma.lead.findMany({ where, orderBy, include: WITH_OVERRIDE_AUTHOR, ...toSkipTake(query) }),
    prisma.lead.count({ where }),
  ]);
  const stale = await staleAmong(ctx, rows);

  return { data: rows.map((lead) => toLeadResponse(lead, null, undefined, stale.has(lead.id))), meta: buildPaginationMeta(query, total) };
}

/**
 * D132: which of these leads have a stale score (the D117 rule, same as
 * `isScoreStale`), for one page of list rows in at most one extra query.
 */
async function staleAmong(ctx: RequestContext, leads: Lead[]): Promise<Set<string>> {
  const stale = new Set<string>();
  const pending = new Map<string, Date>();
  for (const lead of leads) {
    if (!lead.aiScoredAt) continue;
    if (lead.updatedAt > lead.aiScoredAt) stale.add(lead.id);
    else pending.set(lead.id, lead.aiScoredAt);
  }
  if (pending.size === 0) return stale;
  const latest = await prisma.activity.groupBy({
    by: ['leadId'],
    where: { ...scoped(ctx), leadId: { in: [...pending.keys()] } },
    _max: { updatedAt: true },
  });
  for (const row of latest) {
    const scoredAt = row.leadId ? pending.get(row.leadId) : undefined;
    if (scoredAt && row._max.updatedAt && row._max.updatedAt > scoredAt) stale.add(row.leadId!);
  }
  return stale;
}

export interface LeadExportRow extends Lead {
  owner: { name: string } | null;
  source: { name: string };
}

/** Same filters/sort as listLeads, uncapped by page/pageSize, capped at CSV_EXPORT_ROW_LIMIT instead. */
export async function exportLeads(ctx: RequestContext, query: ListLeadsQuery): Promise<LeadExportRow[]> {
  const where = await buildLeadsWhere(ctx, query);
  const orderBy = buildLeadsOrderBy(query.sort);

  return prisma.lead.findMany({
    where,
    orderBy,
    take: CSV_EXPORT_ROW_LIMIT,
    include: { owner: { select: { name: true } }, source: { select: { name: true } } },
  });
}

export const LEAD_EXPORT_COLUMNS: readonly CsvColumn<LeadExportRow>[] = [
  { header: 'Lead ID', value: (r) => r.id },
  { header: 'First name', value: (r) => r.firstName },
  { header: 'Last name', value: (r) => r.lastName },
  { header: 'Email', value: (r) => r.email },
  { header: 'Phone', value: (r) => r.phone },
  { header: 'Company name', value: (r) => r.companyName },
  { header: 'Website', value: (r) => r.website },
  { header: 'Job title', value: (r) => r.jobTitle },
  { header: 'Industry', value: (r) => r.industry },
  { header: 'Source', value: (r) => r.source.name },
  { header: 'Source detail', value: (r) => r.sourceDetail },
  { header: 'Status', value: (r) => r.status },
  { header: 'Priority', value: (r) => r.priority },
  { header: 'Owner', value: (r) => r.owner?.name ?? null },
  { header: 'Requirement', value: (r) => r.requirement },
  { header: 'Estimated budget', value: (r) => r.estimatedBudget },
  { header: 'Purchase timeline', value: (r) => r.purchaseTimeline },
  { header: 'Next follow-up', value: (r) => r.nextFollowUpAt },
  { header: 'Notes', value: (r) => r.notes },
  { header: 'Converted at', value: (r) => r.convertedAt },
  { header: 'Archived at', value: (r) => r.archivedAt },
  { header: 'Created at', value: (r) => r.createdAt },
  { header: 'Updated at', value: (r) => r.updatedAt },
];

export interface LeadMutationResult {
  lead: LeadResponse;
  duplicates: DuplicateMatch[];
}

export async function createLead(ctx: RequestContext, input: CreateLeadInput): Promise<LeadMutationResult> {
  const emailNormalized = normalizeEmail(input.email);
  const phoneNormalized = normalizePhone(input.phone);
  const companyNameNormalized = normalizeCompanyName(input.companyName);

  const created = await prisma.$transaction(async (tx) => {
    const sourceId = input.sourceId ?? (await tx.leadSource.findFirst({
      where: { organizationId: ctx.orgId, name: 'Manual' },
      select: { id: true },
    }))?.id;
    if (!sourceId) throw new ApiError(422, 'VALIDATION_FAILED', 'The Manual lead source is not configured.');
    await assertSourceInOrg(tx, ctx.orgId, sourceId);
    await assertOwnerInOrg(tx, ctx.orgId, input.ownerId);

    const lead = await tx.lead.create({
      data: {
        organizationId: ctx.orgId,
        firstName: input.firstName,
        lastName: input.lastName ?? null,
        email: input.email ?? null,
        emailNormalized,
        phone: input.phone ?? null,
        phoneNormalized,
        companyName: input.companyName ?? null,
        companyNameNormalized,
        website: input.website ?? null,
        jobTitle: input.jobTitle ?? null,
        industry: input.industry ?? null,
        sourceId,
        sourceDetail: input.sourceDetail ?? null,
        priority: input.priority ?? 'MEDIUM',
        ownerId: input.ownerId ?? null,
        requirement: input.requirement ?? null,
        estimatedBudget: input.estimatedBudget === undefined ? null : new PrismaRuntime.Decimal(input.estimatedBudget),
        purchaseTimeline: input.purchaseTimeline ?? null,
        nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null,
        notes: input.notes ?? null,
        ...(input.capturedFields !== undefined
          ? { capturedFields: input.capturedFields as Prisma.InputJsonValue }
          : {}),
      },
    });
    await writeAudit(tx, ctx, {
      action: 'lead.created',
      entityType: 'lead',
      entityId: lead.id,
      metadata: { firstName: lead.firstName, lastName: lead.lastName, sourceId: lead.sourceId },
    });
    return lead;
  });

  // After commit, best-effort (D90): never rolls back or fails the create.
  await notifyAssignment(ctx, 'LEAD_ASSIGNED', created.id, created.ownerId);

  const duplicates = await findDuplicateLeads(
    ctx,
    { emailNormalized, phoneNormalized, companyNameNormalized },
    { excludeId: created.id },
  );
  return { lead: toLeadResponse(created), duplicates };
}

export async function getLead(ctx: RequestContext, id: string): Promise<LeadResponse> {
  const lead = await prisma.lead.findFirst({
    where: { id, ...scoped(ctx) },
    include: { organization: { select: { timezone: true } }, ...WITH_OVERRIDE_AUTHOR },
  });
  if (!lead) {
    throw new ApiError(404, 'NOT_FOUND', 'Lead not found');
  }
  // Package 3.5: only the detail endpoint pays for this extra lookup — a
  // non-converted lead simply has no LeadConversion row, so this is a
  // cheap miss for the common case, not a join every list row would carry.
  const [conversion, nextActivity, scoreStale] = await Promise.all([
    prisma.leadConversion.findUnique({
      where: { leadId: lead.id },
      select: { companyId: true, contactId: true, dealId: true },
    }),
    findNextActivity(ctx, { leadId: lead.id }, lead.organization.timezone),
    isScoreStale(ctx, lead),
  ]);
  return toLeadResponse(lead, conversion ?? null, nextActivity, scoreStale, await buildScoreDetails(ctx, lead.id));
}

/**
 * D122: the rules applied to the lead's details as they are now (factor bars,
 * "Boost this score", the last activity date for the next-action hint).
 * Computed on every detail read from the same deterministic rules the score
 * uses; nothing is stored and no AI is called.
 */
async function buildScoreDetails(ctx: RequestContext, leadId: string, now = new Date()): Promise<LeadScoreDetails> {
  const { facts } = await buildLeadScoreInput(ctx, leadId);
  const rules = computeRulesScore(facts, now);
  return {
    factors: rules.lines.map((line) => ({ signal: line.signal, label: LEAD_SCORE_SIGNAL_LABELS[line.signal], points: line.points, max: line.max })),
    rulePointsNow: rules.points,
    lastActivityAt: facts.lastActivityAt ? facts.lastActivityAt.toISOString() : null,
    boost: boostOpportunities(facts, now),
  };
}

/**
 * GET /ai/leads/summary (D123): effective-priority counts for the leads list's
 * current filters, the quick-filter counts, and how many leads "Score unscored
 * leads" can still pick up. Counts only; no AI call, nothing stored.
 */
export async function getLeadScoreSummary(ctx: RequestContext, query: ListLeadsQuery): Promise<LeadScoreSummaryResponse['data']> {
  // The bands are what the user filters *to*, so the summary ignores the band and quick filters themselves.
  const { priorityBand: _band, quick: _quick, ...rest } = query;
  const base = await buildLeadsWhere(ctx, rest as ListLeadsQuery);
  const count = (extra: Prisma.LeadWhereInput) => prisma.lead.count({ where: { AND: [base, extra] } });
  const [HOT, WARM, COLD, UNSCORED, CONVERTED, total, needsAttention, goingCold, staleScore, unscoredToScore] = await Promise.all([
    count(priorityBandWhere(['HOT'])),
    count(priorityBandWhere(['WARM'])),
    count(priorityBandWhere(['COLD'])),
    count(NOT_SCORED_WHERE),
    count(CONVERTED_UNSCORED_WHERE),
    count({}),
    count(await quickFilterWhere(ctx, 'NEEDS_ATTENTION')),
    count(await quickFilterWhere(ctx, 'GOING_COLD')),
    count(await quickFilterWhere(ctx, 'STALE_SCORE')),
    // D132: the same rule as the UNSCORED band and the batch "unscored" mode, without the list filters.
    prisma.lead.count({ where: { ...scoped(ctx), ...NOT_SCORED_WHERE } }),
  ]);
  return {
    bands: { HOT, WARM, COLD, UNSCORED, CONVERTED },
    total,
    quick: { NEEDS_ATTENTION: needsAttention, GOING_COLD: goingCold, STALE_SCORE: staleScore },
    unscoredToScore,
  };
}

/**
 * AI Day 2: "Details changed since last score". True when the lead itself
 * (any field edit or status change) or any of its activities (added, edited,
 * completed) changed after the score was saved. Saving a score or a priority
 * override keeps the lead's updatedAt, so neither counts as a change (D117).
 */
async function isScoreStale(ctx: RequestContext, lead: Lead): Promise<boolean> {
  if (!lead.aiScoredAt) return false;
  if (lead.updatedAt > lead.aiScoredAt) return true;
  const changedActivity = await prisma.activity.findFirst({
    where: { ...scoped(ctx), leadId: lead.id, updatedAt: { gt: lead.aiScoredAt } },
    select: { id: true },
  });
  return changedActivity !== null;
}

/**
 * PUT /leads/:id/priority-override (AI Day 2, D118). Staff set a priority
 * band (with a reason) that wins over the score's band, or clear it with
 * `band: null`. No AI involved. Audited in the same transaction.
 */
export async function setPriorityOverride(ctx: RequestContext, id: string, input: PriorityOverrideRequest): Promise<LeadResponse> {
  const updatedId = await prisma.$transaction(async (tx) => {
    const existing = await tx.lead.findFirst({ where: { id, ...scoped(ctx) } });
    if (!existing) {
      throw new ApiError(404, 'NOT_FOUND', 'Lead not found');
    }
    if (existing.archivedAt) {
      throw new ApiError(409, 'CONFLICT', 'Restore the lead before changing its priority.');
    }
    if (input.band === null && existing.priorityOverride === null) {
      return existing.id; // Nothing to clear; no audit row for a no-op.
    }

    const lead = await tx.lead.update({
      where: { id: existing.id },
      data:
        input.band === null
          ? { priorityOverride: null, priorityOverrideReason: null, priorityOverrideById: null, priorityOverrideAt: null, updatedAt: existing.updatedAt }
          : {
              priorityOverride: input.band,
              priorityOverrideReason: input.reason ?? null,
              priorityOverrideById: ctx.userId,
              priorityOverrideAt: new Date(),
              // A priority decision is not a change to the lead's details (D117).
              updatedAt: existing.updatedAt,
            },
    });
    await writeAudit(tx, ctx, {
      action: input.band === null ? 'lead.priority_override_cleared' : 'lead.priority_override_set',
      entityType: 'lead',
      entityId: lead.id,
      metadata: {
        priorityOverride: input.band,
        previousPriorityOverride: existing.priorityOverride,
        aiScoreBand: existing.aiScoreBand,
        ...(input.band !== null ? { reason: input.reason ?? null } : {}),
      },
    });
    return lead.id;
  });

  // Read after commit (D83: no relation includes inside the interactive transaction).
  return getLead(ctx, updatedId);
}

export async function updateLead(
  ctx: RequestContext,
  id: string,
  input: UpdateLeadInput,
): Promise<LeadMutationResult> {
  const { lead: updated, previousOwnerId } = await prisma.$transaction(async (tx) => {
    const existing = await tx.lead.findFirst({ where: { id, ...scoped(ctx) } });
    if (!existing) {
      throw new ApiError(404, 'NOT_FOUND', 'Lead not found');
    }

    if (input.sourceId !== undefined) {
      await assertSourceInOrg(tx, ctx.orgId, input.sourceId, existing.sourceId);
    }
    await assertOwnerInOrg(tx, ctx.orgId, input.ownerId);

    // Guard the has-email-or-phone invariant before it reaches the database's
    // own CHECK constraint — a violation there surfaces as an opaque P2039,
    // which the central error handler deliberately maps to a generic 500
    // (see error-handler.ts), not a clean client-facing 422. Checking here
    // instead keeps this a normal validation failure.
    const nextEmailNormalized = input.email !== undefined ? normalizeEmail(input.email) : existing.emailNormalized;
    const nextPhoneNormalized = input.phone !== undefined ? normalizePhone(input.phone) : existing.phoneNormalized;
    if (!nextEmailNormalized && !nextPhoneNormalized) {
      throw new ApiError(422, 'VALIDATION_FAILED', 'A lead needs an email or a phone number.', [
        { path: 'email', message: 'Provide an email or a phone number' },
      ]);
    }

    const data: Prisma.LeadUpdateInput = {
      ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
      ...(input.lastName !== undefined ? { lastName: blankToNull(input.lastName) } : {}),
      ...(input.email !== undefined
        ? { email: blankToNull(input.email), emailNormalized: normalizeEmail(input.email) }
        : {}),
      ...(input.phone !== undefined
        ? { phone: blankToNull(input.phone), phoneNormalized: normalizePhone(input.phone) }
        : {}),
      ...(input.companyName !== undefined
        ? { companyName: blankToNull(input.companyName), companyNameNormalized: normalizeCompanyName(input.companyName) }
        : {}),
      ...(input.website !== undefined ? { website: blankToNull(input.website) } : {}),
      ...(input.jobTitle !== undefined ? { jobTitle: blankToNull(input.jobTitle) } : {}),
      ...(input.industry !== undefined ? { industry: blankToNull(input.industry) } : {}),
      ...(input.sourceId !== undefined ? { source: { connect: { id: input.sourceId } } } : {}),
      ...(input.sourceDetail !== undefined ? { sourceDetail: blankToNull(input.sourceDetail) } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.ownerId !== undefined
        ? { owner: input.ownerId ? { connect: { id: input.ownerId } } : { disconnect: true } }
        : {}),
      ...(input.purchaseTimeline !== undefined ? { purchaseTimeline: blankToNull(input.purchaseTimeline) } : {}),
      ...(input.nextFollowUpAt !== undefined
        ? { nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null }
        : {}),
      ...(input.notes !== undefined ? { notes: blankToNull(input.notes) } : {}),
    };

    const lead = await tx.lead.update({ where: { id: existing.id }, data });
    await writeAudit(tx, ctx, {
      action: 'lead.updated',
      entityType: 'lead',
      entityId: lead.id,
      metadata: { changedFields: Object.keys(input) },
    });
    return { lead, previousOwnerId: existing.ownerId };
  });

  // Only a real change of owner notifies (D90) — re-saving the same owner does not.
  if (updated.ownerId !== previousOwnerId) {
    await notifyAssignment(ctx, 'LEAD_ASSIGNED', updated.id, updated.ownerId);
  }

  const duplicates =
    input.email !== undefined || input.phone !== undefined || input.companyName !== undefined
      ? await findDuplicateLeads(
          ctx,
          {
            emailNormalized: updated.emailNormalized,
            phoneNormalized: updated.phoneNormalized,
            companyNameNormalized: updated.companyNameNormalized,
          },
          { excludeId: updated.id },
        )
      : [];
  return { lead: toLeadResponse(updated), duplicates };
}

/**
 * D29: any open status may move to any other open status directly;
 * CONVERTED is reachable only through the Day 3 convert action. The input
 * type (OpenLeadStatus) already excludes CONVERTED as a *target*; this also
 * refuses the change when the lead's *current* status is already CONVERTED
 * (the "from" direction the type system alone can't express).
 */
export async function updateLeadStatus(
  ctx: RequestContext,
  id: string,
  input: UpdateLeadStatusInput,
): Promise<LeadResponse> {
  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.lead.findFirst({ where: { id, ...scoped(ctx) } });
    if (!existing) {
      throw new ApiError(404, 'NOT_FOUND', 'Lead not found');
    }
    if (existing.status === 'CONVERTED') {
      throw new ApiError(409, 'CONFLICT', 'A converted lead cannot change status.');
    }

    const lead = await tx.lead.update({ where: { id: existing.id }, data: { status: input.status } });
    await tx.leadStatusHistory.create({
      data: {
        organizationId: ctx.orgId,
        leadId: lead.id,
        fromStatus: existing.status,
        toStatus: input.status,
        changedById: ctx.userId,
      },
    });
    await writeAudit(tx, ctx, {
      action: 'lead.status_changed',
      entityType: 'lead',
      entityId: lead.id,
      metadata: { fromStatus: existing.status, toStatus: input.status },
    });
    return lead;
  });

  return toLeadResponse(updated);
}

export async function archiveLead(ctx: RequestContext, id: string): Promise<LeadResponse> {
  const archived = await prisma.$transaction(async (tx) => {
    const existing = await tx.lead.findFirst({ where: { id, ...scoped(ctx) } });
    if (!existing) {
      throw new ApiError(404, 'NOT_FOUND', 'Lead not found');
    }
    if (existing.archivedAt) {
      throw new ApiError(409, 'ALREADY_ARCHIVED', 'This lead is already archived.');
    }
    const lead = await tx.lead.update({ where: { id: existing.id }, data: { archivedAt: new Date() } });
    await writeAudit(tx, ctx, { action: 'lead.archived', entityType: 'lead', entityId: lead.id });
    return lead;
  });
  return toLeadResponse(archived);
}

export async function restoreLead(ctx: RequestContext, id: string): Promise<LeadResponse> {
  const restored = await prisma.$transaction(async (tx) => {
    const existing = await tx.lead.findFirst({ where: { id, ...scoped(ctx) } });
    if (!existing) {
      throw new ApiError(404, 'NOT_FOUND', 'Lead not found');
    }
    if (!existing.archivedAt) {
      throw new ApiError(409, 'NOT_ARCHIVED', 'This lead is not archived.');
    }
    const lead = await tx.lead.update({ where: { id: existing.id }, data: { archivedAt: null } });
    await writeAudit(tx, ctx, { action: 'lead.restored', entityType: 'lead', entityId: lead.id });
    return lead;
  });
  return toLeadResponse(restored);
}

export async function checkLeadDuplicates(
  ctx: RequestContext,
  query: LeadDuplicateCheckQuery,
): Promise<DuplicateMatch[]> {
  return findDuplicateLeads(
    ctx,
    {
      emailNormalized: normalizeEmail(query.email),
      phoneNormalized: normalizePhone(query.phone),
      companyNameNormalized: normalizeCompanyName(query.companyName),
    },
    query.excludeId !== undefined ? { excludeId: query.excludeId } : {},
  );
}

export async function listLeadStatusHistory(
  ctx: RequestContext,
  leadId: string,
): Promise<LeadStatusHistoryResponse[]> {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, ...scoped(ctx) } });
  if (!lead) {
    throw new ApiError(404, 'NOT_FOUND', 'Lead not found');
  }
  const rows = await prisma.leadStatusHistory.findMany({
    where: { ...scoped(ctx), leadId },
    orderBy: { createdAt: 'desc' },
    include: { changedBy: { select: { name: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    leadId: row.leadId,
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    changedById: row.changedById,
    changedByName: row.changedBy.name,
    createdAt: row.createdAt.toISOString(),
  }));
}
