import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeminiProvider, geminiErrorDetails, type GeminiClientLike } from '../../src/modules/ai/provider/gemini.js';
import { AiError } from '../../src/modules/ai/errors.js';
import { logger } from '../../src/logger.js';

/**
 * A failed Gemini call logs Gemini's own error status and message at warn
 * level, so a 400 can be diagnosed from the logs. Never the request, the
 * prompt or the key.
 */

type GenerateContent = GeminiClientLike['models']['generateContent'];

/** What @google/genai throws for a non-2xx response: HTTP status in `status`, the JSON body as `message`. */
function sdkApiError(httpStatus: number, body: unknown): Error {
  const err = new Error(JSON.stringify(body));
  err.name = 'ApiError';
  return Object.assign(err, { status: httpStatus });
}

const BAD_REQUEST = sdkApiError(400, {
  error: { code: 400, message: 'Invalid JSON payload received. Unknown name "foo" at \'tools[0]\'.', status: 'INVALID_ARGUMENT' },
});

afterEach(() => vi.restoreAllMocks());

describe('geminiErrorDetails', () => {
  it("reads Gemini's error.status and error.message out of the SDK's ApiError", () => {
    expect(geminiErrorDetails(BAD_REQUEST)).toEqual({
      name: 'ApiError',
      httpStatus: 400,
      status: 'INVALID_ARGUMENT',
      message: 'Invalid JSON payload received. Unknown name "foo" at \'tools[0]\'.',
    });
  });

  it('keeps a plain (non-JSON) message, such as a network failure', () => {
    expect(geminiErrorDetails(new TypeError('fetch failed'))).toEqual({ name: 'TypeError', message: 'fetch failed' });
  });

  it('removes anything shaped like an API key and caps the length', () => {
    const key = `AIza${'x'.repeat(35)}`;
    const details = geminiErrorDetails(
      sdkApiError(400, { error: { message: `API key ${key} not valid. url?key=${key}&a=1 ${'y'.repeat(2000)}`, status: 'INVALID_ARGUMENT' } }),
    );
    expect(details.message).not.toContain(key);
    expect(details.message).toContain('[REDACTED]');
    expect(details.message!.length).toBeLessThanOrEqual(601);
  });

  it('copes with nothing useful', () => {
    expect(geminiErrorDetails(undefined)).toEqual({});
    expect(geminiErrorDetails({ status: 'UNAVAILABLE' })).toEqual({ status: 'UNAVAILABLE' });
  });
});

describe('Gemini adapter: failed calls are logged', () => {
  it("logs Gemini's status and message at warn, without the prompt or system text, and still maps the error", async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const generateContent = vi.fn<GenerateContent>(async () => {
      throw BAD_REQUEST;
    });
    const provider = createGeminiProvider({ client: { models: { generateContent } }, model: 'm', timeoutMs: 1000 });

    const err = await provider
      .chatWithTools({ system: 'SECRET SYSTEM', messages: [{ role: 'user', content: 'SECRET QUESTION' }], tools: [] })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).code).toBe('AI_PROVIDER_ERROR');
    expect(warn).toHaveBeenCalledTimes(1);
    const [fields, text] = warn.mock.calls[0] as unknown as [Record<string, unknown>, string];
    expect(text).toBe('gemini request failed');
    expect(fields).toEqual({
      provider: 'gemini',
      via: 'direct',
      model: 'm',
      gemini: { name: 'ApiError', httpStatus: 400, status: 'INVALID_ARGUMENT', message: expect.stringContaining('Invalid JSON payload') },
    });
    expect(JSON.stringify(fields)).not.toMatch(/SECRET/);
  });

  it('does not log our own timeout (there is no Gemini response)', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const generateContent = vi.fn<GenerateContent>(() => new Promise(() => undefined));
    const provider = createGeminiProvider({ client: { models: { generateContent } }, model: 'm', timeoutMs: 10 });

    await expect(provider.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'hi' }], tools: [] })).rejects.toMatchObject({
      code: 'AI_TIMEOUT',
    });
    expect(warn).not.toHaveBeenCalled();
  });
});
