/**
 * Dependency-injection container for SDK components (#849).
 *
 * Components are registered under a token (string or symbol) with a factory.
 * `resolve` builds the component, resolving its dependencies through the
 * container passed to the factory, and detects circular dependencies.
 */

export type Token<_T = unknown> = string | symbol;

export interface RegistrationOptions {
  /** `true` (default): build once and reuse. `false`: build on every resolve. */
  singleton?: boolean;
}

export type Factory<T> = (container: DIContainer) => T;

export class DIError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DIError';
  }
}

interface Registration {
  factory: Factory<unknown>;
  singleton: boolean;
  instance?: unknown;
  hasInstance: boolean;
}

export class DIContainer {
  private readonly registrations = new Map<Token, Registration>();
  private resolving: Token[] = [];

  constructor(private readonly parent?: DIContainer) {}

  /** Registers a factory for `token`. Replaces an earlier registration. */
  register<T>(token: Token<T>, factory: Factory<T>, options: RegistrationOptions = {}): this {
    this.registrations.set(token, {
      factory,
      singleton: options.singleton ?? true,
      hasInstance: false,
    });
    return this;
  }

  /** Registers an already-built value. */
  registerValue<T>(token: Token<T>, value: T): this {
    this.registrations.set(token, {
      factory: () => value,
      singleton: true,
      instance: value,
      hasInstance: true,
    });
    return this;
  }

  has(token: Token): boolean {
    return this.registrations.has(token) || (this.parent?.has(token) ?? false);
  }

  /** Resolves `token`, building it (and its dependencies) if needed. */
  resolve<T>(token: Token<T>): T {
    const registration = this.registrations.get(token);
    if (!registration) {
      if (this.parent) return this.parent.resolve(token);
      throw new DIError(`No registration for ${String(token)}`);
    }
    if (registration.singleton && registration.hasInstance) return registration.instance as T;
    if (this.resolving.includes(token)) {
      const cycle = [...this.resolving, token].map(String).join(' -> ');
      throw new DIError(`Circular dependency: ${cycle}`);
    }
    this.resolving.push(token);
    try {
      const instance = registration.factory(this);
      if (registration.singleton) {
        registration.instance = instance;
        registration.hasInstance = true;
      }
      return instance as T;
    } finally {
      this.resolving.pop();
    }
  }

  /** A child container that falls back to this one for unknown tokens. */
  createChild(): DIContainer {
    return new DIContainer(this);
  }
}
