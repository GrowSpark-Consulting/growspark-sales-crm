import { describe, expect, it } from 'vitest';
import { toWhatsAppNumber } from '@growspark/shared';

describe('toWhatsAppNumber', () => {
  it('a bare 10-digit number gets the 91 prefix', () => {
    expect(toWhatsAppNumber('9876543210')).toBe('919876543210');
    expect(toWhatsAppNumber('98765 43210')).toBe('919876543210');
  });

  it('+91 with spaces, dashes and brackets becomes digits only', () => {
    expect(toWhatsAppNumber('+91 98765 43210')).toBe('919876543210');
    expect(toWhatsAppNumber('+91-98765-43210')).toBe('919876543210');
    expect(toWhatsAppNumber('+91 (98765) 43210')).toBe('919876543210');
  });

  it('a number that already has a country code is kept', () => {
    expect(toWhatsAppNumber('919876543210')).toBe('919876543210');
    expect(toWhatsAppNumber('+919876543210')).toBe('919876543210');
    expect(toWhatsAppNumber('+44 7911 123456')).toBe('447911123456');
    expect(toWhatsAppNumber('+1 415 555 2671')).toBe('14155552671');
  });

  it('too short, too long, unknown country, leading 0 and no digits return null', () => {
    expect(toWhatsAppNumber('98765')).toBeNull();
    expect(toWhatsAppNumber('+91 98765 432')).toBeNull();
    expect(toWhatsAppNumber('+91 98765 432101')).toBeNull();
    expect(toWhatsAppNumber('+999 123456789')).toBeNull();
    expect(toWhatsAppNumber('09876543210')).toBeNull();
    expect(toWhatsAppNumber('0987654321')).toBeNull();
    expect(toWhatsAppNumber('abc')).toBeNull();
  });

  it('empty, blank, null and undefined return null', () => {
    expect(toWhatsAppNumber('')).toBeNull();
    expect(toWhatsAppNumber('   ')).toBeNull();
    expect(toWhatsAppNumber(null)).toBeNull();
    expect(toWhatsAppNumber(undefined)).toBeNull();
  });
});
