import { describe, it, expect } from 'vitest';
import {
  validateCheckinPeriodDate,
  validateCheckinPeriodDaysHorizon,
  validateBeneficiaryCount,
  isBeneficiaryWhitelisted,
  validateBeneficiaryWhitelist,
  validateBeneficiariesAgainstWhitelist,
  MAX_CHECKIN_PERIOD_YEARS,
} from '../src/validation';
import { BeneficiaryNotWhitelistedError } from '../src/errors';

const NOW = new Date('2026-01-01T00:00:00Z');

describe('validateCheckinPeriodDate', () => {
  it('accepts a date within the maximum horizon', () => {
    const date = new Date(NOW.getTime());
    date.setUTCFullYear(date.getUTCFullYear() + 1);
    expect(() => validateCheckinPeriodDate(date, NOW)).not.toThrow();
  });

  it('accepts a date exactly at the maximum horizon', () => {
    const max = new Date(NOW.getTime());
    max.setUTCFullYear(max.getUTCFullYear() + MAX_CHECKIN_PERIOD_YEARS);
    expect(() => validateCheckinPeriodDate(max, NOW)).not.toThrow();
  });

  it('rejects a date beyond the maximum horizon', () => {
    const tooFar = new Date(NOW.getTime());
    tooFar.setUTCFullYear(tooFar.getUTCFullYear() + MAX_CHECKIN_PERIOD_YEARS + 1);
    expect(() => validateCheckinPeriodDate(tooFar, NOW)).toThrow(RangeError);
  });

  it('rejects a non-Date value', () => {
    expect(() => validateCheckinPeriodDate('2027-01-01', NOW)).toThrow(RangeError);
    expect(() => validateCheckinPeriodDate(undefined, NOW)).toThrow(RangeError);
  });

  it('rejects an invalid Date', () => {
    expect(() => validateCheckinPeriodDate(new Date(NaN), NOW)).toThrow(RangeError);
  });
});

describe('validateCheckinPeriodDaysHorizon', () => {
  it('accepts a positive integer within the maximum horizon', () => {
    expect(() => validateCheckinPeriodDaysHorizon(30, NOW)).not.toThrow();
  });

  it('rejects zero, negative, or non-integer values', () => {
    expect(() => validateCheckinPeriodDaysHorizon(0, NOW)).toThrow(RangeError);
    expect(() => validateCheckinPeriodDaysHorizon(-1, NOW)).toThrow(RangeError);
    expect(() => validateCheckinPeriodDaysHorizon(1.5, NOW)).toThrow(RangeError);
    expect(() => validateCheckinPeriodDaysHorizon('30', NOW)).toThrow(RangeError);
  });

  it('rejects a day count beyond the maximum horizon', () => {
    expect(() => validateCheckinPeriodDaysHorizon(MAX_CHECKIN_PERIOD_YEARS * 366 + 1, NOW)).toThrow(
      RangeError,
    );
  });
});

describe('validateBeneficiaryCount', () => {
  it('accepts a positive integer within the default max', () => {
    expect(() => validateBeneficiaryCount(5)).not.toThrow();
  });

  it('rejects zero, negative, or non-integer counts', () => {
    expect(() => validateBeneficiaryCount(0)).toThrow(RangeError);
    expect(() => validateBeneficiaryCount(-1)).toThrow(RangeError);
    expect(() => validateBeneficiaryCount(1.5)).toThrow(RangeError);
  });

  it('rejects a count above the default maximum of 10', () => {
    expect(() => validateBeneficiaryCount(11)).toThrow(RangeError);
  });

  it('honours a custom max', () => {
    expect(() => validateBeneficiaryCount(3, 2)).toThrow(RangeError);
    expect(() => validateBeneficiaryCount(2, 2)).not.toThrow();
  });
});

describe('isBeneficiaryWhitelisted', () => {
  it('returns true for an address in the whitelist and false otherwise', () => {
    expect(isBeneficiaryWhitelisted('G1', ['G1', 'G2'])).toBe(true);
    expect(isBeneficiaryWhitelisted('G3', ['G1', 'G2'])).toBe(false);
  });
});

describe('validateBeneficiaryWhitelist', () => {
  it('does not throw for a whitelisted address', () => {
    expect(() => validateBeneficiaryWhitelist('G1', { whitelist: ['G1'] })).not.toThrow();
  });

  it('throws BeneficiaryNotWhitelistedError for a non-whitelisted address', () => {
    expect(() => validateBeneficiaryWhitelist('G2', { whitelist: ['G1'] })).toThrow(
      BeneficiaryNotWhitelistedError,
    );
  });

  it('rejects every address when the whitelist is empty and allowWhenEmpty is false', () => {
    expect(() => validateBeneficiaryWhitelist('G1', { whitelist: [] })).toThrow(
      BeneficiaryNotWhitelistedError,
    );
  });

  it('allows every address when the whitelist is empty and allowWhenEmpty is true', () => {
    expect(() =>
      validateBeneficiaryWhitelist('G1', { whitelist: [], allowWhenEmpty: true }),
    ).not.toThrow();
  });
});

describe('validateBeneficiariesAgainstWhitelist', () => {
  it('does not throw when every address is whitelisted', () => {
    expect(() =>
      validateBeneficiariesAgainstWhitelist(['G1', 'G2'], { whitelist: ['G1', 'G2'] }),
    ).not.toThrow();
  });

  it('throws on the first unauthorized address', () => {
    expect(() =>
      validateBeneficiariesAgainstWhitelist(['G1', 'G2'], { whitelist: ['G1'] }),
    ).toThrow(BeneficiaryNotWhitelistedError);
  });
});
