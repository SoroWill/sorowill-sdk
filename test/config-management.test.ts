import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConfigManager,
  detectEnvironment,
  loadConfigFromEnv,
  loadSoroWillConfig,
  mergeConfigInputs,
  validateSoroWillConfig,
} from '../src/config';
import type { SoroWillConfigInput, SoroWillConfigProfiles } from '../src/config';
import { DEFAULT_CONTRACT_IDS } from '../src/SoroWillClient';
import { SoroWillConfigError } from '../src/errors';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const profiles: SoroWillConfigProfiles = {
  base: { contractId: 'CBASE' },
  environments: {
    development: { network: 'testnet', rpcUrl: 'http://localhost:8000/soroban/rpc' },
    staging: { network: 'testnet', rpcUrl: 'https://staging-rpc.example.com' },
    production: { network: 'mainnet', contractId: 'CPROD', rpcUrl: 'https://rpc.example.com' },
  },
};

describe('detectEnvironment', () => {
  it('prefers SOROWILL_ENV over NODE_ENV', () => {
    expect(detectEnvironment({ SOROWILL_ENV: 'staging', NODE_ENV: 'production' })).toBe('staging');
  });

  it('falls back to NODE_ENV, then development', () => {
    expect(detectEnvironment({ NODE_ENV: 'production' })).toBe('production');
    expect(detectEnvironment({})).toBe('development');
    expect(detectEnvironment()).toBe('development');
  });

  it('ignores blank values and honours a custom prefix', () => {
    expect(detectEnvironment({ SOROWILL_ENV: '  ', NODE_ENV: 'test' })).toBe('test');
    expect(detectEnvironment({ APP_ENV: 'staging' }, 'APP_')).toBe('staging');
  });
});

describe('loadConfigFromEnv', () => {
  it('reads SOROWILL_* variables', () => {
    expect(
      loadConfigFromEnv({
        SOROWILL_NETWORK: 'mainnet',
        SOROWILL_CONTRACT_ID: ' CENV ',
        SOROWILL_RPC_URL: 'https://env.example.com',
      }),
    ).toEqual({ network: 'mainnet', contractId: 'CENV', rpcUrl: 'https://env.example.com' });
  });

  it('skips unset and blank variables', () => {
    expect(loadConfigFromEnv({ SOROWILL_NETWORK: '', SOROWILL_RPC_URL: undefined })).toEqual({});
    expect(loadConfigFromEnv()).toEqual({});
  });

  it('supports a custom prefix', () => {
    expect(loadConfigFromEnv({ MY_CONTRACT_ID: 'CX' }, 'MY_')).toEqual({ contractId: 'CX' });
  });
});

describe('mergeConfigInputs', () => {
  it('applies layers left to right without letting undefined overwrite', () => {
    expect(
      mergeConfigInputs(
        { network: 'testnet', contractId: 'A', rpcUrl: 'https://a' },
        undefined,
        { rpcUrl: 'https://b' } as SoroWillConfigInput,
        { contractId: undefined } as unknown as SoroWillConfigInput,
        { network: 'mainnet' },
      ),
    ).toEqual({ network: 'mainnet', contractId: 'A', rpcUrl: 'https://b' });
  });
});

describe('validateSoroWillConfig', () => {
  const valid = { network: 'testnet' as const, contractId: 'C1', rpcUrl: 'https://rpc.example.com' };

  it('accepts a valid config', () => {
    expect(validateSoroWillConfig(valid)).toEqual(valid);
    expect(() => validateSoroWillConfig({ ...valid, rpcUrl: 'http://localhost:8000' })).not.toThrow();
  });

  it('rejects an unsupported network', () => {
    expect(() =>
      validateSoroWillConfig({ ...valid, network: 'futurenet' as unknown as 'testnet' }),
    ).toThrow(SoroWillConfigError);
  });

  it('rejects an empty contract id', () => {
    expect(() => validateSoroWillConfig({ ...valid, contractId: '  ' })).toThrow(/contractId/);
  });

  it('rejects malformed and non-http RPC URLs', () => {
    expect(() => validateSoroWillConfig({ ...valid, rpcUrl: 'not a url' })).toThrow(/not a valid URL/);
    expect(() => validateSoroWillConfig({ ...valid, rpcUrl: 'ftp://rpc.example.com' })).toThrow(
      /http or https/,
    );
  });
});

