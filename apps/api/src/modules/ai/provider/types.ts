import type { ZodType } from 'zod';

/**
 * The only AI surface the CRM code is allowed to use (guardrail 1). Nothing
 * outside provider/gemini.ts knows which vendor is behind it.
 */

export interface AiUsage {
  /** The model id that actually answered. */
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface GenerateJsonRequest<T> {
  system: string;
  prompt: string;
  /** The model's JSON is parsed and validated with this; a mismatch is AI_BAD_OUTPUT. */
  schema: ZodType<T>;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface GenerateJsonResult<T> {
  data: T;
  usage: AiUsage;
}

/** A tool the model may ask for. `parameters` is a JSON Schema object. */
export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiToolCall {
  name: string;
  args: Record<string, unknown>;
}

export type AiChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string }
  /** The model asked for these tools (kept in the history so the next call makes sense). */
  | { role: 'assistant_tool_calls'; calls: AiToolCall[] }
  /** Our code's answer to one tool call. */
  | { role: 'tool'; name: string; result: unknown };

export interface ChatWithToolsRequest {
  system: string;
  messages: AiChatMessage[];
  tools: AiToolDefinition[];
  temperature?: number;
  maxOutputTokens?: number;
}

export type ChatWithToolsResult = (
  | { kind: 'text'; text: string }
  | { kind: 'tool_calls'; calls: AiToolCall[] }
) & { usage: AiUsage };

export interface AiProvider {
  readonly name: string;
  /** Throws AiError (AI_TIMEOUT, AI_PROVIDER_BUSY, AI_BAD_OUTPUT, AI_PROVIDER_ERROR). */
  generateJson<T>(request: GenerateJsonRequest<T>): Promise<GenerateJsonResult<T>>;
  /** Used by the assistant (Day 3). Same error contract. */
  chatWithTools(request: ChatWithToolsRequest): Promise<ChatWithToolsResult>;
}
