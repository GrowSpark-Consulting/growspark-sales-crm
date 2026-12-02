"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowUp, Building2, Contact, Copy, FileText, Handshake, Lock, MessageSquarePlus, RotateCcw, Sparkles, Target } from "lucide-react";
import { cn } from "cn";
import { ASSISTANT_QUESTION_MAX, type AssistantLinkType, type AssistantResponse } from "@growspark/shared";
import { apiPost } from "@/lib/api-client";
import {
  HOW_TO_STARTERS,
  RECORD_TYPE_LABELS,
  STARTER_QUESTIONS,
  buildRequestMessages,
  parseReply,
  recordHref,
  sourcesLabel,
  type ChatTurn,
} from "@/lib/assistant-presentation";
import { useAiFeature } from "@/hooks/use-ai";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { AiBadge } from "@/components/ai/ai-badge";
import { aiErrorText } from "@/components/ai/ai-error-message";

const LINK_ICONS: Record<AssistantLinkType, React.ComponentType<{ className?: string }>> = {
  lead: Target,
  deal: Handshake,
  contact: Contact,
  company: Building2,
  quotation: FileText,
};

/** Show the character count once the question gets this long. */
const COUNTER_FROM = ASSISTANT_QUESTION_MAX - 200;

let nextId = 0;
const newId = () => `turn-${(nextId += 1)}`;

function ReplyText({ text }: { text: string }) {
  return (
    <div className="space-y-2">
      {parseReply(text).map((block, index) =>
        block.kind === "list" ? (
          <ul key={index} className="list-disc space-y-1 pl-5">
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{item}</li>
            ))}
          </ul>
        ) : (
          <p key={index}>{block.text}</p>
        ),
      )}
    </div>
  );
}

