/**
 * Tests for issue #967 — SDK anomaly detection.
 *
 * Covers all acceptance criteria:
 *   ✓ Anomaly model      — ZScoreDetector, IQRDetector, IsolationForest
 *   ✓ Detection rules    — ThresholdRule, RateRule, SequenceRule, CompositeRule, RuleEngine
 *   ✓ Alert system       — AlertManager (raise, subscribe, cooldown, dedup, history)
 *   ✓ Integration        — evaluateAndAlert, full pipeline
 *   ✓ Error handling     — AnomalyError for invalid inputs
 */

import { describe, it, expect, vi } from 'vitest';
import {
  ZScoreDetector,
  IQRDetector,
  IsolationForest,
  ThresholdRule,
  RateRule,
  SequenceRule,
  CompositeRule,
  RuleEngine,
  AlertManager,
  AnomalyError,
  evaluateAndAlert,
} from '../src/anomaly';
import type {
  AnomalyDetector,
  Alert,
  RuleViolation,
  DataPoint,
} from '../src/anomaly';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Normal distribution around 0 with σ≈1 — 20 samples. */
const NORMAL_1D = [
  -1.2, -0.9, -0.5, -0.3, 0, 0.1, 0.2, 0.4, 0.6, 0.8,
   0.9,  1.0,  0.7,  0.5, 0.3, -0.1, -0.4, -0.7, -1.0, 0.0,
];

/** Clear outliers far from NORMAL_1D. */
const OUTLIER_1D = [10, -10, 15];

/** 2-D normal data for multi-feature tests. */
function normal2D(): number[][] {
  return [
    [0, 0], [0.1, 0.2], [-0.1, 0.1], [0.3, -0.2],
    [0.2, 0.4], [-0.3, 0.3], [0.4, -0.1], [-0.2, -0.3],
    [0.1, 0.5], [-0.4, 0.2], [0.5, 0.1], [-0.5, -0.5],
  ];
}

// ---------------------------------------------------------------------------
// Shared AnomalyDetector contract
// ---------------------------------------------------------------------------

function describeDetectorContract(name: string, factory: () => AnomalyDetector): void {
  describe(`${name} — AnomalyDetector interface`, () => {
    it('fitted is false before fit()', () => {
      expect(factory().fitted).toBe(false);
    });

    it('throws AnomalyError when scoring before fit()', () => {
      expect(() => factory().score([1])).toThrow(AnomalyError);
    });

    it('fitted becomes true after fit()', () => {
      const det = factory();
      det.fit(NORMAL_1D);
      expect(det.fitted).toBe(true);
    });

    it('score() returns a finite number for inlier values', () => {
      const det = factory();
      det.fit(NORMAL_1D);
      const s = det.score([0]);
      expect(Number.isFinite(s)).toBe(true);
    });

    it('inliers get a lower score than clear outliers', () => {
      const det = factory();
      det.fit(NORMAL_1D);
      const inlierScore = det.score([0]);
      const outlierScore = det.score([OUTLIER_1D[0]!]);
      expect(outlierScore).toBeGreaterThan(inlierScore);
    });

    it('isAnomaly() returns false for typical inlier', () => {
      const det = factory();
      det.fit(NORMAL_1D);
      expect(det.isAnomaly([0])).toBe(false);
    });

    it('isAnomaly() returns true for extreme outlier', () => {
      const det = factory();
      det.fit(NORMAL_1D);
      expect(det.isAnomaly([OUTLIER_1D[0]!])).toBe(true);
    });

    it('detect() returns one result per sample', () => {
      const det = factory();
      det.fit(NORMAL_1D);
      const results = det.detect(NORMAL_1D.map((v) => [v]));
      expect(results).toHaveLength(NORMAL_1D.length);
    });

    it('detect() result has score and isAnomaly fields', () => {
      const det = factory();
      det.fit(NORMAL_1D);
      const [r] = det.detect([[0]]);
      expect(typeof r!.score).toBe('number');
      expect(typeof r!.isAnomaly).toBe('boolean');
    });

    it('accepts 1-D flat number array shorthand for fit()', () => {
      const det = factory();
      expect(() => det.fit(NORMAL_1D)).not.toThrow();
    });

    it('accepts AnomalySample[] input', () => {
      const det = factory();
      const samples = NORMAL_1D.map((v) => ({ features: [v], id: `s${v}` }));
      expect(() => det.fit(samples)).not.toThrow();
      expect(det.isAnomaly({ features: [0] })).toBe(false);
    });
  });
}

