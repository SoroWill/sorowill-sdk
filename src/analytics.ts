/**
 * Built-in analytics and reporting (#877).
 *
 * - **Event tracking**: {@link Analytics.track} records named events with
 *   properties. Properties that look like Stellar keys or contract IDs are
 *   redacted before storage, in line with the SDK's rules for sensitive data.
 * - **Report generation**: {@link Analytics.report} summarises a time range
 *   (totals, per-event counts, unique sessions, top events).
 * - **Dashboard data**: {@link Analytics.dashboard} returns time-bucketed series
 *   ready to hand to a chart, e.g. with `barChart` / `lineChart`.
 *
 * Everything stays in memory; ship events elsewhere with `onEvent` if needed.
 */

export interface AnalyticsEvent {
  name: string;
  /** Milliseconds since epoch. */
  at: number;
  sessionId?: string;
  properties: Record<string, string | number | boolean | null>;
}

export interface AnalyticsOptions {
  /** Maximum events kept (oldest dropped first). Default 10 000. */
  maxEvents?: number;
  now?: () => number;
  /** Called for every accepted event, e.g. to forward it to a backend. */
  onEvent?: (event: AnalyticsEvent) => void;
}

export interface AnalyticsReport {
  from: number;
  to: number;
  totalEvents: number;
  uniqueSessions: number;
  byEvent: Record<string, number>;
  topEvents: Array<{ name: string; count: number }>;
}

export interface DashboardSeries {
  bucketMs: number;
  /** Start time of each bucket. */
  buckets: number[];
  /** Event counts per bucket for each event name. */
  series: Record<string, number[]>;
  totals: Record<string, number>;
}

const STRKEY = /\b[GCSMTP][A-Z2-7]{55,68}\b/g;

function sanitize(value: string | number | boolean | null): string | number | boolean | null {
  return typeof value === 'string' ? value.replace(STRKEY, '[REDACTED]') : value;
}

export class Analytics {
  private events: AnalyticsEvent[] = [];
  private readonly maxEvents: number;
  private readonly now: () => number;

  constructor(private readonly options: AnalyticsOptions = {}) {
    this.maxEvents = options.maxEvents ?? 10_000;
    this.now = options.now ?? (() => Date.now());
  }

  track(name: string, properties: Record<string, string | number | boolean | null> = {}, sessionId?: string): AnalyticsEvent {
    const clean: AnalyticsEvent['properties'] = {};
    for (const [key, value] of Object.entries(properties)) clean[key] = sanitize(value);
    const event: AnalyticsEvent = { name, at: this.now(), properties: clean };
    if (sessionId !== undefined) event.sessionId = sessionId;
    this.events.push(event);
    if (this.events.length > this.maxEvents) this.events.splice(0, this.events.length - this.maxEvents);
    this.options.onEvent?.(event);
    return event;
  }

  /** Events in `[from, to]`, optionally filtered by name. */
  query(from = 0, to = Number.MAX_SAFE_INTEGER, name?: string): AnalyticsEvent[] {
    return this.events.filter((e) => e.at >= from && e.at <= to && (name === undefined || e.name === name));
  }

  report(from = 0, to: number = this.now(), topN = 5): AnalyticsReport {
    const inRange = this.query(from, to);
    const byEvent: Record<string, number> = {};
    const sessions = new Set<string>();
    for (const e of inRange) {
      byEvent[e.name] = (byEvent[e.name] ?? 0) + 1;
      if (e.sessionId !== undefined) sessions.add(e.sessionId);
    }
    const topEvents = Object.entries(byEvent)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1))
      .slice(0, topN);
    return { from, to, totalEvents: inRange.length, uniqueSessions: sessions.size, byEvent, topEvents };
  }

  dashboard(from: number, to: number, bucketMs: number): DashboardSeries {
    if (bucketMs <= 0 || to < from) throw new RangeError('Invalid dashboard range');
    const count = Math.max(1, Math.ceil((to - from + 1) / bucketMs));
    const buckets = Array.from({ length: count }, (_, i) => from + i * bucketMs);
    const series: Record<string, number[]> = {};
    const totals: Record<string, number> = {};
    for (const e of this.query(from, to)) {
      const row = (series[e.name] ??= new Array<number>(count).fill(0));
      const i = Math.min(count - 1, Math.floor((e.at - from) / bucketMs));
      row[i] = (row[i] as number) + 1;
      totals[e.name] = (totals[e.name] ?? 0) + 1;
    }
    return { bucketMs, buckets, series, totals };
  }

  clear(): void {
    this.events = [];
  }
}
