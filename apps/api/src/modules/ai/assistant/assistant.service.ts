import { z } from 'zod';
import {
  ASSISTANT_MAX_CALLS_PER_QUESTION,
  ASSISTANT_MAX_TOOL_ROUNDS,
  ASSISTANT_REPLY_MAX,
  PERMISSIONS,
  ROLES,
  hasPermission,
  type AssistantContext,
  type AssistantLink,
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
import { assertAiHeadroom, runAiCall } from '../usage.js';
import { ToolArgumentError, plain, todayKey } from './format.js';
import { buildAssistantSystemPrompt } from './prompt.js';
import { ASSISTANT_TOOLS, findTool, type AssistantTool, type ToolContext, type ToolOutput } from './tools.js';

/**
 * The AI CRM assistant (AI Day 3, D111, D134-D141). Read-only. The question
 * goes to the model with the tool list; each tool call the model asks for is
 * validated, permission-checked and run by our code; at most
 * ASSISTANT_MAX_TOOL_ROUNDS rounds, then one last call with tool calling off.
 * Every model call goes through runAiCall (limits, one metadata-only usage
 * row). Nothing about the conversation is stored (D111).
 */

const META = { feature: 'ASSISTANT' as const };
/** Parallel calls in one round beyond this are answered with an error, not run. */
export const MAX_CALLS_PER_ROUND = 5;
const MAX_LINKS = 10;
const TEMPERATURE = 0.2;
const MAX_OUTPUT_TOKENS = 2048;

const TAG_PATTERN = /<\s*\/?\s*untrusted_(?:data|enquiry)[^>]*>?/gi;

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
    return { result: toolError('not_allowed', "You don't have access to this data.") };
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

function fallbackReply(summaries: string[]): string {
  return ['I could not finish the answer, but here is what I found:', ...summaries.slice(0, 10).map((line) => `- ${line}`)].join('\n');
}

export async function askAssistant(ctx: RequestContext, request: AssistantRequest, now = new Date()): Promise<AssistantResponse['data']> {
  // Room for the worst case (4 tool rounds + the answer) before anything starts (D137).
  await assertAiHeadroom(ctx, META, ASSISTANT_MAX_CALLS_PER_QUESTION);

  const organization = await prisma.organization.findUniqueOrThrow({
    where: { id: ctx.orgId },
    select: { name: true, timezone: true, currency: true },
  });
  const tc: ToolContext = { ctx, now, timeZone: organization.timezone, currency: organization.currency };
  const currentRecord = await verifiedCurrentRecord(ctx, request.context);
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

  const toolsUsed: AssistantToolName[] = [];
  const found = new Map<string, AssistantLink>();
  const summaries: string[] = [];
  let rounds = 0;

  const fallback = (): AssistantResponse['data'] => ({
    reply: fallbackReply(summaries),
    links: [...found.values()].slice(0, MAX_LINKS),
    toolsUsed,
    fallback: true,
  });

  for (;;) {
    const forceAnswer = rounds >= ASSISTANT_MAX_TOOL_ROUNDS;
    let result: ChatWithToolsResult;
    try {
      ({ value: result } = await runAiCall(ctx, META, async () => {
        const provider = await getAiProvider();
        const value = await provider.chatWithTools({
          system,
          messages: history,
          tools,
          toolChoice: { mode: forceAnswer ? 'NONE' : 'AUTO' },
          temperature: TEMPERATURE,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
        });
        return { value, usage: value.usage };
      }));
    } catch (err) {
      // Something was already found: answer with it rather than an error.
      if (err instanceof AiError && summaries.length > 0) return fallback();
      throw err;
    }

    if (result.kind === 'text') {
      const reply = replySchema.safeParse(result.text);
      if (!reply.success) {
        if (summaries.length > 0) return fallback();
        throw new AiError('AI_BAD_OUTPUT');
      }
      return { reply: reply.data, links: chooseLinks(reply.data, [...found.values()]), toolsUsed, fallback: false };
    }
    // Tool calling was off: the providers never return calls then; be safe anyway.
    if (forceAnswer) return fallback();

    rounds += 1;
    history.push({ role: 'assistant_tool_calls', calls: result.calls, ...(result.providerContent !== undefined ? { providerContent: result.providerContent } : {}) });
    for (const [index, call] of result.calls.entries()) {
      const run =
        index < MAX_CALLS_PER_ROUND
          ? await runAssistantTool(tc, call)
          : { result: toolError('too_many_calls', `Only ${MAX_CALLS_PER_ROUND} lookups at a time. Ask again for the rest if needed.`) };
      history.push({ role: 'tool', name: call.name, ...(call.id ? { callId: call.id } : {}), result: run.result });
      if (run.ran) {
        if (!toolsUsed.includes(run.ran.tool.name)) toolsUsed.push(run.ran.tool.name);
        for (const link of run.ran.output.links) found.set(`${link.type}:${link.id}`, link);
        summaries.push(run.ran.output.summary);
      }
    }
  }
}
