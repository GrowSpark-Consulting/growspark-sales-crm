import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  ROLES,
  listCompaniesQuerySchema,
  listContactsQuerySchema,
  listDealsQuerySchema,
  listLeadsQuerySchema,
} from '@growspark/shared';
import { prisma } from '../../src/db/prisma.js';
import { runAssistantTool } from '../../src/modules/ai/assistant/assistant.service.js';
import { countText } from '../../src/modules/ai/assistant/tools.js';
import { listCompanies } from '../../src/modules/companies/companies.service.js';
import { listContacts } from '../../src/modules/contacts/contacts.service.js';
import { listLeads } from '../../src/modules/leads/leads.service.js';
import { listDeals } from '../../src/modules/deals/deals.service.js';
import { createTestTenant, createTwoTestTenants, type TestTenant } from '../helpers/tenant.js';
import { withoutPermissions } from '../helpers/ai.js';
import { PRIVATE_MARKERS, createCompany, createDeal, createLead, toolContext } from '../helpers/assistant.js';

/**
 * D143/D144: search_records counts and lists with exact, labelled, per-type
 * totals that equal what each list page shows. Regression for the "16
 * companies" answer: the Day 3 tool returned one total summed across every
 * record type (each capped at 5, plus 1 if any had more), and its 10 rows were
 * all leads and contacts, so the model called that number "companies".
 */

type Totals = Record<string, { total: number; shown: number; text: string }>;

async function search(tc: ReturnType<typeof toolContext>, args: Record<string, unknown>) {
  const outcome = await runAssistantTool(tc, { name: 'search_records', args });
  return {
    ...outcome,
    totals: outcome.result.totals as Totals,
    rows: (outcome.result.rows ?? []) as { type: string; id: string; label: string }[],
    json: JSON.stringify(outcome.result),
  };
}

/** The user's situation: 5 companies, many leads and contacts whose company names contain "Company". */
async function seedLikeTheBugReport(tenant: TestTenant) {
  const names = ['Acme Company', 'Bharat Company', 'Nova Labs', 'Orbit Works', 'Zen Foods'];
  const companies = [];
  for (const name of names) companies.push(await createCompany(tenant, name));
  await createCompany(tenant, 'Archived Company').then((company) => prisma.company.update({ where: { id: company.id }, data: { archivedAt: new Date() } }));
  for (let i = 0; i < 7; i += 1) await createLead(tenant, { companyName: `Lead Company ${i}` });
  await createLead(tenant, { companyName: 'Archived Lead Company', archivedAt: new Date() });
  await createLead(tenant, { companyName: 'Converted Company', status: 'CONVERTED' });
  for (let i = 0; i < 6; i += 1) {
    await prisma.contact.create({
      data: { organizationId: tenant.organization.id, companyId: companies[i % 2]!.id, firstName: `Person${i}`, email: `p${i}@private.example`, emailNormalized: `p${i}@private.example` },
    });
  }
  await createDeal(tenant, { name: 'Acme Company rollout', companyId: companies[0]!.id });
  await createDeal(tenant, { name: 'Zen won', companyId: companies[4]!.id, status: 'WON', closedAt: new Date(), stageIndex: 4 });
  return companies;
}

describe('search_records: the "16 companies" regression', () => {
  it('a word search reports exact totals per type, each labelled, never one mixed number', async () => {
    const tenant = await createTestTenant();
    await seedLikeTheBugReport(tenant);
    const out = await search(toolContext(tenant), { query: 'company' });

    expect(out.result).not.toHaveProperty('total');
    expect(out.totals.companies).toEqual({ total: 2, shown: 2, text: '2 companies match "company", showing 2.' });
    expect(out.totals.leads).toMatchObject({ total: 8, shown: 2 });
    expect(out.totals.leads!.text).toBe('8 leads match "company", showing 1-2.');
    expect(out.totals.contacts).toMatchObject({ total: 6 });
    expect(out.rows.filter((row) => row.type === 'company').map((row) => row.label).sort()).toEqual(['Acme Company', 'Bharat Company']);
    expect(out.result.truncated).toBe(true);
  });

  it('"how many companies" in one call: the exact active total with ready-made wording', async () => {
    const tenant = await createTestTenant();
    await seedLikeTheBugReport(tenant);
    const out = await search(toolContext(tenant), { type: 'companies' });
    expect(out.totals).toEqual({ companies: { total: 5, shown: 5, text: '5 companies in total, showing 5.' } });
    expect(out.result.count_text).toBe('5 companies in total, showing 5.');
    expect(out.rows).toHaveLength(5);
    expect(out.rows.every((row) => row.type === 'company')).toBe(true);
    expect(out.json).not.toContain('Archived Company');
    for (const marker of PRIVATE_MARKERS) expect(out.json).not.toContain(marker);
  });
});

