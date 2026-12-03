import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { EMAIL_TEMPLATE_LIMIT, PERMISSIONS, ROLES } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { fakeAiProvider } from '../../src/modules/ai/provider/fake.js';
import { createTestTenant, createTwoTestTenants } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { withoutPermissions } from '../helpers/ai.js';

/** D173: saved favourite templates, one user's own only, behind ai:use. */

const URL = '/api/v1/ai/templates';

async function setup() {
  const tenant = await createTestTenant();
  const app = createApp();
  return { tenant, app, admin: await signIn(app, tenant, 'admin'), staff: await signIn(app, tenant, 'staff') };
}

const template = (extra: object = {}) => ({
  name: 'Discount reply',
  subject: 'About the discount',
  body: 'Hi [name],\n\nThanks for asking about the discount.\n\nRegards',
  language: 'ENGLISH',
  purpose: 'REPLY',
  ...extra,
});

describe('/ai/templates: create, list, rename, delete', () => {
  it('creates a template and lists it back, newest first', async () => {
    const { admin } = await setup();
    const first = await admin.post(URL, template({ name: 'First' }));
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ name: 'First', subject: 'About the discount', language: 'ENGLISH', purpose: 'REPLY' });
    expect(first.body.data.id).toMatch(/^[0-9a-f-]{36}$/);
    await admin.post(URL, template({ name: 'Second', language: 'TAMIL', purpose: 'FOLLOW_UP' }));

    const list = await admin.get(URL);
    expect(list.status).toBe(200);
    expect(list.body.data.map((row: { name: string }) => row.name)).toEqual(['Second', 'First']);
    expect(list.body.data[0]).toMatchObject({ language: 'TAMIL', purpose: 'FOLLOW_UP' });
  });

  it('defaults: English, no purpose, and a blank subject is stored as none (WhatsApp)', async () => {
    const { admin } = await setup();
    const res = await admin.post(URL, { name: 'Chat', subject: '', body: 'Hi [name], quick check-in.' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ subject: null, language: 'ENGLISH', purpose: null });
  });

  it('renames and deletes, each with an audit row holding only the name', async () => {
    const { admin, tenant } = await setup();
    const id = (await admin.post(URL, template())).body.data.id as string;

    const renamed = await admin.patch(`${URL}/${id}`, { name: 'Discount reply v2' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.name).toBe('Discount reply v2');
    expect(renamed.body.data.body).toBe(template().body);

    expect((await admin.delete(`${URL}/${id}`)).status).toBe(204);
    expect((await admin.get(URL)).body.data).toEqual([]);

    const audit = await prisma.auditEvent.findMany({ where: { organizationId: tenant.organization.id, entityType: 'email_template' }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((row) => [row.action, row.metadata])).toEqual([
      ['email_template.created', { name: 'Discount reply' }],
      ['email_template.renamed', { oldName: 'Discount reply', newName: 'Discount reply v2' }],
      ['email_template.deleted', { name: 'Discount reply v2' }],
    ]);
    expect(JSON.stringify(audit)).not.toContain('Thanks for asking');
  });

  it('a template is no AI call and is not counted against the AI limits', async () => {
    const { admin } = await setup();
    await admin.post(URL, template());
    await admin.get(URL);
    expect(fakeAiProvider.calls).toHaveLength(0);
    expect(await prisma.aiUsageLog.count()).toBe(0);
  });
});

describe('/ai/templates: each user sees only their own', () => {
  it('another user in the same organisation cannot list, rename or delete them (404, nothing changes)', async () => {
    const { admin, staff } = await setup();
    const id = (await admin.post(URL, template())).body.data.id as string;
    await staff.post(URL, template({ name: 'Staff only' }));

    expect((await staff.get(URL)).body.data.map((row: { name: string }) => row.name)).toEqual(['Staff only']);
    expect((await admin.get(URL)).body.data.map((row: { name: string }) => row.name)).toEqual(['Discount reply']);
    expect((await staff.patch(`${URL}/${id}`, { name: 'Hijacked' })).status).toBe(404);
    expect((await staff.delete(`${URL}/${id}`)).status).toBe(404);
    expect((await prisma.emailTemplate.findUniqueOrThrow({ where: { id } })).name).toBe('Discount reply');
  });

  it('another organisation is a 404 too', async () => {
    const [a, b] = await createTwoTestTenants();
    const app = createApp();
    const adminA = await signIn(app, a, 'admin');
    const adminB = await signIn(app, b, 'admin');
    const id = (await adminB.post(URL, template())).body.data.id as string;
    expect((await adminA.get(URL)).body.data).toEqual([]);
    expect((await adminA.patch(`${URL}/${id}`, { name: 'x' })).status).toBe(404);
    expect((await adminA.delete(`${URL}/${id}`)).status).toBe(404);
  });

  it('a missing id is a 404; a malformed one a 422', async () => {
    const { admin } = await setup();
    expect((await admin.delete(`${URL}/0190a3c4-0000-7000-8000-000000000000`)).status).toBe(404);
    expect((await admin.patch(`${URL}/not-an-id`, { name: 'x' })).status).toBe(422);
  });
});

describe('/ai/templates: validation, limits and permission', () => {
  it.each([
    ['no name', { name: '' }],
    ['a name over 80 characters', { name: 'x'.repeat(81) }],
    ['no body', { body: '   ' }],
    ['a body over 2,500 characters', { body: 'x'.repeat(2501) }],
    ['a subject over 120 characters', { subject: 'x'.repeat(121) }],
    ['an unknown language', { language: 'TELUGU' }],
    ['an unknown purpose', { purpose: 'SPAM' }],
  ])('%s -> 422', async (_label, extra) => {
    const { admin } = await setup();
    const res = await admin.post(URL, template(extra));
    expect(res.status).toBe(422);
    expect(await prisma.emailTemplate.count()).toBe(0);
  });

  it('renaming to an empty name is a 422', async () => {
    const { admin } = await setup();
    const id = (await admin.post(URL, template())).body.data.id as string;
    expect((await admin.patch(`${URL}/${id}`, { name: ' ' })).status).toBe(422);
  });

  it(`at most ${EMAIL_TEMPLATE_LIMIT} per user; the next one is a 409 with a clear message`, async () => {
    const { admin, staff, tenant } = await setup();
    await prisma.emailTemplate.createMany({
      data: Array.from({ length: EMAIL_TEMPLATE_LIMIT }, (_, index) => ({
        organizationId: tenant.organization.id, userId: tenant.adminUser.id, name: `T${index}`, body: 'Body',
      })),
    });
    const res = await admin.post(URL, template());
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(`You can keep up to ${EMAIL_TEMPLATE_LIMIT} templates. Delete one to save another.`);
    expect((await staff.post(URL, template())).status).toBe(201); // the cap is per user
  });

  it('needs a session (401) and ai:use (403)', async () => {
    const { app, staff } = await setup();
    expect((await request(app).get(URL)).status).toBe(401);
    const res = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.AI_USE], () => staff.post(URL, template()));
    expect(res.status).toBe(403);
    expect((await withoutPermissions(ROLES.STAFF, [PERMISSIONS.AI_USE], () => staff.get(URL))).status).toBe(403);
  });

  it('the database also refuses an over-long name (CHECK constraint, the last line)', async () => {
    const tenant = await createTestTenant();
    await expect(
      prisma.emailTemplate.create({ data: { organizationId: tenant.organization.id, userId: tenant.adminUser.id, name: 'x'.repeat(81), body: 'b' } }),
    ).rejects.toThrow();
  });
});
