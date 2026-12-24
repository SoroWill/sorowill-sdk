import { DEFAULT_CONTRACT_IDS } from './SoroWillClient';
import { SoroWillConfigError } from './errors';
import type { SoroWillNetwork } from './SoroWillClient';

export type SoroWillConfigInput = {
  network?: SoroWillNetwork;
  contractId?: string;
  rpcUrl?: string;
};

export type SoroWillConfig = Required<SoroWillConfigInput>;

export const DEFAULT_NETWORK: SoroWillNetwork = 'testnet';

const SUPPORTED_NETWORKS: readonly SoroWillNetwork[] = ['testnet', 'mainnet'];

export function getDefaultContractId(network: SoroWillNetwork): string {
  return DEFAULT_CONTRACT_IDS[network];
}

export function resolveSoroWillConfig(input: SoroWillConfigInput = {}): SoroWillConfig {
  const network = input.network ?? DEFAULT_NETWORK;
  return {
    network,
    contractId: input.contractId ?? getDefaultContractId(network),
    rpcUrl: input.rpcUrl ?? `https://rpc-${network}.stellar.org`,
  };
}

// ---------------------------------------------------------------------------
// Configuration management: loading, environment profiles and hot reload
// ---------------------------------------------------------------------------

/** Name of a deployment environment, e.g. `development` or `production`. */
export type SoroWillEnvironment = 'development' | 'staging' | 'production' | 'test' | (string & {});

/** A flat map of environment variables, such as `process.env`. */
export type EnvironmentVariables = Record<string, string | undefined>;

/**
 * Layered configuration: `base` applies everywhere, and the entry in
 * `environments` that matches the active environment is applied on top.
 */
export interface SoroWillConfigProfiles {
  base?: SoroWillConfigInput;
  environments?: Partial<Record<SoroWillEnvironment, SoroWillConfigInput>>;
}

export interface LoadSoroWillConfigOptions {
  /** Active environment. Defaults to {@link detectEnvironment} on `env`. */
  environment?: SoroWillEnvironment;
  /** Base and per-environment configuration. */
  profiles?: SoroWillConfigProfiles;
  /** Environment variables to read `SOROWILL_*` values from. */
  env?: EnvironmentVariables;
  /** Prefix for environment variables. Defaults to `SOROWILL_`. */
  envPrefix?: string;
  /** Explicit values that win over every other layer. */
  overrides?: SoroWillConfigInput;
}

export const DEFAULT_ENV_PREFIX = 'SOROWILL_';

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * Pick the active environment from `SOROWILL_ENV`, then `NODE_ENV`, falling
 * back to `development`.
 */
export function detectEnvironment(
  env: EnvironmentVariables = {},
  envPrefix: string = DEFAULT_ENV_PREFIX,
): SoroWillEnvironment {
  return nonEmpty(env[`${envPrefix}ENV`]) ?? nonEmpty(env.NODE_ENV) ?? 'development';
}

/**
 * Read `SOROWILL_NETWORK`, `SOROWILL_CONTRACT_ID` and `SOROWILL_RPC_URL`.
 * Unset and blank variables are ignored so they do not mask other layers.
 */
export function loadConfigFromEnv(
  env: EnvironmentVariables = {},
  envPrefix: string = DEFAULT_ENV_PREFIX,
): SoroWillConfigInput {
  const result: SoroWillConfigInput = {};
  const network = nonEmpty(env[`${envPrefix}NETWORK`]);
  const contractId = nonEmpty(env[`${envPrefix}CONTRACT_ID`]);
  const rpcUrl = nonEmpty(env[`${envPrefix}RPC_URL`]);
  if (network !== undefined) result.network = network as SoroWillNetwork;
  if (contractId !== undefined) result.contractId = contractId;
  if (rpcUrl !== undefined) result.rpcUrl = rpcUrl;
  return result;
}

/** Merge config layers left to right; `undefined` values never overwrite. */
export function mergeConfigInputs(
  ...layers: Array<SoroWillConfigInput | undefined>
): SoroWillConfigInput {
  const merged: SoroWillConfigInput = {};
  for (const layer of layers) {
    if (!layer) continue;
    if (layer.network !== undefined) merged.network = layer.network;
    if (layer.contractId !== undefined) merged.contractId = layer.contractId;
    if (layer.rpcUrl !== undefined) merged.rpcUrl = layer.rpcUrl;
  }
  return merged;
}

/**
 * Check that a resolved configuration is usable.
 *
 * @throws {SoroWillConfigError} on an unsupported network, a missing contract
 *   id, or an RPC URL that is not an absolute http(s) URL.
 */
export function validateSoroWillConfig(config: SoroWillConfig): SoroWillConfig {
  if (!SUPPORTED_NETWORKS.includes(config.network)) {
    throw new SoroWillConfigError(
      'network',
      `unsupported network "${String(config.network)}"; expected one of: ${SUPPORTED_NETWORKS.join(', ')}.`,
      config.network,
    );
  }
  if (typeof config.contractId !== 'string' || config.contractId.trim() === '') {
    throw new SoroWillConfigError('contractId', 'must be a non-empty string.');
  }
  let url: URL;
  try {
    url = new URL(config.rpcUrl);
  } catch {
    throw new SoroWillConfigError('rpcUrl', `"${config.rpcUrl}" is not a valid URL.`, config.rpcUrl);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new SoroWillConfigError('rpcUrl', `must use http or https, got "${url.protocol}".`, config.rpcUrl);
  }
  return config;
}

/**
 * Load a validated configuration from layered sources. Precedence, lowest
 * first: built-in defaults, `profiles.base`, the active environment's
 * profile, `SOROWILL_*` environment variables, then `overrides`.
 */
