import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { createTestTenant, type TestTenant } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { createAiTestLead } from '../helpers/ai.js';

/**
 * D132: one rule for "Not scored". Every open lead (New, Contacted, Qualified,
 * Unqualified) that is not archived and has no score and no priority can be
 * scored. The "Not scored" chip and donut segment, the "Score N unscored
 * leads" count, the `priorityBand=UNSCORED` filter and the batch "unscored"
 * mode must all agree. Converted leads get their own count; archived leads
 * are in none of them. Fake provider only.
 */

const BATCH_URL = '/api/v1/ai/leads/score-batch';
const SUMMARY_URL = '/api/v1/ai/leads/summary';
const DAY = 24 * 60 * 60 * 1000;
/** A scored time after the row's own updatedAt, so the fixture is not stale. */
const LATER = new Date(Date.now() + 60 * 60 * 1000);

async function setup() {
  const tenant = await createTestTenant();
  const app = createApp();
  return { tenant, admin: await signIn(app, tenant, 'admin') };
}

const lead = (tenant: TestTenant, email: string, data: Record<string, unknown> = {}) => createAiTestLead(tenant, { email, emailNormalized: email, ...data });
const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((row) => row.id).sort();

/**
 * The reported example: 10 leads, 3 converted (never scored), 3 scored, and 4
 * open and unscored (a New lead named "=1+1", an Unqualified lead and two
 * Qualified leads), plus one archived unscored lead that must not count.
 */
