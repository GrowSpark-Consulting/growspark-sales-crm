import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLES } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { fakeAiProvider } from '../../src/modules/ai/provider/fake.js';
import { boostOpportunities, type LeadScoreFacts } from '../../src/modules/ai/leadScore/rules.js';
import { createTestTenant, createTwoTestTenants, type TestTenant } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { createAiTestLead, withoutPermissions } from '../helpers/ai.js';

/**
 * AI Day 2 UI upgrade (D122-D125): score details on GET /leads/:id, the
 * summary endpoint, quick filters, and badge data on search and Today. None of
 * these call the AI (the fake provider's call log stays empty).
 */

const DAY = 24 * 60 * 60 * 1000;
/** A scored time after the row's own updatedAt, so the fixture is not "stale". */
const LATER = new Date(Date.now() + 60 * 60 * 1000);

async function setup() {
  const tenant = await createTestTenant();
  const app = createApp();
  const admin = await signIn(app, tenant, 'admin');
  const staff = await signIn(app, tenant, 'staff');
  return { tenant, app, admin, staff };
}

const lead = (tenant: TestTenant, email: string, data: Record<string, unknown> = {}) =>
  createAiTestLead(tenant, { email, emailNormalized: email, ...data });

const activity = (tenant: TestTenant, leadId: string, data: Record<string, unknown>) =>
  prisma.activity.create({ data: { organizationId: tenant.organization.id, subject: 'x', createdById: tenant.adminUser.id, leadId, type: 'TASK', ...data } });

describe('boostOpportunities (pure)', () => {
  const NOW = new Date('2026-11-30T12:00:00Z');
  const base: LeadScoreFacts = {
    hasEmail: true, hasPhone: false, hasJobTitle: true, hasCompanyName: true, hasWebsiteOrIndustry: false,
    hasBudgetOrTimeline: false, enquiryChars: 80, sourceName: 'Website', status: 'NEW', lastActivityAt: null, hasCompletedCallOrMeeting: false,
  };

  it('lists what is missing with the rule points it would add, biggest first', () => {
    const items = boostOpportunities(base, NOW);
    expect(items.map((i) => [i.key, i.points, i.action])).toEqual([
      ['recentActivity', 15, 'LOG_ACTIVITY'],
      ['notes', 10, 'EDIT'],
      ['callOrMeeting', 10, 'LOG_CALL'],
      ['qualify', 7, 'QUALIFY'],
      ['phone', 5, 'EDIT'],
      ['websiteOrIndustry', 5, 'EDIT'],
      ['budgetOrTimeline', 5, 'EDIT'],
    ]);
  });

  it('recent activity within 30 days only offers the difference to the 7-day points', () => {
    const items = boostOpportunities({ ...base, lastActivityAt: new Date(NOW.getTime() - 10 * DAY) }, NOW);
    expect(items.find((i) => i.key === 'recentActivity')?.points).toBe(7);
  });

  it('a complete, qualified, engaged lead has nothing to boost; Unqualified and Converted never get a list', () => {
    const full: LeadScoreFacts = { ...base, hasPhone: true, hasWebsiteOrIndustry: true, hasBudgetOrTimeline: true, enquiryChars: 300, status: 'QUALIFIED', lastActivityAt: NOW, hasCompletedCallOrMeeting: true };
    expect(boostOpportunities(full, NOW)).toEqual([]);
    expect(boostOpportunities({ ...base, status: 'UNQUALIFIED' }, NOW)).toEqual([]);
    expect(boostOpportunities({ ...base, status: 'CONVERTED' }, NOW)).toEqual([]);
  });
});

