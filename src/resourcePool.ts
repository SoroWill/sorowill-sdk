/**
 * Named resource pool management (#951).
 *
 * {@link PoolManager} owns a set of named {@link ObjectPool}s that share one
 * capacity budget. It creates pools, allocates objects by pool name, and
 * `rebalance()` redistributes the budget across pools in proportion to their
 * current demand (objects in use plus waiting acquirers).
 */
import { ObjectPool, type ObjectPoolOptions, type PoolStats } from './objectPool';

/** Default total capacity shared by all pools managed by a {@link PoolManager}. */
export const DEFAULT_POOL_MANAGER_CAPACITY = 20;

export interface PoolManagerOptions {
  /** Total objects the manager may allocate across all pools. Defaults to 20. */
  totalCapacity?: number;
}

export interface NamedPoolOptions<T extends object> extends Omit<ObjectPoolOptions<T>, 'max'> {
  /** Initial capacity for this pool. Defaults to an even share of the remaining budget. */
  max?: number;
}

export interface NamedPoolStats extends PoolStats {
  name: string;
  max: number;
}

export class PoolManager {
  readonly totalCapacity: number;
  private readonly pools = new Map<string, ObjectPool<object>>();

  constructor(options: PoolManagerOptions = {}) {
    const totalCapacity = options.totalCapacity ?? DEFAULT_POOL_MANAGER_CAPACITY;
    if (!Number.isInteger(totalCapacity) || totalCapacity < 1) {
      throw new RangeError(`totalCapacity must be a positive integer, received ${totalCapacity}`);
    }
    this.totalCapacity = totalCapacity;
  }

  /** Creates a named pool. Throws if the name is taken or no capacity can be reserved for it. */
  createPool<T extends object>(name: string, options: NamedPoolOptions<T>): ObjectPool<T> {
    if (this.pools.has(name)) {
      throw new Error(`Pool "${name}" already exists`);
    }
    if (this.pools.size >= this.totalCapacity) {
      throw new RangeError(
        `Cannot create pool "${name}": ${this.totalCapacity} pools already share the capacity budget`,
      );
    }
    const share = Math.max(1, Math.floor(this.totalCapacity / (this.pools.size + 1)));
    const pool = new ObjectPool<T>({ ...options, max: options.max ?? share });
    this.pools.set(name, pool as unknown as ObjectPool<object>);
    return pool;
  }

  getPool<T extends object>(name: string): ObjectPool<T> | undefined {
    return this.pools.get(name) as ObjectPool<T> | undefined;
  }

  /** Acquires an object from the named pool. */
  async acquire<T extends object>(name: string): Promise<T> {
    return this.requirePool<T>(name).acquire();
  }

  /** Returns an object to the named pool. */
  async release<T extends object>(name: string, item: T): Promise<void> {
    await this.requirePool<T>(name).release(item);
  }

  /** Closes and removes a named pool. */
  async removePool(name: string): Promise<void> {
    const pool = this.pools.get(name);
    if (!pool) return;
    this.pools.delete(name);
    await pool.close();
  }

  /**
   * Redistributes the shared capacity budget by demand (#951). Every pool keeps
   * at least one slot; the remainder is split in proportion to `inUse + waiting`,
   * with leftover slots going to the most demanding pools. Returns the new
   * allocation per pool name.
   */
  async rebalance(): Promise<Record<string, number>> {
    const entries = [...this.pools.entries()];
    const allocations: Record<string, number> = {};
    if (entries.length === 0) return allocations;

    const demand = entries.map(([, pool]) => {
      const stats = pool.stats();
      return stats.inUse + stats.waiting;
    });
    const totalDemand = demand.reduce((sum, d) => sum + d, 0);
    const spare = this.totalCapacity - entries.length;

    const assigned = entries.map((_, i) => {
      const proportional = totalDemand === 0 ? 0 : Math.floor((spare * demand[i]!) / totalDemand);
      return 1 + proportional;
    });
    let leftover = this.totalCapacity - assigned.reduce((sum, a) => sum + a, 0);
    const byDemand = entries.map((_, i) => i).sort((a, b) => demand[b]! - demand[a]! || a - b);
    for (let k = 0; leftover > 0 && byDemand.length > 0; k = (k + 1) % byDemand.length) {
      assigned[byDemand[k]!]! += 1;
      leftover--;
    }

    for (let i = 0; i < entries.length; i++) {
      const [name, pool] = entries[i]!;
      await pool.resize(assigned[i]!);
      allocations[name] = assigned[i]!;
    }
    return allocations;
  }

  /** Per-pool statistics, keyed by pool name. */
  stats(): Record<string, NamedPoolStats> {
    const result: Record<string, NamedPoolStats> = {};
    for (const [name, pool] of this.pools) {
      result[name] = { name, max: pool.maxSize, ...pool.stats() };
    }
    return result;
  }

  /** Closes every pool and empties the manager. */
  async close(): Promise<void> {
    const pools = [...this.pools.values()];
    this.pools.clear();
    await Promise.all(pools.map((pool) => pool.close()));
  }

  private requirePool<T extends object>(name: string): ObjectPool<T> {
    const pool = this.getPool<T>(name);
    if (!pool) throw new Error(`Unknown pool "${name}"`);
    return pool;
  }
}
