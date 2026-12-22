/**
 * Tests for issue #953: memoization of expensive operations.
 * Covers memoization logic, invalidation, and TTL.
 */
import { describe, it, expect } from 'vitest';
import { memoize } from './memoize';

describe('#953 memoize', () => {
  it('computes once per distinct argument list', () => {
    let calls = 0;
    const square = memoize((n: number) => { calls++; return n * n; });
    expect(square(3)).toBe(9);
    expect(square(3)).toBe(9);
    expect(square(4)).toBe(16);
    expect(calls).toBe(2);
  });

  it('shares one in-flight promise between concurrent callers', async () => {
    let calls = 0;
    const load = memoize(async (id: string) => { calls++; return id.toUpperCase(); });
    const [a, b] = await Promise.all([load('x'), load('x')]);
    expect(a).toBe('X');
    expect(b).toBe('X');
    expect(calls).toBe(1);
  });

  it('does not cache rejected promises', async () => {
    let calls = 0;
    const flaky = memoize(async () => {
      calls++;
      if (calls === 1) throw new Error('boom');
      return 'ok';
    });
    await expect(flaky()).rejects.toThrow('boom');
    await new Promise((r) => setTimeout(r, 0));
    await expect(flaky()).resolves.toBe('ok');
    expect(calls).toBe(2);
  });

  it('invalidates a single argument list and clears everything', () => {
    let calls = 0;
    const fn = memoize((n: number) => { calls++; return n; });
    fn(1);
    fn(2);
    expect(fn.invalidate(1)).toBe(true);
    fn(1);
    expect(calls).toBe(3);
    fn.clear();
    fn(2);
    expect(calls).toBe(4);
  });

  it('invalidates by tag', () => {
    const fn = memoize((n: number) => n, { tags: ['group-a'] });
    fn(1);
    fn(2);
    expect(fn.invalidateByTag('group-a')).toBe(2);
    expect(fn.stats().size).toBe(0);
  });

  it('expires results after ttlMs', () => {
    let now = 0;
    let calls = 0;
    const fn = memoize((n: number) => { calls++; return n; }, { ttlMs: 50, now: () => now });
    fn(1);
    now = 49;
    fn(1);
    now = 50;
    fn(1);
    expect(calls).toBe(2);
  });
});