describe('GET /leads/:id: scoreDetails', () => {
  it('returns the six factors from the current details, the last activity date and the boost list, without calling AI', async () => {
    const { tenant, admin } = await setup();
    const l = await lead(tenant, 'd@x.example');
    const done = new Date(Date.now() - 2 * DAY);
    await activity(tenant, l.id, { type: 'CALL', status: 'DONE', completedAt: done });

    const res = await admin.get(`/api/v1/leads/${l.id}`);

    const details = res.body.data.scoreDetails;
    expect(details.factors.map((f: { signal: string }) => f.signal)).toEqual(['contact', 'company', 'enquiry', 'source', 'engagement', 'status']);
    expect(details.factors[0]).toEqual({ signal: 'contact', label: 'Contact details', points: 15, max: 15 });
    expect(details.factors[4]).toMatchObject({ signal: 'engagement', points: 25, max: 25 });
    expect(details.rulePointsNow).toBe(details.factors.reduce((sum: number, f: { points: number }) => sum + f.points, 0));
    expect(new Date(details.lastActivityAt).getTime()).toBeGreaterThanOrEqual(done.getTime());
    expect(details.boost.map((b: { key: string }) => b.key)).not.toContain('callOrMeeting');
    expect(details.boost.map((b: { key: string }) => b.key)).toContain('budgetOrTimeline');
    expect(fakeAiProvider.calls).toHaveLength(0);
  });

  it('list rows do not carry scoreDetails (it costs queries per lead)', async () => {
    const { tenant, admin } = await setup();
    await lead(tenant, 'l@x.example');
    expect((await admin.get('/api/v1/leads')).body.data[0].scoreDetails).toBeUndefined();
  });
});

