# Add SDK recovery mechanism

_Tracks [GitHub #943](https://github.com/SoroWill/sorowill-sdk/issues/943)._

## Description

The SDK has no structured mechanism for recovering from failed or incomplete
operations. When a transaction is submitted but its final status cannot be
confirmed — due to an RPC timeout, a network drop, or a process restart — the
caller has no SDK-supported path back to a known state. The existing retry
logic handles transient failures during a single call, but it does not persist
any record of in-flight transactions and cannot resume after the original
call's promise is gone. This leaves callers with no choice but to either
re-submit (risking a duplicate) or query the network manually.

## Evidence

**1. `waitForTransaction` discards context on timeout without enabling resumption**

`waitForTransaction(txHash, options?)` (`src/SoroWillClient.ts` line ~4200)
polls up to `pollAttempts` times and then rejects with `RequestTimeoutError`.
The `txHash` is included on the error object, but the SDK provides no
`resumeTransaction(txHash)` or equivalent that would allow the caller to
re-attach to the same polling loop without re-submitting the signed XDR.
Every `RequestTimeoutError` from a write method therefore forces the caller
to decide — without SDK help — whether the transaction may still land.

**2. `autoFeeBumpOnTimeout` rebuilds without checking whether the original landed**

When `autoFeeBumpOnTimeout: true` is set, a timed-out submission is
re-wrapped in a fee-bump and resubmitted (`src/SoroWillClient.ts`
line ~5600). The SDK does not first query `getTransaction(originalTxHash)`
to check whether the original succeeded between the timeout and the
fee-bump decision. If the original landed after the poll window closed,
the fee-bump creates a second, unnecessary transaction.

**3. No SDK-level record of in-flight transactions survives a process restart**

The `RequestQueue` drains pending operations in memory (`src/requestQueue.ts`),
but its state is not persisted. After a crash or page reload, every in-flight
write is simply lost. The caller cannot ask the SDK "what operations were
pending when the process died?" and must reconstruct state independently.

**4. `batch` has no idempotency key or deduplication mechanism**

`batch(operations)` (`src/SoroWillClient.ts` line ~3700) starts building
and signing immediately. If the same batch is called twice — due to a user
double-click, a React `StrictMode` double-effect, or a retry on the
application side — the SDK does not detect the duplication. Two identical
transactions are submitted; whichever lands second fails on-chain with a
sequence-number conflict, and the error bubbles up with no indication that
the first submission likely succeeded.

**5. `RpcEndpointPool` failover does not restore the failed endpoint's pending work**

When `RpcEndpointPool` (`src/rpc.ts` line ~200) fails over to a secondary
endpoint, it does not replay operations that were in-flight on the primary at
the moment of failure. Those calls are simply rejected. Callers that catch
these errors have no structured way to determine which operations need to be
retried and which were already committed.

## Suggested acceptance criteria

- [ ] Add a `resumeTransaction(txHash: string, options?: RequestOptions): Promise<TransactionResult>`
      method to `SoroWillClient` that attaches to an already-submitted
      transaction by its hash and polls for a terminal status. It must share
      the same polling logic as `waitForTransaction` and honour `timeoutMs`.
      Document that it is safe to call even if the transaction has already
      reached a terminal state — it should return the final status immediately
      in that case.
- [ ] Before rebuilding a fee-bump under `autoFeeBumpOnTimeout`, call
      `getTransaction(originalTxHash)` and return the original result if the
      transaction is already in a terminal state (`SUCCESS` or `FAILED`).
      Only proceed with the fee-bump if the status is `NOT_FOUND` or
      `TIMEOUT`. Add a unit test that confirms no fee-bump is submitted when
      the original transaction has already succeeded.
- [ ] Add an optional `PendingTransactionStore` interface and a
      `MemoryPendingTransactionStore` implementation. When a store is passed
      to `SoroWillClient` via `pendingTransactionStore`, the client writes an
      entry (`{ txHash, method, submittedAt }`) when a transaction is
      submitted and removes it when a terminal status is reached. Export a
      `LocalStoragePendingTransactionStore` that persists entries across page
      reloads.
- [ ] Add an `idempotencyKey?: string` field to `BatchOperation`. When
      present, the client checks an in-memory map before building the
      transaction; if a previous call with the same key is already in-flight
      or completed within the current client session, return its result
      without re-submitting. Document that this provides session-scoped
      deduplication only, not cross-restart deduplication.
- [ ] When `RpcEndpointPool` fails over, emit a `'rpc:failover'` event (or call
      an `onFailover` callback if provided in `RpcEndpointPool` options) with
      the failed endpoint URL and the number of in-flight requests that were
      dropped. This gives callers the information they need to decide which
      operations to retry.
- [ ] Add unit tests covering:
  - `resumeTransaction(txHash)` returns `SUCCESS` immediately when the
    transaction already succeeded.
  - `autoFeeBumpOnTimeout: true` does not submit a fee-bump when
    `getTransaction` reports `SUCCESS` between the timeout and the check.
  - `LocalStoragePendingTransactionStore` persists a submitted transaction
    and removes it on terminal status.
  - `batch` with the same `idempotencyKey` called twice returns the first
    result without re-signing or re-submitting.

## Implementation notes

`PendingTransactionStore` is a minimal interface so callers can supply their
own backend:

```ts
// src/recovery.ts

export interface PendingTransaction {
  txHash:      string;
  method:      string;
  submittedAt: number; // Unix ms
}

export interface PendingTransactionStore {
  add(entry: PendingTransaction): Promise<void>;
  remove(txHash: string): Promise<void>;
  getAll(): Promise<PendingTransaction[]>;
}

export class MemoryPendingTransactionStore implements PendingTransactionStore {
  private readonly entries = new Map<string, PendingTransaction>();

  async add(entry: PendingTransaction) { this.entries.set(entry.txHash, entry); }
  async remove(txHash: string)         { this.entries.delete(txHash); }
  async getAll()                       { return [...this.entries.values()]; }
}
```

The `autoFeeBumpOnTimeout` pre-check:

```ts
// In the fee-bump path, before buildFeeBumpXdr:
const existing = await this.rpcServer.getTransaction(originalTxHash);
if (existing.status === 'SUCCESS' || existing.status === 'FAILED') {
  return mapTransactionResult(existing);
}
// Status is NOT_FOUND or TIMEOUT — safe to fee-bump.
```

For `resumeTransaction`, reuse the existing poll loop from
`waitForTransaction` with the hash as the starting point:

```ts
async resumeTransaction(txHash: string, options?: RequestOptions) {
  return this.waitForTransaction(txHash, options);
}
```

The key difference from a re-submission is that `resumeTransaction` only
polls — it never re-signs or re-submits the transaction body.
