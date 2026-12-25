import { describe, expect, it, vi } from 'vitest';
import {
  compareVersions,
  FederatedModuleRegistry,
  FederationError,
  parseVersion,
  versionSatisfies,
} from './federation';

describe('parseVersion / compareVersions', () => {
  it('parses a valid semver and rejects invalid ones', () => {
    expect(parseVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(() => parseVersion('1.2')).toThrow(FederationError);
  });

  it('compares versions numerically', () => {
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('2.0.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.2.3', '1.2.4')).toBeLessThan(0);
  });
});

describe('versionSatisfies', () => {
  it('handles *, exact, caret and tilde ranges', () => {
    expect(versionSatisfies('1.2.3', '*')).toBe(true);
    expect(versionSatisfies('1.2.3', '')).toBe(true);
    expect(versionSatisfies('1.2.3', '1.2.3')).toBe(true);
    expect(versionSatisfies('1.2.4', '1.2.3')).toBe(false);
    expect(versionSatisfies('1.5.0', '^1.2.3')).toBe(true);
    expect(versionSatisfies('2.0.0', '^1.2.3')).toBe(false);
    expect(versionSatisfies('1.2.9', '~1.2.3')).toBe(true);
    expect(versionSatisfies('1.3.0', '~1.2.3')).toBe(false);
  });
});

describe('FederatedModuleRegistry', () => {
  it('registers remotes and resolves the highest satisfying version', () => {
    const registry = new FederatedModuleRegistry();
    registry.register({ name: 'ext', version: '1.0.0', url: 'https://a/1.0.0.js' });
    registry.register({ name: 'ext', version: '1.5.0', url: 'https://a/1.5.0.js' });
    registry.register({ name: 'ext', version: '2.0.0', url: 'https://a/2.0.0.js' });
    expect(registry.versions('ext')).toEqual(['1.0.0', '1.5.0', '2.0.0']);
    expect(registry.resolve('ext', '^1.0.0')?.version).toBe('1.5.0');
    expect(registry.resolve('ext')?.version).toBe('2.0.0');
    expect(registry.resolve('unknown')).toBeUndefined();
  });

  it('rejects an invalid remote (bad version or missing url/load)', () => {
    const registry = new FederatedModuleRegistry();
    expect(() => registry.register({ name: 'x', version: 'bad' })).toThrow(FederationError);
    expect(() => registry.register({ name: 'x', version: '1.0.0' })).toThrow(FederationError);
  });

  it('loads a remote via its inline load() and caches the result', async () => {
    const registry = new FederatedModuleRegistry();
    const load = vi.fn().mockResolvedValue({ hello: 'world' });
    registry.register({ name: 'ext', version: '1.0.0', load });
    const a = await registry.load('ext');
    const b = await registry.load('ext');
    expect(a).toEqual({ hello: 'world' });
    expect(b).toBe(a);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('loads a remote via the url through a custom importer', async () => {
    const importer = vi.fn().mockResolvedValue({ loaded: true });
    const registry = new FederatedModuleRegistry(importer);
    registry.register({ name: 'ext', version: '1.0.0', url: 'https://cdn/ext.js' });
    await expect(registry.load('ext')).resolves.toEqual({ loaded: true });
    expect(importer).toHaveBeenCalledWith('https://cdn/ext.js');
  });

  it('rejects for an unknown remote or an unsatisfiable range', async () => {
    const registry = new FederatedModuleRegistry();
    await expect(registry.load('unknown')).rejects.toThrow(FederationError);
    registry.register({ name: 'ext', version: '1.0.0', url: 'x' });
    await expect(registry.load('ext', '^2.0.0')).rejects.toThrow(FederationError);
  });

  it('wraps a load failure and does not cache it, allowing a retry', async () => {
    const importer = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('ok');
    const registry = new FederatedModuleRegistry(importer);
    registry.register({ name: 'ext', version: '1.0.0', url: 'x' });
    await expect(registry.load('ext')).rejects.toThrow(FederationError);
    await expect(registry.load('ext')).resolves.toBe('ok');
  });
});
