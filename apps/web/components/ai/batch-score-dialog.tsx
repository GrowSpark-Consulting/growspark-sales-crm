"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Hourglass, Loader2, Sparkles } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { LEAD_SCORE_BATCH_MAX, type ScoreBatchResponse, type ScoreBatchResult } from "@growspark/shared";
import { apiPost } from "@/lib/api-client";
import { LEADS_QUERY_KEY_ROOT } from "@/hooks/use-leads";
import { AI_QUERY_KEY_ROOT } from "@/hooks/use-ai";
import {
  classifyScoreSelection,
  idsToScore,
  scoreBandColor,
  scoreBandLabel,
  type ScoreSelectionItem,
} from "@/lib/lead-score-presentation";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AiBadge } from "@/components/ai/ai-badge";
import { aiErrorText } from "@/components/ai/ai-error-message";
import { BandBar } from "@/components/ai/score-distribution";

/** Leads per request: small steps so the dialog can show real progress (D124). */
export const BATCH_STEP = 5;

/**
 * - `selected`: score exactly these ids now.
 * - `unscored`: the "Score N unscored leads" button.
 * - `review` (D132): the leads list's "Score with AI (n)". Shows a confirmation
 *   first (new / stale / already scored and unchanged, and the option to skip
 *   unchanged ones), then runs as `selected` with the ids that are left.
 */
export type BatchTarget = { kind: "selected"; ids: string[] } | { kind: "unscored"; total: number } | { kind: "review"; items: ScoreSelectionItem[] };
type RunJob = Exclude<BatchTarget, { kind: "review" }>;

/** D133: every lead in a non-empty selection is already scored and unchanged (the leads list shows "Rescore (n)"). */
function allUnchanged(items: ScoreSelectionItem[]): boolean {
  return items.length > 0 && classifyScoreSelection(items).unchanged === items.length;
}

/** The checkbox's starting state for a target: ticked, except when everything selected is already up to date. */
function defaultSkip(target: BatchTarget | null): boolean {
  return !(target?.kind === "review" && allUnchanged(target.items));
}

/** Splits ids into consecutive groups of `size`. */
export function chunk<T>(items: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) groups.push(items.slice(index, index + size));
  return groups;
}

interface RunState {
  kind: RunJob["kind"];
  running: boolean;
  done: number;
  target: number;
  results: ScoreBatchResult[];
  rulesOnly: number;
  skipped: number;
  stopped: boolean;
  /** Selected-lead runs: ids not reached yet (for Continue). */
  leftIds: string[];
  /** Unscored runs: how many unscored leads are left (approximate after a stop). */
  leftUnscored: number;
  error: unknown;
}

const initial = (kind: RunJob["kind"], target: number): RunState => ({
  kind,
  running: true,
  done: 0,
  target,
  results: [],
  rulesOnly: 0,
  skipped: 0,
  stopped: false,
  leftIds: [],
  leftUnscored: 0,
  error: null,
});

/**
 * The batch scoring panel (D124): runs while open, in steps of five leads
 * through POST /ai/leads/score-batch, so it shows real progress. At the end:
 * counts per band, a small distribution bar, each lead's old -> new score, and
 * a friendly note with "Continue" if an AI limit stopped it early. Closing it
 * stops after the current step.
 *
 * For a `review` target it first asks for confirmation (D132); `onConfirm` is
 * called when the run starts (the leads list clears its selection then).
 */
