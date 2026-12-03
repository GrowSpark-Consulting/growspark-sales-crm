"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { ArrowDown, ArrowUp, Loader2, SquarePen, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { cn } from "cn";
import { AI_ASSISTANT_NAME, ASSISTANT_QUESTION_MAX, type AssistantResponse } from "@growspark/shared";
import { apiPost } from "@/lib/api-client";
import {
  ASK_LABEL,
  ASSISTANT_GREETING,
  ASSISTANT_SUBTITLE,
  WORKING_LABEL,
  HOW_TO_STARTERS,
  buildRequestMessages,
  firstName,
  isMacPlatform,
  isToggleShortcut,
  launcherSubtitle,
  recordContextFromPath,
  shortcutLabel,
  startersForPath,
  updateTurn,
  type ChatTurn,
} from "@/lib/assistant-presentation";
import { useAiFeature } from "@/hooks/use-ai";
import { useMe } from "@/hooks/use-me";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { AiBadge } from "@/components/ai/ai-badge";
import { AiraLauncher } from "@/components/ai/aira-launcher";
import { AiraMark, WorkingDots } from "@/components/ai/aira-mark";
import { AssistantTurn, ErrorCard, StarterGroup, ThinkingTurn, UserTurn } from "@/components/ai/aira-conversation";
import { VoiceControls, useVoiceInput } from "@/components/ai/aira-voice";

/** Show the character count once the question gets this long. */
const COUNTER_FROM = ASSISTANT_QUESTION_MAX - 200;
/** Within this many pixels of the end counts as "at the latest message". */
const NEAR_BOTTOM_PX = 48;

let nextId = 0;
const newId = () => `turn-${(nextId += 1)}`;

type Opener = "button" | "launcher" | "shortcut";

const noSubscription = () => () => {};
/** Mac or not, read once in the browser (the server render assumes not). */
function useIsMac(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => isMacPlatform(navigator.platform),
    () => false,
  );
}

/**
 * The CRM assistant (AI Day 3; D111, D139, D147-D151, D153-D157, D178-D183): the top-bar
 * button, the floating launcher, the Ctrl+J / Cmd+J shortcut and one
 * right-hand panel, all sharing one conversation. The conversation lives
 * only in this component (closing the panel keeps it, and with it each task
 * card's and thumbs' state, D190; a page refresh or "New chat" clears it); the server stores nothing but usage counts.
 * Renders nothing unless AI is on, the assistant has shipped and the user
 * holds `ai:use`. Its name comes only from AI_ASSISTANT_NAME (D147). It
 * never changes data itself: a task it prepares is saved only by the
 * person's "Create task" click on the card (D179).
 */
