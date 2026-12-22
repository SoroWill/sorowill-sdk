import { describe, expect, it } from 'vitest';
import {
  average,
  count,
  groupBy,
  max,
  min,
  rollup,
  sortBy,
  sum,
  type GroupRollup,
} from '../src/aggregation';

// ---------------------------------------------------------------------------
// sum
// ---------------------------------------------------------------------------

describe('sum', () => {
  it('returns 0 for an empty array', () => {
    expect(sum([])).toBe(0);
  });

  it('returns the single element for a one-element array', () => {
    expect(sum([42])).toBe(42);
  });

  it('returns the total of positive numbers', () => {
    expect(sum([1, 2, 3, 4, 5])).toBe(15);
  });

  it('handles negative numbers', () => {
    expect(sum([-1, -2, -3])).toBe(-6);
  });

  it('handles mixed positive and negative numbers', () => {
    expect(sum([10, -3, 7, -2])).toBe(12);
  });

  it('handles floating-point values', () => {
    expect(sum([0.1, 0.2, 0.3])).toBeCloseTo(0.6);
  });
});

// ---------------------------------------------------------------------------
// average
// ---------------------------------------------------------------------------

describe('average', () => {
  it('returns NaN for an empty array', () => {
    expect(average([])).toBeNaN();
  });

  it('returns the single element for a one-element array', () => {
    expect(average([10])).toBe(10);
  });

  it('returns the arithmetic mean', () => {
    expect(average([1, 2, 3, 4, 5])).toBe(3);
  });

  it('handles floating-point precision', () => {
    expect(average([1, 2])).toBeCloseTo(1.5);
  });
});

// ---------------------------------------------------------------------------
// min
// ---------------------------------------------------------------------------

describe('min', () => {
  it('returns undefined for an empty array', () => {
    expect(min([])).toBeUndefined();
  });

  it('returns the single element for a one-element array', () => {
    expect(min([42])).toBe(42);
  });

  it('returns the smallest value', () => {
    expect(min([5, 3, 8, 1, 4])).toBe(1);
  });

  it('handles negative numbers', () => {
    expect(min([-5, -3, -8])).toBe(-8);
  });
});

// ---------------------------------------------------------------------------
// max
// ---------------------------------------------------------------------------

describe('max', () => {
  it('returns undefined for an empty array', () => {
    expect(max([])).toBeUndefined();
  });

  it('returns the single element for a one-element array', () => {
    expect(max([42])).toBe(42);
  });

  it('returns the largest value', () => {
    expect(max([5, 3, 8, 1, 4])).toBe(8);
  });

  it('handles negative numbers', () => {
    expect(max([-5, -3, -8])).toBe(-3);
  });
});

// ---------------------------------------------------------------------------
// count
// ---------------------------------------------------------------------------

