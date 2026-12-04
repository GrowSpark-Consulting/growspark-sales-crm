import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createTestTenant, type TestTenant } from '../helpers/tenant.js';
import { createSession } from '../../src/lib/session.js';
import { prisma } from '../../src/db/prisma.js';
import { sessionCookieHeader } from '../helpers/http.js';

/**
 * D196: a date-range filter's picked day is that whole day in the
 * organisation's time zone. The organisation here is on Asia/Kolkata
 * (UTC+5:30, the schema default), and the picked day is 3 Dec 2026, which
 * runs from 2026-12-02T18:30:00.000Z to 2026-12-03T18:29:59.999Z.
 */
const MOMENTS = {
  prevDay2355: '2026-12-02T18:25:00.000Z', // 2 Dec 23:55 IST
  day0000: '2026-12-02T18:30:00.000Z', // 3 Dec 00:00:00.000 IST
  day0005: '2026-12-02T18:35:00.000Z', // 3 Dec 00:05 IST
  day2355: '2026-12-03T18:25:00.000Z', // 3 Dec 23:55 IST
  day235959: '2026-12-03T18:29:59.999Z', // 3 Dec 23:59:59.999 IST
  nextDay0000: '2026-12-03T18:30:00.000Z', // 4 Dec 00:00:00.000 IST
  nextDay0005: '2026-12-03T18:35:00.000Z', // 4 Dec 00:05 IST
} as const;
type Moment = keyof typeof MOMENTS;
const ALL = Object.keys(MOMENTS) as Moment[];

interface Filter {
  name: string;
  path: string;
  from: string;
  to: string;
  /** Creates one row per moment; returns moment -> row id. */
  seed: (tenant: TestTenant) => Promise<Map<Moment, string>>;
}

async function seedEach(create: (moment: Moment, at: Date) => Promise<{ id: string }>): Promise<Map<Moment, string>> {
  const ids = new Map<Moment, string>();
  for (const moment of ALL) {
    ids.set(moment, (await create(moment, new Date(MOMENTS[moment]))).id);
  }
  return ids;
}

const FILTERS: Filter[] = [
  {
    name: 'Audit log',
    path: '/api/v1/audit-events',
    from: 'from',
    to: 'to',
    seed: (tenant) =>
      seedEach((moment, at) =>
        prisma.auditEvent.create({
          data: { organizationId: tenant.organization.id, actorId: tenant.adminUser.id, action: 'lead.updated', entityType: 'lead', metadata: { name: moment }, createdAt: at },
        }),
      ),
  },
  {
    name: 'Leads',
    path: '/api/v1/leads',
    from: 'createdFrom',
    to: 'createdTo',
    seed: (tenant) =>
      seedEach((moment, at) =>
        prisma.lead.create({
          // A lead needs an email or a phone (database check constraint).
          data: {
            organizationId: tenant.organization.id,
            firstName: moment,
            sourceId: tenant.leadSource.id,
            email: `lead-${moment}@example.test`,
            emailNormalized: `lead-${moment.toLowerCase()}@example.test`,
            createdAt: at,
          },
        }),
      ),
  },
  {
    name: 'Form submissions',
    path: '/api/v1/enquiries',
    from: 'receivedFrom',
    to: 'receivedTo',
    seed: (tenant) =>
      seedEach((moment, at) =>
        prisma.websiteSubmission.create({
          data: { organizationId: tenant.organization.id, externalId: `range-${moment}`, formType: 'contact', payload: {}, receivedAt: at },
        }),
      ),
  },
];

async function setUp(filter: Filter) {
  const tenant = await createTestTenant('Date Range');
  const ids = await filter.seed(tenant);
  const { token } = await createSession(tenant.organization.id, tenant.adminUser.id);
  const app = createApp();
  const cookie = sessionCookieHeader(token);
  /** The moments a query returns, in MOMENTS order. */
  async function moments(query: string): Promise<Moment[]> {
    const res = await request(app).get(`${filter.path}?pageSize=100&${query}`).set('Cookie', cookie);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const returned = new Set((res.body.data as { id: string }[]).map((row) => row.id));
    return ALL.filter((moment) => returned.has(ids.get(moment)!));
  }
  async function status(query: string): Promise<number> {
    return (await request(app).get(`${filter.path}?${query}`).set('Cookie', cookie)).status;
  }
  return { tenant, moments, status, app, cookie };
}

