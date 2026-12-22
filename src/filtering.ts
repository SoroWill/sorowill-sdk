/**
 * Declarative record filtering with operators and boolean composition (#957).
 *
 * Filters are plain JSON-like objects, so they can be stored, sent over the
 * wire, or built from user input. Compile a filter once with
 * {@link compileFilter} to reuse it across many record lists.
 *
 * @example
 * ```ts
 * const expr: FilterExpression = {
 *   and: [
 *     { field: 'status', op: 'in', value: ['active', 'pending'] },
 *     { or: [
 *         { field: 'balance', op: 'gte', value: 1000n },
 *         { not: { field: 'owner.verified', op: 'exists', value: false } },
 *     ] },
 *   ],
 * };
 * const matching = filterRecords(wills, expr);
 * ```
 */

import { compareValues } from './sorting';

/** Supported comparison operators. */
export type FilterOperator =
  | 'eq'
  | 'ne'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'nin'
  | 'contains'
  | 'startsWith'
  | 'endsWith'
  | 'exists';

/** A single comparison of a (possibly dotted, e.g. `owner.id`) field against a value. */
export interface FilterCondition {
  field: string;
  op: FilterOperator;
  /**
   * Comparison operand. Required for every operator except `exists`, where it
   * is a boolean (default `true`). `in` and `nin` require an array.
   */
  value?: unknown;
}

/** Boolean combination of filters. */
export type FilterExpression =
  | FilterCondition
  | { and: FilterExpression[] }
  | { or: FilterExpression[] }
  | { not: FilterExpression };

/** A compiled filter. */
export type RecordPredicate<T> = (record: T) => boolean;

const OPERATORS: ReadonlySet<string> = new Set<FilterOperator>([
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'nin',
  'contains',
  'startsWith',
  'endsWith',
  'exists',
]);

function isAnd(e: FilterExpression): e is { and: FilterExpression[] } {
  return typeof e === 'object' && e !== null && 'and' in e;
}

function isOr(e: FilterExpression): e is { or: FilterExpression[] } {
  return typeof e === 'object' && e !== null && 'or' in e;
}

function isNot(e: FilterExpression): e is { not: FilterExpression } {
  return typeof e === 'object' && e !== null && 'not' in e;
}

/** Reads a dotted path from a record. Missing intermediate values yield undefined. */
function readPath(record: unknown, segments: readonly string[]): unknown {
  let current: unknown = record;
  for (const segment of segments) {
    if (current === null || current === undefined) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/** Equality: Dates by timestamp, everything else by `===` (bigint compares by value). */
function equals(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }
  return a === b;
}

/** Ordering comparisons only apply between values of the same primitive kind. */
function sameKind(a: unknown, b: unknown): boolean {
  const isNum = (v: unknown) => typeof v === 'number' || typeof v === 'bigint';
  if (isNum(a) && isNum(b)) {
    return true;
  }
  if (a instanceof Date && b instanceof Date) {
    return true;
  }
  return typeof a === typeof b && (typeof a === 'string' || typeof a === 'boolean');
}

function compileCondition<T>(condition: FilterCondition): RecordPredicate<T> {
  const { field, op } = condition;
  if (!OPERATORS.has(op)) {
    throw new TypeError(`Unknown filter operator "${String(op)}" on field "${field}"`);
  }
  if (typeof field !== 'string' || field.length === 0) {
    throw new TypeError('Filter field must be a non-empty string');
  }

  const segments = field.split('.');
  const read = (record: T) => readPath(record, segments);
  const value = condition.value;

  if (op === 'exists') {
    const wanted = value === undefined ? true : Boolean(value);
    return (record) => {
      const v = read(record);
      return (v !== undefined && v !== null) === wanted;
    };
  }

  if (op === 'in' || op === 'nin') {
    if (!Array.isArray(value)) {
      throw new TypeError(`Filter operator "${op}" requires an array value`);
    }
    const members = value as unknown[];
    const inList = (v: unknown) => members.some((m) => equals(v, m));
    return op === 'in' ? (record) => inList(read(record)) : (record) => !inList(read(record));
  }

  switch (op) {
    case 'eq':
      return (record) => equals(read(record), value);
    case 'ne':
      return (record) => !equals(read(record), value);
    case 'gt':
      return (record) => {
        const v = read(record);
        return sameKind(v, value) && compareValues(v, value) > 0 && !Number.isNaN(v as number);
      };
    case 'gte':
      return (record) => {
        const v = read(record);
        return sameKind(v, value) && compareValues(v, value) >= 0 && !Number.isNaN(v as number);
      };
    case 'lt':
      return (record) => {
        const v = read(record);
        return sameKind(v, value) && compareValues(v, value) < 0 && !Number.isNaN(v as number);
      };
    case 'lte':
      return (record) => {
        const v = read(record);
        return sameKind(v, value) && compareValues(v, value) <= 0 && !Number.isNaN(v as number);
      };
    case 'contains':
      return (record) => {
        const v = read(record);
        if (typeof v === 'string' && typeof value === 'string') {
          return v.includes(value);
        }
        if (Array.isArray(v)) {
          return v.some((item) => equals(item, value));
        }
        return false;
      };
    case 'startsWith':
      return (record) => {
        const v = read(record);
        return typeof v === 'string' && typeof value === 'string' && v.startsWith(value);
      };
    case 'endsWith':
      return (record) => {
        const v = read(record);
        return typeof v === 'string' && typeof value === 'string' && v.endsWith(value);
      };
  }
}

/**
 * Compiles a filter expression into a reusable predicate. Field paths are
 * parsed and operators validated once, here, not per record.
 *
 * Empty `and` is always true; empty `or` is always false.
 *
 * @throws {TypeError} for unknown operators, empty fields, or malformed operands.
 */
export function compileFilter<T>(expression: FilterExpression): RecordPredicate<T> {
  if (isAnd(expression)) {
    const parts = expression.and.map((e) => compileFilter<T>(e));
    return (record) => parts.every((p) => p(record));
  }
  if (isOr(expression)) {
    const parts = expression.or.map((e) => compileFilter<T>(e));
    return (record) => parts.some((p) => p(record));
  }
  if (isNot(expression)) {
    const inner = compileFilter<T>(expression.not);
    return (record) => !inner(record);
  }
  return compileCondition<T>(expression as FilterCondition);
}

/** Returns true if the record satisfies the filter. Prefer compileFilter for repeated use. */
export function matchesFilter<T>(record: T, expression: FilterExpression): boolean {
  return compileFilter<T>(expression)(record);
}

/**
 * Returns the records that satisfy the filter, preserving input order.
 * The input array is not mutated.
 */
export function filterRecords<T>(records: readonly T[], expression: FilterExpression): T[] {
  const predicate = compileFilter<T>(expression);
  return records.filter((record) => predicate(record));
}
