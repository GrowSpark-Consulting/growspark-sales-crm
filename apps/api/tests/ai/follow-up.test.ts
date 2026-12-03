import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { PERMISSIONS, ROLES } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { setAiConfigOverride } from '../../src/modules/ai/config.js';
import { fakeAiProvider, FAKE_MODEL } from '../../src/modules/ai/provider/fake.js';
import { createTestTenant, createTwoTestTenants } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { createAiTestDeal, createAiTestLead, withoutPermissions } from '../helpers/ai.js';

const URL = '/api/v1/ai/follow-up';

async function setup() {
  const tenant = await createTestTenant();
  const app = createApp();
  const admin = await signIn(app, tenant, 'admin');
  const staff = await signIn(app, tenant, 'staff');
  return { tenant, app, admin, staff };
}

const leadBody = (id: string, extra: object = {}) => ({ recordType: 'lead', recordId: id, purpose: 'FIRST_REPLY', tone: 'PROFESSIONAL', ...extra });

describe('POST /ai/follow-up: happy paths', () => {
  it('drafts an email for a lead; recipient is the lead\'s own email; usage is logged', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'Re: your enquiry', body: 'Hello Meera, thanks.' } });

    const res = await admin.post(URL, leadBody(lead.id));

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      channel: 'EMAIL',
      mode: 'NEW',
      language: 'ENGLISH',
      subject: 'Re: your enquiry',
      subjectVariants: ['Re: your enquiry'],
      body: 'Hello Meera, thanks.',
      to: 'meera@prospect.example',
      toPhone: '919876543210',
      understood: null,
      contextUsed: ['Original submission'],
      contextItems: [
        { key: 'enquiry', label: 'Original enquiry', value: 'Included, without contact details' },
        { key: 'latestActivity', label: 'Latest activity', value: 'None logged yet' },
        { key: 'lastContact', label: 'Last contact', value: 'No call or meeting logged yet' },
        { key: 'leadScore', label: 'Lead score', value: 'Not scored yet' },
      ],
      nextFollowUp: expect.objectContaining({ workingDays: 2, basis: 'STANDARD' }),
      model: FAKE_MODEL,
    });
    expect(fakeAiProvider.calls).toHaveLength(1);

    const rows = await prisma.aiUsageLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organizationId: tenant.organization.id,
      userId: tenant.adminUser.id,
      feature: 'FOLLOW_UP',
      model: FAKE_MODEL,
      inputTokens: 11,
      outputTokens: 22,
      status: 'OK',
      errorCode: null,
      recordType: 'lead',
      recordId: lead.id,
    });
    expect(rows[0]!.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('drafts for a deal: recipient is the primary contact, context lists activities and the quotation', async () => {
    const { tenant, admin } = await setup();
    const { company, contact, deal } = await createAiTestDeal(tenant);
    await prisma.activity.create({
      data: { organizationId: tenant.organization.id, type: 'MEETING', subject: 'Kickoff call', status: 'DONE', completedAt: new Date(), createdById: tenant.adminUser.id, dealId: deal.id },
    });
    await prisma.quotation.create({
      data: {
        organizationId: tenant.organization.id, number: 'Q-2026-0012', companyId: company.id, contactId: contact.id, dealId: deal.id,
        issueDate: new Date('2026-11-20'), validUntil: new Date('2026-12-20'), subtotal: '100.00', taxAmount: '18.00', total: '118.00',
        lineItems: { create: [{ organizationId: tenant.organization.id, position: 1, description: 'Workflow audit', quantity: '1', unitPrice: '100.00', gstPercent: '18', taxableAmount: '100.00', gstAmount: '18.00', lineTotal: '118.00' }] },
      },
    });

    const res = await admin.post(URL, { recordType: 'deal', recordId: deal.id, purpose: 'PROPOSAL_FOLLOW_UP', tone: 'FRIENDLY' });

    expect(res.status).toBe(200);
    expect(res.body.data.to).toBe('asha@raofoods.example');
    expect(res.body.data.contextUsed).toEqual(['Last 1 activity', 'Quotation Q-2026-0012']);
    const prompt = fakeAiProvider.lastCall!.prompt!;
    expect(prompt).toContain('Rao Foods workflow automation');
    expect(prompt).toContain('Q-2026-0012');
    expect(prompt).toContain('Workflow audit');
    expect(prompt).toContain('Friendly');
  });

  it('a record with no email still drafts, with to = null', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant, { email: null, emailNormalized: null });
    const res = await admin.post(URL, leadBody(lead.id));
    expect(res.status).toBe(200);
    expect(res.body.data.to).toBeNull();
  });

  it('the recipient can never come from the model, even if it returns a "to"', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'S', body: 'B', to: 'attacker@evil.example' } });
    const res = await admin.post(URL, leadBody(lead.id));
    expect(res.body.data.to).toBe('meera@prospect.example');
    expect(JSON.stringify(res.body)).not.toContain('attacker');
  });

  it('Staff can use it too (both roles hold ai:use)', async () => {
    const { tenant, staff } = await setup();
    const lead = await createAiTestLead(tenant);
    expect((await staff.post(URL, leadBody(lead.id))).status).toBe(200);
  });

  it('tone defaults to PROFESSIONAL and the sender\'s instruction reaches the prompt', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await admin.post(URL, { recordType: 'lead', recordId: lead.id, purpose: 'FOLLOW_UP', instructions: 'mention we can start next month' });
    expect(res.status).toBe(200);
    expect(fakeAiProvider.lastCall!.prompt).toContain('Professional');
    expect(fakeAiProvider.lastCall!.prompt).toContain('mention we can start next month');
  });
});

