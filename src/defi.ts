/**
 * DeFi protocol integration (#871).
 *
 * - **Protocol integration**: {@link DeFiProtocol} is the adapter interface and
 *   {@link DeFiRegistry} holds the adapters an app uses.
 * - **Liquidity pools**: constant-product math ({@link getAmountOut},
 *   {@link quoteAddLiquidity}, {@link quoteRemoveLiquidity}).
 * - **Staking support**: {@link StakePosition} helpers for accrued rewards and
 *   APR/APY conversion.
 *
 * All amounts are `bigint` in smallest units, so no precision is lost. Math
 * here is for quoting and previews; the on-chain protocol remains the source
 * of truth for the executed amounts.
 */

export interface PoolReserves {
  reserveA: bigint;
  reserveB: bigint;
  /** Total LP tokens in circulation. */
  totalShares: bigint;
}

export interface PoolInfo extends PoolReserves {
  id: string;
  tokenA: string;
  tokenB: string;
  /** Swap fee in basis points (30 = 0.30%). */
  feeBps: number;
}

export interface DeFiProtocol {
  readonly id: string;
  listPools(): Promise<PoolInfo[]>;
  addLiquidity(poolId: string, amountA: bigint, amountB: bigint): Promise<{ txHash: string }>;
  removeLiquidity(poolId: string, shares: bigint): Promise<{ txHash: string }>;
  stake(asset: string, amount: bigint): Promise<{ txHash: string }>;
  unstake(asset: string, amount: bigint): Promise<{ txHash: string }>;
}

export class DeFiRegistry {
  private readonly protocols = new Map<string, DeFiProtocol>();

  register(protocol: DeFiProtocol): this {
    this.protocols.set(protocol.id, protocol);
    return this;
  }

  get(id: string): DeFiProtocol {
    const protocol = this.protocols.get(id);
    if (!protocol) throw new Error(`Unknown DeFi protocol: ${id}`);
    return protocol;
  }

  list(): string[] {
    return [...this.protocols.keys()];
  }

  /** Pools from every registered protocol, tagged with their protocol ID. */
  async allPools(): Promise<Array<PoolInfo & { protocolId: string }>> {
    const lists = await Promise.all([...this.protocols.values()].map(async (p) => (await p.listPools()).map((pool) => ({ ...pool, protocolId: p.id }))));
    return lists.flat();
  }
}

const BPS = 10_000n;

/** Output of a constant-product swap (`x * y = k`) after the pool fee. */
export function getAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps = 30): bigint {
  if (amountIn <= 0n) throw new RangeError('amountIn must be positive');
  if (reserveIn <= 0n || reserveOut <= 0n) throw new RangeError('Pool has no liquidity');
  const inAfterFee = amountIn * (BPS - BigInt(feeBps));
  return (inAfterFee * reserveOut) / (reserveIn * BPS + inAfterFee);
}

/** Price impact of a swap in basis points (relative to the pre-trade spot price). */
export function priceImpactBps(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps = 30): bigint {
  const out = getAmountOut(amountIn, reserveIn, reserveOut, feeBps);
  // spot output for the same input with no impact and no fee
  const ideal = (amountIn * reserveOut) / reserveIn;
  if (ideal === 0n) return 0n;
  return ((ideal - out) * BPS) / ideal;
}

function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** LP shares minted for a deposit. The first deposit mints `sqrt(a * b)`. */
export function quoteAddLiquidity(pool: PoolReserves, amountA: bigint, amountB: bigint): bigint {
  if (amountA <= 0n || amountB <= 0n) throw new RangeError('Deposit amounts must be positive');
  if (pool.totalShares === 0n) return isqrt(amountA * amountB);
  const a = (amountA * pool.totalShares) / pool.reserveA;
  const b = (amountB * pool.totalShares) / pool.reserveB;
  return a < b ? a : b;
}

/** Underlying amounts returned for burning `shares`. */
export function quoteRemoveLiquidity(pool: PoolReserves, shares: bigint): { amountA: bigint; amountB: bigint } {
  if (shares <= 0n || shares > pool.totalShares) throw new RangeError('Invalid share amount');
  return {
    amountA: (shares * pool.reserveA) / pool.totalShares,
    amountB: (shares * pool.reserveB) / pool.totalShares,
  };
}

export interface StakePosition {
  principal: bigint;
  /** Annual rate in basis points (500 = 5% APR, simple interest). */
  aprBps: number;
  /** Unix seconds when staking started. */
  stakedAt: number;
}

const SECONDS_PER_YEAR = 365n * 24n * 3600n;

/** Simple-interest rewards accrued at `nowSeconds`. */
export function accruedRewards(position: StakePosition, nowSeconds: number): bigint {
  const elapsed = BigInt(Math.max(0, Math.floor(nowSeconds - position.stakedAt)));
  return (position.principal * BigInt(position.aprBps) * elapsed) / (BPS * SECONDS_PER_YEAR);
}

/** Converts APR to APY for `compoundsPerYear` compounding periods (floating point; for display). */
export function aprToApy(aprBps: number, compoundsPerYear = 365): number {
  const r = aprBps / 10_000;
  return (1 + r / compoundsPerYear) ** compoundsPerYear - 1;
}
