/**
 * SDK metric aggregation utilities (#959).
 *
 * Provides typed aggregation functions (sum, average, min, max, count),
 * grouping, sorting, and grouped rollups for SDK telemetry and metric data.
 *
 * All functions are pure and do not mutate their inputs.
 */

/**
 * Result of a grouped rollup aggregation.
 */
export interface GroupRollup {
  /** The group key this rollup corresponds to. */
  group: string;
  /** Number of values in this group. */
  count: number;
  /** Sum of all values in this group. */
  sum: number;
  /** Arithmetic mean of values in this group. */
  avg: number;
  /** Minimum value in this group. */
  min: number;
  /** Maximum value in this group. */
  max: number;
}

/**
 * Options for {@link rollup}.
 */
export interface RollupOptions {
  /**
   * Numeric precision for avg, min, max, and sum results.
   * Values are rounded to this many decimal places using `Math.round`.
   * @default 6
   */
  precision?: number;
}

/**
 * Returns the arithmetic sum of `values`. Returns `0` for an empty array.
 */
export function sum(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0);
}

/**
 * Returns the arithmetic mean of `values`. Returns `NaN` for an empty array.
 */
export function average(values: number[]): number {
  if (values.length === 0) return NaN;
  return sum(values) / values.length;
}

/**
 * Returns the minimum value in `values`. Returns `undefined` for an empty array.
 */
export function min(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  return Math.min(...values);
}

/**
 * Returns the maximum value in `values`. Returns `undefined` for an empty array.
 */
export function max(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  return Math.max(...values);
}

/**
 * Returns the number of elements in `values`. Equivalent to `values.length`
 * but provided as a first-class aggregation function for consistency.
 */
export function count(values: number[]): number {
  return values.length;
}

/**
 * Groups `items` by the key returned by `keyFn`.
 *
 * The returned object maps each distinct key to the array of items that
 * produced it. Keys are always strings.
 */
export function groupBy<T, K extends string | number | symbol>(
  items: readonly T[],
  keyFn: (item: T) => K,
): Record<string, T[]> {
  const groups: Record<string, T[]> = {};
  for (const item of items) {
    const key = String(keyFn(item));
    if (!groups[key]) {
      groups[key] = [];
    }
    groups[key].push(item);
  }
  return groups;
}

/**
 * Returns a new array with `items` sorted by `sortFn`.
 *
 * Does not mutate the original array. Uses a stable sort.
 */
export function sortBy<T>(items: readonly T[], sortFn: (a: T, b: T) => number): T[] {
  return [...items].sort(sortFn);
}

/**
 * Computes a grouped rollup of `values` keyed by `groupKey`.
 *
 * Each group gets `count`, `sum`, `avg`, `min`, and `max` for the numeric
 * values associated with it.
 *
 * @param items - The data rows to aggregate.
 * @param groupKey - The property name (or accessor) used to partition rows.
 * @param valueKey - The property name (or accessor) holding the numeric value to aggregate.
 * @param options - Optional precision control.
 */
export function rollup<T extends Record<string, unknown>>(
  items: readonly T[],
  groupKey: keyof T | ((item: T) => string),
  valueKey: keyof T,
  options: RollupOptions = {},
): GroupRollup[] {
  const precision = options.precision ?? 6;
  const factor = 10 ** precision;

  const resolveGroup = (item: T): string =>
    typeof groupKey === 'function' ? groupKey(item) : String(item[groupKey]);

  const resolveValue = (item: T): number => {
    const raw = item[valueKey];
    if (typeof raw === 'number') return raw;
    if (typeof raw === 'bigint') return Number(raw);
    if (typeof raw === 'string') return Number(raw);
    return 0;
  };

  const groups = groupBy(items, resolveGroup);

  return Object.entries(groups).map(([group, groupItems]) => {
    const values = groupItems.map(resolveValue);
    const cnt = values.length;
    const s = values.reduce((a, v) => a + v, 0);
    const avg = cnt > 0 ? s / cnt : NaN;
    return {
      group,
      count: cnt,
      sum: Math.round(s * factor) / factor,
      avg: Math.round(avg * factor) / factor,
      min: Math.round((cnt > 0 ? Math.min(...values) : 0) * factor) / factor,
      max: Math.round((cnt > 0 ? Math.max(...values) : 0) * factor) / factor,
    };
  });
}
