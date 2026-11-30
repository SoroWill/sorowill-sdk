import { describe, it, expect } from 'vitest';
import { compareWills } from '../src/willComparison';
import { WillStatus, type Will } from '../src/types';

const OWNER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const BENEFICIARY_A = 'GC6HGXZGSXRY2NLLRYGVHCCDNULAQ6N2QX6Q47UUW42FTH2HBAXTM2WO';
const BENEFICIARY_B = 'GA3JE5IXBSOR6DCLZSGN7JIWQWO45RCS7PUFKKVXWSTE4Y75ISIDMHJG';
const TOKEN = 'CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE';

function makeWill(overrides: Partial<Will> = {}): Will {
  return {
    id: '1',
    owner: OWNER,
    token: TOKEN,
    balance: '1000000',
    beneficiaries: [{ address: BENEFICIARY_A, percentage: 100 }],
    checkinPeriodDays: 30,
    gracePeriodDays: 7,
    lastCheckin: new Date('2026-01-01T00:00:00Z'),
    triggerTime: null,
    releaseAfter: null,
    status: WillStatus.Active,
    guardians: [],
    guardianVotes: 0,
    ...overrides,
  };
}

describe('compareWills', () => {
  it('reports identical when nothing changed', () => {
    const will = makeWill();
    const diff = compareWills(will, makeWill());
    expect(diff.identical).toBe(true);
    expect(diff.differences).toEqual([]);
    expect(diff.changedFields).toEqual([]);
  });

  it('defaults before/after timestamps to each version lastCheckin', () => {
    const before = makeWill({ lastCheckin: new Date('2026-01-01T00:00:00Z') });
    const after = makeWill({ lastCheckin: new Date('2026-02-01T00:00:00Z') });
    const diff = compareWills(before, after);
    expect(diff.beforeTimestamp).toEqual(before.lastCheckin);
    expect(diff.afterTimestamp).toEqual(after.lastCheckin);
  });

  it('honours explicit beforeTimestamp/afterTimestamp overrides', () => {
    const explicitBefore = new Date('2025-01-01T00:00:00Z');
    const explicitAfter = new Date('2025-02-01T00:00:00Z');
    const diff = compareWills(makeWill(), makeWill(), {
      beforeTimestamp: explicitBefore,
      afterTimestamp: explicitAfter,
    });
    expect(diff.beforeTimestamp).toBe(explicitBefore);
    expect(diff.afterTimestamp).toBe(explicitAfter);
  });

  it('detects a scalar field change', () => {
    const diff = compareWills(makeWill({ balance: '1000000' }), makeWill({ balance: '2000000' }));
    expect(diff.identical).toBe(false);
    expect(diff.changedFields).toEqual(['balance']);
    expect(diff.differences[0]).toMatchObject({ field: 'balance', before: '1000000', after: '2000000' });
  });

  it('detects multiple scalar changes in field order', () => {
    const diff = compareWills(
      makeWill({ status: WillStatus.Active, gracePeriodDays: 7 }),
      makeWill({ status: WillStatus.Triggered, gracePeriodDays: 10 }),
    );
    expect(diff.changedFields).toEqual(['gracePeriodDays', 'status']);
  });

  it('compares Date fields by instant, not identity', () => {
    const diff = compareWills(
      makeWill({ lastCheckin: new Date('2026-01-01T00:00:00Z') }),
      makeWill({ lastCheckin: new Date('2026-01-01T00:00:00.000Z') }),
    );
    expect(diff.identical).toBe(true);
  });

  it('treats a changed triggerTime (null to Date) as a difference', () => {
    const diff = compareWills(
      makeWill({ triggerTime: null }),
      makeWill({ triggerTime: new Date('2026-03-01T00:00:00Z') }),
    );
    expect(diff.changedFields).toEqual(['triggerTime']);
  });

  it('is order-insensitive for beneficiaries and reports added/removed', () => {
    const before = makeWill({
      beneficiaries: [
        { address: BENEFICIARY_A, percentage: 50 },
        { address: BENEFICIARY_B, percentage: 50 },
      ],
    });
    const after = makeWill({
      beneficiaries: [
        { address: BENEFICIARY_B, percentage: 50 },
        { address: BENEFICIARY_A, percentage: 50 },
      ],
    });
    expect(compareWills(before, after).identical).toBe(true);
  });

  it('reports added and removed beneficiaries', () => {
    const before = makeWill({ beneficiaries: [{ address: BENEFICIARY_A, percentage: 100 }] });
    const after = makeWill({ beneficiaries: [{ address: BENEFICIARY_B, percentage: 100 }] });
    const diff = compareWills(before, after);
    expect(diff.changedFields).toEqual(['beneficiaries']);
    const entry = diff.differences[0]!;
    expect(entry.added).toEqual([{ address: BENEFICIARY_B, percentage: 100 }]);
    expect(entry.removed).toEqual([{ address: BENEFICIARY_A, percentage: 100 }]);
  });

  it('is order-insensitive for guardians and reports added/removed', () => {
    const before = makeWill({ guardians: [OWNER, BENEFICIARY_A] });
    const after = makeWill({ guardians: [BENEFICIARY_A, OWNER] });
    expect(compareWills(before, after).identical).toBe(true);

    const diff = compareWills(makeWill({ guardians: [OWNER] }), makeWill({ guardians: [BENEFICIARY_A] }));
    expect(diff.changedFields).toEqual(['guardians']);
    expect(diff.differences[0]!.added).toEqual([BENEFICIARY_A]);
    expect(diff.differences[0]!.removed).toEqual([OWNER]);
  });

  it('treats a changed beneficiary percentage for the same address as added+removed', () => {
    const before = makeWill({ beneficiaries: [{ address: BENEFICIARY_A, percentage: 50 }] });
    const after = makeWill({ beneficiaries: [{ address: BENEFICIARY_A, percentage: 60 }] });
    const diff = compareWills(before, after);
    expect(diff.changedFields).toEqual(['beneficiaries']);
  });
});
