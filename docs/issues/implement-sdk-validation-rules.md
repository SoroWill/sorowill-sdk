# Implement SDK validation rules

_Tracks [GitHub #936](https://github.com/SoroWill/sorowill-sdk/issues/936)._

## Description

Several SDK method parameters reach the contract without client-side
validation. Missing guards mean that invalid values are only caught on-chain,
wasting a full RPC round-trip (and sometimes a signing prompt) before the
caller gets an error. Some validations exist in `src/validation.ts` but are
never called from the main client, and others are applied at the wrong point
in a method's execution — after wallet interactions have already begun.

## Evidence

**1. `gracePeriodDays` is validated late — after wallet and RPC calls start**

In `createWill` (`src/SoroWillClient.ts` lines ~2301–2332), the relational
check `gracePeriodDays > checkinPeriodDays` runs before the wallet
assertion, but the integer/positive check (`validateDays`) is only applied
inside the `invoke` args object at line ~2332 — after
`assertWalletNetwork()` and `getWalletPublicKey()` have already been
called. If `gracePeriodDays` is `0`, `-1`, or `1.5`, the relational check
at line ~2303 may pass silently (e.g. `0 > 90` is false) and the bad value
only surfaces deep inside `invoke`. A `validateDays(params.gracePeriodDays,
'gracePeriodDays')` guard should run before line ~2301.

**2. No client-side validation of guardian threshold**

`WillErrorCode.InvalidGuardianThreshold = 20` (`src/types.ts` line ~50)
documents the contract rule: threshold must be `1..=guardians.len()`.
`CreateWillParams` (`src/types.ts` line ~408) has no `guardianThreshold`
field, and `createWill`'s validation block has no corresponding check. If
this parameter is ever wired into the contract call, callers would need to
discover the constraint only via a failed transaction with no SDK-level
guidance.

**3. `getWills` has no upper-bound guard on the number of IDs**

`getWills(willIds: string[], ...)` (`src/SoroWillClient.ts` line ~3503) only
rejects an empty array. `WillErrorCode.TooManyIds = 32` (`src/types.ts`
line ~65) confirms the contract has a server-side limit on how many IDs can
be fetched in a single call. The SDK does not enforce this limit, so callers
can construct requests that the contract will reject with no meaningful SDK
error.

**4. `batchCreateWill` does not pre-validate all entries before submitting any**

`batchCreateWill` (`src/SoroWillClient.ts` line ~3145) calls
`assertBatchSize` and then immediately calls `runBatchSequentially`, which
starts executing. There is no pre-flight loop that validates every
`CreateWillParams` entry before any transaction is submitted. If entry 3 of
10 has an invalid beneficiary, entries 1–2 will already be on-chain before
the error is thrown.

**5. `fromEnv` does not validate `SOROWILL_RPC_URL` or `SOROWILL_EVENT_RPC_URL`**

`SoroWillClient.fromEnv` (`src/SoroWillClient.ts` lines ~2089–2095) reads
those env vars and passes them directly to the constructor without checking
they are valid HTTP URLs first. The constructor's `validateClientOptions`
will catch them, but the resulting `SoroWillConfigError` names the option
(`rpcUrl`) rather than the env var (`SOROWILL_RPC_URL`), making the
feedback confusing.

**6. `validateAmountAgainstLimit` exists but is never called from write methods**

`src/validation.ts` exports `validateAmountAgainstLimit(amount, max?)` which
accepts an optional contract maximum. It is never called from `createWill`,
`topUp`, or `fundWill`. If the contract defines a maximum balance it will
hold, the SDK never enforces it client-side, leaving callers to discover the
limit only from a failed on-chain transaction.

## Suggested acceptance criteria

- [ ] Move `validateDays(params.gracePeriodDays, 'gracePeriodDays')` to run
      immediately before the relational check at line ~2301 in `createWill`,
      ensuring it throws `InvalidDayCountError` synchronously before any
      wallet or RPC call is made.
- [ ] Add a `MAX_GET_WILLS_IDS` constant (matching the contract's limit) and
      a guard at the top of `getWills` that throws a descriptive
      `SoroWillError` when `willIds.length > MAX_GET_WILLS_IDS`.
- [ ] Add a pre-flight validation loop in `batchCreateWill` that calls
      `validateCreateWillParams(params)` for every entry before beginning
      sequential execution, so no transactions are submitted if any entry is
      invalid.
- [ ] In `fromEnv`, validate `SOROWILL_RPC_URL` and `SOROWILL_EVENT_RPC_URL`
      with `isHttpUrl()` before passing them to the constructor, and throw a
      descriptive error naming the env var (not the option) when the value is
      malformed.
- [ ] Wire `validateAmountAgainstLimit` into `createWill`, `topUp`, and
      `fundWill` using the contract's known maximum balance (or document
      explicitly that no maximum is enforced if the contract has none).
- [ ] Add unit tests covering:
  - `createWill` with `gracePeriodDays: 0` throws `InvalidDayCountError`
    before any wallet call is made.
  - `getWills` with more IDs than `MAX_GET_WILLS_IDS` throws synchronously.
  - `batchCreateWill` with an invalid entry in position 3 throws without
    submitting any transactions.
  - `fromEnv` with a non-URL `SOROWILL_RPC_URL` throws an error that names
    `SOROWILL_RPC_URL`.

## Implementation notes

The pre-flight batch validation helper:

```ts
function validateCreateWillParams(params: CreateWillParams, index: number): void {
  // Re-use existing validators; wrap errors to include the batch index.
  try {
    assertValidBeneficiaryAddresses([...params.beneficiaries]);
    assertValidBeneficiaryPercentages(params.beneficiaries, `batchCreateWill[${index}]`);
    validateDays(params.gracePeriodDays, 'gracePeriodDays');
    validateCheckinPeriodDays(params.checkinPeriodDays);
  } catch (err) {
    throw new SoroWillError(
      `batchCreateWill: entry at index ${index} is invalid — ${(err as Error).message}`,
      { cause: err },
    );
  }
}
```

Call this inside a `for` loop at the top of `batchCreateWill` before
`runBatchSequentially` is called.
