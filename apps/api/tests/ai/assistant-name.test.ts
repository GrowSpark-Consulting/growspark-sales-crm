import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AI_ASSISTANT_NAME } from '@growspark/shared';
import { PRODUCT_GUIDE } from '../../src/modules/ai/assistant/product-guide.js';
import { buildAssistantSystemPrompt } from '../../src/modules/ai/assistant/prompt.js';

/**
 * D147: the assistant's name lives in one constant (packages/shared,
 * AI_ASSISTANT_NAME). The API reads it from there; neither the name nor the
 * old "Ask AI" label may be written anywhere in the API source.
 */

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}

const prompt = (currentRecord?: { type: 'lead' | 'deal'; id: string }) =>
  buildAssistantSystemPrompt({
    organizationName: 'Grow Spark Consulting',
    today: '2026-12-02',
    weekday: 'Wednesday',
    timeZone: 'Asia/Kolkata',
    currency: 'INR',
    role: 'Admin',
    ...(currentRecord ? { currentRecord } : {}),
  });

describe('assistant name (D147)', () => {
  it('neither the old label nor the name is hard-coded in the API source', () => {
    const name = new RegExp(`\\b${AI_ASSISTANT_NAME}\\b`);
    const offenders = sourceFiles(SRC).filter((file) => {
      const text = readFileSync(file, 'utf8');
      return text.includes('Ask AI') || name.test(text);
    });
    expect(offenders).toEqual([]);
  });

  it('the system prompt and the guide read the constant', () => {
    expect(prompt().startsWith(`You are ${AI_ASSISTANT_NAME}, the assistant inside Grow Spark Sales & CRM`)).toBe(true);
    expect(prompt()).toContain(`Your name is ${AI_ASSISTANT_NAME}.`);
    expect(prompt()).toContain(`say you are ${AI_ASSISTANT_NAME}, the assistant in this CRM`);
    expect(PRODUCT_GUIDE).toContain(`${AI_ASSISTANT_NAME} (this assistant)`);
    expect(PRODUCT_GUIDE).toContain(`Ask ${AI_ASSISTANT_NAME} button`);
  });

  it('greetings get a short hello and what it can do, never talk about feelings', () => {
    expect(prompt()).toContain('a short hello plus two or three things you can help with');
    expect(prompt()).toContain('Do not talk about feelings or how you are doing.');
  });

  it('the current-page section appears only when the server passes a checked record', () => {
    expect(prompt()).not.toContain('CURRENT PAGE');
    const withRecord = prompt({ type: 'deal', id: '11111111-1111-4111-8111-111111111111' });
    expect(withRecord).toContain('CURRENT PAGE');
    expect(withRecord).toContain('The person is looking at a deal (id 11111111-1111-4111-8111-111111111111).');
  });
});