describe('count', () => {
  it('returns 0 for an empty array', () => {
    expect(count([])).toBe(0);
  });

  it('returns the length of the array', () => {
    expect(count([1, 2, 3])).toBe(3);
  });

  it('counts a single element', () => {
    expect(count([99])).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// groupBy
// ---------------------------------------------------------------------------

describe('groupBy', () => {
  it('returns an empty object for an empty array', () => {
    expect(groupBy([], (x) => x)).toEqual({});
  });

  it('groups items by a string key', () => {
    const items = [
      { category: 'A', value: 1 },
      { category: 'B', value: 2 },
      { category: 'A', value: 3 },
    ];
    const result = groupBy(items, (i) => i.category);
    expect(result).toEqual({
      A: [{ category: 'A', value: 1 }, { category: 'A', value: 3 }],
      B: [{ category: 'B', value: 2 }],
    });
  });

  it('groups items by a numeric key', () => {
    const items = [
      { id: 1, name: 'one' },
      { id: 2, name: 'two' },
      { id: 1, name: 'uno' },
    ];
    const result = groupBy(items, (i) => i.id);
    expect(Object.keys(result)).toHaveLength(2);
    expect(result['1']).toHaveLength(2);
    expect(result['2']).toHaveLength(1);
  });

  it('does not mutate the original array', () => {
    const items = [{ g: 'x', v: 1 }, { g: 'y', v: 2 }];
    const original = [...items];
    groupBy(items, (i) => i.g);
    expect(items).toEqual(original);
  });
});

// ---------------------------------------------------------------------------
// sortBy
// ---------------------------------------------------------------------------

describe('sortBy', () => {
  it('returns an empty array for an empty input', () => {
    expect(sortBy([], (a, b) => a - b)).toEqual([]);
  });

  it('sorts numbers in ascending order', () => {
    expect(sortBy([3, 1, 4, 1, 5], (a, b) => a - b)).toEqual([1, 1, 3, 4, 5]);
  });

  it('sorts numbers in descending order', () => {
    expect(sortBy([3, 1, 4, 1, 5], (a, b) => b - a)).toEqual([5, 4, 3, 1, 1]);
  });

  it('does not mutate the original array', () => {
    const items = [3, 1, 4];
    const original = [...items];
    sortBy(items, (a, b) => a - b);
    expect(items).toEqual(original);
  });

  it('sorts objects by a property', () => {
    const items = [
      { name: 'Charlie', score: 90 },
      { name: 'Alice', score: 100 },
      { name: 'Bob', score: 95 },
    ];
    const sorted = sortBy(items, (a, b) => a.score - b.score);
    expect(sorted.map((i) => i.name)).toEqual(['Charlie', 'Bob', 'Alice']);
  });

  it('is a stable sort', () => {
    const items = [
      { key: 'a', order: 1 },
      { key: 'b', order: 2 },
      { key: 'c', order: 1 },
    ];
    const sorted = sortBy(items, (a, b) => a.order - b.order);
    expect(sorted.map((i) => i.key)).toEqual(['a', 'c', 'b']);
  });
});

// ---------------------------------------------------------------------------
// rollup
// ---------------------------------------------------------------------------

describe('rollup', () => {
  it('returns an empty array for an empty input', () => {
    expect(rollup([], 'group', 'value')).toEqual([]);
  });

  it('computes count, sum, avg, min, max for a single group', () => {
    const items = [
      { group: 'A', value: 10 },
      { group: 'A', value: 20 },
      { group: 'A', value: 30 },
    ];
    const result = rollup(items, 'group', 'value');
    expect(result).toHaveLength(1);
    const r = result[0]!;
    expect(r.group).toBe('A');
    expect(r.count).toBe(3);
    expect(r.sum).toBe(60);
    expect(r.avg).toBe(20);
    expect(r.min).toBe(10);
    expect(r.max).toBe(30);
  });

  it('computes separate rollups for multiple groups', () => {
    const items = [
      { group: 'A', value: 10 },
      { group: 'B', value: 20 },
      { group: 'A', value: 30 },
      { group: 'B', value: 40 },
    ];
    const result = rollup(items, 'group', 'value');
    expect(result).toHaveLength(2);

    const byGroup = Object.fromEntries(result.map((r) => [r.group, r]));

    expect(byGroup['A']!.count).toBe(2);
    expect(byGroup['A']!.sum).toBe(40);
    expect(byGroup['A']!.avg).toBe(20);
    expect(byGroup['A']!.min).toBe(10);
    expect(byGroup['A']!.max).toBe(30);

    expect(byGroup['B']!.count).toBe(2);
    expect(byGroup['B']!.sum).toBe(60);
    expect(byGroup['B']!.avg).toBe(30);
    expect(byGroup['B']!.min).toBe(20);
    expect(byGroup['B']!.max).toBe(40);
  });

  it('accepts a function as groupKey', () => {
    const items = [
      { category: 'X', value: 5 },
      { category: 'Y', value: 15 },
      { category: 'X', value: 25 },
    ];
    const result = rollup(items, (i) => i.category, 'value');
    expect(result).toHaveLength(2);
    const byGroup = Object.fromEntries(result.map((r) => [r.group, r]));
    expect(byGroup['X']!.count).toBe(2);
    expect(byGroup['X']!.sum).toBe(30);
    expect(byGroup['Y']!.count).toBe(1);
    expect(byGroup['Y']!.sum).toBe(15);
  });

  it('handles a single item per group', () => {
    const items = [{ group: 'Solo', value: 7 }];
    const result = rollup(items, 'group', 'value');
    expect(result).toHaveLength(1);
    expect(result[0]!.count).toBe(1);
    expect(result[0]!.sum).toBe(7);
    expect(result[0]!.avg).toBe(7);
    expect(result[0]!.min).toBe(7);
    expect(result[0]!.max).toBe(7);
  });

  it('applies precision rounding', () => {
    const items = [
      { group: 'A', value: 1 },
      { group: 'A', value: 2 },
    ];
    const result = rollup(items, 'group', 'value', { precision: 2 });
    expect(result[0]!.avg).toBe(1.5);
  });

  it('handles numeric group keys', () => {
    const items = [
      { group: 1, value: 10 },
      { group: 2, value: 20 },
      { group: 1, value: 30 },
    ];
    const result = rollup(items, 'group', 'value');
    expect(result).toHaveLength(2);
    const byGroup = Object.fromEntries(result.map((r) => [r.group, r]));
    expect(byGroup['1']!.count).toBe(2);
    expect(byGroup['1']!.sum).toBe(40);
    expect(byGroup['2']!.count).toBe(1);
    expect(byGroup['2']!.sum).toBe(20);
  });

  it('does not mutate the original array', () => {
    const items = [{ group: 'A', value: 10 }];
    const original = [...items];
    rollup(items, 'group', 'value');
    expect(items).toEqual(original);
  });
});

// ---------------------------------------------------------------------------
// GroupRollup type
// ---------------------------------------------------------------------------

describe('GroupRollup type', () => {
  it('has all required fields', () => {
    const rollup: GroupRollup = {
      group: 'test',
      count: 1,
      sum: 10,
      avg: 10,
      min: 10,
      max: 10,
    };
    expect(rollup.group).toBe('test');
    expect(rollup.count).toBe(1);
    expect(rollup.sum).toBe(10);
    expect(rollup.avg).toBe(10);
    expect(rollup.min).toBe(10);
    expect(rollup.max).toBe(10);
  });
});
