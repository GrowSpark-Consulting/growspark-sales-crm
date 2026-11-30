"use client";

import Link from "next/link";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { OPEN_LEAD_STATUSES, type OpenLeadStatus } from "@growspark/shared";
import { apiPost, ApiError } from "@/lib/api-client";
import { LEADS_QUERY_KEY_ROOT, useLead, useLeadStatusHistory } from "@/hooks/use-leads";
import { useLeadSources } from "@/hooks/use-lead-sources";
import { useUserOptions } from "@/hooks/use-user-options";
import { RecordLayout } from "@/components/ui/record-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ConfirmActionDialog } from "@/components/ui/confirm-action-dialog";
import { StatusButtonGroup } from "@/components/ui/status-button-group";
import { ConvertLeadDialog } from "@/components/leads/convert-lead-dialog";
import { DraftMessageWithAi } from "@/components/ai/draft-message-with-ai";
import { LeadScoreCard } from "@/components/ai/lead-score-card";
import { ScoreBadge } from "@/components/ai/score-badge";
import { toScoreSummary } from "@/lib/lead-score-presentation";
import { NextActivityField, RecordTimeline } from "@/components/activities/record-timeline";
import { formatDate, formatTime, formatPhoneForDisplay } from "@/lib/format";
import { leadStatusBadgeVariant, leadStatusLabel, priorityBadgeVariant, priorityLabel } from "@/lib/lead-presentation";

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="label text-ink-muted">{label}</p>
      <p className="body">{value ?? <span className="text-ink-muted">—</span>}</p>
    </div>
  );
}

