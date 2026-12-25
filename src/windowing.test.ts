import { describe, expect, it } from 'vitest';
import {
  aggregateWindows,
  avg,
  count,
  createTimeWindows,
  createWindows,
  max,
  min,
  sum,
  WindowError,
  WindowType,
} from './windowing';

// ---------------------------------------------------------------------------
// createWindows (count-based)
// ---------------------------------------------------------------------------

describe('createWindows (count-based)', () => {
  it('partitions data into tumbling windows by count', () => {
    const data = [1, 2, 3, 4, 5, 6, 7];
    const windows = createWindows(data, { size: 3 });
    expect(windows).toHaveLength(3);
    expect(windows[0]!).toEqual({ start: 0, end: 3, values: [1, 2, 3] });
    expect(windows[1]!).toEqual({ start: 3, end: 6, values: [4, 5, 6] });
    expect(windows[2]!).toEqual({ start: 6, end: 7, values: [7] });
  });

  it('supports sliding windows with overlap', () => {
    const data = [1, 2, 3, 4, 5];
    const windows = createWindows(data, { size: 3, slide: 1, type: WindowType.Sliding });
    expect(windows).toHaveLength(3);
    expect(windows[0]!).toEqual({ start: 0, end: 3, values: [1, 2, 3] });
    expect(windows[1]!).toEqual({ start: 1, end: 4, values: [2, 3, 4] });
    expect(windows[2]!).toEqual({ start: 2, end: 5, values: [3, 4, 5] });
  });

  it('returns a single window when data fits exactly into one', () => {
    const data = [10, 20];
    const windows = createWindows(data, { size: 5 });
    expect(windows).toHaveLength(1);
    expect(windows[0]!.values).toEqual([10, 20]);
  });

  it('returns empty array for empty data', () => {
    expect(createWindows([], { size: 3 })).toEqual([]);
  });

  it('returns single-element windows when size is 1', () => {
    const data = [1, 2, 3];
    const windows = createWindows(data, { size: 1 });
    expect(windows).toHaveLength(3);
    expect(windows[0]!.values).toEqual([1]);
    expect(windows[1]!.values).toEqual([2]);
    expect(windows[2]!.values).toEqual([3]);
  });

  it('tumbling accepts explicit type', () => {
    const data = [1, 2, 3, 4];
    const windows = createWindows(data, { size: 2, type: WindowType.Tumbling });
    expect(windows).toHaveLength(2);
    expect(windows[0]!.values).toEqual([1, 2]);
    expect(windows[1]!.values).toEqual([3, 4]);
  });

  it('deduces tumbling when slide matches size', () => {
    const data = [1, 2, 3, 4];
    const windows = createWindows(data, { size: 2, slide: 2 });
    expect(windows).toHaveLength(2);
    expect(windows[0]!.start).toBe(0);
    expect(windows[1]!.start).toBe(2);
  });

  it('does not mutate the input array', () => {
    const data = [1, 2, 3];
    const copy = data.slice();
    createWindows(data, { size: 2 });
    expect(data).toEqual(copy);
  });
});

// ---------------------------------------------------------------------------
// createTimeWindows (time-based)
// ---------------------------------------------------------------------------

