import { describe, expect, it } from 'vitest';
import { redactContactDetails } from '@growspark/shared';
import { CADENCE, addWorkingDays, suggestNextFollowUp, workingDayBefore, workingDaysBetween } from '../../src/modules/ai/followUp/cadence.js';

/** D174: the next follow-up date is a rule in our code; D170: the shared contact redaction. */

const TZ = 'Asia/Kolkata';
// Wednesday 2 December 2026, 15:00 in India.
const WEDNESDAY = new Date('2026-12-02T09:30:00Z');
const suggest = (extra: Partial<Parameters<typeof suggestNextFollowUp>[0]> = {}) =>
  suggestNextFollowUp({ now: WEDNESDAY, timeZone: TZ, mode: 'NEW', purpose: 'FOLLOW_UP', ...extra });

describe('working days', () => {
  it('skip Saturday and Sunday', () => {
    expect(addWorkingDays('2026-12-02', 2)).toBe('2026-12-04'); // Wed -> Fri
    expect(addWorkingDays('2026-12-02', 3)).toBe('2026-12-07'); // Wed -> Mon
    expect(addWorkingDays('2026-12-04', 1)).toBe('2026-12-07'); // Fri -> Mon
    expect(addWorkingDays('2026-12-05', 1)).toBe('2026-12-07'); // Sat -> Mon
    expect(workingDayBefore('2026-12-07')).toBe('2026-12-04'); // Mon -> Fri
    expect(workingDaysBetween('2026-12-02', '2026-12-07')).toBe(3);
  });
});

describe('suggestNextFollowUp', () => {
  it('the usual gap per purpose, and two working days after a reply', () => {
    expect(CADENCE.workingDays).toEqual({ FIRST_REPLY: 2, FOLLOW_UP: 3, MEETING_FOLLOW_UP: 2, PROPOSAL_FOLLOW_UP: 3, REPLY: 2 });
    expect(suggest()).toEqual({ date: '2026-12-07', dueAt: '2026-12-07T04:30:00.000Z', workingDays: 3, basis: 'STANDARD' });
    expect(suggest({ purpose: 'FIRST_REPLY' }).date).toBe('2026-12-04');
    expect(suggest({ purpose: 'MEETING_FOLLOW_UP' }).date).toBe('2026-12-04');
    expect(suggest({ mode: 'REPLY', purpose: 'PROPOSAL_FOLLOW_UP' })).toMatchObject({ date: '2026-12-04', workingDays: 2 });
  });

  it('a hot lead is a day sooner (never under one), a cold lead two days later', () => {
    expect(suggest({ band: 'HOT' })).toMatchObject({ date: '2026-12-04', workingDays: 2, basis: 'HOT_LEAD' });
    expect(suggest({ band: 'HOT', purpose: 'FIRST_REPLY' })).toMatchObject({ date: '2026-12-03', workingDays: 1 });
    expect(suggest({ band: 'COLD' })).toMatchObject({ date: '2026-12-09', workingDays: 5, basis: 'COLD_LEAD' });
    expect(suggest({ band: 'WARM' }).basis).toBe('STANDARD');
  });

  it('never after the working day before a quotation expires, while that is still ahead', () => {
    expect(suggest({ purpose: 'PROPOSAL_FOLLOW_UP', quotationValidUntil: '2026-12-07' })).toMatchObject({ date: '2026-12-04', basis: 'QUOTATION_EXPIRY' });
    // Far away: no effect. Already past, or tomorrow: no effect either.
    expect(suggest({ quotationValidUntil: '2027-01-30' }).basis).toBe('STANDARD');
    expect(suggest({ quotationValidUntil: '2026-11-30' }).date).toBe('2026-12-07');
    expect(suggest({ quotationValidUntil: '2026-12-03' }).date).toBe('2026-12-07');
  });

  it('counts from the organisation\'s own date: late evening in India is already the next day', () => {
    // 19:00 UTC on Thursday 3 Dec is 00:30 on Friday 4 Dec in India.
    const late = suggestNextFollowUp({ now: new Date('2026-12-03T19:00:00Z'), timeZone: TZ, mode: 'NEW', purpose: 'FIRST_REPLY' });
    expect(late.date).toBe('2026-12-08'); // Fri + 2 working days = Tue
  });
});

describe('redactContactDetails (shared, D170)', () => {
  it('removes emails and phone numbers and counts them; keeps names, dates, amounts and short numbers', () => {
    const out = redactContactDetails('Meera here: a.b@c.io, +91 98450 12345 or 080-2345 6789. Budget ₹2,50,000 by 2026-12-01, team of 40.');
    expect(out).toEqual({
      text: 'Meera here: [email], [phone] or [phone]. Budget ₹2,50,000 by 2026-12-01, team of 40.',
      emails: 1,
      phones: 2,
    });
  });

  it('removes a known number on its own (the national part) and a known email in any case', () => {
    const out = redactContactDetails('Reach 9876543210 or MEERA@PROSPECT.EXAMPLE', { email: 'meera@prospect.example', phone: '+919876543210' });
    expect(out.text).toBe('Reach [phone] or [email]');
  });

  it('keeps the values it is told to keep (the organisation\'s own details)', () => {
    const out = redactContactDetails('Call +911122334455 or hello@org.example, not 98450 12345.', { keep: ['+911122334455', 'hello@org.example', null] });
    expect(out).toEqual({ text: 'Call +911122334455 or hello@org.example, not [phone].', emails: 0, phones: 1 });
  });

  it('works on Tamil and Hindi text without touching the script', () => {
    expect(redactContactDetails('நன்றி, 98450 12345 அழைக்கவும்').text).toBe('நன்றி, [phone] அழைக்கவும்');
    expect(redactContactDetails('धन्यवाद, mail@x.in पर लिखें').text).toBe('धन्यवाद, [email] पर लिखें');
  });
});
