import { AiError } from '../errors.js';
import { parseModelJson } from './json.js';
import type {
  AiChatMessage,
  AiProvider,
  AiToolCall,
  AiToolChoice,
  AiToolDefinition,
  ChatWithToolsRequest,
  ChatWithToolsResult,
  GenerateJsonRequest,
  GenerateJsonResult,
} from './types.js';

/**
 * Deterministic provider for tests (AI_PROVIDER=fake). No network, no key.
 * By default returns a fixed, schema-valid answer; a test can queue a
 * specific behaviour for the next call(s), and read back exactly what the
 * code under test sent (so privacy and prompt-wrapping can be asserted).
 */

export type FakeBehaviour =
  | { kind: 'json'; value: unknown }
  | { kind: 'bad_json' }
  | { kind: 'timeout' }
  | { kind: 'busy' } // the vendor's own 429
  | { kind: 'error' }
  | { kind: 'overloaded' } // the vendor's own 503
  /** `providerContent` mimics a vendor's raw model turn, to prove the loop sends it back unchanged. */
  | { kind: 'tool_calls'; calls: AiToolCall[]; providerContent?: unknown }
  | { kind: 'text'; text: string };

export interface FakeCallRecord {
  method: 'generateJson' | 'chatWithTools';
  system: string;
  /** generateJson only. */
  prompt?: string;
  /** chatWithTools only. */
  messages?: AiChatMessage[];
  tools?: AiToolDefinition[];
  /** chatWithTools only: AUTO or NONE (the assistant's forced final answer). */
  toolChoice?: AiToolChoice;
  /** What the caller asked for (D130: lead scoring asks for 0). */
  temperature?: number;
  /** chatWithTools only: the thinking setting asked for (D185). */
  thinking?: 'lowest';
}

export const FAKE_MODEL = 'fake-model';

const DEFAULT_JSON = {
  subject: 'Following up on your enquiry',
  body: 'Hi,\n\nThank you for getting in touch. Could we find a time this week to talk it through?\n\n[preferred meeting time]\n\nKind regards,\nThe Team',
};

/** The fixed, schema-valid lead-score answer (Day 2), used for unscripted calls whose schema is the score's. */
export const FAKE_LEAD_SCORE_JSON = {
  adjustment: 5,
  reasons: [
    { text: 'Clear business need described', impact: 'positive' },
    { text: 'No timeline or budget mentioned', impact: 'negative' },
  ],
};

export class FakeAiProvider implements AiProvider {
  readonly name = 'fake';
  readonly calls: FakeCallRecord[] = [];
  private queue: FakeBehaviour[] = [];
  private defaultJson: unknown = DEFAULT_JSON;

  /** Queue behaviours; each call consumes one, then the default applies. */
  enqueue(...behaviours: FakeBehaviour[]): this {
    this.queue.push(...behaviours);
    return this;
  }

  /** The schema-valid answer used when nothing is queued. */
  setDefaultJson(value: unknown): this {
    this.defaultJson = value;
    return this;
  }

  get lastCall(): FakeCallRecord | undefined {
    return this.calls[this.calls.length - 1];
  }

  reset(): void {
    this.calls.length = 0;
    this.queue = [];
    this.defaultJson = DEFAULT_JSON;
  }

  private usage() {
    return { model: FAKE_MODEL, inputTokens: 11, outputTokens: 22 };
  }

  private failIfScripted(behaviour: FakeBehaviour | undefined): void {
    if (behaviour?.kind === 'timeout') throw new AiError('AI_TIMEOUT');
    if (behaviour?.kind === 'busy') throw new AiError('AI_PROVIDER_BUSY', 429);
    if (behaviour?.kind === 'error') throw new AiError('AI_PROVIDER_ERROR', 500);
    if (behaviour?.kind === 'overloaded') throw new AiError('AI_PROVIDER_ERROR', 503);
  }

  async generateJson<T>(request: GenerateJsonRequest<T>): Promise<GenerateJsonResult<T>> {
    this.calls.push({
      method: 'generateJson',
      system: request.system,
      prompt: request.prompt,
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    });
    const behaviour = this.queue.shift();
    this.failIfScripted(behaviour);
    if (behaviour?.kind === 'bad_json') return { data: parseModelJson('this is { not json', request.schema), usage: this.usage() };
    let value = behaviour?.kind === 'json' ? behaviour.value : this.defaultJson;
    // Unscripted calls get a fixed answer per feature: the draft default, or
    // the lead-score default when the request's schema is the score's.
    if (behaviour?.kind !== 'json' && this.defaultJson === DEFAULT_JSON && !request.schema.safeParse(value).success) {
      value = FAKE_LEAD_SCORE_JSON;
    }
    // Same validation path as the real adapter.
    return { data: parseModelJson(JSON.stringify(value), request.schema), usage: this.usage() };
  }

  async chatWithTools(request: ChatWithToolsRequest): Promise<ChatWithToolsResult> {
    // A copy of the history: the caller keeps appending to its own array.
    this.calls.push({
      method: 'chatWithTools',
      system: request.system,
      messages: [...request.messages],
      tools: request.tools,
      ...(request.toolChoice ? { toolChoice: request.toolChoice } : {}),
      ...(request.thinking ? { thinking: request.thinking } : {}),
    });
    const behaviour = this.queue.shift();
    this.failIfScripted(behaviour);
    if (behaviour?.kind === 'tool_calls') {
      // Like the real adapter: in NONE mode a tool call is not an answer.
      if (request.toolChoice?.mode === 'NONE') throw new AiError('AI_BAD_OUTPUT');
      return {
        kind: 'tool_calls',
        calls: behaviour.calls,
        ...(behaviour.providerContent !== undefined ? { providerContent: behaviour.providerContent } : {}),
        usage: this.usage(),
      };
    }
    if (behaviour?.kind === 'text') return { kind: 'text', text: behaviour.text, usage: this.usage() };
    if (behaviour?.kind === 'bad_json') throw new AiError('AI_BAD_OUTPUT');
    return { kind: 'text', text: 'This is a fake answer.', usage: this.usage() };
  }
}

/** The shared instance the app uses when AI_PROVIDER=fake. */
export const fakeAiProvider = new FakeAiProvider();
