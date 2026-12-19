/**
 * Lazy loading of heavy modules (#854).
 *
 * Register a loader per module (typically `() => import('./heavy')`). Nothing
 * is loaded until `load(name)` is called (on-demand loading), and the result
 * is cached so the loader runs once even when several callers ask at the same
 * time (caching loaded modules). A failed load is not cached, so the next
 * call retries.
 *
 * ```ts
 * const modules = new LazyModuleRegistry();
 * modules.register('charts', () => import('./visualization'));
 * const { barChart } = await modules.load<typeof import('./visualization')>('charts');
 * ```
 */

export type ModuleLoader<T> = () => Promise<T>;

export interface LazyModuleStats {
  registered: number;
  loaded: number;
  /** Calls to `load` answered from the cache or an in-flight load. */
  cacheHits: number;
  /** Times a loader function ran. */
  loads: number;
  failures: number;
}

export class LazyModuleError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LazyModuleError';
  }
}

export class LazyModuleRegistry {
  private readonly loaders = new Map<string, ModuleLoader<unknown>>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly cache = new Map<string, unknown>();
  private cacheHits = 0;
  private loadCount = 0;
  private failureCount = 0;

  /** Registers (or replaces) the loader for `name`. Replacing drops the cached module. */
  register<T>(name: string, loader: ModuleLoader<T>): this {
    this.loaders.set(name, loader);
    this.cache.delete(name);
    this.pending.delete(name);
    return this;
  }

  has(name: string): boolean {
    return this.loaders.has(name);
  }

  isLoaded(name: string): boolean {
    return this.cache.has(name);
  }

  /** Returns the module, running its loader the first time. */
  load<T = unknown>(name: string): Promise<T> {
    if (this.cache.has(name)) {
      this.cacheHits++;
      return Promise.resolve(this.cache.get(name) as T);
    }
    const inFlight = this.pending.get(name);
    if (inFlight) {
      this.cacheHits++;
      return inFlight as Promise<T>;
    }
    const loader = this.loaders.get(name);
    if (!loader) {
      return Promise.reject(new LazyModuleError(`No lazy module registered as "${name}"`));
    }
    this.loadCount++;
    const promise = Promise.resolve()
      .then(loader)
      .then(
        (module) => {
          this.cache.set(name, module);
          this.pending.delete(name);
          return module;
        },
        (cause: unknown) => {
          this.failureCount++;
          this.pending.delete(name);
          throw new LazyModuleError(`Failed to load module "${name}"`, { cause });
        },
      );
    this.pending.set(name, promise);
    return promise as Promise<T>;
  }

  /** Starts loading modules in the background; failures are swallowed and retried on the real `load`. */
  preload(...names: string[]): Promise<void> {
    return Promise.allSettled(names.map((n) => this.load(n))).then(() => undefined);
  }

  /** Drops a cached module so the next `load` runs the loader again. */
  unload(name: string): boolean {
    this.pending.delete(name);
    return this.cache.delete(name);
  }

  stats(): LazyModuleStats {
    return {
      registered: this.loaders.size,
      loaded: this.cache.size,
      cacheHits: this.cacheHits,
      loads: this.loadCount,
      failures: this.failureCount,
    };
  }
}
