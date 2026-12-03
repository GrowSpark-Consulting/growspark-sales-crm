import { z, type ZodType } from 'zod';
import {
  PERMISSIONS,
  hasPermission,
  listActivitiesQuerySchema,
  listDealsQuerySchema,
  listLeadsQuerySchema,
  redactContactDetails,
  ASSISTANT_TASK_TITLE_MAX,
  type AssistantBlock,
  type AssistantContext,
  type AssistantLink,
  type AssistantTaskProposal,
  type AssistantLinkType,
  type AssistantToolName,
  type Permission,
} from '@growspark/shared';
import { prisma } from '../../../db/prisma.js';
import { ApiError } from '../../../middleware/error-handler.js';
import { scoped } from '../../../lib/scoped.js';
import { orgDateTimeToUtc } from '../../../lib/org-time.js';
import { effectiveQuotationStatus } from '../../quotations/quotations.service.js';
import type { RequestContext } from '../../../lib/context.js';
import { searchRecordType } from '../../search/search.service.js';
import { getLead, listLeads } from '../../leads/leads.service.js';
import { getDeal, listDealSummaries } from '../../deals/deals.service.js';
import { getContact } from '../../contacts/contacts.service.js';
import { getCompany } from '../../companies/companies.service.js';
import { listActivities } from '../../activities/activities.service.js';
import { getPipelineSummary, listPipelineStages } from '../../pipeline/pipeline.service.js';
import { getLeadSourceStats } from '../../reports/reports.service.js';
import { listLeadSourcesForPicker } from '../../lead-sources/lead-sources.service.js';
import {
  WON_REVENUE_MAX_MONTHS,
  closedDealCounts,
  cohortConversionRate,
  countLeads,
  leadStatusCounts,
  wonRevenue,
  wonRevenueByMonth,
} from '../../workspace/workspace.service.js';
import {
  PERIODS,
  ToolArgumentError,
  addDayKeys,
  dateKeySchema,
  dayRange,
  looseEnum,
  money,
  orgDateTime,
  periodKeys,
  periodSchema,
  plain,
  resolveDueDay,
  resolveDueTime,
  resolveRange,
  todayKey,
  untrusted,
  weekdayDate,
  type DayRange,
} from './format.js';
import { chartBlock, monthLabel, shortDate, shortDateTime, statusWord, tableBlock } from './blocks.js';

/**
 * The assistant's nine tools (AI Day 3, D111, D135, D136; D178, D179). None of
 * them writes anything: eight look data up, and propose_task only prepares a
 * task that the person confirms on a card (the card, not the model, calls the
 * normal activities API). The model only ever names a tool and its arguments;
 * our code validates the arguments with Zod, checks the tool's own permission
 * (services filter by organisation only), calls the existing services, and
 * returns a trimmed, capped result. Never email, phone or requirement text
 * (D135); activity notes only in a catch-up, with contact details removed (D181).
 */

/** Rows per tool call, whatever the model asks for. */
export const TOOL_ROW_LIMIT = 10;

export interface ToolContext {
  ctx: RequestContext;
  now: Date;
  timeZone: string;
  currency: string;
  /** The lead or deal page the person is on, already verified (D150); the default record for propose_task. */
  currentRecord?: { type: AssistantContext['recordType']; id: string };
}

export interface ToolOutput {
  /** What the model sees. */
  data: Record<string, unknown>;
  /** Records the UI may link to. Built here, from real rows, never from model text. */
  links: AssistantLink[];
  /** One plain line for the reply our code writes if the AI cannot finish. */
  summary: string;
  /** Displays the model may choose to show (D178), built here from the same rows. */
  blocks?: AssistantBlock[];
  /** propose_task only: the task to confirm (D179). Nothing is saved. */
  action?: AssistantTaskProposal;
}

export interface AssistantTool {
  name: AssistantToolName;
  description: string;
  /** JSON Schema for the model. Kept in step with `args` by tests/ai/assistant-tools.test.ts. */
  parameters: { type: 'object'; properties: Record<string, Record<string, unknown>>; required?: string[] };
  args: ZodType<Record<string, unknown>>;
  /** The permission(s) this call needs, given its (validated) arguments. */
  allowed: (ctx: RequestContext, args: Record<string, unknown>) => boolean;
  /** What the model is told when `allowed` is false; the default is "You don't have access to this data." */
  deniedMessage?: string;
  run: (tc: ToolContext, args: Record<string, unknown>) => Promise<ToolOutput>;
}

function defineTool<S extends ZodType<Record<string, unknown>>>(tool: {
  name: AssistantToolName;
  description: string;
  parameters: AssistantTool['parameters'];
  args: S;
  allowed: (ctx: RequestContext, args: z.infer<S>) => boolean;
  deniedMessage?: string;
  run: (tc: ToolContext, args: z.infer<S>) => Promise<ToolOutput>;
}): AssistantTool {
  return tool as unknown as AssistantTool;
}

const can = (ctx: RequestContext, permission: Permission) => hasPermission(ctx.role, permission);

// --- Shared argument pieces -------------------------------------------------

const ownerSchema = looseEnum(['me', 'anyone']);
const ownerParam = (fallback: 'me' | 'anyone') => ({
  type: 'string',
  enum: ['me', 'anyone'],
  description: `Default "${fallback}".`,
});
const periodParam = (what: string) => ({
  type: 'string',
  enum: [...PERIODS],
  description: `Named period for ${what}.`,
});
const dateParam = (what: string) => ({ type: 'string', description: `${what} as YYYY-MM-DD (inclusive). Overrides "period".` });

/** [singular, plural] for count wording. */
export type Noun = readonly [string, string];

export function countNoun(count: number, noun: Noun): string {
  return `${count} ${count === 1 ? noun[0] : noun[1]}`;
}

/**
 * Ready-made wording for a count (D144), so the model never adds anything up
 * itself: "5 companies in total, showing 5.", "12 leads match, showing 1-10.",
 * "No deals match.". `what` is "in total" for an unfiltered list.
 */
export function countText(total: number, shown: number, noun: Noun, what: string, offset = 0): string {
  if (total === 0) return what === 'in total' ? `No ${noun[1]} yet.` : `No ${noun[1]} ${what}.`;
  const verb = total === 1 && what.startsWith('match') ? `matches${what.slice('match'.length)}` : what;
  const head = `${countNoun(total, noun)} ${verb}`;
  if (shown === 0) return `${head}; none on this page (the list ends at ${total}).`;
  const range = offset === 0 && shown === total ? `${shown}` : `${offset + 1}-${offset + shown}`;
  return `${head}, showing ${range}.`;
}

function listData(rows: Record<string, unknown>[], total: number, noun: Noun, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const truncated = total > rows.length;
  return {
    count_text: countText(total, rows.length, noun, 'match'),
    ...extra,
    total,
    shown: rows.length,
    truncated,
    ...(truncated ? { note: `Only the first ${rows.length} of ${total} are shown. Say so in the answer.` } : {}),
    rows,
  };
}

function fullName(first: string, last: string | null | undefined): string {
  return plain([first, last].filter(Boolean).join(' '), 80) ?? 'Unnamed';
}

