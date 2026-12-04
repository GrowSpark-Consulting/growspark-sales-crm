"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AUDIT_SEARCH_MAX_LENGTH, ROLES, type AuditEventResponse } from "@growspark/shared";
import { useMe } from "@/hooks/use-me";
import { useAuditEventsList } from "@/hooks/use-audit-events";
import { useUserOptions } from "@/hooks/use-user-options";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AiUsageCard } from "@/components/ai/ai-usage-card";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { formatDate, formatTime } from "@/lib/format";
import { auditActionLabel, auditEntityHref, auditRecordLabel, shortId } from "@/lib/audit-presentation";

const ANY = "ANY";

/** How long typing must pause before the search runs and lands in the URL (D193). */
export const AUDIT_SEARCH_DEBOUNCE_MS = 300;

/** The tab in the address (?tab=ai-usage), so it can be linked (D188). Anything else is Activity. */
export const AUDIT_TABS = { activity: "activity", aiUsage: "ai-usage" } as const;
type AuditTab = (typeof AUDIT_TABS)[keyof typeof AUDIT_TABS];

export function auditTabFromParam(value: string | null): AuditTab {
  return value === AUDIT_TABS.aiUsage ? AUDIT_TABS.aiUsage : AUDIT_TABS.activity;
}

/**
 * /settings/audit-log (Admin only): two tabs, Activity (the audit list, the
 * default) and AI usage (the same card that used to sit on Settings ->
 * Organisation, D188). Staff are sent to /forbidden before either renders.
 */
export function AuditLogPageClient() {
  const router = useRouter();
  const { data: meData, isLoading: meLoading } = useMe();
  const me = meData?.data;

  // The real control is the API (GET /audit-events requires audit:read,
  // which Staff doesn't have) — this redirect is only so Staff don't see a
  // broken page if they land here directly. Same pattern as
  // UsersPageClient/ApiKeysPageClient.
  useEffect(() => {
    if (!meLoading && me && me.user.role !== ROLES.ADMIN) {
      router.replace("/forbidden");
    }
  }, [meLoading, me, router]);

  const { searchParams, setParams } = useListUrlState();
  const tab = auditTabFromParam(searchParams.get("tab"));

  if (meLoading || !me || me.user.role !== ROLES.ADMIN) {
    return null;
  }

  return (
    <Tabs value={tab} onValueChange={(value) => setParams({ tab: value === AUDIT_TABS.aiUsage ? AUDIT_TABS.aiUsage : undefined })}>
      <TabsList aria-label="Audit log views">
        <TabsTrigger value={AUDIT_TABS.activity}>Activity</TabsTrigger>
        <TabsTrigger value={AUDIT_TABS.aiUsage}>AI usage</TabsTrigger>
      </TabsList>
      <TabsContent value={AUDIT_TABS.activity}>
        <AuditActivityList />
      </TabsContent>
      <TabsContent value={AUDIT_TABS.aiUsage}>
        <AiUsageCard isAdmin />
      </TabsContent>
    </Tabs>
  );
}

/**
 * The audit events list with its filters; mounted only on the Activity tab,
 * so its query runs only there. One search box (D193) replaces the old
 * action and entity type boxes: the typed text goes to the URL as ?q= after
 * a short pause (Enter or the clear button apply it at once), and the API
 * matches it against everything the table shows.
 */
