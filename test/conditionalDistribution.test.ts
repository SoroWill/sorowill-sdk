import { describe, it, expect } from 'vitest';
import {
  evaluateDistributionCondition,
  planConditionalDistribution,
  InvalidDistributionConditionError,
  DistributionAllocationError,
  type DistributionCondition,
} from '../src/conditionalDistribution';
import type { Beneficiary } from '../src/types';

describe('evaluateDistributionCondition', () => {
  it('evaluates a comparison condition against a fact', () => {
    expect(
      evaluateDistributionCondition({ fact: 'x', op: 'eq', value: 1 }, { facts: { x: 1 } }),
    ).toBe(true);
    expect(
      evaluateDistributionCondition({ fact: 'x', op: 'eq', value: 1 }, { facts: { x: 2 } }),
    ).toBe(false);
  });

  it('supports every comparison operator', () => {
    const ctx = (x: unknown) => ({ facts: { x } });
    expect(evaluateDistributionCondition({ fact: 'x', op: 'neq', value: 1 }, ctx(2))).toBe(true);
    expect(evaluateDistributionCondition({ fact: 'x', op: 'gt', value: 1 }, ctx(2))).toBe(true);
    expect(evaluateDistributionCondition({ fact: 'x', op: 'gte', value: 2 }, ctx(2))).toBe(true);
    expect(evaluateDistributionCondition({ fact: 'x', op: 'lt', value: 2 }, ctx(1))).toBe(true);
    expect(evaluateDistributionCondition({ fact: 'x', op: 'lte', value: 2 }, ctx(2))).toBe(true);
    expect(evaluateDistributionCondition({ fact: 'x', op: 'in', value: [1, 2] }, ctx(2))).toBe(true);
    expect(evaluateDistributionCondition({ fact: 'x', op: 'in', value: [1, 2] }, ctx(3))).toBe(false);
    expect(evaluateDistributionCondition({ fact: 'x', op: 'contains', value: 'bc' }, ctx('abcd'))).toBe(
      true,
    );
    expect(evaluateDistributionCondition({ fact: 'x', op: 'contains', value: 'z' }, ctx(['y', 'z']))).toBe(
      true,
    );
  });

  it('returns false for gt/gte/lt/lte when either side is not comparable', () => {
    expect(
      evaluateDistributionCondition({ fact: 'x', op: 'gt', value: 'abc' }, { facts: { x: 'xyz' } }),
    ).toBe(false);
  });

  it('compares numeric strings', () => {
    expect(evaluateDistributionCondition({ fact: 'x', op: 'gt', value: '5' }, { facts: { x: '10' } })).toBe(
      true,
    );
  });

  it('compares bigints', () => {
    expect(
      evaluateDistributionCondition({ fact: 'x', op: 'gte', value: 5n }, { facts: { x: 5n } }),
    ).toBe(true);
  });

  it('resolves well-known facts: now, beneficiary, willStatus, balanceStroops', () => {
    expect(
      evaluateDistributionCondition(
        { fact: 'beneficiary', op: 'eq', value: 'G1' },
        { beneficiary: 'G1' },
      ),
    ).toBe(true);
    expect(
      evaluateDistributionCondition(
        { fact: 'willStatus', op: 'eq', value: 'Triggered' },
        { willStatus: 'Triggered' },
      ),
    ).toBe(true);
    expect(
      evaluateDistributionCondition(
        { fact: 'balanceStroops', op: 'gte', value: 100n },
        { balanceStroops: 200n },
      ),
    ).toBe(true);
    expect(evaluateDistributionCondition({ fact: 'now', op: 'eq', value: 1000 }, { now: 1000 })).toBe(
      true,
    );
  });

  it('throws when fact is not a non-empty string', () => {
    expect(() =>
      evaluateDistributionCondition({ fact: '', op: 'eq', value: 1 } as DistributionCondition),
    ).toThrow(InvalidDistributionConditionError);
  });

  it('evaluates timeAfter and timeBefore conditions', () => {
    expect(evaluateDistributionCondition({ timeAfter: 1000 }, { now: 1000 })).toBe(true);
    expect(evaluateDistributionCondition({ timeAfter: 1000 }, { now: 999 })).toBe(false);
    expect(evaluateDistributionCondition({ timeBefore: 1000 }, { now: 999 })).toBe(true);
    expect(evaluateDistributionCondition({ timeBefore: 1000 }, { now: 1000 })).toBe(false);
  });

  it('defaults now to Date.now() when not supplied', () => {
    expect(evaluateDistributionCondition({ timeAfter: 0 }, {})).toBe(true);
  });

  it('evaluates a willStatus condition', () => {
    expect(evaluateDistributionCondition({ willStatus: ['Active', 'Triggered'] }, { willStatus: 'Active' })).toBe(
      true,
    );
    expect(evaluateDistributionCondition({ willStatus: ['Triggered'] }, { willStatus: 'Active' })).toBe(
      false,
    );
    expect(evaluateDistributionCondition({ willStatus: ['Active'] }, {})).toBe(false);
  });

  it('throws when willStatus is not a non-empty array', () => {
    expect(() => evaluateDistributionCondition({ willStatus: [] })).toThrow(
      InvalidDistributionConditionError,
    );
  });

  it('evaluates a balanceAtLeastStroops condition', () => {
    expect(
      evaluateDistributionCondition({ balanceAtLeastStroops: 100n }, { balanceStroops: 100n }),
    ).toBe(true);
    expect(
      evaluateDistributionCondition({ balanceAtLeastStroops: 100n }, { balanceStroops: 50n }),
    ).toBe(false);
    expect(evaluateDistributionCondition({ balanceAtLeastStroops: 100n }, {})).toBe(false);
  });

  it('evaluates AND, OR, and NOT combinators', () => {
    const t: DistributionCondition = { timeAfter: 0 };
    const f: DistributionCondition = { timeBefore: 0 };
    expect(evaluateDistributionCondition({ AND: [t, t] }, {})).toBe(true);
    expect(evaluateDistributionCondition({ AND: [t, f] }, {})).toBe(false);
    expect(evaluateDistributionCondition({ OR: [f, t] }, {})).toBe(true);
    expect(evaluateDistributionCondition({ OR: [f, f] }, {})).toBe(false);
    expect(evaluateDistributionCondition({ NOT: f }, {})).toBe(true);
    expect(evaluateDistributionCondition({ NOT: t }, {})).toBe(false);
  });

  it('throws when AND/OR is not a non-empty array', () => {
    expect(() => evaluateDistributionCondition({ AND: [] })).toThrow(InvalidDistributionConditionError);
    expect(() => evaluateDistributionCondition({ OR: [] })).toThrow(InvalidDistributionConditionError);
  });

  it('throws for a non-object condition', () => {
    expect(() => evaluateDistributionCondition(null as unknown as DistributionCondition)).toThrow(
      InvalidDistributionConditionError,
    );
    expect(() => evaluateDistributionCondition('x' as unknown as DistributionCondition)).toThrow(
      InvalidDistributionConditionError,
    );
  });

  it('throws for an unrecognized condition node', () => {
    expect(() => evaluateDistributionCondition({} as DistributionCondition)).toThrow(
      InvalidDistributionConditionError,
    );
  });
});

