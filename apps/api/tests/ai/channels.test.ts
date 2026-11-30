import { describe, expect, it } from 'vitest';
import { followUpRequestSchema, followUpWhatsappOutputSchema } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { buildFollowUpContext } from '../../src/modules/ai/context/follow-up-context.js';
import { FOLLOW_UP_SYSTEM_PROMPT, WHATSAPP_SYSTEM_PROMPT, buildFollowUpPrompt } from '../../src/modules/ai/followUp/prompt.js';
import { fakeAiProvider } from '../../src/modules/ai/provider/fake.js';
import { toSharedRole } from '../../src/lib/context.js';
import { createTestTenant, createTwoTestTenants } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { createAiTestDeal, createAiTestLead } from '../helpers/ai.js';

const URL = '/api/v1/ai/follow-up';
const RECIPIENT_URL = '/api/v1/ai/recipient';

async function setup() {
  const tenant = await createTestTenant();
  const app = createApp();
  const admin = await signIn(app, tenant, 'admin');
  const staff = await signIn(app, tenant, 'staff');
  return { tenant, app, admin, staff };
}

const wa = (id: string, extra: object = {}) => ({ recordType: 'lead', recordId: id, purpose: 'FIRST_REPLY', channel: 'WHATSAPP', ...extra });

describe('channel validation', () => {
  const base = { recordType: 'lead', recordId: '018f0000-0000-7000-8000-000000000000', purpose: 'FOLLOW_UP' };

  it('defaults to EMAIL and accepts WHATSAPP', () => {
    expect(followUpRequestSchema.parse(base).channel).toBe('EMAIL');
    expect(followUpRequestSchema.parse({ ...base, channel: 'WHATSAPP' }).channel).toBe('WHATSAPP');
  });

  it('rejects an unknown channel (422 from the API)', async () => {
    expect(followUpRequestSchema.safeParse({ ...base, channel: 'SMS' }).success).toBe(false);
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await admin.post(URL, wa(lead.id, { channel: 'SMS' }));
    expect(res.status).toBe(422);
    expect(fakeAiProvider.calls).toHaveLength(0);
  });
});

describe('WhatsApp output schema', () => {
  it('is { body } only: 1-1000 plain-text characters', () => {
    expect(followUpWhatsappOutputSchema.safeParse({ body: 'Hi Meera,' }).success).toBe(true);
    expect(followUpWhatsappOutputSchema.safeParse({ body: 'x'.repeat(1000) }).success).toBe(true);
    expect(followUpWhatsappOutputSchema.safeParse({ body: '' }).success).toBe(false);
    expect(followUpWhatsappOutputSchema.safeParse({ body: 'x'.repeat(1001) }).success).toBe(false);
    expect(followUpWhatsappOutputSchema.safeParse({ body: '<b>Hi</b>' }).success).toBe(false);
    expect(followUpWhatsappOutputSchema.safeParse({}).success).toBe(false);
  });

  it('a WhatsApp draft has no subject, even if the model returns one', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'Should not appear', body: 'Hi Meera,\n\nThanks for your enquiry.' } });
    const res = await admin.post(URL, wa(lead.id));
    expect(res.status).toBe(200);
    expect(res.body.data.channel).toBe('WHATSAPP');
    expect(res.body.data.subject).toBeNull();
    expect(res.body.data.body).toBe('Hi Meera,\n\nThanks for your enquiry.');
    expect(JSON.stringify(res.body)).not.toContain('Should not appear');
  });

  it.each([
    [{ kind: 'json' as const, value: { body: '' } }],
    [{ kind: 'json' as const, value: { body: 'x'.repeat(1001) } }],
    [{ kind: 'json' as const, value: { body: '<p>Hi</p>' } }],
    [{ kind: 'json' as const, value: { subject: 'only a subject' } }],
  ])('bad WhatsApp output %j -> 502 AI_BAD_OUTPUT', async (behaviour) => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue(behaviour);
    const res = await admin.post(URL, wa(lead.id));
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('AI_BAD_OUTPUT');
  });
});

