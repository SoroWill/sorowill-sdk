# SoroWill SDK Compatibility, Polyfills, Build Optimization & Tracing

## Backwards Compatibility (`src/compat.ts`)
Legacy helper names (`createWillV1`, `getWillStatusLegacy`) emit one-time deprecation warnings pointing to their `SoroWillClient` replacements and target removal version (`2.0.0`).

## Polyfill Strategy (`src/polyfills.ts`)
`detectCapabilities()` inspects `fetch`, `crypto.randomUUID`, and `TextEncoder`, loading only missing polyfills to minimize bundle size.

## Build Optimization (`src/buildOpt.ts`)
`createBuildOptimizationConfig()` enables code splitting, tree shaking (`sideEffects: false`), and minification targeting `es2022`.

## Tracing Configuration (`src/tracing.ts`)
`configureTracing()` validates sample rates (`0..1`), exporter types (`console`, `otlp`, `noop`), and W3C `traceparent` context propagation.
