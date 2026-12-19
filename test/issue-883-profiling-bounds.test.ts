import { describe, expect, it } from 'vitest';
import { RotatingLogBuffer } from '../src/logRotation';

describe('SDK profiling resource bounds (#883)', () => {
  it('keeps retained log memory within both configured limits under sustained writes', () => {
    const buffer = new RotatingLogBuffer(3, 10);

    for (const entry of ['old', 'éé', 'middle', 'newest', 'x']) {
      buffer.addLog(entry);
      const stats = buffer.getStats();
      expect(stats.entryCount).toBeLessThanOrEqual(stats.maxEntries);
      expect(stats.totalBytes).toBeLessThanOrEqual(stats.maxTotalBytes);
    }

    expect(buffer.getLogs()).toEqual(['newest', 'x']);
    expect(buffer.getStats()).toMatchObject({ entryCount: 2, totalBytes: 7 });
  });

  it('releases retained entries and byte accounting when cleared', () => {
    const buffer = new RotatingLogBuffer(10, 100);
    buffer.addLog('sample log entry');

    buffer.clear();

    expect(buffer.getLogs()).toEqual([]);
    expect(buffer.getStats()).toMatchObject({
      entryCount: 0,
      totalBytes: 0,
      utilizationPercent: 0,
    });
  });
});
