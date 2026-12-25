import { describe, expect, it, vi } from 'vitest';
import { LazyModuleError, LazyModuleRegistry } from './lazyModules';

describe('LazyModuleRegistry', () => {
  it('loads a module only once and caches it', async () => {
    const registry = new LazyModuleRegistry();
    const loader = vi.fn().mockResolvedValue({ value: 1 });
    registry.register('mod', loader);
    expect(registry.has('mod')).toBe(true);
    expect(registry.isLoaded('mod')).toBe(false);

    const a = await registry.load('mod');
    const b = await registry.load('mod');
    expect(a).toEqual({ value: 1 });
    expect(b).toBe(a);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(registry.isLoaded('mod')).toBe(true);
    expect(registry.stats()).toMatchObject({ registered: 1, loaded: 1, loads: 1, cacheHits: 1, failures: 0 });
  });

  it('deduplicates concurrent in-flight loads', async () => {
    const registry = new LazyModuleRegistry();
    let resolveLoad!: (v: unknown) => void;
    const loader = vi.fn(() => new Promise((resolve) => (resolveLoad = resolve)));
    registry.register('mod', loader);
    const p1 = registry.load('mod');
    const p2 = registry.load('mod');
    await Promise.resolve();
    await Promise.resolve();
    resolveLoad('done');
    await expect(p1).resolves.toBe('done');
    await expect(p2).resolves.toBe('done');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('rejects with LazyModuleError for an unregistered module', async () => {
    const registry = new LazyModuleRegistry();
    await expect(registry.load('nope')).rejects.toThrow(LazyModuleError);
  });

  it('does not cache a failed load, so the next call retries', async () => {
    const registry = new LazyModuleRegistry();
    const loader = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('ok');
    registry.register('mod', loader);
    await expect(registry.load('mod')).rejects.toThrow(LazyModuleError);
    expect(registry.stats().failures).toBe(1);
    await expect(registry.load('mod')).resolves.toBe('ok');
  });

  it('preload swallows failures and still populates the cache for successes', async () => {
    const registry = new LazyModuleRegistry();
    registry.register('ok', vi.fn().mockResolvedValue('v'));
    registry.register('bad', vi.fn().mockRejectedValue(new Error('x')));
    await registry.preload('ok', 'bad');
    expect(registry.isLoaded('ok')).toBe(true);
    expect(registry.isLoaded('bad')).toBe(false);
  });

  it('unload drops a cached module and register replaces/clears it', async () => {
    const registry = new LazyModuleRegistry();
    registry.register('mod', vi.fn().mockResolvedValue('v1'));
    await registry.load('mod');
    expect(registry.unload('mod')).toBe(true);
    expect(registry.unload('mod')).toBe(false);
    expect(registry.isLoaded('mod')).toBe(false);

    await registry.load('mod');
    registry.register('mod', vi.fn().mockResolvedValue('v2'));
    expect(registry.isLoaded('mod')).toBe(false);
    await expect(registry.load('mod')).resolves.toBe('v2');
  });
});
