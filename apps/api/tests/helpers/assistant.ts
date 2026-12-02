import { ROLES } from '@growspark/shared';
import { prisma } from '../../src/db/prisma.js';
import type { ToolContext } from '../../src/modules/ai/assistant/tools.js';
import type { TestTenant } from './tenant.js';

/**
 * Fixtures for the AI assistant tests (AI Day 3). Every record carries an
 * email and a phone where the model allows one, so tests can prove the tools
 * never pass them on.
 */

export const TZ = 'Asia/Kolkata';

/** The organisation's today as YYYY-MM-DD, offset by `days`. */
export function dayKey(days = 0, now = new Date()): string {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const date = new Date(`${key}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function toolContext(tenant: TestTenant, role: 'admin' | 'staff' = 'admin', now = new Date()): ToolContext {
  const user = role === 'admin' ? tenant.adminUser : tenant.staffUser;
  return {
    ctx: { userId: user.id, orgId: tenant.organization.id, role: role === 'admin' ? ROLES.ADMIN : ROLES.STAFF },
    now,
    timeZone: TZ,
    currency: 'INR',
  };
}

export async function createSource(tenant: TestTenant, name: string) {
  return prisma.leadSource.create({ data: { organizationId: tenant.organization.id, name, sortOrder: 5 } });
}

let counter = 0;

export async function createLead(tenant: TestTenant, overrides: Record<string, unknown> = {}) {
  counter += 1;
  return prisma.lead.create({
    data: {
      organizationId: tenant.organization.id,
      firstName: `Lead${counter}`,
      lastName: 'Sample',
      email: `lead${counter}@private.example`,
      emailNormalized: `lead${counter}@private.example`,
      phone: '+919800012345',
      phoneNormalized: '+919800012345',
      companyName: `Company ${counter}`,
      sourceId: tenant.leadSource.id,
      requirement: 'SECRET-REQUIREMENT text that must never reach the model',
      notes: 'SECRET-NOTES text that must never reach the model',
      ...(overrides.status === 'CONVERTED' ? { convertedAt: new Date() } : {}),
      ...overrides,
    },
  });
}

export async function createCompany(tenant: TestTenant, name: string) {
  return prisma.company.create({
    data: {
      organizationId: tenant.organization.id,
      name,
      nameNormalized: name.toLowerCase(),
      email: 'office@company-private.example',
      phone: '+919811112222',
      industry: 'Manufacturing',
    },
  });
}

export async function createDeal(
  tenant: TestTenant,
  overrides: { name: string; companyId: string; stageIndex?: number; value?: string; expectedCloseDate?: string; ownerId?: string; status?: 'OPEN' | 'WON' | 'LOST'; closedAt?: Date },
) {
  const stage = tenant.stages[overrides.stageIndex ?? 0]!;
  return prisma.deal.create({
    data: {
      organizationId: tenant.organization.id,
      name: overrides.name,
      companyId: overrides.companyId,
      pipelineId: tenant.pipeline.id,
      stageId: stage.id,
      probability: stage.probability,
      value: overrides.value ?? '100000.00',
      ownerId: overrides.ownerId ?? tenant.adminUser.id,
      status: overrides.status ?? 'OPEN',
      ...(overrides.closedAt ? { closedAt: overrides.closedAt } : {}),
      ...(overrides.status === 'LOST' ? { lostReason: 'PRICE' } : {}),
      ...(overrides.expectedCloseDate ? { expectedCloseDate: new Date(`${overrides.expectedCloseDate}T00:00:00.000Z`) } : {}),
    },
  });
}

export async function createTask(
  tenant: TestTenant,
  overrides: { subject: string; dueAt: Date; type?: 'TASK' | 'CALL' | 'MEETING'; status?: 'OPEN' | 'DONE'; assigneeId?: string; leadId?: string; dealId?: string },
) {
  // Every activity must be linked to a record (activities_has_link).
  const leadId = overrides.leadId ?? (overrides.dealId ? undefined : (await createLead(tenant, { firstName: 'Linked' })).id);
  return prisma.activity.create({
    data: {
      organizationId: tenant.organization.id,
      type: overrides.type ?? 'TASK',
      subject: overrides.subject,
      description: 'SECRET-DESCRIPTION text that must never reach the model',
      status: overrides.status ?? 'OPEN',
      ...(overrides.status === 'DONE' ? { completedAt: new Date() } : {}),
      dueAt: overrides.dueAt,
      assigneeId: overrides.assigneeId ?? tenant.adminUser.id,
      createdById: tenant.adminUser.id,
      ...(leadId ? { leadId } : {}),
      ...(overrides.dealId ? { dealId: overrides.dealId } : {}),
    },
  });
}

/** Usage rows as if earlier AI calls had happened (for the limit tests). */
export async function seedUsage(tenant: TestTenant, count: number, options: { userId?: string; secondsAgo?: number } = {}) {
  const createdAt = new Date(Date.now() - (options.secondsAgo ?? 5) * 1000);
  await prisma.aiUsageLog.createMany({
    data: Array.from({ length: count }, () => ({
      organizationId: tenant.organization.id,
      userId: options.userId ?? tenant.adminUser.id,
      feature: 'FOLLOW_UP' as const,
      model: 'fake-model',
      latencyMs: 10,
      status: 'OK' as const,
      createdAt,
    })),
  });
}

/** The strings that must never appear in anything sent to the model. */
export const PRIVATE_MARKERS = ['@private.example', '@company-private.example', '9800012345', '9811112222', 'SECRET-'];
