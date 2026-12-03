"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  BookOpen,
  Building2,
  ChartColumn,
  Check,
  CircleAlert,
  Clock,
  Contact,
  Copy,
  FileText,
  Handshake,
  Hourglass,
  ListTodo,
  PowerOff,
  RotateCcw,
  Target,
  WifiOff,
  Wallet,
} from "lucide-react";
import { cn } from "cn";
import { AI_ASSISTANT_NAME, isAiErrorCode, type AssistantLinkType } from "@growspark/shared";
import { ApiError } from "@/lib/api-client";
import {
  RECORD_TYPE_LABELS,
  WORKING_LABEL,
  parseReply,
  recordHref,
  sourcesLabel,
  type ChatTurn,
  type InlineSpan,
  type Starter,
  type StarterIcon,
} from "@/lib/assistant-presentation";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { aiErrorText } from "@/components/ai/ai-error-message";
import { AiraMark, WorkingDots } from "@/components/ai/aira-mark";

/**
 * The pieces of the assistant's conversation (D151): the starter cards, the
 * answer bubbles with record chips and the mascot avatar (D153), the waiting
 * skeleton (avatar in the thinking state) and the error cards. Answer text is parsed into plain strings that React escapes;
 * nothing from the model is ever rendered as HTML.
 */

type IconComponent = React.ComponentType<{ className?: string }>;

const LINK_ICONS: Record<AssistantLinkType, IconComponent> = {
  lead: Target,
  deal: Handshake,
  contact: Contact,
  company: Building2,
  quotation: FileText,
};

const STARTER_ICONS: Record<StarterIcon, IconComponent> = {
  tasks: ListTodo,
  leads: Target,
  deals: Handshake,
  pipeline: ChartColumn,
  revenue: Wallet,
  record: FileText,
  guide: BookOpen,
};

/** How long "Copied" shows after Copy. */
export const COPIED_MS = 1500;

