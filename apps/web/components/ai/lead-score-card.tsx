"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Loader2, Minus, Pin, Plus, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "cn";
import {
  PERMISSIONS,
  PRIORITY_OVERRIDE_REASON_MAX,
  SCORE_BANDS,
  type LeadResponse,
  type LeadScore,
  type LeadScoreDetails,
  type ScoreBand,
  type ScoreLeadResponse,
} from "@growspark/shared";
import { apiPost, apiPut, ApiError } from "@/lib/api-client";
import { LEADS_QUERY_KEY_ROOT } from "@/hooks/use-leads";
import { useAiFeature } from "@/hooks/use-ai";
import { useMe } from "@/hooks/use-me";
import {
  rulesOnlyExplanation,
  scoreBandColor,
  scoreBandLabel,
  scoreBuildSegments,
  scoreHeadline,
  scoredAgo,
} from "@/lib/lead-score-presentation";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AiBadge } from "@/components/ai/ai-badge";
import { AiErrorMessage } from "@/components/ai/ai-error-message";
import { ScoreGauge } from "@/components/ai/score-gauge";
import { LeadScoreInsights } from "@/components/ai/lead-score-insights";
import { HowScoreIsCalculated } from "@/components/ai/how-score-is-calculated";

/**
 * "Lead score" card on the lead page (AI Day 2; redesigned D121-D126): a
 * semicircular gauge with the band, a one-line headline, how the score was
 * built (rules + AI adjustment), one bar per scoring rule, the reasons, the
 * staff override, and (Part B) the recommended next action and "Boost this
 * score". Everything new is computed from data the lead response already
 * carries or from the deterministic rules: no extra AI call.
 *
 * Hidden entirely when AI is off, lead scoring is not live, or the user lacks
 * `ai:use`. The buttons also need `leads:write` (the API checks both again).
 */
