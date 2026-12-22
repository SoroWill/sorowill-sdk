/**
 * Generic in-memory cache with an explicit strategy (#952).
 *
 * {@link PolicyCache} combines:
 * - **Cache policies**: LRU eviction when `maxEntries` is reached, and an
 *   optional default TTL (`ttlMs`) that can be overridden per entry.
 * - **Invalidation logic**: by exact key, by key prefix, by tag, by predicate,
 *   or everything at once. Expired entries are never returned.
 * - **Hit rate tracking**: hits, misses, evictions and expirations, with a
 *   derived hit rate.
 *
 * Unlike {@link ReadCache}, it holds arbitrary values and has no persistence.
 */

export const DEFAULT_POLICY_CACHE_MAX_ENTRIES = 500;

export interface PolicyCacheOptions {
  /** Maximum live entries before the least recently used one is evicted. Defaults to 500. */
  maxEntries?: number;
  /** Default time-to-live in milliseconds. `undefined` or `0` disables expiry. */
  ttlMs?: number;
  /** Clock override, for deterministic tests. Defaults to `Date.now`. */
  now?: () => number;
}

export interface PolicyCacheSetOptions {
  /** Tags used for group invalidation via {@link PolicyCache.invalidateByTag}. */
  tags?: readonly string[];
  /** TTL for this entry only; overrides the cache default. `0` means no expiry. */
  ttlMs?: number;
}

export interface PolicyCacheStats {
  size: number;
  hits: number;
  misses: number;
  evictions: number;
  expirations: number;
  /** Percentage (0–100) of lookups served from the cache. 0 when no lookups yet. */
  hitRate: number;
}

interface Entry<V> {
  value: V;
  expiresAt: number | null;
  tags: ReadonlySet<string>;
}

export class PolicyCache<K = string, V = unknown> {
  private readonly entries = new Map<K, Entry<V>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number | undefined;
  private readonly now: () => number;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private expirations = 0;

  constructor(options: PolicyCacheOptions = {}) {
    const maxEntries = options.maxEntries ?? DEFAULT_POLICY_CACHE_MAX_ENTRIES;
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError(`maxEntries must be a positive integer, received ${maxEntries}`);
    }
    if (options.ttlMs !== undefined && (!Number.isFinite(options.ttlMs) || options.ttlMs < 0)) {
      throw new RangeError(`ttlMs must be a non-negative finite number, received ${options.ttlMs}`);
    }
    this.maxEntries = maxEntries;
    this.ttlMs = options.ttlMs && options.ttlMs > 0 ? options.ttlMs : undefined;
    this.now = options.now ?? Date.now;
  }

  /** Returns the cached value, or `undefined` on a miss or expired entry. Refreshes LRU order on hit. */
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    if (entry.expiresAt !== null && this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      this.expirations++;
      this.misses++;
      return undefined;
    }
    // Move to most-recently-used position.
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits++;
    return entry.value;
  }

  has(key: K): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (entry.expiresAt !== null && this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      this.expirations++;
      return false;
    }
    return true;
  }

  set(key: K, value: V, options: PolicyCacheSetOptions = {}): void {
    const ttl = options.ttlMs !== undefined ? options.ttlMs : this.ttlMs;
    const expiresAt = ttl && ttl > 0 ? this.now() + ttl : null;
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt, tags: new Set(options.tags ?? []) });
    while (this.entries.size > this.maxEntries) {
      const lruKey = this.entries.keys().next().value as K;
      this.entries.delete(lruKey);
      this.evictions++;
    }
  }

  /**
   * Returns the cached value for `key`, or computes, stores and returns it.
   * Concurrent callers are not de-duplicated; use {@link memoize} for that.
   */
  getOrSet(key: K, compute: () => V, options?: PolicyCacheSetOptions): V {
    const cached = this.get(key);
    if (cached !== undefined) return cached;
    const value = compute();
    this.set(key, value, options);
    return value;
  }

  /** Removes one key. Returns `true` if an entry was removed. */
  invalidate(key: K): boolean {
    return this.entries.delete(key);
  }

  /** Removes every key for which `predicate` returns `true`. Returns the number removed. */
  invalidateWhere(predicate: (key: K) => boolean): number {
    let removed = 0;
    for (const key of [...this.entries.keys()]) {
      if (predicate(key)) {
        this.entries.delete(key);
        removed++;
      }
    }
    return removed;
  }

  /** Removes entries whose key starts with `prefix`. Only meaningful when keys are strings. */
  invalidateByPrefix(prefix: string): number {
    return this.invalidateWhere((key) => typeof key === 'string' && key.startsWith(prefix));
  }

  /** Removes entries carrying `tag`. Returns the number removed. */
  invalidateByTag(tag: string): number {
    return this.invalidateWhere((key) => this.entries.get(key)?.tags.has(tag) ?? false);
  }

  clear(): void {
    this.entries.clear();
  }

  /** Removes expired entries eagerly. Returns the number removed. */
  prune(): number {
    const now = this.now();
    let removed = 0;
    for (const [key, entry] of [...this.entries]) {
      if (entry.expiresAt !== null && now >= entry.expiresAt) {
        this.entries.delete(key);
        this.expirations++;
        removed++;
      }
    }
    return removed;
  }

  stats(): PolicyCacheStats {
    const lookups = this.hits + this.misses;
    return {
      size: this.entries.size,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      expirations: this.expirations,
      hitRate: lookups === 0 ? 0 : (this.hits / lookups) * 100,
    };
  }

  resetStats(): void {
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this.expirations = 0;
  }
}
