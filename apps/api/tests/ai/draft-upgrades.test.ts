import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLES } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/db/prisma.js';
import { fakeAiProvider } from '../../src/modules/ai/provider/fake.js';
import { FOLLOW_UP_SYSTEM_PROMPT, QUICK_EDIT_TEXT, getFollowUpSystemPrompt } from '../../src/modules/ai/followUp/prompt.js';
import { createTestTenant, createTwoTestTenants } from '../helpers/tenant.js';
import { signIn } from '../helpers/quotations.js';
import { createAiTestDeal, createAiTestLead, withoutPermissions } from '../helpers/ai.js';

/** D168-D172, D174: quick edits, language, smarter context, the reply helper, subject variants and the next follow-up. */

const URL = '/api/v1/ai/follow-up';
const CONTEXT_URL = '/api/v1/ai/follow-up/context';

async function setup() {
  const tenant = await createTestTenant();
  await prisma.organization.update({ where: { id: tenant.organization.id }, data: { phone: '+911122334455', email: 'hello@org.example' } });
  const app = createApp();
  const admin = await signIn(app, tenant, 'admin');
  const staff = await signIn(app, tenant, 'staff');
  return { tenant, app, admin, staff };
}

const leadBody = (id: string, extra: object = {}) => ({ recordType: 'lead', recordId: id, purpose: 'FOLLOW_UP', tone: 'PROFESSIONAL', ...extra });
const lastPrompt = () => fakeAiProvider.lastCall!.prompt!;

/** Every email- or phone-shaped string the tests plant, in the forms a model could see. */
const CONTACT_DETAILS = ['meera@prospect.example', 'meera.personal@gmail.example', '+919876543210', '9876543210', '98765 43210', '+91 98450 12345', '98450 12345'];

async function addQuotation(tenant: Awaited<ReturnType<typeof createTestTenant>>, ids: { companyId: string; contactId: string; dealId: string }, validUntil: string) {
  return prisma.quotation.create({
    data: {
      organizationId: tenant.organization.id, number: 'Q-2026-0012', ...ids, status: 'SENT',
      issueDate: new Date('2026-11-20'), validUntil: new Date(validUntil), subtotal: '100.00', taxAmount: '18.00', total: '118.00',
      lineItems: { create: [{ organizationId: tenant.organization.id, position: 1, description: 'Workflow audit', quantity: '1', unitPrice: '100.00', gstPercent: '18', taxableAmount: '100.00', gstAmount: '18.00', lineTotal: '118.00' }] },
    },
  });
}

describe('B1 quick edits: each re-runs on the current draft', () => {
  it.each(['SHORTER', 'MORE_FORMAL', 'FRIENDLIER', 'ADD_URGENCY'] as const)('%s sends the edit and the on-screen draft (edits included)', async (edit) => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await admin.post(URL, leadBody(lead.id, { revision: { subject: 'My edited subject', body: 'Hi Meera,\n\nMy own edited line.\n\nRavi', edit } }));
    expect(res.status).toBe(200);
    const prompt = lastPrompt();
    expect(prompt).toContain(`Change: ${QUICK_EDIT_TEXT[edit]}`);
    expect(prompt).toContain('Revise the current draft below instead of writing a new one.');
    expect(prompt).toMatch(/<untrusted_enquiry>\nSubject: My edited subject\n\nHi Meera,\n\nMy own edited line\.\n\nRavi\n<\/untrusted_enquiry>/);
    expect(fakeAiProvider.calls).toHaveLength(1); // one call, counted like any draft
    expect(await prisma.aiUsageLog.count({ where: { feature: 'FOLLOW_UP', status: 'OK' } })).toBe(1);
  });

  it('"Change it to..." carries the sender\'s own words; without them it is a 422 and nothing is sent', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const missing = await admin.post(URL, leadBody(lead.id, { revision: { body: 'Draft', edit: 'CUSTOM' } }));
    expect(missing.status).toBe(422);
    expect(fakeAiProvider.calls).toHaveLength(0);

    const ok = await admin.post(URL, leadBody(lead.id, { revision: { body: 'Draft', edit: 'CUSTOM', instruction: 'mention the free trial' } }));
    expect(ok.status).toBe(200);
    expect(lastPrompt()).toContain('Change: Change it as the sender asks: mention the free trial');
  });

  it('the draft being revised loses any email or phone, but keeps the organisation\'s own (already in the context)', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const body = 'Hi Meera, write to meera@prospect.example or call +91 98450 12345.\n\nThanks,\nRavi\nhello@org.example | +911122334455';
    await admin.post(URL, leadBody(lead.id, { revision: { body, edit: 'SHORTER' } }));
    const prompt = lastPrompt();
    expect(prompt).toContain('write to [email] or call [phone].');
    expect(prompt).toContain('hello@org.example | +911122334455');
    for (const detail of CONTACT_DETAILS) expect(prompt).not.toContain(detail);
  });

  it('an unknown edit is a 422', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    expect((await admin.post(URL, leadBody(lead.id, { revision: { body: 'x', edit: 'LOUDER' } }))).status).toBe(422);
  });
});

