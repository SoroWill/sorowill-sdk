import { describe, expect, it, vi } from 'vitest';
import { WorkerPool, WorkerTaskError, type WorkerLike } from './workerPool';

function makeFakeWorker() {
  return {
    postMessage: vi.fn<(message: unknown) => void>(),
    terminate: vi.fn<() => void>(),
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as ((event: { message?: string }) => void) | null,
  } satisfies WorkerLike;
}

describe('WorkerPool', () => {
  it('runs a task on a lazily created worker and resolves with the reply', async () => {
    const worker = makeFakeWorker();
    const pool = new WorkerPool(() => worker, { size: 2 });
    expect(pool.workers).toBe(0);
    const promise = pool.run({ x: 1 });
    expect(pool.workers).toBe(1);
    expect(worker.postMessage).toHaveBeenCalledWith({ id: 1, data: { x: 1 } });
    worker.onmessage?.({ data: { id: 1, result: 'ok' } });
    await expect(promise).resolves.toBe('ok');
  });

  it('rejects a task when the worker replies with an error', async () => {
    const worker = makeFakeWorker();
    const pool = new WorkerPool(() => worker);
    const promise = pool.run('x');
    worker.onmessage?.({ data: { id: 1, error: 'boom' } });
    await expect(promise).rejects.toThrow(WorkerTaskError);
  });

  it('ignores a reply for a stale or unknown task id', async () => {
    const worker = makeFakeWorker();
    const pool = new WorkerPool(() => worker);
    const promise = pool.run('x');
    worker.onmessage?.({ data: { id: 999, result: 'wrong' } });
    worker.onmessage?.({ data: { id: 1, result: 'right' } });
    await expect(promise).resolves.toBe('right');
  });

  it('queues tasks beyond pool size and dispatches as workers free up', async () => {
    const workers = [makeFakeWorker(), makeFakeWorker()];
    let i = 0;
    const pool = new WorkerPool(() => workers[i++]!, { size: 1 });
    const p1 = pool.run('a');
    const p2 = pool.run('b');
    expect(pool.workers).toBe(1);
    expect(pool.queued).toBe(1);
    workers[0]!.onmessage?.({ data: { id: 1, result: 'A' } });
    await expect(p1).resolves.toBe('A');
    expect(pool.queued).toBe(0);
    workers[0]!.onmessage?.({ data: { id: 2, result: 'B' } });
    await expect(p2).resolves.toBe('B');
  });

  it('replaces the worker and rejects the task on worker error', async () => {
    const workers = [makeFakeWorker(), makeFakeWorker()];
    let i = 0;
    const pool = new WorkerPool(() => workers[i++]!, { size: 1 });
    const promise = pool.run('a');
    workers[0]!.onerror?.({ message: 'crashed' });
    await expect(promise).rejects.toThrow('crashed');
    expect(workers[0]!.terminate).toHaveBeenCalled();
    expect(pool.workers).toBe(0);

    const next = pool.run('b');
    expect(pool.workers).toBe(1);
    workers[1]!.onmessage?.({ data: { id: 2, result: 'ok' } });
    await expect(next).resolves.toBe('ok');
  });

  it('times out a task after taskTimeoutMs and replaces the worker', async () => {
    vi.useFakeTimers();
    try {
      const workers = [makeFakeWorker(), makeFakeWorker()];
      let i = 0;
      const pool = new WorkerPool(() => workers[i++]!, { size: 1, taskTimeoutMs: 50 });
      const promise = pool.run('a');
      const assertion = expect(promise).rejects.toThrow(/timed out/);
      await vi.advanceTimersByTimeAsync(50);
      await assertion;
      expect(workers[0]!.terminate).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('close terminates workers and rejects queued and running tasks', async () => {
    const worker = makeFakeWorker();
    const pool = new WorkerPool(() => worker, { size: 1 });
    const running = pool.run('a');
    const queued = pool.run('b');
    pool.close();
    await expect(running).rejects.toThrow(WorkerTaskError);
    await expect(queued).rejects.toThrow(WorkerTaskError);
    expect(worker.terminate).toHaveBeenCalled();
    await expect(pool.run('c')).rejects.toThrow('Worker pool is closed');
  });
});
