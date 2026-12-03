"use client";

import { useRef, useState } from "react";
import { BookMarked, CalendarClock, Check, ChevronDown, ChevronRight, CornerDownLeft, Pencil, Quote, Trash2 } from "lucide-react";
import { Collapsible as CollapsiblePrimitive, Popover as PopoverPrimitive } from "radix-ui";
import { cn } from "cn";
import {
  FOLLOW_UP_INSTRUCTIONS_MAX,
  redactContactDetails,
  type CustomerTone,
  type DraftContextItem,
  type EmailTemplate,
  type NextFollowUp,
  type QuickEdit,
} from "@growspark/shared";
import { WORKING_LABEL } from "@/lib/assistant-presentation";
import { CUSTOMER_TONE_LABELS, DRAFT_COPY, LANGUAGE_OPTIONS, QUICK_EDIT_OPTIONS, nextFollowUpText, shortDay } from "@/lib/draft-presentation";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { AiraMark, WorkingDots } from "@/components/ai/aira-mark";
import { SkeletonLines } from "@/components/ai/aira-conversation";

/**
 * The pieces of "Draft with <name>" (D175). Calm and token-only: thin
 * borders, soft tints from the moss primary, no glows, no bouncing. Motion is
 * a 200ms fade at most and is off under reduced motion (the shimmer and the
 * mascot handle their own).
 */

// --- Segmented control (mode, channel) ----------------------------------------------

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  disabled?: boolean;
  /** Why it is disabled (a tooltip on the wrapper, D114). */
  why?: string;
}

/** A radio group drawn as one rounded track; arrow keys move between options. */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  size = "md",
  testId,
}: {
  label: string;
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  size?: "sm" | "md";
  testId?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function move(from: number, step: number) {
    const enabled = options.map((option, index) => (option.disabled ? -1 : index)).filter((index) => index >= 0);
    if (enabled.length === 0) return;
    const position = enabled.indexOf(from);
    const next = enabled[(position + step + enabled.length) % enabled.length]!;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  }
  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      className={cn("inline-flex rounded-full border border-line bg-surface-sunken p-0.5", size === "md" && "w-full")}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        const Icon = option.icon;
        return (
          <span key={option.value} title={option.disabled ? option.why : undefined} className={cn(size === "md" && "flex-1")}>
            <button
              ref={(element) => {
                refs.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              disabled={option.disabled}
              onClick={() => onChange(option.value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                  event.preventDefault();
                  move(index, 1);
                } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                  event.preventDefault();
                  move(index, -1);
                }
              }}
              className={cn(
                "inline-flex w-full items-center justify-center gap-1.5 rounded-full font-medium whitespace-nowrap text-ink-muted outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
                size === "md" ? "h-8 px-3 text-[13px]" : "h-7 px-2.5 text-xs",
                selected && "bg-surface text-ink shadow-sm",
              )}
            >
              {Icon && <Icon className="size-3.5" aria-hidden="true" />}
              {option.label}
            </button>
          </span>
        );
      })}
    </div>
  );
}

// --- Pill selects (purpose, tone, language) --------------------------------------------

/**
 * A native select drawn as a small pill: keyboard and screen-reader friendly,
 * and on a phone it opens the device's own picker (D175). The label is for
 * screen readers; the pill shows the value.
 */
export function PillSelect<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <span className="relative inline-flex min-w-0">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="gs-pill-select h-7 max-w-full min-w-0 cursor-pointer appearance-none truncate rounded-full border border-line-strong bg-surface py-0 pr-7 pl-3 text-xs font-medium text-ink outline-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
    </span>
  );
}

// --- "Context used" --------------------------------------------------------------------

