import { describe, it, expect, vi } from 'vitest';
import { SoroWillEventEmitter } from '../src/lifecycleEvents';

describe('SoroWillEventEmitter', () => {
  it('dispatches events to listeners registered for the matching type', () => {
    const emitter = new SoroWillEventEmitter();
    const listener = vi.fn();
    emitter.on('disconnect', listener);
    emitter.emit({ type: 'disconnect' });
    expect(listener).toHaveBeenCalledWith({ type: 'disconnect' });
  });

  it('does not dispatch to listeners registered for a different type', () => {
    const emitter = new SoroWillEventEmitter();
    const listener = vi.fn();
    emitter.on('connect', listener);
    emitter.emit({ type: 'disconnect' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('dispatches every event to a "*" listener', () => {
    const emitter = new SoroWillEventEmitter();
    const listener = vi.fn();
    emitter.on('*', listener);
    emitter.emit({ type: 'disconnect' });
    emitter.emit({ type: 'init', network: 'testnet', contractId: 'C', readOnly: false });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('supports the (type, payload) emit overload', () => {
    const emitter = new SoroWillEventEmitter();
    const listener = vi.fn();
    emitter.on('error', listener);
    emitter.emit('error', { operation: 'connect', error: new Error('boom') });
    expect(listener).toHaveBeenCalledWith({
      type: 'error',
      operation: 'connect',
      error: new Error('boom'),
    });
  });

  it('removes a listener via the returned unsubscribe function', () => {
    const emitter = new SoroWillEventEmitter();
    const listener = vi.fn();
    const off = emitter.on('disconnect', listener);
    off();
    emitter.emit({ type: 'disconnect' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('removes a listener via off()', () => {
    const emitter = new SoroWillEventEmitter();
    const listener = vi.fn();
    emitter.on('disconnect', listener);
    emitter.off('disconnect', listener);
    emitter.emit({ type: 'disconnect' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('once() fires only on the first matching event', () => {
    const emitter = new SoroWillEventEmitter();
    const listener = vi.fn();
    emitter.once('disconnect', listener);
    emitter.emit({ type: 'disconnect' });
    emitter.emit({ type: 'disconnect' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('once() can be unsubscribed before it fires', () => {
    const emitter = new SoroWillEventEmitter();
    const listener = vi.fn();
    const off = emitter.once('disconnect', listener);
    off();
    emitter.emit({ type: 'disconnect' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('isolates a throwing listener so other listeners still run', () => {
    const emitter = new SoroWillEventEmitter();
    const throwing = vi.fn(() => {
      throw new Error('listener boom');
    });
    const other = vi.fn();
    const wildcard = vi.fn();
    emitter.on('disconnect', throwing);
    emitter.on('disconnect', other);
    emitter.on('*', wildcard);
    expect(() => emitter.emit({ type: 'disconnect' })).not.toThrow();
    expect(other).toHaveBeenCalledTimes(1);
    expect(wildcard).toHaveBeenCalledTimes(1);
  });

  it('does nothing when emitting with no registered listeners', () => {
    const emitter = new SoroWillEventEmitter();
    expect(() => emitter.emit({ type: 'disconnect' })).not.toThrow();
  });
});