describe.each(FILTERS)('$name date range: a picked day is the whole day in the organisation time zone (D196)', (filter) => {
  it('"To" includes 00:05 and 23:55 on that day (and its first and last millisecond), and excludes 00:05 the next day', async () => {
    const { moments } = await setUp(filter);
    const result = await moments(`${filter.to}=2026-12-03`);
    expect(result).toEqual(expect.arrayContaining(['day0005', 'day2355']));
    expect(result).not.toContain('nextDay0005');
    expect(result).toEqual(['prevDay2355', 'day0000', 'day0005', 'day2355', 'day235959']);
  });

  it('"From" includes 00:05 and 23:55 on that day (and its first millisecond), and excludes 23:55 the day before', async () => {
    const { moments } = await setUp(filter);
    const result = await moments(`${filter.from}=2026-12-03`);
    expect(result).toEqual(expect.arrayContaining(['day0005', 'day2355']));
    expect(result).not.toContain('prevDay2355');
    expect(result).toEqual(['day0000', 'day0005', 'day2355', 'day235959', 'nextDay0000', 'nextDay0005']);
  });

  it('the same day as "From" and "To" is exactly that day', async () => {
    const { moments } = await setUp(filter);
    expect(await moments(`${filter.from}=2026-12-03&${filter.to}=2026-12-03`)).toEqual(['day0000', 'day0005', 'day2355', 'day235959']);
  });

  it('reads the time zone from the organisation settings, not a fixed zone', async () => {
    const { tenant, moments } = await setUp(filter);
    // New York is UTC-5 in December: 3 Dec runs from 05:00:00.000Z to 4 Dec 04:59:59.999Z.
    await prisma.organization.update({ where: { id: tenant.organization.id }, data: { timezone: 'America/New_York' } });
    expect(await moments(`${filter.from}=2026-12-03&${filter.to}=2026-12-03`)).toEqual(['day2355', 'day235959', 'nextDay0000', 'nextDay0005']);
  });

  it('an exact instant is still used as is', async () => {
    const { moments } = await setUp(filter);
    expect(await moments(`${filter.from}=${MOMENTS.day0005}&${filter.to}=${MOMENTS.day2355}`)).toEqual(['day0005', 'day2355']);
  });

  it('refuses a date that is not a real calendar day, or not a date at all', async () => {
    const { status } = await setUp(filter);
    expect(await status(`${filter.to}=2026-02-30`)).toBe(422);
    expect(await status(`${filter.from}=yesterday`)).toBe(422);
  });
});

describe('the other paths that share these filters', () => {
  it('Audit log: the search (q) applies the same day bounds', async () => {
    const { moments } = await setUp(FILTERS[0]!);
    expect(await moments('q=lead+updated&to=2026-12-03')).toEqual(['prevDay2355', 'day0000', 'day0005', 'day2355', 'day235959']);
    expect(await moments('q=day0005&from=2026-12-03&to=2026-12-03')).toEqual(['day0005']);
    expect(await moments('q=nextDay0005&to=2026-12-03')).toEqual([]);
  });

  it('Leads: the CSV export and the summary strip apply the same day bounds as the list', async () => {
    const { app, cookie } = await setUp(FILTERS[1]!);
    const csv = await request(app).get('/api/v1/leads/export?createdTo=2026-12-03').set('Cookie', cookie);
    expect(csv.status).toBe(200);
    for (const included of ['day0005', 'day2355', 'day235959']) expect(csv.text).toContain(included);
    for (const excluded of ['nextDay0000', 'nextDay0005']) expect(csv.text).not.toContain(excluded);

    const summary = await request(app).get('/api/v1/ai/leads/summary?createdFrom=2026-12-03&createdTo=2026-12-03').set('Cookie', cookie);
    expect(summary.status).toBe(200);
    expect(summary.body.data.total).toBe(4);
  });
});
