# SDK Integrity Checks

`@sorowill/sdk` validates data at every trust boundary — from the arguments you pass in, through the values the contract returns, to the XDR it signs. This document describes what gets checked, where, and what errors to expect.

## Overview

Integrity checks fall into three categories:

| Category | When it runs | What it catches |
|---|---|---|
| Input validation | Before any RPC call | Malformed arguments that would fail on-chain or produce silently wrong behavior |
| Response validation | After each RPC response | Corrupted or unexpected data from the RPC node |
| Signature verification | After signing, before submission | XDR that was altered between simulation and signing |

---

## Input validation

The SDK validates every argument before building a transaction or making an RPC call.

### Beneficiary percentages

Percentages must be positive integers that sum to exactly 100. Validation is enforced by both the SDK and the contract — the SDK checks first so you get a clear error without paying for a simulation.

```ts
import { validateBeneficiaries } from '@sorowill/sdk';

const beneficiaries = [
  { address: 'GABC...', percentage: 60 },
  { address: 'GDEF...', percentage: 41 }, // sums to 101 — invalid
];

// Throws InvalidPercentagesError before any network call.
validateBeneficiaries(beneficiaries);
```

`validateBeneficiaries` is also called automatically inside `createWill` and `updateBeneficiaries`.

**Errors thrown:**

| Error | Condition |
|---|---|
| `InvalidPercentagesError` | Percentages don't sum to 100, or any percentage is ≤ 0 |
| `TooManyBeneficiariesError` | The list exceeds the contract's maximum (currently 10) |

### Amount validation

`topUp` and `createWill` reject zero or negative amounts before simulating:

```ts
// Throws ZeroAmountError immediately.
await client.topUp(willId, 0n);
```

### Will ID format

Will IDs are `bigint` values. Passing a string or number throws a `TypeError` at the call site.

```ts
// TypeError — willId must be a bigint.
await client.getWill('not-a-bigint');

// Correct:
await client.getWill(42n);
```

### Network passphrase consistency

When you pass an explicit `networkPassphrase`, the client checks that it matches the `network` shorthand (`'testnet'` or `'mainnet'`). A mismatch throws an error at construction time, before any call is made.

---

## Response validation

### RPC simulation integrity

Every state-changing call runs `prepareTransaction` before signing. The SDK checks that the simulation succeeded and that the returned footprint and resource estimates are present. If the RPC node returns a simulation error, the call rejects with `SimulationError` before the wallet is ever asked to sign.

```ts
try {
  await client.createWill({ ... });
} catch (err) {
  if (err instanceof SimulationError) {
    // The simulation failed — no transaction was signed or submitted.
    console.error('Simulation failed:', err.simulationError);
  }
}
```

The raw simulation error string is available on `err.simulationError` rather than in `err.message` to prevent it from being forwarded unredacted to error-tracking services. See [Typed errors](../README.md#typed-errors) for the full list.

### Transaction result validation

After `sendTransaction` and `pollTransaction` confirm, the SDK checks the result XDR for a successful status code. Any non-success result rejects with `TransactionSubmissionError`, which carries the base64-encoded error XDR on `err.errorXdr`:

```ts
try {
  await client.checkIn(42n);
} catch (err) {
  if (err instanceof TransactionSubmissionError) {
    console.error('TX failed, error XDR:', err.errorXdr);
  }
}
```

### Contract response schema

Values returned by `getWill`, `getWills`, `getWillsByOwner`, and `getWillsByBeneficiary` are decoded from Soroban XDR and checked against the expected shape. Missing required fields reject with a typed decode error rather than producing a `Will` object with `undefined` fields.

---

## Signature verification

Between `prepareTransaction` (simulation) and `sendTransaction` (submission), the signed XDR is re-parsed and the transaction hash is verified against the simulated footprint. If a wallet returns XDR that doesn't match what was simulated — for example, because the payload was altered in transit — the submission is aborted and the call rejects with `TransactionIntegrityError`.

This check protects against:

- A compromised or malicious wallet that modifies the transaction payload before signing.
- An application bug that re-serializes the transaction incorrectly.

The check does **not** prevent a contract-level re-entrancy or front-running attack; those are handled by the contract itself.

---

## Read cache integrity

When `readCache` is configured with a `CachePersistenceAdapter` (e.g. `LocalStorageCachePersistenceAdapter`), the SDK validates cached entries on read:

- Stale entries (older than `ttlMs`) are discarded and a fresh RPC call is made.
- Entries that fail to deserialize (corrupted storage) are discarded silently and a fresh call is made.

```ts
import { LocalStorageCachePersistenceAdapter, SoroWillClient } from '@sorowill/sdk';

const client = SoroWillClient.forNetwork('testnet', {
  readCache: {
    ttlMs: 60_000,
    persistence: new LocalStorageCachePersistenceAdapter(window.localStorage),
  },
});
```

---

## Utility: `validateBeneficiaries`

You can call `validateBeneficiaries` standalone to check a list before you have a client instance:

```ts
import { validateBeneficiaries } from '@sorowill/sdk';

try {
  validateBeneficiaries([
    { address: 'GABC...', percentage: 70 },
    { address: 'GDEF...', percentage: 30 },
  ]);
  console.log('Beneficiaries are valid.');
} catch (err) {
  console.error(err.message);
}
```

It throws synchronously — no `await` needed.

---

## Checklist

| Thing to verify | How |
|---|---|
| Percentages sum to 100 | Call `validateBeneficiaries` or rely on the automatic check in `createWill` / `updateBeneficiaries` |
| No zero amounts | Let the SDK reject before the RPC call, or check `amount > 0n` yourself |
| Will ID is a `bigint` | TypeScript compilation catches this at build time |
| Network mismatch | Check the `WalletNetworkMismatchError` path after `connectWallet()` |
| Simulation succeeded | Catch `SimulationError` and inspect `.simulationError` |
| Transaction landed | Catch `TransactionSubmissionError` and inspect `.errorXdr` |
