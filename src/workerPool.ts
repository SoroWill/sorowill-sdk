/**
 * Web Worker support for heavy operations (#857).
 *
 * - **Worker pool**: {@link WorkerPool} keeps up to `size` workers, created
 *   lazily through a caller-supplied factory (for example
 *   `() => new Worker(new URL('./task.worker.ts', import.meta.url), { type: 'module' })`).
 * - **Task delegation**: `run(data)` sends one message to an idle worker and
 *   resolves with its reply; when every worker is busy the task waits in a
 *   FIFO queue.
 * - **Error handling**: a worker that errors or exceeds `taskTimeoutMs` is
 *   terminated and replaced, and only that task is rejected with a
 *   {@link WorkerTaskError}. Tasks queued behind it carry on.
 *
 * Protocol: the pool posts `{ id, data }`; the worker must answer with
 * `{ id, result }` or `{ id, error: string }`.
 */

// Declared through a method type so a real `Worker` (whose handlers take
// `MessageEvent` / `ErrorEvent`) is assignable to `WorkerLike`.
type Handler<E> = { bivarianceHack(event: E): void }['bivarianceHack'];

export interface WorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: Handler<{ data: unknown }> | null;
  onerror: Handler<{ message?: string }> | null;
}

export interface WorkerPoolOptions {
  /** Maximum concurrent workers. Default 4. */
  size?: number;
  /** Per-task timeout in milliseconds. Default: no timeout. */
  taskTimeoutMs?: number;
}

export class WorkerTaskError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerTaskError';
  }
}

interface Task {
  data: unknown;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

interface Slot {
  worker: WorkerLike;
  current?: { id: number; task: Task; timer?: ReturnType<typeof setTimeout> } | undefined;
}

export class WorkerPool {
  private readonly slots: Slot[] = [];
  private readonly queue: Task[] = [];
  private readonly size: number;
  private readonly taskTimeoutMs: number | undefined;
  private nextId = 1;
  private closed = false;

  constructor(
    private readonly createWorker: () => WorkerLike,
    options: WorkerPoolOptions = {},
  ) {
    this.size = Math.max(1, options.size ?? 4);
    this.taskTimeoutMs = options.taskTimeoutMs;
  }

  /** Workers created so far. */
  get workers(): number {
    return this.slots.length;
  }

  /** Tasks waiting for a free worker. */
  get queued(): number {
    return this.queue.length;
  }

  /** Delegates `data` to a worker and resolves with its result. */
  run<R = unknown>(data: unknown): Promise<R> {
    if (this.closed) return Promise.reject(new WorkerTaskError('Worker pool is closed'));
    return new Promise<R>((resolve, reject) => {
      this.queue.push({ data, resolve: resolve as (v: unknown) => void, reject });
      this.dispatch();
    });
  }

  /** Terminates every worker and rejects queued and running tasks. */
  close(): void {
    this.closed = true;
    const error = new WorkerTaskError('Worker pool closed');
    for (const task of this.queue.splice(0)) task.reject(error);
    for (const slot of this.slots.splice(0)) {
      if (slot.current?.timer) clearTimeout(slot.current.timer);
      slot.current?.task.reject(error);
      slot.worker.terminate();
    }
  }

  private dispatch(): void {
    while (this.queue.length > 0) {
      const slot = this.slots.find((s) => !s.current) ?? this.grow();
      if (!slot) return;
      this.start(slot, this.queue.shift() as Task);
    }
  }

  private grow(): Slot | undefined {
    if (this.slots.length >= this.size) return undefined;
    const slot: Slot = { worker: this.createWorker() };
    slot.worker.onmessage = (event) => this.onMessage(slot, event.data);
    slot.worker.onerror = (event) => this.fail(slot, new WorkerTaskError(event.message ?? 'Worker error'), true);
    this.slots.push(slot);
    return slot;
  }

  private start(slot: Slot, task: Task): void {
    const id = this.nextId++;
    slot.current = { id, task };
    if (this.taskTimeoutMs !== undefined) {
      slot.current.timer = setTimeout(
        () => this.fail(slot, new WorkerTaskError(`Worker task timed out after ${this.taskTimeoutMs}ms`), true),
        this.taskTimeoutMs,
      );
    }
    slot.worker.postMessage({ id, data: task.data });
  }

  private onMessage(slot: Slot, message: unknown): void {
    const current = slot.current;
    const reply = message as { id?: number; result?: unknown; error?: string } | null;
    if (!current || !reply || reply.id !== current.id) return;
    if (current.timer) clearTimeout(current.timer);
    slot.current = undefined;
    if (typeof reply.error === 'string') current.task.reject(new WorkerTaskError(reply.error));
    else current.task.resolve(reply.result);
    this.dispatch();
  }

  /** Rejects the running task; optionally replaces the worker. */
  private fail(slot: Slot, error: WorkerTaskError, replaceWorker: boolean): void {
    const current = slot.current;
    if (current?.timer) clearTimeout(current.timer);
    slot.current = undefined;
    current?.task.reject(error);
    if (replaceWorker) {
      slot.worker.terminate();
      const index = this.slots.indexOf(slot);
      if (index >= 0) this.slots.splice(index, 1);
    }
    if (!this.closed) this.dispatch();
  }
}