/** "this_month" -> "this month", "next_30_days" -> "in the next 30 days" (for plain empty answers, D186). */
export function periodWords(period: string): string {
  const days = /^(last|next)_(\d+)_days$/.exec(period);
  if (days) return `in the ${days[1]} ${days[2]} days`;
  return period.replace(/_/g, ' ');
}

function labelList(links: AssistantLink[], total: number): string {
  if (links.length === 0) return 'none';
  const names = links.map((link) => link.label).join(', ');
  return total > links.length ? `${names} (and ${total - links.length} more)` : names;
}

async function userNames(ctx: RequestContext, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const users = await prisma.user.findMany({ where: { ...scoped(ctx), id: { in: unique } }, select: { id: true, name: true } });
  return new Map(users.map((user) => [user.id, plain(user.name, 60) ?? 'Unnamed']));
}

/** Matches a name the model typed to one of ours: exact (ignoring case) first, then a unique partial match. */
function matchByName<T extends { name: string }>(items: T[], typed: string, what: string): T {
  const wanted = typed.trim().toLowerCase();
  const exact = items.find((item) => item.name.toLowerCase() === wanted);
  if (exact) return exact;
  const partial = items.filter((item) => item.name.toLowerCase().includes(wanted));
  if (partial.length === 1) return partial[0]!;
  const names = items.map((item) => item.name).join(', ');
  throw new ToolArgumentError(`No single ${what} matches "${plain(typed, 40)}". The ${what}s are: ${names}.`);
}

/** Display labels for records an activity is linked to, by type, organisation-scoped. */
async function recordLabels(ctx: RequestContext, ids: Record<'lead' | 'deal' | 'contact' | 'company', string[]>) {
  const unique = (values: string[]) => [...new Set(values)];
  const [leads, deals, contacts, companies] = await Promise.all([
    ids.lead.length ? prisma.lead.findMany({ where: { ...scoped(ctx), id: { in: unique(ids.lead) } }, select: { id: true, firstName: true, lastName: true } }) : [],
    ids.deal.length ? prisma.deal.findMany({ where: { ...scoped(ctx), id: { in: unique(ids.deal) } }, select: { id: true, name: true } }) : [],
    ids.contact.length ? prisma.contact.findMany({ where: { ...scoped(ctx), id: { in: unique(ids.contact) } }, select: { id: true, firstName: true, lastName: true } }) : [],
    ids.company.length ? prisma.company.findMany({ where: { ...scoped(ctx), id: { in: unique(ids.company) } }, select: { id: true, name: true } }) : [],
  ]);
  const map = new Map<string, string>();
  for (const row of leads) map.set(`lead:${row.id}`, fullName(row.firstName, row.lastName));
  for (const row of deals) map.set(`deal:${row.id}`, plain(row.name, 80) ?? 'Unnamed deal');
  for (const row of contacts) map.set(`contact:${row.id}`, fullName(row.firstName, row.lastName));
  for (const row of companies) map.set(`company:${row.id}`, plain(row.name, 80) ?? 'Unnamed company');
  return map;
}

const READ_PERMISSION: Record<Exclude<AssistantLinkType, 'quotation'> | 'quotation', Permission> = {
  lead: PERMISSIONS.LEADS_READ,
  deal: PERMISSIONS.DEALS_READ,
  contact: PERMISSIONS.CONTACTS_READ,
  company: PERMISSIONS.COMPANIES_READ,
  quotation: PERMISSIONS.QUOTATIONS_READ,
};

const TYPE_LABEL: Record<AssistantLinkType, string> = {
  lead: 'Lead',
  deal: 'Deal',
  contact: 'Contact',
  company: 'Company',
  quotation: 'Quotation',
};

// --- 1. search_records ----------------------------------------------------------

const SEARCH_TYPES = ['lead', 'contact', 'company', 'deal', 'quotation'] as const;
type SearchType = (typeof SEARCH_TYPES)[number];

const SEARCH_NOUNS: Record<SearchType, Noun> = {
  lead: ['lead', 'leads'],
  contact: ['contact', 'contacts'],
  company: ['company', 'companies'],
  deal: ['deal', 'deals'],
  quotation: ['quotation', 'quotations'],
};

/** "companies" / "Leads" / "quote" -> the type name. */
function normaliseSearchType(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const word = value.trim().toLowerCase();
  const found = SEARCH_TYPES.find((type) => word === type || word === SEARCH_NOUNS[type][1]);
  if (found) return found;
  return word === 'quote' || word === 'quotes' ? 'quotation' : word;
}

const searchArgs = z.object({
  query: z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), z.string().trim().min(1).max(100).optional()),
  type: z.preprocess(normaliseSearchType, z.enum(SEARCH_TYPES)).optional(),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

const searchRecords = defineTool({
  name: 'search_records',
  description:
    'Count, list or find active leads, contacts, companies, deals and quotations, with the exact total per type. ' +
    'No query: the most recently updated records. With a query: records whose name, company name or quotation number match. ' +
    '"type" lists one kind; "offset" pages through it (10 per call). Use it to find a record\'s id for get_record.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Optional words to match, e.g. a person, company, deal name or quotation number. Leave out to list or count.' },
      type: { type: 'string', enum: [...SEARCH_TYPES], description: 'Optional: only this kind of record.' },
      offset: { type: 'integer', description: 'Optional, with "type": skip this many records (0, 10, 20...) to see the next page.' },
    },
  },
  args: searchArgs,
  allowed: (ctx, args) => (args.type ? can(ctx, READ_PERMISSION[args.type]) : SEARCH_TYPES.some((type) => can(ctx, READ_PERMISSION[type]))),
  run: async ({ ctx }, args) => {
    const permitted = SEARCH_TYPES.filter((type) => can(ctx, READ_PERMISSION[type]));
    const types: SearchType[] = args.type ? [args.type] : permitted;
    // One type: a full page of it. All types: an equal share of the 10 rows each.
    const take = args.type ? TOOL_ROW_LIMIT : Math.max(1, Math.floor(TOOL_ROW_LIMIT / types.length));
    const offset = args.type ? args.offset : 0;
    const results = await Promise.all(types.map((type) => searchRecordType(ctx, type, args.query, { skip: offset, take })));
    const what = args.query ? `match "${plain(args.query, 40)}"` : 'in total';

    const totals: Record<string, { total: number; shown: number; text: string }> = {};
    const rows: { type: SearchType; type_label: string; id: string; label: string }[] = [];
    types.forEach((type, index) => {
      const { total, results: found } = results[index]!;
      totals[SEARCH_NOUNS[type][1]] = { total, shown: found.length, text: countText(total, found.length, SEARCH_NOUNS[type], what, offset) };
      for (const row of found) rows.push({ type, type_label: TYPE_LABEL[type], id: row.id, label: plain(row.title, 80) ?? 'Unnamed' });
    });
    const truncated = types.some((type, index) => results[index]!.total > offset + results[index]!.results.length);
    const hidden = args.type ? [] : SEARCH_TYPES.filter((type) => !permitted.includes(type)).map((type) => SEARCH_NOUNS[type][1]);
    const countLine = types.map((type) => totals[SEARCH_NOUNS[type][1]]!.text).join(' ');
    const links = rows.map(({ type, id, label }) => ({ type, id, label }));
    return {
      data: {
        query: args.query ?? null,
        count_text: countLine,
        totals,
        truncated,
        ...(truncated
          ? {
              note: args.type
                ? `More ${SEARCH_NOUNS[args.type][1]} exist. Say how many are shown; to see the next ones call search_records again with offset ${offset + results[0]!.results.length}.`
                : 'Only a few of each type are shown. Say so; to list more of one type call search_records with "type".',
            }
          : {}),
        ...(hidden.length > 0 ? { not_shown_no_access: hidden } : {}),
        rows,
      },
      links,
      summary: countLine,
    };
  },
});

