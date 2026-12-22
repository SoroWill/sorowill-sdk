import { describe, expect, it } from 'vitest';
import { compareValues, reverseRecords, sortBy } from './sorting';

interface Row {
  name: string;
  rank: number | null;
  score: number;
}

const rows: Row[] = [
  { name: 'b', rank: 2, score: 10 },
  { name: 'a', rank: null, score: 10 },
  { name: 'c', rank: 1, score: 5 },
  { name: 'd', rank: 2, score: 20 },
];

describe('sortBy', () => {
  it('sorts by a single ascending key and does not mutate input', () => {
    const copy = rows.slice();
    const sorted = sortBy(rows, [{ key: (r) => r.name }]);
    expect(sorted.map((r) => r.name)).toEqual(['a', 'b', 'c', 'd']);
    expect(rows).toEqual(copy);
  });

  it('applies multiple criteria in order', () => {
    const sorted = sortBy(rows, [{ key: (r) => r.rank }, { key: (r) => r.score }]);
    expect(sorted.map((r) => r.name)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('supports descending criteria independently', () => {
    const sorted = sortBy(rows, [
      { key: (r) => r.score, direction: 'desc' },
      { key: (r) => r.name, direction: 'desc' },
    ]);
    expect(sorted.map((r) => r.name)).toEqual(['d', 'b', 'a', 'c']);
  });

  it('places missing values last by default and first on request', () => {
    expect(sortBy(rows, [{ key: (r) => r.rank }]).map((r) => r.name)).toEqual(['c', 'b', 'd', 'a']);
    expect(sortBy(rows, [{ key: (r) => r.rank, nulls: 'first' }]).map((r) => r.name)[0]).toBe('a');
    expect(sortBy(rows, [{ key: (r) => r.rank, direction: 'desc' }]).map((r) => r.name)[3]).toBe('a');
  });

  it('is stable for equal keys', () => {
    const sorted = sortBy(rows, [{ key: (r) => r.score }]);
    expect(sorted.map((r) => r.name)).toEqual(['c', 'b', 'a', 'd']);
  });

  it('returns a copy when no criteria are given', () => {
    const sorted = sortBy(rows, []);
    expect(sorted).toEqual(rows);
    expect(sorted).not.toBe(rows);
  });

  it('extracts each key once per record', () => {
    let calls = 0;
    sortBy(rows, [{ key: (r) => (calls++, r.score) }]);
    expect(calls).toBe(rows.length);
  });
});

describe('compareValues', () => {
  it('orders numbers, strings, dates and mixed types deterministically', () => {
    expect(compareValues(1, 2)).toBeLessThan(0);
    expect(compareValues('b', 'a')).toBeGreaterThan(0);
    expect(compareValues(new Date(1), new Date(2))).toBeLessThan(0);
    expect(compareValues(true, 5)).toBeLessThan(0);
    expect(compareValues(NaN, 1)).toBeGreaterThan(0);
  });
});

describe('reverseRecords', () => {
  it('returns a reversed copy', () => {
    expect(reverseRecords([1, 2, 3])).toEqual([3, 2, 1]);
  });
});
