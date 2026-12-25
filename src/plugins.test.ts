import { describe, expect, it, vi } from 'vitest';
import { PluginError, PluginRegistry, type SoroWillPlugin } from './plugins';

function makePlugin(overrides: Partial<SoroWillPlugin> = {}): SoroWillPlugin {
  return { name: 'p1', install: vi.fn(), ...overrides };
}

describe('PluginRegistry', () => {
  it('loads a plugin object and tracks it', async () => {
    const registry = new PluginRegistry();
    const plugin = makePlugin();
    await registry.load(plugin);
    expect(registry.has('p1')).toBe(true);
    expect(registry.get('p1')).toBe(plugin);
    expect(registry.list()).toEqual([plugin]);
    expect(plugin.install).toHaveBeenCalledWith(registry);
  });

  it('loads a plugin from an async factory', async () => {
    const registry = new PluginRegistry();
    const plugin = makePlugin({ name: 'async' });
    await registry.load(() => Promise.resolve(plugin));
    expect(registry.has('async')).toBe(true);
  });

  it('rejects plugins missing a name or install function', async () => {
    const registry = new PluginRegistry();
    await expect(registry.load(makePlugin({ name: '' }))).rejects.toThrow(PluginError);
    await expect(
      registry.load({ name: 'bad' } as unknown as SoroWillPlugin),
    ).rejects.toThrow(PluginError);
  });

  it('rejects loading the same plugin twice', async () => {
    const registry = new PluginRegistry();
    await registry.load(makePlugin());
    await expect(registry.load(makePlugin())).rejects.toThrow(PluginError);
  });

  it('enforces dependency ordering', async () => {
    const registry = new PluginRegistry();
    const dependent = makePlugin({ name: 'b', dependencies: ['a'] });
    await expect(registry.load(dependent)).rejects.toThrow(PluginError);
    await registry.load(makePlugin({ name: 'a' }));
    await registry.load(dependent);
    expect(registry.has('b')).toBe(true);
  });

  it('loadAll loads plugins in order', async () => {
    const registry = new PluginRegistry();
    const loaded = await registry.loadAll([makePlugin({ name: 'a' }), makePlugin({ name: 'b' })]);
    expect(loaded.map((p) => p.name)).toEqual(['a', 'b']);
  });

  it('provideService/getService share state between plugins', async () => {
    const registry = new PluginRegistry();
    registry.provideService('svc', 123);
    expect(registry.getService('svc')).toBe(123);
    expect(registry.getService('missing')).toBeUndefined();
  });

  it('unload calls uninstall, removes the plugin, and blocks while a dependent remains', async () => {
    const registry = new PluginRegistry();
    const uninstall = vi.fn();
    await registry.load(makePlugin({ name: 'a', uninstall }));
    await registry.load(makePlugin({ name: 'b', dependencies: ['a'] }));

    await expect(registry.unload('a')).rejects.toThrow(PluginError);
    expect(await registry.unload('b')).toBe(true);
    expect(await registry.unload('a')).toBe(true);
    expect(uninstall).toHaveBeenCalledWith(registry);
    expect(await registry.unload('a')).toBe(false);
  });
});
