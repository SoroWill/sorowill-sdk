/** A key used to register and retrieve a service. */
export type ServiceKey = string | symbol;

/** A function that creates a service on first lookup. */
export type ServiceFactory<T> = () => T;

/** Thrown when a service key has not been registered. */
export class ServiceNotRegisteredError extends Error {
  constructor(public readonly key: ServiceKey) {
    super(`Service "${String(key)}" is not registered`);
    this.name = 'ServiceNotRegisteredError';
  }
}

/**
 * Registry for services that are resolved by key.
 *
 * Factory-created services are instantiated lazily and cached after their
 * first successful lookup. Factory failures are not cached, so a later
 * lookup can retry construction.
 */
export class ServiceLocator {
  private readonly factories = new Map<ServiceKey, ServiceFactory<unknown>>();
  private readonly instances = new Map<ServiceKey, unknown>();

  /**
   * Register a factory for a service.
   *
   * Re-registering a key replaces any existing factory or cached instance.
   */
  register<T>(key: ServiceKey, factory: ServiceFactory<T>): this {
    this.factories.set(key, factory as ServiceFactory<unknown>);
    this.instances.delete(key);
    return this;
  }

  /** Register an already-created service instance. */
  registerInstance<T>(key: ServiceKey, instance: T): this {
    this.factories.delete(key);
    this.instances.set(key, instance);
    return this;
  }

  /** Resolve a service, creating it lazily when it was registered by factory. */
  resolve<T>(key: ServiceKey): T {
    if (this.instances.has(key)) {
      return this.instances.get(key) as T;
    }

    const factory = this.factories.get(key);
    if (factory === undefined) {
      throw new ServiceNotRegisteredError(key);
    }

    const instance = factory();
    this.instances.set(key, instance);
    return instance as T;
  }

  /** Alias for {@link resolve}. */
  get<T>(key: ServiceKey): T {
    return this.resolve<T>(key);
  }

  /** Whether a service has been registered by factory or instance. */
  has(key: ServiceKey): boolean {
    return this.factories.has(key) || this.instances.has(key);
  }

  /** Remove a registered service. Returns whether the key existed. */
  unregister(key: ServiceKey): boolean {
    const existed = this.has(key);
    this.factories.delete(key);
    this.instances.delete(key);
    return existed;
  }

  /** Remove all registered services. */
  clear(): void {
    this.factories.clear();
    this.instances.clear();
  }
}
