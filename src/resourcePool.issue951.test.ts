/**
 * Tests for issue #951: resource pool management.
 * Covers pool creation, allocation by name, and demand-based rebalancing.
 */
import { describe, it, expect } from 'vitest';
import { PoolManager } from './resourcePool';

describe('#951 PoolManager', () => {
  it('creates named pools and rejects duplicate names', () => {
    const manager = new PoolManager({ totalCapacity: 4 });
    manager.createPool('rpc', { create: () => ({}), max: 2 });
    expect(() => manager.createPool('rpc', { create: () => ({}) })).toThrow(/already exists/);
    expect(manager.getPool('rpc')).toBeDefined();
  });

  it('allocates objects by pool name', async () => {
    const manager = new PoolManager({ totalCapacity: 4 });
    manager.createPool('encoder', { create: () => ({ kind: 'encoder' }), max: 2 });
    const item = await manager.acquire<{ kind: string }>('encoder');
    expect(item.kind).toBe('encoder');
    await manager.release('encoder', item);
    expect(manager.stats().encoder?.idle).toBe(1);
  });

  it('throws for unknown pools', async () => {
    const manager = new PoolManager();
    await expect(manager.acquire('missing')).rejects.toThrow(/Unknown pool/);
  });

  it('rebalances capacity toward the pool with more demand, within budget', async () => {
    const manager = new PoolManager({ totalCapacity: 6 });
    const busy = manager.createPool('busy', { create: () => ({}), max: 3 });
    manager.createPool('idle', { create: () => ({}), max: 3 });
    const held = [await busy.acquire(), await busy.acquire(), await busy.acquire()];

    const allocations = await manager.rebalance();
    expect(allocations.busy! + allocations.idle!).toBe(6);
    expect(allocations.busy!).toBeGreaterThan(allocations.idle!);
    expect(allocations.idle!).toBeGreaterThanOrEqual(1);

    for (const item of held) await busy.release(item);
  });

  it('shrinking a pool destroys idle objects beyond the new capacity', async () => {
    const destroyed: object[] = [];
    const manager = new PoolManager({ totalCapacity: 4 });
    const pool = manager.createPool('p', {
      create: () => ({}),
      destroy: (item) => { destroyed.push(item); },
      max: 3,
    });
    const items = [await pool.acquire(), await pool.acquire(), await pool.acquire()];
    for (const item of items) await pool.release(item);
    await pool.resize(1);
    expect(pool.stats().idle).toBe(1);
    expect(destroyed).toHaveLength(2);
  });
});
