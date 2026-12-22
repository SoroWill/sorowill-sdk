# Versioning Strategy

This document defines how `@sorowill/sdk` versions are numbered, what each
number means, and the process for shipping a release.

## Semantic Versioning

`@sorowill/sdk` follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).
The version in `package.json` is the single source of truth; the published
package, the generated API docs, and the `CHANGELOG.md` release headings all
derive from it.

`MAJOR.MINOR.PATCH` maps to:

- **MAJOR** — breaking changes to the public API or runtime requirements.
  While the SDK is below `1.0.0`, the `0.x` line treats breaking changes as
  minor bumps (see [Pre-1.0 semantics](#pre-10-semantics) below).
- **MINOR** — backward-compatible additions: new methods, options, exports,
  peer-dependency support, or new event fields.
- **PATCH** — backward-compatible fixes: bug fixes, performance improvements,
  documentation corrections, dependency patches.

### Pre-1.0 semantics

The SDK is currently in the `0.x` line. Under SemVer, `0.x.y` makes no
compatibility guarantees across minor versions. We adopt the stricter common
convention:

- `0.MINOR.PATCH` — **any** breaking change to a public interface, function
  signature, or runtime requirement bumps `MINOR`.
- `0.x.PATCH` — bug fixes and internal changes only. No public API change.
- `0.1.0` is the first stabilized API; `0.0.x` was the exploratory line
  documented in `MIGRATION.md`.

Consumers on `0.x` should pin `~0.x.y` (or exact versions) and read the
changelog before upgrading minors.

## Version surfaces

An SDK release has up to three independent version identifiers. Keeping them
distinct prevents confusion between "the SDK version" and "the contract
version".

| Identifier | Source | Meaning |
|---|---|---|
| SDK version | `package.json` → `version` | The published npm package version. Governs the public TypeScript API. |
| Contract spec fingerprint | `client.contractSpecVersion.fingerprint` | A 16-hex-char hash of the deployed Soroban contract's spec entries. Changes when the on-chain contract interface changes — independent of SDK releases. |
| Contract self-version | `client.contractSpecVersion.contractVersion` | The contract's own `version`/`binver`/`contract_version` metadata string, if embedded in the WASM. |

The SDK does **not** encode a minimum contract version at build time. Instead,
every contract call loads the deployed spec and checks it against
`SDK_REQUIRED_CONTRACT_METHODS` (`src/contractVersion.ts`). If the contract
is missing methods the SDK invokes, `contractSpecVersion.compatible` is `false`
and `missingMethods` lists the gaps; `getContractSpecVersion()` also logs a
`console.warn` once per distinct mismatch. Consumers can enforce a specific
contract build by passing `expectedContractVersion` to the client.

## API change documentation

Every public API change must be traceable to an SDK version:

1. **JSDoc `@since` tags** — new fields, methods, and enum variants carry
   `@since <version>` so consumers can tell which release introduced them.
2. **Change history tables** — modified public interfaces and enums in
   `src/types.ts` keep a `## Change history` table in their JSDoc listing
   each SDK version and what changed (see `CONTRIBUTING.md` →
   "Documenting type changes").
3. **`CHANGELOG.md`** — every user-visible change lands under `[Unreleased]`
   in the PR, then moves under a `## [x.y.z] - YYYY-MM-DD` heading at release.
   The changelog is the authoritative record of what shipped.
4. **`MIGRATION.md`** — every breaking change gets a versioned section with
   before/after examples and step-by-step upgrade instructions.

## Dependency and compatibility policy

- **`@stellar/stellar-sdk`** is the only runtime dependency. Its range is
  pinned with `^` and bumps are treated as potentially breaking for
  serialization: `test/sorowill-client-sdk.test.ts` snapshot tests lock the
  exact `ScVal`/XDR output of every state-changing method, so an encoding
  change fails CI before release.
- **Peer dependencies** (wallet adapters, React) are declared with wide
  `>=` or `^` ranges and are all optional via `peerDependenciesMeta`.
  Widening a peer range is a MINOR change; narrowing one is breaking.
- **Node.js `>=22`** is the minimum runtime. Raising it is a breaking change;
  lowering it requires verifying CI on the older runtime.
- **`sideEffects: false` and dual ESM/CJS output** are part of the published
  contract. `npm run check:exports` (attw) must pass before every release;
  changes to `exports` in `package.json` are breaking changes.

## Release process

Releases are cut from GitHub Releases, not from tags alone:

1. Merge all PRs for the release; confirm `CHANGELOG.md` `[Unreleased]`
   contains the full set of changes and has been moved under a
   `## [x.y.z] - YYYY-MM-DD` heading.
2. Bump `version` in `package.json` in a dedicated release PR (or amend it
   on the release branch).
3. For breaking changes: ensure `MIGRATION.md` has a section for the new
   version and affected types carry `@since` tags and Change history rows.
4. Publish a **GitHub Release** for the version tag.
5. `publish.yml` runs on the release event: typecheck → test → build →
   `npm publish --access public`. The `prepublishOnly` hook additionally
   re-runs typecheck and build for manual publishes.
6. After publish, verify `npm view @sorowill/sdk version` matches and the
   `exports` resolve (`npm run check:exports` against the published tarball).

Never publish two versions of the same number, and never republish an
existing version — npm treats it as immutable. If a release is bad, ship a
PATCH with the fix; do not overwrite.

## Deprecation policy

- Deprecated exports keep working for at least **two minor releases** or
  **six months**, whichever is longer, before removal.
- Deprecations are announced in `CHANGELOG.md` under `### Deprecated` and the
  JSDoc carries `@deprecated` with the removal version or date.
- Removing a deprecated export is a MAJOR (or pre-1.0: MINOR) change and
  requires a `MIGRATION.md` entry.

## What counts as breaking

Treat the following as breaking (MAJOR, or MINOR while `0.x`):

- Removing or renaming an export, method, option, or type.
- Changing a function signature, argument order, or return type.
- Narrowing an accepted input type (e.g. accepting fewer networks, removing an
  overload).
- Changing runtime requirements (Node version, required peer dependency).
- Changing `exports`/`main`/`module`/`types` resolution.
- Changing default behavior that consumers may depend on (e.g. cache TTLs,
  retry counts, timeout defaults) — when in doubt, document it as breaking.

The following are non-breaking (MINOR or PATCH):

- Adding optional parameters, options, fields, or exports.
- Adding enum variants (callers using exhaustive `switch` should still add a
  default; note new variants in the changelog).
- Internal refactors, performance work, and dependency patch bumps.
- Widening peer dependency ranges.

## Contract ↔ SDK versioning

The SDK and the on-chain contract version independently:

- A **contract upgrade** that adds methods is compatible with older SDKs;
  older SDKs simply don't call the new methods.
- A **contract upgrade** that removes or renames methods breaks older SDKs —
  `contractSpecVersion.compatible` becomes `false` and a warning is logged.
  Coordinate contract and SDK releases so consumers aren't stranded.
- An **SDK release** that starts calling new contract methods requires a
  contract that exports them; the required method list in
  `src/contractVersion.ts` must be updated in the same release and the
  changelog must state the minimum compatible contract build.
