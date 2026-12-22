# Add SDK schema validation

_Tracks [GitHub #931](https://github.com/SoroWill/sorowill-sdk/issues/931)._

## Description

The SDK has a fully implemented composable schema validation library
(`src/validationSchema.ts`) that is never used. All parameter validation goes
through imperative assertion functions in `src/validation.ts`, called
individually per method with no shared pre-flight schema. The result is that
validation rules are fragmented: some params are validated before wallet
calls, some after, some only implicitly via contract rejection. The
`ContractSpecWrapper` in `src/contractSpec.ts` — which could anchor
schema validation to the contract's declared parameter types — is also never
imported anywhere.

## Evidence

**1. `src/validationSchema.ts` exists but is imported nowhere**

`src/validationSchema.ts` exports a fully functional composable schema DSL:
`StringSchema`, `NumberSchema`, `BooleanSchema`, `ArraySchema<T>`,
`ObjectSchema<S>`, `.refine()`, `.validate()` (non-throwing), `.parse()`
(throws `SchemaValidationError`), and an `schema` builder object.

The file's own JSDoc shows this intended usage:

```ts
const createWill = schema.object({
  owner: schema.string().matches(/^G[A-Z2-7]{55}$/),
  periodDays: schema.number().integer().min(1),
});
createWill.parse(input); // throws SchemaValidationError on failure
```

Searching the entire `src/` tree finds zero imports of `validationSchema`,
`SchemaValidationError`, or `schema` from that module. The infrastructure
exists but is completely disconnected from every public method.

**2. `ContractSpecWrapper` in `src/contractSpec.ts` is also never imported**

`src/contractSpec.ts` exports `ContractSpecWrapper` and `wrapContractSpec`,
intended for contract ABI introspection. Neither is imported in any `src/`
file. The `ContractSpecLike` type it references is defined as
`Record<string, unknown>` in `src/types.ts`, while the actual internal
`ContractSpecLike` in `SoroWillClient.ts` requires `funcArgsToScVals` and
`funcResToNative` — these two interfaces are inconsistent and neither is
connected to `ContractSpecWrapper`.

**3. No pre-flight schema validation guards any public method**

Validation before `invoke` / `_readOnce` is entirely ad-hoc:

- `createWill` (~line 2278): manually calls `assertValidBeneficiaryAddresses`,
  `hasDuplicateBeneficiaries`, `assertValidBeneficiaryPercentages`,
  `validateCheckinPeriodDays`, a manual relational guard for grace vs
  check-in period, `validateAmount`, then individual guardian checks in a
  `for` loop — all imperative, no schema.
- `checkIn`, `cancelWill`, `triggerWill`: only call `parseWillId` and
  `assertWalletNetwork`. No param-level schema is applied.
- `updateBeneficiaries`: calls `assertValidBeneficiaryAddresses` and
  `assertValidBeneficiaryPercentages` but does not reuse `createWill`'s
  duplicate-check or token-validation logic.

There is no code path where a params object is validated against a schema
before `funcArgsToScVals` is called.

**4. `SchemaValidationError` is not in the public error hierarchy**

`src/errors.ts` exports `SoroWillError`, `SoroWillConfigError`,
`BeneficiaryValidationError`, etc., but not `SchemaValidationError`.
Callers catching errors from public methods cannot handle
`SchemaValidationError` via `instanceof` from the SDK's main error types.

**5. `ContractSpecWrapper.getFunctions()` is structurally broken for real specs**

`ContractSpecWrapper.getFunctions()` checks for `specAny.functions` as an
array property. The actual stellar-sdk `Spec` instance exposes methods via
`spec.funcs()` (a function call), not a `.functions` property. This means
`ContractSpecWrapper` returns an empty object for any real `Spec` instance,
making it unusable for its intended purpose.

## Suggested acceptance criteria

- [ ] Wire `src/validationSchema.ts` into at least `createWill` and
      `updateBeneficiaries` by defining and exporting `CreateWillParamsSchema`
      and `UpdateBeneficiariesParamsSchema` as `ObjectSchema` instances in a
      new `src/schemas.ts` file, calling `.parse(params)` at the top of each
      public method before any other validation or wallet call.
- [ ] Re-export `SchemaValidationError` from `src/errors.ts` (or extend it
      to inherit from `SoroWillError`) so callers can catch schema errors via
      the SDK's standard error hierarchy.
- [ ] Fix `ContractSpecWrapper.getFunctions()` to call `spec.funcs()` when the
      spec is a stellar-sdk `Spec` instance. Add a duck-type check:
      if `typeof specAny.funcs === 'function'` use `specAny.funcs()`;
      otherwise fall back to `specAny.functions` for custom spec shapes.
- [ ] Align the `ContractSpecLike` type in `src/contractSpec.ts` with the
      internal interface in `SoroWillClient.ts` (which requires
      `funcArgsToScVals` and `funcResToNative`), or document explicitly which
      type is for introspection vs which is for encoding/decoding.
- [ ] Add unit tests covering:
  - `CreateWillParamsSchema.parse` with a missing `token` field throws
    `SchemaValidationError` with `path: 'token'`.
  - `CreateWillParamsSchema.parse` with `checkinPeriodDays: 1.5` throws
    `SchemaValidationError` with `path: 'checkinPeriodDays'`.
  - `createWill` called with an invalid params shape throws
    `SchemaValidationError` before any wallet call is made.
  - `ContractSpecWrapper.getFunctions()` returns a non-empty map when
    given a real stellar-sdk `Spec` instance.

## Implementation notes

Suggested `src/schemas.ts` structure:

```ts
import { schema } from './validationSchema.js';

export const BeneficiarySchema = schema.object({
  address: schema.string().matches(/^G[A-Z2-7]{55}$/),
  percentage: schema.number().min(0).max(100),
});

export const CreateWillParamsSchema = schema.object({
  token:              schema.string().matches(/^C[A-Z2-7]{55}$/),
  amount:             schema.number().min(0),
  checkinPeriodDays:  schema.number().integer().min(1),
  gracePeriodDays:    schema.number().integer().min(0),
  beneficiaries:      schema.array(BeneficiarySchema).minItems(1).maxItems(10),
  guardians:          schema.array(schema.string()).maxItems(5),
});
```

Usage at the top of `createWill`:

```ts
async createWill(params: CreateWillParams, options?: RequestOptions) {
  CreateWillParamsSchema.parse(params); // throws SchemaValidationError before wallet
  const beneficiaries = [...params.beneficiaries];
  assertValidBeneficiaryAddresses(beneficiaries); // existing guards remain
  // ...
}
```

This approach adds schema validation as a first-pass layer without
removing the existing imperative guards, so the two levels of validation
are complementary rather than duplicated.
