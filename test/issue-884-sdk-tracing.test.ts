import { afterEach, describe, expect, it, vi } from 'vitest';
import { DebugLogger } from '../src/debugLogger';

describe('SDK operation trace correlation (#884)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('propagates one correlation ID through the operation lifecycle', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = new DebugLogger(true, 'trace-operation-42');

    logger.logOperationBuild('create_will', '42');
    logger.logSimulation('create_will', '42', '100');
    logger.logSubmission('create_will', '42', 'tx-hash');
    logger.logSuccess('create_will', '42', 'tx-hash', 85);

    const entries = log.mock.calls.map(([line]) => JSON.parse(line as string));
    expect(entries.map((entry) => entry.level)).toEqual([
      'operation-build',
      'simulation',
      'submission',
      'success',
    ]);
    expect(entries.map((entry) => entry.correlationId)).toEqual(
      Array(4).fill('trace-operation-42'),
    );
  });

  it('allows a nested operation to carry its parent correlation ID', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = new DebugLogger(true, 'outer-operation');

    logger.logOperationBuild('claim_will', '9', undefined, 'inner-operation');

    const entry = JSON.parse(log.mock.calls[0]?.[0] as string);
    expect(entry.correlationId).toBe('inner-operation');
    expect(logger.correlationId).toBe('outer-operation');
  });
});
