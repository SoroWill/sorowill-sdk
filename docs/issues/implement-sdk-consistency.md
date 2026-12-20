# Implement SDK consistency

_Tracks [GitHub #938](https://github.com/SoroWill/sorowill-sdk/issues/938)._

## Description

The SDK's public API has several inconsistencies across its write methods,
error types, and return shapes. These make the API harder to use correctly:
callers have to remember which method uses `bigint` vs `string`, which factory
function throws a typed error vs a bare `Error`, and which return shape
includes human-readable prose vs only machine-readable fields. These
inconsistencies also make it harder to write generic helpers that work across
multiple SDK methods.

## Evidence

**1. `claimWill` takes `bigint`; every other write method takes `string`**

`claimWill(willId: bigint, ...)` (`src/SoroWillClient.ts` line ~3095) is the
only write method whose `willId` parameter type is `bigint`. All 11 other
will-modifying methods accept `string`. Callers who store will IDs as strings
(the form returned by `createWill`, `getWill`, and `getWillsByOwner`) must
cast to `bigint` only for `claimWill`.

**2. `claimWill` returns a raw `ScVal` in its public API**

`claimWill` returns `{ txHash: string; createdAt: number; returnValue: ScVal | undefined }`
(`src/SoroWillClient.ts` line ~3096). `ScVal` is an internal stellar-sdk
serialization type. Every other write method decodes the contract return
value internally before surfacing it as a typed, SDK-level field (e.g.
`refundAmount: string`, `status: WillStatus`, `nextDeadline: Date`). Exposing
`ScVal` leaks an implementation detail into the public API and forces callers
to depend on `@stellar/stellar-sdk` just to interpret the return value.

**3. `cancelWill` returns a verbose 5-field shape including a human-readable string**

`cancelWill` returns
`{ txHash, refundAmount, confirmedAt, willClosed, message }` where `message`
is a human-readable English sentence (`src/SoroWillClient.ts` lines ~2794–2800).
No other write method includes a prose `message` field. Including it in the
return shape conflates machine-readable output with display copy, making it
harder to localize and harder to consume programmatically.

**4. `fromEnv` and `forNetwork` throw bare `Error`; the constructor throws `SoroWillConfigError`**

- `SoroWillClient.fromEnv` throws `new Error(...)` (lines ~2082, ~2087, ~2094)
  for bad env vars.
- `SoroWillClient.forNetwork` throws `new Error(...)` (lines ~2157–2160) for a
  missing mainnet contract.
- The constructor and `validateClientOptions` throw typed `SoroWillConfigError`
  for every configuration problem.

Callers who catch errors from the factory methods cannot rely on
`instanceof SoroWillConfigError`; they must fall back to `instanceof Error`
and inspect the message string.

**5. `src/feeBump.ts` mixes bare `Error` and `SoroWillError`**

`submitFeeBumpTransaction` throws `new Error(...)` for submission failures
(`src/feeBump.ts` lines ~651–654, ~675–678, ~728–731) and `new SoroWillError(...)`
for other failures — both error bases appear in the same module. The main
client's submit path uses `SoroWillError` throughout
(`src/SoroWillClient.ts` lines ~5557, ~5791, ~5795).

**6. Two separate `ExorbitantFeeError` classes exist in the codebase**

`src/feeBump.ts` defines an `ExorbitantFeeError` that extends plain `Error`
and carries `fee`, `maxFee`, and `multiplier` properties. `src/errors.ts`
defines a different `ExorbitantFeeError` that extends `SoroWillError` and
carries only `fee` and `maxFee`. These are incompatible types. Callers doing
`instanceof ExorbitantFeeError` get different results depending on which
import path they use, and type-checking tools may not detect the collision
because both names are spelled the same.

**7. `RequestOptions` exposes two undifferentiated timeout fields**

`RequestOptions` (`src/types.ts` lines ~655–656) has both `timeout?: number`
and `timeoutMs?: number`. Neither is marked `@deprecated`. Methods may
silently read one and ignore the other, so a caller who sets `timeout` may
find `timeoutMs` is what a particular method actually checks.

**8. Existence-check behavior is inconsistent across write methods**

- `checkIn` and `updateBeneficiaries` respect `options.skipExistenceCheck`.
- `migrateWill` always calls `getWill()` with no skip option.
- `triggerWill` and `guardianTrigger` never call `getWill()` at all.

There is no documented contract about which methods do or don't perform the
pre-check, making it impossible to write a generic wrapper that consistently
controls this behaviour.

## Suggested acceptance criteria

- [ ] Change `claimWill`'s signature to accept `string | bigint` as a
      transitional overload, with `bigint` marked `@deprecated`. In the next
      major version, narrow the parameter to `string` only. Document the
      migration in `CHANGELOG.md` and `docs/MIGRATION.md`.
- [ ] Decode `claimWill`'s `returnValue` inside the method (using the contract
      spec, as `cancelWill` does) and return a typed field (e.g.
      `claimedAmount: string`) instead of the raw `ScVal`. Remove `returnValue`
      from the public return type (or keep it as `@deprecated` for one minor
      version).
