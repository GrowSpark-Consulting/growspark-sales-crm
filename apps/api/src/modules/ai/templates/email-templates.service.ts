import {
  EMAIL_TEMPLATE_LIMIT,
  emailTemplatePurposeSchema,
  type CreateEmailTemplateInput,
  type EmailTemplate,
  type RenameEmailTemplateInput,
} from '@growspark/shared';
import type { EmailTemplate as EmailTemplateRow } from '../../../generated/prisma/client.js';
import { prisma } from '../../../db/prisma.js';
import { ApiError } from '../../../middleware/error-handler.js';
import { writeAudit } from '../../../lib/audit.js';
import { scoped } from '../../../lib/scoped.js';
import type { RequestContext } from '../../../lib/context.js';

/**
 * Saved favourite templates for the AI draft panel (D173). Personal: every
 * query is scoped by the organisation AND the signed-in user, so a user only
 * ever sees, renames or deletes their own; anyone else's id is a plain 404
 * (nothing reveals that it exists). Writes carry their audit row in the same
 * transaction; the audit keeps the template's name only, never its text.
 */

const own = (ctx: RequestContext) => ({ ...scoped(ctx), userId: ctx.userId });

const purposeOrNull = emailTemplatePurposeSchema.nullable().catch(null);

function toResponse(row: EmailTemplateRow): EmailTemplate {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    body: row.body,
    language: row.language,
    purpose: purposeOrNull.parse(row.purpose),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Template not found');

export async function listEmailTemplates(ctx: RequestContext): Promise<EmailTemplate[]> {
  const rows = await prisma.emailTemplate.findMany({ where: own(ctx), orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }] });
  return rows.map(toResponse);
}

export async function createEmailTemplate(ctx: RequestContext, input: CreateEmailTemplateInput): Promise<EmailTemplate> {
  const id = await prisma.$transaction(async (tx) => {
    const count = await tx.emailTemplate.count({ where: own(ctx) });
    if (count >= EMAIL_TEMPLATE_LIMIT) {
      throw new ApiError(409, 'CONFLICT', `You can keep up to ${EMAIL_TEMPLATE_LIMIT} templates. Delete one to save another.`);
    }
    const row = await tx.emailTemplate.create({
      data: {
        organizationId: ctx.orgId,
        userId: ctx.userId,
        name: input.name,
        subject: input.subject,
        body: input.body,
        language: input.language,
        purpose: input.purpose,
      },
    });
    await writeAudit(tx, ctx, { action: 'email_template.created', entityType: 'email_template', entityId: row.id, metadata: { name: row.name } });
    return row.id;
  });
  // Read after commit, never inside the transaction's client (pg deprecation, PROJECT-STATE §10).
  return toResponse(await prisma.emailTemplate.findUniqueOrThrow({ where: { id } }));
}

export async function renameEmailTemplate(ctx: RequestContext, id: string, input: RenameEmailTemplateInput): Promise<EmailTemplate> {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.emailTemplate.findFirst({ where: { id, ...own(ctx) }, select: { name: true } });
    if (!existing) throw notFound();
    await tx.emailTemplate.update({ where: { id }, data: { name: input.name } });
    await writeAudit(tx, ctx, {
      action: 'email_template.renamed',
      entityType: 'email_template',
      entityId: id,
      metadata: { oldName: existing.name, newName: input.name },
    });
  });
  return toResponse(await prisma.emailTemplate.findUniqueOrThrow({ where: { id } }));
}

export async function deleteEmailTemplate(ctx: RequestContext, id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.emailTemplate.findFirst({ where: { id, ...own(ctx) }, select: { name: true } });
    if (!existing) throw notFound();
    await tx.emailTemplate.delete({ where: { id } });
    await writeAudit(tx, ctx, { action: 'email_template.deleted', entityType: 'email_template', entityId: id, metadata: { name: existing.name } });
  });
}
