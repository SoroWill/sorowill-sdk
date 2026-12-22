# Implement SDK checkpointing

_Tracks [GitHub #944](https://github.com/SoroWill/sorowill-sdk/issues/944)._

## Description

The SDK has no way to save and restore its in-memory state across process
restarts or page reloads. The read cache, in-flight request deduplication
state, and event subscription cursor are all held exclusively in memory. When
a page reloads or a Node.js script restarts, every piece of that state is
lost: the cache starts cold, the deduplication map is empty, and the event
stream restarts from the beginning (or from a manually configured cursor).
For long-running applications — keeper bots, dApps with heavy read workloads,
or analytics pipelines — this means unnecessary re-fetches and potential
reprocessing of already-handled events.

## Evidence

**1. `ReadCache` has pluggable persistence but `InFlightTracker` does not**

`ReadCache` (`src/cache.ts`) accepts a `CachePersistenceAdapter` and can
optionally persist cache entries across reloads via `LocalStorageCachePersistenceAdapter`
or `IndexedDbCachePersistenceAdapter`. `InFlightTracker` (`src/inFlightTracker.ts`)
is always in-memory with no persistence hook. Because `InFlightTracker` state
is not persisted, a reload during a burst of identical reads results in
duplicate RPC calls that the tracker would have deduplicated had it survived.

**2. Event subscription cursor is not persisted by default**

`subscribeToEvents(listener, options?)` (`src/SoroWillClient.ts` line ~4800)
accepts a `cursor` in `EventSubscriptionOptions`. If no cursor is provided, the
subscription starts from the latest ledger. There is no built-in mechanism
to save the last-processed cursor and pass it back automatically on the next
`subscribeToEvents` call. A page reload therefore causes every event since the
SDK's initialization to be redelivered (or skipped, depending on the starting
strategy), rather than resuming from where processing left off.

**3. `SoroWillClient` construction always resets the spec promise**

`SoroWillClient` fetches the contract spec lazily and caches it in
`this.specPromise` (`src/SoroWillClient.ts` line ~350). Every new client
construction, including those triggered by a page reload, pays the WASM fetch
cost again. The `spec` and `specJson` constructor options let callers
pre-load the spec, but there is no SDK facility to serialize and restore a
previously fetched spec automatically.

**4. `RequestQueue` sequence counters are not persisted**

The internal sequence counter used by `RequestQueue` (`src/requestQueue.ts`)
to order state-changing calls starts from zero on every construction. For
write-heavy scripts that restart frequently, this means sequence numbers never
reflect historical submission counts — which matters for per-account
deduplication strategies that rely on monotonically increasing identifiers.

**5. `RpcEndpointPool` health state is not persisted across restarts**

`RpcEndpointPool` (`src/rpc.ts`) tracks which endpoints are healthy and which
are in a cool-down period. This state is rebuilt from scratch on construction.
A script that restarts frequently while one RPC endpoint is degraded will
repeatedly attempt the degraded endpoint on startup before failing over to the
healthy one, adding latency to every cold start.

## Suggested acceptance criteria

- [ ] Define a `ClientCheckpoint` interface in `src/checkpoint.ts` that
      captures the serializable portions of client state: `cacheSnapshot`,
      `lastEventCursor`, and `specJson`. Add a `checkpoint(): ClientCheckpoint`
      method to `SoroWillClient` that collects these values, and a static
      `SoroWillClient.fromCheckpoint(checkpoint, options)` factory that
      restores a client from a saved checkpoint, pre-populating the cache,
      resuming the event cursor, and skipping the WASM fetch.
- [ ] Add a `cursorStore?: EventCursorStore` option to `EventSubscriptionOptions`.
      When provided, the subscription reads the starting cursor from the store
      on startup and writes the last successfully processed cursor back after
      each event delivery. Export a `LocalStorageEventCursorStore` and a
      `MemoryEventCursorStore` implementation. This makes resumable subscriptions
      opt-in with no behavioral change for callers who do not supply a store.
- [ ] Add a `specCache?: SpecCacheAdapter` option to `SoroWillClientOptions`.
      When provided, the client writes the fetched WASM bytes to the adapter
      after the first lazy fetch and reads from it on subsequent constructions,
      skipping the RPC call. Export a `LocalStorageSpecCacheAdapter` and a
      `MemorySpecCacheAdapter`. Document that callers must call
      `client.refreshSpec()` to invalidate a cached spec after a contract
      upgrade.
- [ ] Serialize `RpcEndpointPool` health state (endpoint URL, cool-down expiry
      timestamp) into the `ClientCheckpoint`. Restore it in
      `fromCheckpoint` so a restarted client does not retry a recently failed
      endpoint until its cool-down expires.
- [ ] Add unit tests covering:
  - `client.checkpoint()` returns a `ClientCheckpoint` with a non-null
    `lastEventCursor` after at least one event has been processed.
  - `SoroWillClient.fromCheckpoint(checkpoint)` does not trigger a WASM fetch
    when `checkpoint.specJson` is present.
  - A subscription with a `LocalStorageEventCursorStore` resumes from the
    persisted cursor after re-construction.
  - `fromCheckpoint` with a serialized health state skips the degraded
    endpoint's cool-down correctly.

## Implementation notes

`ClientCheckpoint` is intentionally narrow — only serializable, non-secret
data:

```ts
// src/checkpoint.ts

export interface ClientCheckpoint {
  /** Serialized contract WASM bytes, base64-encoded. Skip WASM fetch on restore. */
  specJson?: string;
  /** Last event cursor successfully delivered to the subscription listener. */
  lastEventCursor?: string;
  /** Serialized read-cache entries, keyed by cache key. */
  cacheSnapshot?: Record<string, { value: unknown; expiresAt: number }>;
  /** Endpoint health states for RpcEndpointPool. */
  endpointHealth?: Array<{ url: string; coolDownUntil: number }>;
}
```

`EventCursorStore` interface for resumable subscriptions:

```ts
export interface EventCursorStore {
  get(): Promise<string | undefined>;
  set(cursor: string): Promise<void>;
}

export class LocalStorageEventCursorStore implements EventCursorStore {
  constructor(private readonly key: string, private readonly storage = globalThis.localStorage) {}

  async get() { return this.storage.getItem(this.key) ?? undefined; }
  async set(cursor: string) { this.storage.setItem(this.key, cursor); }
}
```

The `fromCheckpoint` factory restores state before the first call:

```ts
static fromCheckpoint(
  checkpoint: ClientCheckpoint,
  options: SoroWillClientOptions,
): SoroWillClient {
  const specJson = checkpoint.specJson
    ? Buffer.from(checkpoint.specJson, 'base64')
    : undefined;
  const client = new SoroWillClient({ ...options, specJson });
  if (checkpoint.cacheSnapshot) {
    client.readCache.restore(checkpoint.cacheSnapshot);
  }
  return client;
}
```

For the event cursor, `subscribeToEvents` reads from the store on start and
calls `store.set(event.cursor)` inside the delivery wrapper, after the
listener returns without throwing:

```ts
// Inside the event delivery loop:
await listener(event);
if (cursorStore) await cursorStore.set(event.cursor);
```