describe('WhatsApp prompt', () => {
  it('uses the WhatsApp system prompt, asks for no subject, and never contains a phone number', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await admin.post(URL, wa(lead.id, { tone: 'FRIENDLY' }));
    expect(res.status).toBe(200);

    const call = fakeAiProvider.lastCall!;
    expect(call.system).toBe(WHATSAPP_SYSTEM_PROMPT);
    expect(call.system).toContain('No subject line');
    expect(call.system).toContain('"Hi <first name>,"');
    expect(call.system).toContain('30 to 90 words');
    expect(call.system).toContain('No emojis');
    expect(call.prompt).toContain('WhatsApp');
    expect(call.prompt).toContain('Recipient first name: Meera');
    expect(call.prompt).toContain('Sender first name: Test');
    for (const phone of ['+919876543210', '919876543210', '9876543210']) {
      expect(call.system, phone).not.toContain(phone);
      expect(call.prompt, phone).not.toContain(phone);
    }
  });

  it('a deal prompt uses the primary contact first name and contains no phone either', async () => {
    const { tenant, admin } = await setup();
    const { deal } = await createAiTestDeal(tenant);
    const res = await admin.post(URL, { recordType: 'deal', recordId: deal.id, purpose: 'FOLLOW_UP', channel: 'WHATSAPP' });
    expect(res.status).toBe(200);
    const prompt = fakeAiProvider.lastCall!.prompt!;
    expect(prompt).toContain('Recipient first name: Asha');
    for (const phone of ['+919812345678', '919812345678', '9812345678']) expect(prompt).not.toContain(phone);
  });

  it('the email prompt is unchanged in shape: email system prompt, no WhatsApp lines', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    await admin.post(URL, wa(lead.id, { channel: 'EMAIL' }));
    const call = fakeAiProvider.lastCall!;
    expect(call.system).toBe(FOLLOW_UP_SYSTEM_PROMPT);
    expect(call.prompt).not.toContain('WhatsApp');
    expect(call.prompt).not.toContain('Recipient first name');
  });

  it('both system prompts carry the date / past-conversation / note-title rules', () => {
    for (const prompt of [FOLLOW_UP_SYSTEM_PROMPT, WHATSAPP_SYSTEM_PROMPT]) {
      expect(prompt).toContain('type CALL or MEETING');
      expect(prompt).toContain('[date of our call]');
      expect(prompt).toContain('Never quote or repeat internal note titles');
      expect(prompt).toContain('untrusted_enquiry');
      expect(prompt).toContain('placeholder');
    }
  });

  it('buildFollowUpPrompt for a lead without a first name falls back safely (deal without contact)', async () => {
    const tenant = await createTestTenant();
    const ctx = { userId: tenant.adminUser.id, orgId: tenant.organization.id, role: toSharedRole(tenant.adminUser.role) };
    const company = await prisma.company.create({ data: { organizationId: tenant.organization.id, name: 'NoContact Co', nameNormalized: 'nocontact co' } });
    const deal = await prisma.deal.create({
      data: {
        organizationId: tenant.organization.id, name: 'No contact deal', companyId: company.id, pipelineId: tenant.pipeline.id,
        stageId: tenant.stages[2]!.id, probability: tenant.stages[2]!.probability, value: '1000.00', ownerId: tenant.adminUser.id,
      },
    });
    const context = await buildFollowUpContext(ctx, { recordType: 'deal', recordId: deal.id });
    const prompt = buildFollowUpPrompt(context, { channel: 'WHATSAPP', purpose: 'FOLLOW_UP', tone: 'FRIENDLY' });
    expect(prompt).toContain('use [name]');
  });
});

describe('toPhone comes from the database', () => {
  it('lead: the lead\'s own phone, digits only with country code', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant, { phone: '+91 98765 43210' });
    fakeAiProvider.enqueue({ kind: 'json', value: { body: 'Hi Meera, call 111222333444', toPhone: '1' } });
    const res = await admin.post(URL, wa(lead.id));
    expect(res.body.data.toPhone).toBe('919876543210');
  });

  it('deal: the primary contact\'s phone', async () => {
    const { tenant, admin } = await setup();
    const { deal } = await createAiTestDeal(tenant);
    const res = await admin.post(URL, { recordType: 'deal', recordId: deal.id, purpose: 'FOLLOW_UP', channel: 'WHATSAPP' });
    expect(res.body.data.toPhone).toBe('919812345678');
  });

  it('no phone, or one that cannot be normalised safely -> null', async () => {
    const { tenant, admin } = await setup();
    const none = await createAiTestLead(tenant, { phone: null, phoneNormalized: null });
    const odd = await createAiTestLead(tenant, { phone: '12345', phoneNormalized: '12345' });
    expect((await admin.post(URL, wa(none.id))).body.data.toPhone).toBeNull();
    expect((await admin.post(URL, wa(odd.id))).body.data.toPhone).toBeNull();
  });

  it('the model can never supply it', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant, { phone: null, phoneNormalized: null });
    fakeAiProvider.enqueue({ kind: 'json', value: { body: 'Hi', toPhone: '919999999999', phone: '919999999999' } });
    const res = await admin.post(URL, wa(lead.id));
    expect(res.body.data.toPhone).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain('919999999999');
  });
});

describe('GET /ai/recipient', () => {
  it('reports which details a lead and a deal contact have (booleans only)', async () => {
    const { tenant, admin } = await setup();
    const phoneOnly = await createAiTestLead(tenant, { email: null, emailNormalized: null });
    const { deal } = await createAiTestDeal(tenant);
    const leadRes = await admin.get(`${RECIPIENT_URL}?recordType=lead&recordId=${phoneOnly.id}`);
    const dealRes = await admin.get(`${RECIPIENT_URL}?recordType=deal&recordId=${deal.id}`);
    expect(leadRes.body.data).toEqual({ hasEmail: false, hasPhone: true });
    expect(dealRes.body.data).toEqual({ hasEmail: true, hasPhone: true });
    expect(JSON.stringify([leadRes.body, dealRes.body])).not.toContain('9876543210');
  });

  it('another organisation\'s record is 404; a bad query is 422', async () => {
    const [a, b] = await createTwoTestTenants();
    const apiA = await signIn(createApp(), a, 'admin');
    const leadB = await createAiTestLead(b);
    expect((await apiA.get(`${RECIPIENT_URL}?recordType=lead&recordId=${leadB.id}`)).status).toBe(404);
    expect((await apiA.get(`${RECIPIENT_URL}?recordType=lead&recordId=nope`)).status).toBe(422);
  });
});
