/**
 * Tests for issue #952: SDK caching strategy.
 * Covers cache policies (LRU, TTL), invalidation, and hit rate tracking.
 */
import { describe, it, expect } from 'vitest';
import { PolicyCache } from './cachePolicy';

describe('#952 PolicyCache', () => {
  it('evicts the least recently used entry when full', () => {
    const cache = new PolicyCache<string, number>({ maxEntries: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.get('a');
    cache.set('c', 3);
    expect(cache.has('b')).toBe(false);
    expect(cache.get('a')).toBe(1);
    expect(cache.stats().evictions).toBe(1);
  });

  it('expires entries after the default TTL and per-entry TTL', () => {
    let now = 1_000;
    const cache = new PolicyCache<string, string>({ ttlMs: 100, now: () => now });
    cache.set('short', 'x');
    cache.set('forever', 'y', { ttlMs: 0 });
    now += 100;
    expect(cache.get('short')).toBeUndefined();
    expect(cache.get('forever')).toBe('y');
    expect(cache.stats().expirations).toBe(1);
  });

  it('invalidates by key, prefix, tag and predicate', () => {
    const cache = new PolicyCache<string, number>();
    cache.set('will:1', 1, { tags: ['wills'] });
    cache.set('will:2', 2, { tags: ['wills'] });
    cache.set('fee:1', 3, { tags: ['fees'] });
    expect(cache.invalidate('fee:1')).toBe(true);
    expect(cache.invalidateByTag('wills')).toBe(2);
    cache.set('x:1', 1);
    cache.set('x:2', 2);
    expect(cache.invalidateByPrefix('x:')).toBe(2);
    cache.set('p', 1);
    expect(cache.invalidateWhere((k) => k === 'p')).toBe(1);
    expect(cache.stats().size).toBe(0);
  });

  it('tracks hits, misses and hit rate', () => {
    const cache = new PolicyCache<string, number>();
    cache.set('a', 1);
    cache.get('a');
    cache.get('a');
    cache.get('missing');
    const stats = cache.stats();
    expect(stats.hits).toBe(2);
    expect(stats.misses).toBe(1);
    expect(stats.hitRate).toBeCloseTo((2 / 3) * 100);
    cache.resetStats();
    expect(cache.stats().hitRate).toBe(0);
  });

  it('rejects invalid options', () => {
    expect(() => new PolicyCache({ maxEntries: 0 })).toThrow(RangeError);
    expect(() => new PolicyCache({ ttlMs: -5 })).toThrow(RangeError);
  });
});
