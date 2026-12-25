import { describe, expect, it, vi } from 'vitest';
import { MetricsCollector, MetricsReporter, type OperationMetrics } from '../src/metrics';

function operation(overrides: Partial<OperationMetrics> = {}): OperationMetrics {
  return {
    name: 'getWill',
    startTimeMs: 100,
    endTimeMs: 125,
    durationMs: 25,
    success: true,
    ...overrides,
  };
}

describe('SDK metrics collection (#885)', () => {
  it('aggregates operation counts, failures, and latency percentiles', () => {
    const collector = new MetricsCollector();
    [10, 20, 30, 40].forEach((durationMs, index) => {
      collector.recordOperation(
        operation({
          durationMs,
          success: index !== 3,
          ...(index === 3 ? { error: 'TimeoutError' } : {}),
        }),
      );
    });

    expect(collector.getMetrics('getWill')).toEqual({
      operationName: 'getWill',
      totalCount: 4,
      successCount: 3,
      errorCount: 1,
      errorRate: 0.25,
      latencyMs: { min: 10, max: 40, mean: 25, p50: 20, p95: 40, p99: 40 },
    });
  });

  it('reports only aggregate operation data and never serializes operation details', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(operation({ success: false, error: 'TimeoutError' }));
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://metrics.example.test/collect',
      enabled: true,
      fetchImpl,
    });
    reporter.stop();

    expect(await reporter.flush()).toBe(true);
    const [, request] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const payload = JSON.parse(request.body as string) as Record<string, unknown>;
    expect(payload.operations).toEqual([
      expect.objectContaining({
        operationName: 'getWill',
        totalCount: 1,
        errorCodes: { TimeoutError: 1 },
      }),
    ]);
    expect(JSON.stringify(payload)).not.toContain('startTimeMs');
  });
});
