import type { GoogleGenAIOptions } from '@google/genai';
import { AI_RELAY_GEMINI_API_VERSION, AI_RELAY_SECRET_HEADER } from '@growspark/shared';
import { logger } from '../../../logger.js';
import type { AiRelay } from '../config.js';
import { AiError } from '../errors.js';
import { parseModelJson } from './json.js';
import type {
  AiChatMessage,
  AiProvider,
  AiToolChoice,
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

/** One part of a model turn, as the SDK returns it (only the fields we read; anything else is kept untouched). */
export interface GeminiPartLike {
  text?: string | undefined;
  thought?: boolean | undefined;
  thoughtSignature?: string | undefined;
  functionCall?: { id?: string | undefined; name?: string | undefined; args?: Record<string, unknown> | undefined } | undefined;
  [key: string]: unknown;
}

export interface GeminiResponseLike {
  text?: string | undefined;
  functionCalls?: { id?: string | undefined; name?: string | undefined; args?: Record<string, unknown> | undefined }[] | undefined;
  candidates?: { content?: { role?: string | undefined; parts?: GeminiPartLike[] | undefined } | undefined }[] | undefined;
  usageMetadata?:
    | { promptTokenCount?: number | undefined; candidatesTokenCount?: number | undefined; thoughtsTokenCount?: number | undefined }
    | undefined;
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
  /** How the client reaches Gemini, for the failure log: straight, or through the web app's relay (D198). */
  via?: 'direct' | 'relay';
}

interface GeminiPart {
  text?: string;
  functionCall?: { id?: string; name: string; args: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
  [key: string]: unknown;
}
interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

/** A model turn we kept from an earlier response, recognisable when it comes back in the history. */
function isModelContent(value: unknown): value is GeminiContent {
  if (!value || typeof value !== 'object') return false;
  const content = value as { role?: unknown; parts?: unknown };
  return content.role === 'model' && Array.isArray(content.parts) && content.parts.length > 0;
}

/**
 * The least thinking a Gemini 3.x model allows (D185). The 3.x Flash-Lite
 * models (the configured gemini-3.5-flash-lite and the 3.1 backup) already
 * default to "minimal"; sending it pins that choice if a default ever changes.
 */
export const LOWEST_THINKING_LEVEL = 'minimal';

/** Raised inside the adapter when the model refuses the thinking setting (a 400 that names it). */
class ThinkingSettingRejected extends Error {}

function isThinkingRejection(err: unknown): boolean {
  const e = (err ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
  const status = typeof e.status === 'number' ? e.status : typeof e.code === 'number' ? e.code : undefined;
  return (status === 400 || e.status === 'INVALID_ARGUMENT') && typeof e.message === 'string' && /thinking/i.test(e.message);
}

/** What we log about a failed Gemini call: Gemini's own error status and message, nothing from the request. */
export interface GeminiErrorDetails {
  /** HTTP status of the response (the SDK's ApiError.status), when there was one. */
  httpStatus?: number;
  /** Gemini's error.status, e.g. "INVALID_ARGUMENT". */
  status?: string;
  /** Gemini's error.message, scrubbed and capped. */
  message?: string;
  /** The thrown error's class name, e.g. "ApiError", "AbortError", "TypeError". */
  name?: string;
}

const LOGGED_MESSAGE_MAX = 600;

/** Removes anything shaped like a Google API key (also as a URL parameter), then caps the length. */
function scrub(text: string): string {
  const cleaned = text.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]').replace(/([?&]key=)[^&\s"]+/gi, '$1[REDACTED]');
  return cleaned.length > LOGGED_MESSAGE_MAX ? `${cleaned.slice(0, LOGGED_MESSAGE_MAX)}…` : cleaned;
}

/**
 * Reads Gemini's error response out of what the SDK threw. The SDK's ApiError
 * carries the HTTP status in `status` and the response body, as JSON text
 * (`{"error":{"code","message","status"}}`), in `message`. Anything else is
 * reported by its own message. Only these few fields are returned: never the
 * request, the prompt or the key.
 */
export function geminiErrorDetails(err: unknown): GeminiErrorDetails {
  const e = (err ?? {}) as { status?: unknown; code?: unknown; message?: unknown; name?: unknown };
  const details: GeminiErrorDetails = {};
  if (typeof e.name === 'string' && e.name !== '') details.name = e.name;
  const httpStatus = typeof e.status === 'number' ? e.status : typeof e.code === 'number' ? e.code : undefined;
  if (httpStatus !== undefined) details.httpStatus = httpStatus;
  if (typeof e.status === 'string') details.status = e.status;
  if (typeof e.message !== 'string' || e.message === '') return details;
  let body: unknown;
  try {
    body = JSON.parse(e.message);
  } catch {
    body = undefined;
  }
  const inner = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
  if (inner && typeof inner === 'object') {
    const { status, message } = inner as { status?: unknown; message?: unknown };
    if (typeof status === 'string' && status !== '') details.status = status;
    if (typeof message === 'string' && message !== '') details.message = scrub(message);
  } else {
    details.message = scrub(e.message);
  }
  return details;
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
    thinkingTokens: response.usageMetadata?.thoughtsTokenCount ?? null,
  };
}

/**
 * Gemini wants alternating roles; consecutive tool results must share one
 * "user" turn. A tool-call turn that came from Gemini is sent back exactly as
 * Gemini sent it (every part, including `thoughtSignature` and call ids):
 * Gemini 3 models reject the next round if the signature is missing, so
 * rebuilding the calls from name and args alone is not enough (D134).
 */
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
      if (isModelContent(message.providerContent)) {
        // Copy the array (never mutate what the caller holds); keep each part as it is.
        contents.push({ role: 'model', parts: [...message.providerContent.parts] });
      } else {
        for (const call of message.calls) {
          push('model', { functionCall: { ...(call.id ? { id: call.id } : {}), name: call.name, args: call.args } });
        }
      }
    } else {
      push('user', {
        functionResponse: { ...(message.callId ? { id: message.callId } : {}), name: message.name, response: { result: message.result } },
      });
    }
  }
  return contents;
}

