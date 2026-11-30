import { describe, expect, it } from 'vitest';
import { leadScoreModelOutputSchema } from '@growspark/shared';
import {
  UNQUALIFIED_REASON,
  bandFor,
  combineScore,
  computeRulesScore,
  rulesOnlyReasons,
  sourcePoints,
  withUnqualifiedReason,
  type LeadScoreFacts,
} from '../../src/modules/ai/leadScore/rules.js';
import { LEAD_SCORE_CONFIG } from '../../src/modules/ai/leadScore/scoring-config.js';

/**
 * The rules half of the lead score is pure: these tests need no database and
 * no AI. Every expected number comes from scoring-config.ts (D116).
 */

const NOW = new Date('2026-11-30T12:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

const EMPTY: LeadScoreFacts = {
  hasEmail: false,
  hasPhone: false,
  hasJobTitle: false,
  hasCompanyName: false,
  hasWebsiteOrIndustry: false,
  hasBudgetOrTimeline: false,
  enquiryChars: 0,
  sourceName: 'LinkedIn',
  status: 'NEW',
  lastActivityAt: null,
  hasCompletedCallOrMeeting: false,
};

const FULL: LeadScoreFacts = {
  hasEmail: true,
  hasPhone: true,
  hasJobTitle: true,
  hasCompanyName: true,
  hasWebsiteOrIndustry: true,
  hasBudgetOrTimeline: true,
  enquiryChars: 250,
  sourceName: 'Website',
  status: 'QUALIFIED',
  lastActivityAt: daysAgo(1),
  hasCompletedCallOrMeeting: true,
};

const pointsOf = (facts: Partial<LeadScoreFacts>, signal: string) =>
  computeRulesScore({ ...EMPTY, ...facts }, NOW).lines.find((line) => line.signal === signal)!.points;

describe('lead score rules: config', () => {
  it('the six group maximums add up to exactly 100', () => {
    const c = LEAD_SCORE_CONFIG;
    expect(c.contact.max + c.company.max + c.enquiry.max + c.source.max + c.engagement.max + c.status.max).toBe(100);
  });

  it('a lead with every signal at its best scores exactly 100', () => {
    expect(computeRulesScore(FULL, NOW).points).toBe(100);
  });

  it('a lead with nothing scores only the "other source" and NEW status points', () => {
    expect(computeRulesScore(EMPTY, NOW).points).toBe(5 + 3);
  });

  it('is deterministic: the same facts and time always give the same result', () => {
    expect(computeRulesScore(FULL, NOW)).toEqual(computeRulesScore(FULL, NOW));
  });
});

describe('lead score rules: each signal', () => {
  it('contact details: email 5, phone 5, job title 5', () => {
    expect(pointsOf({ hasEmail: true }, 'contact')).toBe(5);
    expect(pointsOf({ hasEmail: true, hasPhone: true }, 'contact')).toBe(10);
    expect(pointsOf({ hasEmail: true, hasPhone: true, hasJobTitle: true }, 'contact')).toBe(15);
  });

  it('company details: name 5, website or industry 5, budget or timeline 5 (in place of company size)', () => {
    expect(pointsOf({ hasCompanyName: true }, 'company')).toBe(5);
    expect(pointsOf({ hasWebsiteOrIndustry: true }, 'company')).toBe(5);
    expect(pointsOf({ hasBudgetOrTimeline: true }, 'company')).toBe(5);
    expect(pointsOf({ hasCompanyName: true, hasWebsiteOrIndustry: true, hasBudgetOrTimeline: true }, 'company')).toBe(15);
  });

  it('enquiry detail: 200+ characters 20, 50-199 characters 10, fewer 0', () => {
    expect(pointsOf({ enquiryChars: 0 }, 'enquiry')).toBe(0);
    expect(pointsOf({ enquiryChars: 49 }, 'enquiry')).toBe(0);
    expect(pointsOf({ enquiryChars: 50 }, 'enquiry')).toBe(10);
    expect(pointsOf({ enquiryChars: 199 }, 'enquiry')).toBe(10);
    expect(pointsOf({ enquiryChars: 200 }, 'enquiry')).toBe(20);
    expect(pointsOf({ enquiryChars: 5000 }, 'enquiry')).toBe(20);
  });

  it('source: Website and Referral 15, Manual 10, CSV import 5, case-insensitive', () => {
    expect(sourcePoints('Website')).toBe(15);
    expect(sourcePoints('referral')).toBe(15);
    expect(sourcePoints('Manual')).toBe(10);
    expect(sourcePoints('Import')).toBe(5);
    expect(sourcePoints('  WEBSITE ')).toBe(15);
  });

  it('source: any unknown source gets 5', () => {
    expect(sourcePoints('LinkedIn')).toBe(5);
    expect(sourcePoints('A brand new source')).toBe(5);
    expect(pointsOf({ sourceName: 'Trade fair 2026' }, 'source')).toBe(5);
  });

  it('engagement: activity in the last 7 days 15, last 30 days 8, plus 10 for a completed call or meeting', () => {
    expect(pointsOf({ lastActivityAt: null }, 'engagement')).toBe(0);
    expect(pointsOf({ lastActivityAt: daysAgo(0) }, 'engagement')).toBe(15);
    expect(pointsOf({ lastActivityAt: daysAgo(7) }, 'engagement')).toBe(15);
    expect(pointsOf({ lastActivityAt: daysAgo(8) }, 'engagement')).toBe(8);
    expect(pointsOf({ lastActivityAt: daysAgo(30) }, 'engagement')).toBe(8);
    expect(pointsOf({ lastActivityAt: daysAgo(31) }, 'engagement')).toBe(0);
    expect(pointsOf({ lastActivityAt: daysAgo(31), hasCompletedCallOrMeeting: true }, 'engagement')).toBe(10);
    expect(pointsOf({ lastActivityAt: daysAgo(2), hasCompletedCallOrMeeting: true }, 'engagement')).toBe(25);
  });

  it('status: Qualified 10, Contacted 5, New 3, Unqualified 0', () => {
    expect(pointsOf({ status: 'QUALIFIED' }, 'status')).toBe(10);
    expect(pointsOf({ status: 'CONTACTED' }, 'status')).toBe(5);
    expect(pointsOf({ status: 'NEW' }, 'status')).toBe(3);
    expect(pointsOf({ status: 'UNQUALIFIED' }, 'status')).toBe(0);
  });

  it('no group ever exceeds its maximum', () => {
    for (const line of computeRulesScore(FULL, NOW).lines) expect(line.points).toBeLessThanOrEqual(line.max);
  });
});

describe('lead score rules: bands, adjustment and clamping', () => {
  it('bands: Hot 70-100, Warm 40-69, Cold 0-39', () => {
    expect(bandFor(100, 'NEW')).toBe('HOT');
    expect(bandFor(70, 'NEW')).toBe('HOT');
    expect(bandFor(69, 'NEW')).toBe('WARM');
    expect(bandFor(40, 'NEW')).toBe('WARM');
    expect(bandFor(39, 'NEW')).toBe('COLD');
    expect(bandFor(0, 'NEW')).toBe('COLD');
  });

  it('applies the AI adjustment to the rules score', () => {
    expect(combineScore(60, 8, 'NEW')).toEqual({ value: 68, band: 'WARM' });
    expect(combineScore(60, 10, 'NEW')).toEqual({ value: 70, band: 'HOT' });
    expect(combineScore(45, -10, 'NEW')).toEqual({ value: 35, band: 'COLD' });
  });

  it('clamps the final score to 0-100', () => {
    expect(combineScore(95, 15, 'QUALIFIED')).toEqual({ value: 100, band: 'HOT' });
    expect(combineScore(5, -15, 'NEW')).toEqual({ value: 0, band: 'COLD' });
  });

  it('clamps an out-of-range adjustment to -15..15 even if one ever got past validation', () => {
    expect(combineScore(50, 40, 'NEW').value).toBe(65);
    expect(combineScore(50, -40, 'NEW').value).toBe(35);
  });

  it('a rules-only score is the rules score unchanged', () => {
    expect(combineScore(52, null, 'CONTACTED')).toEqual({ value: 52, band: 'WARM' });
  });

  it('Unqualified is always Cold, and its score is capped at 39 so number and band agree', () => {
    expect(combineScore(90, 15, 'UNQUALIFIED')).toEqual({ value: 39, band: 'COLD' });
    expect(combineScore(20, null, 'UNQUALIFIED')).toEqual({ value: 20, band: 'COLD' });
    expect(bandFor(95, 'UNQUALIFIED')).toBe('COLD');
  });
});

describe('lead score rules: reasons', () => {
  it('rules-only reasons: 2 to 4, positives and gaps, each within the 120-character limit', () => {
    for (const facts of [EMPTY, FULL, { ...EMPTY, hasEmail: true, enquiryChars: 120, sourceName: 'Manual' }]) {
      const reasons = rulesOnlyReasons(computeRulesScore(facts, NOW), facts.status);
      expect(reasons.length).toBeGreaterThanOrEqual(2);
      expect(reasons.length).toBeLessThanOrEqual(4);
      // Same validator the model's output goes through.
      expect(leadScoreModelOutputSchema.safeParse({ adjustment: 0, reasons }).success).toBe(true);
    }
  });

  it('a strong lead gets positive reasons; an empty one gets negative reasons', () => {
    expect(rulesOnlyReasons(computeRulesScore(FULL, NOW), 'QUALIFIED').every((r) => r.impact === 'positive')).toBe(true);
    expect(rulesOnlyReasons(computeRulesScore(EMPTY, NOW), 'NEW').every((r) => r.impact === 'negative')).toBe(true);
  });

  it('an Unqualified lead always explains its Cold band first, and never has more than 4 reasons', () => {
    const facts = { ...FULL, status: 'UNQUALIFIED' as const };
    const reasons = rulesOnlyReasons(computeRulesScore(facts, NOW), 'UNQUALIFIED');
    expect(reasons[0]).toEqual(UNQUALIFIED_REASON);
    expect(reasons.filter((r) => r.text === UNQUALIFIED_REASON.text)).toHaveLength(1);
    const many = [1, 2, 3, 4].map((n) => ({ text: `Reason ${n}`, impact: 'positive' as const }));
    expect(withUnqualifiedReason(many, 'UNQUALIFIED')).toHaveLength(4);
    expect(withUnqualifiedReason(many, 'NEW')).toEqual(many);
  });
});
