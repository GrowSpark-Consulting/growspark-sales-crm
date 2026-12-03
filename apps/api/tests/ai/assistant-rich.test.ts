import { describe, expect, it } from 'vitest';
import { ASSISTANT_BLOCK_ROW_MAX, ASSISTANT_FOLLOW_UP_MAX, ASSISTANT_TASK_TITLE_MAX, PERMISSIONS, ROLES, assistantResponseSchema } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { fakeAiProvider } from '../../src/modules/ai/provider/fake.js';
import type { AiChatMessage } from '../../src/modules/ai/provider/types.js';
import { runAssistantTool } from '../../src/modules/ai/assistant/assistant.service.js';
import { splitAnswer } from '../../src/modules/ai/assistant/answer.js';
import { resolveDueDay, resolveDueTime } from '../../src/modules/ai/assistant/format.js';
import { tableBlock } from '../../src/modules/ai/assistant/blocks.js';
import { ASSISTANT_TOOLS, taskTitle } from '../../src/modules/ai/assistant/tools.js';
import { createTestTenant, createTwoTestTenants } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { withoutPermissions } from '../helpers/ai.js';
import { PRIVATE_MARKERS, TZ, createCompany, createDeal, createLead, createTask, toolContext } from '../helpers/assistant.js';

/**
 * Aira upgrade (D178-D181): displays and follow-ups in the same answer call,
 * catch-up context, and task proposals that write nothing. The fake provider
 * plays the model; no test reaches Gemini.
 */

const URL = '/api/v1/ai/assistant';

async function setup() {
  const tenant = await createTestTenant();
  const app = createApp();
  return { tenant, app, admin: await signIn(app, tenant, 'admin'), staff: await signIn(app, tenant, 'staff') };
}

const ask = (question: string, context?: { recordType: 'lead' | 'deal'; recordId: string }) => ({
  messages: [{ role: 'user', content: question }],
  ...(context ? { context } : {}),
});

const meta = (value: unknown) => `<answer_meta>${JSON.stringify(value)}</answer_meta>`;

function toolResults(messages: AiChatMessage[] | undefined) {
  return (messages ?? []).filter((message): message is Extract<AiChatMessage, { role: 'tool' }> => message.role === 'tool');
}

function expectNoPrivateData(json: string) {
  for (const marker of PRIVATE_MARKERS) expect(json).not.toContain(marker);
}

/**
 * A catch-up sends the start of activity notes on purpose (D181), with
 * contact details removed. Everything else stays private: emails, phones,
 * and a lead's requirement and notes.
 */
function expectNoContactDetails(json: string) {
  for (const marker of PRIVATE_MARKERS.filter((value) => value !== 'SECRET-')) expect(json).not.toContain(marker);
  expect(json).not.toContain('SECRET-REQUIREMENT');
  expect(json).not.toContain('SECRET-NOTES');
}

async function run(tc: ReturnType<typeof toolContext>, name: string, args: Record<string, unknown> = {}) {
  const outcome = await runAssistantTool(tc, { name, args });
  return { ...outcome, json: JSON.stringify(outcome.result) };
}

async function twelveDeals(tenant: Awaited<ReturnType<typeof createTestTenant>>) {
  const company = await createCompany(tenant, 'Acme');
  for (let index = 1; index <= 12; index += 1) {
    await createDeal(tenant, { name: `Deal ${String(index).padStart(2, '0')}`, companyId: company.id, value: `${index * 10000}.00` });
  }
}

// --- C1: displays ----------------------------------------------------------------------------

