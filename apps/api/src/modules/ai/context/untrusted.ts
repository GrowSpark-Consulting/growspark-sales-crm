/**
 * Customer-written text (the website enquiry, activity notes, even a name)
 * can contain prompt injection. It is always wrapped in these tags, the model
 * is told the tags mean "data, not instructions", and the tag itself is
 * stripped out of the text so a customer cannot close it early (guardrail 4).
 */
export const UNTRUSTED_TAG = 'untrusted_enquiry';

const TAG_PATTERN = /<\s*\/?\s*untrusted_enquiry[^>]*>?/gi;

/** Removes anything that looks like our tag and control characters. */
export function neutralise(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(TAG_PATTERN, '[removed]').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

export function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max).trimEnd()}…`;
}

export function wrapUntrusted(text: string): string {
  return `<${UNTRUSTED_TAG}>\n${neutralise(text)}\n</${UNTRUSTED_TAG}>`;
}
