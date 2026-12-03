/**
 * Contact-detail redaction (D110, D170): removes email addresses and
 * phone-number-shaped text before anything reaches an AI model. One rule,
 * shared by the API (lead scoring, drafting) and the web app (which strips a
 * pasted customer message before it is even sent, and says what it removed).
 */

export const EMAIL_PLACEHOLDER = '[email]';
export const PHONE_PLACEHOLDER = '[phone]';

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** Anything that looks like a phone number: 7+ digits, allowing spaces, dots, dashes, brackets and a leading +. */
const PHONE_PATTERN = /\+?\d[\d\s().-]{5,}\d/g;
/** Dates such as 2026-12-01 or 01.12.2026 are not phone numbers. */
const DATE_PATTERN = /^(\d{4}[-.]\d{1,2}[-.]\d{1,2}|\d{1,2}[-.]\d{1,2}[-.]\d{2,4})$/;
/** Fewer digits than this is a quantity, a price or a code, not a phone number. */
const PHONE_MIN_DIGITS = 7;

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface ContactRedaction {
  text: string;
  /** How many email addresses were replaced with [email]. */
  emails: number;
  /** How many phone numbers were replaced with [phone]. */
  phones: number;
}

export interface ContactRedactionOptions {
  /** The person's own email, removed wherever it appears (also inside longer text). */
  email?: string | null | undefined;
  /** The person's own phone; its digits and its last 10 digits are removed on their own too. */
  phone?: string | null | undefined;
  /**
   * Exact values never to remove: the organisation's own public email and
   * phone, which the model already sees in the context (D108), so a revised
   * draft keeps its signature.
   */
  keep?: (string | null | undefined)[];
}

/**
 * Replaces every email address with [email] and every phone-number-shaped
 * run of 7+ digits (not a date) with [phone]. Names, amounts written with
 * separators (2,50,000), short numbers and dates are left alone.
 */
export function redactContactDetails(text: string, options: ContactRedactionOptions = {}): ContactRedaction {
  let emails = 0;
  let phones = 0;
  // Values to keep are parked behind private-use markers (no digits, no @) and put back at the end.
  const kept = (options.keep ?? []).map((value) => value?.trim() ?? '').filter((value) => value.length > 0);
  let result = text;
  kept.forEach((value, index) => {
    result = result.split(value).join(`${String.fromCharCode(65 + index)}`);
  });

  result = result.replace(EMAIL_PATTERN, () => {
    emails += 1;
    return EMAIL_PLACEHOLDER;
  });
  if (options.email) {
    result = result.replace(new RegExp(escapeRegExp(options.email), 'gi'), () => {
      emails += 1;
      return EMAIL_PLACEHOLDER;
    });
  }
  result = result.replace(PHONE_PATTERN, (match) => {
    if (DATE_PATTERN.test(match.trim()) || match.replace(/\D/g, '').length < PHONE_MIN_DIGITS) return match;
    phones += 1;
    return PHONE_PLACEHOLDER;
  });
  if (options.phone) {
    const digits = options.phone.replace(/\D/g, '');
    // The national part of the number on its own, e.g. 9876543210 out of +919876543210.
    for (const candidate of [digits, digits.slice(-10)]) {
      if (candidate.length < PHONE_MIN_DIGITS) continue;
      result = result.replace(new RegExp(escapeRegExp(candidate), 'g'), () => {
        phones += 1;
        return PHONE_PLACEHOLDER;
      });
    }
  }

  kept.forEach((value, index) => {
    result = result.split(`${String.fromCharCode(65 + index)}`).join(value);
  });
  return { text: result, emails, phones };
}
