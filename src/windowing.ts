/**
 * SDK windowing — time-window and count-window operations for data series (#960).
 *
 * Supports two window strategies:
 * - **Tumbling**: fixed-size, non-overlapping windows. The slide equals the size.
 * - **Sliding**: fixed-size windows that advance by a configurable slide interval.
 *
 * Windows can be created by data-point count (via {@link createWindows}) or by
 * timestamp duration (via {@link createTimeWindows}). Aggregate functions (sum,
 * avg, min, max, count) can be applied to the resulting windows.
 *
 * @example
 * ```ts
 * // Count-based tumbling windows (every 3 data points)
 * const windows = createWindows([1, 2, 3, 4, 5, 6, 7], { size: 3 });
 * // => [{ start: 0, end: 3, values: [1, 2, 3] },
 * //     { start: 3, end: 6, values: [4, 5, 6] },
 * //     { start: 6, end: 7, values: [7] }]
 *
 * // Time-based sliding windows (every 10 seconds, slide every 5 seconds)
 * const timestamps = [0, 3000, 7000, 12000, 15000];
 * const data = [10, 20, 30, 40, 50];
 * const windows = createTimeWindows(timestamps, data, {
 *   size: 10_000, slide: 5000,
 * });
 *
 * // Aggregate across windows
 * const totals = aggregateWindows(windows, sum);
 * ```
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Window strategy. */
export enum WindowType {
  /** Fixed-size, non-overlapping windows. */
  Tumbling = 'tumbling',
  /** Fixed-size windows that slide forward by a configurable interval. */
  Sliding = 'sliding',
}

/** Configuration for creating windows over a data series. */
export interface WindowOptions {
  /** Window strategy. Defaults to {@link WindowType.Tumbling}. */
  type?: WindowType;
  /**
   * Window size.
   * - In count-based mode (see {@link createWindows}): number of data points
   *   per window.
   * - In time-based mode (see {@link createTimeWindows}): duration in
   *   milliseconds.
   */
  size: number;
  /**
   * Slide interval.
   * - In count-based mode: number of data points to advance between windows.
   * - In time-based mode: milliseconds to advance between windows.
   *
   * Defaults to `size` (non-overlapping). For sliding windows, must be a
   * positive value ≤ `size`.
   */
  slide?: number;
}

/** A single window over a data series. */
export interface Window<T> {
  /** Inclusive start bound (zero-based index for count, timestamp ms for time). */
  start: number;
  /** Exclusive end bound (index or timestamp). */
  end: number;
  /** Data points falling within this window. */
  values: T[];
}

/** An aggregate result computed over a window. */
export interface WindowAggregate<T> {
  start: number;
  end: number;
  value: T;
}

// ---------------------------------------------------------------------------
// Aggregate function types and helpers
// ---------------------------------------------------------------------------

/** Shape of an aggregate function. Accepts an array of values and returns a single result. */
export type AggregateFn<T, R> = (values: T[]) => R;

/**
 * Sum of the window's numeric values.
 * Returns `0` for an empty window.
 */
export const sum: AggregateFn<number, number> = (values: number[]): number => {
  let s = 0;
  for (let i = 0; i < values.length; i++) {
    s += values[i]!;
  }
  return s;
};

/**
 * Arithmetic mean (average) of the window's numeric values.
 * Returns `NaN` for an empty window.
 */
export const avg: AggregateFn<number, number> = (values: number[]): number => {
  if (values.length === 0) return NaN;
  return sum(values) / values.length;
};

/**
 * Minimum value in the window.
 * Returns `NaN` for an empty window.
 */
export const min: AggregateFn<number, number> = (values: number[]): number => {
  if (values.length === 0) return NaN;
  let m = values[0]!;
  for (let i = 1; i < values.length; i++) {
    if (values[i]! < m) m = values[i]!;
  }
  return m;
};

/**
 * Maximum value in the window.
 * Returns `NaN` for an empty window.
 */
export const max: AggregateFn<number, number> = (values: number[]): number => {
  if (values.length === 0) return NaN;
  let m = values[0]!;
  for (let i = 1; i < values.length; i++) {
    if (values[i]! > m) m = values[i]!;
  }
  return m;
};

/**
 * Count of items in the window.
 * Works with any data type; always returns a non-negative integer.
 */