export function loadSoroWillConfig(options: LoadSoroWillConfigOptions = {}): SoroWillConfig {
  const envPrefix = options.envPrefix ?? DEFAULT_ENV_PREFIX;
  const env = options.env ?? {};
  const environment = options.environment ?? detectEnvironment(env, envPrefix);
  const input = mergeConfigInputs(
    options.profiles?.base,
    options.profiles?.environments?.[environment],
    loadConfigFromEnv(env, envPrefix),
    options.overrides,
  );
  return validateSoroWillConfig(resolveSoroWillConfig(input));
}

/** A source of configuration values; may be async (e.g. a remote fetch). */
export type ConfigSource = () => SoroWillConfigInput | Promise<SoroWillConfigInput>;

export type ConfigChangeListener = (next: SoroWillConfig, previous: SoroWillConfig) => void;
export type ConfigErrorListener = (error: unknown) => void;

export interface ConfigManagerOptions extends Omit<LoadSoroWillConfigOptions, 'overrides'> {
  /**
   * Extra sources read on every reload, applied in order after environment
   * variables. Use them to pull config from a file or remote endpoint.
   */
  sources?: ConfigSource[];
}

function sameConfig(a: SoroWillConfig, b: SoroWillConfig): boolean {
  return a.network === b.network && a.contractId === b.contractId && a.rpcUrl === b.rpcUrl;
}

/**
 * Holds the active SDK configuration and supports hot reload.
 *
 * The manager starts from the synchronous layers (profiles and environment
 * variables). Call {@link ConfigManager.reload} or {@link ConfigManager.watch}
 * to apply `sources`. A reload that fails, or produces an invalid config,
 * keeps the last good configuration and reports the error to `onError`
 * listeners, so a bad edit never takes a running client down.
 */
export class ConfigManager {
  private current: SoroWillConfig;
  private runtimeOverrides: SoroWillConfigInput = {};
  private lastSourced: SoroWillConfigInput[] = [];
  private readonly listeners = new Set<ConfigChangeListener>();
  private readonly errorListeners = new Set<ConfigErrorListener>();
  private readonly options: ConfigManagerOptions;
  private watchTimer: ReturnType<typeof setInterval> | undefined;
  private reloadInFlight: Promise<boolean> | undefined;

  constructor(options: ConfigManagerOptions = {}) {
    this.options = options;
    this.current = loadSoroWillConfig(options);
  }

  /** The active environment name. */
  get environment(): SoroWillEnvironment {
    return (
      this.options.environment ??
      detectEnvironment(this.options.env ?? {}, this.options.envPrefix ?? DEFAULT_ENV_PREFIX)
    );
  }

  /** A copy of the current configuration. */
  get(): SoroWillConfig {
    return { ...this.current };
  }

  /** Register a listener for configuration changes. Returns an unsubscribe function. */
  subscribe(listener: ConfigChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Register a listener for failed reloads. Returns an unsubscribe function. */
  onError(listener: ConfigErrorListener): () => void {
    this.errorListeners.add(listener);
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  /**
   * Apply runtime overrides on top of all other layers and notify listeners.
   *
   * @throws {SoroWillConfigError} if the result is invalid; the current
   *   configuration is left unchanged.
   */
  update(overrides: SoroWillConfigInput): SoroWillConfig {
    const nextOverrides = mergeConfigInputs(this.runtimeOverrides, overrides);
    const next = this.compute(this.lastSourced, nextOverrides);
    this.runtimeOverrides = nextOverrides;
    this.commit(next);
    return this.get();
  }

  /**
   * Re-read every layer, including async `sources`. Resolves `true` when the
   * configuration changed. Concurrent calls share one reload.
   */
  reload(): Promise<boolean> {
    if (!this.reloadInFlight) {
      this.reloadInFlight = this.doReload().finally(() => {
        this.reloadInFlight = undefined;
      });
    }
    return this.reloadInFlight;
  }

  /**
   * Poll sources every `intervalMs` and apply changes. Returns a function
   * that stops watching. Calling `watch` again replaces the previous timer.
   */
  watch(intervalMs: number): () => void {
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
      throw new SoroWillConfigError(
        'watchInterval',
        'must be a positive number of milliseconds.',
        intervalMs,
      );
    }
    this.unwatch();
    const timer = setInterval(() => {
      void this.reload();
    }, intervalMs);
    // Do not keep a Node.js process alive just to poll configuration.
    (timer as { unref?: () => void }).unref?.();
    this.watchTimer = timer;
    return () => this.unwatch();
  }

  /** Stop watching and drop all listeners. */
  dispose(): void {
    this.unwatch();
    this.listeners.clear();
    this.errorListeners.clear();
  }

  private unwatch(): void {
    if (this.watchTimer !== undefined) {
      clearInterval(this.watchTimer);
      this.watchTimer = undefined;
    }
  }

  private async doReload(): Promise<boolean> {
    try {
      const sourced: SoroWillConfigInput[] = [];
      for (const source of this.options.sources ?? []) {
        sourced.push(await source());
      }
      const next = this.compute(sourced, this.runtimeOverrides);
      this.lastSourced = sourced;
      return this.commit(next);
    } catch (error) {
      for (const listener of this.errorListeners) listener(error);
      return false;
    }
  }

  private compute(sourced: SoroWillConfigInput[], overrides: SoroWillConfigInput): SoroWillConfig {
    const { sources: _sources, ...loadOptions } = this.options;
    return loadSoroWillConfig({
      ...loadOptions,
      overrides: mergeConfigInputs(...sourced, overrides),
    });
  }

  private commit(next: SoroWillConfig): boolean {
    const previous = this.current;
    if (sameConfig(previous, next)) return false;
    this.current = next;
    for (const listener of this.listeners) listener({ ...next }, { ...previous });
    return true;
  }
}
