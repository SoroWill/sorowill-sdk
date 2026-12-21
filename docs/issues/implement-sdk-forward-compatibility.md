# Implement SDK forward compatibility

_Tracks [GitHub #912](https://github.com/SoroWill/sorowill-sdk/issues/912)._

## Description

The SDK detects contract/SDK version mismatches but takes no action on them.
Missing contract methods produce a `console.warn` and then proceed to fail
with an opaque RPC error. There is no mechanism to gate method calls on a
minimum contract version, to degrade gracefully when the contract returns an
unfamiliar shape, or to map renamed contract functions to current SDK calls.
`src/compat.ts` covers only deprecated SDK API aliases, not contract-level
forward compatibility.

## Evidence

**1. Missing methods are warned but not blocked**

`describeContractVersionMismatch` (`src/contractVersion.ts` ~line 177)
returns a warning string when the deployed contract spec is missing methods
the SDK invokes. `recordSpecVersion` in `SoroWillClient` (~line 5056) calls
`console.warn` with that string — once per distinct mismatch. Nothing
prevents the SDK from attempting the call. The call proceeds, hits the RPC
layer, and fails with an opaque Soroban error code rather than a typed SDK
error that names the missing method.

**2. `SDK_REQUIRED_CONTRACT_METHODS` is a hardcoded static list**

The list in `src/contractVersion.ts` (lines 8–21) enumerates 14 method
names manually:

```ts
export const SDK_REQUIRED_CONTRACT_METHODS: readonly string[] = [
  'cancel_will', 'check_in', 'create_will', 'emergency_checkin',
  'get_will', 'get_wills_by_beneficiary', 'get_wills_by_guardian',
  'get_wills_by_owner', 'guardian_trigger', 'migrate_will',
  'release_inheritance', 'top_up', 'trigger_will', 'update_beneficiaries',
];
```

This list must be maintained manually in sync with `SoroWillClient`'s
public methods. There is no build-time derivation and no test that verifies
the list matches the methods `SoroWillClient` actually calls.

**3. `compat.ts` has no contract-function aliases**

`src/compat.ts` contains two entries in `COMPAT_MAPPINGS` for deprecated
SDK method names (`createWillV1`, `getWillStatusLegacy`). There is no
equivalent mechanism for a renamed contract function — e.g. if a future
contract renames `cancel_will` to `close_will`, the SDK has no way to try
the new name first and fall back to the old one, or to surface a typed
`ContractMethodRenamedError` instead of an RPC failure.

**4. `expectedContractVersion` is passive**

Callers can pass `expectedContractVersion: '1.2.0'` to
`SoroWillClientOptions`. A mismatch emits `console.warn` only
(`recordSpecVersion`, ~line 5056–5063). There is no option to treat a
version mismatch as a hard error, no concept of a minimum acceptable version
(`minContractVersion`), and no way to configure version-specific behaviour
branches.

**5. `isRawWillShape` has no graceful degradation path for unknown fields**

`isRawWillShape` (`src/SoroWillClient.ts` ~line 776) validates that all
currently-required fields are present and typed correctly. If a future
contract removes or renames a required field (e.g. renames `last_checkin`
to `last_check_in`), `isRawWillShape` returns `false` and `mapWill` throws
`SoroWillError` with the message "unexpected shape while decoding a Will".
There is no structured field-mapping table that could absorb a rename, and
no mechanism that presents the actual received shape in the error.

**6. No handling for unknown XDR envelope types**

`feeBump.ts`, `multisig.ts`, and `txValidation.ts` only handle
`envelopeTypeTx` and `envelopeTypeTxFeeBump`, throwing a bare `Error` for
any other envelope type. Future Stellar protocol versions may introduce new
envelope types. The throws do not produce typed SDK errors, so callers
cannot distinguish "unsupported envelope type" from other failures.

## Suggested acceptance criteria

- [ ] Add a `throwOnMissingMethods?: boolean` option to
      `SoroWillClientOptions` (default `false` for backwards compatibility).
      When `true`, if `computeContractSpecVersion` reports `missingMethods`
      after the spec loads, throw a typed `ContractMethodMissingError` (a
      subclass of `SoroWillConfigError`) that names each missing method before
      any public method call is attempted.
- [ ] Add a `minContractVersion?: string` option to `SoroWillClientOptions`.
      After the spec loads, compare `specVersion.contractVersion` to
      `minContractVersion` using semver ordering. If the deployed contract
      version is below the minimum, throw `ContractVersionTooOldError`
      (a subclass of `SoroWillConfigError`) naming the required and actual
      versions.
- [ ] Add a `contractMethodAliases?: Record<string, string>` option to
      `SoroWillClientOptions`. When a method is absent from the contract spec,
      check the alias map before throwing. If an alias exists, attempt the
      aliased method name instead and emit a `console.warn` noting the
      alias was used.
- [ ] Update the `SoroWillError` thrown by `mapWill` when `isRawWillShape`
      returns `false` to include the actual received field names and types.
      Add a structured `receivedShape` property (string array of `key: type`
      pairs) to the error so callers and logging systems can inspect it
      without parsing the message string.
- [ ] Add a build-time or test-time assertion that
      `SDK_REQUIRED_CONTRACT_METHODS` matches the set of `invoke` and
      `_readOnce` call sites in `SoroWillClient.ts`. A unit test that
      compares the two sets and fails on any difference is sufficient.
- [ ] Convert the bare `throw new Error(...)` for unknown XDR envelope types
      in `feeBump.ts`, `multisig.ts`, and `txValidation.ts` to
      `throw new UnsupportedEnvelopeTypeError(type)` (a typed subclass of
      `SoroWillError`).
- [ ] Add unit tests covering:
  - Constructing a `SoroWillClient` with `throwOnMissingMethods: true` and
    a spec that omits `cancel_will` throws `ContractMethodMissingError`
    before any method is called.
  - `minContractVersion: '2.0.0'` with a contract reporting `'1.9.0'`
    throws `ContractVersionTooOldError`.
  - `mapWill` receiving a shape with `last_check_in` instead of
    `last_checkin` throws a `SoroWillError` whose `receivedShape` includes
    `'last_check_in: bigint'`.

## Implementation notes

New error types to add to `src/errors.ts`:

```ts
export class ContractMethodMissingError extends SoroWillConfigError {
  constructor(readonly missingMethods: string[]) {
    super(
      'contractId',
      `deployed contract is missing method(s) this SDK calls: ${missingMethods.join(', ')}`,
      missingMethods,
    );
    this.name = 'ContractMethodMissingError';
  }
}

export class ContractVersionTooOldError extends SoroWillConfigError {
  constructor(
    readonly required: string,
    readonly actual: string,
  ) {
    super(
      'minContractVersion',
      `contract version "${actual}" is below the required minimum "${required}"`,
      actual,
    );
    this.name = 'ContractVersionTooOldError';
  }
}
```

Integration point in `SoroWillClient.recordSpecVersion`:

```ts
private recordSpecVersion(spec: unknown, wasm?: Uint8Array): void {
  const version = computeContractSpecVersion(spec, wasm);
  this.specVersion = version;

  if (this.throwOnMissingMethods && version.missingMethods.length > 0) {
    throw new ContractMethodMissingError(version.missingMethods);
  }

  const warning = describeContractVersionMismatch(version, this.expectedContractVersion);
  if (warning !== null && !this.warnedSpecVersions.has(warning)) {
    this.warnedSpecVersions.add(warning);
    console.warn(warning);
  }
}
```
