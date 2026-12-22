# SDK Atomicity

This document explains the atomicity guarantees `@sorowill/sdk` provides, the constraints Soroban imposes on multi-operation transactions, and how to build around those constraints.

## What "atomic" means here

A Stellar transaction is atomic at the protocol level: either every operation in it succeeds, or none of them are applied to the ledger. For classic Stellar transactions that can mean bundling multiple payments or offers into one all-or-nothing submission.

Soroban has a stricter rule: **each transaction may contain exactly one `InvokeHostFunction` operation**. That means two separate contract calls — for example, `createWill` followed by `topUp` — cannot be combined into a single atomic Soroban transaction. They are two separate transactions submitted in sequence.

---

## The `batch` method

`client.batch` is the SDK's interface for submitting a raw contract call. It accepts an array of `BatchOperation` objects, but because of the one-operation-per-transaction rule, it enforces that the array contains exactly one item:

```ts
// Valid — one operation.
await client.batch([
  {
    method: 'check_in',
    args: { will_id: 42n, owner: 'GABC...' },
  },
]);

// Throws UnsupportedBatchSizeError — two operations cannot be atomic.
await client.batch([
  { method: 'check_in', args: { will_id: 42n, owner: 'GABC...' } },
  { method: 'top_up', args: { will_id: 42n, amount: 1000n } },
]);
```

Attempting to pass more than one operation throws `UnsupportedBatchSizeError` immediately — no network call is made.

---

## Atomicity guarantees per method

| Method | Atomic scope | Notes |
|---|---|---|
| `createWill` | Single transaction | Token transfer and will state creation happen together or not at all |
| `topUp` | Single transaction | Balance increase is atomic with the token transfer |
| `checkIn` | Single transaction | Deadline reset is atomic |
| `triggerWill` | Single transaction | Grace period start is atomic |
| `releaseInheritance` | Single transaction | All beneficiary transfers happen within one contract invocation |
| `cancelWill` | Single transaction | Refund and will closure are atomic |
| `updateBeneficiaries` | Single transaction | The entire beneficiary list is replaced atomically |
| `batch` (one operation) | Single transaction | Same guarantees as the named method |

`releaseInheritance` is worth highlighting: even when a will has multiple beneficiaries, the contract distributes all shares within a single invocation, so either every beneficiary receives their allocation or none do.

---

## Sequencing multiple calls

When your application needs to execute several calls in order, sequence them explicitly and handle failures at each step:

```ts
// Step 1 — create the will.
const { willId, txHash: createTx } = await client.createWill({
  token: USDC_TESTNET,
  amount: toStroops('500').toString(),
  beneficiaries: [{ address: 'GABC...', percentage: 100 }],
  checkinPeriodDays: 90,
  gracePeriodDays: 7,
  guardians: [],
});

// Step 2 — top up only after the will exists on-chain.
const { txHash: topUpTx } = await client.topUp(willId, toStroops('500'));

console.log('Will created:', createTx);
console.log('Topped up:   ', topUpTx);
```

If `topUp` fails, the will already exists with the initial balance. Your application should decide whether to retry the top-up, alert the user, or treat the partial state as acceptable.

---

## Network validation for `batch`

Each `BatchOperation` can carry an optional `network` field. The SDK checks all network fields before building or signing anything:

```ts
await client.batch([
  {
    method: 'check_in',
    args: { will_id: 42n, owner: 'GABC...' },
    network: 'testnet',
  },
]);
```

Rules:
- Operations that omit `network` inherit the client's configured network.
- All operations that declare a `network` must agree on the same value.
- That value must match the client's configured network.

A violation throws `BatchNetworkMismatchError` immediately with `clientNetwork`, `operationNetwork`, and `operationIndex` set, so a testnet call can never silently land on mainnet.

---

## `buildTransaction` and `submitSignedTransaction`

For flows where the application builds and signs the transaction outside the SDK — hardware wallets, offline signing, or SEP-7 mobile flows — the SDK exposes two separate steps:

```ts
// Build an unsigned transaction XDR.
const unsignedXdr = await client.buildTransaction('check_in', {
  will_id: 42n,
  owner: 'GABC...',
});

// ... sign it externally ...

// Submit the pre-signed transaction.
const { txHash } = await client.submitSignedTransaction(signedXdr);
```

The same single-operation limit applies: `buildTransaction` produces a Soroban transaction that wraps exactly one `InvokeHostFunction` operation.

---

## Idempotency and retries

Soroban contract calls are **not idempotent by default**. If a transaction times out or the poll window expires, the SDK throws `RequestTimeoutError`, but the transaction may still have landed. Before retrying, check the will's current state with `getWill`:

```ts
import { RequestTimeoutError } from '@sorowill/sdk';

try {
  await client.checkIn(42n);
} catch (err) {
  if (err instanceof RequestTimeoutError) {
    // Confirm whether the check-in actually landed.
    const will = await client.getWill(42n);
    if (will.lastCheckinAt > previousCheckinAt) {
      console.log('Check-in succeeded despite timeout.');
    } else {
      // Safe to retry.
      await client.checkIn(42n);
    }
  }
}
```

If `autoFeeBumpOnTimeout` is `true`, the SDK automatically rebuilds and resubmits with a higher fee after a timeout. This can result in two separate transactions. Understand the cost implications before enabling it — see [Client options](../README.md#client-options).
