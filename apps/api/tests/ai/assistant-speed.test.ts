import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASSISTANT_FALLBACK_LEAD, ASSISTANT_MAX_CALLS_PER_QUESTION, PERMISSIONS, ROLES } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { logger } from '../../src/logger.js';
import { setAiConfigOverride } from '../../src/modules/ai/config.js';
import { AiError } from '../../src/modules/ai/errors.js';
import { fakeAiProvider } from '../../src/modules/ai/provider/fake.js';
import type { AiChatMessage } from '../../src/modules/ai/provider/types.js';
import { assistantRetry, retryFits } from '../../src/modules/ai/assistant/assistant.service.js';
import { classifyAiFailure, fallbackReasonFor } from '../../src/modules/ai/assistant/timing.js';
import { findTool, periodWords } from '../../src/modules/ai/assistant/tools.js';
import { createTestTenant } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { withoutPermissions } from '../helpers/ai.js';
import { createCompany, createDeal } from '../helpers/assistant.js';

/**
 * D185 (speed: timing logs, lowest thinking, parallel lookups, one retry) and
 * D186 (fallback wording per failure, no empty displays, plain empty answers).
 * The fake provider plays the model; no test reaches Gemini.
 */

const URL = '/api/v1/ai/assistant';
const ask = (question: string) => ({ messages: [{ role: 'user', content: question }] });

async function setup() {
  const tenant = await createTestTenant();
  const app = createApp();
  return { tenant, app, admin: await signIn(app, tenant, 'admin'), staff: await signIn(app, tenant, 'staff') };
}

function toolResults(messages: AiChatMessage[] | undefined) {
  return (messages ?? []).filter((message): message is Extract<AiChatMessage, { role: 'tool' }> => message.role === 'tool');
}

/** The timing entries logged while `run` ran. */
async function captureTiming<T>(run: () => Promise<T>): Promise<{ result: T; entries: Record<string, unknown>[] }> {
  const spy = vi.spyOn(logger, 'info');
  try {
    const result = await run();
    const entries = spy.mock.calls
      .map((call) => call[0] as unknown)
      .filter((arg): arg is { assistantTiming: Record<string, unknown> } => typeof arg === 'object' && arg !== null && 'assistantTiming' in arg)
      .map((arg) => arg.assistantTiming);
    return { result, entries };
  } finally {
    spy.mockRestore();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('assistant timing log (D185)', () => {
  it('one info line per request with every timing field, and no question, answer or record data', async () => {
    const { tenant, admin } = await setup();
    const company = await createCompany(tenant, 'Zebracorn Industries');
    await createDeal(tenant, { name: 'Zebracorn secret rollout', companyId: company.id });
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'c1', name: 'list_deals', args: { status: 'open' } }] },
      { kind: 'text', text: 'Your answer mentions Zebracorn secret rollout.' },
    );

    const { result: res, entries } = await captureTiming(() => admin.post(URL, ask('Which pineapple deals are open?')));

    expect(res.status).toBe(200);
    expect(entries).toHaveLength(1);
    const entry = entries[0]!;
    expect(entry).toMatchObject({
      outcome: 'answered',
      providerCalls: 2,
      toolRounds: 1,
      toolCalls: 1,
      retries: 0,
      tokens: { input: 22, output: 44, thinking: null },
      failure: null,
      httpStatus: null,
    });
    for (const key of ['totalMs', 'providerMs', 'toolMs']) expect(typeof entry[key], key).toBe('number');
    const calls = entry.calls as Record<string, unknown>[];
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ round: 0, attempt: 1, ok: true, inputTokens: 11, outputTokens: 22 });
    expect(typeof calls[0]!.ms).toBe('number');
    expect(typeof calls[0]!.providerMs).toBe('number');
    expect(entry.tools).toEqual([{ round: 1, tool: 'list_deals', ms: expect.any(Number), outcome: 'ok' }]);

    const json = JSON.stringify(entry);
    for (const content of ['pineapple', 'Zebracorn', 'secret', 'Your answer', 'status', 'open']) expect(json).not.toContain(content);
  });

  it('a failed call logs its failure class and HTTP status; a made-up tool name is logged as "unknown"', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue({ kind: 'tool_calls', calls: [{ name: 'leak_everything_about_pineapples', args: {} }] }, { kind: 'busy' });
    const { result: res, entries } = await captureTiming(() => admin.post(URL, ask('hello')));
    // Nothing was found, so the 429 is the normal error.
    expect(res.status).toBe(429);
    expect(entries[0]).toMatchObject({ outcome: 'error', failure: 'quota', httpStatus: 429, providerCalls: 2, retries: 0 });
    expect(entries[0]!.tools).toEqual([{ round: 1, tool: 'unknown', ms: expect.any(Number), outcome: 'unknown_tool' }]);
    expect((entries[0]!.calls as Record<string, unknown>[])[1]).toMatchObject({ ok: false, failure: 'quota', httpStatus: 429 });
    expect(JSON.stringify(entries[0])).not.toContain('pineapples');
  });

  it('classifies every failure: timeout, 429 quota, 503 overloaded, our own limits, bad output, other', () => {
    expect(classifyAiFailure(new AiError('AI_TIMEOUT'))).toEqual({ failure: 'timeout', httpStatus: null });
    expect(classifyAiFailure(new AiError('AI_TIMEOUT', 504))).toEqual({ failure: 'timeout', httpStatus: 504 });
    expect(classifyAiFailure(new AiError('AI_PROVIDER_BUSY', 429))).toEqual({ failure: 'quota', httpStatus: 429 });
    expect(classifyAiFailure(new AiError('AI_PROVIDER_BUSY', 'RESOURCE_EXHAUSTED'))).toEqual({ failure: 'quota', httpStatus: 429 });
    expect(classifyAiFailure(new AiError('AI_PROVIDER_ERROR', 503))).toEqual({ failure: 'overloaded', httpStatus: 503 });
    expect(classifyAiFailure(new AiError('AI_PROVIDER_ERROR', 'UNAVAILABLE'))).toEqual({ failure: 'overloaded', httpStatus: 503 });
    expect(classifyAiFailure(new AiError('AI_PROVIDER_ERROR', 500))).toEqual({ failure: 'other', httpStatus: 500 });
    expect(classifyAiFailure(new AiError('AI_ORG_BUSY'))).toEqual({ failure: 'org_busy', httpStatus: null });
    expect(classifyAiFailure(new AiError('AI_RATE_LIMITED'))).toEqual({ failure: 'rate_limited', httpStatus: null });
    expect(classifyAiFailure(new AiError('AI_BAD_OUTPUT'))).toEqual({ failure: 'bad_output', httpStatus: null });
    expect(classifyAiFailure(new Error('boom'))).toEqual({ failure: 'other', httpStatus: null });
  });
});

