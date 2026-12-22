# Add SDK normalization

_Tracks [GitHub #935](https://github.com/SoroWill/sorowill-sdk/issues/935)._

## Description

Input values passed to SDK methods are not consistently normalized before
validation and use. String amounts and addresses may carry leading/trailing
whitespace that causes otherwise-valid values to be rejected. Stellar
addresses are stored and forwarded in whatever case the caller supplies rather
than canonical uppercase. Environment variable values are compared without
trimming. The two timeout fields on `RequestOptions` (`timeout` and
`timeoutMs`) are never resolved into one canonical value, leaving the
interpretation up to each call site. These gaps mean the SDK is more brittle
than it needs to be, surfacing confusing errors when the underlying value is
correct.

## Evidence

**1. No whitespace trimming on `amount`, `token`, or `willId` inputs**

`createWill` passes `params.amount` directly to `validateAmount`
(`src/SoroWillClient.ts` line ~2308), which rejects any value that does not
match `/^\d+$/`. A caller passing `" 1000000 "` (with spaces) receives
`SoroWillInvalidAmountError` even though a silent trim would recover the
intent. `params.token` is passed directly to `StrKey.isValidContract()` with
no trim (line ~2292). The same pattern applies to `topUp` and `fundWill`.

**2. `claimWill` accepts `bigint` while every other write method accepts `string`**

`claimWill(willId: bigint, ...)` (`src/SoroWillClient.ts` line ~3095) is the
only write method whose `willId` parameter type is `bigint`. All other write
methods — `checkIn`, `cancelWill`, `triggerWill`, `suspendWill`, `resumeWill`,
`topUp`, `fundWill`, `updateBeneficiaries`, `releaseInheritance`,
`guardianTrigger`, `migrateWill` — accept `string`. Because `claimWill` does
not normalize the input internally there is no place where the SDK could apply
the same `parseWillId` canonicalization that every other method uses, and
callers are forced to handle two different representations of the same concept.

**3. Stellar addresses are not uppercased before contract submission**

`hasDuplicateBeneficiaries` and `validateBeneficiaries` in `src/utils.ts`
(lines ~679–681) apply `.toUpperCase()` for deduplication, but
`toContractBeneficiaries` (`src/SoroWillClient.ts` line ~1000) forwards the
original mixed-case addresses to the contract without canonicalization.
Guardians are similarly forwarded as-is. The contract may treat mixed-case
addresses as distinct, causing duplicate-entry failures that a simple
uppercase normalization would prevent.

**4. `SoroWillClient.fromEnv` does not trim environment variable values**

`fromEnv` reads `process.env.SOROWILL_NETWORK` and compares it directly to
`'testnet'` and `'mainnet'` (`src/SoroWillClient.ts` lines ~2082–2083). An
env var set with trailing whitespace or a trailing newline (common in CI
tooling) causes an unhelpful failure even though the intent is clear.

**5. `config.ts` `resolveSoroWillConfig` applies no normalization**

`resolveSoroWillConfig` (`src/config.ts` lines ~18–24) is a public utility
that accepts `network`, `contractId`, and `rpcUrl` without trimming or
case-normalizing. By contrast, the constructor's `validateClientOptions`
validates all of these thoroughly. A caller using `resolveSoroWillConfig`
directly bypasses all normalization.

**6. `RequestOptions` has two timeout fields with no canonical resolution**

`RequestOptions` (`src/types.ts` lines ~655–656) exposes both
`timeout?: number` and `timeoutMs?: number`. Neither is marked deprecated,
and the SDK does not consolidate them into a single resolved value at call
entry. Different call sites may read one or the other, so setting the
"wrong" field is silently ignored.

## Suggested acceptance criteria

- [ ] Add `.trim()` before each call to `validateAmount`, `StrKey.isValidContract`,
      and `parseWillId` in `createWill`, `topUp`, `fundWill`, and `claimWill`.
      The trim must happen before validation so the normalized value is what
      gets used downstream.
- [ ] Change `claimWill`'s `willId` parameter type from `bigint` to
      `string | bigint`: accept either form, convert `bigint` to string with
      `.toString()`, then apply `parseWillId`. Document `bigint` as
      `@deprecated` in a minor release and remove it in the next major.
- [ ] Uppercase Stellar addresses in beneficiary and guardian lists before
      passing them to `toContractBeneficiaries` and to the `invoke` call, so
      the SDK always submits canonical addresses regardless of input case.
      `describeInvalidBeneficiaryAddress` in `src/utils.ts` already detects
      non-uppercase addresses — it should normalize rather than reject them.
- [ ] In `fromEnv`, call `.trim()` on all env-var string values before
      comparing or passing them to the constructor.
- [ ] In `resolveSoroWillConfig`, call `.trim()` on `network`, `contractId`,
      and `rpcUrl`, and lowercase `network` before returning.
- [ ] Resolve `RequestOptions` to a single timeout value at the top of the
      internal `rpc()` dispatcher: treat `timeoutMs` as canonical and fall back
      to `timeout` when `timeoutMs` is absent. Document `timeout` as
      `@deprecated` in favour of `timeoutMs`. Add a unit test that passes only
      `timeout` and confirms it is honoured.
- [ ] No existing test may be broken. `fromEnv.test.ts`,
      `address-validation.test.ts`, and `createWill` integration tests should
      all continue to pass.

## Implementation notes

The normalization helpers are intentionally thin:

```ts
// Internal utility — not exported
function normalizeAddress(raw: string): string {
  return raw.trim().toUpperCase();
}
```

Call them before the existing validation functions so validators see
already-clean values. Do not silently coerce values that are structurally
invalid (wrong length, wrong prefix) — only trim whitespace and normalize case.

For the `claimWill` signature change, the safest migration:

```ts
async claimWill(willId: string | bigint, options?: RequestOptions): Promise<...> {
  const canonicalId =
    typeof willId === 'bigint' ? willId : parseWillId(willId.trim());
  // ...
}
```

This keeps existing callers passing `bigint` working while encouraging
migration to the string form.
