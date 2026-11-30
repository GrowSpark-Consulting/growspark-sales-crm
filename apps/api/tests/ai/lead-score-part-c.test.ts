import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLES } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { fakeAiProvider } from '../../src/modules/ai/provider/fake.js';
import { createTestTenant, createTwoTestTenants, type TestTenant } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { createAiTestLead, withoutPermissions } from '../helpers/ai.js';

/**
 * AI Day 2 UI, Part C (D124, D129, D130): per-lead batch results and the
 * `limit` option, the Lead quality report, and a temperature of 0 for scoring.
 */

async function setup() {
  const tenant = await createTestTenant();
  const app = createApp();
  return { tenant, app, admin: await signIn(app, tenant, 'admin'), staff: await signIn(app, tenant, 'staff') };
}

const lead = (tenant: TestTenant, email: string, data: Record<string, unknown> = {}) => createAiTestLead(tenant, { email, emailNormalized: email, ...data });

describe('POST /ai/leads/score-batch: per-lead results and limit', () => {
  it('returns old -> new per saved lead, in order, with name, band and method', async () => {
    const { tenant, admin } = await setup();
    const before = await lead(tenant, 'a@x.example', { aiScore: 20, aiScoreBand: 'COLD', aiScoredAt: new Date() });
    const fresh = await lead(tenant, 'b@x.example', { firstName: 'Ravi', lastName: null });
    fakeAiProvider.enqueue({ kind: 'timeout' });

    const res = await admin.post('/api/v1/ai/leads/score-batch', { leadIds: [before.id, fresh.id] });

    expect(res.status).toBe(200);
    expect(res.body.data.results).toEqual([
      { leadId: before.id, name: 'Meera Iyer', previousScore: 20, score: expect.any(Number), band: expect.any(String), method: 'RULES_ONLY' },
      { leadId: fresh.id, name: 'Ravi', previousScore: null, score: expect.any(Number), band: expect.any(String), method: 'AI' },
    ]);
    const saved = await prisma.lead.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(res.body.data.results[1].score).toBe(saved.aiScore);
  });

  it('skipped and stopped leads have no result row', async () => {
    const { tenant, admin } = await setup();
    const a = await lead(tenant, 'a@x.example');
    const archived = await lead(tenant, 'z@x.example', { archivedAt: new Date() });
    const b = await lead(tenant, 'b@x.example');
    fakeAiProvider.enqueue({ kind: 'json', value: { adjustment: 0, reasons: [{ text: 'A', impact: 'positive' }, { text: 'B', impact: 'negative' }] } }, { kind: 'busy' });
    const res = await admin.post('/api/v1/ai/leads/score-batch', { leadIds: [a.id, archived.id, b.id] });
    expect(res.body.data).toMatchObject({ scored: 1, skipped: 1, stoppedByLimit: true, remaining: 1 });
    expect(res.body.data.results.map((r: { leadId: string }) => r.leadId)).toEqual([a.id]);
  });

  it('mode "unscored" with a limit picks only that many, newest first, so the web app can step through', async () => {
    const { tenant, admin } = await setup();
    const leads = [];
    for (let i = 0; i < 3; i += 1) leads.push(await lead(tenant, `l${i}@x.example`, { createdAt: new Date(Date.now() - (3 - i) * 60_000) }));
    const first = await admin.post('/api/v1/ai/leads/score-batch', { mode: 'unscored', limit: 2 });
    expect(first.body.data.results.map((r: { leadId: string }) => r.leadId)).toEqual([leads[2]!.id, leads[1]!.id]);
    const second = await admin.post('/api/v1/ai/leads/score-batch', { mode: 'unscored', limit: 2 });
    expect(second.body.data.results.map((r: { leadId: string }) => r.leadId)).toEqual([leads[0]!.id]);
    const third = await admin.post('/api/v1/ai/leads/score-batch', { mode: 'unscored', limit: 2 });
    expect(third.body.data).toMatchObject({ scored: 0, results: [] });
  });

  it('limit must be 1-20, and only goes with mode "unscored"', async () => {
    const { admin } = await setup();
    expect((await admin.post('/api/v1/ai/leads/score-batch', { mode: 'unscored', limit: 0 })).status).toBe(422);
    expect((await admin.post('/api/v1/ai/leads/score-batch', { mode: 'unscored', limit: 21 })).status).toBe(422);
    expect((await admin.post('/api/v1/ai/leads/score-batch', { leadIds: ['00000000-0000-7000-8000-000000000000'], limit: 2 })).status).toBe(422);
  });
});

