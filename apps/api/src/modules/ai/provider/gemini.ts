import { AiError } from '../errors.js';
import { parseModelJson } from './json.js';
import type {
  AiChatMessage,
  AiProvider,
  AiUsage,
  ChatWithToolsRequest,
  ChatWithToolsResult,
  GenerateJsonRequest,
  GenerateJsonResult,
} from './types.js';

/**
 * The ONLY file that knows about Google's SDK (guardrail 1). The SDK is
 * imported lazily, in loadGeminiProvider, and everything else here talks to a
 * small `GeminiClientLike` interface, so the adapter's mapping, timeout and
 * error handling are unit-tested with a fake client (no key, no network).
 */

export interface GeminiResponseLike {
  text?: string | undefined;
  functionCalls?: { name?: string | undefined; args?: Record<string, unknown> | undefined }[] | undefined;
  usageMetadata?: { promptTokenCount?: number | undefined; candidatesTokenCount?: number | undefined } | undefined;
}

export interface GeminiClientLike {
  models: {
    generateContent(params: { model: string; contents: unknown; config?: Record<string, unknown> }): Promise<GeminiResponseLike>;
  };
}

export interface GeminiProviderOptions {
  client: GeminiClientLike;
  model: string;
  timeoutMs: number;
}

interface GeminiPart {
  text?: string;
  functionCall?: { name: string; args: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}
interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

/** Maps anything the SDK throws to one of our codes. Never includes the prompt or the key. */
export function mapGeminiError(err: unknown): AiError {
  if (err instanceof AiError) return err;
  const e = (err ?? {}) as { status?: unknown; code?: unknown; name?: unknown };
  const status = typeof e.status === 'number' ? e.status : typeof e.code === 'number' ? e.code : undefined;
  const label = typeof e.status === 'string' ? e.status : undefined;
  if (status === 429 || label === 'RESOURCE_EXHAUSTED') return new AiError('AI_PROVIDER_BUSY', status ?? label);
  if (e.name === 'AbortError' || status === 408 || status === 504 || label === 'DEADLINE_EXCEEDED') {
    return new AiError('AI_TIMEOUT', status ?? label);
  }
  return new AiError('AI_PROVIDER_ERROR', status ?? label);
}

function toUsage(model: string, response: GeminiResponseLike): AiUsage {
  return {
    model,
    inputTokens: response.usageMetadata?.promptTokenCount ?? null,
    outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
  };
}

/** Gemini wants alternating roles; consecutive tool results must share one "user" turn. */
function toContents(messages: AiChatMessage[]): GeminiContent[] {
  const contents: GeminiContent[] = [];
  const push = (role: 'user' | 'model', part: GeminiPart) => {
    const last = contents[contents.length - 1];
    if (last && last.role === role && (part.functionResponse || part.functionCall)) {
      last.parts.push(part);
    } else {
      contents.push({ role, parts: [part] });
    }
  };
  for (const message of messages) {
    if (message.role === 'user') push('user', { text: message.content });
    else if (message.role === 'assistant') push('model', { text: message.content });
    else if (message.role === 'assistant_tool_calls') {
      for (const call of message.calls) push('model', { functionCall: { name: call.name, args: call.args } });
    } else {
      push('user', { functionResponse: { name: message.name, response: { result: message.result } } });
    }
  }
  return contents;
}

export function createGeminiProvider(options: GeminiProviderOptions): AiProvider {
  const { client, model, timeoutMs } = options;

  /** Enforces AI_TIMEOUT_MS even if the client ignores the abort signal. */
  async function call(params: { contents: unknown; config: Record<string, unknown> }): Promise<GeminiResponseLike> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new AiError('AI_TIMEOUT'));
      }, timeoutMs);
    });
    const request = client.models.generateContent({
      model,
      contents: params.contents,
      config: { ...params.config, abortSignal: controller.signal },
    });
    // If the timeout wins, the request may still fail later; never let that become an unhandled rejection.
    request.catch(() => undefined);
    try {
      return await Promise.race([request, timeout]);
    } catch (err) {
      throw mapGeminiError(err);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    name: 'gemini',

    async generateJson<T>(request: GenerateJsonRequest<T>): Promise<GenerateJsonResult<T>> {
      const response = await call({
        contents: request.prompt,
        config: {
          systemInstruction: request.system,
          responseMimeType: 'application/json',
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
        },
      });
      return { data: parseModelJson(response.text, request.schema), usage: toUsage(model, response) };
    },

    async chatWithTools(request: ChatWithToolsRequest): Promise<ChatWithToolsResult> {
      const response = await call({
        contents: toContents(request.messages),
        config: {
          systemInstruction: request.system,
          tools: [
            {
              functionDeclarations: request.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                parametersJsonSchema: tool.parameters,
              })),
            },
          ],
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
        },
      });
      const usage = toUsage(model, response);
      const calls = (response.functionCalls ?? []).filter((c): c is { name: string; args?: Record<string, unknown> } => typeof c.name === 'string' && c.name !== '');
      if (calls.length > 0) {
        return { kind: 'tool_calls', calls: calls.map((c) => ({ name: c.name, args: c.args ?? {} })), usage };
      }
      const text = response.text?.trim();
      if (!text) throw new AiError('AI_BAD_OUTPUT');
      return { kind: 'text', text, usage };
    },
  };
}

/** The one place the SDK is imported. Only called when AI_PROVIDER=gemini and a key and model are set. */
export async function loadGeminiProvider(options: { apiKey: string; model: string; timeoutMs: number }): Promise<AiProvider> {
  const { GoogleGenAI } = await import('@google/genai');
  const client = new GoogleGenAI({ apiKey: options.apiKey }) as unknown as GeminiClientLike;
  return createGeminiProvider({ client, model: options.model, timeoutMs: options.timeoutMs });
}