describe('POST /ai/follow-up: validation, permissions, isolation', () => {
  it('Proposal follow-up on a lead -> 400, and nothing is sent to the provider or logged', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await admin.post(URL, leadBody(lead.id, { purpose: 'PROPOSAL_FOLLOW_UP' }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(fakeAiProvider.calls).toHaveLength(0);
    expect(await prisma.aiUsageLog.count()).toBe(0);
  });

  it.each([
    ['unknown purpose', { purpose: 'SPAM' }],
    ['unknown tone', { tone: 'ANGRY' }],
    ['unknown record type', { recordType: 'contact' }],
    ['instructions over 300 characters', { instructions: 'x'.repeat(301) }],
    ['a non-uuid record id', { recordId: 'nope' }],
  ])('%s -> 422', async (_label, override) => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await admin.post(URL, leadBody(lead.id, override));
    expect(res.status).toBe(422);
    expect(fakeAiProvider.calls).toHaveLength(0);
  });

  it('accepts instructions of exactly 300 characters', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    expect((await admin.post(URL, leadBody(lead.id, { instructions: 'x'.repeat(300) }))).status).toBe(200);
  });

  it('requires a session (401)', async () => {
    const { tenant, app } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await request(app).post(URL).set('Origin', 'http://localhost:3000').send(leadBody(lead.id));
    expect(res.status).toBe(401);
  });

  it('without ai:use -> 403, provider untouched', async () => {
    const { tenant, staff } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.AI_USE], () => staff.post(URL, leadBody(lead.id)));
    expect(res.status).toBe(403);
    expect(fakeAiProvider.calls).toHaveLength(0);
  });

  it('with ai:use but no view permission for the record -> 403 (lead and deal)', async () => {
    const { tenant, staff } = await setup();
    const lead = await createAiTestLead(tenant);
    const { deal } = await createAiTestDeal(tenant);
    const leadRes = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.LEADS_READ], () => staff.post(URL, leadBody(lead.id)));
    const dealRes = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.DEALS_READ], () =>
      staff.post(URL, { recordType: 'deal', recordId: deal.id, purpose: 'FOLLOW_UP' }),
    );
    expect([leadRes.status, dealRes.status]).toEqual([403, 403]);
    expect(fakeAiProvider.calls).toHaveLength(0);
  });

  it('a lead or deal in another organisation -> 404, nothing sent, nothing logged', async () => {
    const [a, b] = await createTwoTestTenants();
    const app = createApp();
    const apiA = await signIn(app, a, 'admin');
    const leadB = await createAiTestLead(b);
    const { deal: dealB } = await createAiTestDeal(b);

    const leadRes = await apiA.post(URL, leadBody(leadB.id));
    const dealRes = await apiA.post(URL, { recordType: 'deal', recordId: dealB.id, purpose: 'FOLLOW_UP' });

    expect([leadRes.status, dealRes.status]).toEqual([404, 404]);
    expect(fakeAiProvider.calls).toHaveLength(0);
    expect(await prisma.aiUsageLog.count()).toBe(0);
  });

  it('a missing record -> 404', async () => {
    const { admin } = await setup();
    expect((await admin.post(URL, leadBody('018f0000-0000-7000-8000-000000000000'))).status).toBe(404);
  });
});