// --- 2. list_leads ----------------------------------------------------------------

const BANDS = ['hot', 'warm', 'cold', 'unscored'] as const;
const listLeadsArgs = z.object({
  status: looseEnum(['new', 'contacted', 'qualified', 'unqualified', 'converted']).optional(),
  source: z.string().trim().min(1).max(60).optional(),
  owner: ownerSchema.default('anyone'),
  priority_band: z
    .preprocess((value) => (typeof value === 'string' ? value.split(',') : value), z.array(looseEnum(BANDS)).min(1).max(4))
    .optional(),
  attention: looseEnum(['needs_attention', 'going_cold']).optional(),
  created_period: periodSchema.optional(),
  created_from: dateKeySchema.optional(),
  created_to: dateKeySchema.optional(),
  sort: looseEnum(['newest', 'score']).default('newest'),
});

const listLeadsTool = defineTool({
  name: 'list_leads',
  description:
    'List leads (not archived) with filters. Returns name, company, status, source, owner, priority band (Hot/Warm/Cold, a staff override wins over the AI score) and AI score. "needs_attention" = Hot leads with no open task or an overdue one; "going_cold" = Hot or Warm leads with no activity in 7 days.',
  parameters: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['new', 'contacted', 'qualified', 'unqualified', 'converted'] },
      source: { type: 'string', description: 'Lead source name, e.g. "Website" or "Referral".' },
      owner: ownerParam('anyone'),
      priority_band: { type: 'array', items: { type: 'string', enum: [...BANDS] }, description: 'Priority bands to include.' },
      attention: { type: 'string', enum: ['needs_attention', 'going_cold'] },
      created_period: periodParam('when the lead was created'),
      created_from: dateParam('Created on or after'),
      created_to: dateParam('Created on or before'),
      sort: { type: 'string', enum: ['newest', 'score'], description: 'newest first (default) or highest score first.' },
    },
  },
  args: listLeadsArgs,
  allowed: (ctx) => can(ctx, PERMISSIONS.LEADS_READ),
  run: async ({ ctx, now, timeZone }, args) => {
    let sourceId: string | undefined;
    if (args.source) {
      const sources = await listLeadSourcesForPicker(ctx, true);
      sourceId = matchByName(sources, args.source, 'lead source').id;
    }
    const range =
      args.created_period || args.created_from || args.created_to
        ? resolveRange({ period: args.created_period, from: args.created_from, to: args.created_to }, 'this_month', now, timeZone)
        : null;
    const query = listLeadsQuerySchema.parse({
      page: 1,
      pageSize: TOOL_ROW_LIMIT,
      sort: args.sort === 'score' ? 'aiScore:desc' : 'createdAt:desc',
      ...(args.status ? { status: args.status.toUpperCase() } : {}),
      ...(sourceId ? { sourceId } : {}),
      ...(args.owner === 'me' ? { ownerId: ctx.userId } : {}),
      ...(args.priority_band ? { priorityBand: args.priority_band.map((band) => band.toUpperCase()).join(',') } : {}),
      ...(args.attention ? { quick: args.attention.toUpperCase() } : {}),
      ...(range ? { createdFrom: range.from.toISOString(), createdTo: new Date(range.to.getTime() - 1).toISOString() } : {}),
    });
    const result = await listLeads(ctx, query);
    const [owners, sources] = await Promise.all([
      userNames(ctx, result.data.map((lead) => lead.ownerId)),
      listLeadSourcesForPicker(ctx, true),
    ]);
    const sourceNames = new Map(sources.map((source) => [source.id, plain(source.name, 40)]));
    const rows = result.data.map((lead) => ({
      type: 'lead',
      id: lead.id,
      label: fullName(lead.firstName, lead.lastName),
      company: plain(lead.companyName, 80),
      status: lead.status,
      source: sourceNames.get(lead.sourceId) ?? null,
      owner: lead.ownerId ? (owners.get(lead.ownerId) ?? null) : null,
      priority: lead.effectivePriority,
      score: lead.score?.value ?? null,
      created: orgDateTime(lead.createdAt, timeZone)?.slice(0, 10) ?? null,
    }));
    const links = rows.map((row) => ({ type: 'lead' as const, id: row.id, label: row.label }));
    const priorityCell = (row: (typeof rows)[number]) =>
      [statusWord(row.priority), row.score !== null ? String(row.score) : null].filter(Boolean).join(' · ') || null;
    return {
      data: listData(rows, result.meta.total, ['lead', 'leads'], range ? { created_between: [range.fromKey, range.toKey] } : {}),
      links,
      summary:
        result.meta.total === 0
          ? `No ${args.owner === 'me' ? 'leads of yours' : 'leads'} match what was asked.`
          : `Leads (${result.meta.total}): ${labelList(links, result.meta.total)}.`,
      blocks: [
        tableBlock({
          title: 'Leads',
          columns: [
            { key: 'lead', label: 'Lead' },
            { key: 'company', label: 'Company' },
            { key: 'status', label: 'Status' },
            { key: 'priority', label: 'Priority', align: 'end' },
          ],
          rows: rows.map((row, index) => ({
            cells: { lead: row.label, company: row.company, status: statusWord(row.status), priority: priorityCell(row) },
            link: links[index]!,
          })),
          total: result.meta.total,
          noun: ['lead', 'leads'],
        }),
      ],
    };
  },
});

// --- 3. lead_stats ------------------------------------------------------------------

const leadStatsArgs = z.object({
  group_by: looseEnum(['source', 'status']),
  period: periodSchema.optional(),
  from: dateKeySchema.optional(),
  to: dateKeySchema.optional(),
  owner: ownerSchema.default('anyone'),
});

