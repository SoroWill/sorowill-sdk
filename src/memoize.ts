/**
 * Memoization of expensive operations (#953).
 *
 * {@link memoize} wraps a function so repeated calls with the same arguments
 * reuse a cached result. It supports:
 * - **Memoization logic**: keys are derived from the arguments (JSON by default)
 *   or from a custom `keyFn`. Concurrent calls for the same key share one
 *   in-flight promise. Rejected promises are not cached.
 * - **Cache invalidation**: `invalidate(...args)`, `invalidateByTag(tag)`,
 *   `invalidateWhere(predicate)` and `clear()`.
 * - **TTL support**: `ttlMs` expires results after a fixed duration.
 */
import { PolicyCache, type PolicyCacheStats } from './cachePolicy';

export interface MemoizeOptions<Args extends readonly unknown[]> {
  /** Derives the cache key from the arguments. Defaults to `JSON.stringify(args)`. */
  keyFn?: (...args: Args) => string;
  /** Time-to-live for cached results in milliseconds. `0` or omitted means no expiry. */
  ttlMs?: number;
  /** Maximum number of cached results (LRU eviction). Defaults to 500. */
  maxEntries?: number;
  /** Tags to attach to every result, for {@link MemoizedFunction.invalidateByTag}. */
  tags?: readonly string[];
  /** Clock override, for deterministic tests. */
  now?: () => number;
}

export interface MemoizedFunction<Args extends readonly unknown[], R> {
  (...args: Args): R;
  /** Removes the cached result for these arguments. Returns `true` if one existed. */
  invalidate(...args: Args): boolean;
  /** Removes results carrying `tag`. Returns the number removed. */
  invalidateByTag(tag: string): number;
  /** Removes results whose key satisfies `predicate`. Returns the number removed. */
  invalidateWhere(predicate: (key: string) => boolean): number;
  /** Removes all cached results. */
  clear(): void;
  /** Hit/miss/eviction statistics for this memoized function. */
  stats(): PolicyCacheStats;
}

export function memoize<Args extends readonly unknown[], R>(
  fn: (...args: Args) => R,
  options: MemoizeOptions<Args> = {},
): MemoizedFunction<Args, R> {
  const keyFn = options.keyFn ?? ((...args: Args) => JSON.stringify(args));
  const tags = options.tags ?? [];
  // Stored value is the raw return value (may be a promise). Rejections are
  // removed from the cache so a later call retries.
  const cache = new PolicyCache<string, R>({
    ...(options.maxEntries === undefined ? {} : { maxEntries: options.maxEntries }),
    ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });

  const memoized = ((...args: Args): R => {
    const key = keyFn(...args);
    if (cache.has(key)) return cache.get(key) as R;
    const result = fn(...args);
    cache.set(key, result, { tags });
    if (result instanceof Promise) {
      result.catch(() => {
        // Only drop the entry if it still holds this failed promise.
        if (cache.has(key) && cache.get(key) === result) cache.invalidate(key);
      });
    }
    return result;
  }) as MemoizedFunction<Args, R>;

  memoized.invalidate = (...args: Args) => cache.invalidate(keyFn(...args));
  memoized.invalidateByTag = (tag: string) => cache.invalidateByTag(tag);
  memoized.invalidateWhere = (predicate: (key: string) => boolean) => cache.invalidateWhere(predicate);
  memoized.clear = () => cache.clear();
  memoized.stats = () => cache.stats();
  return memoized;
}
