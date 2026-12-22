import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MetricsCollector, MetricsReporter, type OperationMetrics } from '../src/metrics';

function op(overrides: Partial<OperationMetrics> = {}): OperationMetrics {
  return {
    name: 'getWill',
    startTimeMs: 0,
    endTimeMs: 10,
    durationMs: 10,
    success: true,
    ...overrides,
  };
}

describe('MetricsCollector — remaining surface', () => {
  it('getOperationNames returns the distinct set of recorded operation names', () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op({ name: 'getWill' }));
    collector.recordOperation(op({ name: 'getWill' }));
    collector.recordOperation(op({ name: 'checkIn' }));
    expect(collector.getOperationNames().sort()).toEqual(['checkIn', 'getWill']);
  });

  it('getHistory without a name returns every recorded operation', () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op({ name: 'getWill' }));
    collector.recordOperation(op({ name: 'checkIn' }));
    expect(collector.getHistory()).toHaveLength(2);
  });

  it('getHistory with a name filters to that operation', () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op({ name: 'getWill' }));
    collector.recordOperation(op({ name: 'checkIn' }));
    const history = collector.getHistory('getWill');
    expect(history).toHaveLength(1);
    expect(history[0]!.name).toBe('getWill');
  });

  it('clear() empties the history', () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    collector.clear();
    expect(collector.getHistory()).toEqual([]);
    expect(collector.getMetrics('getWill')).toBeNull();
  });

  it('getMetrics returns null for an unknown operation', () => {
    const collector = new MetricsCollector();
    expect(collector.getMetrics('unknown')).toBeNull();
  });
});

describe('MetricsReporter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is disabled by default and never flushes', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    const fetchImpl = vi.fn();
    const reporter = new MetricsReporter(collector, { endpoint: 'https://example.com/m', fetchImpl });
    expect(reporter.isEnabled).toBe(false);
    expect(await reporter.flush()).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('buildSnapshot reports counts, error rate, and error codes without raw payloads', () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op({ success: true }));
    collector.recordOperation(op({ success: false, error: 'TimeoutError' }));
    collector.recordOperation(op({ success: false, error: 'TimeoutError' }));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://example.com/m',
      sdkVersion: '1.2.3',
    });

    const snapshot = reporter.buildSnapshot();
    expect(snapshot.sdkVersion).toBe('1.2.3');
    expect(typeof snapshot.sessionId).toBe('string');
    expect(snapshot.operations).toHaveLength(1);
    const entry = snapshot.operations[0]!;
    expect(entry.operationName).toBe('getWill');
    expect(entry.totalCount).toBe(3);
    expect(entry.successCount).toBe(1);
    expect(entry.errorCount).toBe(2);
    expect(entry.errorRate).toBeCloseTo(2 / 3);
    expect(entry.errorCodes).toEqual({ TimeoutError: 2 });
  });

  it('omits sdkVersion from the snapshot when not configured', () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    const reporter = new MetricsReporter(collector, { endpoint: 'https://example.com/m' });
    expect(reporter.buildSnapshot().sdkVersion).toBeUndefined();
  });

  it('caps the snapshot to maxBatchSize operation names', () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op({ name: 'a' }));
    collector.recordOperation(op({ name: 'b' }));
    collector.recordOperation(op({ name: 'c' }));
    const reporter = new MetricsReporter(collector, { endpoint: 'https://example.com/m', maxBatchSize: 2 });
    expect(reporter.buildSnapshot().operations).toHaveLength(2);
  });

  it('flush() does nothing when enabled but there are no operations', async () => {
    const collector = new MetricsCollector();
    const fetchImpl = vi.fn();
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://example.com/m',
      enabled: true,
      fetchImpl,
    });
    expect(await reporter.flush()).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    reporter.stop();
  });

  it('flush() POSTs the snapshot and returns true on a 2xx response', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://example.com/m',
      enabled: true,
      fetchImpl,
    });

    expect(await reporter.flush()).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://example.com/m',
      expect.objectContaining({ method: 'POST' }),
    );
    reporter.stop();
  });

  it('flush() returns false on a non-2xx response', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://example.com/m',
      enabled: true,
      fetchImpl,
    });

    expect(await reporter.flush()).toBe(false);
    reporter.stop();
  });

  it('flush() reports a thrown error via onError and returns false, never throwing', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    const onError = vi.fn();
    const fetchImpl = vi.fn().mockRejectedValue(new Error('network down'));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://example.com/m',
      enabled: true,
      fetchImpl,
      onError,
    });

    await expect(reporter.flush()).resolves.toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'network down' }));
    reporter.stop();
  });

  it('flush() returns false when no fetch implementation is available', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    const originalFetch = globalThis.fetch;
    // @ts-expect-error -- deliberately removing fetch to exercise the no-fetch branch.
    delete globalThis.fetch;
    try {
      const reporter = new MetricsReporter(collector, { endpoint: 'https://example.com/m', enabled: true });
      expect(await reporter.flush()).toBe(false);
      reporter.stop();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('start()/stop() control the periodic flush timer, and start() is a no-op when disabled', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://example.com/m',
      enabled: true,
      flushIntervalMs: 1000,
      fetchImpl,
    });

    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    reporter.stop();
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const disabledReporter = new MetricsReporter(collector, { endpoint: 'https://example.com/m' });
    disabledReporter.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('calling start() twice does not create a second timer', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const reporter = new MetricsReporter(collector, {
      endpoint: 'https://example.com/m',
      enabled: true,
      flushIntervalMs: 1000,
      fetchImpl,
    });
    reporter.start();

    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    reporter.stop();
  });

  it('skips an overlapping flush while one is already in flight', async () => {
    const collector = new MetricsCollector();
    collector.recordOperation(op());
    let resolveFetch: (() => void) | undefined;
    const fetchImpl = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = () => resolve(new Response(null, { status: 200 }));
        }),
    );
    const reporter = new MetricsReporter(collector, { endpoint: 'https://example.com/m', enabled: true, fetchImpl });

    const first = reporter.flush();
    const second = await reporter.flush();
    expect(second).toBe(false);
    resolveFetch?.();
    expect(await first).toBe(true);
    reporter.stop();
  });
});
