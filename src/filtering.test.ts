import { describe, expect, it } from 'vitest';
import { compileFilter, filterRecords, matchesFilter, type FilterExpression } from './filtering';

interface Will {
  id: string;
  status: string;
  amount: number;
  tags: string[];
  owner: { name: string; verified?: boolean };
}

const wills: Will[] = [
  { id: '1', status: 'active', amount: 500, tags: ['family'], owner: { name: 'Alice', verified: true } },
  { id: '2', status: 'pending', amount: 1500, tags: [], owner: { name: 'Bob' } },
  { id: '3', status: 'closed', amount: 1000, tags: ['charity', 'family'], owner: { name: 'Alicia', verified: false } },
];

const ids = (list: Will[]) => list.map((w) => w.id);

describe('filterRecords', () => {
  it('supports equality and inequality', () => {
    expect(ids(filterRecords(wills, { field: 'status', op: 'eq', value: 'active' }))).toEqual(['1']);
    expect(ids(filterRecords(wills, { field: 'status', op: 'ne', value: 'active' }))).toEqual(['2', '3']);
  });

  it('supports ordering operators on numbers and strings only', () => {
    expect(ids(filterRecords(wills, { field: 'amount', op: 'gt', value: 1000 }))).toEqual(['2']);
    expect(ids(filterRecords(wills, { field: 'amount', op: 'gte', value: 1000 }))).toEqual(['2', '3']);
    expect(ids(filterRecords(wills, { field: 'amount', op: 'lt', value: 1000 }))).toEqual(['1']);
    expect(ids(filterRecords(wills, { field: 'amount', op: 'lte', value: 1000 }))).toEqual(['1', '3']);
    // Type mismatch never matches.
    expect(filterRecords(wills, { field: 'status', op: 'gt', value: 5 })).toEqual([]);
  });

  it('supports in and nin', () => {
    expect(ids(filterRecords(wills, { field: 'status', op: 'in', value: ['active', 'closed'] }))).toEqual(['1', '3']);
    expect(ids(filterRecords(wills, { field: 'status', op: 'nin', value: ['active'] }))).toEqual(['2', '3']);
    expect(() => compileFilter({ field: 'status', op: 'in', value: 'active' })).toThrow(TypeError);
  });

  it('supports string and array containment', () => {
    expect(ids(filterRecords(wills, { field: 'owner.name', op: 'startsWith', value: 'Ali' }))).toEqual(['1', '3']);
    expect(ids(filterRecords(wills, { field: 'owner.name', op: 'endsWith', value: 'ob' }))).toEqual(['2']);
    expect(ids(filterRecords(wills, { field: 'owner.name', op: 'contains', value: 'lic' }))).toEqual(['1', '3']);
    expect(ids(filterRecords(wills, { field: 'tags', op: 'contains', value: 'family' }))).toEqual(['1', '3']);
  });

  it('supports exists on dotted paths, including missing intermediates', () => {
    expect(ids(filterRecords(wills, { field: 'owner.verified', op: 'exists' }))).toEqual(['1', '3']);
    expect(ids(filterRecords(wills, { field: 'owner.verified', op: 'exists', value: false }))).toEqual(['2']);
  });

  it('composes complex filters with and / or / not', () => {
    const expr: FilterExpression = {
      and: [
        { field: 'status', op: 'ne', value: 'closed' },
        { or: [{ field: 'amount', op: 'gt', value: 1000 }, { field: 'owner.verified', op: 'eq', value: true }] },
      ],
    };
    expect(ids(filterRecords(wills, expr))).toEqual(['1', '2']);
    expect(ids(filterRecords(wills, { not: { field: 'status', op: 'eq', value: 'active' } }))).toEqual(['2', '3']);
  });

  it('treats empty and as true and empty or as false', () => {
    expect(filterRecords(wills, { and: [] })).toHaveLength(3);
    expect(filterRecords(wills, { or: [] })).toHaveLength(0);
  });

  it('rejects unknown operators and empty fields at compile time', () => {
    expect(() => compileFilter({ field: 'x', op: 'regex' as never, value: 1 })).toThrow(TypeError);
    expect(() => compileFilter({ field: '', op: 'eq', value: 1 })).toThrow(TypeError);
  });
});

describe('compileFilter / matchesFilter', () => {
  it('compiles once and reuses the predicate', () => {
    const predicate = compileFilter<Will>({ field: 'id', op: 'eq', value: '2' });
    expect(wills.filter(predicate).map((w) => w.id)).toEqual(['2']);
    expect(matchesFilter(wills[0], { field: 'id', op: 'eq', value: '1' })).toBe(true);
  });
});
