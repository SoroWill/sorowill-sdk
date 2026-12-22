export interface WillEvent {
  type: string;
  willId: string;
  payload?: unknown;
}

export type WillEventListener = (event: WillEvent) => void;
export type WillEventSubscription = (() => void) | { unsubscribe(): void };

export interface WillEventSource {
  subscribe(listener: WillEventListener): WillEventSubscription;
}

/**
 * A synchronous observer that manages subscribers and delivers notifications.
 *
 * Publishing uses a snapshot of the subscribers, so subscribers added or
 * removed while an event is being delivered do not affect the current event.
 */
export class Observer<TEvent> {
  private readonly listeners = new Set<{
    listener: (event: TEvent) => void;
  }>();

  /** Registers a listener and returns an idempotent subscription handle. */
  subscribe(listener: (event: TEvent) => void): WillEventSubscription {
    if (typeof listener !== 'function') {
      throw new TypeError('listener must be a function');
    }

    const entry = { listener };
    this.listeners.add(entry);
    let active = true;

    return {
      unsubscribe: () => {
        if (!active) return;
        active = false;
        this.listeners.delete(entry);
      },
    };
  }

  /** Removes a previously registered listener. */
  unsubscribe(listener: (event: TEvent) => void): void {
    for (const entry of [...this.listeners]) {
      if (entry.listener === listener) {
        this.listeners.delete(entry);
      }
    }
  }

  /** Alias for {@link subscribe}. */
  on(listener: (event: TEvent) => void): WillEventSubscription {
    return this.subscribe(listener);
  }

  /** Alias for {@link unsubscribe}. */
  off(listener: (event: TEvent) => void): void {
    this.unsubscribe(listener);
  }

  /** Alias for {@link subscribe}. */
  addListener(listener: (event: TEvent) => void): WillEventSubscription {
    return this.subscribe(listener);
  }

  /** Alias for {@link unsubscribe}. */
  removeListener(listener: (event: TEvent) => void): void {
    this.unsubscribe(listener);
  }

  /** Publishes an event to every currently registered listener. */
  publish(event: TEvent): void {
    const errors: unknown[] = [];

    for (const entry of [...this.listeners]) {
      try {
        entry.listener(event);
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length === 1) {
      throw errors[0];
    }
    if (errors.length > 1) {
      throw new AggregateError(errors, 'One or more event listeners failed');
    }
  }

  /** Alias for {@link publish}. */
  emit(event: TEvent): void {
    this.publish(event);
  }

  /** Alias for {@link publish}. */
  notify(event: TEvent): void {
    this.publish(event);
  }

  /** Removes all registered listeners. */
  clear(): void {
    this.listeners.clear();
  }

  /** Number of currently registered listeners. */
  get listenerCount(): number {
    return this.listeners.size;
  }
}

/** Concrete will-event observer suitable for {@link WillEventSource}. */
export class WillEventObserver extends Observer<WillEvent> implements WillEventSource {}

export {
  Observer as EventObserver,
  Observer as EventEmitter,
  Observer as EventBus,
};
export {
  WillEventObserver as WillEventEmitter,
  WillEventObserver as WillEventBus,
};

export function unsubscribeFromWillEvents(subscription: WillEventSubscription): void {
  if (typeof subscription === 'function') {
    subscription();
    return;
  }

  subscription.unsubscribe();
}
