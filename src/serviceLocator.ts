/**
 * Service locator (#850): a registry that SDK components use to look services
 * up by name, with lazy construction.
 *
 * A service is registered either as a ready value or as a factory. Factories
 * are invoked on first lookup (lazy loading) and their result is cached.
 */

export class ServiceNotFoundError extends Error {
  constructor(readonly serviceName: string) {
    super(`Service not found: ${serviceName}`);
    this.name = 'ServiceNotFoundError';
  }
}

type Entry =
  | { kind: 'value'; value: unknown }
  | { kind: 'lazy'; factory: (locator: ServiceLocator) => unknown; built: boolean; value?: unknown };

export class ServiceLocator {
  private readonly services = new Map<string, Entry>();

  /** Registers a ready-made service. Replaces an existing one with the same name. */
  register<T>(name: string, service: T): this {
    this.services.set(name, { kind: 'value', value: service });
    return this;
  }

  /** Registers a factory that runs on first lookup. */
  registerLazy<T>(name: string, factory: (locator: ServiceLocator) => T): this {
    this.services.set(name, { kind: 'lazy', factory, built: false });
    return this;
  }

  has(name: string): boolean {
    return this.services.has(name);
  }

  /** Returns the service, building it if lazy. Throws {@link ServiceNotFoundError}. */
  get<T = unknown>(name: string): T {
    const entry = this.services.get(name);
    if (!entry) throw new ServiceNotFoundError(name);
    if (entry.kind === 'value') return entry.value as T;
    if (!entry.built) {
      entry.value = entry.factory(this);
      entry.built = true;
    }
    return entry.value as T;
  }

  /** Like {@link get} but returns `undefined` instead of throwing. */
  tryGet<T = unknown>(name: string): T | undefined {
    return this.has(name) ? this.get<T>(name) : undefined;
  }

  /** `true` once a lazy service has been built (always `true` for plain values). */
  isInitialized(name: string): boolean {
    const entry = this.services.get(name);
    return entry !== undefined && (entry.kind === 'value' || entry.built);
  }

  unregister(name: string): boolean {
    return this.services.delete(name);
  }

  names(): string[] {
    return [...this.services.keys()];
  }
}