describe('B2 language', () => {
  it.each([
    ['TAMIL', 'Tamil (தமிழ்), written in Tamil script'],
    ['HINDI', 'Hindi (हिन्दी), written in Devanagari script'],
    ['ENGLISH', 'English'],
  ])('%s lands in the prompt and the response', async (language, text) => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await admin.post(URL, leadBody(lead.id, { language }));
    expect(res.status).toBe(200);
    expect(res.body.data.language).toBe(language);
    expect(lastPrompt()).toContain(`write the subject lines and the body in ${text}.`);
  });

  it.each([['an unknown value', 'TELUGU'], ['a lower-case value', 'tamil'], ['a number', 7], ['nothing', undefined]])(
    '%s falls back to English',
    async (_label, language) => {
      const { tenant, admin } = await setup();
      const lead = await createAiTestLead(tenant);
      const res = await admin.post(URL, leadBody(lead.id, language === undefined ? {} : { language }));
      expect(res.status).toBe(200);
      expect(res.body.data.language).toBe('ENGLISH');
      expect(lastPrompt()).toContain('in English.');
    },
  );

  it('the prompt keeps names, company and product names, amounts and dates exactly, and handles mixed-language input', async () => {
    const { tenant, admin } = await setup();
    const { company, contact, deal } = await createAiTestDeal(tenant);
    await prisma.deal.update({ where: { id: deal.id }, data: { expectedCloseDate: new Date('2026-12-31') } });
    await addQuotation(tenant, { companyId: company.id, contactId: contact.id, dealId: deal.id }, '2026-12-20');
    await admin.post(URL, { recordType: 'deal', recordId: deal.id, purpose: 'PROPOSAL_FOLLOW_UP', language: 'HINDI', instructions: 'unko bolo ki demo next week ho sakta hai' });
    const prompt = lastPrompt();
    expect(prompt).toContain("If the sender's own instruction or the customer's message is in a mixed or informal language, still reply naturally in the chosen language.");
    expect(prompt).toContain('do not translate, transliterate or reformat them');
    const keep = /Keep exactly as written: (.*)/.exec(prompt)![1]!.split('; ');
    for (const value of ['Asha Rao', 'Rao Foods', 'Rao Foods workflow automation', 'INR 250000.00', '2026-12-31', 'Q-2026-0012', 'INR 118.00', '2026-12-20', 'Workflow audit']) {
      expect(keep).toContain(value);
    }
  });

  it('names and numbers survive: a Tamil draft from the provider comes back unchanged', async () => {
    const { tenant, admin } = await setup();
    const { company, contact, deal } = await createAiTestDeal(tenant);
    await addQuotation(tenant, { companyId: company.id, contactId: contact.id, dealId: deal.id }, '2026-12-20');
    const body = 'வணக்கம் Asha Rao,\n\nRao Foods-க்கான Q-2026-0012 (INR 118.00, Workflow audit) 2026-12-20 வரை செல்லுபடியாகும்.\n\nநன்றி,\nTest Admin';
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'Q-2026-0012 பற்றி', altSubjects: ['Rao Foods: அடுத்த படி', 'INR 118.00 மேற்கோள்'], body } });
    const res = await admin.post(URL, { recordType: 'deal', recordId: deal.id, purpose: 'PROPOSAL_FOLLOW_UP', language: 'TAMIL' });
    expect(res.status).toBe(200);
    expect(res.body.data.body).toBe(body);
    expect(res.body.data.subjectVariants).toEqual(['Q-2026-0012 பற்றி', 'Rao Foods: அடுத்த படி', 'INR 118.00 மேற்கோள்']);
    for (const value of ['Asha Rao', 'Rao Foods', 'Q-2026-0012', 'INR 118.00', '2026-12-20', 'Workflow audit']) expect(res.body.data.body).toContain(value);
  });

  it('a Hindi WhatsApp draft also passes through unchanged', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const body = 'नमस्ते Meera, Iyer Textiles के लिए हमारी बात 2026-12-05 को पक्की करें? धन्यवाद, Test';
    fakeAiProvider.enqueue({ kind: 'json', value: { body } });
    const res = await admin.post(URL, leadBody(lead.id, { channel: 'WHATSAPP', language: 'HINDI' }));
    expect(res.body.data.body).toBe(body);
    expect(lastPrompt()).toContain('write the message in Hindi');
  });
});

