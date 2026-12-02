import { describe, expect, it, vi } from 'vitest';
import { createGeminiProvider, type GeminiClientLike, type GeminiResponseLike } from '../../src/modules/ai/provider/gemini.js';
import { FakeAiProvider } from '../../src/modules/ai/provider/fake.js';
import { AiError } from '../../src/modules/ai/errors.js';
import type { AiChatMessage, AiToolDefinition } from '../../src/modules/ai/provider/types.js';

/**
 * AI Day 3, step 0 (D134): Gemini 3 models attach a `thoughtSignature` to the
 * function-call parts of a model turn and reject the next request if that
 * turn comes back without it. These tests use response shapes as the
 * installed @google/genai 3.6.1 returns them (candidates[0].content.parts,
 * signatures, call ids). They prove our side of the contract; only a real
 * key can prove Gemini accepts it.
 */

type GenerateContent = GeminiClientLike['models']['generateContent'];

const tools: AiToolDefinition[] = [
  { name: 'list_deals', description: 'List deals', parameters: { type: 'object', properties: {} } },
  { name: 'pipeline_summary', description: 'Pipeline', parameters: { type: 'object', properties: {} } },
];

/** What generateContent returns for a model turn with a thought, a signed call and a second parallel call. */
const SIGNED_TOOL_TURN: GeminiResponseLike = {
  candidates: [
    {
      content: {
        role: 'model',
        parts: [
          { text: 'I should look at the open deals.', thought: true },
          { functionCall: { id: 'call-1', name: 'list_deals', args: { status: 'open' } }, thoughtSignature: 'c2lnbmF0dXJlLTE=' },
          { functionCall: { id: 'call-2', name: 'pipeline_summary', args: {} } },
        ],
      },
    },
  ],
  // The SDK's getters, as a real GenerateContentResponse exposes them.
  functionCalls: [
    { id: 'call-1', name: 'list_deals', args: { status: 'open' } },
    { id: 'call-2', name: 'pipeline_summary', args: {} },
  ],
  usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 9 },
};

function sequence(...responses: GeminiResponseLike[]) {
  const queue = [...responses];
  const generateContent = vi.fn<GenerateContent>(async () => queue.shift()!);
  return { client: { models: { generateContent } } as GeminiClientLike, generateContent };
}

describe('Gemini adapter: signed tool turns (D134)', () => {
  it('returns call ids and keeps the whole original model turn, signatures included', async () => {
    const { client } = sequence(SIGNED_TOOL_TURN);
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });

    const result = await provider.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'Deals?' }], tools });

    expect(result.kind).toBe('tool_calls');
    if (result.kind !== 'tool_calls') return;
    expect(result.calls).toEqual([
      { id: 'call-1', name: 'list_deals', args: { status: 'open' } },
      { id: 'call-2', name: 'pipeline_summary', args: {} },
    ]);
    expect(result.providerContent).toEqual({ role: 'model', parts: SIGNED_TOOL_TURN.candidates![0]!.content!.parts });
  });

  it('second round: sends the model turn back byte for byte and answers each call with its id', async () => {
    const { client, generateContent } = sequence(SIGNED_TOOL_TURN, {
      candidates: [{ content: { role: 'model', parts: [{ text: 'Two deals are open.' }] } }],
      text: 'Two deals are open.',
    });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });

    const history: AiChatMessage[] = [{ role: 'user', content: 'Deals?' }];
    const first = await provider.chatWithTools({ system: 's', messages: history, tools });
    if (first.kind !== 'tool_calls') throw new Error('expected tool calls');
    history.push({ role: 'assistant_tool_calls', calls: first.calls, providerContent: first.providerContent });
    for (const call of first.calls) history.push({ role: 'tool', name: call.name, callId: call.id!, result: { rows: [] } });

    const second = await provider.chatWithTools({ system: 's', messages: history, tools });

    expect(second).toMatchObject({ kind: 'text', text: 'Two deals are open.' });
    const contents = generateContent.mock.calls[1]![0].contents as { role: string; parts: Record<string, unknown>[] }[];
    expect(contents).toHaveLength(3);
    // The model turn is the original one: thought part, signature and ids untouched.
    expect(contents[1]).toEqual({ role: 'model', parts: SIGNED_TOOL_TURN.candidates![0]!.content!.parts });
    expect(contents[1]!.parts[1]!.thoughtSignature).toBe('c2lnbmF0dXJlLTE=');
    // Both results in one user turn, each with the id of the call it answers.
    expect(contents[2]).toEqual({
      role: 'user',
      parts: [
        { functionResponse: { id: 'call-1', name: 'list_deals', response: { result: { rows: [] } } } },
        { functionResponse: { id: 'call-2', name: 'pipeline_summary', response: { result: { rows: [] } } } },
      ],
    });
  });

  it('does not mutate the stored provider content when building the request', async () => {
    const { client } = sequence({ text: 'ok', candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] } }] });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    const providerContent = { role: 'model', parts: [{ functionCall: { id: 'a', name: 'list_deals', args: {} }, thoughtSignature: 'x' }] };
    const snapshot = JSON.parse(JSON.stringify(providerContent));
    await provider.chatWithTools({
      system: 's',
      tools,
      messages: [
        { role: 'user', content: 'q' },
        { role: 'assistant_tool_calls', calls: [{ id: 'a', name: 'list_deals', args: {} }], providerContent },
        { role: 'tool', name: 'list_deals', callId: 'a', result: {} },
      ],
    });
    expect(providerContent).toEqual(snapshot);
  });

  it('a final text answer ignores thought parts', async () => {
    const { client } = sequence({
      candidates: [{ content: { role: 'model', parts: [{ text: 'thinking...', thought: true }, { text: 'Here is the answer.', thoughtSignature: 'sig' }] } }],
    });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    expect(await provider.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'q' }], tools })).toMatchObject({
      kind: 'text',
      text: 'Here is the answer.',
    });
  });

  it('only thought text and no answer -> AI_BAD_OUTPUT', async () => {
    const { client } = sequence({ candidates: [{ content: { role: 'model', parts: [{ text: 'thinking', thought: true }] } }] });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    const err = await provider.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'q' }], tools }).catch((e: unknown) => e);
    expect((err as AiError).code).toBe('AI_BAD_OUTPUT');
  });

  it('a history without provider content (another provider) is rebuilt from the calls, ids kept', async () => {
    const { client, generateContent } = sequence({ text: 'ok' });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    await provider.chatWithTools({
      system: 's',
      tools,
      messages: [
        { role: 'user', content: 'q' },
        { role: 'assistant_tool_calls', calls: [{ id: 'z', name: 'list_deals', args: { a: 1 } }] },
        { role: 'tool', name: 'list_deals', callId: 'z', result: 1 },
      ],
    });
    const contents = generateContent.mock.calls[0]![0].contents as unknown[];
    expect(contents[1]).toEqual({ role: 'model', parts: [{ functionCall: { id: 'z', name: 'list_deals', args: { a: 1 } } }] });
  });
});

