import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/env.js';
import { isAiAvailable, type AiConfig } from '../../src/modules/ai/config.js';

const base = { DATABASE_URL: 'postgresql://u:p@127.0.0.1:5433/crm_test' };

describe('AI environment variables', () => {
  it('the API still starts with none of the AI variables set; AI is simply off', () => {
    const result = parseEnv(base);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.AI_ENABLED).toBe(false);
    expect(result.data.AI_PROVIDER).toBe('gemini');
    expect(result.data.GEMINI_API_KEY).toBeUndefined();
    expect(result.data.GEMINI_MODEL).toBeUndefined();
    expect(result.data.AI_TIMEOUT_MS).toBe(20000);
    expect(result.data.AI_USER_HOURLY_LIMIT).toBe(30);
    expect(result.data.AI_ORG_DAILY_LIMIT).toBe(400);
  });

  it('blank values copied from .env.example count as "not set"', () => {
    const result = parseEnv({
      ...base,
      AI_ENABLED: '',
      AI_PROVIDER: '',
      GEMINI_API_KEY: '',
      GEMINI_MODEL: '',
      AI_TIMEOUT_MS: '',
      AI_USER_HOURLY_LIMIT: '',
      AI_ORG_DAILY_LIMIT: '',
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.AI_ENABLED).toBe(false);
    expect(result.data.GEMINI_API_KEY).toBeUndefined();
    expect(result.data.AI_USER_HOURLY_LIMIT).toBe(30);
  });

  it('reads real values, and "false" is false (not a truthy string)', () => {
    const on = parseEnv({ ...base, AI_ENABLED: 'true', AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm', AI_TIMEOUT_MS: '5000', AI_USER_HOURLY_LIMIT: '7', AI_ORG_DAILY_LIMIT: '9' });
    expect(on.success && on.data).toMatchObject({ AI_ENABLED: true, GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm', AI_TIMEOUT_MS: 5000, AI_USER_HOURLY_LIMIT: 7, AI_ORG_DAILY_LIMIT: 9 });
    const off = parseEnv({ ...base, AI_ENABLED: 'false' });
    expect(off.success && off.data.AI_ENABLED).toBe(false);
  });

  it('removes the spaces and one pair of quotes typed by hand around the key and model (D197)', () => {
    // Each of these reached Gemini as-is before D197: a 400 on every AI call.
    const typed = [
      'gemini-3.5-flash-lite ',
      ' gemini-3.5-flash-lite',
      '\tgemini-3.5-flash-lite\r\n',
      ' gemini-3.5-flash-lite ', // a no-break space, as pasted from a chat or document
      '"gemini-3.5-flash-lite"',
      "'gemini-3.5-flash-lite'",
      ' " gemini-3.5-flash-lite " ',
    ];
    for (const value of typed) {
      const result = parseEnv({ ...base, GEMINI_MODEL: value, GEMINI_API_KEY: value.replace('gemini-3.5-flash-lite', 'AIza-test-key') });
      expect(result.success, JSON.stringify(value)).toBe(true);
      if (!result.success) return;
      expect(result.data.GEMINI_MODEL, JSON.stringify(value)).toBe('gemini-3.5-flash-lite');
      expect(result.data.GEMINI_API_KEY, JSON.stringify(value)).toBe('AIza-test-key');
    }
  });

  it('quotes or spaces with nothing inside still mean "not set", so AI is off rather than broken', () => {
    for (const value of ['""', "''", ' " " ', '   ', '\n']) {
      const result = parseEnv({ ...base, GEMINI_MODEL: value, GEMINI_API_KEY: value });
      expect(result.success, JSON.stringify(value)).toBe(true);
      if (!result.success) return;
      expect(result.data.GEMINI_MODEL, JSON.stringify(value)).toBeUndefined();
      expect(result.data.GEMINI_API_KEY, JSON.stringify(value)).toBeUndefined();
    }
  });

  it('leaves everything else exactly as typed: a lone or unmatched quote, a models/ prefix', () => {
    const parsed = (value: string) => {
      const result = parseEnv({ ...base, GEMINI_MODEL: value });
      return result.success ? result.data.GEMINI_MODEL : 'parse failed';
    };
    expect(parsed('"gemini-3.5-flash-lite')).toBe('"gemini-3.5-flash-lite');
    expect(parsed(`"gemini-3.5-flash-lite'`)).toBe(`"gemini-3.5-flash-lite'`);
    expect(parsed('"')).toBe('"');
    expect(parsed('models/gemini-3.5-flash-lite')).toBe('models/gemini-3.5-flash-lite');
  });

  it('AI_ORG_MINUTE_LIMIT defaults to 12 and must be a positive whole number (D137)', () => {
    const blank = parseEnv({ ...base, AI_ORG_MINUTE_LIMIT: '' });
    expect(blank.success && blank.data.AI_ORG_MINUTE_LIMIT).toBe(12);
    const set = parseEnv({ ...base, AI_ORG_MINUTE_LIMIT: '5' });
    expect(set.success && set.data.AI_ORG_MINUTE_LIMIT).toBe(5);
    expect(parseEnv({ ...base, AI_ORG_MINUTE_LIMIT: '0' }).success).toBe(false);
  });

  it('rejects an invalid switch or provider', () => {
    expect(parseEnv({ ...base, AI_ENABLED: 'yes' }).success).toBe(false);
    expect(parseEnv({ ...base, AI_PROVIDER: 'openai' }).success).toBe(false);
  });
});

describe('isAiAvailable', () => {
  const config = (overrides: Partial<AiConfig>): AiConfig => ({
    enabled: true,
    provider: 'gemini',
    apiKey: 'k',
    model: 'm',
    timeoutMs: 1000,
    userHourlyLimit: 30,
    orgDailyLimit: 400,
    orgMinuteLimit: 12,
    ...overrides,
  });

  it('is on only with the switch on AND (the fake provider OR a key and a model)', () => {
    expect(isAiAvailable(config({}))).toBe(true);
    expect(isAiAvailable(config({ enabled: false }))).toBe(false);
    expect(isAiAvailable(config({ apiKey: undefined }))).toBe(false);
    expect(isAiAvailable(config({ model: undefined }))).toBe(false);
    expect(isAiAvailable(config({ provider: 'fake', apiKey: undefined, model: undefined }))).toBe(true);
    expect(isAiAvailable(config({ provider: 'fake', enabled: false }))).toBe(false);
  });
});
