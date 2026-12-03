import { ASSISTANT_TASK_TITLE_MAX, type AssistantTaskProposal } from "@growspark/shared";

/**
 * The assistant's task card (D179): the person checks a proposed task, may
 * change its title, date and time, and only "Create task" saves it, through
 * the normal activities API with their own permissions. Dates and times are
 * the organisation's (the proposal carries its time zone), not the browser's.
 */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The wall-clock parts of an instant in a time zone. */
function zonedParts(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

/**
 * "2026-12-04" + "10:00" in Asia/Kolkata -> 2026-12-04T04:30:00.000Z. Two
 * passes settle the offset, also across a daylight-saving change. Null for a
 * date or time that is not real.
 */
export function orgDateTimeToIso(date: string, time: string, timeZone: string): string | null {
  const day = DATE.exec(date);
  const clock = TIME.exec(time);
  if (!day || !clock) return null;
  const [year, month, dayOfMonth] = [Number(day[1]), Number(day[2]), Number(day[3])];
  const wanted = Date.UTC(year, month - 1, dayOfMonth, Number(clock[1]), Number(clock[2]));
  const check = new Date(wanted);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== dayOfMonth) return null;
  try {
    let guess = wanted;
    for (let pass = 0; pass < 2; pass += 1) {
      const local = zonedParts(new Date(guess), timeZone);
      const shown = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
      guess += wanted - shown;
    }
    return new Date(guess).toISOString();
  } catch {
    return null;
  }
}

/** "2026-12-04" -> "Fri, 4 Dec 2026" (the calendar day itself, whatever the browser's zone). */
export function taskDayLabel(date: string): string {
  const day = DATE.exec(date);
  if (!day) return date;
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(
    new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))),
  );
}

export interface TaskDraft {
  title: string;
  date: string;
  time: string;
}

export type TaskDraftCheck = { ok: true; body: Record<string, string> } | { ok: false; message: string };

const RECORD_FIELD: Record<AssistantTaskProposal["record"]["type"], string> = {
  lead: "leadId",
  deal: "dealId",
  contact: "contactId",
  company: "companyId",
};

/**
 * The POST /api/v1/activities body for the card as the person left it, or
 * what to fix first. The linked record and the time zone always come from the
 * proposal; only title, date and time can change.
 */
export function taskRequestBody(proposal: AssistantTaskProposal, draft: TaskDraft, now = new Date()): TaskDraftCheck {
  const title = draft.title.trim();
  if (title === "") return { ok: false, message: "Give the task a title." };
  if (title.length > ASSISTANT_TASK_TITLE_MAX) return { ok: false, message: `Keep the title under ${ASSISTANT_TASK_TITLE_MAX} characters.` };
  const dueAt = orgDateTimeToIso(draft.date, draft.time, proposal.timeZone);
  if (!dueAt) return { ok: false, message: "Pick a valid date and time." };
  if (new Date(dueAt).getTime() < now.getTime()) return { ok: false, message: "That time has already passed. Pick a later one." };
  return { ok: true, body: { type: "TASK", subject: title, dueAt, [RECORD_FIELD[proposal.record.type]]: proposal.record.id } };
}

// --- Card state kept on the conversation (D190) --------------------------------------------

/**
 * Where a task card is. It lives on the answer it belongs to (ChatTurn.taskCard),
 * not inside the card, so closing the panel, reopening it or moving to another
 * page shows the card exactly as it was; "New chat" clears it with the rest.
 * - editing: the form, with the person's own edits; `problem` is what to fix.
 * - duplicate: a task like this was created moments ago; asks before a second.
 * - creating: the request is in flight; the buttons are disabled.
 * - created: saved; never offers Create task again.
 * - failed: the request failed; the form again, with the reason.
 * - cancelled: a quiet "Cancelled".
 */
export type TaskCardState =
  | { kind: "editing"; draft: TaskDraft; problem: string | null }
  | { kind: "duplicate"; draft: TaskDraft }
  | { kind: "creating"; draft: TaskDraft }
  | { kind: "created"; taskId: string; title: string; date: string; time: string }
  | { kind: "failed"; draft: TaskDraft; problem: string }
  | { kind: "cancelled" };

export function initialTaskCardState(proposal: AssistantTaskProposal): TaskCardState {
  return { kind: "editing", draft: { title: proposal.title, date: proposal.date, time: proposal.time }, problem: null };
}

/** The draft a card in this state shows, or null once it is created or cancelled. */
export function cardDraft(state: TaskCardState): TaskDraft | null {
  return state.kind === "created" || state.kind === "cancelled" ? null : state.draft;
}

/** A task with the same title, due time and record created by the same person this recently is "like this one". */
export const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

/**
 * GET /api/v1/activities for open tasks assigned to this person, due at that
 * exact moment and linked to the same record. The activities API has no
 * idempotency key, so the card asks this before creating (D190).
 */
export function duplicateCheckPath(proposal: AssistantTaskProposal, dueAt: string, userId: string | null): string {
  const params = new URLSearchParams({
    type: "TASK",
    status: "OPEN",
    dueFrom: dueAt,
    dueTo: dueAt,
    [RECORD_FIELD[proposal.record.type]]: proposal.record.id,
    sort: "createdAt:desc",
    pageSize: "20",
  });
  if (userId) params.set("assigneeId", userId);
  return `/api/v1/activities?${params.toString()}`;
}

interface TaskLike {
  id: string;
  subject: string;
  dueAt: string | null;
  createdById: string;
  createdAt: string;
}

/** The first task in `tasks` that this person created in the last 10 minutes with the same title and due moment. */
export function findRecentDuplicate<T extends TaskLike>(tasks: T[], match: { title: string; dueAt: string; userId: string | null }, now = new Date()): T | null {
  const title = match.title.trim().toLocaleLowerCase();
  const due = new Date(match.dueAt).getTime();
  return (
    tasks.find(
      (task) =>
        (match.userId === null || task.createdById === match.userId) &&
        task.subject.trim().toLocaleLowerCase() === title &&
        task.dueAt !== null &&
        new Date(task.dueAt).getTime() === due &&
        now.getTime() - new Date(task.createdAt).getTime() <= DUPLICATE_WINDOW_MS,
    ) ?? null
  );
}
