"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Copy, Loader2, Mail, MessageCircle, NotebookPen, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "cn";
import {
  FOLLOW_UP_INSTRUCTIONS_MAX,
  PERMISSIONS,
  type FollowUpChannel,
  type FollowUpPurpose,
  type FollowUpRecordType,
  type FollowUpResponse,
  type FollowUpTone,
} from "@growspark/shared";
import { apiPost } from "@/lib/api-client";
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
import { useAiFeature, useFollowUpRecipient } from "@/hooks/use-ai";
import { TIMELINE_QUERY_KEY_ROOT, ACTIVITIES_QUERY_KEY_ROOT } from "@/hooks/use-activities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AiBadge } from "@/components/ai/ai-badge";
import { AiErrorMessage } from "@/components/ai/ai-error-message";
import { AiGeneratedNote } from "@/components/ai/ai-generated-note";

const PURPOSES: { value: FollowUpPurpose; label: string; dealOnly?: boolean }[] = [
  { value: "FIRST_REPLY", label: "First reply to an enquiry" },
  { value: "FOLLOW_UP", label: "Follow-up (no response yet)" },
  { value: "MEETING_FOLLOW_UP", label: "After a call or meeting" },
  { value: "PROPOSAL_FOLLOW_UP", label: "After a quotation", dealOnly: true },
];

const TONES: { value: FollowUpTone; label: string }[] = [
  { value: "PROFESSIONAL", label: "Professional" },
  { value: "FRIENDLY", label: "Friendly" },
];

/** The suggested tone per channel; the user can change it (D114). */
const DEFAULT_TONE: Record<FollowUpChannel, FollowUpTone> = { EMAIL: "PROFESSIONAL", WHATSAPP: "FRIENDLY" };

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

const CHANNEL_STORAGE_KEY = "growspark.ai.draftChannel";

const EMAIL_NOTE_PREFIX = "Email draft: ";
const WHATSAPP_NOTE_SUBJECT = "WhatsApp draft";
const NOTE_SUBJECT_MAX = 300; // the activities API limit

/** Browser storage can be missing or blocked (private window); never let that break the panel. */
function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Remembering is a convenience only.
  }
}

interface ChannelState {
  tone: FollowUpTone;
  draft: FollowUpResponse["data"] | null;
  subject: string;
  body: string;
  /** True once this exact draft was saved as a note; cleared by any edit or regeneration. */
  saved: boolean;
  error: unknown;
}

const emptyChannel = (channel: FollowUpChannel): ChannelState => ({
  tone: DEFAULT_TONE[channel],
  draft: null,
  subject: "",
  body: "",
  saved: false,
  error: null,
});

