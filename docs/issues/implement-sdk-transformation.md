# Implement SDK transformation

_Tracks [GitHub #934](https://github.com/SoroWill/sorowill-sdk/issues/934)._

## Description

The SDK has no consistent, composable layer for transforming values as they
cross the boundary between application code and the contract. Amounts are
converted at ad-hoc call sites, Stellar addresses are forwarded in whatever
form they arrive, and the mapping between contract `ScVal` return values and
SDK-level types is scattered across individual methods. This makes it
error-prone to add new contract methods, and means callers that need a
different representation — localized amounts, checksummed addresses — must
implement the conversion themselves with no SDK guidance.

## Evidence

**1. Amount conversion is duplicated across write methods**

`createWill`, `topUp`, and `fundWill` each call `toStroops` inline on the
`amount` parameter (`src/SoroWillClient.ts` lines ~2308, ~3401, ~3522) with
no shared entry point. If the conversion rule ever changes (e.g. a second
supported token with a different decimal precision), all three sites must be
updated independently. `claimWill`'s returned balance is converted in a
fourth ad-hoc location using direct `BigInt` arithmetic rather than a named
helper.

**2. `mapWill` performs raw field-by-field ScVal decoding without an abstraction boundary**

`mapWill` (`src/SoroWillClient.ts` lines ~950–1050) decodes every field of a
`Will` struct with direct `scValToNative` calls. It is not registered anywhere
as the canonical decoder for `Will` values — other methods that receive a
`Will` in a return value decode the same fields inline again rather than
calling `mapWill`. Adding a new field to the `Will` struct requires a
developer to find and update every decode site.

**3. Beneficiary addresses are transformed inconsistently before contract submission**

`toContractBeneficiaries` (`src/SoroWillClient.ts` line ~1000) converts
percentages to `ScVal` but forwards the raw address string from the caller.
`hasDuplicateBeneficiaries` and `validateBeneficiaries` both uppercase
addresses for comparison (`src/utils.ts` lines ~679–681), but the transformed
value is never propagated back — the original mixed-case string is what
reaches the contract.

**4. `previewFee` applies no input transformation before building the simulated transaction**

`previewFee(method, args)` (`src/SoroWillClient.ts` line ~3650) passes
`args` directly to the contract spec encoder without applying the same
normalization and type coercions that the corresponding write method would
apply. A caller using `previewFee('createWill', params)` with a decimal
amount string will get a simulation error rather than the same behavior as
calling `createWill` directly.

**5. No exported transformation utilities for callers**

The SDK exports `toStroops` and `formatUSDC` (`src/utils.ts`), but nothing
for address canonicalization, will-ID normalization, or the conversion of
raw contract output fields (ledger timestamps to `Date`, stroops to decimal).
Callers building their own UI helpers duplicate this logic from first
principles, with no guarantee their conversions match the SDK's internal
behavior.

## Suggested acceptance criteria

- [ ] Extract a `transformCreateWillParams(params: CreateWillParams): ContractCreateWillArgs`
      function in `src/transform.ts` that centralizes all input transformations
      for `createWill`: `toStroops` on `amount`, `normalizeAddress` on
      `token` and each beneficiary/guardian address, `BigInt` conversion on
      day counts. Call this function from `createWill`, `topUp`, `fundWill`,
      and `previewFee` so transformations are applied consistently.
- [ ] Register `mapWill` as the single canonical decoder for `Will`-shaped
      `ScVal` returns. Every method that receives a `Will` from the contract
      (including `releaseInheritance`'s receipt and `claimWill`'s return) must
      route through `mapWill` rather than inline-decoding individual fields.
- [ ] In `toContractBeneficiaries`, apply `normalizeAddress` (`.trim().toUpperCase()`)
      to each beneficiary address before encoding it as an `ScVal`. Mirror the
      same step for guardian addresses wherever they are encoded for contract
      submission.
- [ ] Export a `normalizeAddress(raw: string): string` utility that trims
      whitespace and uppercases the input. Export a `normalizeWillId(raw: string | bigint): bigint`
      utility that accepts both forms and returns the canonical `bigint`.
      Document both as stable public API.
- [ ] Export a `stroopsToDecimal(stroops: bigint, decimals?: number): string`
      helper (the inverse of `toStroops`) and a `ledgerTimestampToDate(ts: number): Date`
      helper, so callers do not have to replicate the SDK's internal conversion
      arithmetic.
- [ ] Add unit tests covering:
  - `transformCreateWillParams` with a decimal amount string produces the
    correct stroops `bigint`.
  - `toContractBeneficiaries` with a lowercase address produces an uppercase
    `ScVal` address.
  - `normalizeWillId('42')` and `normalizeWillId(42n)` both return `42n`.
  - `previewFee('createWill', params)` with a valid decimal amount string
    does not throw a simulation type error.

## Implementation notes

Centralizing input transformation in `src/transform.ts` keeps `SoroWillClient`
free of ad-hoc conversion logic:

```ts
// src/transform.ts

export function normalizeAddress(raw: string): string {
  return raw.trim().toUpperCase();
}

export function normalizeWillId(raw: string | bigint): bigint {
  if (typeof raw === 'bigint') return raw;
  const parsed = BigInt(raw.trim());
  if (parsed < 0n) throw new SoroWillError(`Will ID must be non-negative: ${raw}`);
  return parsed;
}

export function transformCreateWillParams(params: CreateWillParams) {
  return {
    amount: toStroops(params.amount.toString().trim()),
    token:  normalizeAddress(params.token),
    beneficiaries: params.beneficiaries.map((b) => ({
      address:    normalizeAddress(b.address),
      percentage: b.percentage,
    })),
    guardians: params.guardians.map(normalizeAddress),
    checkinPeriodDays: BigInt(params.checkinPeriodDays),
    gracePeriodDays:   BigInt(params.gracePeriodDays),
  };
}
```

For `previewFee`, route each method's args through the same transform before
building the simulated transaction:

```ts
// In previewFee, before calling buildTransaction:
const transformedArgs =
  method === 'create_will' ? transformCreateWillParams(args as CreateWillParams)
  : method === 'top_up'    ? transformTopUpParams(args as TopUpParams)
  : args;
```

This ensures `previewFee` and the corresponding write method always agree on
the encoded form of every argument.
