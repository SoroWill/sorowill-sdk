/**
 * Aspect-oriented programming for cross-cutting concerns (#851).
 *
 * An {@link Aspect} declares advice (`before`, `after`, `afterThrowing`) and an
 * optional pointcut selecting which methods it applies to. {@link weaveAspects}
 * returns a proxy of the target in which every matching method call runs the
 * advice of all matching aspects. Multiple aspects are supported: `before`
 * advice runs in registration order, `after`/`afterThrowing` in reverse
 * (innermost first), like nested wrappers.
 */

export interface JoinPoint {
  /** Name of the method being called. */
  method: string;
  args: unknown[];
  target: object;
}

export interface Aspect {
  name: string;
  /** Which methods this aspect applies to. Default: all. */
  pointcut?: string | RegExp | ((method: string) => boolean);
  before?(jp: JoinPoint): void;
  /** Receives the result; may return a replacement result. */
  after?(jp: JoinPoint, result: unknown): unknown;
  afterThrowing?(jp: JoinPoint, error: unknown): void;
}

/**
 * Strategy pattern support (#977).
 *
 * A {@link Strategy} encapsulates an interchangeable algorithm behind a
 * stable interface. {@link StrategyContext} selects a strategy at
 * construction time and allows switching it at runtime without changing the
 * calling code.
 */
export interface Strategy<TInput = unknown, TOutput = unknown> {
  /** Unique name identifying the strategy. */
  readonly name: string;
  /** Execute the encapsulated algorithm. */
  execute(input: TInput): TOutput;
}

/** Holds a selected strategy and allows switching it at runtime. */
export class StrategyContext<TInput = unknown, TOutput = unknown> {
  private strategy: Strategy<TInput, TOutput>;

  constructor(strategy: Strategy<TInput, TOutput>) {
    this.strategy = strategy;
  }

  /** Name of the currently selected strategy. */
  get current(): string {
    return this.strategy.name;
  }

  /** Switch to a different strategy at runtime. */
  setStrategy(strategy: Strategy<TInput, TOutput>): void {
    this.strategy = strategy;
  }

  /** Run the currently selected strategy. */
  execute(input: TInput): TOutput {
    return this.strategy.execute(input);
  }
}

/**
 * SDK plugin system (#980).
 *
 * A {@link Plugin} is a self-contained extension that can be loaded into a
 * {@link PluginManager}. The manager drives the plugin lifecycle
 * (`register` -> `initialize` -> `activate` -> `deactivate` -> `dispose`) and
 * exposes a {@link PluginCommunicationAPI} so plugins and the SDK can exchange
 * messages without direct coupling.
 */
export type PluginState = 'registered' | 'initialized' | 'active' | 'inactive' | 'disposed';

export interface PluginContext {
  /** The manager hosting this plugin. */
  manager: PluginManager;
  /** Communication API scoped to this plugin. */
  api: PluginCommunicationAPI;
  /** Arbitrary shared configuration passed at load time. */
  config?: Record<string, unknown>;
}

export interface Plugin {
  /** Unique name identifying the plugin. */
  readonly name: string;
  /** Optional semantic version. */
  readonly version?: string;
  /** Called once when the plugin is registered. */
  initialize?(context: PluginContext): void | Promise<void>;
  /** Called when the plugin becomes active. */
  activate?(context: PluginContext): void | Promise<void>;
  /** Called when the plugin is deactivated. */
  deactivate?(context: PluginContext): void | Promise<void>;
  /** Called once when the plugin is disposed and removed. */
  dispose?(context: PluginContext): void | Promise<void>;
}

export type PluginMessageHandler = (payload: unknown, from: string) => void;

export interface PluginCommunicationAPI {
  /** Send a message to all other plugins and SDK listeners. */
  send(topic: string, payload?: unknown): void;
  /** Subscribe to a topic; returns an unsubscribe function. */
  on(topic: string, handler: PluginMessageHandler): () => void;
  /** Subscribe to a topic for a single delivery. */
  once(topic: string, handler: PluginMessageHandler): () => void;
}

interface PluginRecord {
  plugin: Plugin;
  state: PluginState;
  context: PluginContext;
}

/**
 * Manages plugin loading, lifecycle transitions and inter-plugin messaging.
 */
export class PluginManager {
  private readonly records = new Map<string, PluginRecord>();
  private readonly listeners = new Map<string, Set<PluginMessageHandler>>();