const leadStats = defineTool({
  name: 'lead_stats',
  description:
    'Count leads created in a date range (archived excluded), grouped by source or by current status, with how many converted and the conversion rate. Default range: this month.',
  parameters: {
    type: 'object',
    properties: {
      group_by: { type: 'string', enum: ['source', 'status'] },
      period: periodParam('when the leads were created'),
      from: dateParam('From'),
      to: dateParam('To'),
      owner: ownerParam('anyone'),
    },
    required: ['group_by'],
  },
  args: leadStatsArgs,
  allowed: (ctx) => can(ctx, PERMISSIONS.REPORTS_READ),
  run: async ({ ctx, now, timeZone }, args) => {
    const range = resolveRange(args, 'this_month', now, timeZone);
    const ownerId = args.owner === 'me' ? ctx.userId : undefined;
    const reportRange = { timeZone, ...range };
    if (args.group_by === 'source') {
      const stats = await getLeadSourceStats(ctx, reportRange, ownerId);
      const rows = stats.rows.slice(0, TOOL_ROW_LIMIT).map((row) => ({
        source: plain(row.sourceName, 40),
        created: row.created,
        converted: row.converted,
        conversion_rate: `${row.conversionRate}%`,
      }));
      const sourceChart = chartBlock({
        chart: 'bar',
        title: `Leads by source, ${shortDate(range.fromKey)} to ${shortDate(range.toKey)}`,
        valueLabel: 'Leads created',
        categoryLabel: 'Source',
        unit: 'count',
        points: rows.map((row) => ({ label: row.source ?? 'No source', value: row.created, display: String(row.created) })),
      });
      const sourceTable = tableBlock({
        title: `Lead sources, ${shortDate(range.fromKey)} to ${shortDate(range.toKey)}`,
        columns: [
          { key: 'source', label: 'Source' },
          { key: 'created', label: 'Created', align: 'end' },
          { key: 'converted', label: 'Converted', align: 'end' },
          { key: 'rate', label: 'Rate', align: 'end' },
        ],
        rows: rows.map((row) => ({ cells: { source: row.source ?? 'No source', created: String(row.created), converted: String(row.converted), rate: row.conversion_rate } })),
        total: stats.rows.length,
        noun: ['source', 'sources'],
      });
      return {
        blocks: [...(sourceChart ? [sourceChart] : []), sourceTable],
        data: listData(rows, stats.rows.length, ['source', 'sources'], {
          count_text: `${countNoun(stats.totals.created, ['lead', 'leads'])} created from ${range.fromKey} to ${range.toKey}, ${stats.totals.converted} converted (${stats.totals.conversionRate}%).`,
          range: [range.fromKey, range.toKey],
          total_created: stats.totals.created,
          total_converted: stats.totals.converted,
          conversion_rate: `${stats.totals.conversionRate}%`,
        }),
        links: [],
        summary: `Leads created ${range.fromKey} to ${range.toKey}: ${stats.totals.created} (${rows.map((row) => `${row.source} ${row.created}`).join(', ') || 'none'}).`,
      };
    }
    const [statuses, created, rate] = await Promise.all([
      leadStatusCounts(ctx, range.from, range.to, ownerId),
      countLeads(ctx, range.from, range.to, ownerId),
      cohortConversionRate(ctx, range.from, range.to, ownerId),
    ]);
    const statusChart = chartBlock({
      chart: 'bar',
      title: `Leads by status, ${shortDate(range.fromKey)} to ${shortDate(range.toKey)}`,
      valueLabel: 'Leads',
      categoryLabel: 'Status',
      unit: 'count',
      points: statuses.map((row) => ({ label: statusWord(row.status) ?? row.status, value: row.count, display: String(row.count) })),
    });
    return {
      ...(statusChart ? { blocks: [statusChart] } : {}),
      data: listData(statuses, statuses.length, ['status', 'statuses'], {
        count_text: `${countNoun(created, ['lead', 'leads'])} created from ${range.fromKey} to ${range.toKey}; conversion rate ${rate}%.`,
        range: [range.fromKey, range.toKey],
        total_created: created,
        conversion_rate: `${rate}%`,
      }),
      links: [],
      summary: `Leads created ${range.fromKey} to ${range.toKey}: ${created} (${statuses.map((row) => `${row.status} ${row.count}`).join(', ') || 'none'}).`,
    };
  },
});

// --- 4. list_deals ---------------------------------------------------------------------

const listDealsArgs = z.object({
  status: looseEnum(['open', 'won', 'lost']).default('open'),
  stage: z.string().trim().min(1).max(60).optional(),
  owner: ownerSchema.default('anyone'),
  close_period: periodSchema.optional(),
  closing_within_days: z.coerce.number().int().min(1).max(365).optional(),
  close_from: dateKeySchema.optional(),
  close_to: dateKeySchema.optional(),
});

const listDealsTool = defineTool({
  name: 'list_deals',
  description:
    'List deals (not archived) by status (default open), stage, owner and expected close date. Returns name, company, stage, value, probability, expected close date and owner, plus the total value of all matching deals.',
  parameters: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['open', 'won', 'lost'] },
      stage: { type: 'string', description: 'Pipeline stage name, e.g. "Proposal".' },
      owner: ownerParam('anyone'),
      close_period: periodParam('the expected close date'),
      closing_within_days: { type: 'integer', description: 'Expected to close between today and this many days from today.' },
      close_from: dateParam('Expected close on or after'),
      close_to: dateParam('Expected close on or before'),
    },
  },
  args: listDealsArgs,
  allowed: (ctx) => can(ctx, PERMISSIONS.DEALS_READ),
  run: async ({ ctx, now, timeZone, currency }, args) => {
    let stage: { id: string; name: string } | undefined;
    if (args.stage) stage = matchByName(await listPipelineStages(ctx), args.stage, 'stage');
    const stageId = stage?.id;
    let window: { fromKey: string; toKey: string } | null = null;
    if (args.close_from || args.close_to) {
      const fromKey = args.close_from ?? args.close_to!;
      const toKey = args.close_to ?? args.close_from!;
      if (fromKey > toKey) throw new ToolArgumentError('"close_from" must be on or before "close_to".');
      window = { fromKey, toKey };
    } else if (args.closing_within_days) {
      const today = todayKey(now, timeZone);
      window = { fromKey: today, toKey: addDayKeys(today, args.closing_within_days) };
    } else if (args.close_period) {
      window = periodKeys(args.close_period, now, timeZone);
    }
    const query = listDealsQuerySchema.parse({
      page: 1,
      pageSize: TOOL_ROW_LIMIT,
      status: args.status.toUpperCase(),
      ...(stageId ? { stageId } : {}),
      ...(args.owner === 'me' ? { ownerId: ctx.userId } : {}),
    });
    const result = await listDealSummaries(ctx, query, {
      take: TOOL_ROW_LIMIT,
      ...(window ? { closeFrom: window.fromKey, closeTo: window.toKey } : {}),
    });
    const rows = result.rows.map((deal) => ({
      type: 'deal',
      id: deal.id,
      label: plain(deal.name, 80) ?? 'Unnamed deal',
      company: plain(deal.companyName, 80),
      stage: plain(deal.stageName, 40),
      status: deal.status,
      value: money(deal.value, deal.currency),
      probability: `${deal.probability}%`,
      expected_close: deal.expectedCloseDate,
      owner: plain(deal.ownerName, 60),
    }));
    const links = rows.map((row) => ({ type: 'deal' as const, id: row.id, label: row.label }));
    // Nothing found: one plain sentence that already answers the question (D186).
    let none: string | null = null;
    if (result.total === 0) {
      const when = window
        ? args.close_from || args.close_to
          ? window.fromKey === window.toKey
            ? `on ${shortDate(window.fromKey)}`
            : `between ${shortDate(window.fromKey)} and ${shortDate(window.toKey)}`
          : args.closing_within_days
            ? `in the next ${args.closing_within_days} days`
            : periodWords(args.close_period!)
        : null;
      const subject = `No ${args.status} deals${args.owner === 'me' ? ' of yours' : ''}${stage ? ` in ${plain(stage.name, 40)}` : ''}`;
      none = !when
        ? `${subject}${args.status === 'open' ? ' right now' : ''}.`
        : args.status === 'open' && window!.toKey >= todayKey(now, timeZone)
          ? `${subject} are expected to close ${when}.`
          : `${subject} with an expected close date ${when}.`;
    }
    return {
      blocks: [
        tableBlock({
          title: args.status === 'open' ? 'Open deals' : args.status === 'won' ? 'Won deals' : 'Lost deals',
          columns: [
            { key: 'deal', label: 'Deal' },
            { key: 'stage', label: 'Stage' },
            { key: 'value', label: 'Value', align: 'end' },
            { key: 'close', label: 'Expected close', align: 'end' },
          ],
          rows: rows.map((row, index) => ({
            cells: { deal: row.label, stage: row.stage, value: row.value, close: shortDate(row.expected_close) },
            link: links[index]!,
          })),
          total: result.total,
          noun: ['deal', 'deals'],
        }),
      ],
      data: listData(rows, result.total, ['deal', 'deals'], {
        count_text:
          none ??
          `${countText(result.total, rows.length, ['deal', 'deals'], 'match')} Total value of all ${countNoun(result.total, ['matching deal', 'matching deals'])}: ${money(result.totalValue, currency)}.`,
        total_value: money(result.totalValue, currency),
        ...(window ? { expected_close_between: [window.fromKey, window.toKey] } : {}),
      }),
      links,
      summary: none ?? `Deals (${result.total}, ${money(result.totalValue, currency)}): ${labelList(links, result.total)}.`,
    };
  },
});

