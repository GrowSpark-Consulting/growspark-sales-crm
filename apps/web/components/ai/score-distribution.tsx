"use client";

import { cn } from "cn";
import {
  DISTRIBUTION_KEYS,
  FILTERABLE_DISTRIBUTION_KEYS,
  distributionColor,
  distributionLabel,
  distributionSegments,
  type DistributionCounts,
  type DistributionKey,
} from "@/lib/lead-score-presentation";

const R = 15.9155; // circumference = 100, so dash lengths read as percentages
const STROKE = 6;

/** Shared pill shape for the legend and the quick-filter chips (D133): same height, same padding. */
export const PILL_CLASS = "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-sm";

const CONVERTED_HINT = "Converted leads without a score. Converted leads are not scored, so this is not a filter.";

/**
 * Hot / Warm / Cold / Not scored / Converted as a small donut (one image with
 * a text alternative) plus a two-column legend of equal pills (D133). With
 * `onSelect`, the Hot, Warm, Cold and Not scored pills are toggle buttons
 * (aria-pressed), so the band filter works by keyboard; clicking a donut
 * segment does the same with a mouse. Converted (D132) is always listed, in
 * the same pill shape but muted, and is never a filter.
 */
export function ScoreDistribution({
  counts,
  title,
  active,
  onSelect,
}: {
  counts: DistributionCounts;
  title: string;
  active?: DistributionKey | null;
  onSelect?: (key: DistributionKey) => void;
}) {
  const segments = distributionSegments(counts);
  const count = (key: DistributionKey) => (key === "CONVERTED" ? (counts.CONVERTED ?? 0) : counts[key]);
  const filterable = (key: DistributionKey) => onSelect !== undefined && FILTERABLE_DISTRIBUTION_KEYS.includes(key);
  const total = DISTRIBUTION_KEYS.reduce((sum, key) => sum + count(key), 0);
  const description = `${title}: ${DISTRIBUTION_KEYS.map((key) => `${distributionLabel(key)} ${count(key)}`).join(", ")}`;

  return (
    <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
      <div className="relative size-24 shrink-0" role="img" aria-label={description}>
        <svg viewBox="0 0 42 42" className="size-full -rotate-90" aria-hidden="true">
          <circle cx="21" cy="21" r={R} fill="none" stroke="var(--surface-sunken)" strokeWidth={STROKE} />
          {segments.map((segment) => (
            <circle
              key={segment.key}
              cx="21"
              cy="21"
              r={R}
              fill="none"
              stroke={distributionColor(segment.key)}
              strokeWidth={active && active !== segment.key ? STROKE - 2 : STROKE}
              strokeDasharray={`${segment.fraction * 100} ${100 - segment.fraction * 100}`}
              strokeDashoffset={-segment.offset * 100}
              className={filterable(segment.key) ? "cursor-pointer" : undefined}
              onClick={filterable(segment.key) ? () => onSelect!(segment.key) : undefined}
              data-segment={segment.key}
            />
          ))}
        </svg>
        <span className="absolute inset-0 flex flex-col items-center justify-center" aria-hidden="true">
          <span className="gs-num text-lg font-semibold text-ink">{total}</span>
          <span className="caption text-ink-muted">leads</span>
        </span>
      </div>
      <ul className="grid w-full grid-cols-2 gap-1.5 sm:w-auto sm:min-w-72" aria-label={title}>
        {DISTRIBUTION_KEYS.map((key) => {
          const isActive = active === key;
          const content = (
            <>
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: distributionColor(key) }} aria-hidden="true" />
              <span className="truncate">{distributionLabel(key)}</span>
              <span className={cn("gs-num ml-auto", isActive ? "text-ink" : "text-ink-muted")}>{count(key)}</span>
            </>
          );
          return (
            <li key={key} className="min-w-0">
              {filterable(key) ? (
                <button
                  type="button"
                  aria-pressed={isActive}
                  title={isActive ? `Showing ${distributionLabel(key)} only. Click again to clear.` : `Show ${distributionLabel(key)} only`}
                  onClick={() => onSelect!(key)}
                  className={cn(
                    PILL_CLASS,
                    "w-full text-ink",
                    isActive ? "border-primary bg-primary-soft font-medium" : "border-line bg-surface hover:bg-surface-hover",
                  )}
                >
                  {content}
                </button>
              ) : (
                <span className={cn(PILL_CLASS, "w-full border-line bg-surface-sunken text-ink-muted")} title={key === "CONVERTED" ? CONVERTED_HINT : undefined}>
                  {content}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Hot / Warm / Cold as one horizontal stacked bar (one image with a text
 * alternative). Used by the batch results and the Reports lead quality panel.
 */
export function BandBar({ hot, warm, cold, label, className }: { hot: number; warm: number; cold: number; label: string; className?: string }) {
  const total = hot + warm + cold;
  const parts = [
    { key: "HOT" as const, count: hot },
    { key: "WARM" as const, count: warm },
    { key: "COLD" as const, count: cold },
  ];
  return (
    <div
      className={cn("flex h-3 w-full overflow-hidden rounded-full bg-surface-sunken", className)}
      role="img"
      aria-label={`${label}: ${parts.map((part) => `${distributionLabel(part.key)} ${part.count}`).join(", ")}`}
    >
      {total > 0 &&
        parts.map((part) =>
          part.count > 0 ? (
            <span key={part.key} className="h-full" style={{ width: `${(part.count / total) * 100}%`, background: distributionColor(part.key) }} />
          ) : null,
        )}
    </div>
  );
}
