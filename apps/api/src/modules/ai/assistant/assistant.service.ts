import { z } from 'zod';
import {
  ASSISTANT_MAX_CALLS_PER_QUESTION,
  ASSISTANT_MAX_TOOL_ROUNDS,
  ASSISTANT_FALLBACK_LEAD,
  ASSISTANT_REPLY_MAX,
  PERMISSIONS,
  ROLES,
  hasPermission,
  type AssistantBlock,
  type AssistantContext,
  type AssistantFallbackReason,
  type AssistantLink,
  type AssistantTaskProposal,
  type AssistantRequest,
  type AssistantResponse,
  type AssistantToolName,
} from '@growspark/shared';
import { prisma } from '../../../db/prisma.js';
import { logger } from '../../../logger.js';
import { ApiError } from '../../../middleware/error-handler.js';
import type { RequestContext } from '../../../lib/context.js';
import { scoped } from '../../../lib/scoped.js';
import { AiError } from '../errors.js';
import { getAiProvider } from '../provider/index.js';
import type { AiChatMessage, AiToolCall, AiToolDefinition, ChatWithToolsResult } from '../provider/types.js';
import { getAiConfig } from '../config.js';
import { assertAiHeadroom, runAiCall } from '../usage.js';
import { TAG_PATTERN, ToolArgumentError, plain, todayKey } from './format.js';
import { splitAnswer } from './answer.js';
import { blockHasData, describeBlock } from './blocks.js';
import { buildAssistantSystemPrompt } from './prompt.js';
import { ASSISTANT_TOOLS, findTool, type AssistantTool, type ToolContext, type ToolOutput } from './tools.js';
import { AssistantTrace, classifyAiFailure, fallbackReasonFor, isTransientFailure, toolLogName, type AiFailure } from './timing.js';

/**
 * The AI CRM assistant (AI Day 3, D111, D134-D141; D178-D181). It never writes:
 * the question goes to the model with the tool list; each tool call the model
 * asks for is validated, permission-checked and run by our code; at most
 * ASSISTANT_MAX_TOOL_ROUNDS rounds, then one last call with tool calling off.
 * The answer's display (one table or chart), follow-up questions and any task
 * proposal come from the same calls: displays and proposals are built by the
 * tools from real rows, the model only picks a display by id. A proposed task
 * is saved only when the person confirms it on a card (the web app then calls
 * the normal activities API). Every model call goes through runAiCall (limits,
 * one metadata-only usage row). Nothing about the conversation is stored (D111).
 *
 * Speed (D185): the model is asked for its lowest thinking level; the calls
 * of one round run in parallel; a 503 or a timeout is retried once when the
 * question's time budget allows (never a 429); and one metadata-only timing
 * line is logged per request.
 */

const META = { feature: 'ASSISTANT' as const };
/** Parallel calls in one round beyond this are answered with an error, not run. */
export const MAX_CALLS_PER_ROUND = 5;
const MAX_LINKS = 10;
const TEMPERATURE = 0.2;
const MAX_OUTPUT_TOKENS = 2048;

/**
 * The retry rule (D185). The time budget for one question is the existing
 * worst case, AI_TIMEOUT_MS for each of the ASSISTANT_MAX_CALLS_PER_QUESTION
 * calls: a retry happens only if the time spent so far, the pause and one more
 * full call still fit inside it, so it never makes a question slower than it
 * could already be. At most one retry per question. `retryDelayMs` is
 * changeable for tests only.
 */
export const assistantRetry = { retryDelayMs: 800 };