// --- 5. pipeline_summary ---------------------------------------------------------------

const pipelineArgs = z.object({ owner: ownerSchema.default('anyone') });

const pipelineSummary = defineTool({
  name: 'pipeline_summary',
  description:
    'The open pipeline right now: for each open stage the number of deals, their total value and the probability-weighted value, plus the open totals. Won and Lost stages are not included.',
  parameters: { type: 'object', properties: { owner: ownerParam('anyone') } },
  args: pipelineArgs,
  allowed: (ctx) => can(ctx, PERMISSIONS.DEALS_READ),
  run: async ({ ctx, currency }, args) => {
    const summary = await getPipelineSummary(ctx, args.owner === 'me' ? ctx.userId : undefined);
    const stages = summary.stages
      .filter((stage) => stage.type === 'OPEN')
      .map((stage) => ({
        stage: plain(stage.name, 40),
        deals: stage.count,
        value: money(stage.totalValue, currency),
        weighted_value: money(stage.weightedValue, currency),
      }));
    const open = {
      deals: summary.open.count,
      value: money(summary.open.totalValue, currency),
      weighted_value: money(summary.open.weightedValue, currency),
    };
    const pipelineChart = chartBlock({
      chart: 'bar',
      title: 'Open pipeline value by stage',
      valueLabel: 'Value',
      categoryLabel: 'Stage',
      unit: 'money',
      points: summary.stages
        .filter((stage) => stage.type === 'OPEN')
        .map((stage, index) => ({ label: stages[index]!.stage ?? 'Stage', value: stage.totalValue, display: stages[index]!.value })),
    });
    const pipelineTable = tableBlock({
      title: 'Open pipeline by stage',
      columns: [
        { key: 'stage', label: 'Stage' },
        { key: 'deals', label: 'Deals', align: 'end' },
        { key: 'value', label: 'Value', align: 'end' },
        { key: 'weighted', label: 'Weighted', align: 'end' },
      ],
      rows: stages.map((stage) => ({ cells: { stage: stage.stage, deals: String(stage.deals), value: stage.value, weighted: stage.weighted_value } })),
      noun: ['stage', 'stages'],
    });
    return {
      blocks: [...(pipelineChart ? [pipelineChart] : []), pipelineTable],
      data: {
        count_text: `${countNoun(open.deals, ['open deal', 'open deals'])} worth ${open.value} (weighted ${open.weighted_value}).`,
        stages,
        open_total: open,
      },
      links: [],
      summary: `Open pipeline: ${open.deals} deals worth ${open.value} (weighted ${open.weighted_value}).`,
    };
  },
});

// --- 6. revenue_summary ------------------------------------------------------------------

const revenueArgs = z.object({
  period: periodSchema.optional(),
  from: dateKeySchema.optional(),
  to: dateKeySchema.optional(),
  owner: ownerSchema.default('anyone'),
});

/** The first day of the month that is `months - 1` months before `toKey`'s month. */
function earliestMonthStart(toKey: string, months: number): string {
  const [year, month] = toKey.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1 - (months - 1), 1)).toISOString().slice(0, 10);
}

const revenueSummary = defineTool({
  name: 'revenue_summary',
  description:
    'Won revenue for a date range (deals marked Won, by their close date): the total, the number of deals won, and a month-by-month breakdown (at most 24 months). Default range: this month.',
  parameters: {
    type: 'object',
    properties: { period: periodParam('the close date'), from: dateParam('From'), to: dateParam('To'), owner: ownerParam('anyone') },
  },
  args: revenueArgs,
  allowed: (ctx) => can(ctx, PERMISSIONS.REPORTS_READ),
  run: async ({ ctx, now, timeZone, currency }, args) => {
    let range: DayRange = resolveRange(args, 'this_month', now, timeZone);
    const earliest = earliestMonthStart(range.toKey, WON_REVENUE_MAX_MONTHS);
    const clipped = range.fromKey < earliest;
    if (clipped) range = dayRange(earliest, range.toKey, timeZone);
    const ownerId = args.owner === 'me' ? ctx.userId : undefined;
    const [total, counts, monthly] = await Promise.all([
      wonRevenue(ctx, range.from, range.to, ownerId),
      closedDealCounts(ctx, range.from, range.to, ownerId),
      wonRevenueByMonth(ctx, range.from, range.to, timeZone, ownerId),
    ]);
    const byMonth = monthly.months.map((month) => ({ month: month.month, won_revenue: money(month.value, currency) }));
    const revenueChart = chartBlock({
      chart: 'line',
      title: `Won revenue by month, ${monthLabel(range.fromKey.slice(0, 7))} to ${monthLabel(range.toKey.slice(0, 7))}`,
      valueLabel: 'Won revenue',
      categoryLabel: 'Month',
      unit: 'money',
      points: monthly.months.map((month, index) => ({ label: monthLabel(month.month), value: month.value, display: byMonth[index]!.won_revenue })),
    });
    const revenueTable = tableBlock({
      title: 'Won revenue by month',
      columns: [
        { key: 'month', label: 'Month' },
        { key: 'revenue', label: 'Won revenue', align: 'end' },
      ],
      rows: byMonth.slice(-10).map((month) => ({ cells: { month: monthLabel(month.month), revenue: month.won_revenue } })),
      total: byMonth.length,
      noun: ['month', 'months'],
    });
    return {
      blocks: [...(revenueChart ? [revenueChart] : []), ...(byMonth.length > 1 ? [revenueTable] : [])],
      data: {
        count_text: `${money(total, currency)} won from ${countNoun(counts.won, ['deal', 'deals'])} between ${range.fromKey} and ${range.toKey}; ${counts.lost} lost.`,
        range: [range.fromKey, range.toKey],
        won_revenue: money(total, currency),
        deals_won: counts.won,
        deals_lost: counts.lost,
        by_month: byMonth,
        ...(clipped ? { truncated: true, note: `Only the last ${WON_REVENUE_MAX_MONTHS} months are included. Say so in the answer.` } : {}),
      },
      links: [],
      summary: `Won revenue ${range.fromKey} to ${range.toKey}: ${money(total, currency)} from ${counts.won} deals.`,
    };
  },
});