describe('search_records totals equal the list pages', () => {
  it('companies, contacts, leads and deals: the same numbers as each page\'s own service', async () => {
    const tenant = await createTestTenant();
    await seedLikeTheBugReport(tenant);
    const tc = toolContext(tenant);
    const [companies, contacts, leads, deals] = await Promise.all([
      listCompanies(tc.ctx, listCompaniesQuerySchema.parse({})),
      listContacts(tc.ctx, listContactsQuerySchema.parse({})),
      listLeads(tc.ctx, listLeadsQuerySchema.parse({})),
      listDeals(tc.ctx, listDealsQuerySchema.parse({})),
    ]);
    const all = await search(tc, {});
    expect(all.totals.companies!.total).toBe(companies.meta.total);
    expect(all.totals.contacts!.total).toBe(contacts.meta.total);
    expect(all.totals.leads!.total).toBe(leads.meta.total);
    expect(all.totals.deals!.total).toBe(deals.meta.total);
    // And the actual numbers (archived left out; converted leads and won deals counted, as on the pages).
    expect([companies.meta.total, contacts.meta.total, leads.meta.total, deals.meta.total]).toEqual([5, 6, 8, 2]);
    for (const [type, key] of [['company', 'companies'], ['contact', 'contacts'], ['lead', 'leads'], ['deal', 'deals']] as const) {
      expect((await search(tc, { type })).totals[key]!.total).toBe(all.totals[key]!.total);
    }
  });

  it("another organisation's records are never counted or listed", async () => {
    const [tenant, other] = await createTwoTestTenants();
    await createCompany(tenant, 'Mine One');
    await seedLikeTheBugReport(other);
    const out = await search(toolContext(tenant), { type: 'company' });
    expect(out.totals.companies).toEqual({ total: 1, shown: 1, text: '1 company in total, showing 1.' });
    expect(out.json).not.toContain('Acme');
    const all = await search(toolContext(tenant), {});
    expect(all.totals.leads!.total).toBe(0);
    expect(all.totals.leads!.text).toBe('No leads yet.');
  });
});

describe('search_records listing and paging', () => {
  it('lists 10 at a time; offset pages through; the note says how to get more', async () => {
    const tenant = await createTestTenant();
    for (let i = 0; i < 13; i += 1) await createCompany(tenant, `Firm ${String(i).padStart(2, '0')}`);
    const tc = toolContext(tenant);

    const first = await search(tc, { type: 'company' });
    expect(first.rows).toHaveLength(10);
    expect(first.totals.companies!.text).toBe('13 companies in total, showing 1-10.');
    expect(String(first.result.note)).toContain('offset 10');

    const second = await search(tc, { type: 'company', offset: 10 });
    expect(second.rows).toHaveLength(3);
    // The two pages never overlap and together are every company.
    expect(new Set([...first.rows, ...second.rows].map((row) => row.label)).size).toBe(13);
    expect(second.totals.companies!.text).toBe('13 companies in total, showing 11-13.');
    expect(second.result.truncated).toBe(false);

    const past = await search(tc, { type: 'company', offset: 20 });
    expect(past.totals.companies!.text).toBe('13 companies in total; none on this page (the list ends at 13).');
  });

  it('a query with a type narrows to that type; nothing found reads plainly', async () => {
    const tenant = await createTestTenant();
    await createCompany(tenant, 'Acme Labs');
    await createLead(tenant, { companyName: 'Acme Labs' });
    const tc = toolContext(tenant);
    const companies = await search(tc, { type: 'company', query: 'acme' });
    expect(companies.totals).toEqual({ companies: { total: 1, shown: 1, text: '1 company matches "acme", showing 1.' } });
    const none = await search(tc, { type: 'deal', query: 'acme' });
    expect(none.totals.deals!.text).toBe('No deals match "acme".');
  });

  it('a type the role cannot read is refused; with no type, it is left out and named', async () => {
    const tenant = await createTestTenant();
    await createCompany(tenant, 'Hidden Co');
    const staff = toolContext(tenant, 'staff');
    const denied = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.COMPANIES_READ], () => search(staff, { type: 'company' }));
    expect(denied.result).toMatchObject({ error: 'not_allowed' });
    const all = await withoutPermissions(ROLES.STAFF, [PERMISSIONS.COMPANIES_READ], () => search(staff, {}));
    expect(all.totals).not.toHaveProperty('companies');
    expect(all.result.not_shown_no_access).toEqual(['companies']);
    expect(all.json).not.toContain('Hidden Co');
  });
});

describe('count wording', () => {
  it('singular, plural, empty and paged forms', () => {
    expect(countText(5, 5, ['company', 'companies'], 'in total')).toBe('5 companies in total, showing 5.');
    expect(countText(1, 1, ['deal', 'deals'], 'match')).toBe('1 deal matches, showing 1.');
    expect(countText(0, 0, ['lead', 'leads'], 'in total')).toBe('No leads yet.');
    expect(countText(12, 10, ['lead', 'leads'], 'match')).toBe('12 leads match, showing 1-10.');
  });

  it('every list tool carries count_text', async () => {
    const tenant = await createTestTenant();
    const company = await createCompany(tenant, 'Acme');
    await createDeal(tenant, { name: 'A', companyId: company.id, value: '1000.00' });
    const tc = toolContext(tenant);
    const texts = await Promise.all(
      [
        ['list_leads', {}],
        ['lead_stats', { group_by: 'source' }],
        ['list_deals', {}],
        ['pipeline_summary', {}],
        ['revenue_summary', {}],
        ['list_tasks', {}],
      ].map(async ([name, args]) => (await runAssistantTool(tc, { name: name as string, args: args as Record<string, unknown> })).result.count_text),
    );
    expect(texts).toEqual([
      'No leads match.',
      expect.stringMatching(/^0 leads created from \d{4}-\d{2}-01 to /),
      '1 deal matches, showing 1. Total value of all 1 matching deal: ₹ 1,000.00.',
      '1 open deal worth ₹ 1,000.00 (weighted ₹ 100.00).',
      expect.stringMatching(/^₹ 0\.00 won from 0 deals between /),
      'No open tasks match.',
    ]);
  });
});