export function retryFits(elapsedMs: number, timeoutMs: number, delayMs: number): boolean {
  return elapsedMs + delayMs + timeoutMs <= timeoutMs * ASSISTANT_MAX_CALLS_PER_QUESTION;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Guardrail 4: the model's text is validated before use. Echoed tags are removed; the length is capped. */
const replySchema = z
  .string()
  .transform((text) => text.replace(TAG_PATTERN, '').trim())
  .pipe(z.string().min(1))
  .transform((text) => (text.length <= ASSISTANT_REPLY_MAX ? text : `${text.slice(0, ASSISTANT_REPLY_MAX - 1).trimEnd()}…`));

interface ToolRun {
  /** What goes back to the model. */
  result: Record<string, unknown>;
  /** Set only when the tool ran and returned data. */
  ran?: { tool: AssistantTool; output: ToolOutput };
}

function toolError(error: string, message: string): Record<string, unknown> {
  return { error, message };
}

/** Runs one tool call. Never throws: every problem becomes a result the model can explain. */
export async function runAssistantTool(tc: ToolContext, call: AiToolCall): Promise<ToolRun> {
  const tool = findTool(call.name);
  if (!tool) return { result: toolError('unknown_tool', `There is no tool called "${plain(call.name, 40)}".`) };

  const parsed = tool.args.safeParse(call.args ?? {});
  if (!parsed.success) {
    const problems = parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`);
    return { result: toolError('invalid_arguments', `Invalid arguments for ${tool.name}. ${problems.join('; ')}`) };
  }
  if (!tool.allowed(tc.ctx, parsed.data)) {
    return { result: toolError('not_allowed', tool.deniedMessage ?? "You don't have access to this data.") };
  }
  try {
    const output = await tool.run(tc, parsed.data);
    return { result: output.data, ran: { tool, output } };
  } catch (err) {
    if (err instanceof ToolArgumentError) return { result: toolError('invalid_arguments', err.message) };
    if (err instanceof ApiError && err.statusCode === 404) return { result: toolError('not_found', 'No record with that id was found.') };
    if (err instanceof ApiError && err.statusCode === 403) return { result: toolError('not_allowed', "You don't have access to this data.") };
    logger.error({ err, tool: tool.name }, 'assistant tool failed');
    return { result: toolError('failed', 'This lookup failed. Tell the user it could not be checked right now.') };
  }
}

/**
 * Links come only from tool results (never from the model's text), so every
 * link is a real record the user may open. Records the answer mentions by
 * name come first; if it names none, all found records are offered.
 */
function chooseLinks(reply: string, found: AssistantLink[]): AssistantLink[] {
  const text = reply.toLowerCase();
  const mentioned = found.filter((link) => link.label.length > 1 && text.includes(link.label.toLowerCase()));
  return (mentioned.length > 0 ? mentioned : found).slice(0, MAX_LINKS);
}

/**
 * The record page the user is on (D150). Only the type and id come from the
 * browser; the record is used only if this role may read that kind of record
 * and it belongs to this organisation. Otherwise it is ignored silently (no
 * error, so the answer never reveals whether some other organisation's id
 * exists).
 */
export async function verifiedCurrentRecord(
  ctx: RequestContext,
  context: AssistantContext | undefined,
): Promise<{ type: AssistantContext['recordType']; id: string } | undefined> {
  if (!context) return undefined;
  const { recordType, recordId } = context;
  const permission = recordType === 'lead' ? PERMISSIONS.LEADS_READ : PERMISSIONS.DEALS_READ;
  if (!hasPermission(ctx.role, permission)) return undefined;
  const where = { id: recordId, ...scoped(ctx) };
  const found =
    recordType === 'lead'
      ? await prisma.lead.findFirst({ where, select: { id: true } })
      : await prisma.deal.findFirst({ where, select: { id: true } });
  return found ? { type: recordType, id: found.id } : undefined;
}

/** Our own reply when the AI cannot finish: why, in plain words (D186), then what the lookups found. */
export function fallbackReply(reason: AssistantFallbackReason, summaries: string[]): string {
  return [ASSISTANT_FALLBACK_LEAD[reason], ...summaries.slice(0, 10).map((line) => `- ${line}`)].join('\n');
}

export async function askAssistant(ctx: RequestContext, request: AssistantRequest, now = new Date()): Promise<AssistantResponse['data']> {
  const trace = new AssistantTrace();
  try {
    const data = await answerQuestion(ctx, request, now, trace);
    trace.finish(data.fallback ? 'fallback' : 'answered', data.fallback ? trace.lastFailure : null);
    return data;
  } catch (err) {
    trace.finish('error', classifyAiFailure(err));
    throw err;
  }
}

async function answerQuestion(
  ctx: RequestContext,
  request: AssistantRequest,
  now: Date,
  trace: AssistantTrace,
): Promise<AssistantResponse['data']> {
  // Room for the worst case (4 tool rounds + the answer) before anything starts (D137).
  await assertAiHeadroom(ctx, META, ASSISTANT_MAX_CALLS_PER_QUESTION);

  const organization = await prisma.organization.findUniqueOrThrow({
    where: { id: ctx.orgId },
    select: { name: true, timezone: true, currency: true },
  });
  const currentRecord = await verifiedCurrentRecord(ctx, request.context);
  const tc: ToolContext = {
    ctx,
    now,
    timeZone: organization.timezone,
    currency: organization.currency,
    ...(currentRecord ? { currentRecord } : {}),
  };
  const system = buildAssistantSystemPrompt({
    organizationName: plain(organization.name, 80) ?? 'your organisation',
    today: todayKey(now, organization.timezone),
    weekday: new Intl.DateTimeFormat('en-GB', { timeZone: organization.timezone, weekday: 'long' }).format(now),
    timeZone: organization.timezone,
    currency: organization.currency,
    role: ctx.role === ROLES.ADMIN ? 'Admin' : 'Staff',
    ...(currentRecord ? { currentRecord } : {}),
  });
  const tools: AiToolDefinition[] = ASSISTANT_TOOLS.map(({ name, description, parameters }) => ({ name, description, parameters }));

  // The conversation starts with the user's turn; earlier answers are context only.
  const firstUser = request.messages.findIndex((message) => message.role === 'user');
  const history: AiChatMessage[] = request.messages.slice(firstUser).map((message) => ({ role: message.role, content: message.content }));

  const question = request.messages[request.messages.length - 1]!.content;
  const toolsUsed: AssistantToolName[] = [];
  const found = new Map<string, AssistantLink>();
  const summaries: string[] = [];
  /** Displays the tools offered, by the id the model sees ("b1", "b2"...). */
  const displays = new Map<string, AssistantBlock>();
  let lastDisplay: AssistantBlock | null = null;
  let action: AssistantTaskProposal | null = null;
  let rounds = 0;
  let retried = false;

  // Our own reply: the last display the tools offered (real rows), no follow-ups.
  const fallback = (failure: AiFailure | null): AssistantResponse['data'] => {
    const reason = fallbackReasonFor(failure?.failure ?? null);
    return {
      reply: fallbackReply(reason, summaries),
      links: [...found.values()].slice(0, MAX_LINKS),
      toolsUsed,
      fallback: true,
      fallbackReason: reason,
      block: lastDisplay,
      followUps: [],
      action,
    };
  };

  /** One model call through runAiCall, timed; a 503 or a timeout is tried once more if the budget allows. */
  const callModel = async (forceAnswer: boolean): Promise<ChatWithToolsResult> => {
    for (let attempt = 1; ; attempt += 1) {
      const started = Date.now();
      let providerMs: number | null = null;
      try {
        const { value } = await runAiCall(ctx, META, async () => {
          const provider = await getAiProvider();
          const providerStarted = Date.now();
          try {
            const value = await provider.chatWithTools({
              system,
              messages: history,
              tools,
              toolChoice: { mode: forceAnswer ? 'NONE' : 'AUTO' },
              temperature: TEMPERATURE,
              maxOutputTokens: MAX_OUTPUT_TOKENS,
              thinking: 'lowest',
            });
            return { value, usage: value.usage };
          } finally {
            providerMs = Date.now() - providerStarted;
          }
        });
        trace.callOk(rounds, attempt, Date.now() - started, providerMs, value.usage);
        return value;
      } catch (err) {
        const failure = classifyAiFailure(err);
        trace.callFailed(rounds, attempt, Date.now() - started, providerMs, failure);
        const { retryDelayMs } = assistantRetry;
        if (err instanceof AiError && !retried && isTransientFailure(failure.failure) && retryFits(trace.elapsedMs(), getAiConfig().timeoutMs, retryDelayMs)) {
          retried = true;
          trace.retries += 1;
          if (retryDelayMs > 0) await sleep(retryDelayMs);
          continue;
        }
        throw err;
      }
    }
  };

  for (;;) {
    const forceAnswer = rounds >= ASSISTANT_MAX_TOOL_ROUNDS;
    let result: ChatWithToolsResult;
    try {
      result = await callModel(forceAnswer);
    } catch (err) {
      // Something was already found: answer with it rather than an error.
      if (err instanceof AiError && summaries.length > 0) return fallback(classifyAiFailure(err));
      throw err;
    }

    if (result.kind === 'text') {
      const { reply: text, meta } = splitAnswer(result.text, question);
      const reply = replySchema.safeParse(text);
      if (!reply.success) {
        if (summaries.length > 0) return fallback({ failure: 'bad_output', httpStatus: null });
        throw new AiError('AI_BAD_OUTPUT');
      }
      return {
        reply: reply.data,
        links: chooseLinks(reply.data, [...found.values()]),
        toolsUsed,
        fallback: false,
        fallbackReason: null,
        // Exactly one display, and only one a tool offered: an unknown id shows nothing.
        block: meta.show ? (displays.get(meta.show) ?? null) : null,
        followUps: meta.followUps,
        action,
      };
    }
    // Tool calling was off: the providers never return calls then; be safe anyway.
    if (forceAnswer) return fallback({ failure: 'bad_output', httpStatus: null });

    rounds += 1;
    trace.rounds = rounds;
    history.push({ role: 'assistant_tool_calls', calls: result.calls, ...(result.providerContent !== undefined ? { providerContent: result.providerContent } : {}) });
    // The lookups of one round run in parallel (D185); each still has its own
    // argument check and permission check in runAssistantTool. Results are
    // handled in the model's order, so display ids stay stable.
    const round = rounds;
    const runs = await Promise.all(
      result.calls.slice(0, MAX_CALLS_PER_ROUND).map(async (call) => {
        const started = Date.now();
        const run = await runAssistantTool(tc, call);
        const outcome = typeof run.result.error === 'string' && !run.ran ? run.result.error : 'ok';
        trace.tool({ round, tool: toolLogName(call.name), ms: Date.now() - started, outcome });
        return run;
      }),
    );
    for (const [index, call] of result.calls.entries()) {
      const run: ToolRun =
        runs[index] ?? { result: toolError('too_many_calls', `Only ${MAX_CALLS_PER_ROUND} lookups at a time. Ask again for the rest if needed.`) };
      let toolResult = run.result;
      if (run.ran) {
        const { output } = run.ran;
        if (!toolsUsed.includes(run.ran.tool.name)) toolsUsed.push(run.ran.tool.name);
        for (const link of output.links) found.set(`${link.type}:${link.id}`, link);
        summaries.push(output.summary);
        if (output.action) action = output.action;
        // An empty table or a one-point chart is never offered (D186).
        const blocks = (output.blocks ?? []).filter(blockHasData);
        if (blocks.length > 0) {
          const offered = blocks.map((block) => {
            const id = `b${displays.size + 1}`;
            displays.set(id, block);
            lastDisplay = block;
            return { id, shows: describeBlock(block) };
          });
          toolResult = { ...toolResult, display: offered };
        }
      }
      history.push({ role: 'tool', name: call.name, ...(call.id ? { callId: call.id } : {}), result: toolResult });
    }
  }
}
