"use client";

import Link from "next/link";
import { Flame, MessageSquare } from "lucide-react";
import { PERMISSIONS } from "@growspark/shared";
import { useAiFeature } from "@/hooks/use-ai";
import { useMe } from "@/hooks/use-me";
import { useLeadsList } from "@/hooks/use-leads";
import { toScoreSummary } from "@/lib/lead-score-presentation";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AiBadge } from "@/components/ai/ai-badge";
import { ScoreBadge } from "@/components/ai/score-badge";
import { DraftMessageWithAi } from "@/components/ai/draft-message-with-ai";

const SHOWN = 5;

/**
 * Today: "Hot leads needing attention" (D131; the plan's stretch item). The
 * top Hot leads (by score) with no next activity or an overdue one, from the
 * existing leads list API's NEEDS_ATTENTION quick filter: one request, no AI
 * call. Each links to the lead, with a Draft message shortcut. Hidden when AI
 * is off, lead scoring is not live, or the user lacks `ai:use` or `leads:read`.
 */
export function HotLeadsCard({ mineOnly = false }: { mineOnly?: boolean }) {
  const available = useAiFeature("leadScore");
  const draftAvailable = useAiFeature("followUp");
  const me = useMe().data?.data;
  const permissions = me?.permissions;
  const canRead = Array.isArray(permissions) && permissions.includes(PERMISSIONS.LEADS_READ);
  const enabled = available && canRead;
  // Follows Today's Mine / All toggle: "Mine" = leads I own.
  const ownerId = mineOnly ? me?.user?.id : undefined;
  const list = useLeadsList({ page: 1, pageSize: SHOWN, quick: "NEEDS_ATTENTION", sort: "aiScore:desc", ownerId }, enabled && (!mineOnly || Boolean(ownerId)));

  if (!enabled) return null;
  const rows = list.data?.data;
  if (list.isError || (rows && !Array.isArray(rows))) return null;
  const total = list.data?.meta.total ?? 0;

  return (
    <section className="rounded-lg border border-line bg-surface p-4" aria-labelledby="hot-leads-heading">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 id="hot-leads-heading" className="h3 flex items-center gap-2">
          <Flame className="size-4 text-brand-accent" aria-hidden="true" />
          Hot leads needing attention <AiBadge />
        </h2>
        <span className="label text-ink-muted">{total}</span>
      </div>
      {!rows ? (
        <Skeleton className="h-24 w-full" />
      ) : rows.length === 0 ? (
        <p className="body text-ink-muted">No Hot leads are waiting: each one has a next step planned.</p>
      ) : (
        <>
          <p className="small mb-2 text-ink-muted">No next step planned, or the follow-up is overdue.</p>
          <ul className="divide-y divide-line">
            {rows.map((lead) => (
              <li key={lead.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link href={`/leads/${lead.id}`} className="body-strong truncate text-ink hover:underline">
                    {[lead.firstName, lead.lastName].filter(Boolean).join(" ")}
                  </Link>
                  <ScoreBadge score={toScoreSummary(lead)} />
                  {lead.companyName && <span className="small text-ink-muted">{lead.companyName}</span>}
                </span>
                {draftAvailable && (
                  <DraftMessageWithAi
                    recordType="lead"
                    recordId={lead.id}
                    trigger={(open) => (
                      <Button type="button" size="sm" variant="outline" onClick={open} aria-label={`Draft message to ${lead.firstName}`}>
                        <MessageSquare className="size-(--icon-md)" aria-hidden="true" />
                        Draft
                      </Button>
                    )}
                  />
                )}
              </li>
            ))}
          </ul>
          {total > rows.length && (
            <Link href={`/leads?quick=NEEDS_ATTENTION${ownerId ? `&ownerId=${ownerId}` : ""}`} className="small mt-3 inline-block text-primary hover:underline">
              See all {total}
            </Link>
          )}
        </>
      )}
    </section>
  );
}