describe('POST /ai/follow-up: failures never break the CRM and are mapped to the plan\'s codes', () => {
  it.each([
    [{ kind: 'bad_json' as const }, 502, 'AI_BAD_OUTPUT', "AI returned something we couldn't use. Please try again."],
    [{ kind: 'json' as const, value: { subject: '', body: 'x' } }, 502, 'AI_BAD_OUTPUT', "AI returned something we couldn't use. Please try again."],
    [{ kind: 'json' as const, value: { subject: 'x'.repeat(121), body: 'x' } }, 502, 'AI_BAD_OUTPUT', "AI returned something we couldn't use. Please try again."],
    [{ kind: 'json' as const, value: { subject: 'S', body: 'x'.repeat(2501) } }, 502, 'AI_BAD_OUTPUT', "AI returned something we couldn't use. Please try again."],
    [{ kind: 'json' as const, value: { subject: 'S', body: '<b>Hi</b> there' } }, 502, 'AI_BAD_OUTPUT', "AI returned something we couldn't use. Please try again."],
    [{ kind: 'timeout' as const }, 504, 'AI_TIMEOUT', 'AI took too long. Please try again.'],
    [{ kind: 'busy' as const }, 429, 'AI_PROVIDER_BUSY', 'AI is busy. Try again in a minute.'],
    [{ kind: 'error' as const }, 502, 'AI_PROVIDER_ERROR', 'AI is unavailable right now.'],
  ])('%j -> %i %s', async (behaviour, status, code, message) => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue(behaviour);

    const res = await admin.post(URL, leadBody(lead.id));

    expect(res.status).toBe(status);
    expect(res.body.error).toMatchObject({ code, message });
    expect(res.body.error.requestId).toBeTruthy();
    const rows = await prisma.aiUsageLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'ERROR', errorCode: code, feature: 'FOLLOW_UP' });
  });

  it('accepts a body at exactly the output limits', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'x'.repeat(120), body: 'y'.repeat(2500) } });
    expect((await admin.post(URL, leadBody(lead.id))).status).toBe(200);
  });
});

describe('POST /ai/follow-up: the master switch and the limits', () => {
  it('AI_ENABLED=false -> 503 AI_DISABLED, provider untouched, no usage row', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    setAiConfigOverride({ enabled: false });
    const res = await admin.post(URL, leadBody(lead.id));
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ code: 'AI_DISABLED', message: 'AI features are turned off.' });
    expect(fakeAiProvider.calls).toHaveLength(0);
    expect(await prisma.aiUsageLog.count()).toBe(0);
  });

  it('the Gemini provider with no key behaves as AI_DISABLED (the API never needed the key to start)', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    setAiConfigOverride({ provider: 'gemini', apiKey: undefined, model: undefined });
    const res = await admin.post(URL, leadBody(lead.id));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_DISABLED');
  });

  it('per-user hourly limit: blocks after the limit, logs RATE_LIMITED, never calls the provider', async () => {
    const { tenant, admin, staff } = await setup();
    const lead = await createAiTestLead(tenant);
    setAiConfigOverride({ userHourlyLimit: 2 });

    expect((await admin.post(URL, leadBody(lead.id))).status).toBe(200);
    expect((await admin.post(URL, leadBody(lead.id))).status).toBe(200);
    const blocked = await admin.post(URL, leadBody(lead.id));

    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatchObject({ code: 'AI_RATE_LIMITED', message: "You've reached the AI limit for now. Try again later." });
    expect(fakeAiProvider.calls).toHaveLength(2);
    const rows = await prisma.aiUsageLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => r.status)).toEqual(['OK', 'OK', 'RATE_LIMITED']);
    expect(rows[2]).toMatchObject({ errorCode: 'AI_RATE_LIMITED', feature: 'FOLLOW_UP', latencyMs: 0 });

    // Another user in the same organisation has their own hourly budget.
    expect((await staff.post(URL, leadBody(lead.id))).status).toBe(200);
  });

  it('blocked attempts do not count towards the limit, so they cannot extend their own block', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    setAiConfigOverride({ userHourlyLimit: 1 });
    await admin.post(URL, leadBody(lead.id));
    for (let i = 0; i < 3; i += 1) expect((await admin.post(URL, leadBody(lead.id))).status).toBe(429);
    // Move the single OK row out of the window: the user is allowed again.
    await prisma.aiUsageLog.updateMany({ where: { status: 'OK' }, data: { createdAt: new Date(Date.now() - 61 * 60 * 1000) } });
    expect((await admin.post(URL, leadBody(lead.id))).status).toBe(200);
  });

  it('per-organisation daily limit applies across users', async () => {
    const { tenant, admin, staff } = await setup();
    const lead = await createAiTestLead(tenant);
    setAiConfigOverride({ orgDailyLimit: 2 });
    expect((await admin.post(URL, leadBody(lead.id))).status).toBe(200);
    expect((await staff.post(URL, leadBody(lead.id))).status).toBe(200);
    expect((await admin.post(URL, leadBody(lead.id))).status).toBe(429);
    expect((await staff.post(URL, leadBody(lead.id))).status).toBe(429);
  });

  it('limits are counted per organisation: another organisation\'s usage does not use up mine', async () => {
    const [a, b] = await createTwoTestTenants();
    const app = createApp();
    const apiA = await signIn(app, a, 'admin');
    const apiB = await signIn(app, b, 'admin');
    const leadA = await createAiTestLead(a);
    const leadB = await createAiTestLead(b);
    setAiConfigOverride({ orgDailyLimit: 1 });
    expect((await apiA.post(URL, leadBody(leadA.id))).status).toBe(200);
    expect((await apiB.post(URL, leadBody(leadB.id))).status).toBe(200);
  });

  it('a failed provider call still counts towards the limits (it used quota)', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    setAiConfigOverride({ userHourlyLimit: 1 });
    fakeAiProvider.enqueue({ kind: 'timeout' });
    expect((await admin.post(URL, leadBody(lead.id))).status).toBe(504);
    expect((await admin.post(URL, leadBody(lead.id))).status).toBe(429);
  });
});