export function StarterGroup({
  label,
  starters,
  onAsk,
  reducedMotion,
}: {
  label: string;
  starters: readonly Starter[];
  onAsk: (question: string) => void;
  reducedMotion: boolean;
}) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium text-ink-muted">{label}</h3>
      <ul aria-label={`Suggested questions: ${label}`} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {starters.map((starter) => {
          const Icon = STARTER_ICONS[starter.icon];
          return (
            <li key={starter.question} className="min-w-0">
              <button
                type="button"
                onClick={() => onAsk(starter.question)}
                className={cn(
                  "flex h-full w-full items-start gap-2.5 rounded-lg border border-line bg-surface px-3 py-2.5 text-left text-sm leading-snug text-ink shadow-sm hover:border-line-strong hover:bg-surface-hover",
                  !reducedMotion && "transition-[transform,box-shadow,background-color,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md",
                )}
              >
                <span aria-hidden="true" className="mt-px grid size-6 shrink-0 place-items-center rounded-md bg-surface-sunken text-ink-muted">
                  <Icon className="size-3.5" />
                </span>
                <span className="min-w-0">{starter.question}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Spans({ spans }: { spans: InlineSpan[] }) {
  return (
    <>
      {spans.map((span, index) =>
        span.strong ? (
          <strong key={index} className="font-semibold">
            {span.text}
          </strong>
        ) : (
          <Fragment key={index}>{span.text}</Fragment>
        ),
      )}
    </>
  );
}

/** Paragraphs, bullets and numbered steps with comfortable spacing. Text only. */
export function ReplyText({ text }: { text: string }) {
  return (
    <div className="space-y-2.5">
      {parseReply(text).map((block, index) => {
        if (block.kind === "paragraph") {
          return (
            <p key={index}>
              <Spans spans={block.spans} />
            </p>
          );
        }
        const List = block.kind === "steps" ? "ol" : "ul";
        return (
          <List
            key={index}
            className={cn("space-y-1.5 pl-5 marker:text-ink-muted", block.kind === "steps" ? "list-decimal marker:font-medium" : "list-disc")}
          >
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex} className="pl-0.5">
                <Spans spans={item} />
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}

/**
 * Copy to the clipboard and say "Copied" for COPIED_MS (D151). Shared by the
 * answer's Copy button and the draft panel's Copy (D175); a failure shows the
 * same calm toast.
 */
export function useCopyToClipboard(): { copied: boolean; copy: (text: string) => Promise<boolean> } {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), COPIED_MS);
      return true;
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
      return false;
    }
  }

  return { copied, copy };
}

function CopyButton({ text }: { text: string }) {
  const { copied, copy: copyText } = useCopyToClipboard();
  const copy = () => void copyText(text);

  return (
    <Tooltip label={copied ? "Copied" : "Copy answer"} side="top">
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : "Copy answer"}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
      >
        {copied ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
        {copied && <span aria-live="polite">Copied</span>}
      </button>
    </Tooltip>
  );
}

export function AssistantTurn({ turn, onNavigate }: { turn: ChatTurn; onNavigate: () => void }) {
  const sources = sourcesLabel(turn.toolsUsed);
  return (
    <li className="flex gap-2.5">
      <span className="mt-1 text-ink">
        <AiraMark size={24} data-testid="aira-avatar-mark" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <div className="max-w-full rounded-2xl rounded-tl-md border border-line bg-surface px-3.5 py-2.5 text-sm leading-relaxed break-words text-ink shadow-sm">
          <span className="sr-only">{AI_ASSISTANT_NAME} answered: </span>
          {turn.fallback && <p className="mb-2 text-xs font-medium text-ink-muted">AI could not finish, so this is a summary of what was found.</p>}
          <ReplyText text={turn.content} />
        </div>
        {turn.links && turn.links.length > 0 && (
          <ul aria-label="Records in this answer" className="flex max-w-full flex-wrap gap-1.5">
            {turn.links.map((link) => {
              const Icon = LINK_ICONS[link.type];
              return (
                <li key={`${link.type}:${link.id}`} className="min-w-0 max-w-full">
                  <Link
                    href={recordHref(link)}
                    onClick={onNavigate}
                    data-type={link.type}
                    className="gs-chip inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium text-ink transition-colors duration-150 ease-out"
                  >
                    <Icon className="gs-chip-icon size-3.5 shrink-0" aria-hidden="true" />
                    <span className="sr-only">{RECORD_TYPE_LABELS[link.type]}: </span>
                    <span className="max-w-[15rem] truncate">{link.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex w-full items-center justify-between gap-2 text-xs text-ink-muted">
          <span className="min-w-0 truncate">{sources}</span>
          <CopyButton text={turn.content} />
        </div>
      </div>
    </li>
  );
}

export function UserTurn({ content }: { content: string }) {
  return (
    <li className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-tr-md bg-primary-soft px-3.5 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap text-ink">
        <span className="sr-only">You asked: </span>
        {content}
      </p>
    </li>
  );
}

/** Soft placeholder lines that shimmer while something loads (still under reduced motion). Shared with the draft panel (D175). */
export function SkeletonLines({ widths, reducedMotion }: { widths: readonly string[]; reducedMotion: boolean }) {
  return (
    <>
      {widths.map((width, index) => (
        <div key={index} className={cn("relative h-2.5 overflow-hidden rounded-full bg-surface-sunken", width)}>
          {!reducedMotion && <div data-testid="assistant-shimmer" className="gs-shimmer absolute inset-0" />}
        </div>
      ))}
    </>
  );
}

/** The waiting state: three soft lines in the assistant's bubble and one quiet line of text. */
export function ThinkingTurn({ reducedMotion }: { reducedMotion: boolean }) {
  return (
    <li className="flex gap-2.5" data-testid="assistant-thinking">
      <span className="mt-1 text-ink">
        <AiraMark size={32} state="thinking" data-testid="aira-thinking-mark" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <div aria-hidden="true" className="w-4/5 space-y-2 rounded-2xl rounded-tl-md border border-line bg-surface px-3.5 py-3 shadow-sm">
          <SkeletonLines widths={["w-11/12", "w-3/4", "w-1/2"]} reducedMotion={reducedMotion} />
        </div>
        <p role="status" className="text-xs text-ink-muted">
          {WORKING_LABEL}
          <WorkingDots />
        </p>
      </div>
    </li>
  );
}

interface ErrorView {
  icon: IconComponent;
  text: string;
  retry: boolean;
}

/**
 * Calm, specific wording per failure. The limit message says "try again
 * later": the server does not send a reset time (the limits are rolling
 * windows), so the panel does not guess one.
 */
export function errorView(error: unknown): ErrorView {
  if (!(error instanceof ApiError)) {
    return { icon: WifiOff, text: "Couldn't reach the server. Check your connection and try again.", retry: true };
  }
  if (isAiErrorCode(error.code)) {
    if (error.code === "AI_DISABLED") return { icon: PowerOff, text: aiErrorText(error), retry: false };
    if (error.code === "AI_RATE_LIMITED") return { icon: Clock, text: aiErrorText(error), retry: true };
    if (error.code === "AI_ORG_BUSY" || error.code === "AI_PROVIDER_BUSY") return { icon: Hourglass, text: aiErrorText(error), retry: true };
  }
  return { icon: CircleAlert, text: aiErrorText(error), retry: true };
}

export function ErrorCard({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const view = errorView(error);
  const Icon = view.icon;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 text-sm text-ink shadow-sm">
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-lg bg-surface-sunken text-ink-muted">
        <Icon className="size-4" />
      </span>
      <p className="min-w-0 flex-1 self-center leading-snug">{view.text}</p>
      {view.retry && (
        <Button variant="outline" size="sm" onClick={onRetry} className="shrink-0">
          <RotateCcw className="size-(--icon-md)" aria-hidden="true" />
          Retry
        </Button>
      )}
    </div>
  );
}