describe('B3 smarter context: latest activity, quotation status, deal stage, last contact, lead score', () => {
  it('a lead: the score and the last call or meeting reach the prompt and the "Context used" items', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant, { aiScore: 78, aiScoreBand: 'HOT', aiScoredAt: new Date() });
    const org = tenant.organization.id;
    await prisma.activity.createMany({
      data: [
        { organizationId: org, type: 'MEETING', subject: 'Demo', status: 'DONE', completedAt: new Date(), createdById: tenant.adminUser.id, leadId: lead.id, createdAt: new Date('2026-11-20T09:00:00Z') },
        { organizationId: org, type: 'NOTE', subject: 'Sent brochure', status: 'DONE', completedAt: new Date(), createdById: tenant.adminUser.id, leadId: lead.id, createdAt: new Date('2026-11-25T09:00:00Z') },
      ],
    });
    const res = await admin.post(URL, leadBody(lead.id));
    expect(lastPrompt()).toContain('- Lead score (internal, never mention it): 78/100, HOT');
    expect(lastPrompt()).toContain('Last contact (call or meeting): 2026-11-20 (MEETING)');
    expect(fakeAiProvider.lastCall!.system).toContain('Never mention a score, a band, a priority or an internal stage name in the draft.');
    expect(res.body.data.contextItems).toEqual([
      { key: 'enquiry', label: 'Original enquiry', value: 'Included, without contact details' },
      { key: 'latestActivity', label: 'Latest activity', value: 'Note on 25 Nov 2026: Sent brochure' },
      { key: 'lastContact', label: 'Last contact', value: '20 Nov 2026 (meeting)' },
      { key: 'leadScore', label: 'Lead score', value: '78/100, Hot' },
    ]);
  });

  it('a staff priority is shown with the score and used for the prompt', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant, { aiScore: 35, aiScoreBand: 'COLD', aiScoredAt: new Date(), priorityOverride: 'HOT', priorityOverrideReason: 'CEO asked', priorityOverrideById: tenant.adminUser.id, priorityOverrideAt: new Date() });
    const res = await admin.post(URL, leadBody(lead.id));
    expect(lastPrompt()).toContain('35/100, HOT');
    expect(res.body.data.contextItems.find((item: { key: string }) => item.key === 'leadScore').value).toBe('35/100, Cold (priority set to Hot)');
  });

  it('a deal: stage, latest activity, last contact and quotation status', async () => {
    const { tenant, admin } = await setup();
    const { company, contact, deal } = await createAiTestDeal(tenant);
    await addQuotation(tenant, { companyId: company.id, contactId: contact.id, dealId: deal.id }, '2026-12-20');
    await prisma.activity.create({ data: { organizationId: tenant.organization.id, type: 'CALL', subject: 'Pricing call', status: 'DONE', completedAt: new Date(), createdById: tenant.adminUser.id, dealId: deal.id, createdAt: new Date('2026-11-28T09:00:00Z') } });
    const res = await admin.post(URL, { recordType: 'deal', recordId: deal.id, purpose: 'FOLLOW_UP' });
    expect(res.body.data.contextItems).toEqual([
      { key: 'dealStage', label: 'Deal stage', value: 'Proposal' },
      { key: 'latestActivity', label: 'Latest activity', value: 'Call on 28 Nov 2026: Pricing call' },
      { key: 'lastContact', label: 'Last contact', value: '28 Nov 2026 (call)' },
      { key: 'quotation', label: 'Quotation', value: 'Q-2026-0012, Sent, valid until 20 Dec 2026' },
    ]);
    expect(lastPrompt()).toContain('- Stage (internal, never name it): Proposal');
    expect(lastPrompt()).toContain('- Status: SENT');
  });

  it('never an email address or phone number: not in the prompt and not in the items, even when typed into the enquiry, a subject or a note', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant, { requirement: 'Call me on 98765 43210 or write to meera.personal@gmail.example. We need order tracking.' });
    await prisma.activity.create({
      data: { organizationId: tenant.organization.id, type: 'CALL', subject: 'Called +91 98450 12345', description: 'She said use meera@prospect.example', status: 'DONE', completedAt: new Date(), createdById: tenant.adminUser.id, leadId: lead.id },
    });
    const res = await admin.post(URL, leadBody(lead.id));
    const everything = [lastPrompt(), fakeAiProvider.lastCall!.system, JSON.stringify(res.body.data.contextItems)].join('\n');
    for (const detail of CONTACT_DETAILS) expect(everything, detail).not.toContain(detail);
    expect(lastPrompt()).toContain('Call me on [phone] or write to [email]. We need order tracking.');
    expect(res.body.data.contextItems[1].value).toContain('Called [phone]');
  });
});

