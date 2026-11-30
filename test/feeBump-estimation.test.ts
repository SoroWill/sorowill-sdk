import { describe, it, expect, beforeEach } from 'vitest';
import { Account, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import {
  resolveFeeEstimationBounds,
  clampFeeToBounds,
  computeNetworkFeeLoad,
  estimateSmartFee,
  assertReasonableFeeBumpFee,
  ExorbitantFeeError,
  trackFailedFeeBumpSequence,
  isFeeBumpSequenceReused,
  resetFailedFeeBumpSequences,
  estimateBatchFee,
  computeTransactionCostBreakdown,
  BASE_FEE,
  DEFAULT_MIN_ESTIMATED_FEE,
  DEFAULT_MAX_ESTIMATED_FEE,
} from '../src/feeBump';
import { SoroWillError } from '../src/errors';
import type { SoroWillRpcServer } from '../src/SoroWillClient';

const SOURCE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

function buildTxXdr(opts: { fee?: string; opCount?: number } = {}): string {
  const account = new Account(SOURCE, '100');
  const builder = new TransactionBuilder(account, {
    fee: opts.fee ?? BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  });
  for (let i = 0; i < (opts.opCount ?? 1); i += 1) {
    builder.addOperation(Operation.manageData({ name: `k${i}`, value: 'v' }));
  }
  return builder.setTimeout(30).build().toXDR();
}

function makeFeeStats(p50: string, p90: string) {
  const bucket = {
    max: p90,
    min: '100',
    mode: p50,
    p10: p50,
    p20: p50,
    p30: p50,
    p40: p50,
    p50,
    p60: p90,
    p70: p90,
    p80: p90,
    p90,
    p95: p90,
    p99: p90,
    transactionCount: '10',
    ledgerCount: 5,
  };
  return {
    sorobanInclusionFee: bucket,
    inclusionFee: bucket,
    latestLedger: 1000,
  } as unknown as import('@stellar/stellar-sdk').rpc.Api.GetFeeStatsResponse;
}

function makeRpcServer(getFeeStats?: SoroWillRpcServer['getFeeStats']): SoroWillRpcServer {
  return {
    getContractWasmByContractId: () => Promise.reject(new Error('unused')),
    simulateTransaction: () => Promise.reject(new Error('unused')),
    getAccount: () => Promise.reject(new Error('unused')),
    prepareTransaction: () => Promise.reject(new Error('unused')),
    sendTransaction: () => Promise.reject(new Error('unused')),
    pollTransaction: () => Promise.reject(new Error('unused')),
    ...(getFeeStats ? { getFeeStats } : {}),
  };
}

describe('resolveFeeEstimationBounds', () => {
  it('defaults to the module default min/max when no bounds are given', () => {
    expect(resolveFeeEstimationBounds()).toEqual({
      minFee: BigInt(DEFAULT_MIN_ESTIMATED_FEE),
      maxFee: BigInt(DEFAULT_MAX_ESTIMATED_FEE),
    });
  });

  it('accepts explicit string, number, and bigint bounds', () => {
    expect(resolveFeeEstimationBounds({ minFee: '100', maxFee: 500 })).toEqual({
      minFee: 100n,
      maxFee: 500n,
    });
    expect(resolveFeeEstimationBounds({ minFee: 10n, maxFee: 20n })).toEqual({
      minFee: 10n,
      maxFee: 20n,
    });
  });

  it('throws SoroWillError for a negative bound', () => {
    expect(() => resolveFeeEstimationBounds({ minFee: -1 })).toThrow(SoroWillError);
  });

  it('throws SoroWillError when minFee exceeds maxFee', () => {
    expect(() => resolveFeeEstimationBounds({ minFee: 500, maxFee: 100 })).toThrow(SoroWillError);
  });
});

describe('clampFeeToBounds', () => {
  it('returns the fee unchanged when within bounds', () => {
    expect(clampFeeToBounds(500n, { minFee: 100, maxFee: 1000 })).toBe(500n);
  });

  it('clamps up to minFee', () => {
    expect(clampFeeToBounds(10n, { minFee: 100, maxFee: 1000 })).toBe(100n);
  });

  it('clamps down to maxFee', () => {
    expect(clampFeeToBounds(5000n, { minFee: 100, maxFee: 1000 })).toBe(1000n);
  });
});

describe('computeNetworkFeeLoad', () => {
  it('computes an uncongested load ratio when p90 is close to p50', () => {
    const load = computeNetworkFeeLoad(makeFeeStats('100', '150'));
    expect(load.loadRatio).toBeCloseTo(1.5);
    expect(load.congested).toBe(false);
    expect(load.sorobanInclusionFeeP90).toBe('150');
    expect(load.inclusionFeeP90).toBe('150');
  });

  it('flags the network as congested when load ratio meets the threshold', () => {
    const load = computeNetworkFeeLoad(makeFeeStats('100', '300'));
    expect(load.loadRatio).toBeCloseTo(3);
    expect(load.congested).toBe(true);
  });

  it('honours a custom congestionLoadRatio', () => {
    const load = computeNetworkFeeLoad(makeFeeStats('100', '150'), 1.2);
    expect(load.congested).toBe(true);
  });

  it('treats a zero p50 as a load ratio of 1 (not congested, no division by zero)', () => {
    const load = computeNetworkFeeLoad(makeFeeStats('0', '0'));
    expect(load.loadRatio).toBe(1);
    expect(load.congested).toBe(false);
  });
});

describe('estimateSmartFee', () => {
  it('estimates a fee from the p90 Soroban inclusion fee when not congested', async () => {
    const innerTransactionXdr = buildTxXdr({ fee: BASE_FEE });
    const server = makeRpcServer(() => Promise.resolve(makeFeeStats('150', '200')));
    const estimate = await estimateSmartFee({ network: 'testnet', innerTransactionXdr, rpcServer: server });
    expect(estimate.fee).toBe('200');
    expect(typeof estimate.estimatedAt).toBe('number');
  });

  it('scales the estimate up by congestionMultiplier when congested', async () => {
    const innerTransactionXdr = buildTxXdr({ fee: BASE_FEE });
    const server = makeRpcServer(() => Promise.resolve(makeFeeStats('100', '1000')));
    const estimate = await estimateSmartFee({
      network: 'testnet',
      innerTransactionXdr,
      rpcServer: server,
      congestionMultiplier: 2,
    });
    expect(estimate.fee).toBe('2000');
  });

  it('never estimates below the inner transaction per-operation fee', async () => {
    const innerTransactionXdr = buildTxXdr({ fee: '100000' });
    const server = makeRpcServer(() => Promise.resolve(makeFeeStats('10', '20')));
    const estimate = await estimateSmartFee({ network: 'testnet', innerTransactionXdr, rpcServer: server });
    expect(BigInt(estimate.fee)).toBeGreaterThanOrEqual(100000n);
  });

  it('clamps the final estimate to the provided bounds', async () => {
    const innerTransactionXdr = buildTxXdr({ fee: BASE_FEE });
    const server = makeRpcServer(() => Promise.resolve(makeFeeStats('150', '100000')));
    const estimate = await estimateSmartFee({
      network: 'testnet',
      innerTransactionXdr,
      rpcServer: server,
      bounds: { maxFee: 500 },
    });
    expect(estimate.fee).toBe('500');
  });

  it('throws SoroWillError when the RPC server does not support getFeeStats', async () => {
    const innerTransactionXdr = buildTxXdr();
    const server = makeRpcServer();
    await expect(
      estimateSmartFee({ network: 'testnet', innerTransactionXdr, rpcServer: server }),
    ).rejects.toThrow(SoroWillError);
  });
});

describe('assertReasonableFeeBumpFee', () => {
  it('does not throw for a fee within the default multiplier', () => {
    expect(() => assertReasonableFeeBumpFee(String(BigInt(BASE_FEE) * 100n))).not.toThrow();
  });

  it('throws ExorbitantFeeError for a fee above the default multiplier', () => {
    expect(() => assertReasonableFeeBumpFee(String(BigInt(BASE_FEE) * 20000n))).toThrow(
      ExorbitantFeeError,
    );
  });

  it('honours a custom maxFeeMultiplier', () => {
    expect(() => assertReasonableFeeBumpFee(String(BigInt(BASE_FEE) * 5n), 10)).not.toThrow();
    expect(() => assertReasonableFeeBumpFee(String(BigInt(BASE_FEE) * 11n), 10)).toThrow(
      ExorbitantFeeError,
    );
  });

  it('disables the check when maxFeeMultiplier is 0', () => {
    expect(() => assertReasonableFeeBumpFee('99999999999', 0)).not.toThrow();
  });

  it('ExorbitantFeeError carries the offending fee, max fee, and multiplier', () => {
    try {
      assertReasonableFeeBumpFee(String(BigInt(BASE_FEE) * 20000n), 10000);
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ExorbitantFeeError);
      const exorbitant = err as ExorbitantFeeError;
      expect(exorbitant.multiplier).toBe(10000);
      expect(exorbitant.maxFee).toBe(String(BigInt(BASE_FEE) * 10000n));
    }
  });
});

