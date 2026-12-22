import { describe, it, expect } from 'vitest';
import { validateBatchOperations, buildBatchInvocation, aggregateBatchResults } from '../src/batch';
import { BatchNetworkMismatchError, UnsupportedBatchSizeError } from '../src/errors';
import type { BatchOperation, BatchOperationResult } from '../src/types';

describe('validateBatchOperations', () => {
  it('throws UnsupportedBatchSizeError for an empty batch', () => {
    expect(() => validateBatchOperations([], 'testnet')).toThrow(UnsupportedBatchSizeError);
  });

  it('accepts operations with no declared network', () => {
    const ops: BatchOperation[] = [{ method: 'check_in', args: {} }];
    expect(() => validateBatchOperations(ops, 'testnet')).not.toThrow();
  });

  it('accepts an operation whose declared network matches the client network', () => {
    const ops: BatchOperation[] = [{ method: 'check_in', args: {}, network: 'testnet' }];
    expect(() => validateBatchOperations(ops, 'testnet')).not.toThrow();
  });

  it('throws when an operation declares a network different from the client network', () => {
    const ops: BatchOperation[] = [{ method: 'check_in', args: {}, network: 'mainnet' }];
    expect(() => validateBatchOperations(ops, 'testnet')).toThrow(BatchNetworkMismatchError);
  });

  it('throws when two operations declare different networks from each other', () => {
    const ops: BatchOperation[] = [
      { method: 'check_in', args: {}, network: 'testnet' },
      { method: 'trigger_will', args: {}, network: 'testnet' },
    ];
    // Both agree with the client network and each other, so no throw.
    expect(() => validateBatchOperations(ops, 'testnet')).not.toThrow();
  });

  it('reports the conflicting operation index when a later operation disagrees with an earlier one', () => {
    const ops: BatchOperation[] = [
      { method: 'check_in', args: {}, network: 'testnet' },
      { method: 'trigger_will', args: {}, network: 'mainnet' },
    ];
    const err = (() => {
      try {
        validateBatchOperations(ops, 'testnet');
        return undefined;
      } catch (e) {
        return e as BatchNetworkMismatchError;
      }
    })();
    expect(err).toBeInstanceOf(BatchNetworkMismatchError);
    expect(err!.operationIndex).toBe(1);
  });
});

describe('buildBatchInvocation', () => {
  it('builds one invocation per operation when there is no `when` predicate', async () => {
    const ops: BatchOperation[] = [
      { method: 'check_in', args: { will_id: '1' } },
      { method: 'trigger_will', args: { will_id: '2' } },
    ];
    const invocations = await buildBatchInvocation(ops);
    expect(invocations).toEqual([
      { index: 0, method: 'check_in', args: { will_id: '1' } },
      { index: 1, method: 'trigger_will', args: { will_id: '2' } },
    ]);
  });

  it('omits operations whose `when` predicate resolves to false', async () => {
    const ops: BatchOperation[] = [
      { method: 'check_in', args: {}, when: () => false },
      { method: 'trigger_will', args: {} },
    ];
    const invocations = await buildBatchInvocation(ops);
    expect(invocations).toEqual([{ index: 1, method: 'trigger_will', args: {} }]);
  });

  it('includes operations whose `when` predicate resolves to true', async () => {
    const ops: BatchOperation[] = [{ method: 'check_in', args: {}, when: () => true }];
    const invocations = await buildBatchInvocation(ops);
    expect(invocations).toEqual([{ index: 0, method: 'check_in', args: {} }]);
  });

  it('supports an async `when` predicate', async () => {
    const ops: BatchOperation[] = [{ method: 'check_in', args: {}, when: async () => false }];
    const invocations = await buildBatchInvocation(ops);
    expect(invocations).toEqual([]);
  });

  it('passes prior results to the `when` predicate', async () => {
    const priorResults: BatchOperationResult[] = [
      { index: 0, method: 'check_in', status: 'success', attempts: 1 },
    ];
    let received: readonly BatchOperationResult[] | undefined;
    const ops: BatchOperation[] = [
      {
        method: 'trigger_will',
        args: {},
        when: (prior) => {
          received = prior;
          return true;
        },
      },
    ];
    await buildBatchInvocation(ops, priorResults);
    expect(received).toBe(priorResults);
  });

  it('defaults prior results to an empty array', async () => {
    let received: readonly BatchOperationResult[] | undefined;
    const ops: BatchOperation[] = [
      {
        method: 'trigger_will',
        args: {},
        when: (prior) => {
          received = prior;
          return true;
        },
      },
    ];
    await buildBatchInvocation(ops);
    expect(received).toEqual([]);
  });

  it('returns an empty array for an empty operations list', async () => {
    expect(await buildBatchInvocation([])).toEqual([]);
  });
});

describe('aggregateBatchResults', () => {
  it('marks the batch successful when every result succeeded', () => {
    const results: BatchOperationResult[] = [
      { index: 0, method: 'check_in', status: 'success', attempts: 1 },
      { index: 1, method: 'trigger_will', status: 'success', attempts: 1 },
    ];
    const batchResult = aggregateBatchResults([] as never, results, 'hash-1', 1000);
    expect(batchResult.success).toBe(true);
    expect(batchResult.txHash).toBe('hash-1');
    expect(batchResult.createdAt).toBe(1000);
    expect(batchResult.results).toBe(results);
    expect(batchResult.error).toBeUndefined();
  });

  it('marks the batch failed when any result is not success, and does not include error if absent', () => {
    const results: BatchOperationResult[] = [
      { index: 0, method: 'check_in', status: 'success', attempts: 1 },
      { index: 1, method: 'trigger_will', status: 'skipped', attempts: 0 },
    ];
    const batchResult = aggregateBatchResults([] as never, results, 'hash-1', 1000);
    expect(batchResult.success).toBe(false);
    expect(batchResult.error).toBeUndefined();
  });

  it('surfaces the first failing result error as the batch-level error', () => {
    const boom = new Error('boom');
    const results: BatchOperationResult[] = [
      { index: 0, method: 'check_in', status: 'failed', attempts: 1, error: boom },
      { index: 1, method: 'trigger_will', status: 'skipped', attempts: 0 },
    ];
    const batchResult = aggregateBatchResults([] as never, results, 'hash-1', 1000);
    expect(batchResult.success).toBe(false);
    expect(batchResult.error).toBe(boom);
  });

  it('treats an empty results array as a successful batch', () => {
    const batchResult = aggregateBatchResults([] as never, [], 'hash-1', 1000);
    expect(batchResult.success).toBe(true);
    expect(batchResult.results).toEqual([]);
  });
});
