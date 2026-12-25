import { describe, expect, it, vi } from 'vitest';
import { InvalidThrottleOptionError, SdkThrottle, ThrottleBackpressureError } from './throttle';

describe('SdkThrottle', () => {
  it('rejects invalid options', () => {
    expect(() => new SdkThrottle({ maxConcurrent: 0 })).toThrow(InvalidThrottleOptionError);
    expect(() => new SdkThrottle({ maxConcurrent: 1.5 })).toThrow(InvalidThrottleOptionError);
    expect(() => new SdkThrottle({ minIntervalMs: -1 })).toThrow(InvalidThrottleOptionError);
    expect(() => new SdkThrottle({ minIntervalMs: Infinity })).toThrow(InvalidThrottleOptionError);
    expect(() => new SdkThrottle({ maxPending: -1 })).toThrow(InvalidThrottleOptionError);
    expect(() => new SdkThrottle({ maxPending: 1.5 })).toThrow(InvalidThrottleOptionError);
  });

  it('runs tasks up to maxConcurrent and reports stats', async () => {
    const throttle = new SdkThrottle({ maxConcurrent: 2 });
    const result = await throttle.run('a', () => 42);
    expect(result).toBe(42);
    await Promise.resolve();
    const stats = throttle.stats();
    expect(stats.maxConcurrent).toBe(2);
    expect(stats.pending).toBe(0);
    expect(stats.isBackedUp).toBe(false);
  });

  it('propagates task rejection', async () => {
    const throttle = new SdkThrottle();
    await expect(throttle.run('a', () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
  });

  it('round-robins across keys and respects maxConcurrent', async () => {
    const throttle = new SdkThrottle({ maxConcurrent: 1 });
    const order: string[] = [];
    const makeTask = (key: string) => async () => {
      order.push(key);
      await new Promise((r) => setTimeout(r, 1));
      return key;
    };
    const results = await Promise.all([
      throttle.run('a', makeTask('a')),
      throttle.run('b', makeTask('b')),
      throttle.run('a', makeTask('a2')),
    ]);
    expect(results).toEqual(['a', 'b', 'a2']);
    expect(order[0]).toBe('a');
  });

  it('rejects with backpressure error when maxPending is exceeded', async () => {
    const onBackpressure = vi.fn();
    const throttle = new SdkThrottle({ maxConcurrent: 1, maxPending: 1, onBackpressure });
    const blocking = throttle.run('a', () => new Promise((r) => setTimeout(r, 20)));
    const queued = throttle.run('a', () => 1);
    await expect(throttle.run('a', () => 2)).rejects.toThrow(ThrottleBackpressureError);
    expect(onBackpressure).toHaveBeenCalledWith({ key: 'a', pending: 1, maxPending: 1 });
    await blocking;
    await queued;
  });

  it('enforces minIntervalMs between starts', async () => {
    let now = 0;
    const throttle = new SdkThrottle({ maxConcurrent: 1, minIntervalMs: 10, now: () => now });
    const starts: number[] = [];
    const p1 = throttle.run('a', () => {
      starts.push(now);
      return 'first';
    });
    await p1;
    now = 1;
    const p2 = throttle.run('a', () => {
      starts.push(now);
      return 'second';
    });
    now = 11;
    await p2;
    expect(starts).toEqual([0, 11]);
  });
});
