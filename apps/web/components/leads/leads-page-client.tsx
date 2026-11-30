"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus, Pencil, Download, Upload, Sparkles, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  LEAD_SCORE_BATCH_MAX,
  LEAD_SCOREABLE_STATUSES,
  LEAD_STATUSES,
  PERMISSIONS,
  PRIORITIES,
  LEAD_QUICK_FILTERS,
  type LeadQuickFilter,
  type LeadResponse,
  type LeadStatus,
  type Priority,
} from "@growspark/shared";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { SearchInput } from "@/components/ui/search-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ConfirmActionDialog } from "@/components/ui/confirm-action-dialog";
import { useLeadsList, LEADS_QUERY_KEY_ROOT } from "@/hooks/use-leads";
import { useLeadSources } from "@/hooks/use-lead-sources";
import { useUserOptions } from "@/hooks/use-user-options";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { apiPost } from "@/lib/api-client";
import { useAiFeature } from "@/hooks/use-ai";
import { useMe } from "@/hooks/use-me";
import { AiBadge } from "@/components/ai/ai-badge";
import { toScoreSummary } from "@/lib/lead-score-presentation";
import { ScoreBadge } from "@/components/ai/score-badge";
import { LeadScoreSummaryStrip } from "@/components/ai/lead-score-summary-strip";
import { BatchScoreDialog, type BatchTarget } from "@/components/ai/batch-score-dialog";
import { classifyScoreSelection, scoreSelectionItem, type ScoreSelectionItem } from "@/lib/lead-score-presentation";
import { buildExportHref } from "@/lib/export";
import { formatDate } from "@/lib/format";
import { leadStatusBadgeVariant, leadStatusLabel, priorityBadgeVariant, priorityLabel } from "@/lib/lead-presentation";

const ANY = "ANY";

