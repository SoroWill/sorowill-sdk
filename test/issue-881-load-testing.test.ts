import { describe, expect, it } from 'vitest';
import { MetricsCollector, type OperationMetrics } from '../src/metrics';

function metric(index: number, success = true): OperationMetrics {
  return {
    name: 'getWill',
    startTimeMs: index * 5,
    endTimeMs: index * 5 + 5,
    durationMs: 5,
    success,
    ...(!success ? { error: 'Unavailable' } : {}),
  };
}

describe('load test metrics collection', () => {
  it('aggregates a high volume of concurrent operation results', async () => {
    const collector = new MetricsCollector(1_000);
    await Promise.all(
      Array.from({ length: 500 }, async (_, index) => {
        await Promise.resolve();
        collector.recordOperation(metric(index, index % 10 !== 0));
      }),
    );

    expect(collector.getMetrics('getWill')).toMatchObject({
      totalCount: 500,
      successCount: 450,
      errorCount: 50,
      errorRate: 0.1,
      latencyMs: { min: 5, max: 5, mean: 5, p50: 5, p95: 5, p99: 5 },
    });
  });

  it('bounds retained load history while preserving recent operations', () => {
    const collector = new MetricsCollector(25);
    for (let index = 0; index < 100; index += 1) collector.recordOperation(metric(index));

    expect(collector.getHistory()).toHaveLength(25);
    expect(collector.getHistory()[0]?.startTimeMs).toBe(75 * 5);
    expect(collector.getMetrics('getWill')?.totalCount).toBe(25);
  });
});
