"use client";

import { HoverCard } from "radix-ui";
import { Minus, Pin, Plus } from "lucide-react";
import { cn } from "cn";
import type { LeadScoreSummary } from "@growspark/shared";
import { useAiFeature } from "@/hooks/use-ai";
import { scoreAriaLabel, scoreBandColor, scoreBandLabel } from "@/lib/lead-score-presentation";

const RING_R = 9;
const RING_C = 2 * Math.PI * RING_R;

/**
 * A lead's score at a glance (D125): a small ring filled to the score with
 * the number inside, the band word beside it, and a pin when staff set the
 * priority. Hover or keyboard focus opens a small card with the band, the
 * score and the top two reasons. Reads only the data it is given (lists
 * already carry it), so it never makes a request of its own.
 *
 * Renders nothing when AI is off, lead scoring is not live or the user lacks
 * `ai:use`, so every surface that uses it respects that automatically.
 */
export function ScoreBadge({
  score,
  className,
  interactive = true,
}: {
  score: LeadScoreSummary;
  className?: string;
  /**
   * False inside another interactive widget (a search listbox option): no tab
   * stop and no hover card, just the ring, number and band word.
   */
  interactive?: boolean;
}) {
  const available = useAiFeature("leadScore");
  if (!available) return null;

  const { value, band, scoreBand, overridden, reasons } = score;
  const label = scoreAriaLabel(value, band) + (overridden ? ", priority set by staff" : "");

  if (value === null && !band) {
    return (
      <span className={cn("inline-flex items-center gap-1.5 text-xs text-ink-muted", className)} aria-label="Lead not scored">
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <circle cx="12" cy="12" r={RING_R} fill="none" stroke="var(--line-strong)" strokeWidth="2" strokeDasharray="3 3" />
        </svg>
        Not scored
      </span>
    );
  }

  const color = band ? scoreBandColor(band) : { solid: "var(--ink-muted)", soft: "var(--surface-sunken)" };
  const filled = value === null ? 0 : (value / 100) * RING_C;

  const badge = (
        <span
          tabIndex={interactive ? 0 : undefined}
          role="img"
          aria-label={label}
          className={cn(
            "inline-flex cursor-default items-center gap-1.5 rounded-full py-0.5 pr-2 pl-0.5 text-xs font-medium",
            className,
          )}
          style={{ background: color.soft, color: color.solid }}
          data-band={band ?? "NONE"}
        >
          <svg viewBox="0 0 24 24" className="size-6 -rotate-90" aria-hidden="true">
            <circle cx="12" cy="12" r={RING_R} fill="var(--surface)" stroke="var(--line)" strokeWidth="3" />
            {value !== null && (
              <circle cx="12" cy="12" r={RING_R} fill="none" stroke={color.solid} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${filled} ${RING_C}`} />
            )}
            <text x="12" y="12" transform="rotate(90 12 12)" textAnchor="middle" dominantBaseline="central" className="gs-num fill-ink text-[8px] font-semibold">
              {value ?? "–"}
            </text>
          </svg>
          <span aria-hidden="true">{band ? scoreBandLabel(band) : "Scored"}</span>
          {overridden && <Pin className="size-3" aria-hidden="true" />}
        </span>
  );
  if (!interactive) return badge;

  return (
    <HoverCard.Root openDelay={250} closeDelay={100}>
      <HoverCard.Trigger asChild>
        {badge}
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          side="top"
          align="start"
          sideOffset={6}
          className="z-50 w-64 space-y-2 rounded-lg border border-line bg-surface p-3 text-sm text-ink shadow-(--shadow-md)"
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-semibold" style={{ color: color.solid }}>
              {band ? scoreBandLabel(band) : "Scored"}
            </span>
            <span className="gs-num text-ink-muted">{value === null ? "Not scored" : `${value} / 100`}</span>
          </div>
          {overridden && (
            <p className="small text-ink-muted">
              Priority set by staff{scoreBand ? ` (score said ${scoreBandLabel(scoreBand)})` : ""}
            </p>
          )}
          {reasons.length > 0 && (
            <ul className="space-y-1">
              {reasons.map((reason, index) => (
                <li key={`${index}-${reason.text}`} className="flex items-start gap-1.5">
                  {reason.impact === "positive" ? (
                    <Plus className="mt-0.5 size-3.5 shrink-0 text-success" aria-label="In favour" />
                  ) : (
                    <Minus className="mt-0.5 size-3.5 shrink-0 text-danger" aria-label="Against" />
                  )}
                  <span>{reason.text}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-ink-muted">Indicative, not a guarantee</p>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}