function AuditActivityList() {
  const { searchParams, page, pageSize, setParams } = useListUrlState();
  const q = searchParams.get("q") ?? "";
  const actorId = searchParams.get("actorId") ?? undefined;
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";

  // The box shows what is typed; the URL holds the settled search.
  const [typed, setTyped] = useState(q);
  const debounced = useDebouncedValue(typed, AUDIT_SEARCH_DEBOUNCE_MS);
  // The URL changed from outside the box (back/forward, Clear search, a shared link): show it.
  // When the URL is only catching up with what was typed, leave the box alone.
  const [seenQ, setSeenQ] = useState(q);
  if (q !== seenQ) {
    setSeenQ(q);
    if (q !== debounced.trim()) setTyped(q);
  }
  useEffect(() => {
    const next = debounced.trim();
    if (next !== q) setParams({ q: next || undefined });
    // Only a settled change of the typed text writes the URL; q and setParams are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  function clearSearch() {
    setTyped("");
    setParams({ q: undefined });
  }

  const listQuery = useAuditEventsList({
    page,
    pageSize,
    q: q || undefined,
    actorId,
    // D196: the picked days go as they are; the API reads each as the whole day in the organisation's time zone.
    from: from || undefined,
    to: to || undefined,
  });
  const { data: userOptions } = useUserOptions();
  const actors = userOptions?.data ?? [];
  const actorNames = new Map(actors.map((u) => [u.id, u.name]));

  const columns: DataTableColumn<AuditEventResponse>[] = [
    {
      key: "createdAt",
      header: "When",
      render: (event) => (
        <span className="whitespace-nowrap text-ink-muted">
          {formatDate(event.createdAt)} {formatTime(event.createdAt)}
        </span>
      ),
    },
    {
      key: "actor",
      header: "Actor",
      render: (event) => (event.actorId ? (actorNames.get(event.actorId) ?? shortId(event.actorId)) : "System"),
    },
    {
      key: "action",
      header: "Action",
      render: (event) => auditActionLabel(event.action),
    },
    {
      key: "entity",
      header: "Record",
      render: (event) => {
        const href = auditEntityHref(event.entityType, event.entityId);
        const label = auditRecordLabel(event.entityType, event.entityId);
        return href ? (
          <Link href={href} className="text-primary hover:underline">
            {label}
          </Link>
        ) : (
          <span className="text-ink-muted">{label}</span>
        );
      },
    },
    {
      key: "metadata",
      header: "Details",
      render: (event) =>
        event.metadata ? (
          <span className="font-mono text-xs text-ink-muted">
            {Object.entries(event.metadata as Record<string, unknown>)
              .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`)
              .join(" · ")}
          </span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
  ];

  const total = listQuery.data?.meta.total ?? 0;
  const searching = q.length > 0;

  return (
    <div className="space-y-4">
      <DataTable
        columns={columns}
        rows={listQuery.data?.data ?? []}
        rowKey={(event) => event.id}
        isLoading={listQuery.isLoading}
        isError={listQuery.isError}
        onRetry={() => listQuery.refetch()}
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={(nextPage) => setParams({ page: nextPage })}
        emptyTitle={searching ? `No activity matches “${q}”` : "No audit events"}
        emptyDescription={
          searching
            ? "Try fewer or different words. The search looks at the action, record, person and details."
            : "Sensitive actions (users, deactivations, archives, lead conversions, deal outcomes, API keys, and more) are recorded here as they happen."
        }
        emptyAction={
          searching ? (
            <Button variant="outline" size="sm" onClick={clearSearch}>
              Clear search
            </Button>
          ) : undefined
        }
        filterBar={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={typed}
              onValueChange={setTyped}
              onSearch={(value) => setParams({ q: value || undefined })}
              placeholder="Search activity: person, record, action..."
              aria-label="Search activity"
              maxLength={AUDIT_SEARCH_MAX_LENGTH}
              className="w-80"
            />
            <Select
              value={actorId ?? ANY}
              onValueChange={(value) => setParams({ actorId: value === ANY ? undefined : value })}
            >
              <SelectTrigger className="w-44" aria-label="Filter by actor">
                <SelectValue placeholder="Any actor" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any actor</SelectItem>
                {actors.map((actor) => (
                  <SelectItem key={actor.id} value={actor.id}>
                    {actor.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-1">
              <Input
                type="date"
                aria-label="From date"
                value={from}
                onChange={(event) => setParams({ from: event.target.value || undefined })}
                className="w-36"
              />
              <span className="text-ink-muted">–</span>
              <Input
                type="date"
                aria-label="To date"
                value={to}
                onChange={(event) => setParams({ to: event.target.value || undefined })}
                className="w-36"
              />
            </div>
            {searching && !listQuery.isLoading && !listQuery.isError && (
              <span className="text-sm text-ink-muted" role="status" data-testid="audit-search-count">
                {total === 1 ? "1 result" : `${total} results`}
              </span>
            )}
          </div>
        }
      />
    </div>
  );
}