describe('lowest thinking for the assistant (D185)', () => {
  it('every assistant call asks for the lowest thinking level; draft calls are unchanged', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue({ kind: 'tool_calls', calls: [{ name: 'pipeline_summary', args: {} }] }, { kind: 'text', text: 'Done.' });
    await admin.post(URL, ask('Pipeline?'));
    expect(fakeAiProvider.calls.map((call) => call.thinking)).toEqual(['lowest', 'lowest']);
  });
});

describe('parallel lookups in one round (D185)', () => {
  it('the calls of one round run at the same time, results go back in the model\'s order', async () => {
    const { admin } = await setup();
    const tool = findTool('pipeline_summary')!;
    let started = 0;
    let release!: () => void;
    const bothStarted = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(tool, 'run').mockImplementation(async () => {
      started += 1;
      const mine = started;
      if (started === 2) release();
      // Run one after the other, the first would wait here for a second that never starts.
      await Promise.race([bothStarted, new Promise((_resolve, reject) => setTimeout(() => reject(new Error('ran one at a time')), 2000))]);
      return { data: { order: mine }, links: [], summary: `Lookup ${mine}.` };
    });
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ id: 'a', name: 'pipeline_summary', args: {} }, { id: 'b', name: 'pipeline_summary', args: {} }] },
      { kind: 'text', text: 'Both done.' },
    );

    const res = await admin.post(URL, ask('Pipeline twice?'));

    expect(res.status).toBe(200);
    expect(res.body.data.reply).toBe('Both done.');
    const results = toolResults(fakeAiProvider.lastCall!.messages);
    expect(results.map((result) => result.callId)).toEqual(['a', 'b']);
    expect(results.map((result) => (result.result as { error?: string }).error ?? 'ok')).toEqual(['ok', 'ok']);
    expect(fakeAiProvider.calls).toHaveLength(2);
  });

  it('each parallel call keeps its own permission check', async () => {
    const { staff } = await setup();
    fakeAiProvider.enqueue(
      {
        kind: 'tool_calls',
        calls: [
          { id: 'd', name: 'list_deals', args: {} },
          { id: 't', name: 'list_tasks', args: { when: 'overdue' } },
          { id: 'r', name: 'revenue_summary', args: {} },
        ],
      },
      { kind: 'text', text: 'Here is what I could check.' },
    );
    const res = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.DEALS_READ], () => staff.post(URL, ask('Deals, tasks and revenue?')));
    expect(res.status).toBe(200);
    const results = toolResults(fakeAiProvider.lastCall!.messages);
    expect(results.map((result) => [result.callId, (result.result as { error?: string }).error ?? 'ok'])).toEqual([
      ['d', 'not_allowed'],
      ['t', 'ok'],
      ['r', 'ok'],
    ]);
    expect(res.body.data.toolsUsed).toEqual(['list_tasks', 'revenue_summary']);
  });

  it('several calls per round still stop at 4 rounds, then one forced answer', async () => {
    const { admin } = await setup();
    const round = {
      kind: 'tool_calls' as const,
      calls: [
        { name: 'pipeline_summary', args: {} },
        { name: 'list_tasks', args: {} },
      ],
    };
    fakeAiProvider.enqueue(round, round, round, round, { kind: 'text', text: 'Enough.' });
    const { result: res, entries } = await captureTiming(() => admin.post(URL, ask('Everything?')));
    expect(res.body.data.reply).toBe('Enough.');
    expect(fakeAiProvider.calls.map((call) => call.toolChoice?.mode)).toEqual(['AUTO', 'AUTO', 'AUTO', 'AUTO', 'NONE']);
    expect(entries[0]).toMatchObject({ toolRounds: 4, toolCalls: 8, providerCalls: 5 });
  });
});