describe('displays (D178)', () => {
  it('a table is built from the real rows, capped at the row limit with a note', async () => {
    const { tenant, admin } = await setup();
    await twelveDeals(tenant);
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'list_deals', args: { status: 'open' } }] },
      { kind: 'text', text: `You have 12 open deals; here are the first 10.\n${meta({ show: 'b1', follow_ups: [] })}` },
    );

    const res = await admin.post(URL, ask('Show my open deals'));

    expect(res.status).toBe(200);
    const block = res.body.data.block;
    expect(block.kind).toBe('table');
    expect(block.title).toBe('Open deals');
    expect(block.rows).toHaveLength(ASSISTANT_BLOCK_ROW_MAX);
    expect(block.note).toBe('Showing 10 of 12 deals.');
    // Every row is a real deal with a link to it; the names come from the database.
    const deals = await prisma.deal.findMany({ select: { id: true, name: true } });
    const byId = new Map(deals.map((deal) => [deal.id, deal.name]));
    for (const row of block.rows) {
      expect(row.link.type).toBe('deal');
      expect(row.cells[0]).toBe(byId.get(row.link.id));
    }
    // The model saw which displays it could choose, not the display itself.
    const [result] = toolResults(fakeAiProvider.calls[1]!.messages);
    expect((result!.result as { display: unknown }).display).toEqual([{ id: 'b1', shows: 'table "Open deals" (10 rows)' }]);
    // The trailer never reaches the person.
    expect(res.body.data.reply).toBe('You have 12 open deals; here are the first 10.');
    expect(assistantResponseSchema.safeParse(res.body).success).toBe(true);
  });

  it('tableBlock never returns more rows than the limit, whatever it is given', () => {
    const rows = Array.from({ length: 25 }, (_, index) => ({ cells: { name: `Row ${index}` } }));
    const block = tableBlock({ title: 'Many', columns: [{ key: 'name', label: 'Name' }], rows, noun: ['lead', 'leads'] });
    expect(block.rows).toHaveLength(ASSISTANT_BLOCK_ROW_MAX);
    expect(block.note).toBe('Showing 10 of 25 leads.');
    expect(block.rows[0]).toEqual({ cells: ['Row 0'], link: null });
  });

  it('exactly one display: the one the model names, from any tool round; an unknown id shows nothing', async () => {
    const { tenant, admin } = await setup();
    const company = await createCompany(tenant, 'Acme');
    await createDeal(tenant, { name: 'Acme rollout', companyId: company.id, value: '250000.00', stageIndex: 0 });
    await createDeal(tenant, { name: 'Acme phase two', companyId: company.id, value: '90000.00', stageIndex: 1 });

    // pipeline_summary offers b1 (chart) and b2 (table); the model picks the table.
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'pipeline_summary', args: {} }] },
      { kind: 'text', text: `Two open deals.\n${meta({ show: 'b2' })}` },
    );
    const picked = await admin.post(URL, ask('Pipeline by stage as a table'));
    expect(picked.body.data.block).toMatchObject({ kind: 'table', title: 'Open pipeline by stage' });

    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'pipeline_summary', args: {} }] },
      { kind: 'text', text: `Two open deals.\n${meta({ show: 'b7' })}` },
    );
    const unknown = await admin.post(URL, ask('Pipeline'));
    expect(unknown.body.data.block).toBeNull();

    // No trailer at all: no display.
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'pipeline_summary', args: {} }] },
      { kind: 'text', text: 'Two open deals.' },
    );
    expect((await admin.post(URL, ask('Pipeline'))).body.data.block).toBeNull();

    // A display named without any tool having run: nothing (the model cannot invent one).
    fakeAiProvider.enqueue({ kind: 'text', text: `Hello.\n${meta({ show: 'b1' })}` });
    expect((await admin.post(URL, ask('Hi'))).body.data.block).toBeNull();
  });

  it('chart points are exactly the tool result: pipeline value by stage', async () => {
    const { tenant, admin } = await setup();
    const company = await createCompany(tenant, 'Acme');
    await createDeal(tenant, { name: 'Acme rollout', companyId: company.id, value: '250000.00', stageIndex: 0 });
    await createDeal(tenant, { name: 'Acme phase two', companyId: company.id, value: '90000.00', stageIndex: 1 });
    await createDeal(tenant, { name: 'Acme pilot', companyId: company.id, value: '10000.50', stageIndex: 1 });
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'pipeline_summary', args: {} }] },
      { kind: 'text', text: `Most value sits in the first stage.\n${meta({ show: 'b1' })}` },
    );

    const res = await admin.post(URL, ask('Chart my pipeline'));

    const block = res.body.data.block;
    expect(block).toMatchObject({ kind: 'chart', chart: 'bar', unit: 'money', title: 'Open pipeline value by stage' });
    const [result] = toolResults(fakeAiProvider.calls[1]!.messages);
    const stages = (result!.result as { stages: { stage: string; value: string }[] }).stages;
    // Same labels, same display strings, same order as the tool result the model read.
    expect(block.points.map((point: { label: string }) => point.label)).toEqual(stages.map((stage) => stage.stage));
    expect(block.points.map((point: { display: string }) => point.display)).toEqual(stages.map((stage) => stage.value));
    // Drawing values match the database totals.
    expect(block.points[0].value).toBe(250000);
    expect(block.points[1].value).toBe(100000.5);
  });

  it('a revenue line chart has one point per month, each showing the tool\'s own figure', async () => {
    const tenant = await createTestTenant();
    const company = await createCompany(tenant, 'Acme');
    await createDeal(tenant, { name: 'Won one', companyId: company.id, value: '50000.00', status: 'WON', closedAt: new Date('2026-10-10T06:00:00Z') });
    await createDeal(tenant, { name: 'Won two', companyId: company.id, value: '70000.00', status: 'WON', closedAt: new Date('2026-11-12T06:00:00Z') });
    const out = await run(toolContext(tenant, 'admin', new Date('2026-12-03T06:00:00Z')), 'revenue_summary', { from: '2026-10-01', to: '2026-12-03' });
    const line = out.ran!.output.blocks!.find((block) => block.kind === 'chart');
    expect(line).toMatchObject({ kind: 'chart', chart: 'line', unit: 'money' });
    const byMonth = (out.result as { by_month: { month: string; won_revenue: string }[] }).by_month;
    if (line?.kind !== 'chart') throw new Error('expected a chart');
    expect(line.points.map((point) => point.label)).toEqual(['Oct 2026', 'Nov 2026', 'Dec 2026']);
    expect(line.points.map((point) => point.display)).toEqual(byMonth.map((month) => month.won_revenue));
    expect(line.points.map((point) => point.value)).toEqual([50000, 70000, 0]);
  });

  it('a display never carries contact details', async () => {
    const tenant = await createTestTenant();
    for (let index = 0; index < 3; index += 1) await createLead(tenant);
    await createTask(tenant, { subject: 'Call back', dueAt: new Date(Date.now() + 86_400_000) });
    const tc = toolContext(tenant);
    for (const [name, args] of [['list_leads', {}], ['list_tasks', { when: 'upcoming' }], ['lead_stats', { group_by: 'status', period: 'this_year' }]] as const) {
      const out = await run(tc, name, args);
      expect(out.ran, name).toBeDefined();
      expectNoPrivateData(JSON.stringify(out.ran!.output.blocks ?? []));
    }
  });
});

