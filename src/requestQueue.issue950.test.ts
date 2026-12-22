/**
 * Tests for issue #950: priority queue fairness.
 *
 * With fairnessEvery set, every N-th dispatch serves the oldest waiting
 * request regardless of priority, so low-priority work cannot be starved.
 */
import { describe, it, expect } from 'vitest';
import { RequestQueue, RequestPriority } from './requestQueue';

describe('#950 RequestQueue priority fairness', () => {
  it('rejects a negative or non-integer fairnessEvery', () => {
    expect(() => new RequestQueue({ fairnessEvery: -1 })).toThrow(RangeError);
    expect(() => new RequestQueue({ fairnessEvery: 1.5 })).toThrow(RangeError);
  });

  it('keeps strict priority ordering when fairnessEvery is 0 (default)', async () => {
    const queue = new RequestQueue({ maxConcurrent: 1, requestsPerSecond: 1000 });
    const order: string[] = [];
    const blocker = queue.enqueue(async () => {
      await new Promise((r) => setTimeout(r, 10));
      order.push('blocker');
    }, undefined, undefined, RequestPriority.High);
    const low = queue.enqueue(async () => { order.push('low'); }, undefined, undefined, RequestPriority.Low);
    const high = queue.enqueue(async () => { order.push('high'); }, undefined, undefined, RequestPriority.High);
    await Promise.all([blocker, low, high]);
    expect(order).toEqual(['blocker', 'high', 'low']);
  });

  it('serves the oldest low-priority request on a fairness turn', async () => {
    const queue = new RequestQueue({ maxConcurrent: 1, requestsPerSecond: 1000, fairnessEvery: 2 });
    const order: string[] = [];
    const blocker = queue.enqueue(async () => {
      await new Promise((r) => setTimeout(r, 10));
      order.push('blocker');
    }, undefined, undefined, RequestPriority.High);
    const low = queue.enqueue(async () => { order.push('low'); }, undefined, undefined, RequestPriority.Low);
    const high1 = queue.enqueue(async () => { order.push('high1'); }, undefined, undefined, RequestPriority.High);
    const high2 = queue.enqueue(async () => { order.push('high2'); }, undefined, undefined, RequestPriority.High);
    await Promise.all([blocker, low, high1, high2]);
    // Dispatch #1 (blocker) is strict; dispatch #2 is a fairness turn and picks
    // the oldest waiting request ('low') ahead of the newer high-priority ones.
    expect(order.indexOf('low')).toBeLessThan(order.indexOf('high2'));
  });
});
