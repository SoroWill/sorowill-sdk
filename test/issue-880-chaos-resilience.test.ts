import { describe, expect, it, vi } from 'vitest';
import { MetricsCollector, MetricsReporter } from '../src/metrics';

describe('chaos and resilience behavior', () => {
  it('reports transient transport failures and recovers on a later flush', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation({
      name: 'checkIn', startTimeMs: 0, endTimeMs: 1, durationMs: 1, success: false, error: 'RpcUnavailable',
    });
    const networkError = new Error('connection reset');
    const onError = vi.fn();
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(networkError)
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://metrics.example.test', enabled: true, fetchImpl, onError,
    });

    try {
      await expect(reporter.flush()).resolves.toBe(false);
      expect(onError).toHaveBeenCalledWith(networkError);
      await expect(reporter.flush()).resolves.toBe(true);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      reporter.stop();
    }
  });

  it('does not send analytics payloads after transport returns a server failure', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation({
      name: 'claimWill', startTimeMs: 0, endTimeMs: 1, durationMs: 1, success: true,
    });
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://metrics.example.test', enabled: true, fetchImpl,
    });

    try {
      await expect(reporter.flush()).resolves.toBe(false);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      reporter.stop();
    }
  });
});