// --- C2: follow-ups --------------------------------------------------------------------------

describe('follow-up chips (D178)', () => {
  it('are parsed from the same answer, cleaned and capped', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue({
      kind: 'text',
      text: `Here you go.\n${meta({ show: null, follow_ups: ['- Which deals close this month?', 'Show overdue tasks', 'Show overdue tasks', 'https://evil.example', '<b>x</b>', 'Pipeline by stage', 'One too many'] })}`,
    });
    const res = await admin.post(URL, ask('Hi there'));
    expect(res.body.data.reply).toBe('Here you go.');
    expect(res.body.data.followUps).toEqual(['Which deals close this month?', 'Show overdue tasks', 'Pipeline by stage']);
    expect(res.body.data.followUps.length).toBeLessThanOrEqual(ASSISTANT_FOLLOW_UP_MAX);
  });

  it('are ignored on our own fallback answer and absent on errors', async () => {
    const { tenant, admin } = await setup();
    const company = await createCompany(tenant, 'Acme');
    await createDeal(tenant, { name: 'Acme rollout', companyId: company.id });
    fakeAiProvider.enqueue({ kind: 'tool_calls', calls: [{ id: 'c1', name: 'list_deals', args: {} }] }, { kind: 'error' });
    const fallback = await admin.post(URL, ask('Open deals?'));
    expect(fallback.status).toBe(200);
    expect(fallback.body.data).toMatchObject({ fallback: true, followUps: [] });
    // Fallback keeps the last real display.
    expect(fallback.body.data.block).toMatchObject({ kind: 'table' });

    fakeAiProvider.enqueue({ kind: 'error' });
    const failed = await admin.post(URL, ask('Open deals?'));
    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect(failed.body.data).toBeUndefined();
  });

  it('splitAnswer: lenient, last trailer wins, broken trailers are removed and ignored', () => {
    expect(splitAnswer('Plain answer.')).toEqual({ reply: 'Plain answer.', meta: { show: null, followUps: [] } });
    expect(splitAnswer(`A.\n${meta({ show: 'b1' })}\n${meta({ show: 'b2', follow_ups: ['Next?'] })}`)).toEqual({
      reply: 'A.',
      meta: { show: 'b2', followUps: ['Next?'] },
    });
    expect(splitAnswer('B.\n<answer_meta>{not json</answer_meta>')).toEqual({ reply: 'B.', meta: { show: null, followUps: [] } });
    expect(splitAnswer('C.\n<answer_meta>```json\n{"show":"b1"}\n```').meta.show).toBe('b1');
    // The question itself is never offered back as a chip.
    expect(splitAnswer(`D.\n${meta({ follow_ups: ['Show my deals', 'Show my tasks'] })}`, 'show my deals').meta.followUps).toEqual(['Show my tasks']);
  });
});

