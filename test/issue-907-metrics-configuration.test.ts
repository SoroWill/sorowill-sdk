import { describe, expect, it, vi } from 'vitest';
import { MetricsCollector, MetricsReporter, type OperationMetrics } from '../src/metrics';

function operation(name: string, overrides: Partial<OperationMetrics> = {}): OperationMetrics {
  return {
    name,
    startTimeMs: 0,
    endTimeMs: 5,
    durationMs: 5,
    success: true,
    ...overrides,
  };
}

describe('Metrics configuration (#907)', () => {
  it('retains only the configured number of most recent operations', () => {
    const collector = new MetricsCollector(2);
    collector.recordOperation(operation('first'));
    collector.recordOperation(operation('second'));
    collector.recordOperation(operation('third'));

    expect(collector.getHistory().map(({ name }) => name)).toEqual(['second', 'third']);
    expect(collector.getOperationNames()).toEqual(['second', 'third']);
  });

  it('uses configured batch size when exporting metric selection', () => {
    const collector = new MetricsCollector();
    collector.recordOperation(operation('read'));
    collector.recordOperation(operation('write'));
    collector.recordOperation(operation('delete'));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://metrics.example.test',
      maxBatchSize: 2,
    });

    expect(reporter.buildSnapshot().operations.map(({ operationName }) => operationName)).toEqual([
      'read',
      'write',
    ]);
    reporter.stop();
  });

  it('does not collect or export metrics when reporting is not explicitly enabled', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(operation('read'));
    const fetchImpl = vi.fn();
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://metrics.example.test',
      fetchImpl,
    });

    expect(reporter.isEnabled).toBe(false);
    expect(await reporter.flush()).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    reporter.stop();
  });

  it('includes only aggregate counters and error codes in the exported payload', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(operation('checkIn', { success: false, error: 'RPC_TIMEOUT' }));
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://metrics.example.test',
      enabled: true,
      sdkVersion: '1.0.0',
      fetchImpl,
    });

    expect(await reporter.flush()).toBe(true);
    const [, request] = fetchImpl.mock.calls[0]!;
    const payload = JSON.parse(request.body as string);
    expect(payload.sdkVersion).toBe('1.0.0');
    expect(payload.operations).toEqual([
      expect.objectContaining({
        operationName: 'checkIn',
        totalCount: 1,
        successCount: 0,
        errorCount: 1,
        errorCodes: { RPC_TIMEOUT: 1 },
      }),
    ]);
    expect(JSON.stringify(payload)).not.toContain('startTimeMs');
    expect(JSON.stringify(payload)).not.toContain('endTimeMs');
    reporter.stop();
  });
});
