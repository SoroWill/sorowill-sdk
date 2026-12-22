/**
 * SDK lifecycle events emitted by {@link SoroWillClient} (#786).
 *
 * Each event is a discriminated union member keyed by `type`, so listeners
 * registered for a specific type get precise payload typing while a `'*'`
 * listener receives every event as {@link SoroWillLifecycleEvent}.
 */
export type SoroWillLifecycleEvent =
  | {
      type: 'init';
      network: string;
      contractId: string;
      readOnly: boolean;
    }
  | {
      type: 'connect';
      publicKey: string;
      network: string;
      networkPassphrase: string;
      reconnect: boolean;
    }
  | {
      type: 'disconnect';
    }
  | {
      type: 'error';
      operation: string;
      error: unknown;
    };

type LifecycleEventType = SoroWillLifecycleEvent['type'];
type ListenerFor<T extends LifecycleEventType | '*'> = (
  event: T extends '*' ? SoroWillLifecycleEvent : Extract<SoroWillLifecycleEvent, { type: T }>,
) => void;

/**
 * A minimal, dependency-free event emitter for {@link SoroWillLifecycleEvent}s.
 *
 * Listeners registered for `'*'` receive every event; listeners registered
 * for a specific `type` receive only events of that type. A listener thrown
 * error is isolated per-listener so one bad listener cannot prevent the rest
 * from running.
 */
export class SoroWillEventEmitter {
  private readonly listeners = new Map<LifecycleEventType | '*', Set<(event: never) => void>>();

  /** Registers `listener` for `type` (or `'*'` for every event). Returns an unsubscribe function. */
  on<T extends LifecycleEventType | '*'>(type: T, listener: ListenerFor<T>): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener as (event: never) => void);
    return () => this.off(type, listener);
  }

  /** Removes a previously registered listener. */
  off<T extends LifecycleEventType | '*'>(type: T, listener: ListenerFor<T>): void {
    this.listeners.get(type)?.delete(listener as (event: never) => void);
  }

  /** Registers a listener that automatically unsubscribes after its first invocation. */
  once<T extends LifecycleEventType | '*'>(type: T, listener: ListenerFor<T>): () => void {
    const off = this.on(type, ((event: never) => {
      off();
      (listener as (event: never) => void)(event);
    }) as ListenerFor<T>);
    return off;
  }

  /** Dispatches `event` to every listener registered for its `type` and to every `'*'` listener. */
  emit(event: SoroWillLifecycleEvent): void;
  emit<T extends LifecycleEventType>(
    type: T,
    payload: Omit<Extract<SoroWillLifecycleEvent, { type: T }>, 'type'>,
  ): void;
  emit(
    typeOrEvent: LifecycleEventType | SoroWillLifecycleEvent,
    payload?: Record<string, unknown>,
  ): void {
    const event = (
      typeof typeOrEvent === 'string' ? { type: typeOrEvent, ...payload } : typeOrEvent
    ) as SoroWillLifecycleEvent;
    for (const listener of this.listeners.get(event.type) ?? []) {
      try {
        listener(event as never);
      } catch {
        // Isolated per-listener: one bad listener must not stop the rest.
      }
    }
    for (const listener of this.listeners.get('*') ?? []) {
      try {
        listener(event as never);
      } catch {
        // Isolated per-listener: one bad listener must not stop the rest.
      }
    }
  }
}