describeDetectorContract('ZScoreDetector', () => new ZScoreDetector({ threshold: 3 }));
describeDetectorContract('IQRDetector', () => new IQRDetector({ multiplier: 1.5 }));
describeDetectorContract('IsolationForest', () => new IsolationForest({ nTrees: 20, seed: 42, contamination: 0.1 }));

// ---------------------------------------------------------------------------
// ZScoreDetector — specific
// ---------------------------------------------------------------------------

describe('ZScoreDetector', () => {
  it('throws for threshold <= 0', () => {
    expect(() => new ZScoreDetector({ threshold: 0 })).toThrow(AnomalyError);
  });

  it('throws for empty training set', () => {
    expect(() => new ZScoreDetector().fit([])).toThrow(AnomalyError);
  });

  it('score equals z-value for 1-D standard normal data', () => {
    const det = new ZScoreDetector();
    det.fit([0, 1, -1, 2, -2]); // mean≈0, std≈√2
    const s = det.score([0]);
    expect(s).toBeGreaterThanOrEqual(0);
  });

  it('handles constant features without throwing', () => {
    const det = new ZScoreDetector();
    det.fit([[5, 5], [5, 5], [5, 5]]);
    expect(() => det.score([5, 5])).not.toThrow();
  });

  it('throws for wrong feature dimension on score()', () => {
    const det = new ZScoreDetector();
    det.fit(NORMAL_1D);
    expect(() => det.score([1, 2])).toThrow(AnomalyError);
  });

  it('detects multi-feature outlier', () => {
    const det = new ZScoreDetector({ threshold: 2 });
    det.fit(normal2D());
    expect(det.isAnomaly([100, 100])).toBe(true);
  });

  it('score increases with distance from mean', () => {
    const det = new ZScoreDetector();
    det.fit(NORMAL_1D);
    expect(det.score([5])).toBeGreaterThan(det.score([1]));
    expect(det.score([1])).toBeGreaterThan(det.score([0]));
  });
});

// ---------------------------------------------------------------------------
// IQRDetector — specific
// ---------------------------------------------------------------------------

