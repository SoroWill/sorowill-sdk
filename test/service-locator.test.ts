import { describe, expect, it, vi } from 'vitest';

import {
  ServiceLocator,
  ServiceNotRegisteredError,
} from '../src/serviceLocator';

describe('ServiceLocator', () => {
  it('registers and resolves a service instance', () => {
    const locator = new ServiceLocator();
    const service = { name: 'wallet' };

    locator.registerInstance('wallet', service);

    expect(locator.resolve<typeof service>('wallet')).toBe(service);
    expect(locator.get<typeof service>('wallet')).toBe(service);
  });

  it('constructs a factory lazily and caches the result', () => {
    const locator = new ServiceLocator();
    const factory = vi.fn(() => ({ name: 'cache' }));

    locator.register('cache', factory);

    expect(factory).not.toHaveBeenCalled();
    const first = locator.resolve<{ name: string }>('cache');
    const second = locator.resolve<{ name: string }>('cache');

    expect(first).toBe(second);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed factory invocation', () => {
    const locator = new ServiceLocator();
    const factory = vi.fn()
      .mockImplementationOnce(() => {
        throw new Error('not ready');
      })
      .mockImplementationOnce(() => ({ name: 'ready' }));

    locator.register('retry', factory);

    expect(() => locator.resolve('retry')).toThrow('not ready');
    expect(locator.resolve<{ name: string }>('retry')).toEqual({ name: 'ready' });
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('throws a typed error for an unregistered key', () => {
    const locator = new ServiceLocator();

    expect(() => locator.resolve('missing')).toThrow(ServiceNotRegisteredError);
    expect(() => locator.resolve('missing')).toThrow(
      'Service "missing" is not registered',
    );
  });

  it('supports symbol keys and replaces registrations', () => {
    const locator = new ServiceLocator();
    const key = Symbol('service');

    locator.registerInstance(key, 'old');
    locator.register(key, () => 'new');

    expect(locator.has(key)).toBe(true);
    expect(locator.resolve<string>(key)).toBe('new');
    expect(locator.unregister(key)).toBe(true);
    expect(locator.has(key)).toBe(false);
    expect(locator.unregister(key)).toBe(false);
  });

  it('clears all registrations', () => {
    const locator = new ServiceLocator();
    locator.registerInstance('one', 1);
    locator.register('two', () => 2);

    locator.clear();

    expect(locator.has('one')).toBe(false);
    expect(locator.has('two')).toBe(false);
  });
});