/** The SDK's function-calling config for our tool choice. */
function toToolConfig(choice: AiToolChoice | undefined): Record<string, unknown> {
  if (choice?.mode === 'NONE') return { functionCallingConfig: { mode: 'NONE' } };
  if (choice?.allowedNames && choice.allowedNames.length > 0) {
    // The SDK honours allowedFunctionNames only with ANY or VALIDATED. VALIDATED
    // is "call one of these tools or answer in text": AUTO, restricted.
    return { functionCallingConfig: { mode: 'VALIDATED', allowedFunctionNames: choice.allowedNames } };
  }
  return { functionCallingConfig: { mode: 'AUTO' } };
}

interface ParsedTurn {
  parts: GeminiPartLike[];
  text: string;
  calls: { id?: string; name: string; args: Record<string, unknown> }[];
}

/**
 * Reads the first candidate's parts. Thought parts never become the answer.
 * Falls back to the SDK's `text` / `functionCalls` getters for a response
 * that carries no candidate parts.
 */
function parseTurn(response: GeminiResponseLike): ParsedTurn {
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const fromParts = parts.length > 0;
  const rawCalls = fromParts ? parts.flatMap((part) => (part.functionCall ? [part.functionCall] : [])) : (response.functionCalls ?? []);
  const calls = rawCalls
    .filter((call): call is { id?: string; name: string; args?: Record<string, unknown> } => typeof call.name === 'string' && call.name !== '')
    .map((call) => ({ ...(typeof call.id === 'string' && call.id !== '' ? { id: call.id } : {}), name: call.name, args: call.args ?? {} }));
  const text = fromParts
    ? parts
        .filter((part) => typeof part.text === 'string' && part.thought !== true)
        .map((part) => part.text as string)
        .join('')
    : (response.text ?? '');
  return { parts, text: text.trim(), calls };
}