export function LeadDetailPageClient({ leadId }: { leadId: string }) {
  const queryClient = useQueryClient();
  const leadQuery = useLead(leadId);
  const historyQuery = useLeadStatusHistory(leadId);
  const { data: userOptions } = useUserOptions();
  const { data: sourcesData } = useLeadSources({ includeInactive: true });

  async function archive() {
    await apiPost(`/api/v1/leads/${leadId}/archive`);
    toast.success("Lead archived.");
    void queryClient.invalidateQueries({ queryKey: [LEADS_QUERY_KEY_ROOT] });
  }

  async function restore() {
    await apiPost(`/api/v1/leads/${leadId}/restore`);
    toast.success("Lead restored.");
    void queryClient.invalidateQueries({ queryKey: [LEADS_QUERY_KEY_ROOT] });
  }

  // The group shows the success toast and, if this throws, the error toast.
  async function changeStatus(status: OpenLeadStatus) {
    await apiPost(`/api/v1/leads/${leadId}/status`, { status });
    await queryClient.invalidateQueries({ queryKey: [LEADS_QUERY_KEY_ROOT] });
  }

  if (leadQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (leadQuery.isError || !leadQuery.data) {
    const notFound = leadQuery.error instanceof ApiError && leadQuery.error.status === 404;
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {notFound ? "This lead does not exist, or was deleted." : "Could not load this lead."}
        </AlertDescription>
      </Alert>
    );
  }

  const lead = leadQuery.data.data;
  const ownerName = userOptions?.data.find((u) => u.id === lead.ownerId)?.name;
  const sourceName = sourcesData?.data.find((s) => s.id === lead.sourceId)?.name;
  const fullName = `${lead.firstName} ${lead.lastName ?? ""}`.trim();
  // D29: CONVERTED is never offered as a manual target, and a lead that is
  // already CONVERTED (only reachable via the Day 3 convert action) offers
  // no status buttons at all — the API would refuse any change with 409.
  // The current status stays in the group as the selected button; clicking it
  // does nothing. The API calls and what it allows are unchanged.
  const statusOptions = OPEN_LEAD_STATUSES.map((status) => ({ value: status, label: leadStatusLabel(status) }));

  return (
    <RecordLayout
      title={fullName}
      statusBadge={
        <>
          <Badge variant={leadStatusBadgeVariant(lead.status)}>{leadStatusLabel(lead.status)}</Badge>
          {lead.archivedAt && <Badge variant="danger">Archived</Badge>}
          {/* D125: the score at a glance; hidden without AI or ai:use. */}
          <ScoreBadge score={toScoreSummary(lead)} />
        </>
      }
      actions={
        <>
          {/* Package 3.5: shown only when QUALIFIED and not archived; for
              every other open status it's disabled rather than hidden, so
              the lead's path to conversion stays visible. Hidden entirely
              once archived or CONVERTED. */}
          {lead.status !== "CONVERTED" && !lead.archivedAt && (
            lead.status === "QUALIFIED" ? (
              <ConvertLeadDialog lead={lead} trigger={<Button size="sm">Convert</Button>} />
            ) : (
              <Button size="sm" disabled title="Qualify the lead first">
                Convert
              </Button>
            )
          )}
          <DraftMessageWithAi recordType="lead" recordId={lead.id} />
          <Button variant="outline" size="sm" asChild>
            <Link href={`/leads/${lead.id}/edit`}>
              <Pencil className="size-(--icon-md)" aria-hidden="true" />
              Edit
            </Link>
          </Button>
          {lead.archivedAt ? (
            <ConfirmActionDialog
              triggerLabel="Restore"
              title="Restore lead"
              description={`${fullName} will reappear in the active leads list.`}
              confirmLabel="Restore"
              onConfirm={restore}
            />
          ) : (
            <ConfirmActionDialog
              triggerLabel="Archive"
              title="Archive lead"
              description={`${fullName} will be hidden from the active leads list. You can restore it later.`}
              confirmLabel="Archive"
              destructive
              onConfirm={archive}
            />
          )}
        </>
      }
      keyFields={[
        { label: "Source", value: sourceName ?? "…" },
        { label: "Priority", value: <Badge variant={priorityBadgeVariant(lead.priority)}>{priorityLabel(lead.priority)}</Badge> },
        { label: "Owner", value: ownerName ?? "Unassigned" },
        { label: "Next follow-up", value: lead.nextFollowUpAt ? `${formatDate(lead.nextFollowUpAt)}, ${formatTime(lead.nextFollowUpAt)}` : null },
        { label: "Next activity", value: <NextActivityField activity={lead.nextActivity} /> },
      ]}
      tabs={[
        {
          value: "overview",
          label: "Overview",
          content: (
            <div className="space-y-6">
              {lead.status === "CONVERTED" && lead.conversion && (
                <div className="rounded-lg border border-line bg-surface-sunken p-4">
                  <p className="h3 mb-1">Converted</p>
                  <p className="small mb-3 text-ink-muted">
                    {lead.convertedAt ? `On ${formatDate(lead.convertedAt)}, ${formatTime(lead.convertedAt)}` : null}
                  </p>
                  <ul className="space-y-1 text-sm">
                    <li>
                      <Link href={`/companies/${lead.conversion.companyId}`} className="text-primary underline">
                        View company
                      </Link>
                    </li>
                    <li>
                      <Link href={`/contacts/${lead.conversion.contactId}`} className="text-primary underline">
                        View contact
                      </Link>
                    </li>
                    {lead.conversion.dealId && (
                      <li>
                        <Link href={`/deals/${lead.conversion.dealId}`} className="text-primary underline">
                          View deal
                        </Link>
                      </li>
                    )}
                  </ul>
                </div>
              )}

              {/* AI Day 2: hidden when AI or lead scoring is off, or without ai:use. */}
              <LeadScoreCard lead={lead} />

              {lead.status !== "CONVERTED" && (
                <div>
                  <p className="label mb-2 text-ink-muted">Change status</p>
                  <StatusButtonGroup groupLabel="Change status" options={statusOptions} current={lead.status as OpenLeadStatus} onSelect={changeStatus} />
                </div>
              )}

              <div className="grid gap-4 rounded-lg border border-line bg-surface p-4 sm:grid-cols-2">
                <Field label="Email" value={lead.email} />
                <Field label="Phone" value={formatPhoneForDisplay(lead.phone)} />
                <Field label="Company name" value={lead.companyName} />
                <Field
                  label="Website"
                  value={
                    lead.website ? (
                      <a href={lead.website} target="_blank" rel="noreferrer" className="text-primary underline">
                        {lead.website}
                      </a>
                    ) : null
                  }
                />
                <Field label="Job title" value={lead.jobTitle} />
                <Field label="Industry" value={lead.industry} />
                <Field label="Source detail" value={lead.sourceDetail} />
                <Field label="Purchase timeline" value={lead.purchaseTimeline} />
                <Field label="Estimated budget" value={lead.estimatedBudget ? `₹ ${lead.estimatedBudget}` : null} />
                <Field label="Created" value={formatDate(lead.createdAt)} />
                <div className="sm:col-span-2">
                  <Field label="Notes" value={lead.notes} />
                </div>
              </div>

              {/* Original enquiry — read-only after creation (2.3 brief, D35). */}
              <div>
                <p className="h2 mb-2">Original enquiry</p>
                <div className="grid gap-4 rounded-lg border border-line bg-surface-sunken p-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Field label="Requirement" value={lead.requirement} />
                  </div>
                  {lead.capturedFields != null && Object.keys(lead.capturedFields as object).length > 0 && (
                    <div className="sm:col-span-2">
                      <p className="label text-ink-muted">Other captured answers</p>
                      <dl className="mt-1 grid gap-1 sm:grid-cols-2">
                        {Object.entries(lead.capturedFields as Record<string, unknown>).map(([key, value]) => (
                          <div key={key} className="flex gap-2 text-sm">
                            <dt className="text-ink-muted">{key}:</dt>
                            <dd>{String(value)}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ),
        },
        {
          value: "history",
          label: "History",
          content: (
            <div className="rounded-lg border border-line bg-surface">
              {historyQuery.isLoading && <Skeleton className="h-24 w-full" />}
              {!historyQuery.isLoading && (historyQuery.data?.data.length ?? 0) === 0 && (
                <p className="p-4 text-ink-muted">No status changes yet.</p>
              )}
              {!historyQuery.isLoading && (historyQuery.data?.data.length ?? 0) > 0 && (
                <ul className="divide-y divide-line">
                  {historyQuery.data!.data.map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between p-4 text-sm">
                      <span>
                        {entry.fromStatus ? (
                          <>
                            <Badge variant={leadStatusBadgeVariant(entry.fromStatus)}>
                              {leadStatusLabel(entry.fromStatus)}
                            </Badge>
                            {" → "}
                          </>
                        ) : null}
                        <Badge variant={leadStatusBadgeVariant(entry.toStatus)}>{leadStatusLabel(entry.toStatus)}</Badge>
                      </span>
                      <span className="text-ink-muted">
                        by {entry.changedByName} · {formatDate(entry.createdAt)}, {formatTime(entry.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ),
        },
        { value: "timeline", label: "Timeline", content: <RecordTimeline owner="leads" recordId={lead.id} /> },
      ]}
    />
  );
}