function AssistantTurn({ turn, onNavigate }: { turn: ChatTurn; onNavigate: () => void }) {
  const sources = sourcesLabel(turn.toolsUsed);

  async function copy() {
    try {
      await navigator.clipboard.writeText(turn.content);
      toast.success("Answer copied.");
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  }

  return (
    <li className="flex flex-col items-start gap-2">
      <div className="max-w-[92%] rounded-lg rounded-tl-sm bg-surface-sunken px-3 py-2 text-sm text-ink">
        {turn.fallback && (
          <p className="mb-2 text-xs font-medium text-ink-muted">AI could not finish, so this is a summary of what was found.</p>
        )}
        <ReplyText text={turn.content} />
      </div>
      {turn.links && turn.links.length > 0 && (
        <ul aria-label="Records in this answer" className="flex max-w-full flex-wrap gap-1.5">
          {turn.links.map((link) => {
            const Icon = LINK_ICONS[link.type];
            return (
              <li key={`${link.type}:${link.id}`} className="min-w-0">
                <Link
                  href={recordHref(link)}
                  onClick={onNavigate}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line-strong bg-surface px-2.5 py-1 text-xs text-ink hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <Icon className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                  <span className="sr-only">{RECORD_TYPE_LABELS[link.type]}: </span>
                  <span className="truncate">{link.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex items-center gap-3 text-xs text-ink-muted">
        {sources && <span>{sources}</span>}
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded-sm hover:text-ink focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Copy className="size-3.5" aria-hidden="true" />
          Copy
        </button>
      </div>
    </li>
  );
}

function ThinkingTurn() {
  return (
    <li className="flex flex-col items-start" aria-hidden="true" data-testid="assistant-thinking">
      <div className="w-3/4 space-y-2 rounded-lg rounded-tl-sm bg-surface-sunken px-3 py-3">
        <div className="h-2.5 w-11/12 rounded-sm bg-line motion-safe:animate-pulse" />
        <div className="h-2.5 w-2/3 rounded-sm bg-line motion-safe:animate-pulse" />
        <div className="h-2.5 w-1/2 rounded-sm bg-line motion-safe:animate-pulse" />
      </div>
    </li>
  );
}

/**
 * "Ask AI" (AI plan Day 3, D111, D139): a button in the top bar and a
 * right-hand panel that answers questions about the CRM's data. Read-only.
 * The conversation lives only in this component (closing the panel keeps it,
 * a page refresh or "New chat" clears it); the server stores nothing but
 * usage counts. Renders nothing unless AI is on, the assistant has shipped
 * and the user holds `ai:use`.
 */
export function AskAiPanel() {
  const available = useAiFeature("assistant");
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** Answers to a conversation that "New chat" cleared are dropped. */
  const conversation = useRef(0);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns, pending, error]);

  if (!available) return null;

  async function send(history: ChatTurn[]) {
    const id = conversation.current;
    setPending(true);
    setError(null);
    try {
      const { data } = await apiPost<AssistantResponse>("/api/v1/ai/assistant", { messages: buildRequestMessages(history) });
      if (id !== conversation.current) return;
      setTurns([...history, { id: newId(), role: "assistant", content: data.reply, links: data.links, toolsUsed: data.toolsUsed, fallback: data.fallback }]);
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
    const history: ChatTurn[] = [...turns, { id: newId(), role: "user", content: text.slice(0, ASSISTANT_QUESTION_MAX) }];
    setTurns(history);
    setDraft("");
    void send(history);
  }

  /** Retry sends the same conversation again (the unanswered question is still the last turn). */
  function retry() {
    if (pending || turns.length === 0 || turns[turns.length - 1]!.role !== "user") return;
    void send(turns);
  }

  function newChat() {
    conversation.current += 1;
    setTurns([]);
    setDraft("");
    setError(null);
    setPending(false);
    inputRef.current?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      ask(draft);
    }
  }

  const empty = turns.length === 0 && !pending && !error;

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} aria-label="Ask AI" className="gap-1.5">
        <Sparkles className="size-(--icon-md)" aria-hidden="true" />
        <span className="hidden sm:inline">Ask AI</span>
        <AiBadge />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="top-0 right-0 left-auto flex h-full max-h-none w-full max-w-md translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 sm:max-w-md"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3 pr-12">
            <div className="min-w-0">
              <DialogTitle className="flex items-center gap-2 text-base">
                Ask AI <AiBadge />
              </DialogTitle>
              <DialogDescription className="flex items-center gap-1 text-xs">
                <Lock className="size-3" aria-hidden="true" />
                Read-only: it looks things up but cannot change your data.
              </DialogDescription>
            </div>
            {turns.length > 0 && (
              <Button variant="ghost" size="sm" onClick={newChat} className="shrink-0">
                <MessageSquarePlus className="size-(--icon-md)" aria-hidden="true" />
                New chat
              </Button>
            )}
          </div>

          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {empty ? (
              <div className="flex flex-col gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-ink">Ask about your leads, deals, pipeline, revenue and tasks, or how to use the app.</p>
                  <p className="text-sm text-ink-muted">Answers use only what you are allowed to see, with links to the records. Plain words are fine.</p>
                </div>
                {(
                  [
                    { label: "Your data", questions: STARTER_QUESTIONS },
                    { label: "How to", questions: HOW_TO_STARTERS },
                  ] as const
                ).map((group) => (
                  <section key={group.label} className="space-y-2">
                    <h3 className="text-xs font-medium tracking-wide text-ink-muted uppercase">{group.label}</h3>
                    <ul aria-label={`Suggested questions: ${group.label}`} className="flex flex-col gap-2">
                      {group.questions.map((question) => (
                        <li key={question}>
                          <button
                            type="button"
                            onClick={() => ask(question)}
                            className="w-full rounded-md border border-line bg-surface px-3 py-2 text-left text-sm text-ink hover:border-line-strong hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            {question}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : (
              <ol role="log" aria-label="Conversation" aria-live="polite" aria-busy={pending} className="flex flex-col gap-4">
                {turns.map((turn) =>
                  turn.role === "user" ? (
                    <li key={turn.id} className="flex justify-end">
                      <p className="max-w-[85%] rounded-lg rounded-tr-sm bg-primary px-3 py-2 text-sm whitespace-pre-wrap text-primary-foreground">
                        <span className="sr-only">You asked: </span>
                        {turn.content}
                      </p>
                    </li>
                  ) : (
                    <AssistantTurn key={turn.id} turn={turn} onNavigate={() => setOpen(false)} />
                  ),
                )}
                {pending && <ThinkingTurn />}
              </ol>
            )}
            {pending && (
              <p role="status" className="sr-only">
                Looking through your CRM…
              </p>
            )}
            {Boolean(error) && (
              <div role="alert" className="mt-4 flex items-start justify-between gap-3 rounded-md border border-danger bg-danger-soft px-3 py-2 text-sm text-ink">
                <span>{aiErrorText(error)}</span>
                <Button variant="outline" size="sm" onClick={retry} className="shrink-0">
                  <RotateCcw className="size-(--icon-md)" aria-hidden="true" />
                  Retry
                </Button>
              </div>
            )}
          </div>

          <form
            className="border-t border-line px-4 py-3"
            onSubmit={(event) => {
              event.preventDefault();
              ask(draft);
            }}
          >
            <label htmlFor="ask-ai-input" className="sr-only">
              Your question
            </label>
            <div className="flex items-end gap-2">
              <Textarea
                id="ask-ai-input"
                ref={inputRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onKeyDown}
                maxLength={ASSISTANT_QUESTION_MAX}
                rows={2}
                placeholder="Ask anything about your CRM…"
                aria-describedby="ask-ai-hint"
                className="max-h-40 min-h-[2.75rem] resize-none"
              />
              <Button type="submit" size="icon" disabled={pending || draft.trim() === ""} aria-label="Send">
                <ArrowUp className="size-(--icon-md)" aria-hidden="true" />
              </Button>
            </div>
            <div id="ask-ai-hint" className="mt-2 flex items-center justify-between gap-2 text-xs text-ink-muted">
              <span>AI-generated, please review. Enter to send, Shift+Enter for a new line.</span>
              {draft.length >= COUNTER_FROM && (
                <span className={cn(draft.length >= ASSISTANT_QUESTION_MAX && "text-danger")}>
                  {draft.length}/{ASSISTANT_QUESTION_MAX}
                </span>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
