import { z } from 'zod';
import { AI_RELAY_PATH, AI_RELAY_SECRET_MIN_LENGTH, cleanHandTypedSetting } from '@growspark/shared';
import { checkDatabaseSchemaConsistency, checkLocalDatabaseHost } from './lib/database-config-guards.js';

/**
 * Express's "trust proxy" setting accepts `false`, `true`, or a hop count
 * (number of proxies between the client and this process). We only ever
 * need "off" (direct connections, e.g. local dev) or a small hop count
 * (behind the Next.js rewrite proxy in front of this API), never the
 * string/subnet forms Express also supports — so the env var is just
 * "false" or a non-negative integer.
 */
const trustProxySchema = z
  .string()
  .default('false')
  .transform((value, ctx) => {
    if (value === 'false') return false as const;
    const hops = Number(value);
    if (!Number.isInteger(hops) || hops < 0) {
      ctx.addIssue({ code: 'custom', message: 'TRUST_PROXY must be "false" or a non-negative integer' });
      return z.NEVER;
    }
    return hops;
  });

/**
 * Plain "true"/"false" strings only — not z.coerce.boolean(), which coerces
 * via JS's `Boolean(value)` and would make the literal string "false" parse
 * as `true` (any non-empty string is truthy). That footgun matters
 * specifically here because this flag's whole purpose is to be exactly
 * "false" by default.
 */
const optionalBooleanFlagSchema = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    ctx.addIssue({ code: 'custom', message: 'must be "true" or "false"' });
    return z.NEVER;
  });

/**
 * A blank value ( copied from .env.example) means "not set":
 * the AI variables are all optional, and a missing key must never stop the API
 * from starting (AI endpoints then answer AI_DISABLED).
 */
const blankToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

/**
 * The Gemini and relay settings are typed by hand into Render's dashboard,
 * which keeps every character, unlike a .env file (Node's --env-file drops the
 * quotes and the spaces around a value). A space or quotes around the model
 * reach Gemini as part of the model id (HTTP 400 "unexpected model name
 * format"); quotes around the key make it "API key not valid" (D197). None of
 * these values ever contains either, so the outer spaces and one pair of
 * matching quotes are removed (shared with the web app's relay, D198). Blank
 * still means "not set".
 */
const handTypedValue = (value: unknown) => (typeof value === 'string' ? cleanHandTypedSetting(value) : value);

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * AI_RELAY_URL (D198): the web app's Gemini relay, e.g.
 * https://<web app>/ai-relay. The SDK appends /v1/models/<model>:generateContent.
 * The relay secret travels in a header, so plain http is refused except to
 * this machine (local testing).
 */
const aiRelayUrlSchema = z.string().transform((value, ctx) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: `AI_RELAY_URL must be a full URL, e.g. https://<web app>${AI_RELAY_PATH}` });
    return z.NEVER;
  }
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)))) {
    ctx.addIssue({ code: 'custom', message: 'AI_RELAY_URL must use https (plain http only for localhost)' });
    return z.NEVER;
  }
  if (url.search || url.hash || url.username || url.password) {
    ctx.addIssue({ code: 'custom', message: 'AI_RELAY_URL must not contain a query, a fragment or credentials' });
    return z.NEVER;
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith(AI_RELAY_PATH)) {
    ctx.addIssue({ code: 'custom', message: `AI_RELAY_URL must end with ${AI_RELAY_PATH}, e.g. https://<web app>${AI_RELAY_PATH}` });
    return z.NEVER;
  }
  return `${url.origin}${path}`;
});

