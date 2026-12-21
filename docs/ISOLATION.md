# SDK Isolation

This document covers how `@sorowill/sdk` keeps different clients, networks, signers, and consumers isolated from each other — preventing one part of an application from accidentally interfering with another.

## Client-level isolation

Each `SoroWillClient` instance owns its own:

- RPC request queue (FIFO, governed by `maxConcurrentRequests` and `requestsPerSecond`)
- Read cache (in-memory, plus optional persistence layer)
- Fee stats cache
- Event subscriptions
- Debug logger state

Two clients in the same process never share budget or state. This is intentional: a background job and a user-facing UI can each have their own client without the job consuming the UI's rate-limit quota.

**Recommendation:** create one client per logical context (one for your UI, one for a background worker) and share it within that context rather than constructing new clients per call.

```ts
// client.ts — one shared instance for the entire app
import { SoroWillClient } from '@sorowill/sdk';

export const client = SoroWillClient.forNetwork('testnet', {
  maxConcurrentRequests: 4,
  requestsPerSecond: 10,
});
```

---

## Network isolation

The SDK enforces a hard boundary between testnet and mainnet throughout every call path.

### Construction-time check

If you pass both `network` and `networkPassphrase`, they must agree. A mismatch throws at construction time — before any wallet is connected or any RPC call is made.

### Wallet network check

When a wallet adapter implements `getNetwork()`, every state-changing call verifies that the wallet is on the same network as the client. A mismatch throws `WalletNetworkMismatchError` before any transaction is built or signed:

```ts
// client is configured for testnet; wallet is on mainnet.
await client.createWill({ ... });
// → throws WalletNetworkMismatchError

// Check explicitly after connecting:
const connection = await connectWallet();
client.assertWalletNetwork(connection); // throws if networks disagree
```

### `batch` network validation

Each `BatchOperation` may declare a `network` field. The SDK validates all network fields before building anything:

```ts
// All three rules must pass:
// 1. All declared networks must be the same.
// 2. The declared network must match the client's network.
// 3. Operations without a declared network inherit the client's network.
await client.batch([
  {
    method: 'check_in',
    args: { will_id: 42n, owner: 'GABC...' },
    network: 'testnet',
  },
]);
```

Violations throw `BatchNetworkMismatchError` with `clientNetwork`, `operationNetwork`, and `operationIndex`. A batch that mixes testnet and mainnet operations throws immediately with `conflictingOperationIndex` and `conflictingNetwork` as well.

---

## Signer isolation

Each client uses exactly one wallet adapter, set at construction time:

```ts
import { createAlbedoAdapter, SoroWillClient } from '@sorowill/sdk';

const client = new SoroWillClient({
  network: 'testnet',
  contractId: 'C...',
  wallet: createAlbedoAdapter(),
});
```

There is no way for a second adapter to intercept or shadow signing for a given client. If you need two different signers (e.g. a Freighter-backed UI client and a `KeypairSigner`-backed test client), construct two separate clients — they are fully isolated.

For server-side scripts and CI, `KeypairSigner` reads a secret key from an environment variable and never touches the browser wallet stack:

```ts
import { KeypairSigner, SoroWillClient } from '@sorowill/sdk';

const client = new SoroWillClient({
  network: 'testnet',
  contractId: 'C...',
  wallet: new KeypairSigner(process.env.STELLAR_SECRET_KEY),
});
```

---

## Event subscription isolation

Each call to `subscribeToEvents` creates an independent subscription with its own transport connection and delivery queue. Events are never shared between subscriptions:

```ts
// Two independent consumers — each receives its own copy of every event.
const subA = await client.subscribeToEvents(
  (event) => updateUIComponent(event),
  { transport: 'auto' },
);

const subB = await client.subscribeToEvents(
  (event) => writeToAuditLog(event),
  { transport: 'auto' },
);
```

Within a single subscription, events are delivered sequentially: the next event is not dispatched until the listener for the previous one has returned. This prevents one slow handler from causing reordering but means a blocking listener stalls that subscription's stream. If a listener throws, the error is isolated to that event and reported through `onError`; the subscription stays open.

---

## Read cache isolation

The in-memory read cache is scoped to the client instance. Two clients with the same `contractId` do not share a cache.

When `LocalStorageCachePersistenceAdapter` is used, keys are namespaced by contract ID, so two clients backed by different contracts won't overwrite each other's entries in the same `localStorage`.

---

## Debug logging isolation

The debug logger is scoped to the client. Enabling `debug: true` on one client does not affect other clients in the same process. In production (`NODE_ENV === 'production'` or `import.meta.env.MODE === 'production'`), debug output is suppressed for all clients regardless of the `debug` flag — there is no way for a misconfigured client to emit debug logs in a production build.

---

## Cleanup

Call `client.destroy()` when a client is no longer needed. It drains the request queue, closes any open event subscriptions, and cancels background timers. This prevents resource leaks when clients are created dynamically (e.g. one per test, one per request in a server-side context):

```ts
afterEach(async () => {
  await client.destroy();
});
```

Destroying a client does not affect other clients in the same process.

---

## Summary

| Isolation boundary | Mechanism |
|---|---|
| Per-client rate limits | Each client owns its own FIFO queue |
| Network separation | Construction-time passphrase check, wallet network check, `batch` network validation |
| Signer separation | One adapter per client; two signers require two clients |
| Event consumer separation | One independent subscription per `subscribeToEvents` call |
| Cache separation | Scoped by instance; `localStorage` keys namespaced by contract ID |
| Debug log separation | Scoped by instance; suppressed in production automatically |
| Resource cleanup | `client.destroy()` releases all resources for that client only |