describe('failed fee-bump sequence tracking', () => {
  beforeEach(() => {
    resetFailedFeeBumpSequences();
  });

  it('reports a tracked sequence as reused and an untracked one as not', () => {
    trackFailedFeeBumpSequence('101');
    expect(isFeeBumpSequenceReused('101')).toBe(true);
    expect(isFeeBumpSequenceReused('102')).toBe(false);
  });

  it('resetFailedFeeBumpSequences clears all tracked sequences', () => {
    trackFailedFeeBumpSequence('101');
    resetFailedFeeBumpSequences();
    expect(isFeeBumpSequenceReused('101')).toBe(false);
  });
});

describe('estimateBatchFee', () => {
  it('multiplies the base fee by the invocation count', () => {
    expect(estimateBatchFee(3)).toBe('300');
    expect(estimateBatchFee(3, 200)).toBe('600');
  });

  it('defaults a non-positive or non-finite invocationCount to 1', () => {
    expect(estimateBatchFee(0)).toBe('100');
    expect(estimateBatchFee(-5)).toBe('100');
    expect(estimateBatchFee(NaN)).toBe('100');
  });

  it('floors a fractional invocationCount', () => {
    expect(estimateBatchFee(2.9)).toBe('200');
  });

  it('defaults a non-positive or non-finite baseFee to 100', () => {
    expect(estimateBatchFee(2, 0)).toBe('200');
    expect(estimateBatchFee(2, -10)).toBe('200');
    expect(estimateBatchFee(2, NaN)).toBe('200');
  });
});

