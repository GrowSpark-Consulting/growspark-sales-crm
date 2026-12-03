import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AiError } from '../../src/modules/ai/errors.js';
import { createGeminiProvider, mapGeminiError, type GeminiClientLike, type GeminiResponseLike } from '../../src/modules/ai/provider/gemini.js';
import { FakeAiProvider, FAKE_MODEL } from '../../src/modules/ai/provider/fake.js';
import { getAiProvider } from '../../src/modules/ai/provider/index.js';
import { fakeAiProvider } from '../../src/modules/ai/provider/fake.js';
import { setAiConfigOverride } from '../../src/modules/ai/config.js';
import type { AiChatMessage, AiToolDefinition } from '../../src/modules/ai/provider/types.js';

const schema = z.object({ subject: z.string().min(1), body: z.string().min(1) });
const tools: AiToolDefinition[] = [
  { name: 'list_deals', description: 'List deals', parameters: { type: 'object', properties: { status: { type: 'string' } } } },
];

type GenerateContent = GeminiClientLike['models']['generateContent'];

function clientReturning(response: GeminiResponseLike | (() => Promise<GeminiResponseLike>)) {
  const generateContent = vi.fn<GenerateContent>(typeof response === 'function' ? async () => response() : async () => response);
  const client: GeminiClientLike = { models: { generateContent } };
  return { client, generateContent };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AiError) return err.code;
    throw err;
  }
  return 'no error';
}

describe('Gemini adapter: generateJson (fake client, no network)', () => {
  it('sends the system prompt, JSON mode and limits, and returns validated data plus usage', async () => {
    const { client, generateContent } = clientReturning({
      text: JSON.stringify({ subject: 'Hello', body: 'World' }),
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 45 },
    });
    const provider = createGeminiProvider({ client, model: 'test-model', timeoutMs: 1000 });

    const result = await provider.generateJson({ system: 'SYS', prompt: 'PROMPT', schema, temperature: 0.4, maxOutputTokens: 500 });

    expect(result.data).toEqual({ subject: 'Hello', body: 'World' });
    expect(result.usage).toEqual({ model: 'test-model', inputTokens: 120, outputTokens: 45, thinkingTokens: null });
    const params = generateContent.mock.calls[0]![0];
    expect(params.model).toBe('test-model');
    expect(params.contents).toBe('PROMPT');
    expect(params.config).toMatchObject({ systemInstruction: 'SYS', responseMimeType: 'application/json', temperature: 0.4, maxOutputTokens: 500 });
    expect(params.config?.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it('reports null tokens when the vendor sends no usage data', async () => {
    const { client } = clientReturning({ text: '{"subject":"a","body":"b"}' });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    expect((await provider.generateJson({ system: 's', prompt: 'p', schema })).usage).toEqual({ model: 'm', inputTokens: null, outputTokens: null, thinkingTokens: null });
  });

  it('tolerates a ```json fence around the answer', async () => {
    const { client } = clientReturning({ text: '```json\n{"subject":"a","body":"b"}\n```' });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    expect((await provider.generateJson({ system: 's', prompt: 'p', schema })).data).toEqual({ subject: 'a', body: 'b' });
  });

  it.each([
    ['not JSON', 'sorry, here you go: {'],
    ['JSON that fails the schema', '{"subject":"","body":"x"}'],
    ['an empty answer', ''],
    ['no text at all', undefined],
  ])('%s -> AI_BAD_OUTPUT', async (_label, text) => {
    const { client } = clientReturning({ text });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    expect(await codeOf(provider.generateJson({ system: 's', prompt: 'p', schema }))).toBe('AI_BAD_OUTPUT');
  });

  it('a vendor 429 -> AI_PROVIDER_BUSY (HTTP 429)', async () => {
    const { client } = clientReturning(() => Promise.reject(Object.assign(new Error('quota'), { status: 429 })));
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    const err = await provider.generateJson({ system: 's', prompt: 'p', schema }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).code).toBe('AI_PROVIDER_BUSY');
    expect((err as AiError).statusCode).toBe(429);
  });

  it('a call that never answers -> AI_TIMEOUT after timeoutMs, and the request is aborted', async () => {
    let signal: AbortSignal | undefined;
    const { client } = clientReturning(
      () => new Promise<GeminiResponseLike>(() => undefined),
    );
    const original = client.models.generateContent;
    client.models.generateContent = (params) => {
      signal = params.config?.abortSignal as AbortSignal;
      return original(params);
    };
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 30 });
    expect(await codeOf(provider.generateJson({ system: 's', prompt: 'p', schema }))).toBe('AI_TIMEOUT');
    expect(signal?.aborted).toBe(true);
  });

  it('an unexpected vendor failure -> AI_PROVIDER_ERROR, and the message never leaks the vendor text', async () => {
    const { client } = clientReturning(() => Promise.reject(Object.assign(new Error('SECRET internal detail key=abc'), { status: 500 })));
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    const err = (await provider.generateJson({ system: 's', prompt: 'p', schema }).catch((e: unknown) => e)) as AiError;
    expect(err.code).toBe('AI_PROVIDER_ERROR');
    expect(err.statusCode).toBe(502);
    expect(err.message).toBe('AI is unavailable right now.');
  });
});

