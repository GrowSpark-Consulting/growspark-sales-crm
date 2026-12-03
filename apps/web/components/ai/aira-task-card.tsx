"use client";

import { useId, useRef } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, CalendarPlus, Check, Contact, Handshake, Loader2, ShieldCheck, Target } from "lucide-react";
import { cn } from "cn";
import { ASSISTANT_TASK_TITLE_MAX, type ActivityResponse, type AssistantTaskProposal } from "@growspark/shared";
import { ApiError, apiGet, apiPost } from "@/lib/api-client";
import { RECORD_TYPE_LABELS, recordHref } from "@/lib/assistant-presentation";
import {
  cardDraft,
  duplicateCheckPath,
  findRecentDuplicate,
  initialTaskCardState,
  taskDayLabel,
  taskRequestBody,
  type TaskCardState,
  type TaskDraft,
} from "@/lib/assistant-task";
import { ACTIVITIES_QUERY_KEY_ROOT, TIMELINE_QUERY_KEY_ROOT } from "@/hooks/use-activities";
import { useMe } from "@/hooks/use-me";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * The task the assistant prepared (D179). Nothing is saved until the person
 * clicks "Create task": only that click calls the normal activities API, with
 * their own session and permissions. They may change the title, date and
 * time first; the linked record and the organisation's time zone stay as the
 * server proposed them.
 *
 * The card keeps no state of its own (D190): it shows `state`, which lives on
 * the conversation, and reports every change through `onChange`, so a created
 * or cancelled card, and typed edits, look the same after the panel is closed
 * and reopened. A request still in flight when the panel closes finishes and
 * updates the conversation all the same.
 */

export const TASK_TRUST_LINE = "Nothing is saved until you confirm.";
export const DUPLICATE_PROMPT = "A task like this already exists, create another?";

const RECORD_ICONS = { lead: Target, deal: Handshake, contact: Contact, company: Building2 } as const;
const TIMELINE_OWNER = { lead: "leads", deal: "deals", contact: "contacts", company: "companies" } as const;