// --- 7. list_tasks ---------------------------------------------------------------------------

const listTasksArgs = z.object({
  when: looseEnum(['overdue', 'today', 'upcoming']).default('today'),
  assignee: ownerSchema.default('me'),
  type: looseEnum(['task', 'call', 'meeting']).optional(),
  days: z.coerce.number().int().min(1).max(30).default(7),
});

const listTasksTool = defineTool({
  name: 'list_tasks',
  description:
    'Open tasks, calls and meetings: overdue (due before today, the My Tasks rule), due today, or upcoming (due in the next N days after today). Default: mine, today.',
  parameters: {
    type: 'object',
    properties: {
      when: { type: 'string', enum: ['overdue', 'today', 'upcoming'] },
      assignee: ownerParam('me'),
      type: { type: 'string', enum: ['task', 'call', 'meeting'] },
      days: { type: 'integer', description: 'For "upcoming": how many days after today (1-30, default 7).' },
    },
  },
  args: listTasksArgs,
  allowed: (ctx) => can(ctx, PERMISSIONS.ACTIVITIES_READ),
  run: async ({ ctx, now, timeZone }, args) => {
    const today = todayKey(now, timeZone);
    const window =
      args.when === 'today'
        ? dayRange(today, today, timeZone)
        : args.when === 'upcoming'
          ? dayRange(addDayKeys(today, 1), addDayKeys(today, args.days), timeZone)
          : null;
    const query = listActivitiesQuerySchema.parse({
      page: 1,
      pageSize: TOOL_ROW_LIMIT,
      sort: 'dueAt:asc',
      status: 'OPEN',
      ...(args.type ? { type: args.type.toUpperCase() } : {}),
      ...(args.assignee === 'me' ? { assigneeId: ctx.userId } : {}),
      ...(args.when === 'overdue' ? { overdue: 'true' } : {}),
      ...(window ? { dueFrom: window.from.toISOString(), dueTo: new Date(window.to.getTime() - 1).toISOString() } : {}),
    });
    const result = await listActivities(ctx, query, now);
    // Notes are never open, but be explicit: only tasks, calls and meetings.
    const items = result.data.filter((item) => item.type !== 'NOTE');
    const ids = { lead: [] as string[], deal: [] as string[], contact: [] as string[], company: [] as string[] };
    for (const item of items) {
      if (item.leadId) ids.lead.push(item.leadId);
      if (item.dealId) ids.deal.push(item.dealId);
      if (item.contactId) ids.contact.push(item.contactId);
      if (item.companyId) ids.company.push(item.companyId);
    }
    const [labels, assignees] = await Promise.all([recordLabels(ctx, ids), userNames(ctx, items.map((item) => item.assigneeId))]);
    const links: AssistantLink[] = [];
    const display: { task: string; due: string | null; related: string | null; link: AssistantLink | null }[] = [];
    const rows = items.map((item) => {
      const linked: { type: Exclude<AssistantLinkType, 'quotation'>; id: string } | null = item.leadId
        ? { type: 'lead', id: item.leadId }
        : item.dealId
          ? { type: 'deal', id: item.dealId }
          : item.contactId
            ? { type: 'contact', id: item.contactId }
            : item.companyId
              ? { type: 'company', id: item.companyId }
              : null;
      const recordLabel = linked ? labels.get(`${linked.type}:${linked.id}`) : undefined;
      const readable = linked && recordLabel && can(ctx, READ_PERMISSION[linked.type]) ? { ...linked, label: recordLabel } : null;
      if (readable && !links.some((link) => link.type === readable.type && link.id === readable.id)) links.push(readable);
      display.push({
        task: plain(redactContactDetails(item.subject).text, 80) ?? 'Untitled',
        due: shortDateTime(orgDateTime(item.dueAt, timeZone)),
        related: linked && recordLabel ? `${TYPE_LABEL[linked.type]}: ${recordLabel}` : null,
        link: readable,
      });
      return {
        type: 'task',
        kind: item.type.toLowerCase(),
        title: activityText(item.subject, 80),
        due: orgDateTime(item.dueAt, timeZone),
        priority: item.priority,
        assignee: item.assigneeId ? (assignees.get(item.assigneeId) ?? null) : null,
        related_to: linked && recordLabel ? `${TYPE_LABEL[linked.type]}: ${recordLabel}` : null,
      };
    });
    return {
      data: listData(rows, result.meta.total, ['open task', 'open tasks'], {
        when: args.when,
        ...(window ? { due_between: [window.fromKey, window.toKey] } : {}),
        assignee: args.assignee,
      }),
      links,
      summary:
        result.meta.total === 0
          ? args.when === 'overdue'
            ? `${args.assignee === 'me' ? 'You have no' : 'There are no'} overdue tasks.`
            : args.when === 'today'
              ? `${args.assignee === 'me' ? 'You have nothing' : 'Nothing is'} due today.`
              : `${args.assignee === 'me' ? 'You have no' : 'There are no'} tasks due in the next ${args.days} days.`
          : `${args.when === 'overdue' ? 'Overdue' : args.when === 'today' ? 'Due today' : 'Upcoming'} tasks: ${result.meta.total}.`,
      blocks: [
        tableBlock({
          title: args.when === 'overdue' ? 'Overdue tasks' : args.when === 'today' ? 'Due today' : 'Upcoming tasks',
          columns: [
            { key: 'task', label: 'Task' },
            { key: 'due', label: 'Due' },
            { key: 'related', label: 'Related to' },
          ],
          rows: display.map((row) => ({ cells: { task: row.task, due: row.due, related: row.related }, link: row.link })),
          total: result.meta.total,
          noun: ['task', 'tasks'],
        }),
      ],
    };
  },
});

// --- 8. get_record ----------------------------------------------------------------------------

const getRecordArgs = z.object({
  type: looseEnum(['lead', 'deal', 'contact', 'company']),
  id: z.uuid(),
  detail: looseEnum(['summary', 'catch_up']).default('summary'),
});

type RecordType = 'lead' | 'deal' | 'contact' | 'company';

/** Staff- or customer-written activity text: contact details removed, clipped, wrapped as data (D135, D181). */
function activityText(text: string | null | undefined, max: number): string | null {
  return text ? untrusted(redactContactDetails(text).text, max) : null;
}

/** Catch-up (D181): a few more recent activities than the summary, each with the start of its note. */
export const CATCH_UP_ACTIVITY_LIMIT = 6;
export const CATCH_UP_NOTE_MAX = 160;

