import { describe, expect, it, vi } from 'vitest';

import {
  Observer,
  WillEventObserver,
  unsubscribeFromWillEvents,
  type WillEvent,
} from '../src/events';

describe('observer/subscriber events', () => {
  it('publishes events to every subscriber', () => {
    const observer = new Observer<string>();
    const first = vi.fn();
    const second = vi.fn();

    observer.subscribe(first);
    observer.subscribe(second);
    observer.publish('created');

    expect(first).toHaveBeenCalledWith('created');
    expect(second).toHaveBeenCalledWith('created');
  });

  it('unsubscribes idempotently and supports direct removal', () => {
    const observer = new Observer<string>();
    const listener = vi.fn();
    const subscription = observer.subscribe(listener);

    expect(observer.listenerCount).toBe(1);
    unsubscribeFromWillEvents(subscription);
    unsubscribeFromWillEvents(subscription);
    expect(observer.listenerCount).toBe(0);

    observer.subscribe(listener);
    observer.unsubscribe(listener);
    expect(observer.listenerCount).toBe(0);
  });

  it('delivers will events and isolates listener failures', () => {
    const observer = new WillEventObserver();
    const failing = vi.fn(() => {
      throw new Error('listener failed');
    });
    const succeeding = vi.fn();
    const event: WillEvent = {
      type: 'will_created',
      willId: '42',
      payload: { owner: 'G...' },
    };

    observer.subscribe(failing);
    observer.subscribe(succeeding);

    expect(() => observer.publish(event)).toThrow('listener failed');
    expect(failing).toHaveBeenCalledWith(event);
    expect(succeeding).toHaveBeenCalledWith(event);
  });

  it('uses a snapshot of subscribers for each notification', () => {
    const observer = new Observer<string>();
    const later = vi.fn();
    const first = vi.fn(() => {
      observer.subscribe(later);
    });

    observer.subscribe(first);
    observer.publish('initial');
    expect(later).not.toHaveBeenCalled();

    observer.publish('second');
    expect(later).toHaveBeenCalledWith('second');
  });

  it('clears all subscriptions', () => {
    const observer = new Observer<number>();
    observer.subscribe(() => undefined);
    observer.subscribe(() => undefined);

    observer.clear();

    expect(observer.listenerCount).toBe(0);
  });
});