export function AssistantTaskCard({
  proposal,
  state: savedState,
  onChange,
  onNavigate,
  reducedMotion,
}: {
  proposal: AssistantTaskProposal;
  /** Absent until the card is first touched: then it starts from the proposal. */
  state: TaskCardState | undefined;
  onChange: (next: TaskCardState) => void;
  onNavigate: () => void;
  reducedMotion: boolean;
}) {
  const queryClient = useQueryClient();
  const me = useMe();
  const userId = me.data?.data?.user.id ?? null;
  const state = savedState ?? initialTaskCardState(proposal);
  /** A second click before the "creating" state renders is ignored. */
  const inFlight = useRef(false);
  const ids = { title: useId(), date: useId(), time: useId(), problem: useId() };
  const RecordIcon = RECORD_ICONS[proposal.record.type];
  const recordLabel = RECORD_TYPE_LABELS[proposal.record.type];

  function edit(patch: Partial<TaskDraft>) {
    const draft = cardDraft(state);
    if (!draft || state.kind === "creating") return;
    onChange({ kind: "editing", draft: { ...draft, ...patch }, problem: null });
  }

  /** True when an open task like this one was created by this person in the last 10 minutes. A failed check does not block. */
  async function looksLikeDuplicate(title: string, dueAt: string): Promise<boolean> {
    try {
      const found = await apiGet<{ data: ActivityResponse[] }>(duplicateCheckPath(proposal, dueAt, userId));
      return findRecentDuplicate(Array.isArray(found.data) ? found.data : [], { title, dueAt, userId }) !== null;
    } catch {
      return false;
    }
  }

  async function create({ skipDuplicateCheck }: { skipDuplicateCheck: boolean }) {
    const draft = cardDraft(state);
    if (!draft || state.kind === "creating" || inFlight.current) return;
    const check = taskRequestBody(proposal, draft);
    if (!check.ok) {
      onChange({ kind: "editing", draft, problem: check.message });
      return;
    }
    inFlight.current = true;
    onChange({ kind: "creating", draft });
    try {
      if (!skipDuplicateCheck && (await looksLikeDuplicate(check.body.subject!, check.body.dueAt!))) {
        onChange({ kind: "duplicate", draft });
        return;
      }
      const created = await apiPost<{ data: { id: string } }>("/api/v1/activities", check.body);
      onChange({ kind: "created", taskId: created.data?.id ?? "", title: check.body.subject!, date: draft.date, time: draft.time });
      await queryClient.invalidateQueries({ queryKey: [TIMELINE_QUERY_KEY_ROOT, TIMELINE_OWNER[proposal.record.type], proposal.record.id] });
      await queryClient.invalidateQueries({ queryKey: [ACTIVITIES_QUERY_KEY_ROOT] });
      await queryClient.invalidateQueries({ queryKey: ["today"] });
    } catch (err) {
      const problem =
        err instanceof ApiError && err.status === 403
          ? "Your role can't create tasks. Ask an admin if you need to."
          : err instanceof ApiError && err.status !== 0
            ? err.message || "The task could not be created. Try again."
            : "Couldn't reach the server. Check your connection and try again.";
      onChange({ kind: "failed", draft, problem });
    } finally {
      inFlight.current = false;
    }
  }

  const recordChip = (
    <Link
      href={recordHref(proposal.record)}
      onClick={onNavigate}
      data-type={proposal.record.type}
      className="gs-chip inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium text-ink transition-colors duration-150 ease-out"
    >
      <RecordIcon className="gs-chip-icon size-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">{recordLabel}: </span>
      <span className="max-w-[14rem] truncate">{proposal.record.label}</span>
    </Link>
  );

  if (state.kind === "created") {
    return (
      <section aria-label="Task created" data-testid="aira-task-card" data-state="created" className="w-full rounded-xl border border-line bg-surface px-3.5 py-3 text-sm shadow-sm">
        <p role="status" className="flex items-start gap-2 text-ink">
          <span aria-hidden="true" className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-success-soft text-success", !reducedMotion && "gs-aira-pop")}>
            <Check className="size-3.5" />
          </span>
          <span className="min-w-0">
            <span className="font-medium">Task created</span> for {taskDayLabel(state.date)}, {state.time}: <span className="break-words">{state.title}</span>.{" "}
            <Link href="/tasks" onClick={onNavigate} className="font-medium text-primary underline-offset-2 hover:underline">
              Open My Tasks
            </Link>
          </span>
        </p>
      </section>
    );
  }

  if (state.kind === "cancelled") {
    return (
      <p role="status" data-testid="aira-task-card" data-state="cancelled" className="text-xs text-ink-muted">
        Cancelled. No task was created.
      </p>
    );
  }

  const draft = state.draft;
  const busy = state.kind === "creating";
  const problem = state.kind === "editing" || state.kind === "failed" ? state.problem : null;
  return (
    <section aria-label="Task to confirm" data-testid="aira-task-card" data-state={state.kind} className="@container w-full overflow-hidden rounded-xl border border-line bg-surface text-sm shadow-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-line bg-surface-sunken px-3.5 py-2">
        <CalendarPlus className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
        <h4 className="text-xs font-semibold text-ink">New task</h4>
        <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-ink-muted">
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          {TASK_TRUST_LINE}
        </span>
      </div>
      <div className="space-y-3 px-3.5 py-3">
        <div className="space-y-1">
          <label htmlFor={ids.title} className="text-xs font-medium text-ink-muted">
            Title
          </label>
          <Input
            id={ids.title}
            value={draft.title}
            onChange={(event) => edit({ title: event.target.value })}
            maxLength={ASSISTANT_TASK_TITLE_MAX}
            disabled={busy}
            aria-invalid={problem !== null && draft.title.trim() === ""}
            aria-describedby={problem ? ids.problem : undefined}
            className="h-(--control-sm) text-[13px]"
          />
        </div>
        {/* Stacked on narrow cards (phones); side by side from 20rem, with room for "10:00 AM" and the clock icon (D191). */}
        <div className="grid grid-cols-1 gap-2 @xs:grid-cols-[minmax(0,1fr)_9rem]" data-testid="aira-task-when">
          <div className="min-w-0 space-y-1">
            <label htmlFor={ids.date} className="text-xs font-medium text-ink-muted">
              Due date
            </label>
            <Input
              id={ids.date}
              type="date"
              value={draft.date}
              onChange={(event) => edit({ date: event.target.value })}
              disabled={busy}
              className="h-(--control-sm) w-full min-w-0 text-[13px] tabular-nums"
            />
          </div>
          <div className="min-w-0 space-y-1">
            <label htmlFor={ids.time} className="text-xs font-medium text-ink-muted">
              Time
            </label>
            <Input
              id={ids.time}
              type="time"
              value={draft.time}
              onChange={(event) => edit({ time: event.target.value })}
              disabled={busy}
              className="h-(--control-sm) w-full min-w-[8.5rem] text-[13px] tabular-nums"
            />
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-ink-muted">
          <span>Linked to</span>
          {recordChip}
          <span>· Assigned to you</span>
        </div>
        {problem && (
          <p id={ids.problem} role="alert" className="text-xs text-danger">
            {problem}
          </p>
        )}
        {state.kind === "duplicate" ? (
          <div role="alert" className="space-y-2 rounded-lg border border-line bg-surface-sunken px-3 py-2" data-testid="aira-task-duplicate">
            <p className="text-xs text-ink">{DUPLICATE_PROMPT}</p>
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ kind: "editing", draft, problem: null })}>
                Go back
              </Button>
              <Button type="button" size="sm" onClick={() => void create({ skipDuplicateCheck: true })}>
                Create another
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-end gap-2 pt-0.5">
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => onChange({ kind: "cancelled" })}>
              Cancel
            </Button>
            <Button type="button" size="sm" disabled={busy} aria-busy={busy} onClick={() => void create({ skipDuplicateCheck: false })}>
              {busy && <Loader2 className={cn("size-3.5", !reducedMotion && "animate-spin")} aria-hidden="true" />}
              Create task
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
