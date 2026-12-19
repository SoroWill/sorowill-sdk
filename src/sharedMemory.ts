/**
 * Shared memory for multi-threaded operations (#858).
 *
 * Wraps `SharedArrayBuffer` + `Atomics` so workers can share counters and
 * locks. The `SharedArrayBuffer` can be posted to a worker with
 * `worker.postMessage(region.buffer)` and re-wrapped there with
 * `SharedMemoryRegion.from(buffer)`.
 *
 * `SharedArrayBuffer` is only available in cross-origin-isolated browser
 * contexts (and in Node.js). Where it is missing, {@link isSharedMemorySupported}
 * returns `false` and regions fall back to a plain `ArrayBuffer`, which still
 * works inside a single thread but cannot be shared.
 */

export function isSharedMemorySupported(): boolean {
  return typeof SharedArrayBuffer !== 'undefined' && typeof Atomics !== 'undefined';
}

/** A fixed-size region of 32-bit signed integers with atomic accessors. */
export class SharedMemoryRegion {
  readonly cells: Int32Array;

  private constructor(readonly buffer: ArrayBufferLike) {
    this.cells = new Int32Array(buffer);
  }

  /** Allocates a region of `length` 32-bit cells. */
  static allocate(length: number): SharedMemoryRegion {
    const bytes = length * Int32Array.BYTES_PER_ELEMENT;
    return new SharedMemoryRegion(isSharedMemorySupported() ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes));
  }

  /** Wraps an existing buffer (for example one received from the main thread). */
  static from(buffer: ArrayBufferLike): SharedMemoryRegion {
    return new SharedMemoryRegion(buffer);
  }

  get length(): number {
    return this.cells.length;
  }

  /** `true` when the underlying buffer can be shared with workers. */
  get shared(): boolean {
    return isSharedMemorySupported() && this.buffer instanceof SharedArrayBuffer;
  }

  load(index: number): number {
    return Atomics.load(this.cells, index);
  }

  store(index: number, value: number): number {
    return Atomics.store(this.cells, index, value);
  }

  /** Atomically adds `delta` and returns the previous value. */
  add(index: number, delta: number): number {
    return Atomics.add(this.cells, index, delta);
  }

  /** Stores `replacement` only if the cell equals `expected`; returns the previous value. */
  compareExchange(index: number, expected: number, replacement: number): number {
    return Atomics.compareExchange(this.cells, index, expected, replacement);
  }
}

/** Counter backed by one shared cell. */
export class SharedCounter {
  constructor(
    private readonly region: SharedMemoryRegion,
    private readonly index = 0,
  ) {}

  get value(): number {
    return this.region.load(this.index);
  }

  increment(by = 1): number {
    return this.region.add(this.index, by) + by;
  }

  decrement(by = 1): number {
    return this.increment(-by);
  }
}

const UNLOCKED = 0;
const LOCKED = 1;

/**
 * Mutex backed by one shared cell. `tryLock` never blocks. `lock` blocks the
 * calling thread with `Atomics.wait`, which is only permitted in workers;
 * on the main thread use `tryLock` or {@link SharedLock.lockAsync}.
 */
export class SharedLock {
  constructor(
    private readonly region: SharedMemoryRegion,
    private readonly index = 0,
  ) {}

  tryLock(): boolean {
    return this.region.compareExchange(this.index, UNLOCKED, LOCKED) === UNLOCKED;
  }

  lock(): void {
    while (!this.tryLock()) {
      Atomics.wait(this.region.cells, this.index, LOCKED);
    }
  }

  /** Non-blocking acquire: polls `tryLock`, yielding to the event loop between attempts. */
  async lockAsync(pollMs = 1): Promise<void> {
    while (!this.tryLock()) {
      await new Promise<void>((resolve) => setTimeout(resolve, pollMs));
    }
  }

  unlock(): void {
    if (this.region.compareExchange(this.index, LOCKED, UNLOCKED) !== LOCKED) {
      throw new Error('SharedLock.unlock() called while not locked');
    }
    Atomics.notify(this.region.cells, this.index, 1);
  }

  /** Runs `fn` while holding the lock (non-blocking acquire). */
  async withLock<T>(fn: () => T | Promise<T>): Promise<T> {
    await this.lockAsync();
    try {
      return await fn();
    } finally {
      this.unlock();
    }
  }
}