describe('Scoring asks the provider for temperature 0 (stable rescoring)', () => {
  it('the request to the provider carries temperature 0', async () => {
    const { tenant, admin } = await setup();
    const l = await lead(tenant, 't@x.example');
    await admin.post(`/api/v1/ai/leads/${l.id}/score`);
    expect(fakeAiProvider.lastCall!.temperature).toBe(0);
  });

  it('rescoring unchanged details with the same model answer gives the same score', async () => {
    const { tenant, admin } = await setup();
    const l = await lead(tenant, 's@x.example');
    const first = (await admin.post(`/api/v1/ai/leads/${l.id}/score`)).body.data.score;
    const second = (await admin.post(`/api/v1/ai/leads/${l.id}/score`)).body.data.score;
    expect(second.value).toBe(first.value);
    expect(second.rulePoints).toBe(first.rulePoints);
  });
});

describe('GET /reports/lead-quality', () => {
  const LATER = new Date(Date.now() + 60 * 60 * 1000);

  it('band mix and average score per source, scored leads only, with the unscored count', async () => {
    const { tenant, admin } = await setup();
    const website = await prisma.leadSource.create({ data: { organizationId: tenant.organization.id, name: 'Website', sortOrder: 5 } });
    await lead(tenant, 'h1@x.example', { sourceId: website.id, aiScore: 80, aiScoreBand: 'HOT', aiScoredAt: LATER });
    await lead(tenant, 'w1@x.example', { sourceId: website.id, aiScore: 55, aiScoreBand: 'WARM', aiScoredAt: LATER, priorityOverride: 'HOT', priorityOverrideReason: 'x' });
    await lead(tenant, 'c1@x.example', { aiScore: 20, aiScoreBand: 'COLD', aiScoredAt: LATER });
    await lead(tenant, 'n1@x.example');
    await lead(tenant, 'arch@x.example', { aiScore: 90, aiScoreBand: 'HOT', aiScoredAt: LATER, archivedAt: new Date() });

    const res = await admin.get('/api/v1/reports/lead-quality');

    expect(res.status).toBe(200);
    expect(res.body.data.rows).toEqual([
      { sourceId: website.id, sourceName: 'Website', scored: 2, hot: 1, warm: 1, cold: 0, averageScore: '67.5' },
      { sourceId: tenant.leadSource.id, sourceName: tenant.leadSource.name, scored: 1, hot: 0, warm: 0, cold: 1, averageScore: '20.0' },
    ]);
    expect(res.body.data.totals).toEqual({ scored: 3, hot: 1, warm: 1, cold: 1, averageScore: '51.7', unscored: 1 });
    expect(fakeAiProvider.calls).toHaveLength(0);
  });

  it('"Mine" narrows by lead owner; empty ranges give no rows and a null average', async () => {
    const { tenant, admin } = await setup();
    await lead(tenant, 'm@x.example', { aiScore: 70, aiScoreBand: 'HOT', aiScoredAt: LATER, ownerId: tenant.adminUser.id });
    await lead(tenant, 'o@x.example', { aiScore: 30, aiScoreBand: 'COLD', aiScoredAt: LATER, ownerId: tenant.staffUser.id });
    expect((await admin.get('/api/v1/reports/lead-quality?scope=mine')).body.data.totals).toMatchObject({ scored: 1, hot: 1 });
    const empty = await admin.get('/api/v1/reports/lead-quality?from=2020-01-01&to=2020-01-31');
    expect(empty.body.data.rows).toEqual([]);
    expect(empty.body.data.totals.averageScore).toBeNull();
  });

  it('needs reports:read and ai:use; organisation-scoped', async () => {
    const [a, b] = await createTwoTestTenants();
    const app = createApp();
    const staffA = await signIn(app, a, 'staff');
    await lead(b, 'x@x.example', { aiScore: 70, aiScoreBand: 'HOT', aiScoredAt: LATER });
    expect((await withoutPermissions(ROLES.STAFF, [PERMISSIONS.AI_USE], () => staffA.get('/api/v1/reports/lead-quality'))).status).toBe(403);
    expect((await withoutPermissions(ROLES.STAFF, [PERMISSIONS.REPORTS_READ], () => staffA.get('/api/v1/reports/lead-quality'))).status).toBe(403);
    expect((await staffA.get('/api/v1/reports/lead-quality')).body.data.totals.scored).toBe(0);
  });
});