async function seedReportedExample(tenant: TestTenant) {
  const converted = { status: 'CONVERTED', convertedAt: new Date() };
  await lead(tenant, 'c1@x.example', converted);
  await lead(tenant, 'c2@x.example', converted);
  await lead(tenant, 'c3@x.example', converted);
  await lead(tenant, 'hot@x.example', { aiScore: 80, aiScoreBand: 'HOT', aiScoredAt: LATER });
  await lead(tenant, 'warm@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: LATER, status: 'CONTACTED' });
  await lead(tenant, 'cold@x.example', { aiScore: 20, aiScoreBand: 'COLD', aiScoredAt: LATER });
  const open = [
    await lead(tenant, 'formula@x.example', { firstName: '=1+1', lastName: null, status: 'NEW' }),
    await lead(tenant, 'unq@x.example', { status: 'UNQUALIFIED' }),
    await lead(tenant, 'q1@x.example', { status: 'QUALIFIED' }),
    await lead(tenant, 'q2@x.example', { status: 'QUALIFIED' }),
  ];
  await lead(tenant, 'archived@x.example', { archivedAt: new Date() });
  return { openUnscoredIds: open.map((row) => row.id).sort() };
}

describe('"Not scored": count, button, filter and batch agree (D132)', () => {
  it('the reported 10-lead example: Not scored 4, Converted 3, Score 4 unscored leads, and the filter lists the same 4', async () => {
    const { tenant, admin } = await setup();
    const { openUnscoredIds } = await seedReportedExample(tenant);

    const summary = (await admin.get(SUMMARY_URL)).body.data;

    expect(summary.bands).toEqual({ HOT: 1, WARM: 1, COLD: 1, UNSCORED: 4, CONVERTED: 3 });
    expect(summary.total).toBe(10);
    expect(summary.unscoredToScore).toBe(4);
    expect(ids(await admin.get('/api/v1/leads?priorityBand=UNSCORED'))).toEqual(openUnscoredIds);
  });

  it('batch "unscored" scores exactly those 4 (Unqualified and "=1+1" included, converted and archived never), then nothing is left', async () => {
    const { tenant, admin } = await setup();
    const { openUnscoredIds } = await seedReportedExample(tenant);
    const before = await prisma.lead.findMany({ where: { aiScoredAt: { not: null } }, select: { id: true } });

    const res = await admin.post(BATCH_URL, { mode: 'unscored' });

    expect(res.body.data).toMatchObject({ scored: 4, skipped: 0, stoppedByLimit: false, remaining: 0 });
    expect(res.body.data.results.map((r: { leadId: string }) => r.leadId).sort()).toEqual(openUnscoredIds);
    const scoredNow = (await prisma.lead.findMany({ where: { aiScoredAt: { not: null } }, select: { id: true } })).map((row) => row.id).sort();
    expect(scoredNow).toEqual([...before.map((row) => row.id), ...openUnscoredIds].sort());
    const unqualified = await prisma.lead.findFirstOrThrow({ where: { emailNormalized: 'unq@x.example' } });
    expect(unqualified.aiScoreBand).toBe('COLD');

    const after = (await admin.get(SUMMARY_URL)).body.data;
    expect(after.bands.UNSCORED).toBe(0);
    expect(after.bands.CONVERTED).toBe(3);
    expect(after.unscoredToScore).toBe(0);
    expect((await admin.post(BATCH_URL, { mode: 'unscored' })).body.data).toMatchObject({ scored: 0, skipped: 0 });
  });

  it('stepping with limit (as the dialog does) reaches the same total as the button count', async () => {
    const { tenant, admin } = await setup();
    await seedReportedExample(tenant);
    const count = (await admin.get(SUMMARY_URL)).body.data.unscoredToScore;

    let total = 0;
    for (;;) {
      const step = (await admin.post(BATCH_URL, { mode: 'unscored', limit: 3 })).body.data;
      if (step.scored + step.skipped === 0) break;
      total += step.scored + step.skipped;
    }

    expect(total).toBe(count);
  });

  it('a lead with a priority set but no score is not "Not scored", and the batch leaves it alone', async () => {
    const { tenant, admin } = await setup();
    const overrideOnly = await lead(tenant, 'oo@x.example', { priorityOverride: 'WARM', priorityOverrideReason: 'Met at event' });
    const plain = await lead(tenant, 'p@x.example');

    const summary = (await admin.get(SUMMARY_URL)).body.data;
    expect(summary.bands).toMatchObject({ WARM: 1, UNSCORED: 1 });
    expect(summary.unscoredToScore).toBe(1);

    const res = await admin.post(BATCH_URL, { mode: 'unscored' });
    expect(res.body.data.results.map((r: { leadId: string }) => r.leadId)).toEqual([plain.id]);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: overrideOnly.id } })).aiScoredAt).toBeNull();
  });

  it('archived view: archived leads are never "Not scored"', async () => {
    const { tenant, admin } = await setup();
    await lead(tenant, 'a1@x.example', { archivedAt: new Date() });
    await lead(tenant, 'a2@x.example', { archivedAt: new Date(), status: 'UNQUALIFIED' });

    expect((await admin.get(`${SUMMARY_URL}?archived=true`)).body.data.bands.UNSCORED).toBe(0);
    expect((await admin.get('/api/v1/leads?archived=true&priorityBand=UNSCORED')).body.data).toEqual([]);
    expect((await admin.get(SUMMARY_URL)).body.data.unscoredToScore).toBe(0);
  });
});

describe('List rows carry scoreStale (D132, for the bulk Score with AI dialog)', () => {
  it('false when unscored or unchanged; true when the lead or one of its activities changed after scoring', async () => {
    const { tenant, admin } = await setup();
    const unscored = await lead(tenant, 'u@x.example');
    const fresh = await lead(tenant, 'f@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: LATER });
    const edited = await lead(tenant, 'e@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: new Date(Date.now() - DAY) });
    const withActivity = await lead(tenant, 'a@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: LATER });
    await prisma.activity.create({
      data: {
        organizationId: tenant.organization.id,
        subject: 'x',
        createdById: tenant.adminUser.id,
        leadId: withActivity.id,
        type: 'NOTE',
        updatedAt: new Date(LATER.getTime() + 60_000),
      },
    });

    const rows: { id: string; scoreStale: boolean }[] = (await admin.get('/api/v1/leads')).body.data;
    const staleById = Object.fromEntries(rows.map((row) => [row.id, row.scoreStale]));

    expect(staleById).toEqual({ [unscored.id]: false, [fresh.id]: false, [edited.id]: true, [withActivity.id]: true });
  });
});
