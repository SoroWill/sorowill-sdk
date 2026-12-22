/**
 * Plugin architecture for extending the SDK (#845).
 *
 * A plugin is an object with a unique `name` and an `install` function that
 * receives a {@link PluginHost}. Plugins are tracked by a {@link PluginRegistry}
 * which handles loading (from an object or an async loader), dependency order,
 * lookup and unloading.
 */

export interface PluginHost {
  /** Reads a value another plugin or the app exposed. */
  getService<T = unknown>(name: string): T | undefined;
  /** Exposes a value to other plugins. */
  provideService(name: string, value: unknown): void;
}

export interface SoroWillPlugin {
  /** Unique plugin name. */
  readonly name: string;
  readonly version?: string;
  /** Names of plugins that must already be installed. */
  readonly dependencies?: readonly string[];
  install(host: PluginHost): void | Promise<void>;
  /** Called when the plugin is unloaded. */
  uninstall?(host: PluginHost): void | Promise<void>;
}

export type PluginSource = SoroWillPlugin | (() => SoroWillPlugin | Promise<SoroWillPlugin>);

export class PluginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PluginError';
  }
}

export class PluginRegistry implements PluginHost {
  private readonly plugins = new Map<string, SoroWillPlugin>();
  private readonly services = new Map<string, unknown>();

  getService<T = unknown>(name: string): T | undefined {
    return this.services.get(name) as T | undefined;
  }

  provideService(name: string, value: unknown): void {
    this.services.set(name, value);
  }

  /** Loads and installs a plugin from an object or an (async) factory. */
  async load(source: PluginSource): Promise<SoroWillPlugin> {
    const plugin = typeof source === 'function' ? await source() : source;
    if (!plugin || typeof plugin.name !== 'string' || plugin.name === '') {
      throw new PluginError('Plugin must have a non-empty name');
    }
    if (typeof plugin.install !== 'function') {
      throw new PluginError(`Plugin "${plugin.name}" has no install function`);
    }
    if (this.plugins.has(plugin.name)) {
      throw new PluginError(`Plugin "${plugin.name}" is already loaded`);
    }
    for (const dep of plugin.dependencies ?? []) {
      if (!this.plugins.has(dep)) {
        throw new PluginError(`Plugin "${plugin.name}" requires "${dep}" to be loaded first`);
      }
    }
    await plugin.install(this);
    this.plugins.set(plugin.name, plugin);
    return plugin;
  }

  /** Loads several plugins in the given order. */
  async loadAll(sources: PluginSource[]): Promise<SoroWillPlugin[]> {
    const loaded: SoroWillPlugin[] = [];
    for (const source of sources) loaded.push(await this.load(source));
    return loaded;
  }

  /** Uninstalls a plugin. Fails while another loaded plugin depends on it. */
  async unload(name: string): Promise<boolean> {
    const plugin = this.plugins.get(name);
    if (!plugin) return false;
    for (const other of this.plugins.values()) {
      if (other.dependencies?.includes(name)) {
        throw new PluginError(`Cannot unload "${name}": "${other.name}" depends on it`);
      }
    }
    await plugin.uninstall?.(this);
    this.plugins.delete(name);
    return true;
  }

  has(name: string): boolean {
    return this.plugins.has(name);
  }

  get(name: string): SoroWillPlugin | undefined {
    return this.plugins.get(name);
  }

  /** Loaded plugins in load order. */
  list(): SoroWillPlugin[] {
    return [...this.plugins.values()];
  }
}
