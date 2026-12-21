# Add SDK replay protection

_Tracks [GitHub #945](https://github.com/SoroWill/sorowill-sdk/issues/945)._

## Description

The SDK provides no structured defense against transaction replay. A signed
transaction XDR can be resubmitted to the network — by any party who has a
copy of it — until its time bound expires or its sequence number is consumed.
The SDK's current helpers for building, signing, and submitting transactions
do not enforce a minimum time-bound window, do not detect when a signed XDR
is reused across different client instances, and do not invalidate signed
envelopes after a terminal status is reached. Applications that surface
signing flows to users (e.g. SEP-7 deep links, clipboard-based signing) are
therefore silently exposed to replay risks that the SDK could prevent.

## Evidence

**1. `transactionTimeoutSeconds` defaults to 30 but is not validated against a minimum**

`SoroWillClientOptions.transactionTimeoutSeconds` (`src/SoroWillClient.ts`
line ~290) defaults to 30. There is no lower-bound check: a caller can pass
`transactionTimeoutSeconds: 1`, producing a transaction that expires almost
immediately and is effectively un-submittable but still a valid signed
envelope. Conversely, there is no upper-bound check: a caller can pass
`transactionTimeoutSeconds: 86400`, giving a 24-hour replay window for any
signed transaction.

**2. `submitSignedTransaction` accepts any XDR without sequence-number validation**

`submitSignedTransaction(signedTxXdr, options?)` (`src/SoroWillClient.ts`
line ~5750) decodes and submits the XDR directly. It does not check whether
the transaction's sequence number has already been consumed (i.e. whether a
previous successful transaction from the same source account has advanced the
account sequence past this transaction's sequence number). A signed XDR
captured before a successful submission can be re-submitted and will fail
on-chain, but the SDK surfaces this as a generic `TransactionSubmissionError`
with no indication that replay was the cause.

**3. `buildSep7TxUri` / `buildSep7SigningUri` produce URIs with no expiry enforcement**

`buildSep7TxUri` (`src/sep7.ts` line ~80) and
`SoroWillClient.buildSep7SigningUri` (`src/SoroWillClient.ts` line ~4900)
build `web+stellar:tx?...` URIs for mobile wallet signing. Neither function
enforces a maximum time bound on the embedded transaction, nor do they set
the SEP-7 `msg` or `callback` fields in a way that makes the URI single-use.
A URI shared over a QR code or a URL can be scanned and submitted multiple
times until the time bound expires; only the first submission succeeds, but
the duplicate attempts waste RPC calls and generate confusing sequence-number
errors.

**4. `MultisigCollector` does not check the transaction's time bound before collecting signatures**

`MultisigCollector` (`src/multisig.ts` line ~50) calls
`collector.addSignature(signerA, sig)` and `collector.isReady` without
inspecting the underlying transaction's `timeBounds.maxTime`. If the
threshold is met after the transaction has expired, `collector.build()`
produces an XDR that the network will reject as `txTOO_LATE`. The error
arrives only at submission time, not when the collector transitions to the
ready state.

**5. No tracking of consumed signed envelopes**

Once a transaction reaches a terminal status (`SUCCESS` or `FAILED`), the
SDK discards the hash. Any copy of the original signed XDR remains valid
(until its time bound) and can be submitted again. There is no
`invalidateSignedXdr(txHash)` or similar mechanism to let callers mark an
envelope as spent so the SDK can reject reuse attempts.

## Suggested acceptance criteria

- [ ] Add validation for `transactionTimeoutSeconds` in `validateClientOptions`:
      reject values below `MIN_TRANSACTION_TIMEOUT_SECONDS = 10` and above
      `MAX_TRANSACTION_TIMEOUT_SECONDS = 300` (5 minutes). Export both
      constants. Document the rationale for the upper bound: a 5-minute window
      is generous for hardware wallet signing while limiting the replay
      surface for captured envelopes. Callers with longer signing flows should
      use the multi-step `buildTransaction` → `prepareTransaction` → sign →
      `submitSignedTransaction` path with a manual `timeBounds`.
- [ ] In `submitSignedTransaction`, decode the XDR and compare the transaction's
      sequence number against the source account's current sequence number via
      a `getAccount` RPC call. If the account sequence is already past the
      transaction's sequence, throw a new `ReplayDetectedError` (extends
      `SoroWillError`) with `txHash`, `transactionSequence`, and
      `accountSequence` properties, so the caller knows the envelope has been
      replayed rather than receiving a generic submission error.
