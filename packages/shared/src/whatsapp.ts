import { isValidPhoneNumber, matchCountryCallingCode } from './phone.js';

/** The country code the app assumes for a bare 10-digit number (India, D99). */
const DEFAULT_COUNTRY_DIGITS = '91';

/**
 * The digits-only international form WhatsApp's `wa.me` links need
 * ("919876543210": country code + national number, no "+", spaces or dashes).
 *
 * - Everything that is not a digit is dropped.
 * - A bare 10-digit number is an Indian number and gets the 91 prefix
 *   (it must be a valid Indian number: not starting with 0).
 * - A longer number is kept only when it starts with a country code from our
 *   table and the rest has a plausible length for that country.
 * - Anything else (too short, a leading 0 or 00, an unknown country, too
 *   long, no digits) returns null: we never guess at a number.
 */
export function toWhatsAppNumber(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (!digits || digits.startsWith('0')) return null;

  // A leading "+" means the number already carries its country code, so a
  // truncated "+91 98765 432" must not be mistaken for a bare 10-digit number.
  const hasCountryCode = value.trim().startsWith('+');
  if (digits.length === 10 && !hasCountryCode) {
    return isValidPhoneNumber(`+${DEFAULT_COUNTRY_DIGITS}`, digits) ? `${DEFAULT_COUNTRY_DIGITS}${digits}` : null;
  }

  const country = matchCountryCallingCode(`+${digits}`);
  if (!country) return null;
  const national = digits.slice(country.code.length - 1);
  return isValidPhoneNumber(country.code, national) ? digits : null;
}
