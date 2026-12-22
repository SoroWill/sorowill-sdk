export type {
  SignTransactionOptions,
  WalletAdapter,
  WalletAdapterError,
  WalletConnection,
  WalletSession,
} from '../wallet';
export {
  isFreighterInstallCheckError,
  isSignTransactionTimeoutError,
  isWalletNetworkMismatchError,
  isWalletSessionError,
  WalletSessionError,
} from '../wallet';

/**
 * Response returned by WalletConnect's signTransaction method.
 *
 * WalletConnect returns a `SignedTransaction` object rather than a raw
 * string, so callers must extract `envelope_xdr` before passing the result
 * to downstream serialization logic.
 */
export interface SignatureResponse {
  envelope_xdr: string;
  hash?: string;
}

/**
 * Type guard that validates an unknown value is a {@link SignatureResponse}.
 *
 * Guards against the SDK treating the WalletConnect object response as a
 * string, which previously caused a cast error during serialization.
 */
export function isSignatureResponse(value: unknown): value is SignatureResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  if (typeof candidate.envelope_xdr !== 'string') {
    return false;
  }

  if (candidate.hash !== undefined && typeof candidate.hash !== 'string') {
    return false;
  }

  return true;
}

/**
 * Normalizes a WalletConnect signTransaction response into the envelope XDR
 * string expected by the SDK's TransactionSigner.
 *
 * Accepts either a raw string (already an envelope XDR) or a
 * {@link SignatureResponse} object, extracting `envelope_xdr` from the
 * latter. Throws when the response shape is invalid.
 */
export function extractEnvelopeXdr(response: unknown): string {
  if (typeof response === 'string') {
    return response;
  }

  if (isSignatureResponse(response)) {
    return response.envelope_xdr;
  }

  throw new TypeError(
    'Invalid WalletConnect signTransaction response: expected a string or a SignatureResponse object with an envelope_xdr string',
  );
}

/**
 * Context passed through the SDK middleware pipeline for a single operation.
 */
export interface MiddlewareContext {
  /** Logical operation name, e.g. "signTransaction" or "connect". */
  operation: string;
  /** Request payload supplied to the operation. */
  request: unknown;
  /** Response payload produced by the operation (populated on the way out). */
  response?: unknown;
  /** Arbitrary metadata attached to the invocation. */
  metadata?: Record<string, unknown>;
}

/**
 * Middleware hook invoked around an SDK operation.
 *
 * `next` continues the chain and resolves with the operation's response.
 * Middleware may inspect or mutate `context.request` before calling `next`,
 * inspect or transform the resolved response, or throw/reject to propagate an
 * error through the chain.
 */
export type Middleware = (
  context: MiddlewareContext,
  next: () => Promise<unknown>,
) => Promise<unknown> | unknown;

/**
 * Executes a chain of middleware in registration order around `terminal`.
 *
 * Each middleware receives the shared context and a `next` function that
 * invokes the remaining middleware (and finally `terminal`). Errors thrown or
 * rejected by any middleware or by `terminal` propagate to the caller without
 * being swallowed.
 */
export async function runMiddlewareChain(
  middleware: readonly Middleware[],
  context: MiddlewareContext,
  terminal: (context: MiddlewareContext) => Promise<unknown> | unknown,
): Promise<unknown> {
  let index = -1;

  const dispatch = async (position: number): Promise<unknown> => {
    if (position <= index) {
      throw new Error('next() called multiple times in middleware chain');
    }
    index = position;

    const current = middleware[position];
    if (!current) {
      return terminal(context);
    }

    return current(context, () => dispatch(position + 1));
  };

  return dispatch(0);
}

/**
 * Lifecycle states a plugin moves through after registration.
 */
export type PluginState =
  | 'registered'
  | 'initialized'
  | 'active'
  | 'inactive'
  | 'disposed';

/**
 * Communication API exposed to a plugin for interacting with the SDK.
 *
 * Plugins use this surface to emit events, subscribe to SDK events, and
 * invoke registered SDK operations without reaching into internals.
 */
export interface PluginApi {
  /** Emits an event to all subscribers (SDK and other plugins). */
  emit(event: string, payload?: unknown): void;
  /** Subscribes to an event; returns an unsubscribe function. */
  on(event: string, listener: (payload: unknown) => void): () => void;
  /** Invokes a named SDK operation registered on the host. */
  invoke(operation: string, payload?: unknown): Promise<unknown>;
  /** Registers a named operation the host (or other plugins) can invoke. */
  registerOperation(
    operation: string,
    handler: (payload: unknown) => Promise<unknown> | unknown,
  ): () => void;
}

/**
 * Plugin contract implemented by SDK plugins.
 *
 * Lifecycle hooks are optional; when present they are awaited in order:
 * `onInit` -> `onActivate` -> `onDeactivate` -> `onDispose`.
 */
