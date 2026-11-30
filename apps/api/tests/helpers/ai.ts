import { prisma } from '../../src/db/prisma.js';
import { ROLE_PERMISSIONS, ROLES, type Permission } from '@growspark/shared';
import type { TestTenant } from './tenant.js';

/**
 * Both built-in roles hold every non-admin permission, so a "user without
 * permission X" cannot be made from real data. Temporarily take permissions
 * away from a role for the duration of `run`, then always restore them.
 */
export async function withoutPermissions<T>(role: ROLES, removed: Permission[], run: () => Promise<T>): Promise<T> {
  const table = ROLE_PERMISSIONS as unknown as Record<ROLES, readonly Permission[]>;
  const original = table[role];
  table[role] = original.filter((permission) => !removed.includes(permission));
  try {
    return await run();
  } finally {
    table[role] = original;
  }
}

/** A lead with every kind of personal detail, so tests can prove what is and is not sent. */
export async function createAiTestLead(tenant: TestTenant, overrides: Record<string, unknown> = {}) {
  return prisma.lead.create({
    data: {
      organizationId: tenant.organization.id,
      firstName: 'Meera',
      lastName: 'Iyer',
      email: 'meera@prospect.example',
      emailNormalized: 'meera@prospect.example',
      phone: '+919876543210',
      phoneNormalized: '+919876543210',
      companyName: 'Iyer Textiles',
      jobTitle: 'Operations Head',
      sourceId: tenant.leadSource.id,
      requirement: 'We want to automate our order tracking workflow.',
      ...overrides,
    },
  });
}

export async function createAiTestDeal(tenant: TestTenant) {
  const organizationId = tenant.organization.id;
  const company = await prisma.company.create({ data: { organizationId, name: 'Rao Foods', nameNormalized: 'rao foods' } });
  const contact = await prisma.contact.create({
    data: {
      organizationId,
      companyId: company.id,
      firstName: 'Asha',
      lastName: 'Rao',
      email: 'asha@raofoods.example',
      emailNormalized: 'asha@raofoods.example',
      phone: '+919812345678',
      phoneNormalized: '+919812345678',
    },
  });
  const deal = await prisma.deal.create({
    data: {
      organizationId,
      name: 'Rao Foods workflow automation',
      companyId: company.id,
      pipelineId: tenant.pipeline.id,
      stageId: tenant.stages[2]!.id,
      probability: tenant.stages[2]!.probability,
      value: '250000.00',
      ownerId: tenant.adminUser.id,
    },
  });
  await prisma.dealContact.create({ data: { organizationId, dealId: deal.id, contactId: contact.id, isPrimary: true } });
  return { company, contact, deal };
}
