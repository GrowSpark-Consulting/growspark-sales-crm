import { describe, expect, it } from 'vitest';
import { isCalendarDate, orgDayBounds, orgMonthBounds, rangeEndInstant, rangeStartInstant } from '../../src/lib/org-time.js';

describe('organisation time bounds', () => {
  it('changes the Asia/Kolkata day exactly at local midnight', () => {
    const before = orgDayBounds(new Date('2026-11-21T18:00:00.000Z'), 'Asia/Kolkata'); // 23:30 IST
    const after = orgDayBounds(new Date('2026-11-21T19:00:00.000Z'), 'Asia/Kolkata'); // 00:30 IST next day
    expect(before.start.toISOString()).toBe('2026-11-20T18:30:00.000Z');
    expect(before.end.toISOString()).toBe('2026-11-21T18:30:00.000Z');
    expect(after.start.toISOString()).toBe('2026-11-21T18:30:00.000Z');
  });

  it('returns the local calendar month as half-open UTC bounds', () => {
    const bounds = orgMonthBounds(new Date('2026-11-21T12:00:00.000Z'), 'Asia/Kolkata');
    expect(bounds.start.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });
});

describe('date-range filter bounds (D196)', () => {
  it('a picked day runs from 00:00:00.000 to 23:59:59.999 in the organisation time zone', () => {
    expect(rangeStartInstant('2026-12-03', 'Asia/Kolkata').toISOString()).toBe('2026-12-02T18:30:00.000Z');
    expect(rangeEndInstant('2026-12-03', 'Asia/Kolkata').toISOString()).toBe('2026-12-03T18:29:59.999Z');
    expect(rangeStartInstant('2026-12-03', 'America/New_York').toISOString()).toBe('2026-12-03T05:00:00.000Z');
    expect(rangeEndInstant('2026-12-03', 'America/New_York').toISOString()).toBe('2026-12-04T04:59:59.999Z');
  });

  it('follows daylight saving: a 23-hour and a 25-hour day', () => {
    // New York moves to UTC-4 on 8 Mar 2026 and back to UTC-5 on 1 Nov 2026.
    expect(rangeStartInstant('2026-03-08', 'America/New_York').toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(rangeEndInstant('2026-03-08', 'America/New_York').toISOString()).toBe('2026-03-09T03:59:59.999Z');
    expect(rangeStartInstant('2026-11-01', 'America/New_York').toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(rangeEndInstant('2026-11-01', 'America/New_York').toISOString()).toBe('2026-11-02T04:59:59.999Z');
  });

  it('crosses month and year ends', () => {
    expect(rangeEndInstant('2026-12-31', 'Asia/Kolkata').toISOString()).toBe('2026-12-31T18:29:59.999Z');
    expect(rangeStartInstant('2027-01-01', 'Asia/Kolkata').toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });

  it('uses an exact instant as is, whatever the time zone', () => {
    expect(rangeStartInstant('2026-12-03T10:00:00.000Z', 'Asia/Kolkata').toISOString()).toBe('2026-12-03T10:00:00.000Z');
    expect(rangeEndInstant('2026-12-03T10:00:00.000Z', 'America/New_York').toISOString()).toBe('2026-12-03T10:00:00.000Z');
  });

  it('tells a calendar date from an instant', () => {
    expect(isCalendarDate('2026-12-03')).toBe(true);
    expect(isCalendarDate('2026-12-03T00:00:00.000Z')).toBe(false);
    expect(isCalendarDate('3 Dec 2026')).toBe(false);
    expect(isCalendarDate('')).toBe(false);
  });
});
