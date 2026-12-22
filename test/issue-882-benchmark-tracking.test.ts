import { describe, expect, it } from 'vitest';
import { MetricsCollector } from '../src/metrics';

describe('SDK benchmark sample tracking (#882)', () => {
  it('tracks repeated workload samples so latency changes can be compared', () => {
    const collector = new MetricsCollector();
    const durations = [8, 9, 10, 11, 12];

    durations.forEach((durationMs, sample) => {
      collector.recordOperation({
        name: 'getWill.benchmark',
        startTimeMs: sample * 100,
        endTimeMs: sample * 100 + durationMs,
        durationMs,
        success: true,
      });
    });

    const result = collector.getMetrics('getWill.benchmark');
    expect(result).toMatchObject({
      operationName: 'getWill.benchmark',
      totalCount: durations.length,
      successCount: durations.length,
      errorCount: 0,
      latencyMs: { min: 8, max: 12, mean: 10, p50: 10, p95: 12, p99: 12 },
    });
  });

  it('keeps sample histories isolated by workload name', () => {
    const collector = new MetricsCollector();
    for (const [name, durationMs] of [
      ['getWill.baseline', 10],
      ['getWill.candidate', 15],
    ] as const) {
      collector.recordOperation({
        name,
        startTimeMs: 0,
        endTimeMs: durationMs,
        durationMs,
        success: true,
      });
    }

    expect(collector.getMetrics('getWill.baseline')?.latencyMs.mean).toBe(10);
    expect(collector.getMetrics('getWill.candidate')?.latencyMs.mean).toBe(15);
  });
});
