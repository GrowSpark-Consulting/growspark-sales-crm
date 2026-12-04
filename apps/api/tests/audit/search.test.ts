import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AUDIT_ACTION_LABELS, auditSearchWords } from '@growspark/shared';
import { createApp } from '../../src/app.js';
import { createTestTenant, type TestTenant } from '../helpers/tenant.js';
import { createSession } from '../../src/lib/session.js';
import { prisma } from '../../src/db/prisma.js';
import { sessionCookieHeader } from '../helpers/http.js';

const DAY = 24 * 60 * 60 * 1000;

interface Seeded {
  tenant: TestTenant;
  cookie: string;
  ids: Record<string, string>;
  scoredLeadId: string;
}

/** One organisation with a known set of audit rows, written directly (the search reads rows; how they were written is covered elsewhere). */
async function seed(): Promise<Seeded> {
  const tenant = await createTestTenant('Audit Search');
  await prisma.user.update({ where: { id: tenant.adminUser.id }, data: { name: 'Demo Admin' } });
  const orgId = tenant.organization.id;
  const admin = tenant.adminUser.id;
  const scoredLeadId = randomUUID();

  const rows = {
    apiKeyCreated: { actorId: admin, action: 'apiKey.created', entityType: 'apiKey', metadata: { name: 'Website', keyPrefix: 'gsk_ab12' } },
    apiKeyRevoked: { actorId: admin, action: 'apiKey.revoked', entityType: 'apiKey', metadata: { keyPrefix: 'gsk_ab12' } },
    leadScored: { actorId: admin, action: 'lead.scored', entityType: 'lead', entityId: scoredLeadId, metadata: { aiScore: 40, aiScoreBand: 'WARM', aiScoreMethod: 'AI' } },
    oldLeadScored: { actorId: admin, action: 'lead.scored', entityType: 'lead', metadata: { aiScore: 21, aiScoreBand: 'COLD' }, createdAt: new Date(Date.now() - 10 * DAY) },
    taskCreated: { actorId: admin, action: 'activity.created', entityType: 'activity', metadata: { type: 'TASK' } },
    leadUpdated: { actorId: tenant.staffUser.id, action: 'lead.updated', entityType: 'lead', metadata: { changedFields: ['firstName', 'email'] } },
    hidden: { actorId: tenant.staffUser.id, action: 'company.updated', entityType: 'company', metadata: { secretNote: 'hiddenneedle', changedFields: ['name'] } },
    intake: { actorId: null, action: 'intake.spam', entityType: 'websiteSubmission', metadata: { submissionId: 'x' } },
  } as const;

  const ids: Record<string, string> = {};
  for (const [key, row] of Object.entries(rows)) {
    const created = await prisma.auditEvent.create({
      data: {
        organizationId: orgId,
        actorId: row.actorId,
        action: row.action,
        entityType: row.entityType,
        entityId: 'entityId' in row ? row.entityId : randomUUID(),
        metadata: row.metadata,
        ...('createdAt' in row ? { createdAt: row.createdAt } : {}),
      },
    });
    ids[key] = created.id;
  }

  const { token } = await createSession(orgId, admin);
  return { tenant, cookie: sessionCookieHeader(token), ids, scoredLeadId };
}

