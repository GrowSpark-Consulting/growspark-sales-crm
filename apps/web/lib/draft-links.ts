/**
 * Links that open the user's OWN mail or WhatsApp app with a draft filled in
 * (D114). The CRM never sends anything: the user presses Send there.
 * Every value is URL-encoded; spaces are %20 (never "+"), which mail web apps read correctly.
 */

/** Where "Open in mail" opens the draft (D115). `mailto` = the computer's default mail app. */
export type MailApp = "gmail" | "outlook" | "mailto";
export const MAIL_APP_VALUES: readonly MailApp[] = ["gmail", "outlook", "mailto"];

/** One localStorage key, per browser. The sending mailbox is the user's choice, never guessed (D115). */
export const MAIL_PROVIDER_STORAGE_KEY = "growspark.mailProvider";

export function isMailApp(value: unknown): value is MailApp {
  return typeof value === "string" && (MAIL_APP_VALUES as readonly string[]).includes(value);
}

/** The saved choice, or null when there is none, it is unknown, or storage is unavailable / throws. */
export function readMailProvider(): MailApp | null {
  try {
    const value = window.localStorage.getItem(MAIL_PROVIDER_STORAGE_KEY);
    return isMailApp(value) ? value : null;
  } catch {
    return null;
  }
}

/** Saves the choice; returns false (and changes nothing) if storage is unavailable. */
export function writeMailProvider(app: MailApp): boolean {
  try {
    window.localStorage.setItem(MAIL_PROVIDER_STORAGE_KEY, app);
    return true;
  } catch {
    return false;
  }
}

/**
 * Phones and tablets: open `mailto:` directly so the device's own mail app
 * opens (D115). False when matchMedia is unavailable (tests, server render).
 */
export function isTouchDevice(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

/** Above this many characters some mail apps and browsers cut the link, so we suggest Copy. */
export const MAX_SAFE_LINK_LENGTH = 2000;

const enc = encodeURIComponent;

/** `mailto:` — the recipient's @ stays readable. */
export function buildMailtoHref(to: string, subject: string, body: string): string {
  const recipient = enc(to).replace(/%40/g, "@");
  return `mailto:${recipient}?subject=${enc(subject)}&body=${enc(body)}`;
}

/** Gmail compose in a browser tab. */
export function buildGmailHref(to: string, subject: string, body: string): string {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${enc(to)}&su=${enc(subject)}&body=${enc(body)}`;
}

/**
 * Outlook on the web compose deep link. Format used:
 * https://outlook.office.com/mail/deeplink/compose?to=...&subject=...&body=...
 * (No official Microsoft Learn page for it could be confirmed; it is the
 * widely used deep-link format. If Outlook ignores it, Copy still works.)
 */
export function buildOutlookHref(to: string, subject: string, body: string): string {
  return `https://outlook.office.com/mail/deeplink/compose?to=${enc(to)}&subject=${enc(subject)}&body=${enc(body)}`;
}

export function buildMailHref(app: MailApp, to: string, subject: string, body: string): string {
  if (app === "gmail") return buildGmailHref(to, subject, body);
  if (app === "outlook") return buildOutlookHref(to, subject, body);
  return buildMailtoHref(to, subject, body);
}

/** Gmail and Outlook open in a new tab; `mailto:` hands over to the mail app in place. */
export function mailLinkTargetProps(app: MailApp): { target?: "_blank"; rel?: string } {
  return app === "mailto" ? {} : { target: "_blank", rel: "noopener noreferrer" };
}

/**
 * WhatsApp click-to-chat. `phone` is digits only with country code (from the
 * API); with none, wa.me opens WhatsApp so the user picks the contact.
 */
export function buildWhatsAppHref(phone: string | null, message: string): string {
  return `https://wa.me/${phone ?? ""}?text=${enc(message)}`;
}
