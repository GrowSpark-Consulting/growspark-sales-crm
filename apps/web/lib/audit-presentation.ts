import { auditActionLabel, auditEntityTypeLabel } from "@growspark/shared";

/**
 * The audit table's labels come from @growspark/shared (D193), the same
 * source the API's audit search matches against, so a search can never
 * disagree with what the table shows. Re-exported here for the table.
 */
export { auditActionLabel, auditEntityTypeLabel };

/** Only entity types with a real detail page get a link; everything else just shows its type and a short id. */
const ENTITY_DETAIL_PATH: Record<string, string> = {
  lead: "/leads",
  company: "/companies",
  contact: "/contacts",
  deal: "/deals",
  websiteSubmission: "/form-submissions",
};

export function auditEntityHref(entityType: string, entityId: string | null): string | null {
  if (!entityId) return null;
  const base = ENTITY_DETAIL_PATH[entityType];
  return base ? `${base}/${entityId}` : null;
}

export function shortId(id: string | null): string {
  if (!id) return "—";
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

/** The Record column: "Lead 01a1f761…", "API key 01a22b52…". */
export function auditRecordLabel(entityType: string, entityId: string | null): string {
  return `${auditEntityTypeLabel(entityType)} ${shortId(entityId)}`;
}
