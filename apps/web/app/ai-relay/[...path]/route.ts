import { refuseRelayMethod, relayGeminiRequest } from "@/lib/ai-relay";

/**
 * The Gemini relay for the API (D198); everything it does is in
 * lib/ai-relay.ts. It lives outside /api on purpose: next.config.ts rewrites
 * /api/* to the API, and that rewrite is checked before dynamic routes.
 * It runs on Node.js, the default; `export const runtime` is refused when
 * cacheComponents is on (next.config.ts), so it is not declared here.
 */

/**
 * Seconds one relayed call may run. Each call is a single Gemini request:
 * the API gives up after AI_TIMEOUT_MS (20 s by default) and the relay after
 * 55 s (UPSTREAM_TIMEOUT_MS), so 60 s covers the longest one. 60 s is also
 * within every Vercel plan's limit.
 */
export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return relayGeminiRequest(request, (await params).path);
}

// Every other method is refused like a request without the secret (401).
export const GET = refuseRelayMethod;
export const HEAD = refuseRelayMethod;
export const PUT = refuseRelayMethod;
export const PATCH = refuseRelayMethod;
export const DELETE = refuseRelayMethod;
export const OPTIONS = refuseRelayMethod;
