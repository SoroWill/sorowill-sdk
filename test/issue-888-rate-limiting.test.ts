import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestQueue } from '../src/requestQueue';

describe('issue #888: client rate limiting', () => {
  afterEach(() => vi.useRealTimers());

  it('enforces the token bucket limit and resumes when a token refills', async () => {
    vi.useFakeTimers();
    const queue = new RequestQueue({ maxConcurrent: 3, requestsPerSecond: 2 });
    const startedAt: number[] = [];
    const run = () => queue.enqueue(async () => {
      startedAt.push(Date.now());
      return startedAt.length;
    });

    const pending = [run(), run(), run()];
    await vi.advanceTimersByTimeAsync(0);
    expect(startedAt).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(Promise.all(pending)).resolves.toEqual([1, 2, 3]);
    expect(startedAt[2]! - startedAt[0]!).toBeGreaterThanOrEqual(1_000);
  });

  it('applies exponential backoff to rate-limit responses', async () => {
    vi.useFakeTimers();
    const queue = new RequestQueue({
      requestsPerSecond: 10,
      retryBaseDelayMs: 100,
      maxRateLimitRetries: 2,
      jitter: false,
    });
    const startedAt: number[] = [];
    const request = queue.enqueue(async () => {
      startedAt.push(Date.now());
      if (startedAt.length < 3) throw new Error('429 Too Many Requests');
      return 'ok';
    });

    await vi.advanceTimersByTimeAsync(300);
    await expect(request).resolves.toBe('ok');
    expect(startedAt.slice(1).map((at, index) => at - startedAt[index]!)).toEqual([100, 200]);
  });
});
