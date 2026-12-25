import { describe, expect, it, vi } from 'vitest';
import { Analytics } from './analytics';

describe('Analytics', () => {
  it('tracks events, redacts Stellar-key-looking properties, and calls onEvent', () => {
    const onEvent = vi.fn();
    const now = 1000;
    const analytics = new Analytics({ now: () => now, onEvent });
    const event = analytics.track('login', { addr: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ23', ok: true });
    expect(event.properties.addr).toBe('[REDACTED]');
    expect(event.properties.ok).toBe(true);
    expect(onEvent).toHaveBeenCalledWith(event);
  });

  it('attaches a sessionId when given', () => {
    const analytics = new Analytics();
    const event = analytics.track('view', {}, 'sess-1');
    expect(event.sessionId).toBe('sess-1');
  });

  it('drops the oldest events once maxEvents is exceeded', () => {
    let now = 0;
    const analytics = new Analytics({ maxEvents: 2, now: () => now });
    analytics.track('a');
    now = 1;
    analytics.track('b');
    now = 2;
    analytics.track('c');
    expect(analytics.query().map((e) => e.name)).toEqual(['b', 'c']);
  });

  it('query filters by time range and name', () => {
    let now = 0;
    const analytics = new Analytics({ now: () => now });
    analytics.track('a');
    now = 10;
    analytics.track('b');
    expect(analytics.query(5, 20).map((e) => e.name)).toEqual(['b']);
    expect(analytics.query(0, 20, 'a').map((e) => e.name)).toEqual(['a']);
  });

  it('report summarizes totals, unique sessions, and top events', () => {
    let now = 0;
    const analytics = new Analytics({ now: () => now });
    analytics.track('a', {}, 's1');
    analytics.track('a', {}, 's2');
    analytics.track('b', {}, 's1');
    now = 100;
    const report = analytics.report(0, 100, 1);
    expect(report.totalEvents).toBe(3);
    expect(report.uniqueSessions).toBe(2);
    expect(report.byEvent).toEqual({ a: 2, b: 1 });
    expect(report.topEvents).toEqual([{ name: 'a', count: 2 }]);
  });

  it('dashboard buckets events over time and validates its range', () => {
    let now = 0;
    const analytics = new Analytics({ now: () => now });
    analytics.track('a');
    now = 1500;
    analytics.track('a');
    const dash = analytics.dashboard(0, 2000, 1000);
    expect(dash.buckets).toEqual([0, 1000, 2000]);
    expect(dash.series.a).toEqual([1, 1, 0]);
    expect(dash.totals.a).toBe(2);

    expect(() => analytics.dashboard(0, 100, 0)).toThrow(RangeError);
    expect(() => analytics.dashboard(100, 0, 10)).toThrow(RangeError);
  });

  it('clear removes all recorded events', () => {
    const analytics = new Analytics();
    analytics.track('a');
    analytics.clear();
    expect(analytics.query()).toEqual([]);
  });
});
