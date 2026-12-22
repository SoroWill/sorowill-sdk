## Summary

Implements four SDK features from the Stellar wave backlog, one commit per issue. Each feature is covered by a dedicated test file.

## Changes

### #950: Priority queue fairness (`src/requestQueue.ts`)
- `RequestQueue` already had priority levels and queue management. Strict priority could starve low-priority requests.
- Adds an opt-in `fairnessEvery` option. Every N-th dispatch serves the oldest waiting request, whatever its priority. Default `0` keeps strict priority ordering.
- Validates `fairnessEvery` as a non-negative integer.

### #951: Named resource pool management (`src/objectPool.ts`, `src/resourcePool.ts`)
- `ObjectPool` gains `resize()` and a `maxSize` getter. Shrinking destroys idle objects beyond the new limit. Growing serves waiting acquirers.
- New `PoolManager` creates named pools that share one capacity budget, allocates objects by pool name, and removes or closes pools.
- `PoolManager.rebalance()` redistributes capacity by demand (`inUse + waiting`). Every pool keeps at least one slot.

### #952: Policy-driven SDK cache (`src/cachePolicy.ts`)
- New generic `PolicyCache` with LRU eviction, default and per-entry TTL.
- Invalidation by key, key prefix, tag, predicate, or everything.
- Hit, miss, eviction and expiration counters, with a derived hit rate.
- Separate from `ReadCache`, which is tied to will data and persistence.

### #953: Memoization with TTL and invalidation (`src/memoize.ts`)
- `memoize()` caches results keyed by arguments (JSON by default, or a custom `keyFn`).
- Concurrent calls with the same key share one in-flight promise. Rejected promises are not cached.
- Supports TTL, and invalidation by arguments, tag, predicate, or all entries.
- Built on `PolicyCache` from #952.

### Public API (`src/index.ts`)
- Exports `PoolManager`, `DEFAULT_POOL_MANAGER_CAPACITY`, `PolicyCache`, `DEFAULT_POLICY_CACHE_MAX_ENTRIES`, `memoize`, and their types.

## Tests
- `src/requestQueue.issue950.test.ts`
- `src/resourcePool.issue951.test.ts`
- `src/cachePolicy.issue952.test.ts`
- `src/memoize.issue953.test.ts`

Test and build commands were not run for this PR. CI should confirm them.

Closes #950
Closes #951
Closes #952
Closes #953
