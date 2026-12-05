import { AiError } from '../errors.js';
import { aiRelayOf, getAiConfig } from '../config.js';
import { fakeAiProvider } from './fake.js';
import type { AiProvider } from './types.js';

export type { AiProvider } from './types.js';

let cachedGemini: { key: string; provider: AiProvider } | null = null;

/**
 * Picks the provider from AI_PROVIDER. CRM code only ever calls this and the
 * AiProvider interface. Callers have already passed the AI_DISABLED guard, so
 * a missing key here would be a bug, but it still fails closed. With the
 * relay set (D198), Gemini calls go through the web app, which adds the key.
 */
export async function getAiProvider(): Promise<AiProvider> {
  const config = getAiConfig();
  if (config.provider === 'fake') return fakeAiProvider;

  const relay = aiRelayOf(config);
  if (!config.model || (!config.apiKey && !relay)) throw new AiError('AI_DISABLED');
  const key = `${config.model}|${config.timeoutMs}|${relay ? `relay:${relay.url}` : 'direct'}`;
  if (cachedGemini?.key === key) return cachedGemini.provider;
  // Imported lazily so the SDK is only loaded when Gemini is really in use.
  const { loadGeminiProvider } = await import('./gemini.js');
  const provider = await loadGeminiProvider({ apiKey: config.apiKey, model: config.model, timeoutMs: config.timeoutMs, relay });
  cachedGemini = { key, provider };
  return provider;
}