export interface SdkPlugin {
  /** Unique plugin identifier. */
  name: string;
  /** Optional semantic version string. */
  version?: string;
  /** Called once when the plugin is initialized. */
  onInit?(api: PluginApi): Promise<void> | void;
  /** Called when the plugin becomes active. */
  onActivate?(api: PluginApi): Promise<void> | void;
  /** Called when the plugin is deactivated. */
  onDeactivate?(api: PluginApi): Promise<void> | void;
  /** Called once when the plugin is disposed and removed. */
  onDispose?(api: PluginApi): Promise<void> | void;
}

/**
 * Manages plugin loading, lifecycle transitions, and the communication API.
 */
export class PluginManager {
  private readonly plugins = new Map<string, SdkPlugin>();
  private readonly states = new Map<string, PluginState>();
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();
  private readonly operations = new Map<
    string,
    (payload: unknown) => Promise<unknown> | unknown
  >();

  /**
   * Loads (registers) a plugin by name. Throws if a plugin with the same name
   * is already registered.
   */
  register(plugin: SdkPlugin): void {
    if (!plugin || typeof plugin.name !== 'string' || plugin.name.length === 0) {
      throw new TypeError('Plugin must provide a non-empty name');
    }
    if (this.plugins.has(plugin.name)) {
      throw new Error(`Plugin "${plugin.name}" is already registered`);
    }
    this.plugins.set(plugin.name, plugin);
    this.states.set(plugin.name, 'registered');
  }

  /** Returns the current lifecycle state of a plugin, if registered. */
  getState(name: string): PluginState | undefined {
    return this.states.get(name);
  }

  /** Returns the names of all registered plugins. */
  list(): string[] {
    return Array.from(this.plugins.keys());
  }

  /**
   * Initializes a registered plugin, invoking its `onInit` hook with the
   * plugin communication API.
   */
  async init(name: string): Promise<void> {
    const plugin = this.requirePlugin(name);
    const state = this.states.get(name);
    if (state !== 'registered') {
      throw new Error(
        `Cannot initialize plugin "${name}" from state "${state}"`,
      );
    }
    await plugin.onInit?.(this.createApi(name));
    this.states.set(name, 'initialized');
  }

  /** Activates an initialized or inactive plugin, invoking `onActivate`. */
  async activate(name: string): Promise<void> {
    const plugin = this.requirePlugin(name);
    const state = this.states.get(name);
    if (state !== 'initialized' && state !== 'inactive') {
      throw new Error(`Cannot activate plugin "${name}" from state "${state}"`);
    }
    await plugin.onActivate?.(this.createApi(name));
    this.states.set(name, 'active');
  }

  /** Deactivates an active plugin, invoking `onDeactivate`. */
  async deactivate(name: string): Promise<void> {
    const plugin = this.requirePlugin(name);
    const state = this.states.get(name);
    if (state !== 'active') {
      throw new Error(`Cannot deactivate plugin "${name}" from state "${state}"`);
    }
    await plugin.onDeactivate?.(this.createApi(name));
    this.states.set(name, 'inactive');
  }

  /**
   * Disposes a plugin, invoking `onDispose` and removing it from the manager.
   * Disposal is allowed from any non-disposed state.
   */
  async dispose(name: string): Promise<void> {
    const plugin = this.requirePlugin(name);
    const state = this.states.get(name);
    if (state === 'disposed') {
      throw new Error(`Plugin "${name}" is already disposed`);
    }
    await plugin.onDispose?.(this.createApi(name));
    this.states.set(name, 'disposed');
    this.plugins.delete(name);
  }

  /** Emits an event to all subscribers. */
  emit(event: string, payload?: unknown): void {
    const subscribers = this.listeners.get(event);
    if (!subscribers) {
      return;
    }
    for (const listener of Array.from(subscribers)) {
      listener(payload);
    }
  }

  /** Subscribes to an event; returns an unsubscribe function. */
  on(event: string, listener: (payload: unknown) => void): () => void {
    let subscribers = this.listeners.get(event);
    if (!subscribers) {
      subscribers = new Set();
      this.listeners.set(event, subscribers);
    }
    subscribers.add(listener);
    return () => {
      subscribers?.delete(listener);
    };
  }

  /** Registers a named operation invokable via the communication API. */
  registerOperation(
    operation: string,
    handler: (payload: unknown) => Promise<unknown> | unknown,
  ): () => void {
    if (this.operations.has(operation)) {
      throw new Error(`Operation "${operation}" is already registered`);
    }
    this.operations.set(operation, handler);
    return () => {
      this.operations.delete(operation);
    };
  }

  /** Invokes a registered operation by name. */
  async invoke(operation: string, payload?: unknown): Promise<unknown> {
    const handler = this.operations.get(operation);
    if (!handler) {
      throw new Error(`Operation "${operation}" is not registered`);
    }
    return handler(payload);
  }

  private requirePlugin(name: string): SdkPlugin {
    const plugin = this.plugins.get(name);
    if (!plugin) {
      throw new Error(`Plugin "${name}" is not registered`);
    }
    return plugin;
  }

  private createApi(_name: string): PluginApi {
    return {
      emit: (event, payload) => this.emit(event, payload),
      on: (event, listener) => this.on(event, listener),
      invoke: (operation, payload) => this.invoke(operation, payload),
      registerOperation: (operation, handler) =>
        this.registerOperation(operation, handler),
    };
  }
}
