import { z } from 'zod';
import { ASSISTANT_FOLLOW_UP_LENGTH_MAX, ASSISTANT_FOLLOW_UP_MAX } from '@growspark/shared';
import { ANSWER_META_TAG, TAG_PATTERN } from './format.js';

/**
 * The model's final answer carries its extras in the SAME call (D178): it ends
 * with one line
 *
 *   <answer_meta>{"show": "b1", "follow_ups": ["Show only overdue", "..."]}</answer_meta>
 *
 * naming the one display it chose (offered in a tool result) and up to three
 * next questions. Parsing is lenient: a missing, broken or odd trailer means
 * no display and no follow-ups, never an error, and the trailer itself is
 * always removed from what the person reads.
 */

export interface AnswerMeta {
  /** A display id from a tool result ("b1"), or null. */
  show: string | null;
  followUps: string[];
}

export interface SplitAnswer {
  reply: string;
  meta: AnswerMeta;
}

const META_BLOCK = new RegExp(`<\\s*${ANSWER_META_TAG}\\s*>([\\s\\S]*?)(?:<\\s*/\\s*${ANSWER_META_TAG}\\s*>|$)`, 'gi');

const metaSchema = z.object({
  show: z
    .preprocess((value) => (typeof value === 'string' && value.trim() !== '' && value.trim().toLowerCase() !== 'null' ? value.trim() : null), z.string().nullable())
    .catch(null),
  follow_ups: z.array(z.unknown()).catch([]),
});

/** A chip the person can click to ask it. Plain words only: no tags, links, code or line breaks. */
export function cleanFollowUps(candidates: readonly unknown[], question?: string): string[] {
  const asked = question?.trim().toLowerCase();
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const text = candidate.replace(/\s+/g, ' ').trim().replace(/^[-*•\d.)\s]+/, '').trim();
    if (text.length < 2 || text.length > ASSISTANT_FOLLOW_UP_LENGTH_MAX) continue;
    if (/[<>{}`]|https?:|www\./i.test(text)) continue;
    const key = text.toLowerCase();
    if (seen.has(key) || key === asked) continue;
    seen.add(key);
    kept.push(text);
    if (kept.length === ASSISTANT_FOLLOW_UP_MAX) break;
  }
  return kept;
}

function parseMeta(raw: string, question?: string): AnswerMeta {
  const json = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  try {
    const parsed = metaSchema.safeParse(JSON.parse(json));
    if (!parsed.success) return { show: null, followUps: [] };
    return { show: parsed.data.show, followUps: cleanFollowUps(parsed.data.follow_ups, question) };
  } catch {
    return { show: null, followUps: [] };
  }
}

export function splitAnswer(text: string, question?: string): SplitAnswer {
  let last: string | null = null;
  const withoutMeta = text.replace(META_BLOCK, (_match, inner: string) => {
    last = inner;
    return '';
  });
  const reply = withoutMeta
    .replace(TAG_PATTERN, '')
    // A trailer the model put in a code fence leaves an empty fence behind.
    .replace(/```(?:json)?\s*```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { reply, meta: last === null ? { show: null, followUps: [] } : parseMeta(last, question) };
}