describe('one retry for a 503 or a timeout, never a 429 (D185)', () => {
  it('a 503 is retried once and the answer arrives', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue({ kind: 'overloaded' }, { kind: 'text', text: 'Hello again.' });
    const { result: res, entries } = await captureTiming(() => admin.post(URL, ask('hi')));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ reply: 'Hello again.', fallback: false, fallbackReason: null });
    expect(fakeAiProvider.calls).toHaveLength(2);
    expect(entries[0]).toMatchObject({ outcome: 'answered', retries: 1, providerCalls: 2 });
    expect((entries[0]!.calls as Record<string, unknown>[]).map((call) => [call.attempt, call.ok, call.failure ?? null])).toEqual([
      [1, false, 'overloaded'],
      [2, true, null],
    ]);
    // Both calls are counted in the usage log, like any other call.
    expect(await prisma.aiUsageLog.count({ where: { feature: 'ASSISTANT', status: 'ERROR' } })).toBe(1);
    expect(await prisma.aiUsageLog.count({ where: { feature: 'ASSISTANT', status: 'OK' } })).toBe(1);
  });

  it('a timeout is retried once', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue({ kind: 'timeout' }, { kind: 'text', text: 'Made it.' });
    const res = await admin.post(URL, ask('hi'));
    expect(res.body.data.reply).toBe('Made it.');
    expect(fakeAiProvider.calls).toHaveLength(2);
  });

  it('only once per question: a second 503 is the normal error', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue({ kind: 'overloaded' }, { kind: 'overloaded' }, { kind: 'text', text: 'never reached' });
    const res = await admin.post(URL, ask('hi'));
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('AI_PROVIDER_ERROR');
    expect(fakeAiProvider.calls).toHaveLength(2);
  });

  it('a 429 quota error is never retried', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue({ kind: 'busy' }, { kind: 'text', text: 'never reached' });
    const res = await admin.post(URL, ask('hi'));
    expect(res.status).toBe(429);
    expect(fakeAiProvider.calls).toHaveLength(1);
  });

  it('a 500 is not retried', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue({ kind: 'error' }, { kind: 'text', text: 'never reached' });
    const res = await admin.post(URL, ask('hi'));
    expect(res.status).toBe(502);
    expect(fakeAiProvider.calls).toHaveLength(1);
  });

  it('no retry when it would not fit in the question\'s time budget', async () => {
    const { admin } = await setup();
    setAiConfigOverride({ timeoutMs: 100 });
    assistantRetry.retryDelayMs = 1_000; // pause + one more call > 5 x 100 ms
    fakeAiProvider.enqueue({ kind: 'overloaded' }, { kind: 'text', text: 'never reached' });
    const res = await admin.post(URL, ask('hi'));
    expect(res.status).toBe(502);
    expect(fakeAiProvider.calls).toHaveLength(1);
  });

  it('retryFits: the time so far, the pause and one more full call must fit in the worst case of the question', () => {
    const timeout = 20_000;
    const budget = timeout * ASSISTANT_MAX_CALLS_PER_QUESTION;
    expect(retryFits(0, timeout, 800)).toBe(true);
    expect(retryFits(budget - timeout - 800, timeout, 800)).toBe(true);
    expect(retryFits(budget - timeout - 799, timeout, 800)).toBe(false);
  });
});