export function LeadsPageClient() {
  const { searchParams, page, pageSize, setParams } = useListUrlState();
  const queryClient = useQueryClient();

  const q = searchParams.get("q") ?? "";
  const status = searchParams.get("status") ?? undefined;
  const sourceId = searchParams.get("sourceId") ?? undefined;
  const ownerId = searchParams.get("ownerId") ?? undefined;
  const priority = searchParams.get("priority") ?? undefined;
  // AI Day 2: everything score-related is hidden (and its filter ignored) unless lead scoring is available to this user.
  const scoringOn = useAiFeature("leadScore");
  const me = useMe();
  const myPermissions = me.data?.data?.permissions;
  const canScore = scoringOn && Array.isArray(myPermissions) && myPermissions.includes(PERMISSIONS.LEADS_WRITE);
  const priorityBand = scoringOn ? (searchParams.get("priorityBand") ?? undefined) : undefined;
  const quickParam = searchParams.get("quick");
  const quick = scoringOn && quickParam && (LEAD_QUICK_FILTERS as readonly string[]).includes(quickParam) ? (quickParam as LeadQuickFilter) : undefined;
  // D132: each selected lead's scored / stale state, kept across pages so the confirmation can count without a request.
  const [selected, setSelected] = useState<Map<string, ScoreSelectionItem>>(() => new Map());
  // D124: batch scoring runs in a dialog with progress and results (it replaced the toast-only flow).
  const [batchTarget, setBatchTarget] = useState<BatchTarget | null>(null);
  const batchRunning = batchTarget !== null;
  const archived = searchParams.get("archived") === "true";
  const createdFrom = searchParams.get("createdFrom") ?? "";
  const createdTo = searchParams.get("createdTo") ?? "";
  const sortField = searchParams.get("sort")?.split(":")[0] ?? "createdAt";
  const sortDirection = (searchParams.get("sort")?.split(":")[1] as "asc" | "desc" | undefined) ?? "desc";

  const listQuery = useLeadsList({
    page,
    pageSize,
    q: q || undefined,
    status,
    sourceId,
    ownerId,
    priority,
    priorityBand,
    quick,
    archived,
    createdFrom: createdFrom ? new Date(createdFrom).toISOString() : undefined,
    createdTo: createdTo ? new Date(createdTo).toISOString() : undefined,
    sort: `${sortField}:${sortDirection}`,
  });
  const { data: userOptions } = useUserOptions();
  const owners = userOptions?.data ?? [];
  const ownerNames = new Map(owners.map((u) => [u.id, u.name]));
  const { data: sourcesData } = useLeadSources({ includeInactive: true });
  const sources = sourcesData?.data ?? [];
  const sourceNames = new Map(sources.map((s) => [s.id, s.name]));

  const exportHref = buildExportHref("/api/v1/leads/export", {
    q: q || undefined,
    status,
    sourceId,
    ownerId,
    priority,
    priorityBand,
    quick,
    archived,
    createdFrom: createdFrom ? new Date(createdFrom).toISOString() : undefined,
    createdTo: createdTo ? new Date(createdTo).toISOString() : undefined,
    sort: `${sortField}:${sortDirection}`,
  });

  // The summary strip counts the list's other filters; the band and quick filters are what it lets you pick.
  const summaryQuery = buildExportHref("", {
    q: q || undefined,
    status,
    sourceId,
    ownerId,
    priority,
    archived,
    createdFrom: createdFrom ? new Date(createdFrom).toISOString() : undefined,
    createdTo: createdTo ? new Date(createdTo).toISOString() : undefined,
  }).replace(/^\?/, "");

  const rows = listQuery.data?.data ?? [];
  const selectableRows = rows.filter((lead) => !lead.archivedAt && (LEAD_SCOREABLE_STATUSES as readonly string[]).includes(lead.status));
  const allOnPageSelected = selectableRows.length > 0 && selectableRows.every((lead) => selected.has(lead.id));

  function toggleSelected(lead: LeadResponse, checked: boolean) {
    setSelected((previous) => {
      const next = new Map(previous);
      if (checked) next.set(lead.id, scoreSelectionItem(lead));
      else next.delete(lead.id);
      return next;
    });
  }

  function toggleAllOnPage(checked: boolean) {
    setSelected((previous) => {
      const next = new Map(previous);
      for (const lead of selectableRows) {
        if (checked) next.set(lead.id, scoreSelectionItem(lead));
        else next.delete(lead.id);
      }
      return next;
    });
  }

  /** The selection as of now: rows on this page use their latest data, others what was seen when selected. */
  function reviewSelection(): ScoreSelectionItem[] {
    const onPage = new Map(rows.map((lead) => [lead.id, lead]));
    return [...selected.values()].map((item) => {
      const lead = onPage.get(item.id);
      return lead ? scoreSelectionItem(lead) : item;
    });
  }

  // D133: every selected lead already has an up-to-date score, so the button says "Rescore (n)". The confirmation still opens.
  const selection = reviewSelection();
  const allUpToDate = selection.length > 0 && classifyScoreSelection(selection).unchanged === selection.length;

  async function archiveLead(lead: LeadResponse) {
    await apiPost(`/api/v1/leads/${lead.id}/archive`);
    toast.success(`${lead.firstName} was archived.`);
    void queryClient.invalidateQueries({ queryKey: [LEADS_QUERY_KEY_ROOT] });
  }

  async function restoreLead(lead: LeadResponse) {
    await apiPost(`/api/v1/leads/${lead.id}/restore`);
    toast.success(`${lead.firstName} was restored.`);
    void queryClient.invalidateQueries({ queryKey: [LEADS_QUERY_KEY_ROOT] });
  }

  const selectColumn: DataTableColumn<LeadResponse> = {
    key: "select",
    header: (
      <input
        type="checkbox"
        className="size-4 accent-primary"
        aria-label="Select all leads on this page"
        checked={allOnPageSelected}
        disabled={selectableRows.length === 0}
        onChange={(event) => toggleAllOnPage(event.target.checked)}
      />
    ),
    className: "w-10",
    render: (lead) =>
      !selectableRows.includes(lead) ? null : (
        <input
          type="checkbox"
          className="size-4 accent-primary"
          aria-label={`Select ${lead.firstName} ${lead.lastName ?? ""}`.trim()}
          checked={selected.has(lead.id)}
          onChange={(event) => toggleSelected(lead, event.target.checked)}
        />
      ),
  };

  const scoreColumn: DataTableColumn<LeadResponse> = {
    key: "score",
    header: "Score",
    sortField: "aiScore",
    sortable: true,
    render: (lead) => <ScoreBadge score={toScoreSummary(lead)} />,
  };

  const columns: DataTableColumn<LeadResponse>[] = [
    ...(canScore ? [selectColumn] : []),
    {
      key: "firstName",
      header: "Name",
      sortable: true,
      render: (lead) => (
        <Link href={`/leads/${lead.id}`} className="body-strong text-ink hover:underline">
          {lead.firstName} {lead.lastName}
        </Link>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      render: (lead) => <Badge variant={leadStatusBadgeVariant(lead.status)}>{leadStatusLabel(lead.status)}</Badge>,
    },
    ...(scoringOn ? [scoreColumn] : []),
    {
      key: "source",
      header: "Source",
      render: (lead) => <span className="text-ink-muted">{sourceNames.get(lead.sourceId) ?? "—"}</span>,
    },
    {
      key: "priority",
      header: "Priority",
      sortable: true,
      render: (lead) => <Badge variant={priorityBadgeVariant(lead.priority)}>{priorityLabel(lead.priority)}</Badge>,
    },
    {
      key: "owner",
      header: "Owner",
      render: (lead) => (
        <span className="text-ink-muted">{lead.ownerId ? (ownerNames.get(lead.ownerId) ?? "—") : "—"}</span>
      ),
    },
    {
      key: "createdAt",
      header: "Created",
      sortable: true,
      render: (lead) => <span className="gs-num text-ink-muted">{formatDate(lead.createdAt)}</span>,
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (lead) => (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="icon-sm" asChild aria-label={`Edit ${lead.firstName}`}>
            <Link href={`/leads/${lead.id}/edit`}>
              <Pencil className="size-4" aria-hidden="true" />
            </Link>
          </Button>
          {lead.archivedAt ? (
            <ConfirmActionDialog
              triggerLabel="Restore"
              title="Restore lead"
              description={`${lead.firstName} will reappear in the active leads list.`}
              confirmLabel="Restore"
              onConfirm={() => restoreLead(lead)}
            />
          ) : (
            <ConfirmActionDialog
              triggerLabel="Archive"
              title="Archive lead"
              description={`${lead.firstName} will be hidden from the active leads list. You can restore it later.`}
              confirmLabel="Archive"
              destructive
              onConfirm={() => archiveLead(lead)}
            />
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-end gap-2">
        {canScore && selected.size > 0 && (
          <span className="flex items-center gap-2 text-sm text-ink-muted">
            {selected.size} selected
            <Button type="button" variant="link" size="sm" className="px-0" onClick={() => setSelected(new Map())}>
              Clear
            </Button>
          </span>
        )}
        {canScore && selected.size > 0 && (
          <span
            title={
              selected.size > LEAD_SCORE_BATCH_MAX
                ? `At most ${LEAD_SCORE_BATCH_MAX} leads per run`
                : allUpToDate
                  ? "These leads already have an up-to-date score. Rescoring uses one AI call per lead."
                  : undefined
            }
          >
            <Button
              type="button"
              onClick={() => setBatchTarget({ kind: "review", items: selection })}
              disabled={batchRunning || selected.size > LEAD_SCORE_BATCH_MAX}
            >
              {batchRunning ? (
                <Loader2 className="size-(--icon-md) animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="size-(--icon-md)" aria-hidden="true" />
              )}
              {allUpToDate ? `Rescore (${selected.size})` : `Score with AI (${selected.size})`}
              <AiBadge />
            </Button>
          </span>
        )}
        <Button asChild variant="outline">
          <a href={exportHref}>
            <Download className="size-(--icon-md)" aria-hidden="true" />
            Download CSV
          </a>
        </Button>
        <Button asChild variant="outline">
          <Link href="/leads/import">
            <Upload className="size-(--icon-md)" aria-hidden="true" />
            Import CSV
          </Link>
        </Button>
        <Button asChild>
          <Link href="/leads/new">
            <Plus className="size-(--icon-md)" aria-hidden="true" />
            Add lead
          </Link>
        </Button>
      </div>

      <BatchScoreDialog target={batchTarget} onClose={() => setBatchTarget(null)} onConfirm={() => setSelected(new Map())} />

      <LeadScoreSummaryStrip
        summaryQuery={summaryQuery}
        band={priorityBand}
        quick={quick}
        onBand={(value) => setParams({ priorityBand: value, quick: undefined })}
        onQuick={(value) => setParams({ quick: value, priorityBand: undefined })}
        canScore={canScore}
        onScoreUnscored={(total) => setBatchTarget({ kind: "unscored", total })}
        running={batchRunning}
      />

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(lead) => lead.id}
        isLoading={listQuery.isLoading}
        isError={listQuery.isError}
        onRetry={() => listQuery.refetch()}
        sort={{ field: sortField, direction: sortDirection }}
        onSortChange={(field) => {
          const nextDirection = sortField === field && sortDirection === "asc" ? "desc" : "asc";
          setParams({ sort: `${field}:${nextDirection}` });
        }}
        page={page}
        pageSize={pageSize}
        total={listQuery.data?.meta.total ?? 0}
        onPageChange={(nextPage) => setParams({ page: nextPage })}
        emptyTitle={archived ? "No archived leads" : "No leads yet"}
        emptyDescription={
          archived ? "Leads you archive will appear here." : "Add your first lead to start the sales journey."
        }
        emptyAction={
          !archived && (
            <Button asChild size="sm">
              <Link href="/leads/new">Add lead</Link>
            </Button>
          )
        }
        filterBar={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={q}
              onValueChange={(value) => setParams({ q: value || undefined })}
              onSearch={(value) => setParams({ q: value || undefined })}
              placeholder="Search name, email, phone or company"
              aria-label="Search leads"
              className="w-64"
            />
            <Select value={status ?? ANY} onValueChange={(value) => setParams({ status: value === ANY ? undefined : value })}>
              <SelectTrigger className="w-36" aria-label="Filter by status">
                <SelectValue placeholder="Any status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any status</SelectItem>
                {LEAD_STATUSES.map((value: LeadStatus) => (
                  <SelectItem key={value} value={value}>
                    {leadStatusLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={sourceId ?? ANY}
              onValueChange={(value) => setParams({ sourceId: value === ANY ? undefined : value })}
            >
              <SelectTrigger className="w-36" aria-label="Filter by source">
                <SelectValue placeholder="Any source" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any source</SelectItem>
                {sources.map((source) => (
                  <SelectItem key={source.id} value={source.id}>
                    {source.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={priority ?? ANY}
              onValueChange={(value) => setParams({ priority: value === ANY ? undefined : value })}
            >
              <SelectTrigger className="w-32" aria-label="Filter by priority">
                <SelectValue placeholder="Any priority" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any priority</SelectItem>
                {PRIORITIES.map((value: Priority) => (
                  <SelectItem key={value} value={value}>
                    {priorityLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={ownerId ?? ANY}
              onValueChange={(value) => setParams({ ownerId: value === ANY ? undefined : value })}
            >
              <SelectTrigger className="w-40" aria-label="Filter by owner">
                <SelectValue placeholder="Any owner" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any owner</SelectItem>
                {owners.map((owner) => (
                  <SelectItem key={owner.id} value={owner.id}>
                    {owner.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-1">
              <Input
                type="date"
                aria-label="Created from"
                value={createdFrom}
                onChange={(event) => setParams({ createdFrom: event.target.value || undefined })}
                className="w-36"
              />
              <span className="text-ink-muted">–</span>
              <Input
                type="date"
                aria-label="Created to"
                value={createdTo}
                onChange={(event) => setParams({ createdTo: event.target.value || undefined })}
                className="w-36"
              />
            </div>
            <Select
              value={archived ? "archived" : ANY}
              onValueChange={(value) => setParams({ archived: value === "archived" ? "true" : undefined })}
            >
              <SelectTrigger className="w-36" aria-label="Filter by archived status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Active leads</SelectItem>
                <SelectItem value="archived">Archived</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      />
    </div>
  );
}