export function LeadScoreCard({ lead }: { lead: LeadResponse }) {
  const available = useAiFeature("leadScore");
  const me = useMe();
  const queryClient = useQueryClient();
  const [scoring, setScoring] = useState(false);
  const [justScored, setJustScored] = useState(false);
  const [scoreError, setScoreError] = useState<unknown>(null);
  const [fallbackNote, setFallbackNote] = useState<string | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    if (!justScored) return;
    const timer = setTimeout(() => setJustScored(false), 2500);
    return () => clearTimeout(timer);
  }, [justScored]);

  if (!available) return null;

  const permissions = me.data?.data?.permissions;
  const canWrite = Array.isArray(permissions) && permissions.includes(PERMISSIONS.LEADS_WRITE);
  const notScorable = lead.status === "CONVERTED" ? "Converted leads aren't scored" : lead.archivedAt ? "Archived leads aren't scored" : null;
  const editable = canWrite && notScorable === null;
  const canOverride = canWrite && !lead.archivedAt;
  const { score, priorityOverride, scoreStale, scoreDetails } = lead;
  const refresh = () => queryClient.invalidateQueries({ queryKey: [LEADS_QUERY_KEY_ROOT] });

  async function runScore() {
    setScoring(true);
    setScoreError(null);
    setFallbackNote(null);
    try {
      const result = await apiPost<ScoreLeadResponse>(`/api/v1/ai/leads/${lead.id}/score`);
      setFallbackNote(rulesOnlyExplanation(result.data.aiError));
      setJustScored(true);
      toast.success(`Lead scored: ${result.data.score.value} (${scoreBandLabel(result.data.score.band)}).`);
      await refresh();
    } catch (error) {
      setScoreError(error);
    } finally {
      setScoring(false);
    }
  }

  /** Puts the previous override back (the toast's Undo). */
  async function restoreOverride(previous: { band: ScoreBand; reason: string | null } | null) {
    try {
      await apiPut(
        `/api/v1/leads/${lead.id}/priority-override`,
        previous ? { band: previous.band, reason: previous.reason ?? "Restored" } : { band: null },
      );
      toast.success(previous ? `Priority restored to ${scoreBandLabel(previous.band)}.` : "Priority override removed.");
      await refresh();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Could not undo the change.");
    }
  }

  const previousOverride = priorityOverride ? { band: priorityOverride.band, reason: priorityOverride.reason } : null;

  async function clearOverride() {
    setClearing(true);
    try {
      await apiPut(`/api/v1/leads/${lead.id}/priority-override`, { band: null });
      toast.success("Priority override cleared.", { action: { label: "Undo", onClick: () => void restoreOverride(previousOverride) } });
      await refresh();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Could not clear the priority.");
    } finally {
      setClearing(false);
    }
  }

  const scoreButton = editable ? (
    score ? (
      <Button type="button" size="sm" variant="outline" onClick={runScore} disabled={scoring}>
        {scoring ? <Loader2 className="size-(--icon-md) animate-spin" aria-hidden="true" /> : justScored ? <Check className="size-(--icon-md) text-success" aria-hidden="true" /> : <RefreshCw className="size-(--icon-md)" aria-hidden="true" />}
        {scoring ? "Scoring…" : justScored ? "Scored" : "Rescore"}
      </Button>
    ) : (
      <Button type="button" onClick={runScore} disabled={scoring} className="gs-ai-button">
        {scoring ? <Loader2 className="size-(--icon-md) animate-spin" aria-hidden="true" /> : <Sparkles className="size-(--icon-md)" aria-hidden="true" />}
        {scoring ? "Scoring…" : "Score with AI"}
      </Button>
    )
  ) : null;

  return (
    <section
      className="relative space-y-4 overflow-hidden rounded-lg border border-line bg-surface p-4 sm:p-5"
      aria-labelledby="lead-score-heading"
      aria-busy={scoring}
    >
      {scoring && <div className="gs-shimmer pointer-events-none absolute inset-0" aria-hidden="true" data-testid="score-shimmer" />}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="lead-score-heading" className="h3 flex items-center gap-2">
          Lead score <AiBadge />
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <HowScoreIsCalculated />
          {canOverride && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setOverrideOpen(true)}>
              <Pin className="size-(--icon-md)" aria-hidden="true" />
              Set priority
            </Button>
          )}
        </div>
      </div>

      {scoreError != null && <AiErrorMessage error={scoreError} />}
      {fallbackNote && (
        <Alert>
          <AlertDescription>{fallbackNote}</AlertDescription>
        </Alert>
      )}

      {priorityOverride && (
        <div
          className="flex flex-wrap items-start justify-between gap-2 rounded-md border px-3 py-2 text-sm"
          style={{ borderColor: scoreBandColor(priorityOverride.band).solid, background: scoreBandColor(priorityOverride.band).soft }}
          data-testid="override-row"
        >
          <div className="flex items-start gap-2">
            <Pin className="mt-0.5 size-4 shrink-0" style={{ color: scoreBandColor(priorityOverride.band).solid }} aria-hidden="true" />
            <div>
              <p className="text-ink">
                Priority set to <strong>{scoreBandLabel(priorityOverride.band)}</strong>
                {priorityOverride.byName ? ` by ${priorityOverride.byId === me.data?.data?.user?.id ? "you" : priorityOverride.byName}` : ""}
                {score ? ` (score said ${scoreBandLabel(score.band)})` : ""}
              </p>
              {priorityOverride.reason && <p className="text-ink-muted">{priorityOverride.reason}</p>}
            </div>
          </div>
          {canOverride && (
            <Button type="button" size="sm" variant="ghost" onClick={clearOverride} disabled={clearing}>
              {clearing ? "Clearing…" : "Clear"}
            </Button>
          )}
        </div>
      )}

      {score ? (
        <ScoredBody
          lead={lead}
          score={score}
          details={scoreDetails}
          stale={Boolean(scoreStale) && editable}
          scoreButton={scoreButton}
          notScorable={notScorable}
        />
      ) : (
        <EmptyBody notScorable={notScorable} editable={editable} scoreButton={scoreButton} />
      )}

      {/* Part B (D126, D127): next action and "Boost this score"; only while the lead can still be scored. */}
      {editable && <LeadScoreInsights lead={lead} />}

      {score && (
        <p className="flex flex-wrap gap-x-3 gap-y-1 border-t border-line pt-3 text-xs text-ink-muted">
          <span>Indicative, not a guarantee</span>
          {score.method === "AI" && <span>AI-generated, please review</span>}
          <span>{scoredAgo(score.scoredAt)}</span>
        </p>
      )}

      {canOverride && (
        <PriorityOverrideDialog
          // Remounted on every open, so the form always starts fresh.
          key={overrideOpen ? "open" : "closed"}
          leadId={lead.id}
          open={overrideOpen}
          onOpenChange={setOverrideOpen}
          initialBand={priorityOverride?.band ?? score?.band ?? null}
          onChanged={(band) =>
            toast.success(`Priority set to ${scoreBandLabel(band)}.`, {
              action: { label: "Undo", onClick: () => void restoreOverride(previousOverride) },
            })
          }
        />
      )}
    </section>
  );
}

