import {
  AI_ASSISTANT_NAME,
  CUSTOMER_MESSAGE_MAX,
  DEFAULT_DRAFT_LANGUAGE,
  toDraftLanguage,
  type ContactRedaction,
  type CustomerTone,
  type DraftLanguage,
  type DraftMode,
  type EmailTemplatePurpose,
  type FollowUpChannel,
  type FollowUpPurpose,
  type FollowUpRecordType,
  type FollowUpTone,
  type NextFollowUp,
  type QuickEdit,
} from "@growspark/shared";

/**
 * Every word the "Draft with <name>" panel shows (D175), plus its small pure
 * helpers. No React here, so each rule is unit-tested on its own. The
 * assistant's name always comes from AI_ASSISTANT_NAME (D147).
 */

export const DRAFT_COPY = {
  title: `Draft with ${AI_ASSISTANT_NAME}`,
  button: `Draft with ${AI_ASSISTANT_NAME}`,
  close: "Close",
  modeLabel: "What to write",
  channelLabel: "Channel",
  purposeLabel: "Purpose",
  toneLabel: "Tone",
  languageLabel: "Language",
  contextUsed: "Context used",
  contextNote: "Contact details are never shown here or sent to AI.",
  instructionLabel: "Anything to include? (optional)",
  instructionPlaceholder: "For example: mention we can start next month",
  instructionUsed: "Instruction used:",
  emptyNew: `${AI_ASSISTANT_NAME} writes a first draft from this record's details. You review and edit it; nothing is sent from the CRM.`,
  emptyReply: `Paste the customer's message and ${AI_ASSISTANT_NAME} drafts a reply. Contact details are removed before ${AI_ASSISTANT_NAME} reads it.`,
  generate: "Generate draft",
  shortcutHint: (mac: boolean) => (mac ? "⌘ Enter" : "Ctrl+Enter"),
  pasteLabel: "Customer's message",
  pastePlaceholder: "Paste the customer's message here",
  clear: "Clear",
  editMessage: "Edit message",
  pasteNeeded: "Paste the customer's message first.",
  customerSaid: "Customer",
  replyDraft: "Your reply",
  subjectLabel: "Subject",
  subjectVariants: "Subject suggestions",
  bodyLabel: "Message",
  bodyLabelEmail: "Body",
  draftReady: "Draft ready",
  quickEdits: "Quick edits",
  customEditLabel: "Change it to…",
  customEditPlaceholder: "Change it to…",
  customEditApply: "Apply change",
  copy: "Copy",
  copied: "Copied",
  regenerate: "Regenerate",
  saveTemplate: "Save as template",
  templateNameLabel: "Template name",
  templateSave: "Save template",
  templateSaved: "Saved as a template.",
  templates: "Templates",
  templatesEmpty: "No saved templates yet. Use Save as template under a draft you like.",
  templateApply: (name: string) => `Use template ${name}`,
  templateRename: (name: string) => `Rename ${name}`,
  templateDelete: (name: string) => `Delete ${name}`,
  templateDeleteConfirm: "Delete",
  templateRenameSave: "Save name",
  logActivity: "Log as activity",
  logged: "Logged",
  logTitleLabel: "Activity title",
  logExplain: (recordType: FollowUpRecordType) =>
    `Adds a note with this message to the ${recordType}'s timeline. Do it once you have sent it.`,
  logConfirm: "Log activity",
  loggedToast: "Logged on this record's timeline.",
  sentItHint: "Sent it? Log it so the team can see.",
  cancel: "Cancel",
  nextFollowUp: "Next follow-up",
  createTask: "Create task",
  taskCreated: (day: string) => `Task added for ${day}`,
  noPermissionActivity: "You do not have permission to add activities",
  noEmail: "This record has no email address to send to",
  addRecipient: "Add the recipient in your mail app",
  linkTooLong: "This draft is long for a mail link and may be cut off. Use Copy and paste it into your mail app instead.",
  understood: `${AI_ASSISTANT_NAME} understood`,
} as const;

export const MODE_OPTIONS: readonly { value: DraftMode; label: string }[] = [
  { value: "NEW", label: "New follow-up" },
  { value: "REPLY", label: "Reply to customer" },
];

export const PURPOSE_OPTIONS: readonly { value: FollowUpPurpose; label: string; dealOnly?: true }[] = [
  { value: "FIRST_REPLY", label: "First reply to an enquiry" },
  { value: "FOLLOW_UP", label: "Follow-up (no response yet)" },
  { value: "MEETING_FOLLOW_UP", label: "After a call or meeting" },
  { value: "PROPOSAL_FOLLOW_UP", label: "After a quotation", dealOnly: true },
];

export function purposesFor(recordType: FollowUpRecordType) {
  return PURPOSE_OPTIONS.filter((option) => !option.dealOnly || recordType === "deal");
}

export const TONE_OPTIONS: readonly { value: FollowUpTone; label: string }[] = [
  { value: "PROFESSIONAL", label: "Professional" },
  { value: "FRIENDLY", label: "Friendly" },
];

/** The suggested tone per channel; the user can change it (D114). */
export const DEFAULT_TONE: Record<FollowUpChannel, FollowUpTone> = { EMAIL: "PROFESSIONAL", WHATSAPP: "FRIENDLY" };

