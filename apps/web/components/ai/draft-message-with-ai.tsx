"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Copy, Mail, MessageCircle, NotebookPen, RefreshCw, Save, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { cn } from "cn";
import {
  CUSTOMER_MESSAGE_MAX,
  FOLLOW_UP_INSTRUCTIONS_MAX,
  PERMISSIONS,
  redactContactDetails,
  type DraftLanguage,
  type DraftMode,
  type EmailTemplate,
  type FollowUpChannel,
  type FollowUpPurpose,
  type FollowUpRecordType,
  type FollowUpResponse,
  type FollowUpTone,
  type QuickEdit,
} from "@growspark/shared";
import { apiDelete, apiPatch, apiPost } from "@/lib/api-client";
import { isMacPlatform } from "@/lib/assistant-presentation";
import {
  DEFAULT_TONE,
  DRAFT_COPY,
  LANGUAGE_OPTIONS,
  MODE_OPTIONS,
  TONE_OPTIONS,
  characterCount,
  defaultTemplateName,
  draftSubtitle,
  isGenerateShortcut,
  logTitle,
  purposesFor,
  readDraftChannel,
  readDraftLanguage,
  redactionNotice,
  taskSubject,
  templatePurpose,
  writeDraftChannel,
  writeDraftLanguage,
} from "@/lib/draft-presentation";
import {
  MAIL_APP_VALUES,
  MAX_SAFE_LINK_LENGTH,
  buildMailHref,
  buildWhatsAppHref,
  isTouchDevice,
  mailLinkTargetProps,
  readMailProvider,
  writeMailProvider,
  type MailApp,
} from "@/lib/draft-links";
import { useMe } from "@/hooks/use-me";
import { EMAIL_TEMPLATES_QUERY_KEY, useAiFeature, useDraftContext, useEmailTemplates, useFollowUpRecipient } from "@/hooks/use-ai";
import { TIMELINE_QUERY_KEY_ROOT, ACTIVITIES_QUERY_KEY_ROOT } from "@/hooks/use-activities";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AiBadge } from "@/components/ai/ai-badge";
import { AiGeneratedNote } from "@/components/ai/ai-generated-note";
import { AiraMark } from "@/components/ai/aira-mark";
import { ErrorCard, useCopyToClipboard } from "@/components/ai/aira-conversation";
import {
  ContextStrip,
  CustomerBubble,
  DraftBodyField,
  DraftSkeleton,
  NextFollowUpRow,
  PillSelect,
  QuickEdits,
  ReplyBubble,
  SegmentedControl,
  SubjectField,
  TemplatesPopover,
  UnderstoodStrip,
  WorkingLine,
} from "@/components/ai/draft-parts";

/** The three "Open in mail" choices (D115). No Yahoo; no guessing from the CRM login email. */
const MAIL_APPS: Record<MailApp, { choiceLabel: string; buttonLabel: string; helper?: string }> = {
  gmail: { choiceLabel: "Gmail", buttonLabel: "Open in Gmail" },
  outlook: { choiceLabel: "Outlook", buttonLabel: "Open in Outlook" },
  mailto: {
    choiceLabel: "Other mail app",
    buttonLabel: "Open in mail app",
    helper: "Uses your computer's default mail app, e.g. Outlook desktop, Apple Mail, Thunderbird",
  },
};

const NOTE_SUBJECT_MAX = 300; // the activities API limit

type DraftKey = `${DraftMode}:${FollowUpChannel}`;
type Action = { type: "generate" } | { type: "revise"; edit: QuickEdit; instruction?: string };

interface DraftState {
  tone: FollowUpTone;
  /** The last answer from the API (null after a template was applied). */
  response: FollowUpResponse["data"] | null;
  subject: string;
  body: string;
  /** A draft (generated or from a template) is on screen. */
  shown: boolean;
  /** Bumped for every new draft, so it fades in once. */
  version: number;
  /** This exact draft was logged as an activity; any edit or new draft clears it. */
  logged: boolean;
  /** Copied or opened in a mail or chat app: nudge to log it. */
  sent: boolean;
  /** The day a follow-up task was created for, from this draft. */
  taskDate: string | null;
  error: unknown;
  /** What Retry repeats. */
  retry: Action | null;
}

