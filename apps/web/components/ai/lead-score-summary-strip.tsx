"use client";

import type { ReactNode } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { cn } from "cn";
import type { LeadQuickFilter } from "@growspark/shared";
import { useAiFeature, useLeadScoreSummary } from "@/hooks/use-ai";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PILL_CLASS, ScoreDistribution } from "@/components/ai/score-distribution";
import type { DistributionKey } from "@/lib/lead-score-presentation";

type Chip = { label: string; quick: LeadQuickFilter; hint: string };

/** Only the filters the legend does not already offer (D133): the band filters live on the legend pills. */
const CHIPS: Chip[] = [
  { label: "Needs attention", quick: "NEEDS_ATTENTION", hint: "Hot, with no next activity or an overdue one" },
  { label: "Going cold", quick: "GOING_COLD", hint: "Hot or Warm, no activity for 7 days" },
  { label: "Stale score", quick: "STALE_SCORE", hint: "Details changed since the lead was scored" },
];

const FILTERABLE_BANDS = ["HOT", "WARM", "COLD", "UNSCORED"];
export const NOTHING_TO_SCORE_HINT = "Everything that can be scored has a score";

/**
 * The card's layout, shared by the real strip and its loading skeleton so the
 * page does not jump when the counts arrive (D133).
 */
function SummaryCard({ action, distribution, filters, busy }: { action: ReactNode; distribution: ReactNode; filters: ReactNode; busy?: boolean }) {
  return (
    <section className="rounded-lg border border-line bg-surface" aria-labelledby="lead-score-summary-heading" aria-busy={busy || undefined}>
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <h2 id="lead-score-summary-heading" className="h3">
          Lead score summary
        </h2>
        {action}
      </div>
      <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
        {distribution}
        <div className="flex flex-col gap-2 lg:max-w-sm lg:border-l lg:border-line lg:pl-6">{filters}</div>
      </div>
    </section>
  );
}

function QuickFiltersTitle() {
  return (
    <h3 id="lead-score-quick-filters" className="caption text-ink-muted">
      Quick filters
    </h3>
  );
}

function SummarySkeleton() {
  return (
    <SummaryCard
      busy
      action={<Skeleton className="h-8 w-48" />}
      distribution={
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
          <Skeleton className="size-24 shrink-0 rounded-full" />
          <div className="grid w-full grid-cols-2 gap-1.5 sm:w-72">
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton key={index} className="h-8 rounded-full" />
            ))}
          </div>
        </div>
      }
      filters={
        <>
          <QuickFiltersTitle />
          <div className="flex flex-wrap gap-2">
            {CHIPS.map((chip) => (
              <Skeleton key={chip.quick} className="h-8 w-32 rounded-full" />
            ))}
          </div>
        </>
      }
    />
  );
}

/**
 * The card above the leads table (D123, redesigned in D133). Header: title
 * and "Score N unscored leads". Left: the donut with its total and a legend
 * whose Hot / Warm / Cold / Not scored pills filter the list (Converted is
 * shown but is not a filter). Right: the three quick filters that the legend
 * does not cover. Counts come from one GET /ai/leads/summary request; no AI
 * call. Hidden without AI or `ai:use`; a malformed response hides it too.
 */
export function LeadScoreSummaryStrip({
  summaryQuery,
  band,
  quick,
  onBand,
  onQuick,
  canScore,
  onScoreUnscored,
  running,
}: {
  summaryQuery: string;
  band: string | undefined;
  quick: string | undefined;
  onBand: (band: DistributionKey | undefined) => void;
  onQuick: (quick: LeadQuickFilter | undefined) => void;
  canScore: boolean;
  onScoreUnscored: (total: number) => void;
  running: boolean;
}) {
  const available = useAiFeature("leadScore");
  const summary = useLeadScoreSummary(summaryQuery, available);
  if (!available) return null;

  const data = summary.data?.data;
  const activeBand = band && FILTERABLE_BANDS.includes(band) ? (band as DistributionKey) : null;

  if (!data) {
    return summary.isError ? null : <SummarySkeleton />;
  }
  // Anything unexpected hides the strip: a summary is a convenience, never a reason the list breaks.
  if (!data.bands || !data.quick || typeof data.unscoredToScore !== "number") return null;

  const toScore = data.unscoredToScore;
  const action = canScore ? (
    <span title={toScore === 0 ? NOTHING_TO_SCORE_HINT : undefined}>
      <Button type="button" size="sm" className="gs-ai-button" onClick={() => onScoreUnscored(toScore)} disabled={running || toScore === 0}>
        {running ? <Loader2 className="size-(--icon-md) animate-spin" aria-hidden="true" /> : <Sparkles className="size-(--icon-md)" aria-hidden="true" />}
        Score {toScore} unscored {toScore === 1 ? "lead" : "leads"}
      </Button>
    </span>
  ) : null;

  return (
    <SummaryCard
      action={action}
      distribution={
        <ScoreDistribution
          counts={data.bands}
          title="Leads by score priority"
          active={activeBand}
          onSelect={(key) => onBand(activeBand === key ? undefined : key)}
        />
      }
      filters={
        <>
          <QuickFiltersTitle />
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="lead-score-quick-filters">
            {CHIPS.map((chip) => {
              const active = quick === chip.quick;
              return (
                <button
                  key={chip.quick}
                  type="button"
                  title={chip.hint}
                  aria-pressed={active}
                  onClick={() => onQuick(active ? undefined : chip.quick)}
                  className={cn(PILL_CLASS, "text-ink", active ? "border-primary bg-primary-soft font-medium" : "border-line bg-surface hover:bg-surface-hover")}
                >
                  {chip.label}
                  <span className="gs-num rounded-full bg-surface-sunken px-1.5 text-xs leading-5 text-ink-muted">{data.quick[chip.quick]}</span>
                </button>
              );
            })}
          </div>
        </>
      }
    />
  );
}
