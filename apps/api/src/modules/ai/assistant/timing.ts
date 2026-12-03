import { ASSISTANT_TOOL_NAMES, type AssistantFallbackReason, type AssistantToolName } from '@growspark/shared';
import { logger } from '../../../logger.js';
import { AiError } from '../errors.js';
import type { AiUsage } from '../provider/types.js';

/**
 * Timing for one assistant request (D185), logged once at info level when it
 * ends. Metadata only: durations, counts, token numbers, tool names from our
 * own list and failure classes. Never the question, the answer, tool
 * arguments or record data.
 */

/**
 * Why a model call failed:
 * timeout     no answer within AI_TIMEOUT_MS (ours) or the vendor's 408/504
 * quota       the vendor's 429 (RESOURCE_EXHAUSTED)
 * overloaded  the vendor's 503 (UNAVAILABLE)
 * org_busy    our own per-minute guard (AI_ORG_BUSY), no vendor call made
 * rate_limited our own hourly/daily limit (AI_RATE_LIMITED), no vendor call made
 * bad_output  the model answered with nothing usable
 * other       anything else (another vendor status, a bug)
 */
export type AiFailureClass = 'timeout' | 'quota' | 'overloaded' | 'org_busy' | 'rate_limited' | 'bad_output' | 'other';

export interface AiFailure {
  failure: AiFailureClass;
  /** The vendor's HTTP status when it sent one; null otherwise. */
  httpStatus: number | null;
}

export function classifyAiFailure(err: unknown): AiFailure {
  if (!(err instanceof AiError)) return { failure: 'other', httpStatus: null };
  const status = err.providerStatus;
  const httpStatus = typeof status === 'number' ? status : null;
  switch (err.code) {
    case 'AI_TIMEOUT':
      return { failure: 'timeout', httpStatus };
    case 'AI_PROVIDER_BUSY':
      return { failure: 'quota', httpStatus: httpStatus ?? 429 };
    case 'AI_ORG_BUSY':
      return { failure: 'org_busy', httpStatus: null };
    case 'AI_RATE_LIMITED':
      return { failure: 'rate_limited', httpStatus: null };
    case 'AI_BAD_OUTPUT':
      return { failure: 'bad_output', httpStatus: null };
    default:
      if (status === 503 || status === 'UNAVAILABLE') return { failure: 'overloaded', httpStatus: 503 };
      return { failure: 'other', httpStatus };
  }
}

/** Only these are worth one more try: a 503 or a timeout. Never a 429 (D185). */
export function isTransientFailure(failure: AiFailureClass): boolean {
  return failure === 'overloaded' || failure === 'timeout';
}

/** Which fallback wording the person sees (D186). */
export function fallbackReasonFor(failure: AiFailureClass | null): AssistantFallbackReason {
  switch (failure) {
    case 'overloaded':
    case 'org_busy':
      return 'busy';
    case 'timeout':
      return 'slow';
    case 'quota':
    case 'rate_limited':
      return 'limit';
    default:
      return 'error';
  }
}

export interface ProviderCallTiming {
  round: number;
  attempt: number;
  /** The whole call: our limit checks, the vendor call and the usage row. */
  ms: number;
  /** The vendor call alone; null when it never started (blocked by our limits). */
  providerMs: number | null;
  ok: boolean;
  failure?: AiFailureClass;
  httpStatus?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  thinkingTokens?: number | null;
}

export interface ToolTiming {
  round: number;
  /** Our own tool name, or "unknown" for a name the model made up. */
  tool: AssistantToolName | 'unknown';
  ms: number;
  /** "ok", or the error code the model was given (not_allowed, invalid_arguments...). */
  outcome: string;
}

export type AssistantOutcome = 'answered' | 'fallback' | 'error';

const KNOWN_TOOLS = new Set<string>(ASSISTANT_TOOL_NAMES);

export function toolLogName(name: string): AssistantToolName | 'unknown' {
  return KNOWN_TOOLS.has(name) ? (name as AssistantToolName) : 'unknown';
}

export class AssistantTrace {
  private readonly started: number;
  readonly calls: ProviderCallTiming[] = [];
  readonly tools: ToolTiming[] = [];
  rounds = 0;
  retries = 0;
  lastFailure: AiFailure | null = null;

  constructor(private readonly now: () => number = Date.now) {
    this.started = now();
  }

  elapsedMs(): number {
    return this.now() - this.started;
  }

  callOk(round: number, attempt: number, ms: number, providerMs: number | null, usage: AiUsage): void {
    this.calls.push({
      round,
      attempt,
      ms,
      providerMs,
      ok: true,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      thinkingTokens: usage.thinkingTokens ?? null,
    });
  }

  callFailed(round: number, attempt: number, ms: number, providerMs: number | null, failure: AiFailure): void {
    this.lastFailure = failure;
    this.calls.push({ round, attempt, ms, providerMs, ok: false, failure: failure.failure, httpStatus: failure.httpStatus });
  }

  tool(entry: ToolTiming): void {
    this.tools.push(entry);
  }

  /** The one log line per request. */
  entry(outcome: AssistantOutcome, failure: AiFailure | null) {
    const sum = (key: 'inputTokens' | 'outputTokens' | 'thinkingTokens') => {
      const values = this.calls.map((call) => call[key]).filter((value): value is number => typeof value === 'number');
      return values.length > 0 ? values.reduce((total, value) => total + value, 0) : null;
    };
    return {
      outcome,
      totalMs: this.elapsedMs(),
      providerCalls: this.calls.length,
      providerMs: this.calls.reduce((total, call) => total + (call.providerMs ?? 0), 0),
      toolRounds: this.rounds,
      toolCalls: this.tools.length,
      toolMs: this.tools.reduce((total, tool) => total + tool.ms, 0),
      retries: this.retries,
      tokens: { input: sum('inputTokens'), output: sum('outputTokens'), thinking: sum('thinkingTokens') },
      failure: failure ? failure.failure : null,
      httpStatus: failure ? failure.httpStatus : null,
      calls: this.calls,
      tools: this.tools,
    };
  }

  finish(outcome: AssistantOutcome, failure: AiFailure | null = null): void {
    logger.info({ assistantTiming: this.entry(outcome, failure) }, 'assistant request timing');
  }
}
