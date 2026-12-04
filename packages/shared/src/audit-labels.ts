/**
 * The audit log's display names, in one place (D193). The Activity table
 * renders actions and record types with these, and the API's audit search
 * matches against the same strings, so a search can never disagree with
 * what the table shows.
 */

/** Stored entity type -> what people call it. The plural is there so "API keys" or "Form submissions" match too. */
export const AUDIT_ENTITY_TYPE_LABELS: Readonly<Record<string, { singular: string; plural: string }>> = {
  activity: { singular: 'Activity', plural: 'Activities' },
  apiKey: { singular: 'API key', plural: 'API keys' },
  company: { singular: 'Company', plural: 'Companies' },
  contact: { singular: 'Contact', plural: 'Contacts' },
  deal: { singular: 'Deal', plural: 'Deals' },
  email_template: { singular: 'Email template', plural: 'Email templates' },
  lead: { singular: 'Lead', plural: 'Leads' },
  lead_source: { singular: 'Lead source', plural: 'Lead sources' },
  organization: { singular: 'Organisation', plural: 'Organisations' },
  pipeline_stage: { singular: 'Pipeline stage', plural: 'Pipeline stages' },
  quotation: { singular: 'Quotation', plural: 'Quotations' },
  user: { singular: 'User', plural: 'Users' },
  websiteSubmission: { singular: 'Form submission', plural: 'Form submissions' },
};

/**
 * Every action code the API writes today -> the label the table shows. A
 * test in apps/api reads the source for action codes and fails if one is
 * missing here; an unknown code still gets a readable label from
 * auditActionLabel's fallback.
 */
export const AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  'activity.created': 'Activity created',
  'activity.updated': 'Activity updated',
  'activity.completed': 'Activity completed',
  'activity.cancelled': 'Activity cancelled',
  'apiKey.created': 'API key created',
  'apiKey.revoked': 'API key revoked',
  'apiKey.rotated': 'API key rotated',
  'company.created': 'Company created',
  'company.updated': 'Company updated',
  'company.archived': 'Company archived',
  'company.restored': 'Company restored',
  'contact.created': 'Contact created',
  'contact.updated': 'Contact updated',
  'contact.archived': 'Contact archived',
  'contact.restored': 'Contact restored',
  'deal.created': 'Deal created',
  'deal.updated': 'Deal updated',
  'deal.archived': 'Deal archived',
  'deal.restored': 'Deal restored',
  'deal.reopened': 'Deal reopened',
  'deal.won': 'Deal won',
  'deal.lost': 'Deal lost',
  'deal.stage_changed': 'Deal stage changed',
  'deal.contacts_updated': 'Deal contacts updated',
  'email_template.created': 'Email template created',
  'email_template.renamed': 'Email template renamed',
  'email_template.deleted': 'Email template deleted',
  'enquiry.archived': 'Form submission archived',
  'enquiry.restored': 'Form submission restored',
  'enquiry.marked_spam': 'Form submission marked as spam',
  'import.completed': 'Import completed',
  'intake.lead_created': 'Form submission received, lead created',
  'intake.rejected': 'Form submission rejected',
  'intake.spam': 'Form submission flagged as spam',
  'lead.created': 'Lead created',
  'lead.updated': 'Lead updated',
  'lead.archived': 'Lead archived',
  'lead.restored': 'Lead restored',
  'lead.converted': 'Lead converted',
  'lead.scored': 'Lead scored',
  'lead.status_changed': 'Lead status changed',
  'lead.priority_override_set': 'Lead priority override set',
  'lead.priority_override_cleared': 'Lead priority override cleared',
  'lead_source.created': 'Lead source created',
  'lead_source.updated': 'Lead source updated',
  'lead_source.deactivated': 'Lead source deactivated',
  'lead_source.reactivated': 'Lead source reactivated',
  'lead_source.reordered': 'Lead sources reordered',
  'organization.details_updated': 'Organisation details updated',
  'pipeline_stage.created': 'Pipeline stage created',
  'pipeline_stage.updated': 'Pipeline stage updated',
  'pipeline_stage.deleted': 'Pipeline stage deleted',
  'pipeline_stage.reordered': 'Pipeline stages reordered',
  'quotation.created': 'Quotation created',
  'quotation.updated': 'Quotation updated',
  'quotation.duplicated': 'Quotation duplicated',
  'quotation.status_changed': 'Quotation status changed',
  'quotation.expired': 'Quotation expired',
  'quotation.archived': 'Quotation archived',
  'quotation.restored': 'Quotation restored',
  'user.created': 'User created',
  'user.updated': 'User updated',
  'user.role_changed': 'User role changed',
  'user.deactivated': 'User deactivated',
  'user.reactivated': 'User reactivated',
  'user.password_changed': 'User password changed',
  'user.password_reset': 'User password reset',
};

