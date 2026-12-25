import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DuplicateTimeLockError,
  InvalidTimeLockScheduleError,
  MAX_TIMER_DELAY_MS,
  TimeLockCancelledError,
  TimeLockScheduler,
} from './timeLock';

describe('TimeLockScheduler', () => {
  afterEach(() => vi.useRealTimers());

  it('rejects invalid delay/executeAt values', () => {
    const scheduler = new TimeLockScheduler();
    expect(() => scheduler.schedule(() => 1, { delayMs: -1 })).toThrow(InvalidTimeLockScheduleError);
    expect(() => scheduler.schedule(() => 1, { executeAt: Number.NaN })).toThrow(
      InvalidTimeLockScheduleError,
    );
  });

  it('runs an operation after its delay and reports status', async () => {
    vi.useFakeTimers();
    const scheduler = new TimeLockScheduler();
    const handle = scheduler.schedule(() => 'done', { delayMs: 100 });
    expect(scheduler.get(handle.id)?.status).toBe('scheduled');
    expect(scheduler.pending().map((p) => p.id)).toEqual([handle.id]);

    await vi.advanceTimersByTimeAsync(100);
    await expect(handle.result).resolves.toBe('done');
    expect(scheduler.get(handle.id)).toBeUndefined();
  });

  it('runs at an absolute executeAt time given as a Date', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const scheduler = new TimeLockScheduler();
    const handle = scheduler.schedule(() => 'ok', { executeAt: new Date(now + 50) });
    await vi.advanceTimersByTimeAsync(50);
    await expect(handle.result).resolves.toBe('ok');
  });

  it('rejects with TimeLockCancelledError when cancelled before running', async () => {
    vi.useFakeTimers();
    const scheduler = new TimeLockScheduler();
    const handle = scheduler.schedule(() => 'never', { delayMs: 1000 });
    expect(handle.cancel()).toBe(true);
    expect(handle.cancel()).toBe(false);
    await expect(handle.result).rejects.toThrow(TimeLockCancelledError);
    expect(scheduler.get(handle.id)).toBeUndefined();
  });

  it('propagates operation failure as a rejected result', async () => {
    vi.useFakeTimers();
    const scheduler = new TimeLockScheduler();
    const handle = scheduler.schedule(() => {
      throw new Error('bad');
    }, { delayMs: 10 });
    await vi.advanceTimersByTimeAsync(10);
    await expect(handle.result).rejects.toThrow('bad');
  });

  it('throws DuplicateTimeLockError for a reused id', () => {
    vi.useFakeTimers();
    const scheduler = new TimeLockScheduler();
    scheduler.schedule(() => 1, { delayMs: 10, id: 'x' });
    expect(() => scheduler.schedule(() => 1, { delayMs: 10, id: 'x' })).toThrow(DuplicateTimeLockError);
  });

  it('cancelAll cancels every scheduled operation', async () => {
    vi.useFakeTimers();
    const scheduler = new TimeLockScheduler();
    const a = scheduler.schedule(() => 1, { delayMs: 10 });
    const b = scheduler.schedule(() => 2, { delayMs: 20 });
    expect(scheduler.cancelAll()).toBe(2);
    await expect(a.result).rejects.toThrow(TimeLockCancelledError);
    await expect(b.result).rejects.toThrow(TimeLockCancelledError);
    expect(scheduler.pending()).toEqual([]);
  });

  it('re-arms the timer when the delay exceeds MAX_TIMER_DELAY_MS', async () => {
    vi.useFakeTimers();
    const scheduler = new TimeLockScheduler();
    const handle = scheduler.schedule(() => 'later', { delayMs: MAX_TIMER_DELAY_MS + 1000 });
    await vi.advanceTimersByTimeAsync(MAX_TIMER_DELAY_MS);
    expect(scheduler.get(handle.id)?.status).toBe('scheduled');
    await vi.advanceTimersByTimeAsync(1000);
    await expect(handle.result).resolves.toBe('later');
  });
});
