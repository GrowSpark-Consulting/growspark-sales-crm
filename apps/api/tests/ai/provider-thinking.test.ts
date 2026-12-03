import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LOWEST_THINKING_LEVEL, createGeminiProvider, mapGeminiError, type GeminiClientLike, type GeminiResponseLike } from '../../src/modules/ai/provider/gemini.js';
import { AiError } from '../../src/modules/ai/errors.js';
import type { AiToolDefinition } from '../../src/modules/ai/provider/types.js';

/**
 * D185: the assistant asks Gemini for its lowest thinking level ("minimal");
 * draft and lead-score calls (generateJson) keep the model's default. A model
 * that refuses the setting is answered without it, once, and not sent it again.
 */

type GenerateContent = GeminiClientLike['models']['generateContent'];

const tools: AiToolDefinition[] = [{ name: 'list_deals', description: 'List deals', parameters: { type: 'object', properties: {} } }];
const TEXT: GeminiResponseLike = {
  candidates: [{ content: { role: 'model', parts: [{ text: 'Hello.' }] } }],
  usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 5, thoughtsTokenCount: 12 },
};

function client(impl: GenerateContent) {
  const generateContent = vi.fn<GenerateContent>(impl);
  return { client: { models: { generateContent } } as GeminiClientLike, generateContent };
}

const chat = { system: 's', messages: [{ role: 'user' as const, content: 'hi' }], tools };

describe('Gemini adapter: thinking level (D185)', () => {
  it('sends thinkingLevel "minimal" when the assistant asks for the lowest, and reports thinking tokens', async () => {
    const { client: fake, generateContent } = client(async () => TEXT);
    const provider = createGeminiProvider({ client: fake, model: 'm', timeoutMs: 1000 });

    const result = await provider.chatWithTools({ ...chat, thinking: 'lowest' });

    expect(LOWEST_THINKING_LEVEL).toBe('minimal');
    expect(generateContent.mock.calls[0]![0].config).toMatchObject({ thinkingConfig: { thinkingLevel: 'minimal' } });
    expect(result.usage).toEqual({ model: 'm', inputTokens: 40, outputTokens: 5, thinkingTokens: 12 });
  });

  it('sends no thinking setting otherwise: chat without it, and generateJson (drafts, lead scores)', async () => {
    const { client: fake, generateContent } = client(async () => ({ ...TEXT, text: '{"a":1}' }));
    const provider = createGeminiProvider({ client: fake, model: 'm', timeoutMs: 1000 });
    await provider.chatWithTools(chat);
    await provider.generateJson({ system: 's', prompt: 'p', schema: z.object({ a: z.number() }) });
    for (const [params] of generateContent.mock.calls) expect(params.config).not.toHaveProperty('thinkingConfig');
  });

  it('a model that rejects the setting (a 400 naming thinking) is asked again without it, and never sent it again', async () => {
    let first = true;
    const { client: fake, generateContent } = client(async () => {
      if (first) {
        first = false;
        throw Object.assign(new Error('Thinking level is not supported for this model.'), { status: 400 });
      }
      return TEXT;
    });
    const provider = createGeminiProvider({ client: fake, model: 'm', timeoutMs: 1000 });

    const one = await provider.chatWithTools({ ...chat, thinking: 'lowest' });
    const two = await provider.chatWithTools({ ...chat, thinking: 'lowest' });

    expect(one.kind).toBe('text');
    expect(two.kind).toBe('text');
    const configs = generateContent.mock.calls.map(([params]) => params.config ?? {});
    expect(configs.map((config) => 'thinkingConfig' in config)).toEqual([true, false, false]);
  });

  it('any other 400 is still an error, with no second request', async () => {
    const { client: fake, generateContent } = client(async () => {
      throw Object.assign(new Error('Invalid tool schema.'), { status: 400 });
    });
    const provider = createGeminiProvider({ client: fake, model: 'm', timeoutMs: 1000 });
    await expect(provider.chatWithTools({ ...chat, thinking: 'lowest' })).rejects.toMatchObject({ code: 'AI_PROVIDER_ERROR', providerStatus: 400 });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it('a 503 from the SDK keeps its status, so the assistant can tell "overloaded" apart', () => {
    const error = mapGeminiError(Object.assign(new Error('The model is overloaded.'), { status: 503 }));
    expect(error).toBeInstanceOf(AiError);
    expect(error).toMatchObject({ code: 'AI_PROVIDER_ERROR', providerStatus: 503 });
  });
});