describe('Leads list quick filters', () => {
  const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((row) => row.id).sort();
  const hot = { aiScore: 80, aiScoreBand: 'HOT', aiScoredAt: new Date(Date.now() - DAY) };

  it('NEEDS_ATTENTION: Hot (effective) with no open task/call/meeting, or an overdue one', async () => {
    const { tenant, admin } = await setup();
    const none = await lead(tenant, 'none@x.example', hot);
    const overdue = await lead(tenant, 'od@x.example', hot);
    await activity(tenant, overdue.id, { status: 'OPEN', dueAt: new Date(Date.now() - 3 * DAY) });
    const planned = await lead(tenant, 'ok@x.example', hot);
    await activity(tenant, planned.id, { status: 'OPEN', dueAt: new Date(Date.now() + 3 * DAY) });
    const overriddenHot = await lead(tenant, 'oh@x.example', { priorityOverride: 'HOT', priorityOverrideReason: 'x' });
    await lead(tenant, 'warm@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: new Date() });

    expect(ids(await admin.get('/api/v1/leads?quick=NEEDS_ATTENTION'))).toEqual([none.id, overdue.id, overriddenHot.id].sort());
    expect(planned).toBeTruthy();
  });

  it('GOING_COLD: Hot or Warm with no activity created or completed in the last 7 days', async () => {
    const { tenant, admin } = await setup();
    const quiet = await lead(tenant, 'q@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: new Date() });
    await activity(tenant, quiet.id, { createdAt: new Date(Date.now() - 10 * DAY) });
    const busy = await lead(tenant, 'b@x.example', hot);
    await activity(tenant, busy.id, { createdAt: new Date(Date.now() - 2 * DAY) });
    await lead(tenant, 'c@x.example', { aiScore: 20, aiScoreBand: 'COLD', aiScoredAt: new Date() });
    await lead(tenant, 'u@x.example');

    expect(ids(await admin.get('/api/v1/leads?quick=GOING_COLD'))).toEqual([quiet.id]);
  });

  it('STALE_SCORE: the lead or one of its activities changed after scoring', async () => {
    const { tenant, admin } = await setup();
    const scoredAt = new Date(Date.now() - DAY);
    const fresh = await lead(tenant, 'f@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: new Date(Date.now() + 1000) });
    const edited = await lead(tenant, 'e@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: scoredAt });
    const withActivity = await lead(tenant, 'a@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: new Date(Date.now() + 1000) });
    await prisma.activity.create({
      data: { organizationId: tenant.organization.id, subject: 'x', createdById: tenant.adminUser.id, leadId: withActivity.id, type: 'NOTE', updatedAt: new Date(Date.now() + 60_000) },
    });
    await lead(tenant, 'n@x.example');

    expect(ids(await admin.get('/api/v1/leads?quick=STALE_SCORE'))).toEqual([edited.id, withActivity.id].sort());
    expect(fresh).toBeTruthy();
  });

  it('an unknown quick filter is a 422; quick filters never leak other organisations', async () => {
    const [a, b] = await createTwoTestTenants();
    const app = createApp();
    const adminA = await signIn(app, a, 'admin');
    await lead(b, 'other@x.example', { aiScore: 50, aiScoreBand: 'HOT', aiScoredAt: new Date(Date.now() - DAY), updatedAt: new Date() });
    expect((await adminA.get('/api/v1/leads?quick=WHATEVER')).status).toBe(422);
    for (const quick of ['NEEDS_ATTENTION', 'GOING_COLD', 'STALE_SCORE']) {
      expect((await adminA.get(`/api/v1/leads?quick=${quick}`)).body.data).toEqual([]);
    }
  });
});

describe('GET /ai/leads/summary', () => {
  it('counts effective bands for the current filters (ignoring the band filter), quick filters and unscored leads', async () => {
    const { tenant, admin } = await setup();
    await lead(tenant, 'h@x.example', { aiScore: 80, aiScoreBand: 'HOT', aiScoredAt: LATER });
    await lead(tenant, 'w@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: LATER });
    await lead(tenant, 'o@x.example', { aiScore: 90, aiScoreBand: 'HOT', aiScoredAt: LATER, priorityOverride: 'COLD', priorityOverrideReason: 'x' });
    await lead(tenant, 'n1@x.example');
    await lead(tenant, 'n2@x.example', { status: 'UNQUALIFIED' });

    const res = await admin.get('/api/v1/ai/leads/summary?priorityBand=HOT');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      bands: { HOT: 1, WARM: 1, COLD: 1, UNSCORED: 2, CONVERTED: 0 },
      total: 5,
      quick: { NEEDS_ATTENTION: 1, GOING_COLD: 2, STALE_SCORE: 0 },
      // D132: open (Unqualified included), not archived, no score and no priority: n1 and n2, the same leads as UNSCORED.
      unscoredToScore: 2,
    });
    expect(fakeAiProvider.calls).toHaveLength(0);
    expect(await prisma.aiUsageLog.count()).toBe(0);
  });

  it('respects the other list filters (status) and needs ai:use and leads:read', async () => {
    const { tenant, admin, staff } = await setup();
    await lead(tenant, 'h@x.example', { aiScore: 80, aiScoreBand: 'HOT', aiScoredAt: LATER, status: 'QUALIFIED' });
    await lead(tenant, 'w@x.example', { aiScore: 50, aiScoreBand: 'WARM', aiScoredAt: LATER });
    expect((await admin.get('/api/v1/ai/leads/summary?status=QUALIFIED')).body.data.bands).toEqual({ HOT: 1, WARM: 0, COLD: 0, UNSCORED: 0, CONVERTED: 0 });
    expect((await withoutPermissions(ROLES.STAFF, [PERMISSIONS.AI_USE], () => staff.get('/api/v1/ai/leads/summary'))).status).toBe(403);
    expect((await withoutPermissions(ROLES.STAFF, [PERMISSIONS.LEADS_READ], () => staff.get('/api/v1/ai/leads/summary'))).status).toBe(403);
  });

  it('is organisation-scoped', async () => {
    const [a, b] = await createTwoTestTenants();
    const app = createApp();
    const adminA = await signIn(app, a, 'admin');
    await lead(b, 'h@x.example', { aiScore: 80, aiScoreBand: 'HOT', aiScoredAt: LATER });
    const res = await adminA.get('/api/v1/ai/leads/summary');
    expect(res.body.data.total).toBe(0);
    expect(res.body.data.unscoredToScore).toBe(0);
  });
});

describe('Badge data rides along on search and Today (no extra request)', () => {
  it('search lead results carry the effective band, score, override flag and top two reasons', async () => {
    const { tenant, admin } = await setup();
    const reasons = [
      { text: 'One', impact: 'positive' },
      { text: 'Two', impact: 'negative' },
      { text: 'Three', impact: 'positive' },
    ];
    await lead(tenant, 'zz@x.example', { firstName: 'Zubin', aiScore: 72, aiScoreBand: 'HOT', aiScoredAt: new Date(), aiScoreReasons: reasons, priorityOverride: 'WARM', priorityOverrideReason: 'x' });
    const res = await admin.get('/api/v1/search?q=Zubin');
    const result = res.body.data.groups.find((g: { type: string }) => g.type === 'lead').results[0];
    expect(result.score).toEqual({ value: 72, band: 'WARM', scoreBand: 'HOT', overridden: true, reasons: reasons.slice(0, 2) });
  });

  it("Today's new leads carry the same badge data", async () => {
    const { tenant, admin } = await setup();
    await lead(tenant, 't@x.example', { aiScore: 45, aiScoreBand: 'WARM', aiScoredAt: new Date(), ownerId: tenant.adminUser.id });
    const res = await admin.get('/api/v1/today?scope=all');
    expect(res.body.data.newLeads.items[0].score).toMatchObject({ value: 45, band: 'WARM', overridden: false });
  });
});