/** English, Tamil and Hindi (D169), each with its own script beside it. */
export const LANGUAGE_OPTIONS: readonly { value: DraftLanguage; label: string }[] = [
  { value: "ENGLISH", label: "English" },
  { value: "TAMIL", label: "Tamil · தமிழ்" },
  { value: "HINDI", label: "Hindi · हिन्दी" },
];

export const QUICK_EDIT_OPTIONS: readonly { value: Exclude<QuickEdit, "CUSTOM">; label: string }[] = [
  { value: "SHORTER", label: "Shorter" },
  { value: "MORE_FORMAL", label: "More formal" },
  { value: "FRIENDLIER", label: "Friendlier" },
  { value: "ADD_URGENCY", label: "Add urgency" },
];

export const CUSTOMER_TONE_LABELS: Record<CustomerTone, string> = {
  POSITIVE: "Positive",
  NEUTRAL: "Neutral",
  CONCERNED: "Concerned",
};

// --- Remembered choices (localStorage, every access in try/catch) ------------------

export const CHANNEL_STORAGE_KEY = "growspark.ai.draftChannel";
export const LANGUAGE_STORAGE_KEY = "growspark.ai.draftLanguage";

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

export function readDraftChannel(): FollowUpChannel | null {
  const stored = readStored(CHANNEL_STORAGE_KEY);
  return stored === "EMAIL" || stored === "WHATSAPP" ? stored : null;
}
export const writeDraftChannel = (channel: FollowUpChannel) => writeStored(CHANNEL_STORAGE_KEY, channel);

/** The last language chosen in this browser; anything missing, unknown or unreadable is English. */
export function readDraftLanguage(): DraftLanguage {
  const stored = readStored(LANGUAGE_STORAGE_KEY);
  return stored === null ? DEFAULT_DRAFT_LANGUAGE : toDraftLanguage(stored);
}
export const writeDraftLanguage = (language: DraftLanguage) => writeStored(LANGUAGE_STORAGE_KEY, language);

// --- Small helpers --------------------------------------------------------------------

/** The header's second line: "Meera Iyer · Iyer Textiles", or the deal and its contact. */
export function draftSubtitle(
  recordType: FollowUpRecordType,
  record: { name: string; companyName: string | null; contactName: string | null } | null | undefined,
): string {
  if (!record) return recordType === "lead" ? "Lead" : "Deal";
  const other = recordType === "deal" ? (record.contactName ?? record.companyName) : record.companyName;
  return other ? `${record.name} · ${other}` : record.name;
}

/** Ctrl+Enter (Cmd+Enter on a Mac) generates. */
export function isGenerateShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  return event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** What will be taken out of a pasted message before it is sent, or null when nothing will. */
export function redactionNotice(redaction: Pick<ContactRedaction, "emails" | "phones">): string | null {
  const parts = [
    redaction.emails > 0 ? plural(redaction.emails, "email address", "email addresses") : null,
    redaction.phones > 0 ? plural(redaction.phones, "phone number", "phone numbers") : null,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(" and ")} will be removed before ${AI_ASSISTANT_NAME} reads it.` : null;
}

export function characterCount(length: number): string {
  return `${length.toLocaleString("en-IN")}/${CUSTOMER_MESSAGE_MAX.toLocaleString("en-IN")}`;
}

/** The title of the note "Log as activity" adds (editable before it is saved). */
export function logTitle(channel: FollowUpChannel, mode: DraftMode, subject: string): string {
  if (channel === "WHATSAPP") return mode === "REPLY" ? "WhatsApp reply sent" : "WhatsApp message sent";
  const trimmed = subject.trim();
  const head = mode === "REPLY" ? "Reply sent" : "Email sent";
  return trimmed ? `${head}: ${trimmed}` : head;
}

/** A template's purpose: the follow-up purpose, or REPLY for a reply. */
export function templatePurpose(mode: DraftMode, purpose: FollowUpPurpose): EmailTemplatePurpose {
  return mode === "REPLY" ? "REPLY" : purpose;
}

/** A short default name for "Save as template". */
export function defaultTemplateName(subject: string, body: string): string {
  const source = subject.trim() || body.trim().split(/\s+/).slice(0, 6).join(" ");
  return source.slice(0, 80);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 2026-12-04 -> "Fri, 4 Dec". Calendar arithmetic only, so it never shifts with the browser's time zone. */
export function shortDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[parsed.getUTCDay()]}, ${parsed.getUTCDate()} ${MONTHS[parsed.getUTCMonth()]}`;
}

/** "in 2 working days" plus why, from the API's reason code (D174). */
export function nextFollowUpText(next: Pick<NextFollowUp, "workingDays" | "basis">): string {
  const gap = `in ${plural(next.workingDays, "working day", "working days")}`;
  switch (next.basis) {
    case "HOT_LEAD":
      return `${gap}, a little sooner because this lead is hot`;
    case "COLD_LEAD":
      return `${gap}, a little later because this lead is cold`;
    case "QUOTATION_EXPIRY":
      return `${gap}, before the quotation expires`;
    default:
      return gap;
  }
}

/** The task "Create task" adds. */
export function taskSubject(recordType: FollowUpRecordType, recordName: string | null | undefined): string {
  const name = recordName?.trim();
  if (!name) return recordType === "lead" ? "Follow up with this lead" : "Follow up on this deal";
  return recordType === "lead" ? `Follow up with ${name}` : `Follow up: ${name}`;
}
