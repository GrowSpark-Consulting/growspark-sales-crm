import { createHash, timingSafeEqual } from "node:crypto";
import {
  AI_RELAY_GEMINI_API_VERSION,
  AI_RELAY_SECRET_HEADER,
  AI_RELAY_SECRET_MIN_LENGTH,
  cleanHandTypedSetting,
} from "@growspark/shared";

/**
 * The Gemini relay (D198), served at app/ai-relay/[...path]/route.ts.
 *
 * Gemini refuses requests from the API's host region ("User location is not
 * supported for the API use"). With AI_RELAY_URL and AI_RELAY_SECRET set, the
 * API sends its generateContent requests here instead; this forwards them to
 * Gemini from the web app's region and returns Gemini's answer unchanged.
 *
 * Not an open proxy:
 * - every request needs the shared secret (AI_RELAY_SECRET, checked in
 *   constant time); anything else gets 401, as does every method but POST;
 * - the only request forwarded is generateContent for the model in
 *   GEMINI_MODEL, and Gemini's URL is built from constants and this app's
 *   own settings, never from the request;
 * - the Gemini key (GEMINI_API_KEY) is added here, so the API never sends it.
 *
 * Never logs the key, the secret, or anything from a request or response body.
 */

/** Where relayed requests go. */
export const GEMINI_ORIGIN = "https://generativelanguage.googleapis.com";

/**
 * How long the relay waits for Gemini: under the route's maxDuration (60 s),
 * so the relay answers with a 504 before the platform cuts it off. The API
 * gives up on each call much earlier (AI_TIMEOUT_MS, 20 s by default).
 */
export const UPSTREAM_TIMEOUT_MS = 55_000;

/** A Gemini model id, as this app's GEMINI_MODEL setting must look. */
const MODEL_ID = /^[a-z0-9][a-z0-9.-]*$/i;

interface RelaySettings {
  secret: string | undefined;
  apiKey: string | undefined;
  model: string | undefined;
}

/** Read on every request: a changed setting needs only a redeploy, and tests can set them per case. */
function readSettings(): RelaySettings {
  return {
    secret: cleanHandTypedSetting(process.env.AI_RELAY_SECRET),
    apiKey: cleanHandTypedSetting(process.env.GEMINI_API_KEY),
    model: cleanHandTypedSetting(process.env.GEMINI_MODEL)?.replace(/^models\//, ""),
  };
}

const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest();

/**
 * Checks the shared secret in constant time. Both values are hashed first,
 * so the comparison takes the same time whatever their lengths. A missing or
 * too short configured secret matches nothing: the relay fails closed.
 */
export function relaySecretMatches(provided: string | null, configured: string | undefined): boolean {
  if (!configured || configured.length < AI_RELAY_SECRET_MIN_LENGTH || provided === null) return false;
  return timingSafeEqual(sha256(provided), sha256(configured));
}

/**
 * The only request the relay forwards: `<version>/models/<model>:generateContent`
 * for the configured model and the pinned API version. Returns Gemini's URL
 * for it, or null for any other path.
 */
export function upstreamUrlFor(path: readonly string[], model: string): string | null {
  const action = `${model}:generateContent`;
  const allowed =
    path.length === 3 && path[0] === AI_RELAY_GEMINI_API_VERSION && path[1] === "models" && path[2] === action;
  return allowed ? `${GEMINI_ORIGIN}/${AI_RELAY_GEMINI_API_VERSION}/models/${action}` : null;
}

/** An error in Gemini's own shape, so the API's failure log reads it like one of Gemini's (D197). */
function relayError(httpStatus: number, status: string, message: string): Response {
  return Response.json(
    { error: { code: httpStatus, message: `AI relay: ${message}`, status } },
    { status: httpStatus, headers: { "cache-control": "no-store" } },
  );
}

/** One line per refusal or failure: what happened and the status, nothing else. */
function logRelay(event: string, httpStatus: number): void {
  console.warn(`[ai-relay] ${event} (${httpStatus})`);
}

const unauthorized = () => relayError(401, "UNAUTHENTICATED", "missing or wrong relay secret.");

/** Every method but POST: refused the same way as a request without the secret. */
export function refuseRelayMethod(): Response {
  logRelay("refused: method not allowed", 401);
  return unauthorized();
}

/** POST: check the secret, the settings and the path, then forward to Gemini and return its answer unchanged. */
export async function relayGeminiRequest(request: Request, path: readonly string[]): Promise<Response> {
  const settings = readSettings();
  if (!relaySecretMatches(request.headers.get(AI_RELAY_SECRET_HEADER), settings.secret)) {
    const configured = Boolean(settings.secret && settings.secret.length >= AI_RELAY_SECRET_MIN_LENGTH);
    logRelay(configured ? "refused: missing or wrong relay secret" : "refused: AI_RELAY_SECRET is not set here, or too short", 401);
    return unauthorized();
  }
  if (!settings.apiKey || !settings.model || !MODEL_ID.test(settings.model)) {
    logRelay("not configured: GEMINI_API_KEY and GEMINI_MODEL must be set on the web app", 500);
    return relayError(500, "FAILED_PRECONDITION", "GEMINI_API_KEY and GEMINI_MODEL must be set on the web app.");
  }
  const upstreamUrl = upstreamUrlFor(path, settings.model);
  if (!upstreamUrl) {
    logRelay("refused: only generateContent for the configured model is relayed", 404);
    return relayError(
      404,
      "NOT_FOUND",
      `only ${AI_RELAY_GEMINI_API_VERSION}/models/${settings.model}:generateContent is relayed; GEMINI_MODEL must be the same on the API and the web app.`,
    );
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": settings.apiKey },
      body: await request.arrayBuffer(),
      // Stop when the API hangs up, and in any case before maxDuration.
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]),
      cache: "no-store",
    });
  } catch (err) {
    const timedOut = (err as { name?: unknown } | null)?.name === "TimeoutError";
    logRelay(timedOut ? "Gemini did not answer in time" : "could not reach Gemini", timedOut ? 504 : 502);
    return timedOut
      ? relayError(504, "DEADLINE_EXCEEDED", "Gemini did not answer in time.")
      : relayError(502, "UNAVAILABLE", "could not reach Gemini.");
  }
  if (!upstream.ok) logRelay("Gemini answered with an error", upstream.status);
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "application/json; charset=UTF-8",
      "cache-control": "no-store",
    },
  });
}