const emptyDraft = (channel: FollowUpChannel): DraftState => ({
  tone: DEFAULT_TONE[channel],
  response: null,
  subject: "",
  body: "",
  shown: false,
  version: 0,
  logged: false,
  sent: false,
  taskDate: null,
  error: null,
  retry: null,
});

const initialDrafts = (): Record<DraftKey, DraftState> => ({
  "NEW:EMAIL": emptyDraft("EMAIL"),
  "NEW:WHATSAPP": emptyDraft("WHATSAPP"),
  "REPLY:EMAIL": emptyDraft("EMAIL"),
  "REPLY:WHATSAPP": emptyDraft("WHATSAPP"),
});

/**
 * "Draft with <name>" for a lead or a deal (AI plan Day 1; D114, D115,
 * D168-D175). A right-hand sheet (full screen on a phone) with two modes,
 * "New follow-up" and "Reply to customer", an Email | WhatsApp switch, a
 * compact settings row (purpose, tone, language), what the draft is based on,
 * then an editable draft with subject suggestions, quick edits, Copy, Open in
 * your own mail or WhatsApp app, Regenerate, Save as template, Log as
 * activity and a suggested next follow-up. The CRM never sends anything
 * (D108); nothing is saved without the user confirming. Renders nothing
 * unless AI is on, the follow-up feature has shipped and the user holds `ai:use`.
 */
