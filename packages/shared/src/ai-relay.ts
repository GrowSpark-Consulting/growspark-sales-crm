/**
 * The Gemini relay contract between the API and the web app (D198).
 *
 * Gemini refuses requests from the API's own host region ("User location is
 * not supported for the API use"). With AI_RELAY_URL and AI_RELAY_SECRET set,
 * the API sends its Gemini requests to the web app's /ai-relay route instead.
 * The relay checks the secret, adds the Gemini key itself and forwards the
 * request from the web app's region. Both sides read these values from here,
 * so they cannot drift apart.
 */

/**
 * Where the relay lives in the web app. Deliberately not under /api: the web
 * app rewrites /api/* to the API, and that rewrite is checked before dynamic
 * routes such as this one.
 */
export const AI_RELAY_PATH = '/ai-relay';

/** The request header that carries the shared secret. */
export const AI_RELAY_SECRET_HEADER = 'x-ai-relay-secret';

/** The shortest secret either side accepts. */
export const AI_RELAY_SECRET_MIN_LENGTH = 32;

/** The only Gemini API version the relay forwards; the API pins its relayed requests to it. */
export const AI_RELAY_GEMINI_API_VERSION = 'v1';

/**
 * An AI setting typed by hand into a hosting dashboard (Render, Vercel), which
 * keeps every character, unlike a .env file (D197): the outer spaces and one
 * pair of matching quotes are removed. Nothing left means "not set".
 */
export function cleanHandTypedSetting(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  const quote = trimmed[0];
  const quoted = trimmed.length >= 2 && (quote === '"' || quote === "'") && trimmed.endsWith(quote);
  const cleaned = (quoted ? trimmed.slice(1, -1) : trimmed).trim();
  return cleaned === '' ? undefined : cleaned;
}