- [ ] Remove the `message` field from `cancelWill`'s return type. Callers who
      want a prose description can construct it from `refundAmount`,
      `confirmedAt`, and `txHash`. Mark `message` as `@deprecated` for one
      minor version before removing it.
- [ ] Convert the `new Error(...)` throws in `fromEnv` and `forNetwork` to
      `new SoroWillConfigError(...)`, naming the env var or option that was
      invalid.
- [ ] Convert the bare `new Error(...)` throws in `src/feeBump.ts` to
      `new SoroWillError(...)` with appropriate error codes so they are
      catchable via `instanceof SoroWillError`.
- [ ] Remove the duplicate `ExorbitantFeeError` class from `src/feeBump.ts`.
      Import and throw `ExorbitantFeeError` from `src/errors.ts` throughout
      `feeBump.ts`. Add `multiplier?: number` to the `src/errors.ts` version
      if the property is needed.
- [ ] Mark `RequestOptions.timeout` as `@deprecated` in favour of `timeoutMs`.
      Resolve them into a single value at the top of the internal `rpc()`
      dispatcher (`timeoutMs ?? timeout`), and add a unit test that confirms
      `timeout` is honoured when only `timeout` is set.
- [ ] Add a `skipExistenceCheck` option to `triggerWill` and document its
      behaviour. Update `migrateWill` to also respect `skipExistenceCheck` so
      all write methods that do an existence pre-check are consistent.
      Document in JSDoc which methods always check, which never check, and
      which are configurable.
- [ ] Add or update unit tests covering each changed interface. At minimum:
  - `claimWill('123')` succeeds (string form).
  - `cancelWill` return value has no `message` field.
  - `fromEnv` with a bad `SOROWILL_NETWORK` throws `instanceof SoroWillConfigError`.
  - `feeBump.ts` submission failure throws `instanceof SoroWillError`.
  - Importing `ExorbitantFeeError` from `feeBump.ts` and from `errors.ts`
    yields the same class.

## Implementation notes

For the `ExorbitantFeeError` consolidation, update `src/feeBump.ts`:

```ts
// Remove the local ExorbitantFeeError class definition and replace with:
import { ExorbitantFeeError } from './errors.js';
```

Then add `multiplier?: number` to the constructor in `src/errors.ts` if
`assertReasonableFeeBumpFee` needs to include the multiplier in the message.

For `fromEnv` error conversion, replace the bare `new Error(...)` calls with:

```ts
throw new SoroWillConfigError(
  'SOROWILL_NETWORK',
  'must be "testnet" or "mainnet"',
  network,
);
```

This follows the same pattern `validateClientOptions` already uses throughout
the constructor path.