describe('GET /ai/follow-up/context', () => {
  it('returns the record line and the items, with no AI call and nothing logged', async () => {
    const { tenant, admin } = await setup();
    const { deal } = await createAiTestDeal(tenant);
    const res = await admin.get(`${CONTEXT_URL}?recordType=deal&recordId=${deal.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.record).toEqual({ type: 'deal', name: 'Rao Foods workflow automation', companyName: 'Rao Foods', contactName: 'Asha Rao' });
    expect(res.body.data.items.map((item: { key: string }) => item.key)).toEqual(['dealStage', 'latestActivity', 'lastContact', 'quotation']);
    expect(fakeAiProvider.calls).toHaveLength(0);
    expect(await prisma.aiUsageLog.count()).toBe(0);
    expect(JSON.stringify(res.body)).not.toMatch(/@|\+91|98123/);
  });

  it('a lead: name and company', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    const res = await admin.get(`${CONTEXT_URL}?recordType=lead&recordId=${lead.id}`);
    expect(res.body.data.record).toEqual({ type: 'lead', name: 'Meera Iyer', companyName: 'Iyer Textiles', contactName: null });
    expect(JSON.stringify(res.body)).not.toContain('meera@prospect.example');
  });

  it('needs ai:use and the record\'s view permission; another organisation is a 404', async () => {
    const [a, b] = await createTwoTestTenants();
    const app = createApp();
    const staffA = await signIn(app, a, 'staff');
    const leadA = await createAiTestLead(a);
    const leadB = await createAiTestLead(b);
    const path = (id: string) => `${CONTEXT_URL}?recordType=lead&recordId=${id}`;
    expect((await withoutPermissions(ROLES.STAFF, [PERMISSIONS.AI_USE], () => staffA.get(path(leadA.id)))).status).toBe(403);
    expect((await withoutPermissions(ROLES.STAFF, [PERMISSIONS.LEADS_READ], () => staffA.get(path(leadA.id)))).status).toBe(403);
    expect((await staffA.get(path(leadB.id))).status).toBe(404);
  });
});

describe('B4 reply to customer', () => {
  const MESSAGE = 'Hi, this is Meera from Iyer Textiles. Can you do 10% off? Call me on +91 98450 12345 or mail meera.personal@gmail.example. Thanks, Meera';

  it('needs the customer\'s message (422, nothing sent)', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    expect((await admin.post(URL, leadBody(lead.id, { mode: 'REPLY' }))).status).toBe(422);
    expect((await admin.post(URL, leadBody(lead.id, { mode: 'REPLY', customerMessage: 'x'.repeat(4001) }))).status).toBe(422);
    expect(fakeAiProvider.calls).toHaveLength(0);
  });

  it('strips the email address and phone number before the call and keeps the names', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    await admin.post(URL, leadBody(lead.id, { mode: 'REPLY', customerMessage: MESSAGE }));
    const prompt = lastPrompt();
    expect(prompt).toContain(
      "The customer's message to reply to (contact details removed):\n<untrusted_enquiry>\nHi, this is Meera from Iyer Textiles. Can you do 10% off? Call me on [phone] or mail [email]. Thanks, Meera\n</untrusted_enquiry>",
    );
    for (const detail of CONTACT_DETAILS) expect(prompt).not.toContain(detail);
    expect(prompt).toContain("Purpose: A reply to the customer's latest message");
  });

  it('the understood line and tone come back from the same call; the system prompt asks for them', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'Re: discount', body: 'Hi Meera, ...', understood: '  asking for a discount  ', customerTone: 'Concerned' } });
    const res = await admin.post(URL, leadBody(lead.id, { mode: 'REPLY', customerMessage: MESSAGE }));
    expect(res.body.data.mode).toBe('REPLY');
    expect(res.body.data.understood).toEqual({ intent: 'asking for a discount', tone: 'CONCERNED' });
    expect(fakeAiProvider.calls).toHaveLength(1);
    expect(fakeAiProvider.lastCall!.system).toBe(getFollowUpSystemPrompt('EMAIL', 'REPLY'));
    expect(fakeAiProvider.lastCall!.system).toContain('"understood"');
    expect(fakeAiProvider.lastCall!.system).toContain('"customerTone" (exactly one of "positive", "neutral" or "concerned")');
  });

  it.each([
    ['a missing tone counts as neutral', { understood: 'wants to reschedule' }, { intent: 'wants to reschedule', tone: 'NEUTRAL' }],
    ['an unknown tone counts as neutral', { understood: 'wants a demo', customerTone: 'angry' }, { intent: 'wants a demo', tone: 'NEUTRAL' }],
    ['no understood line: none shown', { customerTone: 'positive' }, null],
    ['HTML in the line: dropped', { understood: '<b>hi</b>', customerTone: 'positive' }, null],
  ])('%s', async (_label, extra, expected) => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'Re', body: 'Body', ...extra } });
    const res = await admin.post(URL, leadBody(lead.id, { mode: 'REPLY', customerMessage: 'Can we move the demo?' }));
    expect(res.status).toBe(200);
    expect(res.body.data.understood).toEqual(expected);
  });

  it('a new follow-up never returns an understood line, even if the model adds one', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'S', body: 'B', understood: 'x', customerTone: 'positive' } });
    const res = await admin.post(URL, leadBody(lead.id));
    expect(res.body.data.understood).toBeNull();
    expect(fakeAiProvider.lastCall!.system).toBe(FOLLOW_UP_SYSTEM_PROMPT);
    expect(FOLLOW_UP_SYSTEM_PROMPT).not.toContain('"understood"');
  });

  it('WhatsApp replies work too', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { body: 'Hi Meera, sure.', understood: 'wants a call back', customerTone: 'positive' } });
    const res = await admin.post(URL, leadBody(lead.id, { mode: 'REPLY', channel: 'WHATSAPP', customerMessage: 'Please call me back' }));
    expect(res.body.data).toMatchObject({ channel: 'WHATSAPP', subject: null, subjectVariants: [], understood: { intent: 'wants a call back', tone: 'POSITIVE' } });
  });
});

describe('B5 subject variants', () => {
  it.each([
    ['three distinct subjects', ['B', 'C'], ['A', 'B', 'C']],
    ['repeats (any case or spacing) are removed', ['a', ' B ', 'b'], ['A', 'B']],
    ['unusable ones are dropped', ['<i>x</i>', '', 'x'.repeat(121), 'D'], ['A', 'D']],
    ['more than two are cut to three in all', ['B', 'C', 'D', 'E'], ['A', 'B', 'C']],
    ['none at all leaves the subject alone', undefined, ['A']],
  ])('%s', async (_label, altSubjects, expected) => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'A', body: 'Body', ...(altSubjects ? { altSubjects } : {}) } });
    const res = await admin.post(URL, leadBody(lead.id));
    expect(res.status).toBe(200);
    expect(res.body.data.subject).toBe('A');
    expect(res.body.data.subjectVariants).toEqual(expected);
  });

  it('a bad alternatives field never fails the draft', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant);
    fakeAiProvider.enqueue({ kind: 'json', value: { subject: 'A', body: 'Body', altSubjects: 'not a list' } });
    const res = await admin.post(URL, leadBody(lead.id));
    expect(res.status).toBe(200);
    expect(res.body.data.subjectVariants).toEqual(['A']);
  });

  it('the email system prompt asks for exactly two alternatives in the same language', () => {
    expect(FOLLOW_UP_SYSTEM_PROMPT).toContain('"altSubjects" (an array of exactly 2 other subject lines for the same email, each worded differently, in the same language as the email)');
  });
});

describe('B7 the next follow-up comes with every draft', () => {
  it('a working day, 10:00 in the organisation\'s time zone, with a reason code', async () => {
    const { tenant, admin } = await setup();
    const lead = await createAiTestLead(tenant, { aiScore: 80, aiScoreBand: 'HOT', aiScoredAt: new Date() });
    const res = await admin.post(URL, leadBody(lead.id));
    const next = res.body.data.nextFollowUp;
    expect(next).toMatchObject({ workingDays: 2, basis: 'HOT_LEAD' });
    expect(next.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(`${next.date}T00:00:00Z`).getUTCDay()).not.toBe(0);
    expect(new Date(`${next.date}T00:00:00Z`).getUTCDay()).not.toBe(6);
    expect(next.dueAt).toBe(`${next.date}T04:30:00.000Z`); // 10:00 in Asia/Kolkata
    expect(await prisma.activity.count()).toBe(0); // nothing is created without the user
  });
});
