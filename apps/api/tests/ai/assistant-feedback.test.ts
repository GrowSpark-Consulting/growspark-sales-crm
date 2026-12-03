import { describe, expect, it } from 'vitest';
import { ASSISTANT_FEEDBACK_HOURLY_LIMIT, PERMISSIONS, ROLES } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { createTestTenant, createTwoTestTenants } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { withoutPermissions } from '../helpers/ai.js';

/** POST /api/v1/ai/assistant/feedback (D180): a rating and metadata, never text. */

const URL = '/api/v1/ai/assistant/feedback';

async function setup() {
  const tenant = await createTestTenant();
  const app = createApp();
  return { tenant, app, admin: await signIn(app, tenant, 'admin'), staff: await signIn(app, tenant, 'staff') };
}

const up = { rating: 'UP', questionLength: 24, toolsUsed: ['list_deals'] };

describe('POST /ai/assistant/feedback', () => {
  it('stores the rating and metadata only, for this user and organisation', async () => {
    const { tenant, staff } = await setup();
    expect((await staff.post(URL, up)).status).toBe(204);
    expect((await staff.post(URL, { rating: 'DOWN', reason: 'WRONG_NUMBERS', questionLength: 0, toolsUsed: [] })).status).toBe(204);
    expect((await staff.post(URL, { rating: 'DOWN', questionLength: 5, toolsUsed: ['pipeline_summary', 'list_deals'] })).status).toBe(204);

    const rows = await prisma.assistantFeedback.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.organizationId === tenant.organization.id && row.userId === tenant.staffUser.id)).toBe(true);
    expect(rows.map((row) => [row.rating, row.reason, row.questionLength])).toEqual([
      ['UP', null, 24],
      ['DOWN', 'WRONG_NUMBERS', 0],
      ['DOWN', null, 5],
    ]);
    expect(rows[2]!.toolsUsed).toEqual(['pipeline_summary', 'list_deals']);
    // The table has no column that could hold the question or the answer.
    expect(Object.keys(rows[0]!).sort()).toEqual(['createdAt', 'id', 'organizationId', 'questionLength', 'rating', 'reason', 'toolsUsed', 'userId']);
    // Not an audited business record, not an AI call.
    expect(await prisma.auditEvent.count()).toBe(0);
    expect(await prisma.aiUsageLog.count()).toBe(0);
  });

  it.each([
    ['an unknown rating', { ...up, rating: 'MEH' }],
    ['a reason with thumbs up', { ...up, reason: 'TOO_LONG' }],
    ['an unknown reason', { rating: 'DOWN', reason: 'RUDE', questionLength: 3, toolsUsed: [] }],
    ['the question text', { ...up, question: 'Which deals are open?' }],
    ['the answer text', { ...up, answer: 'You have one open deal.' }],
    ['an unknown tool name', { ...up, toolsUsed: ['drop_tables'] }],
    ['a repeated tool name', { ...up, toolsUsed: ['list_deals', 'list_deals'] }],
    ['a negative length', { ...up, questionLength: -1 }],
    ['a length over the question limit', { ...up, questionLength: 1001 }],
    ['no rating', { questionLength: 3, toolsUsed: [] }],
  ])('%s -> 422, nothing stored', async (_label, body) => {
    const { admin } = await setup();
    expect((await admin.post(URL, body)).status).toBe(422);
    expect(await prisma.assistantFeedback.count()).toBe(0);
  });

  it('needs sign-in and ai:use', async () => {
    const { app, staff } = await setup();
    const { default: request } = await import('supertest');
    const { ALLOWED_ORIGIN } = await import('../helpers/http.js');
    expect((await request(app).post(URL).set('Origin', ALLOWED_ORIGIN).send(up)).status).toBe(401);
    const denied = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.AI_USE], () => staff.post(URL, up));
    expect(denied.status).toBe(403);
    expect(await prisma.assistantFeedback.count()).toBe(0);
  });

  it(`is limited to ${ASSISTANT_FEEDBACK_HOURLY_LIMIT} ratings an hour per person`, async () => {
    const { tenant, admin, staff } = await setup();
    await prisma.assistantFeedback.createMany({
      data: Array.from({ length: ASSISTANT_FEEDBACK_HOURLY_LIMIT }, () => ({
        organizationId: tenant.organization.id,
        userId: tenant.adminUser.id,
        rating: 'UP' as const,
        questionLength: 10,
        toolsUsed: [],
      })),
    });
    const limited = await admin.post(URL, up);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    // Another person is not affected.
    expect((await staff.post(URL, up)).status).toBe(204);
  });

  it('the admin usage card counts this organisation\'s ratings from the last 7 days only', async () => {
    const [tenant, other] = await createTwoTestTenants();
    const app = createApp();
    const admin = await signIn(app, tenant, 'admin');
    const old = new Date(Date.now() - 10 * 86_400_000);
    await prisma.assistantFeedback.createMany({
      data: [
        { organizationId: tenant.organization.id, userId: tenant.adminUser.id, rating: 'UP', questionLength: 5, toolsUsed: [] },
        { organizationId: tenant.organization.id, userId: tenant.staffUser.id, rating: 'UP', questionLength: 5, toolsUsed: [] },
        { organizationId: tenant.organization.id, userId: tenant.staffUser.id, rating: 'DOWN', reason: 'TOO_LONG', questionLength: 5, toolsUsed: [] },
        { organizationId: tenant.organization.id, userId: tenant.staffUser.id, rating: 'DOWN', questionLength: 5, toolsUsed: [], createdAt: old },
        { organizationId: other.organization.id, userId: other.adminUser.id, rating: 'DOWN', questionLength: 5, toolsUsed: [] },
      ],
    });
    const res = await admin.get('/api/v1/ai/usage');
    expect(res.status).toBe(200);
    expect(res.body.data.feedback).toEqual({ up: 2, down: 1 });
  });
});