export function DraftMessageWithAi({
  recordType,
  recordId,
  trigger,
}: {
  recordType: FollowUpRecordType;
  recordId: string;
  /** Replaces the default button (D126: a shortcut elsewhere opens the same panel). */
  trigger?: (open: () => void) => React.ReactNode;
}) {
  const available = useAiFeature("followUp");
  const me = useMe();
  const queryClient = useQueryClient();
  const reducedMotion = useReducedMotion();
  const { copied, copy } = useCopyToClipboard();

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<DraftMode>("NEW");
  const [purpose, setPurpose] = useState<FollowUpPurpose>(recordType === "lead" ? "FIRST_REPLY" : "FOLLOW_UP");
  const [language, setLanguage] = useState<DraftLanguage>("ENGLISH");
  const [instructions, setInstructions] = useState("");
  const [customerMessage, setCustomerMessage] = useState("");
  const [editingMessage, setEditingMessage] = useState(false);
  const [customEdit, setCustomEdit] = useState("");
  const [busy, setBusy] = useState<{ key: DraftKey; action: Action } | null>(null);
  const [saving, setSaving] = useState<"log" | "template" | "task" | null>(null);
  const [confirming, setConfirming] = useState<"log" | "template" | null>(null);
  const [logTitleText, setLogTitleText] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [chosen, setChosen] = useState<FollowUpChannel | null>(null);
  const [remembered, setRemembered] = useState<FollowUpChannel | null>(null);
  const [mailApp, setMailApp] = useState<MailApp | null>(null);
  const [chooserOpen, setChooserOpen] = useState(false);
  /** Phone or tablet: "Open in mail" goes straight to mailto: (D115). Read when the panel opens, never on the server. */
  const [touch, setTouch] = useState(false);
  const [mac, setMac] = useState(false);
  const [drafts, setDrafts] = useState<Record<DraftKey, DraftState>>(initialDrafts);
  const generateRef = useRef<HTMLButtonElement>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);

  const live = open && available;
  const recipient = useFollowUpRecipient(recordType, recordId, live);
  const context = useDraftContext(recordType, recordId, live);
  const templates = useEmailTemplates(live);

  if (!available) return null;

  const permissions = me.data?.data?.permissions;
  const canWriteActivities = Array.isArray(permissions) && permissions.includes(PERMISSIONS.ACTIVITIES_WRITE);

  // Which channels the record can use. Until the answer arrives (or if it fails) nothing is disabled.
  const info = recipient.data?.data;
  const known = typeof info?.hasEmail === "boolean" && typeof info?.hasPhone === "boolean";
  const hasEmail = known ? info.hasEmail : true;
  const hasPhone = known ? info.hasPhone : true;
  // With neither detail on the record, Email stays on so a draft can still be copied or logged.
  const emailEnabled = hasEmail || !hasPhone;
  const whatsappEnabled = hasPhone;
  const preferred: FollowUpChannel = chosen ?? remembered ?? "EMAIL";
  const channel: FollowUpChannel =
    preferred === "EMAIL" ? (emailEnabled ? "EMAIL" : "WHATSAPP") : whatsappEnabled ? "WHATSAPP" : "EMAIL";
  const recordWord = recordType === "lead" ? "this lead" : "this deal's contact";

  const key: DraftKey = `${mode}:${channel}`;
  const current = drafts[key];
  const record = context.data?.data?.record;
  const contextItems = current.response?.contextItems ?? context.data?.data?.items;
  const redaction = redactContactDetails(customerMessage);
  const replyReady = mode === "NEW" || redaction.text.trim().length > 0;
  const busyHere = busy?.key === key;
  const anyBusy = busy !== null || saving !== null;

  function patch(target: DraftKey, change: Partial<DraftState> | ((state: DraftState) => Partial<DraftState>)) {
    setDrafts((all) => ({ ...all, [target]: { ...all[target], ...(typeof change === "function" ? change(all[target]) : change) } }));
  }

  /** Any edit makes it a different draft: it can be logged again. */
  function edit(change: Partial<Pick<DraftState, "subject" | "body">>) {
    patch(key, { ...change, logged: false });
  }

  function openPanel() {
    setRemembered(readDraftChannel());
    setLanguage(readDraftLanguage());
    setMailApp(readMailProvider());
    setTouch(isTouchDevice());
    setMac(typeof navigator !== "undefined" && isMacPlatform(navigator.platform));
    setOpen(true);
  }

  function chooseChannel(next: FollowUpChannel) {
    setChosen(next);
    writeDraftChannel(next);
    setConfirming(null);
  }

  function chooseLanguage(next: DraftLanguage) {
    setLanguage(next);
    writeDraftLanguage(next);
  }

  function chooseMode(next: DraftMode) {
    setMode(next);
    setConfirming(null);
  }

  /** Called from the chooser link's click: the link itself opens the email; this saves the choice. */
  function rememberMailApp(app: MailApp) {
    setMailApp(app);
    setChooserOpen(false);
    writeMailProvider(app);
    patch(key, { sent: true });
  }

  async function run(action: Action) {
    if (busy || !replyReady) return;
    if (action.type === "revise" && !current.body.trim()) return;
    const target = key;
    const state = drafts[target];
    setBusy({ key: target, action });
    setConfirming(null);
    patch(target, { error: null, retry: action });
    try {
      const result = await apiPost<FollowUpResponse>("/api/v1/ai/follow-up", {
        recordType,
        recordId,
        channel,
        mode,
        purpose,
        tone: state.tone,
        language,
        ...(mode === "NEW" && instructions.trim() ? { instructions: instructions.trim() } : {}),
        // The pasted message leaves the browser with its contact details already removed (D171).
        ...(mode === "REPLY" ? { customerMessage: redaction.text.trim().slice(0, CUSTOMER_MESSAGE_MAX) } : {}),
        ...(action.type === "revise"
          ? {
              revision: {
                ...(channel === "EMAIL" && state.subject.trim() ? { subject: state.subject.trim() } : {}),
                body: state.body.trim(),
                edit: action.edit,
                ...(action.instruction ? { instruction: action.instruction } : {}),
              },
            }
          : {}),
      });
      patch(target, (previous) => ({
        response: result.data,
        subject: result.data.subject ?? "",
        body: result.data.body,
        shown: true,
        version: previous.version + 1,
        logged: false,
        sent: false,
        taskDate: null,
        retry: null,
      }));
      if (action.type === "revise" && action.edit === "CUSTOM") setCustomEdit("");
      if (mode === "REPLY") setEditingMessage(false);
      setAnnouncement(`${DRAFT_COPY.draftReady}.`);
    } catch (err) {
      // The panel stays open and any earlier draft stays on screen, so the user can retry.
      patch(target, { error: err });
    } finally {
      setBusy(null);
    }
  }

  const generate = () => void run({ type: "generate" });
  const retry = () => void run(current.retry ?? { type: "generate" });

  function draftText(): string {
    return channel === "EMAIL" && current.subject.trim() ? `Subject: ${current.subject}\n\n${current.body}` : current.body;
  }

  async function copyDraft() {
    if (await copy(draftText())) patch(key, { sent: true });
  }

  function startLog() {
    setLogTitleText(logTitle(channel, mode, current.subject));
    setConfirming("log");
  }

  async function refreshActivities() {
    const owner = recordType === "lead" ? "leads" : "deals";
    await queryClient.invalidateQueries({ queryKey: [TIMELINE_QUERY_KEY_ROOT, owner, recordId] });
    await queryClient.invalidateQueries({ queryKey: [ACTIVITIES_QUERY_KEY_ROOT] });
  }

  async function logActivity() {
    const target = key;
    setSaving("log");
    try {
      await apiPost("/api/v1/activities", {
        type: "NOTE",
        subject: (logTitleText.trim() || logTitle(channel, mode, current.subject)).slice(0, NOTE_SUBJECT_MAX),
        description: current.body,
        ...(recordType === "lead" ? { leadId: recordId } : { dealId: recordId }),
      });
      patch(target, { logged: true });
      setConfirming(null);
      await refreshActivities();
      toast.success(DRAFT_COPY.loggedToast);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not log the activity.");
    } finally {
      setSaving(null);
    }
  }

  async function createTask() {
    const next = current.response?.nextFollowUp;
    if (!next) return;
    const target = key;
    setSaving("task");
    try {
      await apiPost("/api/v1/activities", {
        type: "TASK",
        subject: taskSubject(recordType, record?.name),
        dueAt: next.dueAt,
        ...(recordType === "lead" ? { leadId: recordId } : { dealId: recordId }),
      });
      patch(target, { taskDate: next.date });
      await refreshActivities();
      await queryClient.invalidateQueries({ queryKey: ["today"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the task.");
    } finally {
      setSaving(null);
    }
  }

  function startSaveTemplate() {
    setTemplateName(defaultTemplateName(current.subject, current.body));
    setConfirming("template");
  }

  async function saveTemplate() {
    setSaving("template");
    try {
      await apiPost("/api/v1/ai/templates", {
        name: templateName.trim() || defaultTemplateName(current.subject, current.body),
        subject: channel === "EMAIL" ? current.subject.trim() || null : null,
        body: current.body,
        language,
        purpose: templatePurpose(mode, purpose),
      });
      setConfirming(null);
      await queryClient.invalidateQueries({ queryKey: EMAIL_TEMPLATES_QUERY_KEY });
      toast.success(DRAFT_COPY.templateSaved);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the template.");
    } finally {
      setSaving(null);
    }
  }

  function applyTemplate(template: EmailTemplate) {
    patch(key, (previous) => ({
      response: null,
      subject: channel === "EMAIL" ? (template.subject ?? previous.subject) : "",
      body: template.body,
      shown: true,
      version: previous.version + 1,
      logged: false,
      sent: false,
      taskDate: null,
      error: null,
    }));
    setAnnouncement(`${DRAFT_COPY.draftReady}.`);
  }

  async function renameTemplate(template: EmailTemplate, name: string) {
    try {
      await apiPatch(`/api/v1/ai/templates/${template.id}`, { name });
      await queryClient.invalidateQueries({ queryKey: EMAIL_TEMPLATES_QUERY_KEY });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not rename the template.");
    }
  }

  async function deleteTemplate(template: EmailTemplate) {
    try {
      await apiDelete(`/api/v1/ai/templates/${template.id}`);
      await queryClient.invalidateQueries({ queryKey: EMAIL_TEMPLATES_QUERY_KEY });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete the template.");
    }
  }

  // Mail links: the recipient always comes from our own record, never from the model.
  const to = drafts["NEW:EMAIL"].response?.to ?? drafts["REPLY:EMAIL"].response?.to ?? null;
  const toPhone = drafts["NEW:WHATSAPP"].response?.toPhone ?? drafts["REPLY:WHATSAPP"].response?.toPhone ?? null;
  // A template applied before any draft: the address is not known in the browser yet (it only comes with a
  // draft), so when the record has one, the mail app opens with an empty To for the user to fill in.
  const mailTo: string | null = to ?? (current.response === null && known && hasEmail ? "" : null);
  const linkTooLong =
    channel === "EMAIL" && mailTo !== null && current.shown
      ? (touch ? (["mailto"] as const) : mailApp ? [mailApp] : MAIL_APP_VALUES).some(
          (app) => buildMailHref(app, mailTo, current.subject, current.body).length > MAX_SAFE_LINK_LENGTH,
        )
      : false;
  const mailTitle = mailTo === "" ? DRAFT_COPY.addRecipient : undefined;

  const hasMessage = redaction.text.trim().length > 0;
  // The paste box: before the first reply, while editing the message, or when a template filled the reply before any message was pasted.
  const showPaste = mode === "REPLY" && ((!current.shown && !busyHere) || editingMessage || (!hasMessage && !busyHere));
  const firstLoad = busyHere && !current.shown;
  const regenerating = busyHere && current.shown;
  const understood = mode === "REPLY" ? current.response?.understood : null;
  const variants = current.response?.subjectVariants ?? [];
  const notice = redactionNotice(redaction);
  const shortcut = DRAFT_COPY.shortcutHint(mac);

  const editor = (
    <div className="space-y-4">
      {channel === "EMAIL" && <SubjectField value={current.subject} variants={variants} onChange={(subject) => edit({ subject })} />}
      <DraftBodyField
        id="draft-body"
        label={channel === "EMAIL" ? DRAFT_COPY.bodyLabelEmail : DRAFT_COPY.bodyLabel}
        value={current.body}
        rows={channel === "EMAIL" ? 12 : 8}
        onChange={(body) => edit({ body })}
      />
    </div>
  );

  return (
    <>
      {trigger ? (
        trigger(openPanel)
      ) : (
        <Button variant="outline" size="sm" onClick={openPanel}>
          <AiraMark size={18} className="text-ink" />
          {DRAFT_COPY.button}
          <AiBadge />
        </Button>
      )}
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className={cn("fixed inset-0 z-50 bg-ink/10", !reducedMotion && "gs-aira-backdrop")} />
          <DialogPrimitive.Content
            data-testid="draft-panel"
            className={cn(
              "fixed inset-y-0 right-0 z-50 flex h-dvh w-full flex-col bg-background text-ink shadow-lg outline-none sm:w-[560px] sm:border-l sm:border-line",
              !reducedMotion && "gs-aira-panel",
            )}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (mode === "REPLY" && !current.shown ? pasteRef.current : generateRef.current)?.focus();
            }}
            onKeyDown={(event) => {
              // Only from inside the panel itself, not from the mail chooser or the templates popover (portals).
              if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
              if (isGenerateShortcut(event.nativeEvent) && !anyBusy) {
                event.preventDefault();
                generate();
              }
            }}
          >
            <header className="flex items-center gap-3 border-b border-line bg-surface px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 sm:px-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft text-ink">
                <AiraMark size={28} animated state={busy ? "thinking" : "idle"} data-testid="draft-header-mark" />
              </span>
              <div className="min-w-0 flex-1">
                <DialogPrimitive.Title className="flex items-center gap-1.5 text-[15px] leading-tight font-semibold text-ink">
                  {DRAFT_COPY.title} <AiBadge />
                </DialogPrimitive.Title>
                <DialogPrimitive.Description data-testid="draft-subtitle" className="truncate text-xs text-ink-muted">
                  {draftSubtitle(recordType, record)}
                </DialogPrimitive.Description>
              </div>
              <TemplatesPopover
                templates={templates.data?.data}
                loading={templates.isLoading}
                onApply={applyTemplate}
                onRename={renameTemplate}
                onDelete={deleteTemplate}
              />
              <Tooltip label={`${DRAFT_COPY.close} (Esc)`}>
                <DialogPrimitive.Close asChild>
                  <button
                    type="button"
                    aria-label={DRAFT_COPY.close}
                    className="grid size-8 place-items-center rounded-md text-ink-muted outline-none hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </DialogPrimitive.Close>
              </Tooltip>
            </header>

            <div className="space-y-3 border-b border-line bg-surface px-4 py-3 sm:px-5">
              <SegmentedControl label={DRAFT_COPY.modeLabel} value={mode} options={MODE_OPTIONS} onChange={chooseMode} testId="draft-mode" />
              <div data-testid="draft-settings" className="flex flex-wrap items-center gap-2">
                <SegmentedControl
                  label={DRAFT_COPY.channelLabel}
                  size="sm"
                  value={channel}
                  onChange={chooseChannel}
                  options={[
                    { value: "EMAIL", label: "Email", icon: Mail, disabled: !emailEnabled, why: `No email on ${recordWord}` },
                    { value: "WHATSAPP", label: "WhatsApp", icon: MessageCircle, disabled: !whatsappEnabled, why: `No phone number on ${recordWord}` },
                  ]}
                />
                {mode === "NEW" && (
                  <PillSelect id="draft-purpose" label={DRAFT_COPY.purposeLabel} value={purpose} options={purposesFor(recordType)} onChange={setPurpose} />
                )}
                <PillSelect id="draft-tone" label={DRAFT_COPY.toneLabel} value={current.tone} options={TONE_OPTIONS} onChange={(tone) => patch(key, { tone })} />
                <PillSelect id="draft-language" label={DRAFT_COPY.languageLabel} value={language} options={LANGUAGE_OPTIONS} onChange={chooseLanguage} />
              </div>
              <ContextStrip items={contextItems} loading={context.isLoading} />
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-5">
              <p role="status" aria-live="polite" className="sr-only">
                {announcement}
              </p>
              <div className="space-y-5">
                {showPaste && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="draft-paste" className="text-xs font-medium text-ink-muted">
                        {DRAFT_COPY.pasteLabel}
                      </label>
                      <span className="flex items-center gap-2 text-[11px] text-ink-muted">
                        <span data-testid="paste-count" className="tabular-nums">
                          {characterCount(customerMessage.length)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomerMessage("");
                            pasteRef.current?.focus();
                          }}
                          disabled={customerMessage === ""}
                          className="rounded-md px-1.5 py-0.5 font-medium text-ink-muted outline-none hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                        >
                          {DRAFT_COPY.clear}
                        </button>
                      </span>
                    </div>
                    <textarea
                      id="draft-paste"
                      ref={pasteRef}
                      value={customerMessage}
                      maxLength={CUSTOMER_MESSAGE_MAX}
                      rows={7}
                      onChange={(event) => setCustomerMessage(event.target.value)}
                      placeholder={DRAFT_COPY.pastePlaceholder}
                      aria-describedby="draft-paste-note"
                      className="gs-paste-box block w-full resize-y rounded-xl border border-line px-4 py-3 text-sm leading-relaxed text-ink outline-none placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                    />
                    <p id="draft-paste-note" data-testid="paste-note" className="text-[11px] text-ink-muted">
                      {notice ?? DRAFT_COPY.emptyReply}
                    </p>
                  </div>
                )}

                {!current.shown && !busyHere && (
                  <div data-testid="draft-empty" className="space-y-3">
                    {mode === "NEW" && (
                      <>
                        <p className="text-sm leading-relaxed text-ink-muted">{DRAFT_COPY.emptyNew}</p>
                        <div className="space-y-1.5">
                          <label htmlFor="ai-instructions" className="text-xs font-medium text-ink-muted">
                            {DRAFT_COPY.instructionLabel}
                          </label>
                          <textarea
                            id="ai-instructions"
                            value={instructions}
                            maxLength={FOLLOW_UP_INSTRUCTIONS_MAX}
                            rows={2}
                            onChange={(event) => setInstructions(event.target.value)}
                            placeholder={DRAFT_COPY.instructionPlaceholder}
                            className="block w-full resize-y rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                          />
                          <p className="text-[11px] text-ink-muted tabular-nums">
                            {instructions.length}/{FOLLOW_UP_INSTRUCTIONS_MAX}
                          </p>
                        </div>
                      </>
                    )}
                    <div className="flex flex-wrap items-center gap-3">
                      <Button ref={generateRef} type="button" onClick={generate} disabled={anyBusy || !replyReady} aria-keyshortcuts="Control+Enter Meta+Enter">
                        {DRAFT_COPY.generate}
                      </Button>
                      <span className="text-xs text-ink-muted">{replyReady ? shortcut : DRAFT_COPY.pasteNeeded}</span>
                    </div>
                  </div>
                )}

                {current.error !== null && !busyHere && <ErrorCard error={current.error} onRetry={retry} />}

                {firstLoad &&
                  (mode === "REPLY" ? (
                    <div className="space-y-3">
                      <CustomerBubble text={redaction.text} />
                      <ReplyBubble thinking>
                        <DraftSkeleton reducedMotion={reducedMotion} withSubject={false} />
                      </ReplyBubble>
                      <WorkingLine />
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <WorkingLine />
                      <DraftSkeleton reducedMotion={reducedMotion} withSubject={channel === "EMAIL"} />
                    </div>
                  ))}

                {current.shown && (
                  <div className="space-y-4">
                    {regenerating && <WorkingLine />}
                    <div
                      key={current.version}
                      data-testid="draft-result"
                      aria-busy={regenerating}
                      className={cn(
                        "space-y-4",
                        !reducedMotion && "gs-draft-in transition-opacity duration-200 ease-out",
                        regenerating && "pointer-events-none opacity-50",
                      )}
                    >
                      {understood && <UnderstoodStrip intent={understood.intent} tone={understood.tone} />}
                      {mode === "REPLY" ? (
                        <div className="space-y-3">
                          {!editingMessage && hasMessage && <CustomerBubble text={redaction.text} onEdit={() => setEditingMessage(true)} />}
                          <ReplyBubble thinking={busyHere}>{editor}</ReplyBubble>
                        </div>
                      ) : (
                        editor
                      )}
                      <AiGeneratedNote />
                    </div>
                    {mode === "NEW" && instructions.trim() && (
                      <p data-testid="draft-instruction-used" className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                        <span className="min-w-0">
                          {DRAFT_COPY.instructionUsed} <span className="text-ink">{instructions.trim()}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setInstructions("")}
                          className="font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {DRAFT_COPY.clear}
                        </button>
                      </p>
                    )}
                    <QuickEdits
                      disabled={anyBusy || !current.body.trim() || !replyReady}
                      onEdit={(kind, instruction) => void run({ type: "revise", edit: kind, ...(instruction ? { instruction } : {}) })}
                      custom={customEdit}
                      onCustomChange={setCustomEdit}
                    />
                    {current.response?.nextFollowUp && (
                      <NextFollowUpRow
                        next={current.response.nextFollowUp}
                        taskDate={current.taskDate}
                        canCreate={canWriteActivities}
                        saving={saving === "task"}
                        onCreate={() => void createTask()}
                      />
                    )}
                    {linkTooLong && (
                      <p className="text-xs text-ink-muted" role="note">
                        {DRAFT_COPY.linkTooLong}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {current.shown && (
              <footer className="space-y-3 border-t border-line bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5">
                {confirming === "log" && (
                  <form
                    role="group"
                    aria-label={DRAFT_COPY.logActivity}
                    data-testid="log-confirm"
                    className="space-y-2 rounded-lg border border-line bg-background p-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void logActivity();
                    }}
                  >
                    <label htmlFor="draft-log-title" className="text-xs font-medium text-ink-muted">
                      {DRAFT_COPY.logTitleLabel}
                    </label>
                    <input
                      id="draft-log-title"
                      autoFocus
                      value={logTitleText}
                      maxLength={NOTE_SUBJECT_MAX}
                      onChange={(event) => setLogTitleText(event.target.value)}
                      className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                    />
                    <p className="text-[11px] text-ink-muted">{DRAFT_COPY.logExplain(recordType)}</p>
                    <div className="flex justify-end gap-2">
                      <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                        {DRAFT_COPY.cancel}
                      </Button>
                      <Button type="submit" size="sm" disabled={saving === "log"}>
                        {DRAFT_COPY.logConfirm}
                      </Button>
                    </div>
                  </form>
                )}
                {confirming === "template" && (
                  <form
                    role="group"
                    aria-label={DRAFT_COPY.saveTemplate}
                    data-testid="template-confirm"
                    className="space-y-2 rounded-lg border border-line bg-background p-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void saveTemplate();
                    }}
                  >
                    <label htmlFor="draft-template-name" className="text-xs font-medium text-ink-muted">
                      {DRAFT_COPY.templateNameLabel}
                    </label>
                    <input
                      id="draft-template-name"
                      autoFocus
                      value={templateName}
                      maxLength={80}
                      onChange={(event) => setTemplateName(event.target.value)}
                      className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                    />
                    <div className="flex justify-end gap-2">
                      <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                        {DRAFT_COPY.cancel}
                      </Button>
                      <Button type="submit" size="sm" disabled={saving === "template"}>
                        {DRAFT_COPY.templateSave}
                      </Button>
                    </div>
                  </form>
                )}
                {current.sent && !current.logged && confirming === null && canWriteActivities && (
                  <p data-testid="sent-hint" className="text-xs text-ink-muted">
                    {DRAFT_COPY.sentItHint}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => void copyDraft()} disabled={regenerating}>
                    {copied ? <Check className="size-(--icon-md) text-primary" aria-hidden="true" /> : <Copy className="size-(--icon-md)" aria-hidden="true" />}
                    <span aria-live="polite">{copied ? DRAFT_COPY.copied : DRAFT_COPY.copy}</span>
                  </Button>

                  {channel === "EMAIL" ? (
                    mailTo !== null ? (
                      touch ? (
                        // Phones and tablets: straight to the device's own mail app, no chooser (D115).
                        <Button variant="outline" size="sm" asChild>
                          <a href={buildMailHref("mailto", mailTo, current.subject, current.body)} title={mailTitle} onClick={() => patch(key, { sent: true })}>
                            <Mail className="size-(--icon-md)" aria-hidden="true" />
                            Open in mail
                          </a>
                        </Button>
                      ) : mailApp ? (
                        <span className="inline-flex items-center gap-1">
                          <Button variant="outline" size="sm" asChild>
                            <a
                              href={buildMailHref(mailApp, mailTo, current.subject, current.body)}
                              title={mailTitle}
                              {...mailLinkTargetProps(mailApp)}
                              onClick={() => patch(key, { sent: true })}
                            >
                              <Mail className="size-(--icon-md)" aria-hidden="true" />
                              {MAIL_APPS[mailApp].buttonLabel}
                            </a>
                          </Button>
                          <Button type="button" variant="link" size="sm" className="px-1" onClick={() => setChooserOpen(true)}>
                            Change
                          </Button>
                        </span>
                      ) : (
                        <Button type="button" variant="outline" size="sm" aria-haspopup="dialog" onClick={() => setChooserOpen(true)}>
                          <Mail className="size-(--icon-md)" aria-hidden="true" />
                          Open in mail
                        </Button>
                      )
                    ) : (
                      <span title={DRAFT_COPY.noEmail}>
                        <Button type="button" variant="outline" size="sm" disabled>
                          <Mail className="size-(--icon-md)" aria-hidden="true" />
                          Open in mail
                        </Button>
                      </span>
                    )
                  ) : (
                    <Button variant="outline" size="sm" asChild>
                      <a
                        href={buildWhatsAppHref(toPhone, current.body)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => patch(key, { sent: true })}
                        title={toPhone ? undefined : "No usable phone number on the record: WhatsApp will ask you to pick the contact"}
                      >
                        <MessageCircle className="size-(--icon-md)" aria-hidden="true" />
                        Open WhatsApp
                      </a>
                    </Button>
                  )}

                  <Button type="button" variant="outline" size="sm" onClick={generate} disabled={anyBusy || !replyReady}>
                    <RefreshCw className={cn("size-(--icon-md)", regenerating && !reducedMotion && "animate-spin")} aria-hidden="true" />
                    {DRAFT_COPY.regenerate}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={startSaveTemplate} disabled={anyBusy || !current.body.trim()}>
                    <Save className="size-(--icon-md)" aria-hidden="true" />
                    {DRAFT_COPY.saveTemplate}
                  </Button>
                  <Button
                    type="button"
                    variant={current.sent && !current.logged ? "default" : "ghost"}
                    size="sm"
                    onClick={startLog}
                    disabled={anyBusy || !canWriteActivities || current.logged || !current.body.trim()}
                    title={canWriteActivities ? undefined : DRAFT_COPY.noPermissionActivity}
                  >
                    {current.logged ? <Check className="size-(--icon-md)" aria-hidden="true" /> : <NotebookPen className="size-(--icon-md)" aria-hidden="true" />}
                    {current.logged ? DRAFT_COPY.logged : DRAFT_COPY.logActivity}
                  </Button>
                </div>
              </footer>
            )}

            {channel === "EMAIL" && mailTo !== null && !touch && (
              <Dialog open={chooserOpen} onOpenChange={setChooserOpen}>
                <DialogContent className="sm:max-w-sm">
                  <DialogHeader>
                    <DialogTitle>Open the email in</DialogTitle>
                    <DialogDescription>The email is sent from whichever account you are signed in to there.</DialogDescription>
                  </DialogHeader>
                  <div className="grid gap-2">
                    {MAIL_APP_VALUES.map((app) => (
                      <a
                        key={app}
                        href={buildMailHref(app, mailTo, current.subject, current.body)}
                        {...mailLinkTargetProps(app)}
                        onClick={() => rememberMailApp(app)}
                        className="block rounded-md border border-line-strong px-3 py-2 text-sm text-ink hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span className="block font-medium">{MAIL_APPS[app].choiceLabel}</span>
                        {MAIL_APPS[app].helper && <span className="block text-xs text-ink-muted">{MAIL_APPS[app].helper}</span>}
                      </a>
                    ))}
                  </div>
                </DialogContent>
              </Dialog>
            )}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}

