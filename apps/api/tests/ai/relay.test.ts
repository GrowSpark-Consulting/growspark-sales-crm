import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AI_RELAY_SECRET_HEADER } from '@growspark/shared';
import { parseEnv } from '../../src/env.js';
import { isAiAvailable, setAiConfigOverride, type AiConfig } from '../../src/modules/ai/config.js';
import { AiError } from '../../src/modules/ai/errors.js';
import { getAiProvider } from '../../src/modules/ai/provider/index.js';
import { geminiClientOptions, RELAY_PLACEHOLDER_KEY } from '../../src/modules/ai/provider/gemini.js';
import { logger } from '../../src/logger.js';

/**
 * The Gemini relay (D198): env validation, when AI counts as available, and
 * which way the real SDK sends a request (straight to Gemini, or to the web
 * app's relay with the secret and without the key). Requests are caught by a
 * fetch spy: no network.
 */

const base = { DATABASE_URL: 'postgresql://u:p@127.0.0.1:5433/crm_test' };
const SECRET = 'relay-secret-for-tests-0123456789abcdef';
const REAL_KEY = 'AIzaTHIS-KEY-MUST-NEVER-GO-TO-THE-RELAY';
const RELAY_URL = 'https://web.example/ai-relay';

afterEach(() => {
  setAiConfigOverride(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('AI_RELAY_URL and AI_RELAY_SECRET (env)', () => {
  const parsed = (vars: Record<string, string>) => parseEnv({ ...base, ...vars });

  it('are optional: unset or blank means no relay', () => {
    for (const vars of [{}, { AI_RELAY_URL: '', AI_RELAY_SECRET: '' }, { AI_RELAY_URL: '  ', AI_RELAY_SECRET: '""' }]) {
      const result = parsed(vars);
      expect(result.success, JSON.stringify(vars)).toBe(true);
      if (!result.success) return;
      expect(result.data.AI_RELAY_URL).toBeUndefined();
      expect(result.data.AI_RELAY_SECRET).toBeUndefined();
    }
  });

  it('reads both, cleaning what a dashboard keeps (spaces, quotes, a trailing slash)', () => {
    const result = parsed({ AI_RELAY_URL: ` "${RELAY_URL}/" `, AI_RELAY_SECRET: ` '${SECRET}' ` });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.AI_RELAY_URL).toBe(RELAY_URL);
    expect(result.data.AI_RELAY_SECRET).toBe(SECRET);
  });

  it('allows plain http only to this machine', () => {
    expect(parsed({ AI_RELAY_URL: 'http://localhost:3100/ai-relay', AI_RELAY_SECRET: SECRET }).success).toBe(true);
    expect(parsed({ AI_RELAY_URL: 'http://127.0.0.1:3100/ai-relay', AI_RELAY_SECRET: SECRET }).success).toBe(true);
    expect(parsed({ AI_RELAY_URL: 'http://web.example/ai-relay', AI_RELAY_SECRET: SECRET }).success).toBe(false);
  });

  it('refuses a URL that is not the relay: not a URL, a query, credentials, another path', () => {
    for (const url of ['web.example/ai-relay', `${RELAY_URL}?x=1`, `${RELAY_URL}#x`, 'https://u:p@web.example/ai-relay', 'https://web.example', 'https://web.example/api/ai-relay/x']) {
      expect(parsed({ AI_RELAY_URL: url, AI_RELAY_SECRET: SECRET }).success, url).toBe(false);
    }
  });

  it('refuses a short secret or one with spaces', () => {
    expect(parsed({ AI_RELAY_URL: RELAY_URL, AI_RELAY_SECRET: 'x'.repeat(31) }).success).toBe(false);
    expect(parsed({ AI_RELAY_URL: RELAY_URL, AI_RELAY_SECRET: `${'x'.repeat(20)} ${'y'.repeat(20)}` }).success).toBe(false);
    expect(parsed({ AI_RELAY_URL: RELAY_URL, AI_RELAY_SECRET: 'x'.repeat(32) }).success).toBe(true);
  });

  it('refuses one without the other, naming the missing one', () => {
    const onlyUrl = parsed({ AI_RELAY_URL: RELAY_URL });
    expect(onlyUrl.success).toBe(false);
    if (!onlyUrl.success) expect(onlyUrl.error.issues.map((issue) => issue.path.join('.'))).toContain('AI_RELAY_SECRET');
    const onlySecret = parsed({ AI_RELAY_SECRET: SECRET });
    expect(onlySecret.success).toBe(false);
    if (!onlySecret.success) expect(onlySecret.error.issues.map((issue) => issue.path.join('.'))).toContain('AI_RELAY_URL');
  });
});

describe('isAiAvailable with the relay', () => {
  const config = (overrides: Partial<AiConfig>): AiConfig => ({
    enabled: true,
    provider: 'gemini',
    apiKey: undefined,
    model: 'm',
    timeoutMs: 1000,
    userHourlyLimit: 30,
    orgDailyLimit: 400,
    orgMinuteLimit: 12,
    ...overrides,
  });

  it('needs the model, and the key OR the relay (the key then lives on the web app)', () => {
    expect(isAiAvailable(config({}))).toBe(false);
    expect(isAiAvailable(config({ relayUrl: RELAY_URL, relaySecret: SECRET }))).toBe(true);
    expect(isAiAvailable(config({ relayUrl: RELAY_URL }))).toBe(false);
    expect(isAiAvailable(config({ relaySecret: SECRET }))).toBe(false);
    expect(isAiAvailable(config({ relayUrl: RELAY_URL, relaySecret: SECRET, model: undefined }))).toBe(false);
    expect(isAiAvailable(config({ apiKey: 'k' }))).toBe(true);
  });
});

describe('geminiClientOptions', () => {
  it('direct: the key only, exactly as before the relay', () => {
    expect(geminiClientOptions('k', null)).toEqual({ apiKey: 'k' });
  });

  it('direct without a key fails closed instead of letting the SDK pick credentials', () => {
    expect(() => geminiClientOptions(undefined, null)).toThrow(AiError);
  });

  it('relay: its URL, the secret header, a placeholder key, the version and Gemini API pinned; never the real key', () => {
    const options = geminiClientOptions(REAL_KEY, { url: RELAY_URL, secret: SECRET });
    expect(options).toEqual({
      apiKey: RELAY_PLACEHOLDER_KEY,
      vertexai: false,
      httpOptions: { baseUrl: RELAY_URL, apiVersion: 'v1', headers: { [AI_RELAY_SECRET_HEADER]: SECRET } },
    });
    expect(JSON.stringify(options)).not.toContain(REAL_KEY);
  });
});

/** What the SDK actually sent, read from the fetch spy. */
async function sent(fetchSpy: ReturnType<typeof vi.spyOn>) {
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  const [input, init] = fetchSpy.mock.calls[0] as [string | URL | Request, RequestInit | undefined];
  const request = new Request(input, init);
  return { url: request.url, method: request.method, headers: request.headers, body: await request.text() };
}

const GEMINI_OK = {
  candidates: [{ content: { role: 'model', parts: [{ text: '{"subject":"Hello","body":"Hi there"}' }] } }],
  usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 },
};
const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=UTF-8' } });
const draftSchema = z.object({ subject: z.string(), body: z.string() });
const draft = { system: 'SYSTEM-TEXT', prompt: 'PROMPT-TEXT', schema: draftSchema };

describe('getAiProvider: the real SDK goes straight to Gemini, or through the relay (no network)', () => {
  it('without the relay: straight to Gemini with the key, and no relay header', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(200, GEMINI_OK));
    setAiConfigOverride({ provider: 'gemini', apiKey: REAL_KEY, model: 'gemini-direct-test', relayUrl: undefined, relaySecret: undefined });

    const result = await (await getAiProvider()).generateJson(draft);

    expect(result.data).toEqual({ subject: 'Hello', body: 'Hi there' });
    const request = await sent(fetchSpy);
    expect(request.url).toBe('https://generativelanguage.googleapis.com/v1/models/gemini-direct-test:generateContent');
    expect(request.headers.get('x-goog-api-key')).toBe(REAL_KEY);
    expect(request.headers.get(AI_RELAY_SECRET_HEADER)).toBeNull();
  });

  it('with the relay: to the relay with the secret and the placeholder, never the real key', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(200, GEMINI_OK));
    setAiConfigOverride({ provider: 'gemini', apiKey: REAL_KEY, model: 'gemini-relay-test', relayUrl: RELAY_URL, relaySecret: SECRET });

    const result = await (await getAiProvider()).generateJson(draft);

    expect(result.data).toEqual({ subject: 'Hello', body: 'Hi there' });
    const request = await sent(fetchSpy);
    expect(request.method).toBe('POST');
    expect(request.url).toBe(`${RELAY_URL}/v1/models/gemini-relay-test:generateContent`);
    expect(request.headers.get(AI_RELAY_SECRET_HEADER)).toBe(SECRET);
    expect(request.headers.get('x-goog-api-key')).toBe(RELAY_PLACEHOLDER_KEY);
    expect(request.body).toContain('PROMPT-TEXT');
    const everything = `${request.url} ${JSON.stringify([...request.headers.entries()])} ${request.body}`;
    expect(everything).not.toContain(REAL_KEY);
  });

  it('with the relay the API needs no key at all', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(200, GEMINI_OK));
    setAiConfigOverride({ provider: 'gemini', apiKey: undefined, model: 'gemini-relay-nokey', relayUrl: RELAY_URL, relaySecret: SECRET });

    await (await getAiProvider()).generateJson(draft);

    expect((await sent(fetchSpy)).url).toBe(`${RELAY_URL}/v1/models/gemini-relay-nokey:generateContent`);
  });

  it("the SDK's own environment variables cannot move relayed calls elsewhere", async () => {
    vi.stubEnv('GOOGLE_GENAI_USE_VERTEXAI', 'true');
    vi.stubEnv('GOOGLE_GENAI_API_VERSION', 'v1beta');
    vi.stubEnv('GOOGLE_GEMINI_BASE_URL', 'https://elsewhere.example');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(200, GEMINI_OK));
    setAiConfigOverride({ provider: 'gemini', apiKey: undefined, model: 'gemini-relay-pinned', relayUrl: RELAY_URL, relaySecret: SECRET });

    await (await getAiProvider()).generateJson(draft);

    expect((await sent(fetchSpy)).url).toBe(`${RELAY_URL}/v1/models/gemini-relay-pinned:generateContent`);
  });

  it("Gemini's refusal comes back through the relay unchanged: AI_PROVIDER_ERROR, and the warn line says it went via the relay", async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const location = { error: { code: 400, message: 'User location is not supported for the API use.', status: 'FAILED_PRECONDITION' } };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse(400, location));
    setAiConfigOverride({ provider: 'gemini', apiKey: undefined, model: 'gemini-relay-400', relayUrl: RELAY_URL, relaySecret: SECRET });

    const err = await (await getAiProvider()).generateJson(draft).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).code).toBe('AI_PROVIDER_ERROR');
    expect((err as AiError).providerStatus).toBe(400);
    const geminiWarnings = warn.mock.calls.filter((call) => call[1] === 'gemini request failed');
    expect(geminiWarnings).toHaveLength(1);
    expect(geminiWarnings[0]![0]).toEqual({
      provider: 'gemini',
      via: 'relay',
      model: 'gemini-relay-400',
      gemini: { name: 'ApiError', httpStatus: 400, status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' },
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET);
  });
});