describe('computeTransactionCostBreakdown', () => {
  it('breaks down a single-operation transaction at the base fee', () => {
    const txXdr = buildTxXdr({ fee: BASE_FEE, opCount: 1 });
    const breakdown = computeTransactionCostBreakdown({ network: 'testnet', transactionXdr: txXdr });
    expect(breakdown.operationCount).toBe(1);
    expect(breakdown.totalFee).toBe(BASE_FEE);
    expect(breakdown.baseFee).toBe(BASE_FEE);
    expect(breakdown.priorityFee).toBe('0');
    expect(breakdown.resourceFee).toBe('0');
  });

  it('computes priorityFee as the bid above the base fee', () => {
    const txXdr = buildTxXdr({ fee: '500', opCount: 1 });
    const breakdown = computeTransactionCostBreakdown({ network: 'testnet', transactionXdr: txXdr });
    expect(breakdown.baseFee).toBe(BASE_FEE);
    expect(breakdown.priorityFee).toBe(String(500 - Number(BASE_FEE)));
  });

  it('multiplies baseFee by the operation count', () => {
    const txXdr = buildTxXdr({ fee: '1000', opCount: 3 });
    const breakdown = computeTransactionCostBreakdown({ network: 'testnet', transactionXdr: txXdr });
    expect(breakdown.operationCount).toBe(3);
    expect(breakdown.baseFee).toBe(String(Number(BASE_FEE) * 3));
  });

  it('honours a custom baseFeePerOp', () => {
    const txXdr = buildTxXdr({ fee: '1000', opCount: 1 });
    const breakdown = computeTransactionCostBreakdown({
      network: 'testnet',
      transactionXdr: txXdr,
      baseFeePerOp: '50',
    });
    expect(breakdown.baseFeePerOp).toBe('50');
    expect(breakdown.baseFee).toBe('50');
  });

  it('throws SoroWillError for an unparsable transaction XDR', () => {
    expect(() =>
      computeTransactionCostBreakdown({ network: 'testnet', transactionXdr: 'not-valid-xdr' }),
    ).toThrow(SoroWillError);
  });
});