describe('Gemini adapter: function-calling mode', () => {
  async function configFor(toolChoice: Parameters<ReturnType<typeof createGeminiProvider>['chatWithTools']>[0]['toolChoice']) {
    const { client, generateContent } = sequence({ text: 'ok' });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    await provider.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'q' }], tools, ...(toolChoice ? { toolChoice } : {}) });
    return generateContent.mock.calls[0]![0].config!;
  }

  it('defaults to AUTO', async () => {
    expect((await configFor(undefined)).toolConfig).toEqual({ functionCallingConfig: { mode: 'AUTO' } });
  });

  it('NONE turns tool calling off but keeps the declarations (the history refers to them)', async () => {
    const config = await configFor({ mode: 'NONE' });
    expect(config.toolConfig).toEqual({ functionCallingConfig: { mode: 'NONE' } });
    expect((config.tools as unknown[]).length).toBe(1);
  });

  it('AUTO with allowed names uses VALIDATED with allowedFunctionNames', async () => {
    expect((await configFor({ mode: 'AUTO', allowedNames: ['list_deals'] })).toolConfig).toEqual({
      functionCallingConfig: { mode: 'VALIDATED', allowedFunctionNames: ['list_deals'] },
    });
  });

  it('in NONE mode a stray function call is ignored and the text is the answer', async () => {
    const { client } = sequence({
      candidates: [{ content: { role: 'model', parts: [{ text: 'Final.' }, { functionCall: { name: 'list_deals', args: {} } }] } }],
    });
    const provider = createGeminiProvider({ client, model: 'm', timeoutMs: 1000 });
    expect(
      await provider.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'q' }], tools, toolChoice: { mode: 'NONE' } }),
    ).toMatchObject({ kind: 'text', text: 'Final.' });
  });
});

describe('Fake provider: tool choice and provider content', () => {
  it('records the tool choice and hands back scripted provider content', async () => {
    const fake = new FakeAiProvider().enqueue({ kind: 'tool_calls', calls: [{ id: 'c', name: 'list_deals', args: {} }], providerContent: { raw: true } });
    const result = await fake.chatWithTools({ system: 's', messages: [{ role: 'user', content: 'q' }], tools, toolChoice: { mode: 'AUTO' } });
    expect(result).toMatchObject({ kind: 'tool_calls', providerContent: { raw: true } });
    expect(fake.lastCall?.toolChoice).toEqual({ mode: 'AUTO' });
  });

  it('a scripted tool call in NONE mode is bad output, like the real adapter with no text', async () => {
    const fake = new FakeAiProvider().enqueue({ kind: 'tool_calls', calls: [{ name: 'list_deals', args: {} }] });
    const err = await fake.chatWithTools({ system: 's', messages: [], tools, toolChoice: { mode: 'NONE' } }).catch((e: unknown) => e);
    expect((err as AiError).code).toBe('AI_BAD_OUTPUT');
  });
});
