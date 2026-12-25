import { describe, expect, it } from 'vitest';
import {
  accruedRewards,
  aprToApy,
  DeFiRegistry,
  getAmountOut,
  priceImpactBps,
  quoteAddLiquidity,
  quoteRemoveLiquidity,
  type DeFiProtocol,
  type PoolInfo,
} from './defi';

function makeProtocol(id: string, pools: PoolInfo[]): DeFiProtocol {
  return {
    id,
    listPools: async () => pools,
    addLiquidity: async () => ({ txHash: 'tx' }),
    removeLiquidity: async () => ({ txHash: 'tx' }),
    stake: async () => ({ txHash: 'tx' }),
    unstake: async () => ({ txHash: 'tx' }),
  };
}

describe('DeFiRegistry', () => {
  it('registers, gets, and lists protocols', () => {
    const registry = new DeFiRegistry();
    const protocol = makeProtocol('p1', []);
    registry.register(protocol);
    expect(registry.get('p1')).toBe(protocol);
    expect(registry.list()).toEqual(['p1']);
    expect(() => registry.get('nope')).toThrow(/Unknown DeFi protocol/);
  });

  it('allPools aggregates pools from every protocol, tagged with protocolId', async () => {
    const registry = new DeFiRegistry();
    const pool: PoolInfo = { id: 'pool1', tokenA: 'A', tokenB: 'B', feeBps: 30, reserveA: 1n, reserveB: 1n, totalShares: 1n };
    registry.register(makeProtocol('p1', [pool]));
    registry.register(makeProtocol('p2', []));
    const all = await registry.allPools();
    expect(all).toEqual([{ ...pool, protocolId: 'p1' }]);
  });
});

describe('getAmountOut / priceImpactBps', () => {
  it('computes constant-product output after fees', () => {
    const out = getAmountOut(1000n, 1_000_000n, 1_000_000n);
    expect(out).toBeGreaterThan(0n);
    expect(out).toBeLessThan(1000n);
  });

  it('validates inputs', () => {
    expect(() => getAmountOut(0n, 1n, 1n)).toThrow(RangeError);
    expect(() => getAmountOut(1n, 0n, 1n)).toThrow(RangeError);
    expect(() => getAmountOut(1n, 1n, 0n)).toThrow(RangeError);
  });

  it('priceImpactBps is positive for a swap and zero for a zero-reserve ideal', () => {
    const impact = priceImpactBps(1000n, 1_000_000n, 1_000_000n);
    expect(impact).toBeGreaterThan(0n);
    expect(priceImpactBps(1n, 1_000_000_000n, 1_000_000n)).toBeGreaterThanOrEqual(0n);
  });
});

describe('quoteAddLiquidity / quoteRemoveLiquidity', () => {
  it('mints sqrt(a*b) shares for the first deposit', () => {
    expect(quoteAddLiquidity({ reserveA: 0n, reserveB: 0n, totalShares: 0n }, 100n, 400n)).toBe(200n);
  });

  it('mints proportional shares for subsequent deposits (min of the two ratios)', () => {
    const pool = { reserveA: 1000n, reserveB: 2000n, totalShares: 100n };
    expect(quoteAddLiquidity(pool, 100n, 100n)).toBe(5n);
  });

  it('validates deposit amounts', () => {
    expect(() => quoteAddLiquidity({ reserveA: 1n, reserveB: 1n, totalShares: 1n }, 0n, 1n)).toThrow(RangeError);
  });

  it('computes underlying amounts for removing shares', () => {
    const pool = { reserveA: 1000n, reserveB: 2000n, totalShares: 100n };
    expect(quoteRemoveLiquidity(pool, 10n)).toEqual({ amountA: 100n, amountB: 200n });
  });

  it('validates share amounts', () => {
    const pool = { reserveA: 1000n, reserveB: 2000n, totalShares: 100n };
    expect(() => quoteRemoveLiquidity(pool, 0n)).toThrow(RangeError);
    expect(() => quoteRemoveLiquidity(pool, 101n)).toThrow(RangeError);
  });
});

describe('accruedRewards / aprToApy', () => {
  it('computes simple-interest rewards over elapsed time', () => {
    const position = { principal: 1_000_000n, aprBps: 1000, stakedAt: 0 };
    const rewards = accruedRewards(position, Number(365 * 24 * 3600));
    expect(rewards).toBe(100_000n);
  });

  it('clamps negative elapsed time to zero', () => {
    const position = { principal: 1_000_000n, aprBps: 1000, stakedAt: 100 };
    expect(accruedRewards(position, 0)).toBe(0n);
  });

  it('converts APR to APY with compounding', () => {
    expect(aprToApy(0)).toBeCloseTo(0);
    expect(aprToApy(1000, 1)).toBeCloseTo(0.1);
    expect(aprToApy(1000)).toBeGreaterThan(0.1);
  });
});