describe('loadSoroWillConfig', () => {
  it('returns built-in defaults with no input', () => {
    expect(loadSoroWillConfig()).toEqual({
      network: 'testnet',
      contractId: DEFAULT_CONTRACT_IDS.testnet,
      rpcUrl: 'https://rpc-testnet.stellar.org',
    });
  });

  it('selects the profile for each environment', () => {
    expect(loadSoroWillConfig({ profiles, environment: 'development' })).toEqual({
      network: 'testnet',
      contractId: 'CBASE',
      rpcUrl: 'http://localhost:8000/soroban/rpc',
    });
    expect(loadSoroWillConfig({ profiles, environment: 'staging' }).rpcUrl).toBe(
      'https://staging-rpc.example.com',
    );
    expect(loadSoroWillConfig({ profiles, environment: 'production' })).toEqual({
      network: 'mainnet',
      contractId: 'CPROD',
      rpcUrl: 'https://rpc.example.com',
    });
  });

  it('detects the environment from env vars when none is given', () => {
    const config = loadSoroWillConfig({ profiles, env: { NODE_ENV: 'production' } });
    expect(config.network).toBe('mainnet');
  });

  it('uses only the base layer for an environment without a profile', () => {
    const config = loadSoroWillConfig({ profiles, environment: 'test' });
    expect(config).toEqual({
      network: 'testnet',
      contractId: 'CBASE',
      rpcUrl: 'https://rpc-testnet.stellar.org',
    });
  });

  it('applies precedence: base < environment < env vars < overrides', () => {
    const config = loadSoroWillConfig({
      profiles,
      environment: 'production',
      env: { SOROWILL_CONTRACT_ID: 'CENV', SOROWILL_RPC_URL: 'https://env.example.com' },
      overrides: { rpcUrl: 'https://override.example.com' },
    });
    expect(config).toEqual({
      network: 'mainnet',
      contractId: 'CENV',
      rpcUrl: 'https://override.example.com',
    });
  });

  it('throws SoroWillConfigError for an invalid env var', () => {
    expect(() => loadSoroWillConfig({ env: { SOROWILL_NETWORK: 'devnet' } })).toThrow(
      SoroWillConfigError,
    );
  });
});

