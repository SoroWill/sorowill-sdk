# SDK Durability

`@sorowill/sdk` is built to keep working through transient failures — RPC timeouts, network blips, rate-limit responses, and congested ledgers. This document explains the retry and failover mechanisms, how to configure them, and how to handle the cases the SDK cannot recover from automatically.

## Automatic retry with exponential backoff

Pass a `retry` option when constructing the client to enable automatic retries on transient failures:

```ts
import { SoroWillClient } from '@sorowill/sdk';

const client = SoroWillClient.forNetwork('testnet', {
  retry: {
    maxAttempts: 3,
    initialDelayMs: 250,
  },
});
```

| Option | Type | Description |
|---|---|---|
| `maxAttempts` | number | Total attempts (including the first). `3` means one original try plus two retries. |
| `initialDelayMs` | number | Delay before the first retry. Each subsequent retry doubles the delay (exponential backoff). |

**What gets retried:** transient RPC errors — HTTP 429 (rate limit), HTTP 503 (service unavailable), network connection failures, and similar recoverable conditions.

**What is not retried:** simulation errors, validation errors, signing rejections, and `TransactionSubmissionError` (the transaction reached the ledger but failed — retrying would likely fail again).

---

## Read cache for resilience

Caching read results means your application can survive short RPC outages without showing stale or missing data:

```ts
import {
  LocalStorageCachePersistenceAdapter,
  SoroWillClient,
} from '@sorowill/sdk';

const client = SoroWillClient.forNetwork('testnet', {
  readCache: {
    ttlMs: 60_000, // cache reads for 60 seconds
    persistence: new LocalStorageCachePersistenceAdapter(window.localStorage),
  },
});
```

With `persistence` configured, the cache survives page reloads. Without it, the cache is in-memory only and is lost when the page unloads. Stale or corrupt entries are discarded automatically — the SDK falls back to a live RPC call rather than serving bad data.

Flush the cache manually when you know state has changed:

```ts
// getWill will make a fresh RPC call regardless of the cache TTL.
await client.getWill(42n, { bypassCache: true });
```

---

## RPC health check

Call `isHealthy()` to test whether the configured RPC endpoint is reachable before making a sequence of calls:

```ts
const healthy = await client.isHealthy();
if (!healthy) {
  console.warn('RPC endpoint unreachable — check your network or switch providers.');
}
```

You can also read the active endpoint URL:

```ts
console.log('RPC URL:', client.getActiveRpcUrl());
```

---

## Transaction polling and timeout

After `sendTransaction`, the SDK polls `getTransaction` until the transaction confirms, is rejected by the network, or the poll window is exhausted.

| Option | Default | Description |
|---|---|---|
| `pollAttempts` | `30` | Maximum number of `getTransaction` polls |
| `timeoutMs` | `30_000` | Per-request deadline in milliseconds; can be overridden per call |
| `transactionTimeoutSeconds` | `30` | On-ledger validity window; increase for slow signing flows (e.g. hardware wallets) |

Increase `pollAttempts` during mainnet congestion when transactions take longer to close:

```ts
const client = SoroWillClient.forNetwork('mainnet', {
  contractId: 'C...',
  pollAttempts: 60,
  timeoutMs: 45_000,
});
```

If the poll window is exhausted, the call rejects with `RequestTimeoutError`. The transaction may still land — see [Handling timeouts](#handling-timeouts) below.

---

## Automatic fee bump on timeout

Setting `autoFeeBumpOnTimeout: true` instructs the SDK to automatically rebuild and resubmit with a higher fee if a transaction doesn't land within the poll window:

```ts
const client = SoroWillClient.forNetwork('mainnet', {
  contractId: 'C...',
  autoFeeBumpOnTimeout: true,
});
```

**Warning:** this can result in two separate transactions being submitted (the original and the fee-bumped retry). Both may land if the network is slow. Enable this only if you are prepared for that outcome and have read the [Client options](../README.md#client-options) section. The default is `false`.

---

## Handling timeouts

When `RequestTimeoutError` is thrown, the transaction's outcome is unknown. Always check on-chain state before retrying a write:

```ts
import { RequestTimeoutError } from '@sorowill/sdk';

try {
  await client.checkIn(42n);
} catch (err) {
  if (err instanceof RequestTimeoutError) {
    const will = await client.getWill(42n);
    const checkinLanded = will.lastCheckinAt > knownPreviousCheckinAt;

    if (!checkinLanded) {
      // The transaction did not land — retry is safe.
      await client.checkIn(42n);
    }
  }
}
```

For `createWill`, check whether a will with your expected parameters already exists before retrying.

---

## Event subscription reconnection

`subscribeToEvents` returns an `EventSubscription` handle. When the underlying WebSocket or polling transport encounters a recoverable error (connection dropped, HTTP 429), the subscription reconnects automatically. Your `onError` callback is called so you can log or surface the interruption without the subscription stopping:

```ts
const subscription = await client.subscribeToEvents(
  (event) => console.log(event.type, event.id),
  {
    transport: 'auto',
    onError: (err) => {
      console.warn('Event stream error (auto-reconnecting):', err.message);
    },
  },
);
```

Call `subscription.unsubscribe()` to stop the stream cleanly when you no longer need it.

---

## Persistent event delivery

Events are delivered in ascending ledger order. If the subscription reconnects after a gap, it resumes from where it left off (the last confirmed event sequence), so no events are silently skipped during a reconnect window.

---

## Checklist for durable production deployments

| Concern | Recommendation |
|---|---|
| Transient RPC failures | Set `retry: { maxAttempts: 3, initialDelayMs: 250 }` |
| Stale data during outages | Set `readCache: { ttlMs: 60_000, persistence: ... }` |
| Slow ledger confirmation | Increase `pollAttempts` and `timeoutMs` |
| Hardware wallet signing | Increase `transactionTimeoutSeconds` to 120+ |
| Public RPC rate limits | Lower `requestsPerSecond` and `maxConcurrentRequests`; switch to a paid provider |
| Timeout ambiguity | Never retry a write without first confirming on-chain state via `getWill` |
| Event stream drops | Pass `onError` to log gaps; the SDK reconnects automatically |