/** Collapsed by default (D170): what the draft is based on, in plain words. Never contact details. */
export function ContextStrip({ items, loading }: { items: readonly DraftContextItem[] | undefined; loading: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <CollapsiblePrimitive.Root open={open} onOpenChange={setOpen} data-testid="draft-context">
      <CollapsiblePrimitive.Trigger
        className="inline-flex items-center gap-1 rounded-md text-xs font-medium text-ink-muted outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      >
        <ChevronRight className={cn("size-3.5", open && "rotate-90")} aria-hidden="true" />
        {DRAFT_COPY.contextUsed}
        {items && items.length > 0 && <span className="text-ink-muted/80 tabular-nums">({items.length})</span>}
      </CollapsiblePrimitive.Trigger>
      <CollapsiblePrimitive.Content>
        <div className="mt-2 rounded-lg border border-line bg-surface px-3 py-2.5">
          {loading && !items ? (
            <SkeletonLines widths={["w-3/4", "w-1/2"]} reducedMotion />
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
              {(items ?? []).map((item) => (
                <div key={item.key} className="contents" data-testid={`context-${item.key}`}>
                  <dt className="text-ink-muted">{item.label}</dt>
                  {/* The API never sends contact details here; scrubbing again keeps that true on screen whatever it sends. */}
                  <dd className="min-w-0 break-words text-ink">{redactContactDetails(item.value).text}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className="mt-2 text-[11px] text-ink-muted">{DRAFT_COPY.contextNote}</p>
        </div>
      </CollapsiblePrimitive.Content>
    </CollapsiblePrimitive.Root>
  );
}

// --- Waiting -------------------------------------------------------------------------

/** "<name> is working on it" with the thinking mascot and the three fading dots (D160). */
export function WorkingLine() {
  return (
    <p role="status" data-testid="draft-working" className="flex items-center gap-2 text-xs text-ink-muted">
      <span className="text-ink">
        <AiraMark size={24} state="thinking" data-testid="draft-thinking-mark" />
      </span>
      <span>
        {WORKING_LABEL}
        <WorkingDots />
      </span>
    </p>
  );
}

/** Skeleton lines in the draft card while the first draft loads. */
export function DraftSkeleton({ reducedMotion, withSubject }: { reducedMotion: boolean; withSubject: boolean }) {
  return (
    <div aria-hidden="true" data-testid="draft-skeleton" className="space-y-3">
      {withSubject && (
        <div className="rounded-lg border border-line bg-surface px-3 py-3">
          <SkeletonLines widths={["w-1/2"]} reducedMotion={reducedMotion} />
        </div>
      )}
      <div className="gs-draft-card space-y-2.5 rounded-xl border px-4 py-4">
        <SkeletonLines widths={["w-11/12", "w-full", "w-4/5", "w-2/3", "w-1/3"]} reducedMotion={reducedMotion} />
      </div>
    </div>
  );
}

// --- The draft ---------------------------------------------------------------------

/** The subject as its own field, with the suggestions as chips; the chosen one fills the field (D172). */
export function SubjectField({ value, variants, onChange }: { value: string; variants: readonly string[]; onChange: (value: string) => void }) {
  return (
    <div className="space-y-2">
      <label htmlFor="draft-subject" className="text-xs font-medium text-ink-muted">
        {DRAFT_COPY.subjectLabel}
      </label>
      <input
        id="draft-subject"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm font-medium text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      />
      {variants.length > 1 && (
        <ul aria-label={DRAFT_COPY.subjectVariants} className="flex flex-wrap gap-1.5">
          {variants.map((variant) => {
            const selected = variant === value;
            return (
              <li key={variant} className="max-w-full min-w-0">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onChange(variant)}
                  className={cn(
                    "inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-left text-xs leading-snug text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                    selected ? "border-primary/40 bg-primary-soft font-medium" : "border-line bg-surface hover:border-line-strong hover:bg-surface-hover",
                  )}
                >
                  {selected && <Check className="size-3 shrink-0 text-primary" aria-hidden="true" />}
                  <span className="truncate">{variant}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The body, editable, in a roomy tinted card with a readable line length. */
export function DraftBodyField({ id, label, value, onChange, rows }: { id: string; label: string; value: string; onChange: (value: string) => void; rows: number }) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-xs font-medium text-ink-muted">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        rows={rows}
        onChange={(event) => onChange(event.target.value)}
        className="gs-draft-card block w-full resize-y rounded-xl border px-4 py-3.5 text-sm leading-relaxed text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      />
    </div>
  );
}

/** The quick edit chips and "Change it to…" (D168). Each re-runs on the draft on screen. */
export function QuickEdits({
  disabled,
  onEdit,
  custom,
  onCustomChange,
}: {
  disabled: boolean;
  onEdit: (edit: QuickEdit, instruction?: string) => void;
  custom: string;
  onCustomChange: (value: string) => void;
}) {
  const submit = () => {
    const text = custom.trim();
    if (text && !disabled) onEdit("CUSTOM", text);
  };
  return (
    <section aria-label={DRAFT_COPY.quickEdits} className="space-y-2" data-testid="quick-edits">
      <ul className="flex flex-wrap gap-1.5">
        {QUICK_EDIT_OPTIONS.map((option) => (
          <li key={option.value}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onEdit(option.value)}
              className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink outline-none hover:border-line-strong hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              {option.label}
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex items-center gap-1.5 rounded-full border border-line-strong bg-surface py-0.5 pr-0.5 pl-3 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-ring"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor="draft-custom-edit" className="sr-only">
          {DRAFT_COPY.customEditLabel}
        </label>
        <input
          id="draft-custom-edit"
          value={custom}
          maxLength={FOLLOW_UP_INSTRUCTIONS_MAX}
          onChange={(event) => onCustomChange(event.target.value)}
          placeholder={DRAFT_COPY.customEditPlaceholder}
          className="h-7 min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-ink-muted"
        />
        <button
          type="submit"
          disabled={disabled || custom.trim() === ""}
          aria-label={DRAFT_COPY.customEditApply}
          className="grid size-7 shrink-0 place-items-center rounded-full text-ink-muted outline-none hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CornerDownLeft className="size-3.5" aria-hidden="true" />
        </button>
      </form>
    </section>
  );
}

// --- Reply helper (D171) ---------------------------------------------------------------

const TONE_CHIP: Record<CustomerTone, string> = {
  POSITIVE: "bg-success-soft text-success",
  NEUTRAL: "bg-surface-sunken text-ink-muted",
  CONCERNED: "bg-warning-soft text-warning",
};

/** "<name> understood: asking for a discount" and a tone chip, from the same call as the draft. */
export function UnderstoodStrip({ intent, tone }: { intent: string; tone: CustomerTone }) {
  return (
    <div data-testid="draft-understood" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-line bg-surface px-3 py-2 text-xs">
      <span className="inline-flex items-center gap-1.5 font-medium text-ink-muted">
        <span className="text-ink">
          <AiraMark size={16} />
        </span>
        {DRAFT_COPY.understood}
      </span>
      <span className="min-w-0 flex-1 text-ink">{intent}</span>
      <span data-testid="draft-tone-chip" data-tone={tone} className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", TONE_CHIP[tone])}>
        {CUSTOMER_TONE_LABELS[tone]}
      </span>
    </div>
  );
}

/** The customer's message, quoted, on the left of the conversation. */
export function CustomerBubble({ text, onEdit }: { text: string; onEdit?: () => void }) {
  return (
    <div className="flex justify-start" data-testid="customer-bubble">
      <figure className="max-w-[88%] rounded-2xl rounded-tl-md border border-line bg-surface px-3.5 py-2.5 text-sm shadow-sm">
        <figcaption className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
          <Quote className="size-3" aria-hidden="true" />
          {DRAFT_COPY.customerSaid}
        </figcaption>
        <blockquote className="border-l-2 border-line-strong pl-2.5 leading-relaxed break-words whitespace-pre-wrap text-ink">{text}</blockquote>
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            className="mt-1.5 text-xs font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {DRAFT_COPY.editMessage}
          </button>
        )}
      </figure>
    </div>
  );
}

/** The drafted reply on the right, with the mascot as its author (thinking while it loads). */
export function ReplyBubble({ thinking, children }: { thinking: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-end gap-2" data-testid="reply-bubble">
      <div className="gs-draft-card min-w-0 flex-1 rounded-2xl rounded-tr-md border px-3.5 py-3 sm:max-w-[92%]">
        <p className="mb-2 text-[11px] font-medium text-ink-muted">{DRAFT_COPY.replyDraft}</p>
        {children}
      </div>
      <span className="mt-1 grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-ink">
        <AiraMark size={22} state={thinking ? "thinking" : "idle"} data-testid="reply-author-mark" />
      </span>
    </div>
  );
}

// --- Next follow-up (D174) -------------------------------------------------------------

export function NextFollowUpRow({
  next,
  taskDate,
  canCreate,
  saving,
  onCreate,
}: {
  next: NextFollowUp;
  taskDate: string | null;
  canCreate: boolean;
  saving: boolean;
  onCreate: () => void;
}) {
  const day = shortDay(next.date);
  return (
    <div data-testid="next-follow-up" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed border-line-strong/60 bg-surface px-3 py-2 text-xs">
      <CalendarClock className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-ink-muted">
        <span className="font-medium text-ink">
          {DRAFT_COPY.nextFollowUp}: {day}
        </span>{" "}
        {nextFollowUpText(next)}
      </p>
      {taskDate ? (
        <span role="status" className="inline-flex items-center gap-1 font-medium text-success">
          <Check className="size-3.5" aria-hidden="true" />
          {DRAFT_COPY.taskCreated(shortDay(taskDate))}
        </span>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onCreate}
          disabled={!canCreate || saving}
          title={canCreate ? undefined : DRAFT_COPY.noPermissionActivity}
          className="h-7 rounded-full px-3 text-xs"
        >
          {DRAFT_COPY.createTask}
        </Button>
      )}
    </div>
  );
}

// --- Saved templates (D173) ----------------------------------------------------------

export function TemplatesPopover({
  templates,
  loading,
  onApply,
  onRename,
  onDelete,
}: {
  templates: readonly EmailTemplate[] | undefined;
  loading: boolean;
  onApply: (template: EmailTemplate) => void;
  onRename: (template: EmailTemplate, name: string) => Promise<void>;
  onDelete: (template: EmailTemplate) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const languageLabel = (value: string) => LANGUAGE_OPTIONS.find((option) => option.value === value)?.label.split(" · ")[0] ?? value;

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setRenaming(null);
        setConfirmDelete(null);
      }}
    >
      <Tooltip label={DRAFT_COPY.templates}>
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            aria-label={DRAFT_COPY.templates}
            data-testid="templates-trigger"
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-ink-muted outline-none hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
          >
            <BookMarked className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">{DRAFT_COPY.templates}</span>
          </button>
        </PopoverPrimitive.Trigger>
      </Tooltip>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={6}
          data-testid="templates-popover"
          className="z-[60] w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-1.5 text-ink shadow-md outline-none"
        >
          <p className="px-2 pt-1 pb-1.5 text-xs font-medium text-ink-muted">{DRAFT_COPY.templates}</p>
          {loading && !templates ? (
            <div className="space-y-2 px-2 py-2">
              <SkeletonLines widths={["w-3/4", "w-1/2"]} reducedMotion />
            </div>
          ) : !templates || templates.length === 0 ? (
            <p className="px-2 pb-2 text-xs leading-snug text-ink-muted">{DRAFT_COPY.templatesEmpty}</p>
          ) : (
            <ul aria-label={DRAFT_COPY.templates} className="max-h-72 space-y-0.5 overflow-y-auto">
              {templates.map((template) => (
                <li key={template.id} className="group rounded-lg hover:bg-surface-hover">
                  {renaming === template.id ? (
                    <form
                      className="flex items-center gap-1 p-1"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (name.trim()) void onRename(template, name.trim()).then(() => setRenaming(null));
                      }}
                    >
                      <label htmlFor={`rename-${template.id}`} className="sr-only">
                        {DRAFT_COPY.templateNameLabel}
                      </label>
                      <input
                        id={`rename-${template.id}`}
                        autoFocus
                        value={name}
                        maxLength={80}
                        onChange={(event) => setName(event.target.value)}
                        className="h-7 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 text-xs outline-none focus-visible:outline-2 focus-visible:outline-ring"
                      />
                      <Button type="submit" size="sm" className="h-7 px-2 text-xs">
                        {DRAFT_COPY.templateRenameSave}
                      </Button>
                    </form>
                  ) : (
                    <div className="flex items-center gap-1 pr-1">
                      <button
                        type="button"
                        aria-label={DRAFT_COPY.templateApply(template.name)}
                        onClick={() => {
                          onApply(template);
                          setOpen(false);
                        }}
                        className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="block truncate text-sm text-ink">{template.name}</span>
                        <span className="block truncate text-[11px] text-ink-muted">
                          {languageLabel(template.language)}
                          {template.subject ? ` · ${template.subject}` : ""}
                        </span>
                      </button>
                      {confirmDelete === template.id ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          className="h-7 px-2 text-xs"
                          onClick={() => void onDelete(template).then(() => setConfirmDelete(null))}
                        >
                          {DRAFT_COPY.templateDeleteConfirm}
                        </Button>
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-label={DRAFT_COPY.templateRename(template.name)}
                            onClick={() => {
                              setRenaming(template.id);
                              setName(template.name);
                            }}
                            className="grid size-7 place-items-center rounded-md text-ink-muted outline-none hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={DRAFT_COPY.templateDelete(template.name)}
                            onClick={() => setConfirmDelete(template.id)}
                            className="grid size-7 place-items-center rounded-md text-ink-muted outline-none hover:bg-surface hover:text-danger focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