describe('ConfigManager', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads the initial config synchronously and reports its environment', () => {
    const manager = new ConfigManager({ profiles, environment: 'staging' });
    expect(manager.environment).toBe('staging');
    expect(manager.get().rpcUrl).toBe('https://staging-rpc.example.com');
    expect(new ConfigManager({ env: { SOROWILL_ENV: 'production' } }).environment).toBe('production');
  });

  it('returns copies so callers cannot mutate internal state', () => {
    const manager = new ConfigManager();
    const config = manager.get();
    config.contractId = 'MUTATED';
    expect(manager.get().contractId).toBe(DEFAULT_CONTRACT_IDS.testnet);
  });

  it('throws on construction when the initial config is invalid', () => {
    expect(() => new ConfigManager({ env: { SOROWILL_RPC_URL: 'nope' } })).toThrow(SoroWillConfigError);
  });

  it('update() applies runtime overrides and notifies subscribers', () => {
    const manager = new ConfigManager({ profiles, environment: 'development' });
    const listener = vi.fn();
    manager.subscribe(listener);

    const next = manager.update({ rpcUrl: 'https://new.example.com' });

    expect(next.rpcUrl).toBe('https://new.example.com');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]?.[0].rpcUrl).toBe('https://new.example.com');
    expect(listener.mock.calls[0]?.[1].rpcUrl).toBe('http://localhost:8000/soroban/rpc');
  });

  it('update() does not notify when nothing changes', () => {
    const manager = new ConfigManager();
    const listener = vi.fn();
    manager.subscribe(listener);
    manager.update({ network: 'testnet' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('update() rejects invalid values and keeps the current config', () => {
    const manager = new ConfigManager();
    const before = manager.get();
    expect(() => manager.update({ rpcUrl: 'ftp://x' })).toThrow(SoroWillConfigError);
    expect(manager.get()).toEqual(before);
    // A later valid update is not polluted by the rejected one.
    expect(manager.update({ contractId: 'COK' }).rpcUrl).toBe(before.rpcUrl);
  });

  it('unsubscribe stops notifications', () => {
    const manager = new ConfigManager();
    const listener = vi.fn();
    const unsubscribe = manager.subscribe(listener);
    unsubscribe();
    manager.update({ contractId: 'CNEW' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('reload() applies async sources and reports whether anything changed', async () => {
    let remote: SoroWillConfigInput = { contractId: 'CREMOTE1' };
    const manager = new ConfigManager({ sources: [async () => remote] });
    const listener = vi.fn();
    manager.subscribe(listener);

    await expect(manager.reload()).resolves.toBe(true);
    expect(manager.get().contractId).toBe('CREMOTE1');

    await expect(manager.reload()).resolves.toBe(false);

    remote = { contractId: 'CREMOTE2' };
    await expect(manager.reload()).resolves.toBe(true);
    expect(manager.get().contractId).toBe('CREMOTE2');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('runtime overrides win over sources and survive reloads', async () => {
    const manager = new ConfigManager({ sources: [() => ({ contractId: 'CSOURCE', rpcUrl: 'https://s.example.com' })] });
    await manager.reload();
    manager.update({ rpcUrl: 'https://runtime.example.com' });
    expect(manager.get()).toMatchObject({ contractId: 'CSOURCE', rpcUrl: 'https://runtime.example.com' });
    await manager.reload();
    expect(manager.get()).toMatchObject({ contractId: 'CSOURCE', rpcUrl: 'https://runtime.example.com' });
  });

  it('keeps the last good config when a source throws or yields invalid values', async () => {
    let mode: 'ok' | 'throw' | 'invalid' = 'ok';
    const manager = new ConfigManager({
      sources: [
        () => {
          if (mode === 'throw') throw new Error('remote down');
          if (mode === 'invalid') return { network: 'devnet' as unknown as 'testnet' };
          return { contractId: 'CGOOD' };
        },
      ],
    });
    const onError = vi.fn();
    const unsubscribeError = manager.onError(onError);
    await manager.reload();

    mode = 'throw';
    await expect(manager.reload()).resolves.toBe(false);
    mode = 'invalid';
    await expect(manager.reload()).resolves.toBe(false);

    expect(manager.get().contractId).toBe('CGOOD');
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(onError.mock.calls[1]?.[0]).toBeInstanceOf(SoroWillConfigError);

    unsubscribeError();
    mode = 'throw';
    await manager.reload();
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('shares one reload between concurrent callers', async () => {
    const source = vi.fn(async () => ({ contractId: 'CONCE' }));
    const manager = new ConfigManager({ sources: [source] });
    const [a, b] = await Promise.all([manager.reload(), manager.reload()]);
    expect(a).toBe(true);
    expect(b).toBe(true);
    expect(source).toHaveBeenCalledTimes(1);
  });

  it('watch() hot-reloads on an interval until stopped', async () => {
    vi.useFakeTimers();
    let value = 'CW1';
    const manager = new ConfigManager({ sources: [() => ({ contractId: value })] });
    const listener = vi.fn();
    manager.subscribe(listener);

    const stop = manager.watch(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(manager.get().contractId).toBe('CW1');

    value = 'CW2';
    await vi.advanceTimersByTimeAsync(1000);
    expect(manager.get().contractId).toBe('CW2');
    expect(listener).toHaveBeenCalledTimes(2);

    stop();
    value = 'CW3';
    await vi.advanceTimersByTimeAsync(5000);
    expect(manager.get().contractId).toBe('CW2');
  });

  it('watch() replaces an earlier timer and validates the interval', async () => {
    vi.useFakeTimers();
    const source = vi.fn(() => ({}));
    const manager = new ConfigManager({ sources: [source] });
    manager.watch(1000);
    manager.watch(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(source).toHaveBeenCalledTimes(1);
    expect(() => manager.watch(0)).toThrow(SoroWillConfigError);
    expect(() => manager.watch(Number.NaN)).toThrow(SoroWillConfigError);
    manager.dispose();
  });

  it('dispose() stops watching and removes listeners', async () => {
    vi.useFakeTimers();
    let value = 'CD1';
    const manager = new ConfigManager({ sources: [() => ({ contractId: value })] });
    const listener = vi.fn();
    manager.subscribe(listener);
    manager.watch(500);
    manager.dispose();
    value = 'CD2';
    await vi.advanceTimersByTimeAsync(2000);
    expect(listener).not.toHaveBeenCalled();
    manager.update({ contractId: 'CD3' });
    expect(listener).not.toHaveBeenCalled();
  });
});


describe('public exports', () => {
  // Checked against the source text so this test does not depend on every
  // other module behind the package entry point loading.
  it('re-exports the configuration API from the package entry point', () => {
    const index = readFileSync(resolve(__dirname, '../src/index.ts'), 'utf8');
    const block = index.slice(index.indexOf('ConfigManager,'), index.indexOf("} from './config';"));
    for (const name of [
      'ConfigManager',
      'DEFAULT_ENV_PREFIX',
      'detectEnvironment',
      'loadConfigFromEnv',
      'loadSoroWillConfig',
      'mergeConfigInputs',
      'validateSoroWillConfig',
    ]) {
      expect(block).toContain(`${name},`);
    }
  });
});