/** AI_RELAY_SECRET (D198): sent as a header and compared by the relay, so visible ASCII only. */
const aiRelaySecretSchema = z
  .string()
  .min(AI_RELAY_SECRET_MIN_LENGTH, `AI_RELAY_SECRET must be at least ${AI_RELAY_SECRET_MIN_LENGTH} characters`)
  .regex(/^[\x21-\x7e]+$/, 'AI_RELAY_SECRET may only contain visible ASCII characters (no spaces)');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Distinct from NODE_ENV on purpose: staging legitimately runs with
    // NODE_ENV=production (D59 — that's what exempts the local-only database
    // host guard), so NODE_ENV alone cannot tell staging apart from the real
    // Render production deployment. No default — "missing" is deliberately
    // its own case, not silently treated as any particular environment; see
    // src/lib/sample-seed-guard.ts and docs/decisions.md D64.
    APP_ENV: z.enum(['local', 'staging', 'production']).optional(),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    // Unset in local dev/test (the adapter targets whatever the connection's
    // default schema is, unchanged). Set to "sales" in staging, matching
    // DATABASE_URL's own ?schema= param — see docs/decisions.md D58 and the
    // checkDatabaseSchemaConsistency guard below for why both must agree.
    DATABASE_SCHEMA: z.string().min(1).optional(),
    // pg.Pool's own default (10) in local dev, unchanged. Staging sets this
    // to 5 — Supabase's free tier has few connections available.
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
    // Unset in local dev (no TLS config passed to pg at all). A file path or
    // pasted PEM in staging verifies Supabase's certificate chain; see
    // src/lib/database-ssl.ts for the full behaviour and the insecure
    // DATABASE_SSL_REJECT_UNAUTHORIZED escape hatch.
    DATABASE_SSL_CA: z.string().min(1).optional(),
    DATABASE_SSL_REJECT_UNAUTHORIZED: optionalBooleanFlagSchema,
    ALLOWED_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      ),
    TRUST_PROXY: trustProxySchema,
    SESSION_TTL_DAYS: z.coerce.number().int().positive().default(7),
    // --- AI (D106-D113). All optional; see docs/decisions.md and the README's
    // "AI features" section. AI is off unless AI_ENABLED is exactly "true".
    AI_ENABLED: z.preprocess(blankToUndefined, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true'),
    AI_PROVIDER: z.preprocess(blankToUndefined, z.enum(['gemini', 'fake']).default('gemini')),
    GEMINI_API_KEY: z.preprocess(handTypedValue, z.string().trim().min(1).optional()),
    GEMINI_MODEL: z.preprocess(handTypedValue, z.string().trim().min(1).optional()),
    AI_TIMEOUT_MS: z.preprocess(blankToUndefined, z.coerce.number().int().positive().default(20000)),
    AI_USER_HOURLY_LIMIT: z.preprocess(blankToUndefined, z.coerce.number().int().positive().default(30)),
    AI_ORG_DAILY_LIMIT: z.preprocess(blankToUndefined, z.coerce.number().int().positive().default(400)),
    // D137: all AI calls of one organisation in the last 60 seconds (keeps us under Gemini's free 15 a minute).
    AI_ORG_MINUTE_LIMIT: z.preprocess(blankToUndefined, z.coerce.number().int().positive().default(12)),
    // D198: with both set, Gemini calls go through the web app's relay
    // (which holds the key); with neither, straight to Gemini as before.
    AI_RELAY_URL: z.preprocess(handTypedValue, aiRelayUrlSchema.optional()),
    AI_RELAY_SECRET: z.preprocess(handTypedValue, aiRelaySecretSchema.optional()),
  })
  .superRefine((value, ctx) => {
    // One without the other is a half-done relay setup: refuse to start with
    // a clear message rather than silently calling Gemini directly (D198).
    if ((value.AI_RELAY_URL === undefined) !== (value.AI_RELAY_SECRET === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [value.AI_RELAY_URL === undefined ? 'AI_RELAY_URL' : 'AI_RELAY_SECRET'],
        message: 'AI_RELAY_URL and AI_RELAY_SECRET must be set together, or both left unset',
      });
    }

    const schemaMismatch = checkDatabaseSchemaConsistency(value.DATABASE_URL, value.DATABASE_SCHEMA);
    if (schemaMismatch) {
      ctx.addIssue({ code: 'custom', path: ['DATABASE_SCHEMA'], message: schemaMismatch });
    }

    // Never applies to NODE_ENV=production (Render genuinely connects to
    // Supabase) or to the staging scripts (which load .env.staging.local
    // directly and never import this module at all).
    if (value.NODE_ENV !== 'production') {
      const nonLocalHost = checkLocalDatabaseHost(value.DATABASE_URL);
      if (nonLocalHost) {
        ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: nonLocalHost });
      }
    }
  });

/**
 * Exported separately from the process.exit-on-failure wrapper below so
 * tests can assert on validation behaviour (including the cross-field
 * guards above) without actually terminating the test process.
 */
export function parseEnv(raw: NodeJS.ProcessEnv) {
  return envSchema.safeParse(raw);
}

function loadEnv() {
  const result = parseEnv(process.env);
  if (!result.success) {
    console.error('Invalid environment configuration:');
    for (const issue of result.error.issues) {
      console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    }
    process.exit(1);
  }
  return result.data;
}

export const env = loadEnv();