describe('createTimeWindows (time-based)', () => {
  it('creates tumbling time windows aligned to first timestamp', () => {
    const ts = [0, 2000, 5000, 12000, 20000];
    const data = [1, 2, 3, 4, 5];
    const windows = createTimeWindows(ts, data, { size: 10_000 });
    // Every data point must land in exactly one window (see the "equal
    // timestamps" and "skips empty time windows" tests below for the same
    // invariant) — ts=20000 falls on the [10000,20000) boundary, so it gets
    // its own window rather than being dropped.
    expect(windows).toHaveLength(3);
    expect(windows[0]!).toEqual({ start: 0, end: 10000, values: [1, 2, 3] });
    expect(windows[1]!).toEqual({ start: 10000, end: 20000, values: [4] });
    expect(windows[2]!).toEqual({ start: 20000, end: 30000, values: [5] });
  });

  it('creates sliding time windows', () => {
    const ts = [0, 5000, 12000];
    const data = [100, 200, 300];
    const windows = createTimeWindows(ts, data, {
      size: 10_000,
      slide: 5000,
      type: WindowType.Sliding,
    });
    // start=0 end=10000: timestamps 0, 5000
    // start=5000 end=15000: timestamps 5000, 12000
    // start=10000 end=20000: timestamps 12000
    expect(windows).toHaveLength(3);
    expect(windows[0]!).toEqual({ start: 0, end: 10000, values: [100, 200] });
    expect(windows[1]!).toEqual({ start: 5000, end: 15000, values: [200, 300] });
    expect(windows[2]!).toEqual({ start: 10000, end: 20000, values: [300] });
  });

  it('returns empty array for empty data', () => {
    expect(createTimeWindows([], [], { size: 1000 })).toEqual([]);
  });

  it('throws when timestamps and data lengths differ', () => {
    expect(() => createTimeWindows([0, 1], [10], { size: 1000 })).toThrow(WindowError);
  });

  it('throws on decreasing timestamps', () => {
    const ts = [0, 5, 3];
    const data = [1, 2, 3];
    expect(() => createTimeWindows(ts, data, { size: 1000 })).toThrow(WindowError);
  });

  it('handles equal timestamps (multiple points at the same time)', () => {
    const ts = [0, 0, 1000, 2000];
    const data = [1, 2, 3, 4];
    const windows = createTimeWindows(ts, data, { size: 1000 });
    // start=0 end=1000: ts 0,0
    // start=1000 end=2000: ts 1000
    // start=2000 end=3000: ts 2000
    expect(windows).toHaveLength(3);
    expect(windows[0]!.values).toEqual([1, 2]);
    expect(windows[1]!.values).toEqual([3]);
    expect(windows[2]!.values).toEqual([4]);
  });

  it('skips empty time windows (no data points in interval)', () => {
    const ts = [0, 10000];
    const data = [1, 2];
    // size=3000, slide=3000
    // start=0 end=3000: [0] → values [1]
    // start=3000 end=6000: empty → skipped
    // start=6000 end=9000: empty → skipped
    // start=9000 end=12000: [10000] → values [2]
    const windows = createTimeWindows(ts, data, { size: 3000, slide: 3000, type: WindowType.Tumbling });
    expect(windows).toHaveLength(2);
    expect(windows[0]!.values).toEqual([1]);
    expect(windows[1]!.values).toEqual([2]);
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe('windowing edge cases', () => {
  it('handles a single data point (count-based tumbling)', () => {
    const w = createWindows([42], { size: 5 });
    expect(w).toHaveLength(1);
    expect(w[0]!.values).toEqual([42]);
  });

  it('handles a single data point (count-based sliding)', () => {
    const w = createWindows([42], { size: 3, slide: 1, type: WindowType.Sliding });
    expect(w).toHaveLength(1);
    expect(w[0]!.values).toEqual([42]);
  });

  it('handles a single data point (time-based)', () => {
    const w = createTimeWindows([1000], [99], { size: 500 });
    expect(w).toHaveLength(1);
    expect(w[0]!.values).toEqual([99]);
  });

  it('size larger than data length yields one partial window', () => {
    const data = [1, 2];
    const w = createWindows(data, { size: 10 });
    expect(w).toHaveLength(1);
    expect(w[0]!.values).toEqual([1, 2]);
  });

  it('slide equal to size yields tumbling behaviour even for sliding type', () => {
    const data = [1, 2, 3, 4];
    const w = createWindows(data, { size: 2, slide: 2, type: WindowType.Sliding });
    expect(w).toHaveLength(2);
    expect(w[0]!.values).toEqual([1, 2]);
    expect(w[1]!.values).toEqual([3, 4]);
  });

  it('throws for non-positive size', () => {
    expect(() => createWindows([1], { size: 0 })).toThrow(WindowError);
    expect(() => createWindows([1], { size: -1 })).toThrow(WindowError);
    expect(() => createTimeWindows([0], [1], { size: 0 })).toThrow(WindowError);
  });

  it('throws for slide exceeding size', () => {
    expect(() => createWindows([1, 2, 3], { size: 2, slide: 3 })).toThrow(WindowError);
  });

  it('throws for non-finite size', () => {
    expect(() => createWindows([1], { size: NaN })).toThrow(WindowError);
    expect(() => createWindows([1], { size: Infinity })).toThrow(WindowError);
  });
});

// ---------------------------------------------------------------------------
// Aggregate functions
// ---------------------------------------------------------------------------

describe('aggregate functions', () => {
  const data = [1, 2, 3, 4, 5, 6];

  it('sum aggregates correctly', () => {
    const windows = createWindows(data, { size: 3 });
    const agg = aggregateWindows(windows, sum);
    expect(agg).toHaveLength(2);
    expect(agg[0]!).toEqual({ start: 0, end: 3, value: 6 });
    expect(agg[1]!).toEqual({ start: 3, end: 6, value: 15 });
  });

  it('avg aggregates correctly', () => {
    const windows = createWindows(data, { size: 2 });
    const agg = aggregateWindows(windows, avg);
    expect(agg[0]!.value).toBeCloseTo(1.5);
    expect(agg[1]!.value).toBeCloseTo(3.5);
    expect(agg[2]!.value).toBeCloseTo(5.5);
  });

  it('min aggregates correctly', () => {
    const windows = createWindows([3, 1, 4, 1, 5, 9], { size: 2 });
    const agg = aggregateWindows(windows, min);
    expect(agg[0]!.value).toBe(1);
    expect(agg[1]!.value).toBe(1);
    expect(agg[2]!.value).toBe(5);
  });

  it('max aggregates correctly', () => {
    const windows = createWindows([3, 1, 4, 1, 5, 9], { size: 2 });
    const agg = aggregateWindows(windows, max);
    expect(agg[0]!.value).toBe(3);
    expect(agg[1]!.value).toBe(4);
    expect(agg[2]!.value).toBe(9);
  });

  it('count aggregates correctly', () => {
    const windows = createWindows([1, 2, 3, 4, 5], { size: 2 });
    const agg = aggregateWindows(windows, count);
    expect(agg[0]!.value).toBe(2);
    expect(agg[1]!.value).toBe(2);
    expect(agg[2]!.value).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Empty-window aggregate edge cases
// ---------------------------------------------------------------------------

describe('empty-window aggregate edge cases', () => {
  it('sum of empty is 0', () => {
    expect(sum([])).toBe(0);
  });

  it('avg of empty is NaN', () => {
    expect(avg([])).toBeNaN();
  });

  it('min of empty is NaN', () => {
    expect(min([])).toBeNaN();
  });

  it('max of empty is NaN', () => {
    expect(max([])).toBeNaN();
  });

  it('count of empty is 0', () => {
    expect(count([])).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// aggregateWindows
// ---------------------------------------------------------------------------

describe('aggregateWindows', () => {
  it('returns empty when given no windows', () => {
    expect(aggregateWindows([], sum)).toEqual([]);
  });

  it('preserves window bounds in results', () => {
    const windows = createWindows([10, 20, 30, 40], { size: 2 });
    const results = aggregateWindows(windows, (vals) => vals[0] ?? 0);
    expect(results[0]!.start).toBe(0);
    expect(results[0]!.end).toBe(2);
    expect(results[1]!.start).toBe(2);
    expect(results[1]!.end).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// WindowError
// ---------------------------------------------------------------------------

describe('WindowError', () => {
  it('has the correct name', () => {
    const err = new WindowError('test');
    expect(err.name).toBe('WindowError');
    expect(err).toBeInstanceOf(Error);
  });
});

// ---------------------------------------------------------------------------
// Sliding window with larger-than-data size
// ---------------------------------------------------------------------------

describe('sliding window larger than data', () => {
  it('returns just one window when size exceeds data length', () => {
    const data = [1, 2];
    const windows = createWindows(data, { size: 10, slide: 3, type: WindowType.Sliding });
    expect(windows).toHaveLength(1);
    expect(windows[0]!.values).toEqual([1, 2]);
  });
});