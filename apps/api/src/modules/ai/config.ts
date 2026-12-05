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
  /** The web app's Gemini relay (D198); used only together with relaySecret. */
  relayUrl?: string | undefined;
  relaySecret?: string | undefined;
}

/** Where Gemini calls go through the relay (D198): its URL and the shared secret. */
export interface AiRelay {
  url: string;
  secret: string;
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
    relayUrl: env.AI_RELAY_URL,
    relaySecret: env.AI_RELAY_SECRET,
    ...override,
  };
}

/** The relay, when both its URL and secret are set (D198); null means "call Gemini directly". */
export function aiRelayOf(config: AiConfig): AiRelay | null {
  return config.relayUrl && config.relaySecret ? { url: config.relayUrl, secret: config.relaySecret } : null;
}

/** Test-only. Pass null to go back to the environment's values. */
export function setAiConfigOverride(next: Partial<AiConfig> | null): void {
  override = next;
}

/**
 * AI is available only when the master switch is on AND the provider can
 * actually work. A missing key or model on the Gemini provider is not an
 * error at startup: it simply means "off" (AI_DISABLED). Through the relay
 * (D198) the key lives on the web app, so the API needs only the model.
 */
export function isAiAvailable(config: AiConfig = getAiConfig()): boolean {
  if (!config.enabled) return false;
  if (config.provider === 'fake') return true;
  return Boolean(config.model) && (Boolean(config.apiKey) || aiRelayOf(config) !== null);
}

/** The model id to put in the usage log when a call failed before any model answered. */
export function configuredModelName(config: AiConfig = getAiConfig()): string {
  if (config.provider === 'fake') return 'fake-model';
  return config.model ?? 'unknown';
}