/**
 * "Draft message with AI" for a lead or a deal (AI plan Day 1, channels D114).
 * A right-hand panel with an Email | WhatsApp switch: pick a purpose and tone,
 * generate, edit, then Copy / open in your own mail or WhatsApp app / Save as
 * note. The CRM never sends anything (D108). Renders nothing unless AI is on,
 * the follow-up feature has shipped and the user holds `ai:use`.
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

  const [open, setOpen] = useState(false);
  const [purpose, setPurpose] = useState<FollowUpPurpose>(recordType === "lead" ? "FIRST_REPLY" : "FOLLOW_UP");
  const [instructions, setInstructions] = useState("");
  const [generating, setGenerating] = useState<FollowUpChannel | null>(null);
  const [saving, setSaving] = useState(false);
  const [chosen, setChosen] = useState<FollowUpChannel | null>(null);
  const [remembered, setRemembered] = useState<FollowUpChannel | null>(null);
  const [mailApp, setMailApp] = useState<MailApp | null>(null);
  const [chooserOpen, setChooserOpen] = useState(false);
  /** Phone or tablet: "Open in mail" goes straight to mailto: (D115). Read when the panel opens, never on the server. */
  const [touch, setTouch] = useState(false);
  const [channels, setChannels] = useState<Record<FollowUpChannel, ChannelState>>({
    EMAIL: emptyChannel("EMAIL"),
    WHATSAPP: emptyChannel("WHATSAPP"),
  });

  const recipient = useFollowUpRecipient(recordType, recordId, open && available);

  if (!available) return null;

  const permissions = me.data?.data?.permissions;
  const canSaveNote = Array.isArray(permissions) && permissions.includes(PERMISSIONS.ACTIVITIES_WRITE);
  const purposes = PURPOSES.filter((item) => !item.dealOnly || recordType === "deal");

  // Which channels the record can use. Until the answer arrives (or if it fails) nothing is disabled.
  const info = recipient.data?.data;
  const known = typeof info?.hasEmail === "boolean" && typeof info?.hasPhone === "boolean";
  const hasEmail = known ? info.hasEmail : true;
  const hasPhone = known ? info.hasPhone : true;
  // With neither detail on the record, Email stays on so a draft can still be copied or saved.
  const emailEnabled = hasEmail || !hasPhone;
  const whatsappEnabled = hasPhone;
  const preferred: FollowUpChannel = chosen ?? remembered ?? "EMAIL";
  const channel: FollowUpChannel =
    preferred === "EMAIL" ? (emailEnabled ? "EMAIL" : "WHATSAPP") : whatsappEnabled ? "WHATSAPP" : "EMAIL";
  const recordWord = recordType === "lead" ? "this lead" : "this deal's contact";

  const current = channels[channel];
  const patch = (target: FollowUpChannel, change: Partial<ChannelState>) =>
    setChannels((all) => ({ ...all, [target]: { ...all[target], ...change } }));

  function openPanel() {
    const storedChannel = readStored(CHANNEL_STORAGE_KEY);
    setRemembered(storedChannel === "EMAIL" || storedChannel === "WHATSAPP" ? storedChannel : null);
    setMailApp(readMailProvider());
    setTouch(isTouchDevice());
    setOpen(true);
  }

  function chooseChannel(next: FollowUpChannel) {
    setChosen(next);
    writeStored(CHANNEL_STORAGE_KEY, next);
  }

  /** Called from the chooser link's click: the link itself opens the email; this saves the choice. */
  function rememberMailApp(app: MailApp) {
    setMailApp(app);
    setChooserOpen(false);
    writeMailProvider(app);
  }

  async function generate() {
    const target = channel;
    setGenerating(target);
    patch(target, { error: null });
    try {
      const result = await apiPost<FollowUpResponse>("/api/v1/ai/follow-up", {
        recordType,
        recordId,
        channel: target,
        purpose,
        tone: channels[target].tone,
        ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
      });
      patch(target, { draft: result.data, subject: result.data.subject ?? "", body: result.data.body, saved: false });
    } catch (err) {
      // The panel stays open and any earlier draft stays on screen, so the user can retry.
      patch(target, { error: err });
    } finally {
      setGenerating(null);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(channel === "EMAIL" ? `Subject: ${current.subject}\n\n${current.body}` : current.body);
      toast.success("Copied to the clipboard.");
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  }

  async function saveAsNote() {
    const target = channel;
    const { subject, body } = channels[target];
    setSaving(true);
    try {
      await apiPost("/api/v1/activities", {
        type: "NOTE",
        subject: (target === "EMAIL" ? `${EMAIL_NOTE_PREFIX}${subject}` : WHATSAPP_NOTE_SUBJECT).slice(0, NOTE_SUBJECT_MAX),
        description: body,
        ...(recordType === "lead" ? { leadId: recordId } : { dealId: recordId }),
      });
      patch(target, { saved: true });
      const owner = recordType === "lead" ? "leads" : "deals";
      await queryClient.invalidateQueries({ queryKey: [TIMELINE_QUERY_KEY_ROOT, owner, recordId] });
      await queryClient.invalidateQueries({ queryKey: [ACTIVITIES_QUERY_KEY_ROOT] });
      toast.success("Saved as a note on this record.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the note.");
    } finally {
      setSaving(false);
    }
  }

  const busy = generating !== null || saving;
  const generatingHere = generating === channel;
  const draft = current.draft;
  const to = channels.EMAIL.draft?.to ?? null;
  const toPhone = channels.WHATSAPP.draft?.toPhone ?? null;

  const emailSubject = channels.EMAIL.subject;
  const emailBody = channels.EMAIL.body;
  const linkTooLong =
    channel === "EMAIL" && to !== null
      ? (touch ? (["mailto"] as const) : mailApp ? [mailApp] : MAIL_APP_VALUES).some(
          (app) => buildMailHref(app, to, emailSubject, emailBody).length > MAX_SAFE_LINK_LENGTH,
        )
      : false;

  const noEmailTitle = "This record has no email address to send to";

  return (
    <>
      {trigger ? (
        trigger(openPanel)
      ) : (
        <Button variant="outline" size="sm" onClick={openPanel}>
          <Sparkles className="size-(--icon-md)" aria-hidden="true" />
          Draft message with AI
          <AiBadge />
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-0 right-0 left-auto h-full max-h-none w-full max-w-lg translate-x-0 translate-y-0 content-start overflow-y-auto rounded-none sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              Draft message with AI <AiBadge />
            </DialogTitle>
            <DialogDescription>
              A draft for you to edit. Nothing is sent from the CRM: copy it, open it in your own mail or WhatsApp app and press Send there, or
              save it as a note.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div role="tablist" aria-label="Channel" className="inline-flex rounded-md border border-line-strong p-0.5">
              {(
                [
                  { value: "EMAIL", label: "Email", icon: Mail, enabled: emailEnabled, why: `No email on ${recordWord}` },
                  {
                    value: "WHATSAPP",
                    label: "WhatsApp",
                    icon: MessageCircle,
                    enabled: whatsappEnabled,
                    why: `No phone number on ${recordWord}`,
                  },
                ] as const
              ).map((item) => (
                <span key={item.value} title={item.enabled ? undefined : item.why}>
                  <Button
                    type="button"
                    role="tab"
                    size="sm"
                    variant={channel === item.value ? "default" : "ghost"}
                    aria-selected={channel === item.value}
                    disabled={!item.enabled}
                    onClick={() => chooseChannel(item.value)}
                  >
                    <item.icon className="size-(--icon-md)" aria-hidden="true" />
                    {item.label}
                  </Button>
                </span>
              ))}
            </div>

            <div className="space-y-2">
              <Label htmlFor="ai-purpose">Purpose</Label>
              <Select value={purpose} onValueChange={(value) => setPurpose(value as FollowUpPurpose)}>
                <SelectTrigger id="ai-purpose" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {purposes.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label id="ai-tone-label">Tone</Label>
              <div role="group" aria-labelledby="ai-tone-label" className="flex gap-2">
                {TONES.map((item) => (
                  <Button
                    key={item.value}
                    type="button"
                    size="sm"
                    variant={current.tone === item.value ? "default" : "outline"}
                    aria-pressed={current.tone === item.value}
                    onClick={() => patch(channel, { tone: item.value })}
                  >
                    {item.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="ai-instructions">Extra instruction (optional)</Label>
              <Textarea
                id="ai-instructions"
                value={instructions}
                maxLength={FOLLOW_UP_INSTRUCTIONS_MAX}
                onChange={(event) => setInstructions(event.target.value)}
                placeholder="For example: mention we can start next month"
                className="min-h-16"
              />
              <p className="text-xs text-ink-muted">
                {instructions.length}/{FOLLOW_UP_INSTRUCTIONS_MAX}
              </p>
            </div>

            <Button type="button" onClick={() => void generate()} disabled={busy}>
              {generatingHere ? (
                <>
                  <Loader2 className="size-(--icon-md) animate-spin" aria-hidden="true" />
                  Generating…
                </>
              ) : (
                <>
                  <Sparkles className="size-(--icon-md)" aria-hidden="true" />
                  Generate
                </>
              )}
            </Button>

            {current.error !== null && <AiErrorMessage error={current.error} />}

            {draft && (
              <div className="space-y-4 border-t border-line pt-4">
                {channel === "EMAIL" ? (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="ai-subject">Subject</Label>
                      <Input
                        id="ai-subject"
                        value={current.subject}
                        onChange={(event) => patch("EMAIL", { subject: event.target.value, saved: false })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="ai-body">Body</Label>
                      <Textarea
                        id="ai-body"
                        value={current.body}
                        rows={12}
                        onChange={(event) => patch("EMAIL", { body: event.target.value, saved: false })}
                        className="min-h-56"
                      />
                    </div>
                  </>
                ) : (
                  <div className="space-y-2">
                    <Label htmlFor="ai-message">Message</Label>
                    <Textarea
                      id="ai-message"
                      value={current.body}
                      rows={8}
                      onChange={(event) => patch("WHATSAPP", { body: event.target.value, saved: false })}
                      className="min-h-40"
                    />
                  </div>
                )}
                <AiGeneratedNote />
                {draft.contextUsed.length > 0 && <p className="text-xs text-ink-muted">Based on: {draft.contextUsed.join(", ")}</p>}

                <div className="flex flex-wrap items-start gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => void copy()} disabled={busy}>
                    <Copy className="size-(--icon-md)" aria-hidden="true" />
                    Copy
                  </Button>

                  {channel === "EMAIL" ? (
                    to ? (
                      touch ? (
                        // Phones and tablets: straight to the device's own mail app, no chooser (D115).
                        <Button variant="outline" size="sm" asChild>
                          <a href={buildMailHref("mailto", to, emailSubject, emailBody)}>
                            <Mail className="size-(--icon-md)" aria-hidden="true" />
                            Open in mail
                          </a>
                        </Button>
                      ) : mailApp ? (
                        <span className="inline-flex items-center gap-1">
                          <Button variant="outline" size="sm" asChild>
                            <a href={buildMailHref(mailApp, to, emailSubject, emailBody)} {...mailLinkTargetProps(mailApp)}>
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
                      <span title={noEmailTitle}>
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
                        title={toPhone ? undefined : "No usable phone number on the record: WhatsApp will ask you to pick the contact"}
                      >
                        <MessageCircle className="size-(--icon-md)" aria-hidden="true" />
                        Open WhatsApp
                      </a>
                    </Button>
                  )}

                  <Button type="button" variant="outline" size="sm" onClick={() => void generate()} disabled={busy}>
                    <RefreshCw className={cn("size-(--icon-md)", generatingHere && "animate-spin")} aria-hidden="true" />
                    Regenerate
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void saveAsNote()}
                    disabled={busy || !canSaveNote || current.saved}
                    title={canSaveNote ? undefined : "You do not have permission to add notes"}
                  >
                    {saving ? (
                      <Loader2 className="size-(--icon-md) animate-spin" aria-hidden="true" />
                    ) : current.saved ? (
                      <Check className="size-(--icon-md)" aria-hidden="true" />
                    ) : (
                      <NotebookPen className="size-(--icon-md)" aria-hidden="true" />
                    )}
                    {current.saved ? "Saved" : "Save as note"}
                  </Button>
                </div>
                {channel === "EMAIL" && to && !touch && (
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
                            href={buildMailHref(app, to, emailSubject, emailBody)}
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
                {linkTooLong && (
                  <p className="text-xs text-ink-muted" role="note">
                    This draft is long for a mail link and may be cut off. Use Copy and paste it into your mail app instead.
                  </p>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