describe('mapGeminiError', () => {
  it.each([
    [{ status: 429 }, 'AI_PROVIDER_BUSY'],
    [{ status: 'RESOURCE_EXHAUSTED' }, 'AI_PROVIDER_BUSY'],
    [{ name: 'AbortError' }, 'AI_TIMEOUT'],
    [{ status: 504 }, 'AI_TIMEOUT'],
    [{ status: 408 }, 'AI_TIMEOUT'],
    [{ status: 500 }, 'AI_PROVIDER_ERROR'],
    [{ status: 403 }, 'AI_PROVIDER_ERROR'],
    [new Error('plain'), 'AI_PROVIDER_ERROR'],
    [null, 'AI_PROVIDER_ERROR'],
  ])('%j -> %s', (input, code) => {
    expect(mapGeminiError(input).code).toBe(code);
  });

  it('passes an AiError through unchanged', () => {
    const original = new AiError('AI_BAD_OUTPUT');
    expect(mapGeminiError(original)).toBe(original);
  });
});

describe('Gemini adapter: chatWithTools (fake client, no network)', () => {
  it('declares the tools and returns the tool calls the model asked for', async () => {
    const { client, generateContent } = clientReturning({
      functionCalls: [{ name: 'list_deals', args: { status: 'open' } }, { name: 'list_leads' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3 },
    });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });

    const result = await provider.chatWithTools({ system: 'SYS', messages: [{ role: 'user', content: 'Which deals are open?' }], tools });

    expect(result).toEqual({
      kind: 'tool_calls',
      calls: [
        { name: 'list_deals', args: { status: 'open' } },
        { name: 'list_leads', args: {} },
      ],
      usage: { model: 'm', inputTokens: 10, outputTokens: 3, thinkingTokens: null },
    });
    const config = generateContent.mock.calls[0]![0].config!;
    expect(config.systemInstruction).toBe('SYS');
    expect(config.tools).toEqual([
      { functionDeclarations: [{ name: 'list_deals', description: 'List deals', parametersJsonSchema: tools[0]!.parameters }] },
    ]);
    // Chat mode is not JSON mode.
    expect(config).not.toHaveProperty('responseMimeType');
  });

  it('returns the final text answer when there are no tool calls', async () => {
    const { client } = clientReturning({ text: '  Two deals are open.  ', functionCalls: [] });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    const result = await provider.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'q' }], tools });
    expect(result).toMatchObject({ kind: 'text', text: 'Two deals are open.' });
  });

  it('an answer with neither text nor tool calls -> AI_BAD_OUTPUT', async () => {
    const { client } = clientReturning({ text: '   ' });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    expect(await codeOf(provider.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'q' }], tools }))).toBe('AI_BAD_OUTPUT');
  });

  it('maps the history: tool calls become model function calls, tool results one user turn of function responses', async () => {
    const { client, generateContent } = clientReturning({ text: 'done' });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    const messages: AiChatMessage[] = [
      { role: 'user', content: 'Show deals and leads' },
      { role: 'assistant_tool_calls', calls: [{ name: 'list_deals', args: {} }, { name: 'list_leads', args: { owner: 'me' } }] },
      { role: 'tool', name: 'list_deals', result: { rows: [] } },
      { role: 'tool', name: 'list_leads', result: { rows: [1] } },
      { role: 'assistant', content: 'earlier answer' },
      { role: 'user', content: 'thanks' },
    ];

    await provider.chatWithTools({ system: 's', messages, tools });

    expect(generateContent.mock.calls[0]![0].contents).toEqual([
      { role: 'user', parts: [{ text: 'Show deals and leads' }] },
      { role: 'model', parts: [{ functionCall: { name: 'list_deals', args: {} } }, { functionCall: { name: 'list_leads', args: { owner: 'me' } } }] },
      {
        role: 'user',
        parts: [
          { functionResponse: { name: 'list_deals', response: { result: { rows: [] } } } },
          { functionResponse: { name: 'list_leads', response: { result: { rows: [1] } } } },
        ],
      },
      { role: 'model', parts: [{ text: 'earlier answer' }] },
      { role: 'user', parts: [{ text: 'thanks' }] },
    ]);
  });

  it('429 and timeout map the same way as generateJson', async () => {
    const busy = createGeminiProvider({
      client: clientReturning(() => Promise.reject(Object.assign(new Error('x'), { status: 429 }))).client,
      model: 'm',
      timeoutMs: 1000,
    });
    expect(await codeOf(busy.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'q' }], tools }))).toBe('AI_PROVIDER_BUSY');

    const slow = createGeminiProvider({ client: clientReturning(() => new Promise<GeminiResponseLike>(() => undefined)).client, model: 'm', timeoutMs: 20 });
    expect(await codeOf(slow.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'q' }], tools }))).toBe('AI_TIMEOUT');
  });
});

