import { AiError } from '../errors.js';
import { getAiConfig } from '../config.js';
import { fakeAiProvider } from './fake.js';
import type { AiProvider } from './types.js';

export type { AiProvider } from './types.js';

let cachedGemini: { key: string; provider: AiProvider } | null = null;

/**
 * Picks the provider from AI_PROVIDER. CRM code only ever calls this and the
 * AiProvider interface. Callers have already passed the AI_DISABLED guard, so
 * a missing key here would be a bug, but it still fails closed.
 */
export async function getAiProvider(): Promise<AiProvider> {
  const config = getAiConfig();
  if (config.provider === 'fake') return fakeAiProvider;

  if (!config.apiKey || !config.model) throw new AiError('AI_DISABLED');
  const key = `${config.model}|${config.timeoutMs}`;
  if (cachedGemini?.key === key) return cachedGemini.provider;
  // Imported lazily so the SDK is only loaded when Gemini is really in use.
  const { loadGeminiProvider } = await import('./gemini.js');
  const provider = await loadGeminiProvider({ apiKey: config.apiKey, model: config.model, timeoutMs: config.timeoutMs });
  cachedGemini = { key, provider };
  return provider;
}
