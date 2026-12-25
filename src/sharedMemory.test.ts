import { describe, expect, it } from 'vitest';
import { isSharedMemorySupported, SharedCounter, SharedLock, SharedMemoryRegion } from './sharedMemory';

describe('isSharedMemorySupported', () => {
  it('is true in this Node test environment', () => {
    expect(isSharedMemorySupported()).toBe(true);
  });
});

describe('SharedMemoryRegion', () => {
  it('allocates a shared region and supports load/store', () => {
    const region = SharedMemoryRegion.allocate(4);
    expect(region.length).toBe(4);
    expect(region.shared).toBe(true);
    region.store(0, 42);
    expect(region.load(0)).toBe(42);
  });

  it('wraps an existing buffer with from()', () => {
    const region = SharedMemoryRegion.allocate(2);
    region.store(0, 7);
    const wrapped = SharedMemoryRegion.from(region.buffer);
    expect(wrapped.load(0)).toBe(7);
  });

  it('add() atomically increments and returns the previous value', () => {
    const region = SharedMemoryRegion.allocate(1);
    region.store(0, 10);
    expect(region.add(0, 5)).toBe(10);
    expect(region.load(0)).toBe(15);
  });

  it('compareExchange only swaps when the cell matches expected', () => {
    const region = SharedMemoryRegion.allocate(1);
    region.store(0, 1);
    expect(region.compareExchange(0, 1, 2)).toBe(1);
    expect(region.load(0)).toBe(2);
    expect(region.compareExchange(0, 1, 3)).toBe(2);
    expect(region.load(0)).toBe(2);
  });
});

describe('SharedCounter', () => {
  it('increments and decrements the backing cell', () => {
    const region = SharedMemoryRegion.allocate(1);
    const counter = new SharedCounter(region);
    expect(counter.value).toBe(0);
    expect(counter.increment()).toBe(1);
    expect(counter.increment(4)).toBe(5);
    expect(counter.decrement(2)).toBe(3);
    expect(counter.value).toBe(3);
  });
});

describe('SharedLock', () => {
  it('tryLock acquires only when unlocked, and unlock releases it', () => {
    const region = SharedMemoryRegion.allocate(1);
    const lock = new SharedLock(region);
    expect(lock.tryLock()).toBe(true);
    expect(lock.tryLock()).toBe(false);
    lock.unlock();
    expect(lock.tryLock()).toBe(true);
  });

  it('unlock throws when called while not locked', () => {
    const region = SharedMemoryRegion.allocate(1);
    const lock = new SharedLock(region);
    expect(() => lock.unlock()).toThrow();
  });

  it('lockAsync polls until the lock is free', async () => {
    const region = SharedMemoryRegion.allocate(1);
    const lock = new SharedLock(region);
    lock.tryLock();
    const waiter = lock.lockAsync(1);
    await new Promise((r) => setTimeout(r, 5));
    lock.unlock();
    await waiter;
    expect(lock.tryLock()).toBe(false);
  });

  it('withLock runs fn while holding the lock and always releases it', async () => {
    const region = SharedMemoryRegion.allocate(1);
    const lock = new SharedLock(region);
    let heldDuringRun = false;
    await lock.withLock(() => {
      heldDuringRun = !lock.tryLock();
    });
    expect(heldDuringRun).toBe(true);
    expect(lock.tryLock()).toBe(true);
    lock.unlock();

    await expect(
      lock.withLock(() => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(lock.tryLock()).toBe(true);
  });
});