async function activitySummary(tc: ToolContext, type: RecordType, id: string, catchUp: boolean): Promise<Record<string, unknown>> {
  if (!can(tc.ctx, PERMISSIONS.ACTIVITIES_READ)) return { activities: 'Not shown: no access to activities.' };
  const link = { [`${type}Id`]: id };
  const [recent, open, overdue] = await Promise.all([
    listActivities(tc.ctx, listActivitiesQuerySchema.parse({ page: 1, pageSize: catchUp ? CATCH_UP_ACTIVITY_LIMIT : 5, sort: 'createdAt:desc', ...link }), tc.now),
    listActivities(tc.ctx, listActivitiesQuerySchema.parse({ page: 1, pageSize: 5, sort: 'dueAt:asc', status: 'OPEN', ...link }), tc.now),
    catchUp
      ? listActivities(tc.ctx, listActivitiesQuerySchema.parse({ page: 1, pageSize: 1, status: 'OPEN', overdue: 'true', ...link }), tc.now)
      : Promise.resolve(null),
  ]);
  const todayStart = todayKey(tc.now, tc.timeZone);
  const summary: Record<string, unknown> = {
    last_activities: recent.data.map((item) => ({
      kind: item.type.toLowerCase(),
      title: activityText(item.subject, 80),
      status: item.status,
      date: orgDateTime(item.completedAt ?? item.createdAt, tc.timeZone),
      ...(catchUp && item.description ? { note: activityText(item.description, CATCH_UP_NOTE_MAX) } : {}),
    })),
    open_tasks: open.data
      .filter((item) => item.type !== 'NOTE')
      .map((item) => {
        const due = orgDateTime(item.dueAt, tc.timeZone);
        return {
          kind: item.type.toLowerCase(),
          title: activityText(item.subject, 80),
          due,
          ...(catchUp ? { overdue: due !== null && due.slice(0, 10) < todayStart } : {}),
        };
      }),
  };
  if (catchUp) {
    const lastContact = await prisma.activity.findFirst({
      where: { ...scoped(tc.ctx), ...link, type: { in: ['CALL', 'MEETING'] }, status: 'DONE' },
      orderBy: [{ completedAt: 'desc' }, { createdAt: 'desc' }],
      select: { type: true, completedAt: true, createdAt: true },
    });
    summary.open_task_count = open.meta.total;
    summary.overdue_task_count = overdue?.meta.total ?? 0;
    summary.last_contact = lastContact
      ? `${lastContact.type.toLowerCase()} on ${orgDateTime(lastContact.completedAt ?? lastContact.createdAt, tc.timeZone)?.slice(0, 10)}`
      : 'no completed call or meeting yet';
  }
  return summary;
}

/** A deal's latest quotation, for a catch-up (D181): number, status as the CRM shows it, validity and total. */
async function latestQuotation(tc: ToolContext, dealId: string): Promise<unknown> {
  if (!can(tc.ctx, PERMISSIONS.QUOTATIONS_READ)) return 'Not shown: no access to quotations.';
  const latest = await prisma.quotation.findFirst({
    where: { ...scoped(tc.ctx), dealId, archivedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { number: true, status: true, validUntil: true, total: true, currency: true },
  });
  if (!latest) return 'none';
  return {
    number: plain(latest.number, 30),
    status: effectiveQuotationStatus(latest.status, latest.validUntil, todayKey(tc.now, tc.timeZone)),
    valid_until: latest.validUntil.toISOString().slice(0, 10),
    total: money(latest.total.toFixed(2), latest.currency),
  };
}

const getRecord = defineTool({
  name: 'get_record',
  description:
    'Summary of one lead, deal, contact or company by id (ids come from other tools): key fields, the last 5 activities and open tasks. ' +
    'With detail "catch_up" (for "catch me up", "what is happening with this deal"): more recent activities with the start of their notes, which open tasks are overdue, the last call or meeting, and a deal\'s latest quotation. Never contact details.',
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['lead', 'deal', 'contact', 'company'] },
      id: { type: 'string', description: 'The record id from a previous tool result.' },
      detail: { type: 'string', enum: ['summary', 'catch_up'], description: 'Default summary.' },
    },
    required: ['type', 'id'],
  },
  args: getRecordArgs,
  allowed: (ctx, args) => can(ctx, READ_PERMISSION[args.type]),
  run: async (tc, args) => {
    const { ctx, timeZone, currency } = tc;
    const date = (value: string | null | undefined) => (value ? (orgDateTime(value, timeZone)?.slice(0, 10) ?? null) : null);
    let fields: Record<string, unknown>;
    let label: string;
    if (args.type === 'lead') {
      const lead = await getLead(ctx, args.id);
      const [owners, sources] = await Promise.all([userNames(ctx, [lead.ownerId]), listLeadSourcesForPicker(ctx, true)]);
      label = fullName(lead.firstName, lead.lastName);
      fields = {
        name: label,
        company: plain(lead.companyName, 80),
        job_title: plain(lead.jobTitle, 60),
        status: lead.status,
        source: plain(sources.find((source) => source.id === lead.sourceId)?.name, 40),
        owner: lead.ownerId ? (owners.get(lead.ownerId) ?? null) : null,
        priority: lead.effectivePriority,
        score: lead.score?.value ?? null,
        budget: lead.estimatedBudget ? money(lead.estimatedBudget, currency) : null,
        purchase_timeline: untrusted(lead.purchaseTimeline, 60),
        next_follow_up: orgDateTime(lead.nextFollowUpAt, timeZone),
        created: date(lead.createdAt),
        archived: lead.archivedAt !== null,
      };
    } else if (args.type === 'deal') {
      const deal = await getDeal(ctx, args.id);
      const [owners, labels, stages] = await Promise.all([
        userNames(ctx, [deal.ownerId]),
        recordLabels(ctx, { lead: [], deal: [], contact: [], company: [deal.companyId] }),
        listPipelineStages(ctx),
      ]);
      label = plain(deal.name, 80) ?? 'Unnamed deal';
      fields = {
        name: label,
        company: labels.get(`company:${deal.companyId}`) ?? null,
        stage: plain(stages.find((stage) => stage.id === deal.stageId)?.name, 40),
        status: deal.status,
        value: money(deal.value, deal.currency),
        probability: `${deal.probability}%`,
        expected_close: deal.expectedCloseDate,
        owner: deal.ownerId ? (owners.get(deal.ownerId) ?? null) : null,
        contacts: deal.contacts.map((contact) => `${plain(contact.contactName, 60)}${contact.isPrimary ? ' (primary)' : ''}`),
        closed: date(deal.closedAt),
        lost_reason: plain(deal.lostReason, 60),
        created: date(deal.createdAt),
        archived: deal.archivedAt !== null,
        ...(args.detail === 'catch_up' ? { latest_quotation: await latestQuotation(tc, deal.id) } : {}),
      };
    } else if (args.type === 'contact') {
      const contact = await getContact(ctx, args.id);
      const [owners, labels] = await Promise.all([
        userNames(ctx, [contact.ownerId]),
        recordLabels(ctx, { lead: [], deal: [], contact: [], company: contact.companyId ? [contact.companyId] : [] }),
      ]);
      label = fullName(contact.firstName, contact.lastName);
      fields = {
        name: label,
        company: contact.companyId ? (labels.get(`company:${contact.companyId}`) ?? null) : null,
        job_title: plain(contact.jobTitle, 60),
        department: plain(contact.department, 60),
        lifecycle_status: contact.lifecycleStatus,
        owner: contact.ownerId ? (owners.get(contact.ownerId) ?? null) : null,
        created: date(contact.createdAt),
        archived: contact.archivedAt !== null,
      };
    } else {
      const company = await getCompany(ctx, args.id);
      const owners = await userNames(ctx, [company.ownerId]);
      label = plain(company.name, 80) ?? 'Unnamed company';
      let openDeals: unknown = 'Not shown: no access to deals.';
      if (can(ctx, PERMISSIONS.DEALS_READ)) {
        const deals = await listDealSummaries(ctx, listDealsQuerySchema.parse({ page: 1, pageSize: 5, status: 'OPEN', companyId: company.id }), { take: 5 });
        openDeals = {
          total: deals.total,
          total_value: money(deals.totalValue, currency),
          deals: deals.rows.map((deal) => ({ name: plain(deal.name, 80), stage: plain(deal.stageName, 40), value: money(deal.value, deal.currency) })),
        };
      }
      fields = {
        name: label,
        industry: plain(company.industry, 60),
        employee_size: plain(company.employeeSize, 30),
        owner: company.ownerId ? (owners.get(company.ownerId) ?? null) : null,
        open_deals: openDeals,
        created: date(company.createdAt),
        archived: company.archivedAt !== null,
      };
    }
    return {
      data: { type: args.type, id: args.id, ...fields, ...(await activitySummary(tc, args.type, args.id, args.detail === 'catch_up')) },
      links: [{ type: args.type, id: args.id, label }],
      summary: `${TYPE_LABEL[args.type]}: ${label}.`,
    };
  },
});