// --- C3: catch me up -------------------------------------------------------------------------

describe('get_record catch_up (D181)', () => {
  it('adds notes with contact details removed, overdue flags, last contact and the latest quotation', async () => {
    const tenant = await createTestTenant();
    const now = new Date();
    const company = await createCompany(tenant, 'Acme');
    const deal = await createDeal(tenant, { name: 'Acme rollout', companyId: company.id });
    await createTask(tenant, { subject: 'Send revised scope', dueAt: new Date(now.getTime() - 3 * 86_400_000), dealId: deal.id });
    await createTask(tenant, { subject: 'Review call', dueAt: new Date(now.getTime() + 2 * 86_400_000), dealId: deal.id });
    await prisma.activity.create({
      data: {
        organizationId: tenant.organization.id, type: 'CALL', subject: 'Intro call', status: 'DONE', completedAt: new Date(now.getTime() - 86_400_000),
        description: 'Spoke to Ravi, reach him on ravi.k@private.example or +91 98000 12345 after lunch.',
        createdById: tenant.adminUser.id, assigneeId: tenant.adminUser.id, dealId: deal.id,
      },
    });
    const contact = await prisma.contact.create({ data: { organizationId: tenant.organization.id, companyId: company.id, firstName: 'Ravi' } });
    await prisma.quotation.create({
      data: {
        organizationId: tenant.organization.id, number: 'Q-2026-0007', companyId: company.id, contactId: contact.id, dealId: deal.id,
        issueDate: new Date('2026-11-20'), validUntil: new Date('2099-12-20'), subtotal: '100.00', taxAmount: '18.00', total: '118.00', status: 'SENT',
      },
    });

    const out = await run(toolContext(tenant), 'get_record', { type: 'deal', id: deal.id, detail: 'catch_up' });
    const data = out.result as Record<string, unknown>;

    expect(data.open_task_count).toBe(2);
    expect(data.overdue_task_count).toBe(1);
    expect(data.last_contact).toMatch(/^call on \d{4}-\d{2}-\d{2}$/);
    expect(data.latest_quotation).toMatchObject({ number: 'Q-2026-0007', status: 'SENT', total: expect.stringContaining('118.00') });
    const openTasks = data.open_tasks as { title: string; overdue: boolean }[];
    expect(openTasks.find((task) => task.title.includes('Send revised scope'))?.overdue).toBe(true);
    expect(openTasks.find((task) => task.title.includes('Review call'))?.overdue).toBe(false);
    // The call note is there, as data, without the email or phone.
    expect(out.json).toContain('Spoke to Ravi');
    expect(out.json).not.toContain('ravi.k@');
    expect(out.json).not.toContain('98000');
    expect(out.json).toContain('[email]');
    expectNoContactDetails(out.json);
  });

  it('the summary (default) adds no notes; the catch-up respects activity and quotation permissions', async () => {
    const tenant = await createTestTenant();
    const company = await createCompany(tenant, 'Acme');
    const deal = await createDeal(tenant, { name: 'Acme rollout', companyId: company.id });
    await createTask(tenant, { subject: 'Kick-off', dueAt: new Date(Date.now() + 86_400_000), dealId: deal.id });

    const summary = await run(toolContext(tenant), 'get_record', { type: 'deal', id: deal.id });
    expect(summary.json).not.toContain('"note"');
    expect(summary.json).not.toContain('latest_quotation');

    const limited = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.ACTIVITIES_READ, PERMISSIONS.QUOTATIONS_READ], () =>
      run(toolContext(tenant, 'staff'), 'get_record', { type: 'deal', id: deal.id, detail: 'catch_up' }),
    );
    expect(limited.result).toMatchObject({ activities: 'Not shown: no access to activities.', latest_quotation: 'Not shown: no access to quotations.' });
    expect(limited.json).not.toContain('Kick-off');
  });

  it('another organisation\'s record is not found', async () => {
    const [tenant, other] = await createTwoTestTenants();
    const lead = await createLead(other);
    const out = await run(toolContext(tenant), 'get_record', { type: 'lead', id: lead.id, detail: 'catch_up' });
    expect(out.result).toMatchObject({ error: 'not_found' });
  });

  it('"Catch me up" on a lead page reaches the model with no contact details', async () => {
    const { tenant, admin } = await setup();
    const lead = await createLead(tenant, { firstName: 'Meera' });
    await createTask(tenant, { subject: 'Share case study', dueAt: new Date(Date.now() + 86_400_000), leadId: lead.id });
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'get_record', args: { type: 'lead', id: lead.id, detail: 'catch_up' } }] },
      { kind: 'text', text: `Meera is new.\nSuggested next step: share the case study.\n${meta({ follow_ups: ['Add a follow-up task for tomorrow'] })}` },
    );
    const res = await admin.post(URL, ask('Catch me up on this lead', { recordType: 'lead', recordId: lead.id }));
    expect(res.status).toBe(200);
    expect(res.body.data.followUps).toEqual(['Add a follow-up task for tomorrow']);
    const sent = JSON.stringify(fakeAiProvider.calls.map((call) => call.messages));
    expect(sent).toContain('Share case study');
    expectNoContactDetails(sent);
  });
});

