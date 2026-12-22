/**
 * Throttling for SDK operations (#949).
 *
 * {@link SdkThrottle} limits how fast and how many operations run:
 * - **Throttle rules:** at most `maxConcurrent` operations run at once, and
 *   consecutive starts are at least `minIntervalMs` apart.
 * - **Backpressure:** when more than `maxPending` operations are waiting, new
 *   submissions are rejected with {@link ThrottleBackpressureError} rather than
 *   queued without bound.
 * - **Fairness:** waiting operations are grouped by key (for example, by
 *   account or caller), and keys take turns in round-robin order, so one busy
 *   key cannot starve the others.
 */

export interface SdkThrottleOptions {
  /** Maximum operations running at once. Integer >= 1. Defaults to 1. */
  maxConcurrent?: number;
  /** Minimum milliseconds between consecutive operation starts. Finite, >= 0. Defaults to 0. */
  minIntervalMs?: number;
  /** Maximum operations waiting to start. Integer >= 0. Defaults to Infinity (unbounded). */
  maxPending?: number;
  /** Called when a submission is rejected because the queue is full. */
  onBackpressure?: (info: { key: string; pending: number; maxPending: number }) => void;
  /** Clock source in epoch milliseconds. Defaults to `Date.now`. */
  now?: () => number;
}

export interface ThrottleStats {
  running: number;
  pending: number;
  pendingByKey: Record<string, number>;
  maxConcurrent: number;
  maxPending: number;
  isBackedUp: boolean;
}

/** Raised when a submission is rejected because too many operations are already waiting. */
export class ThrottleBackpressureError extends Error {
  readonly key: string;
  readonly maxPending: number;

  constructor(key: string, maxPending: number) {
    super(
      `Throttle queue is full: ${maxPending} operations are already waiting. ` +
        'Retry later or reduce the submission rate.',
    );
    this.name = 'ThrottleBackpressureError';
    this.key = key;
    this.maxPending = maxPending;
  }
}

/** Raised when throttle options are invalid. */
export class InvalidThrottleOptionError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidThrottleOptionError';
  }
}

interface Job {
  key: string;
  task: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

export class SdkThrottle {
  private readonly maxConcurrent: number;
  private readonly minIntervalMs: number;
  private readonly maxPending: number;
  private readonly onBackpressure: SdkThrottleOptions['onBackpressure'];
  private readonly now: () => number;

  /** Waiting jobs per key, in submission order. */
  private readonly queues = new Map<string, Job[]>();
  /** Keys in round-robin order. A key is present only while it has waiting jobs. */
  private keyOrder: string[] = [];
  private nextKeyIndex = 0;
  private pendingCount = 0;
  private running = 0;
  private lastStartAt = Number.NEGATIVE_INFINITY;
  private wakeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: SdkThrottleOptions = {}) {
    const maxConcurrent = options.maxConcurrent ?? 1;
    const minIntervalMs = options.minIntervalMs ?? 0;
    const maxPending = options.maxPending ?? Number.POSITIVE_INFINITY;
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new InvalidThrottleOptionError(`maxConcurrent must be an integer >= 1, received ${maxConcurrent}`);
    }
    if (!Number.isFinite(minIntervalMs) || minIntervalMs < 0) {
      throw new InvalidThrottleOptionError(`minIntervalMs must be a finite number >= 0, received ${minIntervalMs}`);
    }
    if (maxPending !== Number.POSITIVE_INFINITY && (!Number.isInteger(maxPending) || maxPending < 0)) {
      throw new InvalidThrottleOptionError(`maxPending must be an integer >= 0, received ${maxPending}`);
    }
    this.maxConcurrent = maxConcurrent;
    this.minIntervalMs = minIntervalMs;
    this.maxPending = maxPending;
    this.onBackpressure = options.onBackpressure;
    this.now = options.now ?? Date.now;
  }

  /**
   * Submits an operation under `key`. It starts when throttle rules allow and
   * its key's turn comes up. Rejects immediately with
   * {@link ThrottleBackpressureError} if the waiting queue is full.
   */
  run<T>(key: string, task: () => T | Promise<T>): Promise<T> {
    if (this.pendingCount >= this.maxPending) {
      this.onBackpressure?.({ key, pending: this.pendingCount, maxPending: this.maxPending });
      return Promise.reject(new ThrottleBackpressureError(key, this.maxPending));
    }
    return new Promise<T>((resolve, reject) => {
      let queue = this.queues.get(key);
      if (!queue) {
        queue = [];
        this.queues.set(key, queue);
        this.keyOrder.push(key);
      }
      queue.push({
        key,
        task: async () => task(),
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.pendingCount += 1;
      this.pump();
    });
  }

  /** Returns a snapshot of running and waiting work. */
  stats(): ThrottleStats {
    const pendingByKey: Record<string, number> = {};
    for (const [key, queue] of this.queues) {
      pendingByKey[key] = queue.length;
    }
    return {
      running: this.running,
      pending: this.pendingCount,
      pendingByKey,
      maxConcurrent: this.maxConcurrent,
      maxPending: this.maxPending,
      isBackedUp: this.pendingCount >= this.maxPending,
    };
  }

  private pump(): void {
    while (this.running < this.maxConcurrent && this.pendingCount > 0) {
      const now = this.now();
      const wait = this.lastStartAt + this.minIntervalMs - now;
      if (wait > 0) {
        this.scheduleWake(wait);
        return;
      }
      const job = this.takeNextJob();
      if (!job) return;
      this.lastStartAt = now;
      this.running += 1;
      this.execute(job);
    }
  }

  /** Picks the next job by round-robin across keys that have waiting work. */
  private takeNextJob(): Job | undefined {
    if (this.keyOrder.length === 0) return undefined;
    if (this.nextKeyIndex >= this.keyOrder.length) this.nextKeyIndex = 0;
    const key = this.keyOrder[this.nextKeyIndex] as string;
    const queue = this.queues.get(key) as Job[];
    const job = queue.shift() as Job;
    this.pendingCount -= 1;

    if (queue.length === 0) {
      this.queues.delete(key);
      this.keyOrder.splice(this.nextKeyIndex, 1);
      // The next key has moved into this index; do not advance.
    } else {
      this.nextKeyIndex += 1;
    }
    return job;
  }

  private execute(job: Job): void {
    job
      .task()
      .then(job.resolve, job.reject)
      .finally(() => {
        this.running -= 1;
        this.pump();
      });
  }

  private scheduleWake(delayMs: number): void {
    if (this.wakeTimer !== undefined) return;
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = undefined;
      this.pump();
    }, delayMs);
  }
}
