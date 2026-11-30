import type { ZodType } from 'zod';
import { AiError } from '../errors.js';

/**
 * Turns the model's raw text into a validated value. Anything that is not
 * JSON, or does not match the schema, is AI_BAD_OUTPUT (guardrail 4: every
 * model output is validated before use). Shared by the Gemini and fake
 * providers so both behave identically.
 */
export function parseModelJson<T>(text: string | undefined | null, schema: ZodType<T>): T {
  if (!text || text.trim() === '') throw new AiError('AI_BAD_OUTPUT');
  // JSON mode normally returns bare JSON; tolerate a ```json fence just in case.
  const unfenced = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(unfenced);
  } catch {
    throw new AiError('AI_BAD_OUTPUT');
  }
  const result = schema.safeParse(parsed);
  if (!result.success) throw new AiError('AI_BAD_OUTPUT');
  return result.data;
}
