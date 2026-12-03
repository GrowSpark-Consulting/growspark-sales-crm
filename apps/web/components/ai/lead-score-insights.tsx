"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarPlus, Lightbulb, MessageSquare, Phone, TrendingUp } from "lucide-react";
import type { ActivityType, LeadResponse, LeadScoreBoost } from "@growspark/shared";
import { recommendedNextAction, type NextActionKind } from "@/lib/lead-score-presentation";
import { DRAFT_COPY } from "@/lib/draft-presentation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ActivityComposer } from "@/components/activities/activity-composer";
import { DraftMessageWithAi } from "@/components/ai/draft-message-with-ai";
import { useAiFeature } from "@/hooks/use-ai";

type ComposerPreset = { type: ActivityType; subject: string; title: string };

/**
 * Part B of the score card (D126, D127): the recommended next action with
 * one-click buttons, and "Boost this score". Both are computed from data the
 * lead response already carries (band, next activity, last activity date, the
 * rules' boost list); no AI call and no new endpoint. The buttons open the
 * existing draft panel and activity form, prefilled.
 */
export function LeadScoreInsights({ lead }: { lead: LeadResponse }) {
  const draftAvailable = useAiFeature("followUp");
  const [composer, setComposer] = useState<ComposerPreset | null>(null);
  const action = recommendedNextAction(lead);
  const boost = lead.scoreDetails?.boost ?? [];
  const firstName = lead.firstName;

  const presets: Record<"CALL" | "TASK" | "NOTE", ComposerPreset> = {
    CALL: { type: "CALL", subject: `Call ${firstName}`, title: "Log a call" },
    TASK: { type: "TASK", subject: `Follow up with ${firstName}`, title: "Create a task" },
    NOTE: { type: "NOTE", subject: `Update on ${firstName}`, title: "Log an activity" },
  };

  const buttonVariant = (kind: NextActionKind) => (action?.primary === kind ? "default" : "outline");

  if (!action && boost.length === 0) return null;

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {action && (
        <div className="space-y-3 rounded-md border border-line bg-surface-sunken p-3" data-testid="next-action">
          <p className="label flex items-center gap-1.5 text-ink-muted">
            <Lightbulb className="size-3.5" aria-hidden="true" />
            Recommended next action
          </p>
          <p className="text-sm font-medium text-ink">{action.text}</p>
          <div className="flex flex-wrap gap-2">
            {draftAvailable && (
              <DraftMessageWithAi
                recordType="lead"
                recordId={lead.id}
                trigger={(open) => (
                  <Button type="button" size="sm" variant={buttonVariant("MESSAGE")} onClick={open}>
                    <MessageSquare className="size-(--icon-md)" aria-hidden="true" />
                    {DRAFT_COPY.button}
                  </Button>
                )}
              />
            )}
            <Button type="button" size="sm" variant={buttonVariant("CALL")} onClick={() => setComposer(presets.CALL)}>
              <Phone className="size-(--icon-md)" aria-hidden="true" />
              Log a call
            </Button>
            <Button type="button" size="sm" variant={buttonVariant("TASK")} onClick={() => setComposer(presets.TASK)}>
              <CalendarPlus className="size-(--icon-md)" aria-hidden="true" />
              Create task
            </Button>
          </div>
        </div>
      )}

      {boost.length > 0 && (
        <div className="space-y-2 rounded-md border border-line p-3" data-testid="boost">
          <p className="label flex items-center gap-1.5 text-ink-muted">
            <TrendingUp className="size-3.5" aria-hidden="true" />
            Boost this score
          </p>
          <ul className="space-y-1" aria-label="Boost this score">
            {boost.slice(0, 5).map((item) => (
              <li key={item.key} className="flex items-center justify-between gap-2 text-sm">
                <BoostLabel item={item} leadId={lead.id} onActivity={(type) => setComposer(type === "CALL" ? presets.CALL : presets.NOTE)} />
                <span className="gs-num shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-xs font-medium text-success" aria-label={`adds ${item.points} points`}>
                  +{item.points}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-muted">Rule points; the AI adjustment may move the final score a little.</p>
        </div>
      )}

      <Dialog open={composer !== null} onOpenChange={(open) => !open && setComposer(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{composer?.title}</DialogTitle>
            <DialogDescription>Saved to this lead&apos;s timeline.</DialogDescription>
          </DialogHeader>
          {composer && (
            <ActivityComposer
              key={`${composer.type}-${composer.subject}`}
              owner="leads"
              recordId={lead.id}
              initialType={composer.type}
              initialSubject={composer.subject}
              onCreated={() => setComposer(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BoostLabel({ item, leadId, onActivity }: { item: LeadScoreBoost; leadId: string; onActivity: (type: "CALL" | "NOTE") => void }) {
  if (item.action === "EDIT") {
    return (
      <Link href={`/leads/${leadId}/edit`} className="text-primary underline-offset-4 hover:underline">
        {item.label}
      </Link>
    );
  }
  if (item.action === "LOG_ACTIVITY" || item.action === "LOG_CALL") {
    return (
      <button type="button" className="text-left text-primary underline-offset-4 hover:underline" onClick={() => onActivity(item.action === "LOG_CALL" ? "CALL" : "NOTE")}>
        {item.label}
      </button>
    );
  }
  return (
    <span className="text-ink">
      {item.label} <span className="text-ink-muted">(Change status, below)</span>
    </span>
  );
}
