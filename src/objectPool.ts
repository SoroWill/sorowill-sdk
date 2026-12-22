/**
 * Object pooling for performance (#853).
 *
 * {@link ObjectPool} reuses expensive objects (connections, encoders, buffers).
 * `acquire()` hands out an idle object, creates one while below `max`, or waits
 * until another holder calls `release()`. `stats()` exposes the numbers needed
 * to monitor the pool.
 */

export interface ObjectPoolOptions<T> {
  /** Creates a new pooled object. */
  create: () => T | Promise<T>;
  /** Resets an object before it is handed out again. */
  reset?: (item: T) => void | Promise<void>;
  /** Called when an object is permanently removed from the pool. */
  destroy?: (item: T) => void | Promise<void>;
  /** Maximum objects alive at once. Default 10. */
  max?: number;
  /** Objects created up front by `warmUp()`. Default 0. */
  min?: number;
}

export interface PoolStats {
  total: number;
  idle: number;
  inUse: number;
  waiting: number;
  /** Total number of successful `acquire()` calls. */
  acquired: number;
  /** Total number of objects created. */
  created: number;
}

export class PoolClosedError extends Error {
  constructor() {
    super('Pool is closed');
    this.name = 'PoolClosedError';
  }
}

export class ObjectPool<T extends object> {
  private readonly idle: T[] = [];
  private readonly inUse = new Set<T>();
  private readonly waiters: Array<{ resolve: (item: T) => void; reject: (e: unknown) => void }> = [];
  private max: number;
  private min: number;
  private pending = 0;
  private acquiredCount = 0;
  private createdCount = 0;
  private closed = false;

  constructor(private readonly options: ObjectPoolOptions<T>) {
    this.max = Math.max(1, options.max ?? 10);
    this.min = Math.min(this.max, Math.max(0, options.min ?? 0));
  }

  /** Creates objects until `min` are available. */
  async warmUp(): Promise<void> {
    while (this.size() < this.min) {
      await this.build('idle');
    }
  }

  async acquire(): Promise<T> {
    if (this.closed) throw new PoolClosedError();
    const item = this.idle.pop();
    if (item !== undefined) return this.handOut(item);
    if (this.size() < this.max) return this.build('use');
    return new Promise<T>((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  /** Returns an object to the pool. Releasing an unknown object is a no-op. */
  async release(item: T): Promise<void> {
    if (!this.inUse.delete(item)) return;
    if (this.closed) {
      await this.options.destroy?.(item);
      return;
    }
    await this.options.reset?.(item);
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter.resolve(this.handOut(item));
      return;
    }
    this.idle.push(item);
  }

  /** Runs `fn` with an acquired object and always releases it. */
  async use<R>(fn: (item: T) => R | Promise<R>): Promise<R> {
    const item = await this.acquire();
    try {
      return await fn(item);
    } finally {
      await this.release(item);
    }
  }

  /** Current maximum number of objects the pool may hold alive at once. */
  get maxSize(): number {
    return this.max;
  }

  /**
   * Changes the pool capacity (#951). Shrinking destroys idle objects beyond the
   * new limit (in-use objects are trimmed on release); growing immediately builds
   * objects for any waiting acquirers.
   */
  async resize(max: number): Promise<void> {
    if (!Number.isInteger(max) || max < 1) {
      throw new RangeError(`max must be a positive integer, received ${max}`);
    }
    if (this.closed) throw new PoolClosedError();
    this.max = max;
    this.min = Math.min(this.min, max);
    while (this.size() > this.max && this.idle.length > 0) {
      const item = this.idle.pop()!;
      await this.options.destroy?.(item);
    }
    while (this.waiters.length > 0 && this.size() < this.max) {
      const waiter = this.waiters.shift()!;
      try {
        waiter.resolve(await this.build('use'));
      } catch (error) {
        waiter.reject(error);
      }
    }
  }

  stats(): PoolStats {
    return {
      total: this.size(),
      idle: this.idle.length,
      inUse: this.inUse.size,
      waiting: this.waiters.length,
      acquired: this.acquiredCount,
      created: this.createdCount,
    };
  }

  /** Rejects waiters and destroys idle objects. In-use objects are destroyed on release. */
  async close(): Promise<void> {
    this.closed = true;
    for (const waiter of this.waiters.splice(0)) waiter.reject(new PoolClosedError());
    for (const item of this.idle.splice(0)) await this.options.destroy?.(item);
  }

  private size(): number {
    return this.idle.length + this.inUse.size + this.pending;
  }

  private handOut(item: T): T {
    this.inUse.add(item);
    this.acquiredCount++;
    return item;
  }

  /** Creates an object and files it as idle or in use before the pending slot is freed. */
  private async build(destination: 'idle' | 'use'): Promise<T> {
    this.pending++;
    try {
      const item = await this.options.create();
      this.createdCount++;
      if (destination === 'use') this.handOut(item);
      else this.idle.push(item);
      return item;
    } finally {
      this.pending--;
    }
  }
}