describe('fallback wording per failure class (D186)', () => {
  async function fallbackFor(...failures: Parameters<typeof fakeAiProvider.enqueue>) {
    const { tenant, admin } = await setup();
    const company = await createCompany(tenant, 'Acme');
    await createDeal(tenant, { name: 'Acme rollout', companyId: company.id });
    fakeAiProvider.enqueue({ kind: 'tool_calls', calls: [{ name: 'list_deals', args: {} }] }, ...failures);
    const res = await admin.post(URL, ask('Deals?'));
    expect(res.status).toBe(200);
    expect(res.body.data.fallback).toBe(true);
    return res.body.data as { reply: string; fallbackReason: string };
  }

  it('503 twice: "the AI service was busy"', async () => {
    const data = await fallbackFor({ kind: 'overloaded' }, { kind: 'overloaded' });
    expect(data.fallbackReason).toBe('busy');
    expect(data.reply.startsWith(ASSISTANT_FALLBACK_LEAD.busy)).toBe(true);
    expect(data.reply).toContain('I could not finish that one, the AI service was busy. Here is what I found:');
  });

  it('timeout twice: "took too long"', async () => {
    const data = await fallbackFor({ kind: 'timeout' }, { kind: 'timeout' });
    expect(data.fallbackReason).toBe('slow');
    expect(data.reply.startsWith(ASSISTANT_FALLBACK_LEAD.slow)).toBe(true);
  });

  it('a 429: "reached its usage limit", with no retry', async () => {
    const data = await fallbackFor({ kind: 'busy' });
    expect(data.fallbackReason).toBe('limit');
    expect(data.reply.startsWith(ASSISTANT_FALLBACK_LEAD.limit)).toBe(true);
    expect(fakeAiProvider.calls).toHaveLength(2);
  });

  it('a 500: "had a problem"', async () => {
    const data = await fallbackFor({ kind: 'error' });
    expect(data.fallbackReason).toBe('error');
    expect(data.reply.startsWith(ASSISTANT_FALLBACK_LEAD.error)).toBe(true);
  });

  it('maps every class to a reason', () => {
    expect(fallbackReasonFor('overloaded')).toBe('busy');
    expect(fallbackReasonFor('org_busy')).toBe('busy');
    expect(fallbackReasonFor('timeout')).toBe('slow');
    expect(fallbackReasonFor('quota')).toBe('limit');
    expect(fallbackReasonFor('rate_limited')).toBe('limit');
    expect(fallbackReasonFor('bad_output')).toBe('error');
    expect(fallbackReasonFor('other')).toBe('error');
    expect(fallbackReasonFor(null)).toBe('error');
  });
});

describe('empty results (D186)', () => {
  it('"Which deals close this month?" with none: no empty table, and the plain answer in the fallback', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ name: 'list_deals', args: { status: 'open', close_period: 'this_month' } }] },
      { kind: 'overloaded' },
      { kind: 'overloaded' },
    );
    const res = await admin.post(URL, ask('Which deals close this month?'));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ fallback: true, fallbackReason: 'busy', block: null });
    expect(res.body.data.reply).toBe(`${ASSISTANT_FALLBACK_LEAD.busy}\n- No open deals are expected to close this month.`);
    expect(res.body.data.reply).not.toContain('₹');
    // The model is not offered an empty display either, and reads the same plain sentence.
    const [result] = toolResults(fakeAiProvider.calls[1]!.messages);
    expect(result!.result).not.toHaveProperty('display');
    expect((result!.result as { count_text: string }).count_text).toBe('No open deals are expected to close this month.');
  });

  it('a model that picks a display anyway gets none when the table would be empty', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue(
      { kind: 'tool_calls', calls: [{ name: 'list_deals', args: {} }] },
      { kind: 'text', text: 'No open deals.\n<answer_meta>{"show":"b1","follow_ups":[]}</answer_meta>' },
    );
    const res = await admin.post(URL, ask('Open deals?'));
    expect(res.body.data).toMatchObject({ reply: 'No open deals.', block: null });
  });

  it('plain sentences for other empty lookups', async () => {
    const { admin } = await setup();
    fakeAiProvider.enqueue(
      {
        kind: 'tool_calls',
        calls: [
          { name: 'list_deals', args: { owner: 'me', closing_within_days: 14 } },
          { name: 'list_deals', args: { status: 'won', close_period: 'last_month' } },
          { name: 'list_tasks', args: { when: 'overdue' } },
          { name: 'list_tasks', args: { when: 'today', assignee: 'anyone' } },
          { name: 'list_leads', args: { priority_band: ['hot'] } },
        ],
      },
      { kind: 'error' },
    );
    const res = await admin.post(URL, ask('Anything?'));
    expect(res.body.data.reply.split('\n').slice(1)).toEqual([
      '- No open deals of yours are expected to close in the next 14 days.',
      '- No won deals with an expected close date last month.',
      '- You have no overdue tasks.',
      '- Nothing is due today.',
      '- No leads match what was asked.',
    ]);
  });

  it('periodWords', () => {
    expect(periodWords('this_month')).toBe('this month');
    expect(periodWords('next_30_days')).toBe('in the next 30 days');
    expect(periodWords('last_7_days')).toBe('in the last 7 days');
    expect(periodWords('today')).toBe('today');
  });
});