  /** Register a plugin and run its `initialize` hook. */
  async register(plugin: Plugin, config?: Record<string, unknown>): Promise<void> {
    if (this.records.has(plugin.name)) {
      throw new Error(`Plugin "${plugin.name}" is already registered`);
    }
    const context: PluginContext = {
      manager: this,
      api: this.createApi(plugin.name),
      ...(config === undefined ? {} : { config }),
    };
    const record: PluginRecord = { plugin, state: 'registered', context };
    this.records.set(plugin.name, record);
    if (plugin.initialize) {
      await plugin.initialize(context);
    }
    record.state = 'initialized';
  }

  /** Activate a registered plugin. */
  async activate(name: string): Promise<void> {
    const record = this.require(name);
    if (record.state === 'active') return;
    if (record.state === 'disposed') {
      throw new Error(`Plugin "${name}" has been disposed`);
    }
    if (record.plugin.activate) {
      await record.plugin.activate(record.context);
    }
    record.state = 'active';
  }

  /** Deactivate an active plugin. */
  async deactivate(name: string): Promise<void> {
    const record = this.require(name);
    if (record.state !== 'active') return;
    if (record.plugin.deactivate) {
      await record.plugin.deactivate(record.context);
    }
    record.state = 'inactive';
  }

  /** Dispose a plugin, running its `dispose` hook and removing it. */
  async dispose(name: string): Promise<void> {
    const record = this.require(name);
    if (record.state === 'disposed') return;
    if (record.state === 'active') {
      await this.deactivate(name);
    }
    if (record.plugin.dispose) {
      await record.plugin.dispose(record.context);
    }
    record.state = 'disposed';
    this.records.delete(name);
  }

  /** Current lifecycle state of a plugin, or `undefined` if unknown. */
  getState(name: string): PluginState | undefined {
    return this.records.get(name)?.state;
  }

  /** Names of all currently registered plugins. */
  list(): string[] {
    return [...this.records.keys()];
  }

  /** Subscribe to a topic from the SDK side. */
  on(topic: string, handler: PluginMessageHandler): () => void {
    let set = this.listeners.get(topic);
    if (!set) {
      set = new Set();
      this.listeners.set(topic, set);
    }
    set.add(handler);
    return () => set!.delete(handler);
  }

  /** Broadcast a message to all listeners on a topic. */
  emit(topic: string, payload: unknown, from = 'sdk'): void {
    const set = this.listeners.get(topic);
    if (!set) return;
    for (const handler of [...set]) handler(payload, from);
  }

  private createApi(pluginName: string): PluginCommunicationAPI {
    return {
      send: (topic, payload) => this.emit(topic, payload, pluginName),
      on: (topic, handler) => this.on(topic, handler),
      once: (topic, handler) => {
        const off = this.on(topic, (payload, from) => {
          off();
          handler(payload, from);
        });
        return off;
      },
    };
  }

  private require(name: string): PluginRecord {
    const record = this.records.get(name);
    if (!record) throw new Error(`Plugin "${name}" is not registered`);
    return record;
  }
}

function matches(aspect: Aspect, method: string): boolean {
  const p = aspect.pointcut;
  if (p === undefined) return true;
  if (typeof p === 'string') return p === method;
  if (p instanceof RegExp) return p.test(method);
  return p(method);
}

const isThenable = (v: unknown): v is PromiseLike<unknown> =>
  v !== null && (typeof v === 'object' || typeof v === 'function') && typeof (v as { then?: unknown }).then === 'function';

/** Returns a proxy of `target` with `aspects` woven into its methods. */
export function weaveAspects<T extends object>(target: T, aspects: readonly Aspect[]): T {
  return new Proxy(target, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver) as unknown;
      if (typeof value !== 'function' || typeof prop === 'symbol') return value;
      const applicable = aspects.filter((a) => matches(a, prop));
      if (applicable.length === 0) return value;
      return function (...args: unknown[]) {
        const jp: JoinPoint = { method: prop, args, target: obj };
        for (const a of applicable) a.before?.(jp);
        const reversed = [...applicable].reverse();
        const onSuccess = (result: unknown): unknown => {
          let out = result;
          for (const a of reversed) if (a.after) out = a.after(jp, out);
          return out;
        };
        const onError = (error: unknown): never => {
          for (const a of reversed) a.afterThrowing?.(jp, error);
          throw error;
        };
        let result: unknown;
        try {
          result = (value as (...a: unknown[]) => unknown).apply(obj, args);
        } catch (error) {
          return onError(error);
        }
        return isThenable(result) ? Promise.resolve(result).then(onSuccess, onError) : onSuccess(result);
      };
    },
  });
}
