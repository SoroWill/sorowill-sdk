# Add SDK deserialization

_Tracks [GitHub #933](https://github.com/SoroWill/sorowill-sdk/issues/933)._

## Description

The SDK decodes contract return values inconsistently. Each write method that
needs a typed result calls `Spec.funcResToNative` on its own and casts the
result with no shared validation. Several public types expose raw `xdr.ScVal`
values directly to callers, requiring them to depend on
`@stellar/stellar-sdk` just to interpret SDK responses. When a contract
version does not return an expected value, methods silently fall back to
alternative behaviours without surfacing the ambiguity. There is no central
deserialization registry.

## Evidence

**1. `invoke` surfaces raw `ScVal` in its return type**

The private `invoke` method (`src/SoroWillClient.ts` ~line 5198) returns:

```ts
{ txHash: string; createdAt: number; returnValue: ScVal | undefined; events?: ... }
```

`ScVal` is an internal stellar-sdk XDR type. Every public write method that
calls `invoke` must decode `returnValue` itself, or ignore it.

**2. `waitForTransaction` returns raw `ScVal` publicly**

`waitForTransaction` (`src/SoroWillClient.ts` ~line 3229) returns:

```ts
{ createdAt: number; returnValue: xdr.ScVal | undefined }
```

This is part of the public API. Callers who pass a `txHash` from one method
to `waitForTransaction` receive a raw `xdr.ScVal` they cannot interpret
without importing stellar-sdk themselves.

**3. `SimulationPreview` exposes `returnValue?: xdr.ScVal`**

`SimulationPreview` (`src/SoroWillClient.ts` ~line 1767) includes
`returnValue?: xdr.ScVal | undefined`. `simulateInvocation` is a public
method, so callers receive an opaque XDR value with no decode helper.

**4. Each method does its own ad-hoc `funcResToNative` cast**

Decoding is not centralised. Examples across write methods:

- `createWill` (~line 2341): `spec.funcResToNative('create_will', returnValue)` then
  `typeof decoded !== 'bigint'` check → `.toString()`
- `cancelWill` (~line 2817): `(spec.funcResToNative('cancel_will', returnValue) as bigint).toString()`
- `guardianTrigger` (~line 3901): `spec.funcResToNative('guardian_trigger', returnValue) as { votes?: number; released?: boolean } | bigint`
- `batch` (~line 4095): `spec.funcResToNative(method, result.returnValue)` → typed as `unknown`

There is no shared decode-and-validate utility. The cast strategy differs
per method: some do a `typeof` guard, some use a bare `as T` with no
runtime check.

**5. `cancelWill` silently falls back when `returnValue` is absent**

`cancelWill` (~line 2819) has an explicit silent fallback:

```ts
if (returnValue) {
  refundAmount = (spec.funcResToNative('cancel_will', returnValue) as bigint).toString();
} else {
  // Fallback for older contract versions that don't return the balance.
  const will = await this.getWill(canonicalWillId, options);
  refundAmount = will.balance;
}
```

The fallback is undocumented in the public JSDoc and results in an extra
`getWill` RPC call that callers cannot predict. The same pattern exists in
`guardianTrigger`.

**6. `batch` returns `returnValue: unknown` per operation**

The `batch` path (~line 4095–4096) calls `spec.funcResToNative(method, result.returnValue)`
but types the result as `unknown` for each operation in `BatchOperationResults`.
Callers receive no decode help for batch results.

**7. Event topics and values are never decoded**

`mapEventRecord` (~line 1060) maps `topics: unknown[]` and `value: unknown`
with no `ScVal` decoding. Contract events carry typed `ScVal` topics and
data, but the SDK surfaces them as opaque `unknown`, requiring callers to
decode XDR themselves.

## Suggested acceptance criteria

- [ ] Add an `src/deserialization.ts` module exporting typed decode helpers
      for each contract return type: `decodeWillId`, `decodeRefundAmount`,
      `decodeGuardianTriggerResult`, `decodeReleaseResult`. Each helper
      should call `spec.funcResToNative`, validate the shape of the result, and
      return a typed SDK value — not `unknown` or a raw `ScVal`.
- [ ] Remove `returnValue: xdr.ScVal | undefined` from the public return type
      of `waitForTransaction`. Replace it with `returnValueNative: unknown`
      (decoded via `funcResToNative`) or remove it entirely from the public
      surface if no caller needs it. Mark the old field `@deprecated` for one
      minor version if removal must be phased.
- [ ] Remove `returnValue?: xdr.ScVal` from the `SimulationPreview` interface.
      Replace it with `returnValueNative?: unknown` decoded inside
      `simulateInvocation`. Keep the existing `error` / `simulationError`
      fields unchanged.
- [ ] Convert the ad-hoc `funcResToNative` + `as T` casts in `cancelWill`,
      `createWill`, `guardianTrigger`, and `batch` to calls to the
      corresponding helpers in `src/deserialization.ts`.
- [ ] Document the fallback behaviour of `cancelWill` and `guardianTrigger`
      in their public JSDoc: state explicitly when the extra `getWill` RPC
      call is made and why.
- [ ] Decode `ScVal` event topics to their native types inside `mapEventRecord`
      using `xdr.ScVal.fromXDR` / `scValToNative` from stellar-sdk, surfacing
      them as `topics: unknown[]` of decoded values rather than raw `ScVal`.
- [ ] Add unit tests covering:
  - `decodeWillId` with a valid `bigint ScVal` returns a `string`.
  - `decodeWillId` with a non-bigint `ScVal` throws `SoroWillError`.
  - `cancelWill` with no `returnValue` triggers the fallback and the
    JSDoc example in the test comment explains why.
  - `simulateInvocation` returns no `xdr.ScVal` on its public shape.

## Implementation notes

Centralised decode helper pattern for `src/deserialization.ts`:

```ts
export function decodeWillId(
  spec: ContractSpecLike,
  returnValue: ScVal,
): string {
  const native = spec.funcResToNative('create_will', returnValue);
  if (typeof native !== 'bigint') {
    throw new SoroWillError(
      `create_will: expected bigint will ID, received ${typeof native}. ` +
      'The deployed contract spec and this SDK version may have drifted apart.',
    );
  }
  return native.toString();
}

export function decodeRefundAmount(
  spec: ContractSpecLike,
  returnValue: ScVal,
): string {
  const native = spec.funcResToNative('cancel_will', returnValue);
  if (typeof native !== 'bigint') {
    throw new SoroWillError(
      `cancel_will: expected bigint refund amount, received ${typeof native}.`,
    );
  }
  return native.toString();
}
```

These replace the inline casts in `createWill` and `cancelWill` and make
the type expectations explicit and testable without a live contract.
