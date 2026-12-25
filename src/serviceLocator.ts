/**
 * Service locator (#850): a registry that SDK components use to look services
 * up by name, with lazy construction.
 *
 * A service is registered either as a ready value ({@link registerInstance})
 * or as a factory ({@link register}). Factories are invoked on first lookup
 * (lazy loading) and their result is cached; a failed factory invocation is
 * not cached, so the next lookup retries it.
 */

export class ServiceNotRegisteredError extends Error {
  constructor(readonly serviceName: string) {
    super(`Service "${serviceName}" is not registered`);
    this.name = 'ServiceNotRegisteredError';
  }
}

// Back-compat alias for the previous name of this error class.
export { ServiceNotRegisteredError as ServiceNotFoundError };

type Key = string | symbol;

type Entry =
  | { kind: 'value'; value: unknown }
  | { kind: 'lazy'; factory: (locator: ServiceLocator) => unknown; built: boolean; value?: unknown };

export class ServiceLocator {
  private readonly services = new Map<Key, Entry>();

  /** Registers a ready-made service. Replaces an existing one with the same key. */
  registerInstance<T>(key: Key, service: T): this {
    this.services.set(key, { kind: 'value', value: service });
    return this;
  }

  /** Registers a factory that runs lazily on first lookup. Replaces an existing one with the same key. */
  register<T>(key: Key, factory: (locator: ServiceLocator) => T): this {
    this.services.set(key, { kind: 'lazy', factory, built: false });
    return this;
  }

  has(key: Key): boolean {
    return this.services.has(key);
  }

  /** Returns the service, building it if lazy. Throws {@link ServiceNotRegisteredError}. */
  resolve<T = unknown>(key: Key): T {
    const entry = this.services.get(key);
    if (!entry) throw new ServiceNotRegisteredError(String(key));
    if (entry.kind === 'value') return entry.value as T;
    if (!entry.built) {
      entry.value = entry.factory(this);
      entry.built = true;
    }
    return entry.value as T;
  }

  /** Alias for {@link resolve}. */
  get<T = unknown>(key: Key): T {
    return this.resolve<T>(key);
  }

  /** Like {@link resolve} but returns `undefined` instead of throwing. */
  tryGet<T = unknown>(key: Key): T | undefined {
    return this.has(key) ? this.resolve<T>(key) : undefined;
  }

  /** `true` once a lazy service has been built (always `true` for plain values). */
  isInitialized(key: Key): boolean {
    const entry = this.services.get(key);
    return entry !== undefined && (entry.kind === 'value' || entry.built);
  }

  unregister(key: Key): boolean {
    return this.services.delete(key);
  }

  /** Removes all registrations. */
  clear(): void {
    this.services.clear();
  }

  names(): Key[] {
    return [...this.services.keys()];
  }
}