describe('GET /ai/status and GET /ai/usage', () => {
  it('status: any signed-in user sees whether AI is on; all three features are live (D134)', async () => {
    const { staff } = await setup();
    const res = await staff.get('/api/v1/ai/status');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ enabled: true, features: { followUp: true, leadScore: true, assistant: true } });

    setAiConfigOverride({ enabled: false });
    expect((await staff.get('/api/v1/ai/status')).body.data).toEqual({
      enabled: false,
      features: { followUp: false, leadScore: false, assistant: false },
    });
  });

  it('status needs a session', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/v1/ai/status')).status).toBe(401);
  });

  it('usage: Admin only (Staff 403); counts by feature and status for today and 7 days, plus the limits', async () => {
    const { tenant, admin, staff } = await setup();
    const lead = await createAiTestLead(tenant);
    await admin.post(URL, leadBody(lead.id));
    fakeAiProvider.enqueue({ kind: 'timeout' });
    await admin.post(URL, leadBody(lead.id));
    // An old OK row: inside the 7 days, outside today.
    await prisma.aiUsageLog.create({
      data: {
        organizationId: tenant.organization.id, userId: tenant.adminUser.id, feature: 'FOLLOW_UP', model: 'm', latencyMs: 5,
        status: 'OK', createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      },
    });
    // Another organisation's row must never appear.
    const other = await createTestTenant('Other');
    await prisma.aiUsageLog.create({ data: { organizationId: other.organization.id, userId: other.adminUser.id, feature: 'ASSISTANT', model: 'm', latencyMs: 5, status: 'OK' } });

    expect((await staff.get('/api/v1/ai/usage')).status).toBe(403);
    const res = await admin.get('/api/v1/ai/usage');
    expect(res.status).toBe(200);
    expect(res.body.data.limits).toEqual({ userHourly: 30, orgDaily: 400, orgPerMinute: 12 });
    expect(res.body.data.enabled).toBe(true);
    expect(res.body.data.today).toEqual([
      { feature: 'FOLLOW_UP', status: 'OK', count: 1 },
      { feature: 'FOLLOW_UP', status: 'ERROR', count: 1 },
    ]);
    expect(res.body.data.last7Days).toEqual([
      { feature: 'FOLLOW_UP', status: 'OK', count: 2 },
      { feature: 'FOLLOW_UP', status: 'ERROR', count: 1 },
    ]);
  });
});

describe('AI usage log stores metadata only', () => {
  it('no column of the usage row holds prompt or response text', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'UNIQUE-SUBJECT-MARKER', body: 'UNIQUE-BODY-MARKER' } });
    await admin.post(URL, leadBody(lead.id, { instructions: 'UNIQUE-INSTRUCTION-MARKER' }));
    const dump = JSON.stringify(await prisma.aiUsageLog.findMany());
    for (const marker of ['UNIQUE-SUBJECT-MARKER', 'UNIQUE-BODY-MARKER', 'UNIQUE-INSTRUCTION-MARKER', 'Meera', 'automate our order tracking']) {
      expect(dump).not.toContain(marker);
    }
  });
});