describe('planConditionalDistribution', () => {
  const beneficiaries: Beneficiary[] = [
    { address: 'A', percentage: 50 },
    { address: 'B', percentage: 50 },
  ];

  it('splits evenly by fallback percentage when no rules apply', () => {
    const plan = planConditionalDistribution({
      totalStroops: 1000n,
      beneficiaries,
      rules: [],
    });
    expect(plan.conditionalStroops).toBe(0n);
    expect(plan.fallbackStroops).toBe(1000n);
    expect(plan.allocations).toEqual([
      { beneficiary: 'A', amountStroops: 500n, ruleIndex: null },
      { beneficiary: 'B', amountStroops: 500n, ruleIndex: null },
    ]);
    expect(plan.unallocatedStroops).toBe(0n);
  });

  it('allocates a fixed amountStroops rule and splits the remainder among the rest', () => {
    const plan = planConditionalDistribution({
      totalStroops: 1000n,
      beneficiaries,
      rules: [{ beneficiary: 'A', amountStroops: 400n }],
    });
    expect(plan.conditionalStroops).toBe(400n);
    expect(plan.fallbackStroops).toBe(600n);
    expect(plan.allocations).toEqual([
      { beneficiary: 'A', amountStroops: 400n, ruleIndex: 0 },
      { beneficiary: 'B', amountStroops: 600n, ruleIndex: null },
    ]);
  });

  it('allocates a percentage rule relative to totalStroops', () => {
    const plan = planConditionalDistribution({
      totalStroops: 1000n,
      beneficiaries,
      rules: [{ beneficiary: 'A', percentage: 25 }],
    });
    expect(plan.conditionalStroops).toBe(250n);
    expect(plan.allocations[0]).toEqual({ beneficiary: 'A', amountStroops: 250n, ruleIndex: 0 });
  });

  it('skips a rule whose `when` condition does not match', () => {
    const plan = planConditionalDistribution({
      totalStroops: 1000n,
      beneficiaries,
      rules: [{ beneficiary: 'A', amountStroops: 400n, when: { willStatus: ['Triggered'] } }],
      context: { willStatus: 'Active' },
    });
    expect(plan.conditionalStroops).toBe(0n);
    expect(plan.allocations[0]).toEqual({ beneficiary: 'A', amountStroops: 500n, ruleIndex: null });
  });

  it('applies a rule whose `when` condition matches', () => {
    const plan = planConditionalDistribution({
      totalStroops: 1000n,
      beneficiaries,
      rules: [{ beneficiary: 'A', amountStroops: 400n, when: { willStatus: ['Triggered'] } }],
      context: { willStatus: 'Triggered' },
    });
    expect(plan.conditionalStroops).toBe(400n);
  });

  it('only applies the first matching rule per beneficiary', () => {
    const plan = planConditionalDistribution({
      totalStroops: 1000n,
      beneficiaries,
      rules: [
        { beneficiary: 'A', amountStroops: 100n },
        { beneficiary: 'A', amountStroops: 999n },
      ],
    });
    expect(plan.allocations[0]).toEqual({ beneficiary: 'A', amountStroops: 100n, ruleIndex: 0 });
  });

  it('gives zero to beneficiaries with zero fallback weight when all are allocated by rules', () => {
    const plan = planConditionalDistribution({
      totalStroops: 1000n,
      beneficiaries,
      rules: [
        { beneficiary: 'A', amountStroops: 500n },
        { beneficiary: 'B', amountStroops: 500n },
      ],
    });
    expect(plan.fallbackStroops).toBe(0n);
    expect(plan.allocations.every((a) => a.ruleIndex !== null)).toBe(true);
  });

  it('throws DistributionAllocationError for a negative totalStroops', () => {
    expect(() =>
      planConditionalDistribution({ totalStroops: -1n, beneficiaries, rules: [] }),
    ).toThrow(DistributionAllocationError);
  });

  it('throws DistributionAllocationError when a rule targets an unknown beneficiary', () => {
    expect(() =>
      planConditionalDistribution({
        totalStroops: 1000n,
        beneficiaries,
        rules: [{ beneficiary: 'Z', amountStroops: 100n }],
      }),
    ).toThrow(DistributionAllocationError);
  });

  it('throws InvalidDistributionConditionError when a rule specifies both percentage and amountStroops', () => {
    expect(() =>
      planConditionalDistribution({
        totalStroops: 1000n,
        beneficiaries,
        rules: [{ beneficiary: 'A', percentage: 10, amountStroops: 100n }],
      }),
    ).toThrow(InvalidDistributionConditionError);
  });

  it('throws InvalidDistributionConditionError when a rule specifies neither percentage nor amountStroops', () => {
    expect(() =>
      planConditionalDistribution({
        totalStroops: 1000n,
        beneficiaries,
        rules: [{ beneficiary: 'A' }],
      }),
    ).toThrow(InvalidDistributionConditionError);
  });

  it('throws InvalidDistributionConditionError for a negative amountStroops', () => {
    expect(() =>
      planConditionalDistribution({
        totalStroops: 1000n,
        beneficiaries,
        rules: [{ beneficiary: 'A', amountStroops: -1n }],
      }),
    ).toThrow(InvalidDistributionConditionError);
  });

  it('throws InvalidDistributionConditionError for an out-of-range percentage', () => {
    expect(() =>
      planConditionalDistribution({
        totalStroops: 1000n,
        beneficiaries,
        rules: [{ beneficiary: 'A', percentage: 101 }],
      }),
    ).toThrow(InvalidDistributionConditionError);
  });

  it('throws DistributionAllocationError when rules over-allocate the total', () => {
    expect(() =>
      planConditionalDistribution({
        totalStroops: 1000n,
        beneficiaries,
        rules: [
          { beneficiary: 'A', amountStroops: 600n },
          { beneficiary: 'B', amountStroops: 600n },
        ],
      }),
    ).toThrow(DistributionAllocationError);
  });
});
