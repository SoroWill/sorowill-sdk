# Add SDK constraint checking

_Tracks [GitHub #937](https://github.com/SoroWill/sorowill-sdk/issues/937)._

## Description

Several business-rule constraints that the contract enforces on-chain have no
corresponding client-side check in the SDK. Callers discover these limits only
when a transaction is rejected, after spending a signing round-trip and RPC
fees. Some of the gaps are revealed directly by the contract's error code
enum (`WillErrorCode` in `src/types.ts`), which lists constraints the SDK has
never mirrored.

## Evidence

**1. No minimum or maximum amount constraint**

`validateAmount` (`src/SoroWillClient.ts` lines ~1191–1200) rejects `<= 0`
but enforces no minimum meaningful deposit (e.g. enough to cover the
trustline reserve) and no upper bound. `src/validation.ts` exports
`validateAmountAgainstLimit(amount, max?)` which accepts an optional `max`
bigint, but this function is never called from `createWill`, `topUp`, or
`fundWill`. `WillErrorCode.FixedAmountExceedsBalance = 21` and
`WillErrorCode.ZeroAmount = 11` confirm the contract has both a zero-check
and a balance constraint — the SDK enforces only the zero-check client-side.

**2. No guardian threshold constraint**

`WillErrorCode.InvalidGuardianThreshold = 20` (`src/types.ts` line ~50)
documents the contract rule: the guardian threshold must be in the range
`1..=guardians.len()`. `CreateWillParams` (`src/types.ts` line ~408) has no
`guardianThreshold` field. The contract accepts a threshold parameter; the
SDK never exposes it, meaning callers cannot configure multi-guardian approval
requirements and would receive an on-chain error if the parameter were ever
wired in with an out-of-range value.

**3. No keeper bounty cap**

`WillErrorCode.KeeperBountyExceedsMax = 19` (`src/types.ts` line ~48)
documents a 100 bps (1%) cap on the keeper bounty. No `keeperBounty` field
exists in `CreateWillParams` and no SDK constant or guard represents this
limit. If the bounty parameter is ever surfaced in the public API, callers
would need to discover the cap only from a failed transaction.

**4. `failedFeeBumpSequenceNumbers` is a process-global singleton**

`trackFailedFeeBumpSequence` and `isFeeBumpSequenceReused` in `src/feeBump.ts`
operate on a module-level `Set` (not per-client instance). A sequence number
consumed by a failed fee-bump from one `SoroWillClient` instance will block
retry attempts from a completely independent instance in the same process.
This causes spurious `"sequence number was already consumed"` errors in
multi-client scenarios (common in test suites that create multiple clients
per file).

**5. `checkinPeriodDays` upper-bound check runs twice in `createWill`**

`validateCheckinPeriodDays(params.checkinPeriodDays)` is called once at
line ~2297 (guard against TTL horizon) and again inside the invoke args
object at line ~2331. The double-call is harmless today because the function
is pure, but it means any future side effect (logging, analytics) would fire
twice per `createWill` call, and it signals that the two call sites are not
coordinated.

**6. No constraint preventing a beneficiary from being the will owner**

`createWill` checks that no guardian equals the owner
(`src/SoroWillClient.ts` lines ~2313–2321). `updateBeneficiaries` validates
address format, duplicates, and percentages, but neither `createWill` nor
`updateBeneficiaries` checks that none of the beneficiary addresses equal the
caller's own address. The contract may or may not reject this; the SDK has no
client-side guard.

**7. `batchCheckIn` does not deduplicate will IDs**

Nothing prevents passing the same will ID twice in one `batchCheckIn` call.
The second check-in would be a no-op (the first already reset the deadline)
but still costs a transaction fee. A deduplication check would catch this
mistake before any transactions are submitted.

## Suggested acceptance criteria

- [ ] Add a `MAX_WILL_AMOUNT` constant (or accept it as a contract-spec-driven
      value) and call `validateAmountAgainstLimit(amount, MAX_WILL_AMOUNT)` in
      `createWill`, `topUp`, and `fundWill`. If the contract has no upper bound,
      document this explicitly with a code comment at the call site so the gap
      is intentional rather than overlooked.
- [ ] Add a `guardianThreshold?: number` field to `CreateWillParams` with a
      default of `1`. Validate it client-side: must be an integer in
      `1..=guardians.length` (or exactly `1` when there are no guardians).
      Throw a descriptive `SoroWillError` naming the out-of-range value.
- [ ] Add a `keeperBountyBps?: number` field to `CreateWillParams`. Validate
      that the value is in `0..=100` (bps). Export a `MAX_KEEPER_BOUNTY_BPS =
      100` constant for callers.
- [ ] Refactor `failedFeeBumpSequenceNumbers` from a module-level `Set` to a
      per-call `Map` keyed by a caller-supplied identifier, or export a
      `createFeeBumpTracker()` factory that returns a fresh `Set` and the
      three tracking functions bound to it. Update `resetFailedFeeBumpSequences`
      to clear only the instance's set.
- [ ] Remove the second call to `validateCheckinPeriodDays` inside the invoke
      args object in `createWill` (line ~2331), leaving only the guard at
      line ~2297. The `BigInt` conversion inside `invoke` should use
      `validateDays` (which does no TTL check) since the TTL check already
      passed.
- [ ] In `createWill` and `updateBeneficiaries`, after resolving the owner's
      public key, check that no beneficiary address equals `owner` and throw a
      descriptive `BeneficiaryValidationError` if one does.
- [ ] In `batchCheckIn`, deduplicate the input `willIds` before beginning
      execution and throw (or warn) when duplicates are found.
- [ ] Add unit tests for each new guard:
  - `createWill` with `guardianThreshold: 5` and two guardians throws before
    any RPC call.
  - `createWill` where a beneficiary address equals the owner throws
    `BeneficiaryValidationError`.
  - `batchCheckIn` with duplicate IDs throws synchronously.

## Implementation notes

Guardian threshold validation:

```ts
// In createWill, after seenGuardians loop:
const threshold = params.guardianThreshold ?? 1;
if (!Number.isInteger(threshold) || threshold < 1 || threshold > params.guardians.length) {
  throw new SoroWillError(
    `Invalid guardianThreshold: ${threshold}. Must be between 1 and the number of guardians (${params.guardians.length}).`,
  );
}
```

Owner-as-beneficiary guard:

```ts
// In createWill, after owner is resolved:
const ownerInBeneficiaries = beneficiaries.find((b) => b.address === owner);
if (ownerInBeneficiaries) {
  throw new BeneficiaryValidationError(
    `The will owner "${owner}" cannot also be a beneficiary.`,
  );
}
```