function ScoredBody({
  lead,
  score,
  details,
  stale,
  scoreButton,
  notScorable,
}: {
  lead: LeadResponse;
  score: LeadScore;
  details: LeadScoreDetails | undefined;
  stale: boolean;
  scoreButton: React.ReactNode;
  notScorable: string | null;
}) {
  const segments = scoreBuildSegments(score.rulePoints, score.adjustment);
  return (
    <div className="grid gap-5 md:grid-cols-[minmax(200px,260px)_1fr]">
      <div className="flex flex-col items-center gap-2">
        <ScoreGauge value={score.value} band={score.band} />
        <p className="text-center text-sm font-medium text-ink" data-testid="score-headline">
          {scoreHeadline(lead)}
        </p>
        {notScorable && <p className="small text-center text-ink-muted">{notScorable}</p>}
        {(scoreButton || stale) && (
          <div className="flex flex-col items-center gap-1">
            {scoreButton}
            {stale && <span className="small text-ink-muted">Details changed since last score</span>}
          </div>
        )}
      </div>

      <div className="min-w-0 space-y-4">
        <div className="space-y-1.5">
          <p className="label text-ink-muted">How this score was built</p>
          <div
            className="flex h-3 w-full overflow-hidden rounded-full bg-surface-sunken"
            role="img"
            aria-label={
              score.adjustment === null
                ? `Rules ${score.rulePoints} points, rules only`
                : `Rules ${score.rulePoints} points, AI adjustment ${score.adjustment >= 0 ? "+" : ""}${score.adjustment}, total ${score.value}`
            }
          >
            <div className="h-full bg-primary" style={{ width: `${segments.rules}%` }} />
            {segments.minus > 0 && (
              <div className="h-full bg-danger-soft" style={{ width: `${segments.minus}%`, backgroundImage: "repeating-linear-gradient(45deg, var(--danger) 0 2px, transparent 2px 5px)" }} />
            )}
            {segments.plus > 0 && <div className="h-full bg-success" style={{ width: `${segments.plus}%` }} />}
          </div>
          <p className="small gs-num text-ink-muted">
            Rules {score.rulePoints}
            {score.adjustment === null ? (
              <span className="ml-2 rounded-sm bg-surface-sunken px-1.5 py-0.5 text-ink">Rules only</span>
            ) : (
              <>
                {" "}
                <span className={score.adjustment < 0 ? "text-danger" : "text-success"}>
                  {score.adjustment >= 0 ? "+" : "−"} AI {Math.abs(score.adjustment)}
                </span>{" "}
                = {score.value}
              </>
            )}
          </p>
        </div>

        {details && (
          <div className="space-y-2">
            <p className="label text-ink-muted">Scoring rules</p>
            <ul className="space-y-2" aria-label="Scoring rules">
              {details.factors.map((factor) => (
                <li key={factor.signal} className="grid grid-cols-[minmax(0,8.5rem)_1fr_auto] items-center gap-2 text-sm">
                  <span className="truncate text-ink">{factor.label}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-surface-sunken" aria-hidden="true">
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${factor.max === 0 ? 0 : (factor.points / factor.max) * 100}%` }} />
                  </span>
                  <span className="gs-num text-ink-muted" aria-label={`${factor.points} of ${factor.max} points`}>
                    {factor.points}/{factor.max}
                  </span>
                </li>
              ))}
            </ul>
            {details.rulePointsNow !== score.rulePoints && (
              <p className="small text-ink-muted">
                Based on the current details the rules now give {details.rulePointsNow} (the saved score used {score.rulePoints}).
              </p>
            )}
          </div>
        )}

        {score.reasons.length > 0 && (
          <ul className="space-y-1.5" aria-label="Reasons">
            {score.reasons.map((reason, index) => (
              <li
                key={`${index}-${reason.text}`}
                className={cn(
                  "flex items-start gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink",
                  reason.impact === "positive" ? "bg-success-soft" : "bg-danger-soft",
                )}
              >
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
      </div>
    </div>
  );
}

function EmptyBody({ notScorable, editable, scoreButton }: { notScorable: string | null; editable: boolean; scoreButton: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-4 text-center sm:flex-row sm:text-left">
      <svg viewBox="0 0 96 64" className="h-16 w-24 shrink-0" aria-hidden="true">
        <path d="M12 56 A36 36 0 0 1 84 56" fill="none" stroke="var(--surface-sunken)" strokeWidth="10" strokeLinecap="round" />
        <path d="M12 56 A36 36 0 0 1 30 25" fill="none" stroke="var(--info-soft)" strokeWidth="10" strokeLinecap="round" />
        <path d="M48 20 l2.2 5.6 5.6 2.2 -5.6 2.2 -2.2 5.6 -2.2 -5.6 -5.6 -2.2 5.6 -2.2 z" fill="var(--accent)" />
        <circle cx="66" cy="16" r="2" fill="var(--warning)" />
        <circle cx="30" cy="12" r="1.5" fill="var(--primary)" />
      </svg>
      <div className="flex-1 space-y-2">
        <p className="text-sm text-ink">
          {notScorable ?? "Not scored yet."}{" "}
          {notScorable === null && (
            <span className="text-ink-muted">
              {editable ? "Score this lead to see a Hot, Warm or Cold priority, with the reasons behind it." : "Someone with edit access can score it."}
            </span>
          )}
        </p>
        {scoreButton}
      </div>
    </div>
  );
}

function PriorityOverrideDialog({
  leadId,
  open,
  onOpenChange,
  initialBand,
  onChanged,
}: {
  leadId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialBand: ScoreBand | null;
  onChanged: (band: ScoreBand) => void;
}) {
  const queryClient = useQueryClient();
  const [band, setBand] = useState<ScoreBand | null>(initialBand);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = reason.trim();
  const canSave = band !== null && trimmed.length > 0 && trimmed.length <= PRIORITY_OVERRIDE_REASON_MAX && !saving;

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await apiPut(`/api/v1/leads/${leadId}/priority-override`, { band, reason: trimmed });
      onChanged(band!);
      await queryClient.invalidateQueries({ queryKey: [LEADS_QUERY_KEY_ROOT] });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the priority.");
    } finally {
      setSaving(false);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === "ArrowRight" ? (index + 1) % SCORE_BANDS.length : event.key === "ArrowLeft" ? (index + SCORE_BANDS.length - 1) % SCORE_BANDS.length : -1;
    if (next < 0) return;
    event.preventDefault();
    setBand(SCORE_BANDS[next]!);
    document.getElementById(`override-band-${SCORE_BANDS[next]}`)?.focus();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Set priority</DialogTitle>
          <DialogDescription>
            Your choice wins over the score until you clear it. Say why, so the team knows. This is separate from the Low / Medium / High
            priority on the lead form.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label id="override-band-label">Priority</Label>
            <div role="radiogroup" aria-labelledby="override-band-label" className="grid grid-cols-3 rounded-md border border-line-strong p-0.5">
              {SCORE_BANDS.map((value, index) => {
                const selected = band === value;
                const color = scoreBandColor(value);
                return (
                  <button
                    key={value}
                    id={`override-band-${value}`}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected || (band === null && index === 0) ? 0 : -1}
                    onClick={() => setBand(value)}
                    onKeyDown={(event) => handleKeyDown(event, index)}
                    className="rounded-[5px] px-3 py-1.5 text-sm font-medium"
                    style={selected ? { background: color.soft, color: color.solid, boxShadow: `inset 0 0 0 1px ${color.solid}` } : undefined}
                  >
                    {scoreBandLabel(value)}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="override-reason">Reason</Label>
            <Textarea
              id="override-reason"
              value={reason}
              maxLength={PRIORITY_OVERRIDE_REASON_MAX}
              onChange={(event) => setReason(event.target.value)}
              placeholder="e.g. Met the founder at an event; budget confirmed"
              rows={3}
            />
            <p className="small text-right text-ink-muted">
              {reason.length}/{PRIORITY_OVERRIDE_REASON_MAX}
            </p>
          </div>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={!canSave}>
            {saving ? "Saving…" : "Save priority"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