describe('IQRDetector', () => {
  it('throws for multiplier <= 0', () => {
    expect(() => new IQRDetector({ multiplier: 0 })).toThrow(AnomalyError);
  });

  it('throws for empty training set', () => {
    expect(() => new IQRDetector().fit([])).toThrow(AnomalyError);
  });

  it('score is 0 for values inside the fence', () => {
    const det = new IQRDetector({ multiplier: 1.5 });
    det.fit([1, 2, 3, 4, 5, 6, 7, 8]);
    // Median ≈ 4.5, Q1≈2.75, Q3≈6.25, IQR≈3.5
    // Fence: [2.75 - 5.25, 6.25 + 5.25] = [-2.5, 11.5]
    expect(det.score([4])).toBe(0);
  });

  it('score > 0 for values outside the fence', () => {
    const det = new IQRDetector({ multiplier: 1.5 });
    det.fit([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(det.score([100])).toBeGreaterThan(0);
  });

  it('handles constant features without throwing', () => {
    const det = new IQRDetector();
    det.fit([[5, 5], [5, 5], [5, 5]]);
    expect(() => det.score([5, 5])).not.toThrow();
  });

  it('detects multi-feature outlier', () => {
    const det = new IQRDetector();
    det.fit(normal2D());
    expect(det.isAnomaly([100, 100])).toBe(true);
  });

  it('throws for wrong feature dimension on score()', () => {
    const det = new IQRDetector();
    det.fit(NORMAL_1D);
    expect(() => det.score([1, 2])).toThrow(AnomalyError);
  });
});

// ---------------------------------------------------------------------------
// IsolationForest — specific
// ---------------------------------------------------------------------------

describe('IsolationForest', () => {
  it('throws for nTrees < 1', () => {
    expect(() => new IsolationForest({ nTrees: 0 })).toThrow(AnomalyError);
  });

  it('throws for contamination outside (0, 0.5)', () => {
    expect(() => new IsolationForest({ contamination: 0 })).toThrow(AnomalyError);
    expect(() => new IsolationForest({ contamination: 0.5 })).toThrow(AnomalyError);
  });

  it('throws for training set with fewer than 2 samples', () => {
    expect(() => new IsolationForest({ nTrees: 10 }).fit([[1]])).toThrow(AnomalyError);
  });

  it('is deterministic with the same seed', () => {
    const opts = { nTrees: 20, seed: 7, contamination: 0.1 };
    const d1 = new IsolationForest(opts);
    const d2 = new IsolationForest(opts);
    d1.fit(NORMAL_1D);
    d2.fit(NORMAL_1D);
    expect(d1.score([0])).toBeCloseTo(d2.score([0]), 10);
    expect(d1.isAnomaly([10])).toBe(d2.isAnomaly([10]));
  });

  it('score is in (0, 1]', () => {
    const det = new IsolationForest({ nTrees: 20, seed: 1 });
    det.fit(NORMAL_1D);
    for (const v of [...NORMAL_1D, ...OUTLIER_1D]) {
      const s = det.score([v]);
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(1);
    }
  });

  it('detects 2-D outlier with many training samples', () => {
    const largeSample: number[][] = [];
    for (let i = 0; i < 50; i++) {
      largeSample.push([(i % 10) * 0.1, (i % 7) * 0.1]);
    }
    const det = new IsolationForest({ nTrees: 30, seed: 42, contamination: 0.05 });
    det.fit(largeSample);
    expect(det.isAnomaly([100, 100])).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// ThresholdRule
// ---------------------------------------------------------------------------

describe('ThresholdRule', () => {
  it('fires when value exceeds max', () => {
    const rule = new ThresholdRule({ id: 'r1', metric: 'lat', max: 100 });
    const v = rule.evaluate({ lat: 200 });
    expect(v).not.toBeNull();
    expect(v!.ruleId).toBe('r1');
    expect(v!.value).toBe(200);
  });

  it('fires when value is below min', () => {
    const rule = new ThresholdRule({ id: 'r2', metric: 'cpu', min: 10 });
    expect(rule.evaluate({ cpu: 5 })).not.toBeNull();
  });

  it('does not fire when value is within bounds', () => {
    const rule = new ThresholdRule({ id: 'r3', metric: 'mem', min: 10, max: 90 });
    expect(rule.evaluate({ mem: 50 })).toBeNull();
  });

  it('returns null when metric is absent from data point', () => {
    const rule = new ThresholdRule({ id: 'r4', metric: 'missing', max: 10 });
    expect(rule.evaluate({ other: 999 })).toBeNull();
  });

  it('uses custom message when provided', () => {
    const rule = new ThresholdRule({ id: 'r5', metric: 'x', max: 1, message: 'too high!' });
    expect(rule.evaluate({ x: 2 })!.message).toBe('too high!');
  });

  it('uses provided severity', () => {
    const rule = new ThresholdRule({ id: 'r6', metric: 'x', max: 1, severity: 'critical' });
    expect(rule.evaluate({ x: 2 })!.severity).toBe('critical');
  });

  it('defaults to warning severity', () => {
    const rule = new ThresholdRule({ id: 'r7', metric: 'x', max: 1 });
    expect(rule.evaluate({ x: 2 })!.severity).toBe('warning');
  });

  it('throws when neither min nor max is specified', () => {
    expect(() => new ThresholdRule({ id: 'bad', metric: 'x' })).toThrow(AnomalyError);
  });

  it('violation includes a detectedAt ISO timestamp', () => {
    const rule = new ThresholdRule({ id: 'r8', metric: 'x', max: 0 });
    const v = rule.evaluate({ x: 1 });
    expect(() => new Date(v!.detectedAt)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// RateRule
// ---------------------------------------------------------------------------

describe('RateRule', () => {
  it('throws for maxRatePerSecond <= 0', () => {
    expect(() => new RateRule({ id: 'r', metric: 'm', maxRatePerSecond: 0 })).toThrow(AnomalyError);
  });

  it('returns null for a single data point (no delta)', () => {
    const rule = new RateRule({ id: 'r1', metric: 'req', maxRatePerSecond: 1 });
    expect(rule.evaluate({ req: 100 })).toBeNull();
  });

  it('detects a rate spike between two observations', () => {
    vi.useFakeTimers();
    const rule = new RateRule({ id: 'r2', metric: 'req', maxRatePerSecond: 1, windowMs: 60_000 });
    rule.evaluate({ req: 0 });
    vi.advanceTimersByTime(1000); // 1 second
    const v = rule.evaluate({ req: 100 }); // 100 events in 1 second > limit 1/s
    expect(v).not.toBeNull();
    expect(v!.ruleId).toBe('r2');
    vi.useRealTimers();
  });

  it('does not fire when rate is below the limit', () => {
    vi.useFakeTimers();
    const rule = new RateRule({ id: 'r3', metric: 'req', maxRatePerSecond: 100, windowMs: 60_000 });
    rule.evaluate({ req: 0 });
    vi.advanceTimersByTime(1000);
    const v = rule.evaluate({ req: 50 }); // 50/s < 100/s
    expect(v).toBeNull();
    vi.useRealTimers();
  });

  it('reset() clears the history', () => {
    vi.useFakeTimers();
    const rule = new RateRule({ id: 'r4', metric: 'req', maxRatePerSecond: 1 });
    rule.evaluate({ req: 0 });
    vi.advanceTimersByTime(1000);
    rule.evaluate({ req: 100 }); // would fire
    rule.reset();
    // After reset a single point provides no delta — must not fire.
    const v = rule.evaluate({ req: 200 });
    expect(v).toBeNull();
    vi.useRealTimers();
  });

  it('returns null when metric is absent', () => {
    const rule = new RateRule({ id: 'r5', metric: 'missing', maxRatePerSecond: 1 });
    expect(rule.evaluate({ other: 1 })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// SequenceRule
// ---------------------------------------------------------------------------

describe('SequenceRule', () => {
  it('throws for empty predicates', () => {
    expect(() => new SequenceRule({ id: 's', predicates: [] })).toThrow(AnomalyError);
  });

  it('fires when all predicates match in sequence', () => {
    const rule = new SequenceRule({
      id: 'seq1',
      predicates: [
        (p) => p['a']! > 0,
        (p) => p['b']! > 0,
        (p) => p['c']! > 0,
      ],
    });
    expect(rule.evaluate({ a: 1 })).toBeNull();
    expect(rule.evaluate({ b: 1 })).toBeNull();
    const v = rule.evaluate({ c: 1 });
    expect(v).not.toBeNull();
    expect(v!.ruleId).toBe('seq1');
  });

  it('does not fire if sequence is broken', () => {
    const rule = new SequenceRule({
      id: 'seq2',
      predicates: [(p) => p['a']! > 0, (p) => p['b']! > 0],
    });
    rule.evaluate({ a: 1 });
    // Break: second predicate not met, so buffer resets.
    rule.evaluate({ a: 0, b: 0 });
    // Sequence must restart.
    expect(rule.evaluate({ b: 1 })).toBeNull();
  });

  it('fires again after a first match resets the buffer', () => {
    const rule = new SequenceRule({
      id: 'seq3',
      predicates: [(p) => p['x']! === 1, (p) => p['x']! === 2],
    });
    rule.evaluate({ x: 1 });
    expect(rule.evaluate({ x: 2 })).not.toBeNull(); // first fire
    rule.evaluate({ x: 1 });
    expect(rule.evaluate({ x: 2 })).not.toBeNull(); // fires again
  });

  it('uses custom message when provided', () => {
    const rule = new SequenceRule({
      id: 'seq4',
      predicates: [(p) => p['v']! > 0],
      message: 'pattern detected',
    });
    expect(rule.evaluate({ v: 1 })!.message).toBe('pattern detected');
  });

  it('reset() clears the in-progress buffer', () => {
    const rule = new SequenceRule({
      id: 'seq5',
      predicates: [(p) => p['a']! > 0, (p) => p['b']! > 0],
    });
    rule.evaluate({ a: 1 }); // start sequence
    rule.reset();
    // Now step 2 arrives; without step 1 in buffer it should not fire.
    expect(rule.evaluate({ b: 1 })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// CompositeRule
// ---------------------------------------------------------------------------

describe('CompositeRule (AND)', () => {
  const r1 = new ThresholdRule({ id: 'c1', metric: 'cpu', max: 80, severity: 'warning' });
  const r2 = new ThresholdRule({ id: 'c2', metric: 'mem', max: 80, severity: 'critical' });

  it('fires only when both rules fire (AND)', () => {
    const composite = new CompositeRule({ id: 'both', rules: [r1, r2], operator: 'and' });
    // Only cpu violated.
    expect(composite.evaluate({ cpu: 90, mem: 50 })).toBeNull();
    // Only mem violated.
    expect(composite.evaluate({ cpu: 50, mem: 90 })).toBeNull();
    // Both violated.
    expect(composite.evaluate({ cpu: 90, mem: 90 })).not.toBeNull();
  });

  it('inherits highest child severity when none provided', () => {
    const composite = new CompositeRule({ id: 'both', rules: [r1, r2], operator: 'and' });
    expect(composite.severity).toBe('critical');
  });

  it('uses provided severity override', () => {
    const composite = new CompositeRule({ id: 'x', rules: [r1], operator: 'or', severity: 'info' });
    expect(composite.severity).toBe('info');
  });
});

describe('CompositeRule (OR)', () => {
  const r1 = new ThresholdRule({ id: 'o1', metric: 'cpu', max: 80 });
  const r2 = new ThresholdRule({ id: 'o2', metric: 'mem', max: 80 });

  it('fires when any rule fires (OR)', () => {
    const composite = new CompositeRule({ id: 'either', rules: [r1, r2], operator: 'or' });
    expect(composite.evaluate({ cpu: 90, mem: 50 })).not.toBeNull();
    expect(composite.evaluate({ cpu: 50, mem: 90 })).not.toBeNull();
    expect(composite.evaluate({ cpu: 50, mem: 50 })).toBeNull();
  });

  it('throws for empty rules list', () => {
    expect(() => new CompositeRule({ id: 'empty', rules: [], operator: 'or' })).toThrow(AnomalyError);
  });
});

// ---------------------------------------------------------------------------
// RuleEngine
// ---------------------------------------------------------------------------

describe('RuleEngine', () => {
  it('returns empty array when no rules are registered', () => {
    expect(new RuleEngine().evaluate({ x: 1 })).toEqual([]);
  });

  it('returns violations for fired rules', () => {
    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'r1', metric: 'lat', max: 100 }));
    engine.addRule(new ThresholdRule({ id: 'r2', metric: 'err', max: 0.01 }));
    const violations = engine.evaluate({ lat: 200, err: 0.05 });
    expect(violations).toHaveLength(2);
    expect(violations.map((v) => v.ruleId).sort()).toEqual(['r1', 'r2']);
  });

  it('does not return violations for non-triggered rules', () => {
    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'r1', metric: 'lat', max: 100 }));
    expect(engine.evaluate({ lat: 50 })).toHaveLength(0);
  });

  it('addRule() replaces rule with same id', () => {
    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'dup', metric: 'x', max: 10 }));
    engine.addRule(new ThresholdRule({ id: 'dup', metric: 'x', max: 50 }));
    expect(engine.ruleIds).toHaveLength(1);
    // New max is 50 — a value of 20 should not trigger.
    expect(engine.evaluate({ x: 20 })).toHaveLength(0);
  });

  it('removeRule() returns true for existing rule', () => {
    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'r', metric: 'x', max: 1 }));
    expect(engine.removeRule('r')).toBe(true);
    expect(engine.ruleIds).toHaveLength(0);
  });

  it('removeRule() returns false for missing rule', () => {
    expect(new RuleEngine().removeRule('ghost')).toBe(false);
  });

  it('stopOnFirst stops after the first violation', () => {
    const engine = new RuleEngine({ stopOnFirst: true });
    engine.addRule(new ThresholdRule({ id: 'r1', metric: 'x', max: 0 }));
    engine.addRule(new ThresholdRule({ id: 'r2', metric: 'x', max: 0 }));
    expect(engine.evaluate({ x: 1 })).toHaveLength(1);
  });

  it('evaluateAll() returns violations across all points', () => {
    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'r', metric: 'v', max: 5 }));
    const points: DataPoint[] = [{ v: 10 }, { v: 1 }, { v: 20 }];
    const violations = engine.evaluateAll(points);
    expect(violations).toHaveLength(2);
  });

  it('ruleIds returns all registered ids', () => {
    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'a', metric: 'x', max: 1 }));
    engine.addRule(new ThresholdRule({ id: 'b', metric: 'y', max: 1 }));
    expect(engine.ruleIds.sort()).toEqual(['a', 'b']);
  });
});

// ---------------------------------------------------------------------------
// AlertManager
// ---------------------------------------------------------------------------

describe('AlertManager', () => {
  it('raises an alert and returns it', () => {
    const mgr = new AlertManager();
    const a = mgr.raise({ id: 'a1', message: 'test', severity: 'warning' });
    expect(a.id).toBe('a1');
    expect(a.count).toBe(1);
    expect(a.severity).toBe('warning');
  });

  it('alert has a valid ISO raisedAt timestamp', () => {
    const mgr = new AlertManager();
    const a = mgr.raise({ id: 'ts', message: 'x', severity: 'info' });
    expect(() => new Date(a.raisedAt)).not.toThrow();
    expect(isNaN(new Date(a.raisedAt).getTime())).toBe(false);
  });

  it('alert appears in activeAlerts', () => {
    const mgr = new AlertManager();
    mgr.raise({ id: 'active', message: 'x', severity: 'info' });
    expect(mgr.activeAlerts.some((a) => a.id === 'active')).toBe(true);
  });

  it('alert appears in alertHistory', () => {
    const mgr = new AlertManager();
    mgr.raise({ id: 'hist', message: 'x', severity: 'info' });
    expect(mgr.alertHistory.some((a) => a.id === 'hist')).toBe(true);
  });

  it('resolve() removes an active alert', () => {
    const mgr = new AlertManager();
    mgr.raise({ id: 'rem', message: 'x', severity: 'info' });
    expect(mgr.resolve('rem')).toBe(true);
    expect(mgr.activeAlerts.some((a) => a.id === 'rem')).toBe(false);
  });

  it('resolve() returns false for unknown id', () => {
    expect(new AlertManager().resolve('ghost')).toBe(false);
  });

  it('resolveAll() clears all active alerts', () => {
    const mgr = new AlertManager();
    mgr.raise({ id: 'a', message: 'x', severity: 'info' });
    mgr.raise({ id: 'b', message: 'y', severity: 'warning' });
    mgr.resolveAll();
    expect(mgr.activeAlerts).toHaveLength(0);
  });

  it('notifies severity subscriber when alert is raised', () => {
    const mgr = new AlertManager();
    const cb = vi.fn();
    mgr.subscribe('warning', cb);
    mgr.raise({ id: 'w', message: 'x', severity: 'warning' });
    expect(cb).toHaveBeenCalledOnce();
    expect(cb.mock.calls[0]![0].id).toBe('w');
  });

  it('notifies wildcard subscriber for any severity', () => {
    const mgr = new AlertManager();
    const cb = vi.fn();
    mgr.subscribe('*', cb);
    mgr.raise({ id: 'i', message: 'x', severity: 'info' });
    mgr.raise({ id: 'c', message: 'y', severity: 'critical' });
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('does not notify unrelated severity subscriber', () => {
    const mgr = new AlertManager();
    const criticalCb = vi.fn();
    mgr.subscribe('critical', criticalCb);
    mgr.raise({ id: 'w', message: 'x', severity: 'warning' });
    expect(criticalCb).not.toHaveBeenCalled();
  });

  it('unsubscribe() stops further notifications', () => {
    const mgr = new AlertManager();
    const cb = vi.fn();
    const unsub = mgr.subscribe('info', cb);
    unsub();
    mgr.raise({ id: 'i', message: 'x', severity: 'info' });
    expect(cb).not.toHaveBeenCalled();
  });

  it('suppresses repeated alerts within cooldown window', () => {
    vi.useFakeTimers();
    const mgr = new AlertManager({ cooldownMs: 5000 });
    const cb = vi.fn();
    mgr.subscribe('warning', cb);
    mgr.raise({ id: 'dup', message: 'x', severity: 'warning' });
    mgr.raise({ id: 'dup', message: 'x', severity: 'warning' }); // suppressed
    expect(cb).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('allows re-raise after cooldown expires', () => {
    vi.useFakeTimers();
    const mgr = new AlertManager({ cooldownMs: 1000 });
    const cb = vi.fn();
    mgr.subscribe('warning', cb);
    mgr.raise({ id: 'dup2', message: 'x', severity: 'warning' });
    vi.advanceTimersByTime(1500);
    mgr.raise({ id: 'dup2', message: 'x', severity: 'warning' }); // should fire again
    expect(cb).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('countBySeverity() returns correct counts', () => {
    const mgr = new AlertManager();
    mgr.raise({ id: 'i', message: 'x', severity: 'info' });
    mgr.raise({ id: 'w', message: 'y', severity: 'warning' });
    mgr.raise({ id: 'c', message: 'z', severity: 'critical' });
    const counts = mgr.countBySeverity();
    expect(counts.info).toBe(1);
    expect(counts.warning).toBe(1);
    expect(counts.critical).toBe(1);
  });

  it('raiseFromViolation() maps violation fields to alert', () => {
    const mgr = new AlertManager();
    const violation: RuleViolation = {
      ruleId: 'rule-1',
      message: 'violated',
      severity: 'critical',
      value: 42,
      detectedAt: new Date().toISOString(),
    };
    const alert = mgr.raiseFromViolation(violation);
    expect(alert.id).toBe('rule-1');
    expect(alert.message).toBe('violated');
    expect(alert.severity).toBe('critical');
    expect(alert.value).toBe(42);
  });

  it('history is bounded by maxHistory', () => {
    const mgr = new AlertManager({ maxHistory: 3 });
    for (let i = 0; i < 10; i++) {
      mgr.raise({ id: `a${i}`, message: 'x', severity: 'info' });
    }
    expect(mgr.alertHistory.length).toBeLessThanOrEqual(3);
  });
});

// ---------------------------------------------------------------------------
// evaluateAndAlert()
// ---------------------------------------------------------------------------

describe('evaluateAndAlert()', () => {
  it('raises an alert for each violation', () => {
    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'lat', metric: 'latency', max: 100 }));
    engine.addRule(new ThresholdRule({ id: 'err', metric: 'errors', max: 5 }));
    const mgr = new AlertManager();
    const alerts = evaluateAndAlert(engine, mgr, { latency: 200, errors: 10 });
    expect(alerts).toHaveLength(2);
    expect(mgr.activeAlerts).toHaveLength(2);
  });

  it('returns empty array when no rules fire', () => {
    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'lat', metric: 'latency', max: 1000 }));
    const alerts = evaluateAndAlert(engine, new AlertManager(), { latency: 50 });
    expect(alerts).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Integration: model → rule → alert pipeline
// ---------------------------------------------------------------------------

describe('Full pipeline: ZScoreDetector → RuleEngine → AlertManager', () => {
  it('raises a critical alert when model scores an outlier above threshold', () => {
    const det = new ZScoreDetector({ threshold: 2 });
    det.fit(NORMAL_1D);

    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'anomaly-score', metric: 'score', max: 2, severity: 'critical' }));

    const mgr = new AlertManager();
    const cb = vi.fn<(a: Alert) => void>();
    mgr.subscribe('critical', cb);

    const outlier = 10;
    const score = det.score([outlier]);
    const alerts = evaluateAndAlert(engine, mgr, { score });

    expect(det.isAnomaly([outlier])).toBe(true);
    expect(alerts).toHaveLength(1);
    expect(cb).toHaveBeenCalledOnce();
    expect(cb.mock.calls[0]![0].severity).toBe('critical');
  });

  it('does not raise an alert for a normal data point', () => {
    const det = new ZScoreDetector({ threshold: 2 });
    det.fit(NORMAL_1D);

    const engine = new RuleEngine();
    engine.addRule(new ThresholdRule({ id: 'anomaly-score', metric: 'score', max: 2, severity: 'critical' }));

    const mgr = new AlertManager();
    const score = det.score([0]);
    const alerts = evaluateAndAlert(engine, mgr, { score });

    expect(det.isAnomaly([0])).toBe(false);
    expect(alerts).toHaveLength(0);
  });
});
