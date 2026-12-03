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
  /** Tokens the model spent thinking, when the vendor reports them (for timing logs only). */
  thinkingTokens?: number | null;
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
  /** The vendor's id for this call, when it sends one; echoed back with the result. */
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export type AiChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string }
  /**
   * The model asked for these tools (kept in the history so the next call makes
   * sense). `providerContent` is the model's turn exactly as the vendor sent it
   * (opaque to CRM code). The adapter that produced it sends it back unchanged,
   * which some models require (Gemini 3: thought signatures, D134).
   */
  | { role: 'assistant_tool_calls'; calls: AiToolCall[]; providerContent?: unknown }
  /** Our code's answer to one tool call. `callId` matches AiToolCall.id when there was one. */
  | { role: 'tool'; name: string; callId?: string; result: unknown };

/**
 * AUTO: the model may call a tool or answer. NONE: the model must answer in
 * text (the assistant's forced final answer). `allowedNames` limits AUTO to
 * some of the declared tools.
 */
export interface AiToolChoice {
  mode: 'AUTO' | 'NONE';
  allowedNames?: string[];
}

export interface ChatWithToolsRequest {
  system: string;
  messages: AiChatMessage[];
  tools: AiToolDefinition[];
  /** Defaults to AUTO with every declared tool. */
  toolChoice?: AiToolChoice;
  temperature?: number;
  maxOutputTokens?: number;
  /**
   * "lowest": ask for the least thinking the model allows (the assistant, D185).
   * Left out: the model's own default.
   */
  thinking?: 'lowest';
}

export type ChatWithToolsResult = (
  | { kind: 'text'; text: string }
  | { kind: 'tool_calls'; calls: AiToolCall[]; providerContent?: unknown }
) & { usage: AiUsage };

export interface AiProvider {
  readonly name: string;
  /** Throws AiError (AI_TIMEOUT, AI_PROVIDER_BUSY, AI_BAD_OUTPUT, AI_PROVIDER_ERROR). */
  generateJson<T>(request: GenerateJsonRequest<T>): Promise<GenerateJsonResult<T>>;
  /** Used by the assistant (Day 3). Same error contract. */
  chatWithTools(request: ChatWithToolsRequest): Promise<ChatWithToolsResult>;
}