// --- 9. propose_task (D179): prepares a task, writes nothing -------------------------------

const TASK_RECORD_TYPES = ['lead', 'deal', 'contact', 'company'] as const;

const proposeTaskArgs = z.object({
  title: z.string().trim().max(300).optional(),
  due: z.string().trim().min(1).max(40).default('tomorrow'),
  time: z.string().trim().max(10).optional(),
  record_type: looseEnum(TASK_RECORD_TYPES).optional(),
  record_id: z.uuid().optional(),
});

const pad2 = (value: number) => String(value).padStart(2, '0');

/** Titles that say nothing beyond "a follow-up": the card names the record instead (D189). */
const GENERIC_TASK_TITLE = /^(?:a\s+)?(?:follow[\s-]?up|reminder|task)(?:\s+(?:task|reminder))?$/i;

/**
 * The card's title (D189): the person's own words when they gave some,
 * otherwise "Follow up with <record name>" (the lead, contact or company name,
 * the deal's title). One character is kept for plain()'s "…", so the result
 * always fits ASSISTANT_TASK_TITLE_MAX.
 */
export function taskTitle(given: string | undefined, recordLabel: string): string {
  const max = ASSISTANT_TASK_TITLE_MAX - 1;
  const own = plain(given, max);
  if (own && !GENERIC_TASK_TITLE.test(own.replace(/[.!]+$/, ''))) return own;
  return plain(`Follow up with ${recordLabel}`, max) ?? 'Follow up';
}

const proposeTask = defineTool({
  name: 'propose_task',
  description:
    'Prepare a task for the person to confirm on a card; it saves nothing. Assigned to them and linked to a lead, deal, contact or company: ' +
    'leave record_type and record_id out for the record on their current page; for a named record, find its id with search_records first.',
  parameters: {
    type: 'object',
    properties: {
      title: {
        type: 'string',
        description: 'Short title, only when the person said what the task is about, e.g. "Send the revised proposal". Leave out for a plain follow-up.',
      },
      due: {
        type: 'string',
        description:
          'When it is due: today, tomorrow, day_after_tomorrow, a weekday (monday...sunday = the next one), next_monday...next_sunday (that day next week), next_week, in_3_days, in_2_weeks, or YYYY-MM-DD. Default tomorrow.',
      },
      time: { type: 'string', description: 'Optional time as HH:MM (24-hour). Default 10:00.' },
      record_type: { type: 'string', enum: [...TASK_RECORD_TYPES] },
      record_id: { type: 'string', description: 'The record id from a tool result. Leave out for the current page.' },
    },
  },
  args: proposeTaskArgs,
  allowed: (ctx) => can(ctx, PERMISSIONS.ACTIVITIES_WRITE),
  deniedMessage: "This person's role cannot create tasks, so no task was prepared. Tell them kindly and suggest asking an admin.",
  run: async ({ ctx, now, timeZone, currentRecord }, args) => {
    if (Boolean(args.record_type) !== Boolean(args.record_id)) {
      throw new ToolArgumentError('Give both record_type and record_id, or neither (for the current page).');
    }
    const target = args.record_type && args.record_id ? { type: args.record_type, id: args.record_id } : currentRecord;
    if (!target) {
      throw new ToolArgumentError(
        'A task must be linked to a lead, deal, contact or company. Ask the person which record, or find it with search_records and pass its id.',
      );
    }
    if (!can(ctx, READ_PERMISSION[target.type])) throw new ApiError(403, 'FORBIDDEN', 'No access to that record type.');
    const labels = await recordLabels(ctx, {
      lead: target.type === 'lead' ? [target.id] : [],
      deal: target.type === 'deal' ? [target.id] : [],
      contact: target.type === 'contact' ? [target.id] : [],
      company: target.type === 'company' ? [target.id] : [],
    });
    const label = labels.get(`${target.type}:${target.id}`);
    if (!label) throw new ApiError(404, 'NOT_FOUND', 'Record not found');

    const date = resolveDueDay(args.due, now, timeZone);
    const { hour, minute } = resolveDueTime(args.time);
    const dueAt = orgDateTimeToUtc(date, hour, minute, timeZone);
    if (dueAt.getTime() < now.getTime()) {
      throw new ToolArgumentError('That time has already passed today. Suggest a later time or tomorrow.');
    }
    const time = `${pad2(hour)}:${pad2(minute)}`;
    const title = taskTitle(args.title, label);
    const action: AssistantTaskProposal = {
      kind: 'task',
      title,
      date,
      time,
      dueAt: dueAt.toISOString(),
      timeZone,
      record: { type: target.type, id: target.id, label },
    };
    return {
      data: {
        status: 'proposed',
        saved: false,
        task: { title, due: `${weekdayDate(date)} ${time}`, linked_to: `${TYPE_LABEL[target.type]}: ${label}`, assigned_to: 'the person asking' },
        note: 'Nothing is saved yet. A card under your answer shows this task; the person can change the title and date, then click Create task. Say that in one short sentence. Never say the task was created or saved.',
      },
      links: [{ type: target.type, id: target.id, label }],
      summary: `Prepared a task for you to confirm: "${title}", due ${weekdayDate(date)} ${time}.`,
      action,
    };
  },
});

export const ASSISTANT_TOOLS: readonly AssistantTool[] = [
  searchRecords,
  listLeadsTool,
  leadStats,
  listDealsTool,
  pipelineSummary,
  revenueSummary,
  listTasksTool,
  getRecord,
  proposeTask,
];

export function findTool(name: string): AssistantTool | undefined {
  return ASSISTANT_TOOLS.find((tool) => tool.name === name);
}