export function AiraAssistant() {
  const available = useAiFeature("assistant");
  const me = useMe();
  const pathname = usePathname() ?? "/";
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [atBottom, setAtBottom] = useState(true);
  const mac = useIsMac();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const openedBy = useRef<Opener>("button");
  const atBottomRef = useRef(true);
  /** Answers to a conversation that "New chat" cleared are dropped. */
  const conversation = useRef(0);
  const voice = useVoiceInput({ draft, setDraft });

  // Ctrl+J (Cmd+J on a Mac) toggles the panel from anywhere except other text fields (D149).
  useEffect(() => {
    if (!available) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!isToggleShortcut(event, mac, event.target, inputRef.current)) return;
      event.preventDefault();
      openedBy.current = "shortcut";
      setOpen((value) => !value);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [available, mac]);

  // Follow new messages only while the reader is at the end; otherwise offer "Jump to latest".
  useEffect(() => {
    const list = listRef.current;
    if (list && atBottomRef.current) list.scrollTop = list.scrollHeight;
    // turns.length, not turns: a task card or thumbs change updates a turn and must not move the reader.
  }, [turns.length, pending, error, open]);

  // The composer grows with its text, up to about five lines (CSS max-height), then scrolls.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    if (input.scrollHeight > 0) input.style.height = `${input.scrollHeight}px`;
  }, [draft, open]);

  if (!available) return null;

  const user = me.data?.data?.user;
  const recordContext = recordContextFromPath(pathname);

  function show(by: Opener) {
    openedBy.current = by;
    setOpen(true);
  }

  function setBottom(value: boolean) {
    atBottomRef.current = value;
    setAtBottom(value);
  }

  function onScroll() {
    const list = listRef.current;
    if (!list) return;
    setBottom(list.scrollHeight - list.scrollTop - list.clientHeight <= NEAR_BOTTOM_PX);
  }

  function jumpToLatest() {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
    setBottom(true);
  }

  async function send(history: ChatTurn[]) {
    const id = conversation.current;
    setPending(true);
    setError(null);
    try {
      // Only the type and id from the URL; the server checks both (D150).
      const body = { messages: buildRequestMessages(history), ...(recordContext ? { context: recordContext } : {}) };
      const { data } = await apiPost<AssistantResponse>("/api/v1/ai/assistant", body);
      if (id !== conversation.current) return;
      const question = history[history.length - 1];
      // Appended to the turns as they are now, not to `history`: a task card or thumbs changed
      // while this answer loaded must not be undone by it (D190).
      setTurns((current) => [
        ...current,
        {
          id: newId(),
          role: "assistant",
          content: data.reply,
          links: data.links,
          toolsUsed: data.toolsUsed,
          fallback: data.fallback,
          fallbackReason: data.fallbackReason ?? null,
          block: data.block ?? null,
          followUps: data.followUps ?? [],
          action: data.action ?? null,
          questionLength: question?.role === "user" ? question.content.length : 0,
        },
      ]);
    } catch (err) {
      if (id !== conversation.current) return;
      setError(err);
    } finally {
      if (id === conversation.current) {
        setPending(false);
        inputRef.current?.focus();
      }
    }
  }

  function ask(question: string) {
    const text = question.trim();
    if (!text || pending) return;
    if (voice.listening) voice.stop();
    const history: ChatTurn[] = [...turns, { id: newId(), role: "user", content: text.slice(0, ASSISTANT_QUESTION_MAX) }];
    setBottom(true); // The person just asked: show them the answer.
    setTurns(history);
    setDraft("");
    void send(history);
  }

  /**
   * "Try again" under a fallback answer (D186): that answer is removed and the
   * same conversation, ending with the same question, is sent again.
   */
  function tryAgain(turnId: string) {
    if (pending) return;
    const index = turns.findIndex((turn) => turn.id === turnId);
    if (index !== turns.length - 1 || turns[index]!.role !== "assistant") return;
    const history = turns.slice(0, index);
    if (history.length === 0 || history[history.length - 1]!.role !== "user") return;
    setBottom(true);
    setTurns(history);
    void send(history);
  }

  /** Retry sends the same conversation again (the unanswered question is still the last turn). */
  function retry() {
    if (pending || turns.length === 0 || turns[turns.length - 1]!.role !== "user") return;
    void send(turns);
  }

  function newChat() {
    if (voice.listening) voice.stop();
    conversation.current += 1;
    setTurns([]);
    setDraft("");
    setError(null);
    setPending(false);
    setBottom(true);
    inputRef.current?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      ask(draft);
    }
  }

  const empty = turns.length === 0 && !pending && !error;
  const name = firstName(user?.name);
  const shortcut = shortcutLabel(mac);

  return (
    <>
      <Tooltip label={`${ASK_LABEL} (${shortcut})`}>
        <Button
          ref={buttonRef}
          variant="outline"
          size="sm"
          onClick={() => show("button")}
          aria-label={ASK_LABEL}
          aria-expanded={open}
          aria-haspopup="dialog"
          data-testid="aira-topbar-button"
          className="gap-1.5"
        >
          <AiraMark size={20} data-testid="aira-topbar-mark" className="text-ink" />
          <span className="hidden sm:inline">{ASK_LABEL}</span>
          <AiBadge />
        </Button>
      </Tooltip>

      <AiraLauncher
        ref={launcherRef}
        open={open}
        onOpen={() => show("launcher")}
        onAsk={(question) => {
          show("launcher");
          ask(question);
        }}
        reducedMotion={reducedMotion}
        mac={mac}
        subtitle={launcherSubtitle(pathname)}
        starters={startersForPath(pathname)}
      />

      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className={cn("fixed inset-0 z-50 bg-ink/10", !reducedMotion && "gs-aira-backdrop")} />
          <DialogPrimitive.Content
            data-testid="aira-panel"
            className={cn(
              "fixed inset-y-0 right-0 z-50 flex h-dvh w-full flex-col bg-background text-ink shadow-lg outline-none sm:w-[440px] sm:border-l sm:border-line",
              !reducedMotion && "gs-aira-panel",
            )}
            onEscapeKeyDown={(event) => {
              // Esc first stops listening; a second Esc closes the panel.
              if (voice.listening) {
                event.preventDefault();
                voice.stop();
              }
            }}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              inputRef.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              // Back to whichever button opened it; after the shortcut, wherever the person was.
              const target = openedBy.current === "launcher" ? launcherRef.current : openedBy.current === "button" ? buttonRef.current : null;
              if (target) {
                event.preventDefault();
                target.focus();
              }
            }}
          >
            <header className="flex items-center gap-3 border-b border-line bg-surface px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3">
              <span className="text-ink">
                <AiraMark size={32} animated state={pending ? "thinking" : "idle"} data-testid="aira-header-mark" />
              </span>
              <div className="min-w-0 flex-1">
                <DialogPrimitive.Title className="flex items-center gap-1.5 text-[15px] leading-tight font-semibold text-ink">
                  {AI_ASSISTANT_NAME} <AiBadge />
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className={cn("truncate text-xs text-ink-muted", pending && "sr-only")}>
                  {ASSISTANT_SUBTITLE}
                </DialogPrimitive.Description>
                {pending && (
                  // Seen only: the waiting bubble's status line announces the same thing once.
                  <p aria-hidden="true" data-testid="aira-header-working" className="truncate text-xs text-ink-muted">
                    {WORKING_LABEL}
                    <WorkingDots />
                  </p>
                )}
              </div>
              {turns.length > 0 && (
                <Tooltip label="New chat">
                  <button type="button" onClick={newChat} aria-label="New chat" className="grid size-8 place-items-center rounded-md text-ink-muted hover:bg-surface-hover hover:text-ink">
                    <SquarePen className="size-4" aria-hidden="true" />
                  </button>
                </Tooltip>
              )}
              <Tooltip label={`Close (Esc)`}>
                <DialogPrimitive.Close asChild>
                  <button type="button" aria-label="Close" className="grid size-8 place-items-center rounded-md text-ink-muted hover:bg-surface-hover hover:text-ink">
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </DialogPrimitive.Close>
              </Tooltip>
            </header>

            <div className="relative min-h-0 flex-1">
              <div ref={listRef} onScroll={onScroll} data-testid="aira-scroll" className="h-full overflow-y-auto px-4 py-5">
                {empty ? (
                  <div className="flex flex-col gap-6">
                    <div className="flex flex-col items-center gap-3 pt-2 text-center">
                      <span className="text-ink">
                        <AiraMark size={104} strokeWidth={1.5} animated data-testid="aira-empty-mark" />
                      </span>
                      <div className="space-y-1">
                        <h3 className="text-lg font-semibold text-ink">{name ? `Hi ${name}, I'm ${AI_ASSISTANT_NAME}` : `Hi, I'm ${AI_ASSISTANT_NAME}`}</h3>
                        <p className="text-sm leading-relaxed text-ink-muted">{ASSISTANT_GREETING}</p>
                      </div>
                    </div>
                    <StarterGroup label="Your data" starters={startersForPath(pathname)} onAsk={ask} reducedMotion={reducedMotion} />
                    <StarterGroup label="How to use the CRM" starters={HOW_TO_STARTERS} onAsk={ask} reducedMotion={reducedMotion} />
                  </div>
                ) : (
                  <ol role="log" aria-label="Conversation" aria-live="polite" aria-busy={pending} className="flex flex-col gap-5">
                    {turns.map((turn, index) =>
                      turn.role === "user" ? (
                        <UserTurn key={turn.id} content={turn.content} />
                      ) : (
                        <AssistantTurn
                          key={turn.id}
                          turn={turn}
                          onNavigate={() => setOpen(false)}
                          onUpdate={(patch) => setTurns((current) => updateTurn(current, turn.id, patch))}
                          onAsk={ask}
                          showFollowUps={index === turns.length - 1 && !pending && !error}
                          onTryAgain={index === turns.length - 1 && !pending ? () => tryAgain(turn.id) : undefined}
                          reducedMotion={reducedMotion}
                        />
                      ),
                    )}
                    {pending && <ThinkingTurn reducedMotion={reducedMotion} />}
                  </ol>
                )}
                {Boolean(error) && (
                  <div className="mt-5">
                    <ErrorCard error={error} onRetry={retry} />
                  </div>
                )}
              </div>
              {!atBottom && !empty && (
                <button
                  type="button"
                  onClick={jumpToLatest}
                  className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-line-strong bg-surface px-3 py-1 text-xs font-medium text-ink shadow-md hover:bg-surface-hover"
                >
                  <ArrowDown className="size-3.5" aria-hidden="true" />
                  Jump to latest
                </button>
              )}
            </div>

            <form
              className="border-t border-line bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
              onSubmit={(event) => {
                event.preventDefault();
                ask(draft);
              }}
            >
              <label htmlFor="aira-input" className="sr-only">
                Your question
              </label>
              <div className="flex items-end gap-1 rounded-2xl border border-line-strong bg-surface py-1.5 pr-1.5 pl-3.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
                <textarea
                  id="aira-input"
                  ref={inputRef}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={onKeyDown}
                  maxLength={ASSISTANT_QUESTION_MAX}
                  rows={1}
                  placeholder={voice.listening ? "Listening…" : `Ask ${AI_ASSISTANT_NAME} about your CRM…`}
                  aria-describedby="aira-hint"
                  className="max-h-32 min-h-9 flex-1 resize-none overflow-y-auto bg-transparent py-1.5 text-sm leading-5 text-ink placeholder:text-ink-muted focus-visible:outline-none"
                />
                <VoiceControls voice={voice} disabled={pending} reducedMotion={reducedMotion} />
                <button
                  type="submit"
                  disabled={pending || draft.trim() === ""}
                  aria-label="Send"
                  className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-muted"
                >
                  {pending ? (
                    <Loader2 className={cn("size-4", !reducedMotion && "animate-spin")} aria-hidden="true" />
                  ) : (
                    <ArrowUp className="size-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {voice.message && (
                <p role="status" data-testid="aira-voice-message" className="mt-2 text-xs text-ink-muted">
                  {voice.message}
                </p>
              )}
              <div id="aira-hint" className="mt-2 space-y-0.5 text-xs text-ink-muted">
                <div className="flex items-center justify-between gap-2">
                  <span>Enter to send, Shift+Enter for new line, {shortcut} to toggle</span>
                  {draft.length >= COUNTER_FROM && (
                    <span className={cn("shrink-0 tabular-nums", draft.length >= ASSISTANT_QUESTION_MAX && "text-danger")}>
                      {draft.length}/{ASSISTANT_QUESTION_MAX}
                    </span>
                  )}
                </div>
                <p className="text-[11px]">AI-generated, please review.</p>
              </div>
            </form>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