export const count: AggregateFn<unknown, number> = (values: unknown[]): number => values.length;

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function validateOptions(options: WindowOptions): void {
  if (typeof options.size !== 'number' || !Number.isFinite(options.size) || options.size <= 0) {
    throw new WindowError(`Window size must be a positive finite number, got ${options.size}`);
  }
  if (options.slide !== undefined) {
    if (typeof options.slide !== 'number' || !Number.isFinite(options.slide) || options.slide <= 0) {
      throw new WindowError(`Window slide must be a positive finite number, got ${options.slide}`);
    }
    if (options.slide > options.size) {
      throw new WindowError(
        `Window slide (${options.slide}) must not exceed window size (${options.size})`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Window creation
// ---------------------------------------------------------------------------

/**
 * Creates windows over an array of data values using count-based boundaries.
 *
 * Each window covers a fixed number of data points (the `size`). Tumbling
 * windows partition data into adjacent chunks. Sliding windows advance by
 * `slide` points, allowing overlap.
 *
 * The last window may be smaller than `size` if fewer points remain. Empty
 * windows (where start ≥ data length) are never produced.
 *
 * @param data - The data series. Windows reference the original array elements
 *   by slice, not by copy.
 * @param options - Window configuration ({@link WindowOptions}).
 * @returns An array of {@link Window} objects.
 *
 * @throws {WindowError} If `size` or `slide` are invalid.
 *
 * @example
 * ```ts
 * const windows = createWindows([1, 2, 3, 4, 5], { size: 2, slide: 1 });
 * // start:0 end:2 [1,2], start:1 end:3 [2,3], start:2 end:4 [3,4], start:3 end:5 [4,5]
 * ```
 */
export function createWindows<T>(data: readonly T[], options: WindowOptions): Window<T>[] {
  validateOptions(options);
  const type = options.type ?? WindowType.Tumbling;
  const size = Math.floor(options.size);
  const slide = options.slide !== undefined ? Math.floor(options.slide) : size;

  if (size < 1) {
    throw new WindowError(`Window size must be at least 1, got ${size}`);
  }
  if (slide < 1) {
    throw new WindowError(`Window slide must be at least 1, got ${slide}`);
  }

  const result: Window<T>[] = [];
  const n = data.length;

  if (n === 0) return result;

  if (type === WindowType.Tumbling) {
    for (let start = 0; start < n; start += size) {
      const end = Math.min(start + size, n);
      result.push({ start, end, values: data.slice(start, end) });
    }
  } else {
    // Sliding
    for (let start = 0; start < n; start += slide) {
      const end = Math.min(start + size, n);
      result.push({ start, end, values: data.slice(start, end) });
      if (start + slide >= n) break;
    }
  }

  return result;
}

/**
 * Creates windows over a time-series data array using timestamp-based
 * boundaries.
 *
 * Each window covers a fixed duration (the `size` in milliseconds). Windows
 * are aligned to the first data point's timestamp rather than to absolute
 * clock boundaries. Tumbling windows partition time into non-overlapping
 * intervals; sliding windows advance by `slide` milliseconds.
 *
 * A data point belongs to a window if its timestamp is in
 * `[windowStart, windowEnd)`. Empty windows (zero data points) are never
 * produced.
 *
 * @param timestamps - Timestamps in milliseconds, one per data element.
 *   Must be non-decreasing.
 * @param data - Data values parallel to `timestamps`.
 * @param options - Window configuration ({@link WindowOptions}) with `unit`
 *   implicitly forced to `'time'`.
 * @returns An array of {@link Window} objects.
 *
 * @throws {WindowError} If `size` or `slide` are invalid, or if timestamps
 *   are not non-decreasing.
 *
 * @example
 * ```ts
 * const ts = [0, 2000, 5000, 9000, 15000];
 * const vals = [1, 2, 3, 4, 5];
 * const windows = createTimeWindows(ts, vals, { size: 5000, slide: 2500, type: WindowType.Sliding });
 * ```
 */
export function createTimeWindows<T>(
  timestamps: readonly number[],
  data: readonly T[],
  options: WindowOptions,
): Window<T>[] {
  if (timestamps.length !== data.length) {
    throw new WindowError(
      `timestamps length (${timestamps.length}) must match data length (${data.length})`,
    );
  }

  validateOptions(options);

  const type = options.type ?? WindowType.Tumbling;
  const size = options.size;
  const slide = options.slide ?? size;

  if (size <= 0) {
    throw new WindowError(`Time window size must be positive, got ${size}`);
  }
  if (slide <= 0) {
    throw new WindowError(`Time window slide must be positive, got ${slide}`);
  }
  if (slide > size) {
    throw new WindowError(
      `Time window slide (${slide}) must not exceed size (${size})`,
    );
  }

  const n = data.length;
  if (n === 0) return [];

  // Verify timestamps are non-decreasing.
  for (let i = 1; i < n; i++) {
    if (timestamps[i]! < timestamps[i - 1]!) {
      throw new WindowError(
        `Timestamps must be non-decreasing; index ${i} (${timestamps[i]}) < index ${i - 1} (${timestamps[i - 1]})`,
      );
    }
  }

  const firstTs = timestamps[0]!;
  const lastTs = timestamps[n - 1]!;
  const result: Window<T>[] = [];

  if (type === WindowType.Tumbling) {
    for (let start = firstTs; start <= lastTs; start += size) {
      const end = start + size;
      const values: T[] = [];
      for (let i = 0; i < n; i++) {
        if (timestamps[i]! >= start && timestamps[i]! < end) {
          values.push(data[i]!);
        }
      }
      if (values.length > 0) {
        result.push({ start, end, values });
      }
    }
  } else {
    // Sliding
    // Iterate until the start of the window exceeds the last timestamp.
    for (let start = firstTs; start <= lastTs; start += slide) {
      const end = start + size;
      const values: T[] = [];
      for (let i = 0; i < n; i++) {
        if (timestamps[i]! >= start && timestamps[i]! < end) {
          values.push(data[i]!);
        }
      }
      if (values.length > 0) {
        result.push({ start, end, values });
      }
    }
  }

  return result;
}

/**
 * Applies an aggregate function to each window in an array and returns the
 * aggregated results.
 *
 * The input windows are not mutated.
 *
 * @param windows - Array of {@link Window} objects (produced by
 *   {@link createWindows} or {@link createTimeWindows}).
 * @param fn - The aggregate function to apply to each window's values.
 * @returns An array of {@link WindowAggregate} preserving window order.
 *
 * @example
 * ```ts
 * const windows = createWindows([1, 2, 3, 4, 5], { size: 2 });
 * const averages = aggregateWindows(windows, avg);
 * // => [{ start: 0, end: 2, value: 1.5 }, { start: 2, end: 4, value: 3.5 }, { start: 4, end: 5, value: 5 }]
 * ```
 */
export function aggregateWindows<T, R>(
  windows: readonly Window<T>[],
  fn: AggregateFn<T, R>,
): WindowAggregate<R>[] {
  return windows.map((w) => ({
    start: w.start,
    end: w.end,
    value: fn(w.values),
  }));
}

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

/** Thrown when window configuration or input data is invalid. */
export class WindowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WindowError';
  }
}