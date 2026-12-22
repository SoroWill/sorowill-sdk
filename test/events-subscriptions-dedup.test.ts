import { describe, it, expect, vi } from 'vitest';
import {
  addEventListener,
  validateEventType,
  EventTypeError,
  unsubscribeFromWillEvents,
  trackWillEventSubscription,
  untrackWillEventSubscription,
  cleanupWillEventSubscriptions,
  getEventDeduplicationKey,
  EventDeduplicator,
  type WillEvent,
  type WillEventListener,
  type WillEventSource,
  type WillEventSubscription,
} from '../src/events';

function makeSource(): { source: WillEventSource; emit: (event: WillEvent) => void } {
  const listeners = new Set<WillEventListener>();
  return {
    source: {
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    emit: (event) => {
      for (const listener of listeners) listener(event);
    },
  };
}

describe('validateEventType', () => {
  it('returns the event type for every known type', () => {
    for (const type of ['willCreated', 'willUpdated', 'willClaimed', 'willCancelled', 'willExecuted']) {
      expect(validateEventType(type)).toBe(type);
    }
  });

  it('throws EventTypeError for an unknown type, listing the supported types', () => {
    const err = (() => {
      try {
        validateEventType('bogusEvent');
        return undefined;
      } catch (e) {
        return e as EventTypeError;
      }
    })();
    expect(err).toBeInstanceOf(EventTypeError);
    expect(err!.eventType).toBe('bogusEvent');
    expect(err!.message).toContain('willCreated');
  });
});

describe('addEventListener', () => {
  it('invokes the listener only for events matching the subscribed type', () => {
    const { source, emit } = makeSource();
    const listener = vi.fn();
    addEventListener('willCreated', listener, source);

    emit({ type: 'willCreated', willId: '1' });
    emit({ type: 'willUpdated', willId: '1' });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ type: 'willCreated', willId: '1' });
  });

  it('throws EventTypeError for an unknown event type before subscribing', () => {
    const { source } = makeSource();
    expect(() => addEventListener('bogus', vi.fn(), source)).toThrow(EventTypeError);
  });

  it('returns a subscription that can be unsubscribed', () => {
    const { source, emit } = makeSource();
    const listener = vi.fn();
    const subscription = addEventListener('willCreated', listener, source);
    unsubscribeFromWillEvents(subscription);
    emit({ type: 'willCreated', willId: '1' });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('unsubscribeFromWillEvents', () => {
  it('calls a function-style subscription', () => {
    const fn = vi.fn();
    unsubscribeFromWillEvents(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('calls unsubscribe() on an object-style subscription', () => {
    const unsubscribe = vi.fn();
    unsubscribeFromWillEvents({ unsubscribe });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe('subscription tracking (track/untrack/cleanup)', () => {
  it('cleans up every tracked subscription for an owner', () => {
    const owner = {};
    const sub1 = vi.fn() as unknown as WillEventSubscription;
    const sub2 = vi.fn() as unknown as WillEventSubscription;
    trackWillEventSubscription(owner, sub1);
    trackWillEventSubscription(owner, sub2);

    cleanupWillEventSubscriptions(owner);

    expect(sub1).toHaveBeenCalledTimes(1);
    expect(sub2).toHaveBeenCalledTimes(1);
  });

  it('does not call an untracked subscription on cleanup', () => {
    const owner = {};
    const sub1 = vi.fn() as unknown as WillEventSubscription;
    const sub2 = vi.fn() as unknown as WillEventSubscription;
    trackWillEventSubscription(owner, sub1);
    trackWillEventSubscription(owner, sub2);
    untrackWillEventSubscription(owner, sub1);

    cleanupWillEventSubscriptions(owner);

    expect(sub1).not.toHaveBeenCalled();
    expect(sub2).toHaveBeenCalledTimes(1);
  });

  it('is a no-op for an owner with no tracked subscriptions', () => {
    expect(() => cleanupWillEventSubscriptions({})).not.toThrow();
  });

  it('is safe to call cleanup twice', () => {
    const owner = {};
    const sub = vi.fn() as unknown as WillEventSubscription;
    trackWillEventSubscription(owner, sub);
    cleanupWillEventSubscriptions(owner);
    cleanupWillEventSubscriptions(owner);
    expect(sub).toHaveBeenCalledTimes(1);
  });

  it('untrack is a no-op for an owner that was never tracked', () => {
    expect(() => untrackWillEventSubscription({}, vi.fn() as unknown as WillEventSubscription)).not.toThrow();
  });

  it('returns the same subscription it was given', () => {
    const sub: WillEventSubscription = () => {};
    expect(trackWillEventSubscription({}, sub)).toBe(sub);
  });
});

describe('getEventDeduplicationKey', () => {
  it('prefers id when present', () => {
    expect(getEventDeduplicationKey({ id: 'e1', cursor: 'c1', txHash: 't1' })).toBe('id:e1');
  });

  it('falls back to cursor when id is absent', () => {
    expect(getEventDeduplicationKey({ cursor: 'c1', txHash: 't1' })).toBe('cursor:c1');
  });

  it('falls back to a composite txHash-based key when id and cursor are absent', () => {
    const key = getEventDeduplicationKey({
      txHash: 't1',
      ledger: 5,
      contractId: 'C1',
      type: 'willCreated',
      topics: ['a'],
      value: { x: 1 },
    });
    expect(key).toBe('tx:t1:5:C1:willCreated:["a"]:{"x":1}');
  });

  it('handles bigint values in topics/value without throwing', () => {
    const key = getEventDeduplicationKey({ txHash: 't1', value: { amount: 10n } });
    expect(key).toContain('"amount":"10"');
  });

  it('returns null when no identifying metadata is present', () => {
    expect(getEventDeduplicationKey({})).toBeNull();
    expect(getEventDeduplicationKey({ id: '', cursor: '', txHash: '' })).toBeNull();
  });

  it('treats a null txHash the same as an absent one', () => {
    expect(getEventDeduplicationKey({ txHash: null })).toBeNull();
  });
});

describe('EventDeduplicator', () => {
  it('delivers an event the first time and suppresses an exact duplicate', () => {
    const dedup = new EventDeduplicator();
    const event = { id: 'e1' };
    expect(dedup.shouldDeliver(event)).toBe(true);
    expect(dedup.shouldDeliver(event)).toBe(false);
  });

  it('has() reports whether an event was already seen without recording it', () => {
    const dedup = new EventDeduplicator();
    const event = { id: 'e1' };
    expect(dedup.has(event)).toBe(false);
    dedup.shouldDeliver(event);
    expect(dedup.has(event)).toBe(true);
  });

  it('always delivers events with no identifying metadata and never records them', () => {
    const dedup = new EventDeduplicator();
    expect(dedup.shouldDeliver({})).toBe(true);
    expect(dedup.shouldDeliver({})).toBe(true);
    expect(dedup.size).toBe(0);
  });

  it('tracks size and clear() resets it', () => {
    const dedup = new EventDeduplicator();
    dedup.shouldDeliver({ id: 'e1' });
    dedup.shouldDeliver({ id: 'e2' });
    expect(dedup.size).toBe(2);
    dedup.clear();
    expect(dedup.size).toBe(0);
  });

  it('evicts the oldest key (FIFO) once maxSize is exceeded', () => {
    const dedup = new EventDeduplicator({ maxSize: 2 });
    dedup.shouldDeliver({ id: 'e1' });
    dedup.shouldDeliver({ id: 'e2' });
    dedup.shouldDeliver({ id: 'e3' });
    expect(dedup.size).toBe(2);
    expect(dedup.has({ id: 'e1' })).toBe(false);
    expect(dedup.has({ id: 'e3' })).toBe(true);
  });

  it('throws RangeError for a non-positive-integer maxSize', () => {
    expect(() => new EventDeduplicator({ maxSize: 0 })).toThrow(RangeError);
    expect(() => new EventDeduplicator({ maxSize: -1 })).toThrow(RangeError);
    expect(() => new EventDeduplicator({ maxSize: 1.5 })).toThrow(RangeError);
  });
});
