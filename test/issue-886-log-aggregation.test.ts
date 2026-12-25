import { afterEach, describe, expect, it, vi } from 'vitest';
import { DebugLogger } from '../src/debugLogger';

describe('issue #886: structured log collection and filtering', () => {
  const originalNodeEnv = process.env['NODE_ENV'];
  const originalLevel = process.env['SOROWILL_LOG_LEVEL'];
  let logSpy: ReturnType<typeof vi.spyOn>;

  afterEach(() => {
    logSpy.mockRestore();
    if (originalNodeEnv === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = originalNodeEnv;
    if (originalLevel === undefined) delete process.env['SOROWILL_LOG_LEVEL'];
    else process.env['SOROWILL_LOG_LEVEL'] = originalLevel;
  });

  it('collects related structured entries and filters out debug records at info level', () => {
    process.env['NODE_ENV'] = 'test';
    process.env['SOROWILL_LOG_LEVEL'] = 'info';
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = new DebugLogger(true, 'request-42');

    logger.logOperationBuild('create_will', '7', { attempt: 1 });
    logger.logSimulation('create_will', '7', '1500');
    logger.logSubmission('create_will', '7', 'tx-abc');
    logger.logSuccess('create_will', '7', 'tx-abc', 42);

    const entries: Record<string, unknown>[] = logSpy.mock.calls.map(
      ([line]: unknown[]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(entries).toHaveLength(3);
    expect(entries.map((entry: Record<string, unknown>) => entry.level)).toEqual([
      'operation-build',
      'submission',
      'success',
    ]);
    expect(entries.every((entry: Record<string, unknown>) => entry.correlationId === 'request-42')).toBe(true);
    expect(entries[0]).toMatchObject({ method: 'create_will', willId: '7', details: { attempt: 1 } });
    expect(entries[1]).toMatchObject({ details: { txHash: 'tx-abc' } });
  });
});
