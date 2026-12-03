"use client";

import { ThumbsDown, ThumbsUp } from "lucide-react";
import { cn } from "cn";
import {
  ASSISTANT_FEEDBACK_REASONS,
  ASSISTANT_QUESTION_MAX,
  type AssistantFeedbackReason,
  type AssistantFeedbackRequest,
  type AssistantToolName,
} from "@growspark/shared";
import { apiPost } from "@/lib/api-client";
import type { FeedbackState } from "@/lib/assistant-presentation";
import { Tooltip } from "@/components/ui/tooltip";

/**
 * Thumbs up or down on one answer (D180). Quiet: the buttons appear when the
 * answer is hovered or focused, and always on touch screens. Thumbs down
 * offers an optional reason. Only the rating, the reason, the question's
 * length and the tool names are sent; never the question or the answer.
 * Its state lives on the answer (ChatTurn.feedback, D190), so the chosen
 * rating stays selected after the panel is closed and reopened.
 */

export const FEEDBACK_REASON_LABELS: Record<AssistantFeedbackReason, string> = {
  WRONG_NUMBERS: "Wrong numbers",
  NOT_HELPFUL: "Not helpful",
  TOO_LONG: "Too long",
  OTHER: "Other",
};

export function AnswerFeedback({
  questionLength,
  toolsUsed,
  state = { kind: "idle" },
  onChange: setState,
}: {
  questionLength: number;
  toolsUsed: AssistantToolName[];
  state?: FeedbackState | undefined;
  onChange: (next: FeedbackState) => void;
}) {

  async function send(rating: "UP" | "DOWN", reason: AssistantFeedbackReason | null) {
    if (state.kind === "sending" || state.kind === "done") return;
    setState({ kind: "sending", rating });
    const body: AssistantFeedbackRequest = {
      rating,
      reason,
      questionLength: Math.min(Math.max(Math.round(questionLength), 0), ASSISTANT_QUESTION_MAX),
      toolsUsed: [...new Set(toolsUsed)],
    };
    try {
      await apiPost("/api/v1/ai/assistant/feedback", body);
      setState({ kind: "done", rating });
    } catch {
      setState({ kind: "failed" });
    }
  }

  if (state.kind === "done") {
    // The chosen thumb stays selected; a rating is sent once, so neither button acts again.
    const Chosen = state.rating === "UP" ? ThumbsUp : ThumbsDown;
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted" data-testid="aira-feedback-done" data-rating={state.rating}>
        <span
          role="img"
          aria-label={state.rating === "UP" ? "You rated this a good answer" : "You rated this a bad answer"}
          className="grid size-7 place-items-center rounded-md bg-surface-sunken text-ink"
        >
          <Chosen className="size-3.5 fill-current" aria-hidden="true" />
        </span>
        <span role="status" data-testid="aira-feedback-thanks">
          Thanks for the feedback.
        </span>
      </span>
    );
  }
  if (state.kind === "failed") {
    return (
      <p role="status" className="text-xs text-ink-muted">
        {"Couldn't send feedback."}
      </p>
    );
  }
  if (state.kind === "reason") {
    return (
      <div role="group" aria-label="What was wrong? (optional)" className="flex flex-wrap items-center gap-1.5" data-testid="aira-feedback-reasons">
        <span className="text-xs text-ink-muted">What was wrong?</span>
        {ASSISTANT_FEEDBACK_REASONS.map((reason) => (
          <button
            key={reason}
            type="button"
            onClick={() => void send("DOWN", reason)}
            className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs text-ink hover:border-line-strong hover:bg-surface-hover"
          >
            {FEEDBACK_REASON_LABELS[reason]}
          </button>
        ))}
        <button type="button" onClick={() => void send("DOWN", null)} className="rounded-md px-1.5 py-0.5 text-xs text-ink-muted hover:text-ink hover:underline">
          Skip
        </button>
      </div>
    );
  }

  const sending = state.kind === "sending";
  const button = "grid size-7 place-items-center rounded-md text-ink-muted hover:bg-surface-hover hover:text-ink disabled:cursor-default";
  return (
    <div
      className={cn(
        "flex items-center gap-0.5 transition-opacity duration-150",
        // Quiet until the answer is hovered or focused; always visible where there is no hover (touch).
        !sending && "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
      )}
      data-testid="aira-feedback"
    >
      <Tooltip label="Good answer" side="top">
        <button type="button" aria-label="Good answer" disabled={sending} onClick={() => void send("UP", null)} className={button}>
          <ThumbsUp className={cn("size-3.5", sending && state.rating === "UP" && "fill-current")} aria-hidden="true" />
        </button>
      </Tooltip>
      <Tooltip label="Bad answer" side="top">
        <button type="button" aria-label="Bad answer" disabled={sending} onClick={() => setState({ kind: "reason" })} className={button}>
          <ThumbsDown className={cn("size-3.5", sending && state.rating === "DOWN" && "fill-current")} aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
}