// --- C4: propose_task ------------------------------------------------------------------------

describe('propose_task (D179)', () => {
  // Thursday 3 Dec 2026, 11:30 in India.
  const NOW = new Date('2026-12-03T06:00:00Z');

  it('resolves due words in the organisation\'s calendar', () => {
    expect(resolveDueDay('today', NOW, TZ)).toBe('2026-12-03');
    expect(resolveDueDay('tomorrow', NOW, TZ)).toBe('2026-12-04');
    expect(resolveDueDay('day after tomorrow', NOW, TZ)).toBe('2026-12-05');
    expect(resolveDueDay('Monday', NOW, TZ)).toBe('2026-12-07');
    expect(resolveDueDay('thursday', NOW, TZ)).toBe('2026-12-10'); // the next one, never today
    expect(resolveDueDay('next_friday', NOW, TZ)).toBe('2026-12-11');
    expect(resolveDueDay('next week', NOW, TZ)).toBe('2026-12-07');
    expect(resolveDueDay('in_3_days', NOW, TZ)).toBe('2026-12-06');
    expect(resolveDueDay('in_2_weeks', NOW, TZ)).toBe('2026-12-17');
    expect(resolveDueDay('2026-12-20', NOW, TZ)).toBe('2026-12-20');
    // 20:00 UTC on 3 Dec is already 4 Dec in India.
    expect(resolveDueDay('tomorrow', new Date('2026-12-03T20:00:00Z'), TZ)).toBe('2026-12-05');
    expect(() => resolveDueDay('2026-12-01', NOW, TZ)).toThrow(/past/);
    expect(() => resolveDueDay('2028-01-10', NOW, TZ)).toThrow(/year/);
    expect(() => resolveDueDay('someday', NOW, TZ)).toThrow(/Unknown due/);
    expect(resolveDueTime(undefined)).toEqual({ hour: 10, minute: 0 });
    expect(resolveDueTime('14:30')).toEqual({ hour: 14, minute: 30 });
    expect(resolveDueTime('2 pm')).toEqual({ hour: 14, minute: 0 });
    expect(resolveDueTime('12am')).toEqual({ hour: 0, minute: 0 });
    expect(() => resolveDueTime('25:00')).toThrow();
  });

  it('prepares a task for the page record, due tomorrow 10:00 IST, and writes nothing', async () => {
    const tenant = await createTestTenant();
    const lead = await createLead(tenant, { firstName: 'Meera', lastName: 'Iyer' });
    const before = { activities: await prisma.activity.count(), audits: await prisma.auditEvent.count() };
    const tc = { ...toolContext(tenant, 'admin', NOW), currentRecord: { type: 'lead' as const, id: lead.id } };

    const out = await run(tc, 'propose_task', { title: 'Follow up on the proposal' });

    expect(out.ran!.output.action).toEqual({
      kind: 'task',
      title: 'Follow up on the proposal',
      date: '2026-12-04',
      time: '10:00',
      dueAt: '2026-12-04T04:30:00.000Z',
      timeZone: TZ,
      record: { type: 'lead', id: lead.id, label: 'Meera Iyer' },
    });
    expect(out.result).toMatchObject({ status: 'proposed', saved: false, task: { due: 'Fri, 4 Dec 2026 10:00', linked_to: 'Lead: Meera Iyer' } });
    expect(await prisma.activity.count()).toBe(before.activities);
    expect(await prisma.auditEvent.count()).toBe(before.audits);
  });

  it('a named record, a weekday and a time; past times and missing records are refused', async () => {
    const [tenant, other] = await createTwoTestTenants();
    const company = await createCompany(tenant, 'Acme');
    const deal = await createDeal(tenant, { name: 'Acme rollout', companyId: company.id });
    const tc = toolContext(tenant, 'admin', NOW);

    const named = await run(tc, 'propose_task', { title: 'Send the contract', due: 'monday', time: '15:30', record_type: 'deal', record_id: deal.id });
    expect(named.ran!.output.action).toMatchObject({ date: '2026-12-07', time: '15:30', dueAt: '2026-12-07T10:00:00.000Z', record: { type: 'deal', label: 'Acme rollout' } });

    expect((await run(tc, 'propose_task', { title: 'X', due: 'today', time: '09:00', record_type: 'deal', record_id: deal.id })).result).toMatchObject({ error: 'invalid_arguments' });
    expect((await run(tc, 'propose_task', { title: 'X' })).result).toMatchObject({ error: 'invalid_arguments', message: expect.stringContaining('linked') });
    expect((await run(tc, 'propose_task', { title: 'X', record_type: 'deal' })).result).toMatchObject({ error: 'invalid_arguments' });

    const otherLead = await createLead(other);
    expect((await run(tc, 'propose_task', { title: 'X', record_type: 'lead', record_id: otherLead.id })).result).toMatchObject({ error: 'not_found' });
    expect(await prisma.activity.count()).toBe(0);
  });

  it('default title names the record unless the person gave one (D189)', () => {
    expect(taskTitle(undefined, 'Meera Iyer')).toBe('Follow up with Meera Iyer');
    expect(taskTitle('', 'Acme rollout')).toBe('Follow up with Acme rollout');
    for (const generic of ['Follow up', 'follow-up', 'Followup', 'Follow up task', 'A follow-up.', 'Task', 'reminder']) {
      expect(taskTitle(generic, 'Acme')).toBe('Follow up with Acme');
    }
    expect(taskTitle('Send the revised proposal', 'Acme')).toBe('Send the revised proposal');
    expect(taskTitle('Follow up call', 'Acme')).toBe('Follow up call');
    // Always within the limit, also with a long name or long words (plain() adds "…").
    const long = taskTitle(undefined, 'N'.repeat(200));
    expect(long.length).toBeLessThanOrEqual(ASSISTANT_TASK_TITLE_MAX);
    expect(long.startsWith('Follow up with N')).toBe(true);
    expect(taskTitle('W'.repeat(300), 'Acme').length).toBeLessThanOrEqual(ASSISTANT_TASK_TITLE_MAX);
  });

  it('title is optional in the tool schema; without one the card says "Follow up with <name>" for a lead, deal or company (D189)', async () => {
    const schema = ASSISTANT_TOOLS.find((tool) => tool.name === 'propose_task')!.parameters;
    expect(schema.required ?? []).not.toContain('title');

    const tenant = await createTestTenant();
    const lead = await createLead(tenant, { firstName: 'Meera', lastName: 'Iyer' });
    const company = await createCompany(tenant, 'Acme Traders');
    const deal = await createDeal(tenant, { name: 'Acme rollout', companyId: company.id });
    const onLead = { ...toolContext(tenant, 'admin', NOW), currentRecord: { type: 'lead' as const, id: lead.id } };
    expect((await run(onLead, 'propose_task', {})).ran!.output.action).toMatchObject({ title: 'Follow up with Meera Iyer' });
    expect((await run(onLead, 'propose_task', { title: 'Follow-up' })).ran!.output.action).toMatchObject({ title: 'Follow up with Meera Iyer' });
    expect((await run(onLead, 'propose_task', { title: 'Share the brochure' })).ran!.output.action).toMatchObject({ title: 'Share the brochure' });
    const tc = toolContext(tenant, 'admin', NOW);
    expect((await run(tc, 'propose_task', { record_type: 'deal', record_id: deal.id })).ran!.output.action).toMatchObject({ title: 'Follow up with Acme rollout' });
    expect((await run(tc, 'propose_task', { record_type: 'company', record_id: company.id })).ran!.output.action).toMatchObject({ title: 'Follow up with Acme Traders' });
    expect(await prisma.activity.count()).toBe(0);
  });

  it('a role without activities:write is refused kindly and gets no card', async () => {
    const { tenant, staff } = await setup();
    const lead = await createLead(tenant);
    const direct = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.ACTIVITIES_WRITE], () =>
      run({ ...toolContext(tenant, 'staff'), currentRecord: { type: 'lead', id: lead.id } }, 'propose_task', { title: 'Call back' }),
    );
    expect(direct.result).toMatchObject({ error: 'not_allowed', message: expect.stringContaining('cannot create tasks') });
    expect(direct.ran).toBeUndefined();

    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'propose_task', args: { title: 'Call back' } }] },
      { kind: 'text', text: 'Your role cannot create tasks; an admin can change that.' },
    );
    const res = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.ACTIVITIES_WRITE], () =>
      staff.post(URL, ask('Add a task to call back tomorrow', { recordType: 'lead', recordId: lead.id })),
    );
    expect(res.status).toBe(200);
    expect(res.body.data.action).toBeNull();
  });

  it('through the assistant: the card comes back with the answer (Tamil phrase), and nothing is saved', async () => {
    const { tenant, admin } = await setup();
    const lead = await createLead(tenant, { firstName: 'Meera', lastName: 'Iyer' });
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'propose_task', args: { title: 'Follow up call', due: 'tomorrow' } }] },
      { kind: 'text', text: 'I prepared a task for tomorrow. Check the card and click Create task.' },
    );
    const res = await admin.post(URL, ask('நாளைக்கு follow-up task போடு', { recordType: 'lead', recordId: lead.id }));
    expect(res.status).toBe(200);
    expect(res.body.data.toolsUsed).toEqual(['propose_task']);
    expect(res.body.data.action).toMatchObject({ kind: 'task', title: 'Follow up call', time: '10:00', timeZone: TZ, record: { type: 'lead', id: lead.id } });
    expect(await prisma.activity.count()).toBe(0);
    expect(assistantResponseSchema.safeParse(res.body).success).toBe(true);
  });

  it('a page record from another organisation is ignored, so no task can be prepared for it', async () => {
    const [tenant, other] = await createTwoTestTenants();
    const app = createApp();
    const admin = await signIn(app, tenant, 'admin');
    const otherLead = await createLead(other);
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'propose_task', args: { title: 'Call' } }] },
      { kind: 'text', text: 'Which lead is this for?' },
    );
    const res = await admin.post(URL, ask('Add a task', { recordType: 'lead', recordId: otherLead.id }));
    expect(res.body.data.action).toBeNull();
    const [result] = toolResults(fakeAiProvider.calls[1]!.messages);
    expect(result!.result).toMatchObject({ error: 'invalid_arguments' });
  });
});