function capitalise(text: string): string {
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text;
}

/** "lead" -> "Lead", "apiKey" -> "API key"; an unknown type is shown with its separators as spaces. */
export function auditEntityTypeLabel(entityType: string): string {
  return AUDIT_ENTITY_TYPE_LABELS[entityType]?.singular ?? capitalise(entityType.replace(/[_.]+/g, ' ').trim());
}

/** "lead.scored" -> "Lead scored". An unknown code falls back to "<type label> <verb words>". */
export function auditActionLabel(action: string): string {
  const known = AUDIT_ACTION_LABELS[action];
  if (known) return known;
  const [entity, ...rest] = action.split('.');
  if (!entity) return action;
  const verb = rest.join(' ').replace(/_/g, ' ');
  return `${auditEntityTypeLabel(entity)} ${verb}`.trim();
}

/** The longest search term the audit search accepts (the API rejects longer). */
export const AUDIT_SEARCH_MAX_LENGTH = 100;
/** Words past this many are ignored, which bounds the size of the search query. */
export const AUDIT_SEARCH_MAX_WORDS = 8;

/**
 * The comparison form of a stored value or a label: lower case, with ASCII
 * spaces and punctuation (including _ . - and :) removed, so "API key",
 * "apiKey", "api_key" and "API-Keys" all read "apikey…". Non-ASCII letters
 * are kept. The API applies the same rule in SQL (AUDIT_SEARCH_STRIP_PATTERN).
 */
export function normalizeAuditText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\u0080-￿]+/g, '');
}

/** The same rule as normalizeAuditText, as a PostgreSQL regular expression (passed as a parameter, never spliced into SQL). */
export const AUDIT_SEARCH_STRIP_PATTERN = '[^a-z0-9\\u0080-\\uffff]+';

/**
 * Splits a search term into the words that must all match (D193): lower
 * case; anything that is not a letter or a digit separates words (so
 * wildcard characters such as % and _ can never reach a query); a leading
 * "the" is dropped; a trailing plural "s" is dropped from words of four or
 * more letters ("keys" -> "key"; matching is partial, so "key" still finds
 * "keys"); duplicates are dropped; at most AUDIT_SEARCH_MAX_WORDS words.
 */
export function auditSearchWords(term: string): string[] {
  const words = term
    .slice(0, AUDIT_SEARCH_MAX_LENGTH)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
  if (words.length > 1 && words[0] === 'the') words.shift();
  const stemmed = words.map((word) => (word.length >= 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word));
  return [...new Set(stemmed)].slice(0, AUDIT_SEARCH_MAX_WORDS);
}

/** Action codes whose code or label contains `word` (already from auditSearchWords). */
export function auditActionsMatching(word: string): string[] {
  return Object.entries(AUDIT_ACTION_LABELS)
    .filter(([code, label]) => normalizeAuditText(code).includes(word) || normalizeAuditText(label).includes(word))
    .map(([code]) => code);
}

/** Entity types whose code, singular or plural name contains `word`. */
export function auditEntityTypesMatching(word: string): string[] {
  return Object.entries(AUDIT_ENTITY_TYPE_LABELS)
    .filter(([code, { singular, plural }]) =>
      [code, singular, plural].some((text) => normalizeAuditText(text).includes(word)),
    )
    .map(([code]) => code);
}