describe('GET /api/v1/audit-events?q= (plain-words search, D193)', () => {
  let s: Seeded;
  const app = createApp();

  // The test setup empties the database before every test, so each test seeds its own rows.
  beforeEach(async () => {
    s = await seed();
    // A second organisation with look-alike rows, which must never appear.
    const other = await createTestTenant('Audit Search Other');
    await prisma.user.update({ where: { id: other.adminUser.id }, data: { name: 'Demo Admin' } });
    for (const action of ['apiKey.created', 'lead.scored', 'activity.created']) {
      await prisma.auditEvent.create({
        data: {
          organizationId: other.organization.id,
          actorId: other.adminUser.id,
          action,
          entityType: action.split('.')[0]!,
          entityId: randomUUID(),
          metadata: { type: 'TASK' },
        },
      });
    }
  });

  async function search(q: string, extra = ''): Promise<{ status: number; ids: string[]; total: number }> {
    const res = await request(app)
      .get(`/api/v1/audit-events?q=${encodeURIComponent(q)}${extra}`)
      .set('Cookie', s.cookie);
    return {
      status: res.status,
      ids: (res.body.data ?? []).map((e: { id: string }) => e.id),
      total: res.body.meta?.total ?? -1,
    };
  }

  function idsOf(...keys: string[]): string[] {
    return keys.map((key) => s.ids[key]!);
  }

  it.each(['api keys', 'api key', 'apikey', 'api_key', 'API-Keys', 'the API keys'])(
    'finds the API key events for "%s"',
    async (term) => {
      const result = await search(term);
      expect(result.status).toBe(200);
      expect(result.ids).toEqual(expect.arrayContaining(idsOf('apiKeyCreated', 'apiKeyRevoked')));
      expect(result.ids).toHaveLength(2);
      expect(result.total).toBe(2);
    },
  );

  it('matches the table label and the code: "lead scored", "scored", "Lead_Scored"', async () => {
    for (const term of ['lead scored', 'scored', 'Lead_Scored', 'scored lead']) {
      const result = await search(term);
      expect(result.ids.sort()).toEqual(idsOf('leadScored', 'oldLeadScored').sort());
    }
  });

  it('matches the actor name, case-insensitive, words in any order', async () => {
    const byName = await search('Demo Admin');
    expect(byName.ids.sort()).toEqual(idsOf('apiKeyCreated', 'apiKeyRevoked', 'leadScored', 'oldLeadScored', 'taskCreated').sort());
    const reversed = await search('admin demo');
    expect(reversed.ids.sort()).toEqual(byName.ids.sort());
  });

  it('matches "System" for events with no actor', async () => {
    const result = await search('system');
    expect(result.ids).toEqual(idsOf('intake'));
  });

  it('matches values and key names in the details: "task", "warm", "changedFields email"', async () => {
    expect((await search('task')).ids).toEqual(idsOf('taskCreated'));
    expect((await search('WARM')).ids).toEqual(idsOf('leadScored'));
    expect((await search('changed fields email')).ids).toEqual(idsOf('leadUpdated'));
  });

  it('combines words across fields: "demo task" finds the task, "task scored" finds nothing', async () => {
    expect((await search('demo task')).ids).toEqual(idsOf('taskCreated'));
    expect((await search('task scored')).ids).toEqual([]);
  });

  it('matches the record type by its friendly name ("form submissions") and a record id prefix', async () => {
    expect((await search('form submissions')).ids).toEqual(idsOf('intake'));
    expect((await search(s.scoredLeadId.slice(0, 8))).ids).toEqual(idsOf('leadScored'));
    // The table shows "Lead 01a1f761…"; pasting that still works.
    expect((await search(`Lead ${s.scoredLeadId.slice(0, 8)}…`)).ids).toEqual(idsOf('leadScored'));
  });

  it('returns an empty page, not an error, when nothing matches', async () => {
    const result = await search('nothing-like-this-exists');
    expect(result).toEqual({ status: 200, ids: [], total: 0 });
  });

  it('never searches a metadata key the API hides', async () => {
    expect((await search('hiddenneedle')).ids).toEqual([]);
    expect((await search('secretNote')).ids).toEqual([]);
  });

  it('treats wildcard characters as separators, never as wildcards', async () => {
    expect((await search('%')).ids).toEqual([]);
    expect((await search('_')).ids).toEqual([]);
    expect((await search('%%%')).total).toBe(0);
    expect((await search('%scored%')).ids.sort()).toEqual(idsOf('leadScored', 'oldLeadScored').sort());
    expect((await search("'; DROP TABLE audit_events; --")).status).toBe(200);
  });

  it('is scoped to the caller organisation', async () => {
    for (const term of ['api key', 'lead scored', 'task', 'Demo Admin']) {
      const result = await search(term);
      const rows = await prisma.auditEvent.findMany({ where: { id: { in: result.ids } } });
      expect(rows.every((row) => row.organizationId === s.tenant.organization.id)).toBe(true);
    }
  });

  it('combines with the actor and date filters, and pages with an exact total', async () => {
    const byStaff = await search('lead', `&actorId=${s.tenant.staffUser.id}`);
    expect(byStaff.ids).toEqual(idsOf('leadUpdated'));

    const recent = await search('scored', `&from=${new Date(Date.now() - 5 * DAY).toISOString()}`);
    expect(recent.ids).toEqual(idsOf('leadScored'));
    const old = await search('scored', `&to=${new Date(Date.now() - 5 * DAY).toISOString()}`);
    expect(old.ids).toEqual(idsOf('oldLeadScored'));

    const page1 = await search('demo admin', '&pageSize=2&page=1');
    const page3 = await search('demo admin', '&pageSize=2&page=3');
    expect(page1.ids).toHaveLength(2);
    expect(page1.total).toBe(5);
    expect(page3.ids).toEqual(idsOf('oldLeadScored'));
  });

  it('a blank q is the full list; a term over 100 characters is refused', async () => {
    const blank = await search('   ');
    const full = await request(app).get('/api/v1/audit-events').set('Cookie', s.cookie);
    expect(blank.total).toBe(full.body.meta.total);
    expect((await search('a'.repeat(101))).status).toBe(422);
  });

  it('still refuses a Staff user', async () => {
    const { token } = await createSession(s.tenant.organization.id, s.tenant.staffUser.id);
    const res = await request(app).get('/api/v1/audit-events?q=lead').set('Cookie', sessionCookieHeader(token));
    expect(res.status).toBe(403);
  });
});

describe('auditSearchWords', () => {
  it('normalises separators, plurals and a leading "the"', () => {
    expect(auditSearchWords('The API-Keys')).toEqual(['api', 'key']);
    expect(auditSearchWords('api_key')).toEqual(['api', 'key']);
    expect(auditSearchWords('Form submissions')).toEqual(['form', 'submission']);
    expect(auditSearchWords('the')).toEqual(['the']);
    expect(auditSearchWords('address status')).toEqual(['address', 'statu']);
    expect(auditSearchWords('%_')).toEqual([]);
  });
});

/** Every action code a service writes has a label, so the table and the search never fall back for a real event. */
describe('AUDIT_ACTION_LABELS', () => {
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === 'generated' ? [] : sourceFiles(path);
      return path.endsWith('.ts') ? [path] : [];
    });
  }

  it('covers every action code written in apps/api/src', () => {
    const srcDir = fileURLToPath(new URL('../../src', import.meta.url));
    const prefixes = new Set(Object.keys(AUDIT_ACTION_LABELS).map((code) => code.split('.')[0]));
    const codes = new Set<string>();
    for (const file of sourceFiles(srcDir)) {
      const text = readFileSync(file, 'utf8');
      if (!/writeAudit|writeIntakeAudit/.test(text)) continue;
      for (const match of text.matchAll(/'([a-zA-Z_]+)\.([a-z_]+)'/g)) {
        if (prefixes.has(match[1]!)) codes.add(`${match[1]}.${match[2]}`);
      }
    }
    expect(codes.size).toBeGreaterThan(50);
    const missing = [...codes].filter((code) => !(code in AUDIT_ACTION_LABELS));
    expect(missing).toEqual([]);
  });
});
