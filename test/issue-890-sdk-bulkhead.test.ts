import { describe, expect, it, vi } from 'vitest';
import { RequestQueue } from '../src/requestQueue';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('SDK bulkhead isolation (#890)', () => {
  it('isolates the active pool at its configured concurrency limit', async () => {
    const queue = new RequestQueue({ maxConcurrent: 2, requestsPerSecond: 100 });
    const gates = [deferred<number>(), deferred<number>(), deferred<number>()];
    let active = 0;
    let peak = 0;
    const run = (gate: (typeof gates)[number], value: number) => queue.enqueue(async () => {
      active += 1;
      peak = Math.max(peak, active);
      try { return await gate.promise; } finally { active -= 1; }
    }).then(() => value);

    const results = [run(gates[0]!, 1), run(gates[1]!, 2), run(gates[2]!, 3)];
    await Promise.resolve();
    expect(queue.getMetrics().active).toBe(2);
    expect(queue.getMetrics().depth).toBe(1);
    expect(peak).toBe(2);

    gates[0]!.resolve(1);
    await vi.waitFor(() => expect(queue.getMetrics().active).toBe(2));
    gates[1]!.resolve(2);
    gates[2]!.resolve(3);
    await expect(Promise.all(results)).resolves.toEqual([1, 2, 3]);
    expect(peak).toBe(2);
  });

  it('releases a bulkhead slot after a timed out operation', async () => {
    vi.useFakeTimers();
    const queue = new RequestQueue({ maxConcurrent: 1, requestsPerSecond: 100 });
    const hung = queue.enqueue(() => new Promise<never>(() => undefined), 20);
    const following = queue.enqueue(async () => 'next');
    const failed = expect(hung).rejects.toThrow(/timed out/i);

    await vi.advanceTimersByTimeAsync(20);
    await failed;
    await expect(following).resolves.toBe('next');
    expect(queue.getMetrics().active).toBe(0);
    vi.useRealTimers();
  });
});