- [ ] Add a `maxTimeBoundSeconds?: number` option to `BuildSep7TxUriOptions`
      and `buildSep7SigningUri`. When provided, assert that the embedded
      transaction's `timeBounds.maxTime` is no more than `now + maxTimeBoundSeconds`;
      throw `InvalidTimeBoundsError` if it exceeds this. Default to
      `MAX_TRANSACTION_TIMEOUT_SECONDS` when not supplied.
- [ ] Add a `checkExpiry?: boolean` option (default `true`) to
      `MultisigCollector`. When `true`, `addSignature` and `build` check the
      transaction's `timeBounds.maxTime` and throw `TransactionExpiredError`
      if `Date.now() > maxTime * 1000`, so callers discover expiry at
      collection time rather than at submission.
- [ ] Add a `SpentEnvelopeStore` interface and a `MemorySpentEnvelopeStore`
      implementation. When a store is passed via `spentEnvelopeStore` in
      `SoroWillClientOptions`, `submitSignedTransaction` records every
      terminal-status `txHash` in the store and rejects any future submission
      of an XDR whose hash matches a stored entry, throwing
      `ReplayDetectedError`. Export a `LocalStorageSpentEnvelopeStore` for
      browser use.
- [ ] Add unit tests covering:
  - `new SoroWillClient({ transactionTimeoutSeconds: 5 })` throws
    `SoroWillConfigError` naming `transactionTimeoutSeconds`.
  - `submitSignedTransaction` with an already-consumed sequence number throws
    `ReplayDetectedError` with the correct `transactionSequence` and
    `accountSequence` values.
  - `buildSep7TxUri` with a transaction whose `maxTime` exceeds
    `maxTimeBoundSeconds` throws `InvalidTimeBoundsError`.
  - `MultisigCollector.addSignature` on an expired transaction (with
    `checkExpiry: true`) throws `TransactionExpiredError`.
  - `submitSignedTransaction` for a txHash already in `MemorySpentEnvelopeStore`
    throws `ReplayDetectedError` without making any RPC call.

## Implementation notes

`ReplayDetectedError` and `InvalidTimeBoundsError` extend `SoroWillError`:

```ts
// src/errors.ts

export class ReplayDetectedError extends SoroWillError {
  constructor(
    public readonly txHash: string,
    public readonly transactionSequence: bigint,
    public readonly accountSequence: bigint,
  ) {
    super(
      `Replay detected: transaction sequence ${transactionSequence} has already ` +
      `been consumed (account sequence is now ${accountSequence}).`,
    );
  }
}

export class InvalidTimeBoundsError extends SoroWillError {
  constructor(
    public readonly maxTime: number,
    public readonly allowedMaxTime: number,
  ) {
    super(
      `Transaction maxTime ${maxTime} exceeds the allowed maximum of ${allowedMaxTime}.`,
    );
  }
}

export class TransactionExpiredError extends SoroWillError {
  constructor(public readonly maxTime: number) {
    super(`Transaction expired at ${new Date(maxTime * 1000).toISOString()}.`);
  }
}
```

Sequence-number check in `submitSignedTransaction`:

```ts
// Before submitting:
const tx = TransactionBuilder.fromXDR(signedTxXdr, this.networkPassphrase);
const account = await this.rpcServer.getAccount(tx.source);
if (BigInt(account.sequenceNumber()) >= BigInt(tx.sequence)) {
  throw new ReplayDetectedError(
    tx.hash().toString('hex'),
    BigInt(tx.sequence),
    BigInt(account.sequenceNumber()),
  );
}
```

`SpentEnvelopeStore` for single-use envelope tracking:

```ts
// src/replay.ts

export interface SpentEnvelopeStore {
  add(txHash: string): Promise<void>;
  has(txHash: string): Promise<boolean>;
}

export class MemorySpentEnvelopeStore implements SpentEnvelopeStore {
  private readonly hashes = new Set<string>();
  async add(txHash: string) { this.hashes.add(txHash); }
  async has(txHash: string) { return this.hashes.has(txHash); }
}

export class LocalStorageSpentEnvelopeStore implements SpentEnvelopeStore {
  private readonly key: string;
  constructor(key = 'sorowill:spent-envelopes', private readonly storage = globalThis.localStorage) {
    this.key = key;
  }
  private load(): Set<string> {
    return new Set(JSON.parse(this.storage.getItem(this.key) ?? '[]'));
  }
  async add(txHash: string) {
    const set = this.load();
    set.add(txHash);
    this.storage.setItem(this.key, JSON.stringify([...set]));
  }
  async has(txHash: string) { return this.load().has(txHash); }
}
```