export function createGeminiProvider(options: GeminiProviderOptions): AiProvider {
  const { client, model, timeoutMs, via = 'direct' } = options;
  /** Set once a model refuses the thinking setting; later calls leave it out. */
  let thinkingRefused = false;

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
      // Our own timeout (an AiError) has no Gemini response to report.
      if (!(err instanceof AiError)) {
        logger.warn({ provider: 'gemini', via, model, gemini: geminiErrorDetails(err) }, 'gemini request failed');
      }
      if (params.config.thinkingConfig !== undefined && isThinkingRejection(err)) throw new ThinkingSettingRejected();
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
      const contents = toContents(request.messages);
      const baseConfig: Record<string, unknown> = {
        systemInstruction: request.system,
        // Declarations stay even in NONE mode: the history holds calls to them.
        tools: [
          {
            functionDeclarations: request.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              parametersJsonSchema: tool.parameters,
            })),
          },
        ],
        toolConfig: toToolConfig(request.toolChoice),
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
      };
      const send = (withThinking: boolean) =>
        call({
          contents,
          config: { ...baseConfig, ...(withThinking ? { thinkingConfig: { thinkingLevel: LOWEST_THINKING_LEVEL } } : {}) },
        });
      let response: GeminiResponseLike;
      try {
        response = await send(request.thinking === 'lowest' && !thinkingRefused);
      } catch (err) {
        if (!(err instanceof ThinkingSettingRejected)) throw err;
        // A model without thinking levels: answer without the setting, and stop sending it.
        thinkingRefused = true;
        response = await send(false);
      }
      const usage = toUsage(model, response);
      const turn = parseTurn(response);
      // In NONE mode a stray call is ignored; only the text counts.
      if (turn.calls.length > 0 && request.toolChoice?.mode !== 'NONE') {
        const providerContent: GeminiContent | undefined =
          turn.parts.length > 0 ? { role: 'model', parts: turn.parts as GeminiPart[] } : undefined;
        return { kind: 'tool_calls', calls: turn.calls, ...(providerContent ? { providerContent } : {}), usage };
      }
      if (!turn.text) throw new AiError('AI_BAD_OUTPUT');
      return { kind: 'text', text: turn.text, usage };
    },
  };
}

/**
 * Sent as the key through the relay (D198). The SDK needs some key (without
 * one it falls back to Google Cloud credentials); the relay ignores it and
 * adds the real one, so the API never sends the real key.
 */
export const RELAY_PLACEHOLDER_KEY = 'relay-adds-the-key';

/**
 * The SDK client's settings. Direct: exactly as before D198, the key only.
 * Through the relay: the relay's URL as the base (the SDK appends
 * /v1/models/<model>:generateContent), the secret header, the placeholder
 * key, and the API version and Gemini API (not Vertex AI) pinned, so none of
 * the SDK's own environment variables can change where the calls go.
 */
export function geminiClientOptions(apiKey: string | undefined, relay: AiRelay | null): GoogleGenAIOptions {
  if (!relay) {
    // Never let the SDK fall back to a key or credentials of its own choosing.
    if (!apiKey) throw new AiError('AI_DISABLED');
    return { apiKey };
  }
  return {
    apiKey: RELAY_PLACEHOLDER_KEY,
    vertexai: false,
    httpOptions: {
      baseUrl: relay.url,
      apiVersion: AI_RELAY_GEMINI_API_VERSION,
      headers: { [AI_RELAY_SECRET_HEADER]: relay.secret },
    },
  };
}

/**
 * The one place the SDK is imported. Only called when AI_PROVIDER=gemini, a
 * model is set, and either a key or the relay (D198).
 */
export async function loadGeminiProvider(options: {
  apiKey: string | undefined;
  model: string;
  timeoutMs: number;
  relay: AiRelay | null;
}): Promise<AiProvider> {
  const { GoogleGenAI } = await import('@google/genai');
  const client = new GoogleGenAI(geminiClientOptions(options.apiKey, options.relay)) as unknown as GeminiClientLike;
  return createGeminiProvider({ client, model: options.model, timeoutMs: options.timeoutMs, via: options.relay ? 'relay' : 'direct' });
}
