import { env } from '../../env.js';

/**
 * The AI settings the rest of the module reads. Always read through
 * getAiConfig() (never `env` directly) so tests can change them per test
 * without restarting the process.
 */
export interface AiConfig {
  enabled: boolean;
  provider: 'gemini' | 'fake';
  apiKey: string | undefined;
  model: string | undefined;
  timeoutMs: number;
  userHourlyLimit: number;
  orgDailyLimit: number;
  orgMinuteLimit: number;
}

let override: Partial<AiConfig> | null = null;

export function getAiConfig(): AiConfig {
  return {
    enabled: env.AI_ENABLED,
    provider: env.AI_PROVIDER,
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
    timeoutMs: env.AI_TIMEOUT_MS,
    userHourlyLimit: env.AI_USER_HOURLY_LIMIT,
    orgDailyLimit: env.AI_ORG_DAILY_LIMIT,
    orgMinuteLimit: env.AI_ORG_MINUTE_LIMIT,
    ...override,
  };
}

/** Test-only. Pass null to go back to the environment's values. */
export function setAiConfigOverride(next: Partial<AiConfig> | null): void {
  override = next;
}

/**
 * AI is available only when the master switch is on AND the provider can
 * actually work. A missing key or model on the Gemini provider is not an
 * error at startup: it simply means "off" (AI_DISABLED).
 */
export function isAiAvailable(config: AiConfig = getAiConfig()): boolean {
  if (!config.enabled) return false;
  if (config.provider === 'fake') return true;
  return Boolean(config.apiKey) && Boolean(config.model);
}

/** The model id to put in the usage log when a call failed before any model answered. */
export function configuredModelName(config: AiConfig = getAiConfig()): string {
  if (config.provider === 'fake') return 'fake-model';
  return config.model ?? 'unknown';
}
