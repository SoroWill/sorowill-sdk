/**
 * Multi-field sorting for SDK record lists (#956).
 */

/** Sort direction for a criterion. */
export type SortDirection = 'asc' | 'desc';

/** One sort key. Criteria are applied in array order (primary, secondary, ...). */
export interface SortCriterion<T> {
  /** Returns the value to sort by. */
  key: (record: T) => unknown;
  /** Defaults to 'asc'. 'desc' reverses this criterion only. */
  direction?: SortDirection;
  /** Where null/undefined values go. Defaults to 'last' regardless of direction. */
  nulls?: 'first' | 'last';
}

/** Rank used to order values of different runtime types deterministically. */
function typeRank(value: unknown): number {
  switch (typeof value) {
    case 'boolean':
      return 1;
    case 'number':
    case 'bigint':
      return 2;
    case 'string':
      return 3;
    default:
      return value instanceof Date ? 4 : 5;
  }
}

/**
 * Total ordering over unknown values, returning a negative, zero or positive
 * number. Null/undefined compare as "missing" and are placed by the caller.
 *
 * - Numbers and bigints compare numerically; NaN sorts after all numbers.
 * - Strings compare by UTF-16 code unit (locale independent, deterministic).
 * - Dates compare by timestamp.
 * - Values of different kinds order by type rank (boolean < number < string < date < other).
 */
export function compareValues(a: unknown, b: unknown): number {
  const ra = typeRank(a);
  const rb = typeRank(b);
  if (ra !== rb) {
    return ra - rb;
  }

  if (a instanceof Date && b instanceof Date) {
    return compareValues(a.getTime(), b.getTime());
  }

  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) || Number.isNaN(b)) {
      return Number.isNaN(a) === Number.isNaN(b) ? 0 : Number.isNaN(a) ? 1 : -1;
    }
  }

  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b);
  }

  if (typeof a === 'string' && typeof b === 'string') {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  if ((typeof a === 'number' || typeof a === 'bigint') && (typeof b === 'number' || typeof b === 'bigint')) {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  // Objects and any other values: no meaningful order; keep input order.
  return 0;
}

/**
 * Returns a new array sorted by the given criteria. The input is not mutated.
 *
 * The sort is stable, and each key is extracted once per record, so the
 * cost is O(n) key extractions plus O(n log n) comparisons.
 *
 * @example
 * ```ts
 * sortBy(wills, [
 *   { key: (w) => w.status },
 *   { key: (w) => w.createdAt, direction: 'desc' },
 * ]);
 * ```
 */
export function sortBy<T>(records: readonly T[], criteria: readonly SortCriterion<T>[]): T[] {
  if (criteria.length === 0) {
    return records.slice();
  }

  // Decorate: extract keys once.
  const decorated = records.map((record, index) => ({
    record,
    index,
    keys: criteria.map((c) => c.key(record)),
  }));

  decorated.sort((x, y) => {
    for (let i = 0; i < criteria.length; i++) {
      const { direction = 'asc', nulls = 'last' } = criteria[i]!;
      const a = x.keys[i];
      const b = y.keys[i];
      const aMissing = a === null || a === undefined;
      const bMissing = b === null || b === undefined;

      if (aMissing || bMissing) {
        if (aMissing && bMissing) {
          continue;
        }
        const missingFirst = nulls === 'first';
        return aMissing === missingFirst ? -1 : 1;
      }

      const cmp = compareValues(a, b);
      if (cmp !== 0) {
        return direction === 'desc' ? -cmp : cmp;
      }
    }
    return x.index - y.index;
  });

  // Undecorate.
  return decorated.map((d) => d.record);
}

/**
 * Returns a new array in reverse order of the given array.
 * Equivalent to sorting by the reversed input order, without any comparisons.
 */
export function reverseRecords<T>(records: readonly T[]): T[] {
  return records.slice().reverse();
}
