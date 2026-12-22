/**
 * Time-locked SDK operations (#946).
 *
 * {@link TimeLockScheduler} defers an operation until a point in time. An
 * operation can be scheduled with a relative delay (`delayMs`) or an absolute
 * execution time (`executeAt`). Scheduled operations can be cancelled before
 * they run, and their status can be inspected.
 *
 * Delays longer than the maximum `setTimeout` duration are handled by
 * re-arming the timer until the target time is reached.
 */

/** Largest delay a single `setTimeout` call supports (about 24.8 days). */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

export type TimeLockStatus = 'scheduled' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface TimeLockScheduleOptions {
  /** Relative delay in milliseconds before execution. Must be a finite number >= 0. */
  delayMs?: number;
  /** Absolute execution time as epoch milliseconds or a `Date`. */
  executeAt?: number | Date;
  /** Optional identifier. A unique id is generated when omitted. */
  id?: string;
}

export interface ScheduledTimeLock<T = unknown> {
  readonly id: string;
  /** Epoch milliseconds at which the operation will run. */
  readonly executeAt: number;
  /** Resolves with the operation's result once it has run. */
  readonly result: Promise<T>;
  /** Cancels the operation if it has not started. Returns true if cancelled. */
  cancel(): boolean;
}

export interface TimeLockInfo {
  id: string;
  executeAt: number;
  status: TimeLockStatus;
}

/** Raised when a time-locked operation is cancelled before it runs. */
export class TimeLockCancelledError extends Error {
  readonly id: string;

  constructor(id: string) {
    super(`Time-locked operation "${id}" was cancelled before execution`);
    this.name = 'TimeLockCancelledError';
    this.id = id;
  }
}

/** Raised when a time-lock is created with an id that is already scheduled. */
export class DuplicateTimeLockError extends Error {
  readonly id: string;

  constructor(id: string) {
    super(`A time-locked operation with id "${id}" is already scheduled`);
    this.name = 'DuplicateTimeLockError';
    this.id = id;
  }
}

/** Raised when the delay or execution time is not a valid value. */
export class InvalidTimeLockScheduleError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTimeLockScheduleError';
  }
}

interface Entry {
  id: string;
  executeAt: number;
  status: TimeLockStatus;
  timer: ReturnType<typeof setTimeout> | undefined;
  reject: (reason: unknown) => void;
  resolve: (value: unknown) => void;
}

export interface TimeLockSchedulerOptions {
  /** Clock source in epoch milliseconds. Defaults to `Date.now`. Useful for tests. */
  now?: () => number;
}

export class TimeLockScheduler {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;
  private counter = 0;

  constructor(options: TimeLockSchedulerOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  /**
   * Schedules `operation` to run after a delay or at an absolute time. If both
   * are given, the later of the two is used.
   */
  schedule<T>(
    operation: () => T | Promise<T>,
    options: TimeLockScheduleOptions,
  ): ScheduledTimeLock<T> {
    const executeAt = this.resolveExecuteAt(options);
    const id = options.id ?? this.nextId();
    if (this.entries.has(id)) {
      throw new DuplicateTimeLockError(id);
    }

    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const result = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // Avoid unhandled-rejection noise when callers only use cancel().
    result.catch(() => undefined);

    const entry: Entry = {
      id,
      executeAt,
      status: 'scheduled',
      timer: undefined,
      resolve: resolve as (value: unknown) => void,
      reject,
    };
    this.entries.set(id, entry);
    this.arm(entry, operation as () => unknown);

    return {
      id,
      executeAt,
      result,
      cancel: () => this.cancel(id),
    };
  }

  /** Cancels a scheduled operation that has not started. Returns true if cancelled. */
  cancel(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.status !== 'scheduled') {
      return false;
    }
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
    }
    entry.status = 'cancelled';
    entry.reject(new TimeLockCancelledError(id));
    this.entries.delete(id);
    return true;
  }

  /** Returns the status of a time-lock by id, or undefined if unknown or finished and pruned. */
  get(id: string): TimeLockInfo | undefined {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    return { id: entry.id, executeAt: entry.executeAt, status: entry.status };
  }

  /** Lists operations that are still waiting to run. */
  pending(): TimeLockInfo[] {
    return [...this.entries.values()]
      .filter((e) => e.status === 'scheduled')
      .map((e) => ({ id: e.id, executeAt: e.executeAt, status: e.status }))
      .sort((a, b) => a.executeAt - b.executeAt);
  }

  /** Cancels every scheduled operation. Returns the number cancelled. */
  cancelAll(): number {
    let count = 0;
    for (const id of [...this.entries.keys()]) {
      if (this.cancel(id)) count++;
    }
    return count;
  }

  private resolveExecuteAt(options: TimeLockScheduleOptions): number {
    const now = this.now();
    let target = now;
    if (options.delayMs !== undefined) {
      if (!Number.isFinite(options.delayMs) || options.delayMs < 0) {
        throw new InvalidTimeLockScheduleError(
          `delayMs must be a finite number >= 0, received ${options.delayMs}`,
        );
      }
      target = Math.max(target, now + options.delayMs);
    }
    if (options.executeAt !== undefined) {
      const at = options.executeAt instanceof Date ? options.executeAt.getTime() : options.executeAt;
      if (!Number.isFinite(at)) {
        throw new InvalidTimeLockScheduleError('executeAt must be a valid time');
      }
      target = Math.max(target, at);
    }
    return target;
  }

  private arm(entry: Entry, operation: () => unknown): void {
    const remaining = entry.executeAt - this.now();
    const wait = Math.min(Math.max(remaining, 0), MAX_TIMER_DELAY_MS);
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (entry.status !== 'scheduled') return;
      if (this.now() < entry.executeAt) {
        // Long delay: the timer was clamped, so re-arm for the rest of the wait.
        this.arm(entry, operation);
        return;
      }
      void this.run(entry, operation);
    }, wait);
  }

  private async run(entry: Entry, operation: () => unknown): Promise<void> {
    entry.status = 'running';
    try {
      const value = await operation();
      entry.status = 'completed';
      entry.resolve(value);
    } catch (error) {
      entry.status = 'failed';
      entry.reject(error);
    } finally {
      this.entries.delete(entry.id);
    }
  }

  private nextId(): string {
    this.counter += 1;
    return `timelock-${this.counter}`;
  }
}