describe('Fake provider', () => {
  const messages: AiChatMessage[] = [{ role: 'user', content: 'hi' }];

  it('returns a schema-valid default for generateJson and records exactly what it was sent', async () => {
    const fake = new FakeAiProvider();
    const result = await fake.generateJson({ system: 'SYS', prompt: 'PROMPT', schema });
    expect(result.data.subject).toBeTruthy();
    expect(result.usage.model).toBe(FAKE_MODEL);
    expect(fake.lastCall).toMatchObject({ method: 'generateJson', system: 'SYS', prompt: 'PROMPT' });
  });

  it('returns queued JSON, then goes back to the default', async () => {
    const fake = new FakeAiProvider().enqueue({ kind: 'json', value: { subject: 'Queued', body: 'Body' } });
    expect((await fake.generateJson({ system: 's', prompt: 'p', schema })).data.subject).toBe('Queued');
    expect((await fake.generateJson({ system: 's', prompt: 'p', schema })).data.subject).not.toBe('Queued');
  });

  it('can be told to return bad JSON, a schema mismatch, a timeout, a 429 or an error', async () => {
    const fake = new FakeAiProvider().enqueue(
      { kind: 'bad_json' },
      { kind: 'json', value: { subject: 1 } },
      { kind: 'timeout' },
      { kind: 'busy' },
      { kind: 'error' },
    );
    const codes: string[] = [];
    for (let i = 0; i < 5; i += 1) codes.push(await codeOf(fake.generateJson({ system: 's', prompt: 'p', schema })));
    expect(codes).toEqual(['AI_BAD_OUTPUT', 'AI_BAD_OUTPUT', 'AI_TIMEOUT', 'AI_PROVIDER_BUSY', 'AI_PROVIDER_ERROR']);
  });

  it('chatWithTools returns a queued tool call, a queued text answer, or a default answer', async () => {
    const fake = new FakeAiProvider().enqueue(
      { kind: 'tool_calls', calls: [{ name: 'list_deals', args: { status: 'open' } }] },
      { kind: 'text', text: 'Final answer' },
    );
    expect(await fake.chatWithTools({ system: 'S', messages, tools })).toMatchObject({
      kind: 'tool_calls',
      calls: [{ name: 'list_deals', args: { status: 'open' } }],
    });
    expect(await fake.chatWithTools({ system: 'S', messages, tools })).toMatchObject({ kind: 'text', text: 'Final answer' });
    expect(await fake.chatWithTools({ system: 'S', messages, tools })).toMatchObject({ kind: 'text' });
    expect(fake.lastCall).toMatchObject({ method: 'chatWithTools', system: 'S', messages, tools });
  });

  it('chatWithTools can also time out, hit a 429, or fail', async () => {
    const fake = new FakeAiProvider().enqueue({ kind: 'timeout' }, { kind: 'busy' }, { kind: 'error' }, { kind: 'bad_json' });
    const codes: string[] = [];
    for (let i = 0; i < 4; i += 1) codes.push(await codeOf(fake.chatWithTools({ system: 's', messages, tools })));
    expect(codes).toEqual(['AI_TIMEOUT', 'AI_PROVIDER_BUSY', 'AI_PROVIDER_ERROR', 'AI_BAD_OUTPUT']);
  });

  it('reset clears the call log and the queue', async () => {
    const fake = new FakeAiProvider().enqueue({ kind: 'timeout' });
    await fake.generateJson({ system: 's', prompt: 'p', schema }).catch(() => undefined);
    fake.reset();
    expect(fake.calls).toHaveLength(0);
    expect((await fake.generateJson({ system: 's', prompt: 'p', schema })).data.subject).toBeTruthy();
  });
});

describe('getAiProvider', () => {
  it('returns the fake provider when AI_PROVIDER=fake (the test setup)', async () => {
    expect(await getAiProvider()).toBe(fakeAiProvider);
  });

  it('fails closed (AI_DISABLED) for Gemini with no key, without loading the SDK', async () => {
    setAiConfigOverride({ provider: 'gemini', apiKey: undefined, model: 'm' });
    expect(await codeOf(getAiProvider())).toBe('AI_DISABLED');
    setAiConfigOverride({ provider: 'gemini', apiKey: 'k', model: undefined });
    expect(await codeOf(getAiProvider())).toBe('AI_DISABLED');
  });
});
