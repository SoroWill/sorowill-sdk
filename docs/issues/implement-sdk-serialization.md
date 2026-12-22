# Implement SDK serialization

_Tracks [GitHub #932](https://github.com/SoroWill/sorowill-sdk/issues/932)._

## Description

The SDK has no owned serialization layer. All TypeScript-to-`ScVal` encoding
is delegated entirely to `Spec.funcArgsToScVals` from `@stellar/stellar-sdk`.
Pre-encoding type coercions (percentage → basis points, `number` → `bigint`
for days/amounts, etc.) are scattered across individual public methods with no
central marshalling step. This means encoding behaviour changes in a
dependency upgrade are not caught by any SDK-level snapshot, and callers
writing their own `simulateInvocation` calls receive no guidance on how to
shape args before encoding.

## Evidence

**1. All four encoding call sites delegate unconditionally to `funcArgsToScVals`**

Every path that builds a contract call converges on the same pattern
(`src/SoroWillClient.ts`):

- Read path `_readOnce` (~line 5205):
  ```ts
  const scArgs = spec.funcArgsToScVals(method, args);
  ```
- Write path `invoke` (~line 5325):
  ```ts
  this.contract.call(method, ...spec.funcArgsToScVals(method, args))
  ```
- Batch path `batch` (~line 4056):
  ```ts
  operations.map(({ method, args }) =>
    this.contract.call(method, ...spec.funcArgsToScVals(method, args)))
  ```
- `buildInvocationTransaction` / `simulateInvocation` (~line 6425):
  ```ts
  const scArgs = spec.funcArgsToScVals(method, args);
  ```

The SDK owns no `nativeToScVal` helpers of its own.

**2. Pre-encoding coercions are scattered across individual public methods**

`createWill` (`src/SoroWillClient.ts` ~line 2278) does its own coercions
before the args map is passed to `invoke`:

- `validateAmount(params.amount)` → `bigint`
- `toContractBeneficiaries(beneficiaries)` → `Array<{ address, basis_points }>`,
  with `Math.round(percentage * 100)` to avoid binary floating-point artifacts
- `validateDays(params.gracePeriodDays, ...)` / `validateCheckinPeriodDays(...)` → `bigint`

None of this is centralised. Other methods may pass fields with different or
no coercion and rely on `funcArgsToScVals` to handle it silently.

**3. `transactionBuilder.ts` stores raw `args: unknown[]` without encoding**

`PlannedOperation` stores `args: unknown[]` and `TransactionPlanBuilder` has
no serialization step — encoding is left entirely to whatever consumes the
plan. There is no contract that args entering the builder must already be
`ScVal`-ready.

**4. `src/transformers.ts` has no XDR bridge**

`TransformerRegistry` handles `stroops↔decimal`, `unix↔iso`, and
`camelCase↔snake_case` transforms but defines no `nativeToScVal` or
`scValToNative` transforms, so there is no reusable path from a domain value
to its XDR representation.

**5. `multisig.ts` duplicates the encoding pattern independently**

`multisig.ts` (~line 322–353) defines its own local `ContractSpec` interface
and calls `funcArgsToScVals` directly, independent of the
`ContractSpecLike` interface in `SoroWillClient.ts`. Changes to encoding
strategy require updates in two places.

## Suggested acceptance criteria

- [ ] Add an `src/serialization.ts` module that exports a `marshalArgs`
      function consolidating all pre-encoding coercions:
      `percentagesToBasisPoints`, `daysToContractBigInt`, `amountToContractBigInt`,
      `addressToContractString`. Each helper should be individually exported and
      unit-testable.
- [ ] Replace the scattered coercion blocks in `createWill`, `topUp`,
      `fundWill`, and `updateBeneficiaries` with calls to `marshalArgs` from
      `src/serialization.ts`, keeping the existing validators in place as
      guards before marshalling.
- [ ] Add snapshot tests in `test/serialization.test.ts` that fix the
      `ScVal[]` output of `funcArgsToScVals` for `create_will`, `top_up`, and
      `update_beneficiaries` against a pinned spec fixture, so a silent
      encoding change in `@stellar/stellar-sdk` is caught immediately.
- [ ] Update `multisig.ts` to import and call `marshalArgs` rather than
      performing its own inline coercions.
- [ ] Document the encoding contract in `src/serialization.ts` JSDoc:
      which TypeScript types map to which Soroban `ScVal` kinds, and which
      conversions are lossy (e.g. `number → bigint` truncates decimals).
- [ ] Add unit tests covering:
  - `percentagesToBasisPoints([{ address, percentage: 0.1 }])` produces
    `basis_points: 10` (not `10.000000000000002`).
  - `daysToContractBigInt(90)` returns `90n`.
  - `marshalArgs` with a non-integer `gracePeriodDays` throws
    `InvalidDayCountError` before encoding.

## Implementation notes

Suggested module shape for `src/serialization.ts`:

```ts
export function percentagesToBasisPoints(
  beneficiaries: readonly Beneficiary[],
): Array<{ address: string; basis_points: number }> {
  return beneficiaries.map((b) => ({
    address: b.address,
    basis_points: Math.round(b.percentage * PERCENT_TO_BASIS_POINTS),
  }));
}

export function daysToContractBigInt(days: number, field: string): bigint {
  if (!Number.isInteger(days) || days < 1) {
    throw new InvalidDayCountError(field, days);
  }
  return BigInt(days);
}

export function amountToContractBigInt(amount: string | number): bigint {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(n) || n <= 0) {
    throw new InvalidAmountError(String(amount));
  }
  return BigInt(Math.round(n * STROOPS_PER_XLM));
}
```

Replace the inline coercions in `createWill`'s `invoke` args block with:

```ts
const { txHash, returnValue } = await this.invoke('create_will', {
  owner,
  token: params.token,
  amount:              amountToContractBigInt(params.amount),
  beneficiaries:       percentagesToBasisPoints(beneficiaries),
  checkin_period_days: daysToContractBigInt(params.checkinPeriodDays, 'checkinPeriodDays'),
  grace_period_days:   daysToContractBigInt(params.gracePeriodDays,   'gracePeriodDays'),
  guardians:           params.guardians,
}, options);
```