export function BatchScoreDialog({ target, onClose, onConfirm }: { target: BatchTarget | null; onClose: () => void; onConfirm?: () => void }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<RunState | null>(null);
  // D132: skip starts ticked. D133: unticked when every selected lead is already scored and unchanged ("Rescore (n)"),
  // because rescoring is what the user asked for. Reset whenever a new target arrives, during render so the
  // first frame is already right (no flash of "Nothing to score").
  const [skipUnchanged, setSkipUnchanged] = useState(() => defaultSkip(target));
  const [skipTarget, setSkipTarget] = useState(target);
  if (target !== skipTarget) {
    setSkipTarget(target);
    setSkipUnchanged(defaultSkip(target));
  }
  const cancelled = useRef(false);

  const run = useCallback(
    async (job: RunJob) => {
      cancelled.current = false;
      const goal = job.kind === "selected" ? job.ids.length : Math.min(LEAD_SCORE_BATCH_MAX, job.total);
      setState(initial(job.kind, goal));
      const apply = (data: ScoreBatchResponse["data"], processed: number) =>
        setState((current) =>
          current && {
            ...current,
            done: current.done + processed,
            results: [...current.results, ...data.results],
            rulesOnly: current.rulesOnly + data.rulesOnly,
            skipped: current.skipped + data.skipped,
          },
        );
      try {
        if (job.kind === "selected") {
          const groups = chunk(job.ids, BATCH_STEP);
          for (const [index, ids] of groups.entries()) {
            if (cancelled.current) break;
            const { data } = await apiPost<ScoreBatchResponse>("/api/v1/ai/leads/score-batch", { leadIds: ids });
            apply(data, ids.length - data.remaining);
            if (data.stoppedByLimit) {
              const left = [...ids.slice(ids.length - data.remaining), ...groups.slice(index + 1).flat()];
              setState((current) => current && { ...current, stopped: true, leftIds: left });
              break;
            }
          }
        } else {
          let processed = 0;
          while (processed < goal && !cancelled.current) {
            const limit = Math.min(BATCH_STEP, goal - processed);
            const { data } = await apiPost<ScoreBatchResponse>("/api/v1/ai/leads/score-batch", { mode: "unscored", limit });
            const step = data.scored + data.skipped;
            processed += step;
            apply(data, step);
            if (data.stoppedByLimit) {
              setState((current) => current && { ...current, stopped: true, leftUnscored: Math.max(0, job.total - processed) });
              break;
            }
            if (step === 0) break; // nothing left to score
          }
        }
      } catch (error) {
        setState((current) => current && { ...current, error });
      } finally {
        setState((current) => current && { ...current, running: false });
        await queryClient.invalidateQueries({ queryKey: [LEADS_QUERY_KEY_ROOT] });
        await queryClient.invalidateQueries({ queryKey: [AI_QUERY_KEY_ROOT, "lead-summary"] });
      }
    },
    [queryClient],
  );

  useEffect(() => {
    if (target && target.kind !== "review") void run(target);
  }, [target, run]);

  function close() {
    cancelled.current = true;
    onClose();
    setState(null);
  }

  function continueRun() {
    if (!state) return;
    if (state.kind === "selected") void run({ kind: "selected", ids: state.leftIds });
    else void run({ kind: "unscored", total: state.leftUnscored });
  }

  const review = target?.kind === "review" ? target.items : null;
  const reviewCounts = review ? classifyScoreSelection(review) : null;
  const reviewIds = review ? idsToScore(review, skipUnchanged) : [];

  function confirmReview() {
    if (reviewIds.length === 0) return;
    onConfirm?.();
    void run({ kind: "selected", ids: reviewIds });
  }

  const s = state;
  const percent = s && s.target > 0 ? Math.round((Math.min(s.done, s.target) / s.target) * 100) : 0;
  const counts = { HOT: 0, WARM: 0, COLD: 0 };
  for (const result of s?.results ?? []) counts[result.band] += 1;
  const leftCount = s ? (s.kind === "selected" ? s.leftIds.length : s.leftUnscored) : 0;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Score leads with AI <AiBadge />
          </DialogTitle>
          <DialogDescription>Scores are indicative, not a guarantee. You can close this at any time; scores already saved stay saved.</DialogDescription>
        </DialogHeader>

        {!s && reviewCounts && (
          <div className="space-y-4" data-testid="batch-review">
            <ul className="divide-y divide-line rounded-md border border-line text-sm" aria-label="Selected leads">
              <li className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="text-ink">New (not scored yet)</span>
                <span className="gs-num font-semibold text-ink">{reviewCounts.unscored}</span>
              </li>
              <li className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="text-ink">Details changed since last score</span>
                <span className="gs-num font-semibold text-ink">{reviewCounts.stale}</span>
              </li>
              <li className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="text-ink">Already scored and unchanged</span>
                <span className="gs-num font-semibold text-ink">{reviewCounts.unchanged}</span>
              </li>
            </ul>
            <label className="flex items-start gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={skipUnchanged}
                onChange={(event) => setSkipUnchanged(event.target.checked)}
              />
              <span>Skip leads already scored and unchanged</span>
            </label>
            <p className="small text-ink-muted">New and changed leads are always scored.</p>
            {reviewIds.length > 0 ? (
              <p className="text-sm text-ink" data-testid="batch-review-calls">
                {allUnchanged(review!) && !skipUnchanged
                  ? `${reviewIds.length === 1 ? "This lead already has" : "These leads already have"} an up-to-date score and will be re-scored. `
                  : ""}
                This will use {plural(reviewIds.length, "AI call", "AI calls")} (one per lead).
              </p>
            ) : (
              <p className="text-sm text-ink" role="status" data-testid="batch-review-calls">
                Nothing to score: every selected lead is already scored and unchanged. Untick the option above to rescore them anyway.
              </p>
            )}
          </div>
        )}

        {s && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 text-ink">
                  {s.running ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Sparkles className="size-4 text-success" aria-hidden="true" />}
                  {s.running ? "Scoring…" : "Done"}
                </span>
                <span className="gs-num text-ink-muted">
                  {Math.min(s.done, s.target)} of {s.target}
                </span>
              </div>
              <div
                className="h-2 w-full overflow-hidden rounded-full bg-surface-sunken"
                role="progressbar"
                aria-label="Scoring progress"
                aria-valuemin={0}
                aria-valuemax={s.target}
                aria-valuenow={Math.min(s.done, s.target)}
              >
                <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
              </div>
            </div>

            {s.error != null && (
              <Alert variant="destructive">
                <AlertDescription>{aiErrorText(s.error)}</AlertDescription>
              </Alert>
            )}

            {s.stopped && (
              <div className="flex items-start gap-2 rounded-md border border-line bg-warning-soft p-3 text-sm text-ink" role="status">
                <Hourglass className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                <p>
                  Paused at the AI limit, so we stopped to save your quota. {leftCount} {leftCount === 1 ? "lead is" : "leads are"} left. Wait a minute,
                  then press Continue.
                </p>
              </div>
            )}

            {!s.running && (
              <div className="space-y-3" data-testid="batch-results">
                <div className="grid grid-cols-3 gap-2 text-center">
                  {(["HOT", "WARM", "COLD"] as const).map((band) => (
                    <div key={band} className="rounded-md p-2" style={{ background: scoreBandColor(band).soft }}>
                      <p className="gs-num text-xl font-semibold" style={{ color: scoreBandColor(band).solid }}>
                        {counts[band]}
                      </p>
                      <p className="text-xs text-ink">{scoreBandLabel(band)}</p>
                    </div>
                  ))}
                </div>
                <BandBar hot={counts.HOT} warm={counts.WARM} cold={counts.COLD} label="New scores by band" />
                <p className="small text-ink-muted">
                  {s.results.length} scored
                  {s.rulesOnly > 0 ? `, ${s.rulesOnly} rules only` : ""}
                  {s.skipped > 0 ? `, ${s.skipped} skipped (archived, converted or not found)` : ""}.
                </p>
                {s.results.length > 0 && (
                  <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-md border border-line" aria-label="New scores">
                    {s.results.map((result) => (
                      <li key={result.leadId} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                        <Link href={`/leads/${result.leadId}`} className="truncate text-ink hover:underline">
                          {result.name}
                        </Link>
                        <span className="flex shrink-0 items-center gap-1.5 gs-num">
                          <span className="text-ink-muted">{result.previousScore ?? "–"}</span>
                          <ArrowRight className="size-3.5 text-ink-muted" aria-label="to" />
                          <span className="font-semibold" style={{ color: scoreBandColor(result.band).solid }}>
                            {result.score}
                          </span>
                          <span className="text-xs text-ink-muted">{scoreBandLabel(result.band)}</span>
                          {result.method === "RULES_ONLY" && <span className="rounded-sm bg-surface-sunken px-1 text-xs text-ink-muted">Rules only</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {!s && review && (
            <>
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="button" className="gs-ai-button" onClick={confirmReview} disabled={reviewIds.length === 0}>
                <Sparkles className="size-(--icon-md)" aria-hidden="true" />
                Score {plural(reviewIds.length, "lead", "leads")}
              </Button>
            </>
          )}
          {s && !s.running && s.stopped && leftCount > 0 && (
            <Button type="button" onClick={continueRun} className="gs-ai-button">
              <Sparkles className="size-(--icon-md)" aria-hidden="true" />
              Continue
            </Button>
          )}
          {(s || !review) && (
            <Button type="button" variant="outline" onClick={close}>
              {s?.running ? "Stop and close" : "Done"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
