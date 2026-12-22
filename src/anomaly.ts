/**
 * SDK anomaly detection (#967).
 *
 * Detects anomalous SDK items through three complementary models, a
 * composable rule engine, and an alert management system.
 *
 * ## Models
 * | Class | Algorithm | Best for |
 * |---|---|---|
 * | {@link ZScoreDetector} | Z-score (mean ± k·σ) | Normally-distributed single metrics |
 * | {@link IQRDetector} | Inter-quartile range | Skewed distributions, robust to outliers |
 * | {@link IsolationForest} | Random isolation trees | High-dimensional, mixed features |
 *
 * ## Detection rules
 * - {@link ThresholdRule} — fires when a numeric value crosses a bound
 * - {@link RateRule} — fires when a per-second rate exceeds a limit
 * - {@link SequenceRule} — fires when a pattern of values matches a predicate sequence
 * - {@link CompositeRule} — AND / OR composition of other rules
 * - {@link RuleEngine} — evaluates a registry of rules against incoming data points
 *
 * ## Alert system
 * - {@link AlertManager} — severity routing, subscriber callbacks, deduplication, and cooldown
 *
 * @example
 * ```ts
 * import { ZScoreDetector, RuleEngine, ThresholdRule, AlertManager } from '@sorowill/sdk';
 *
 * const model = new ZScoreDetector({ threshold: 3 });
 * model.fit([1, 1.1, 0.9, 1.05, 1.02]);
 * console.log(model.score(10));   // high anomaly score
 * console.log(model.isAnomaly(10)); // true
 *
 * const engine = new RuleEngine();
 * engine.addRule(new ThresholdRule({ id: 'high-latency', metric: 'latency', max: 500 }));
 * const violations = engine.evaluate({ latency: 600 });
 *
 * const alerts = new AlertManager();
 * alerts.subscribe('critical', (a) => console.error('CRITICAL', a));
 * alerts.raise({ id: 'high-latency', message: 'Latency spike', severity: 'critical', value: 600 });
 * ```
 */

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

/** A numeric feature sample used by anomaly models. */
export interface AnomalySample {
  /** Numeric feature vector. All samples in one session must share the same length. */
  features: number[];
  /** Optional identifier for diagnostics. */
  id?: string;
}

/** Result returned by {@link AnomalyDetector.detect}. */
export interface DetectionResult {
  sample: AnomalySample;
  /** Anomaly score. Higher means more anomalous; scale is model-specific. */
  score: number;
  /** True when the score exceeds the model's configured threshold. */
  isAnomaly: boolean;
}

/** Common interface implemented by every anomaly model. */
export interface AnomalyDetector {
  /**
   * Fit the model to normal (inlier) training samples.
   * Accepts a flat `number[]` (1-D shorthand), `number[][]`, or `AnomalySample[]`.
   */
  fit(samples: AnomalySample[] | number[] | number[][]): void;
  /** Compute an anomaly score for a single sample. Higher = more anomalous. */
  score(sample: AnomalySample | number[]): number;
  /** True when the score exceeds the model's threshold. */
  isAnomaly(sample: AnomalySample | number[]): boolean;
  /** Compute scores and anomaly flags for many samples at once. */
  detect(samples: AnomalySample[] | number[] | number[][]): DetectionResult[];
  /** True once {@link fit} has been called with valid data. */
  readonly fitted: boolean;
}

/** Thrown when a model or rule receives invalid inputs. */
export class AnomalyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnomalyError';
  }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function toVector(sample: AnomalySample | number[]): number[] {
  return Array.isArray(sample) ? sample : sample.features;
}

function toSample(raw: AnomalySample | number[]): AnomalySample {
  return Array.isArray(raw) ? { features: raw } : raw;
}

function mean(values: number[]): number {
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function stddev(values: number[], mu: number): number {
  const variance = values.reduce((s, v) => s + (v - mu) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

/** LCG PRNG for reproducible random trees. */
function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return (): number => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

// ---------------------------------------------------------------------------
// 1. Z-Score Detector
// ---------------------------------------------------------------------------

/** Options for {@link ZScoreDetector}. */
export interface ZScoreOptions {
  /**
   * Number of standard deviations from the mean before a point is considered
   * anomalous.
   * @default 3
   */
  threshold?: number;
}

/**
 * Z-Score anomaly detector.
 *
 * Models a 1-D (or per-feature-averaged) distribution by its mean and
 * standard deviation. The anomaly score for a sample is the maximum absolute
 * Z-score across all features.
 *
 * ```
 * score(x) = max_j |x_j - μ_j| / σ_j
 * ```
 *
 * A score ≥ `threshold` (default 3) flags the sample as anomalous.
 *
 * @example
 * ```ts
 * const det = new ZScoreDetector({ threshold: 2.5 });
 * det.fit([1, 1.1, 0.9, 1.05]);
 * det.isAnomaly(5); // true
 * ```
 */
export class ZScoreDetector implements AnomalyDetector {
  private readonly _threshold: number;
  private _means: number[] = [];
  private _stds: number[] = [];
  private _fitted = false;

  constructor(options: ZScoreOptions = {}) {
    this._threshold = options.threshold ?? 3;
    if (this._threshold <= 0) throw new AnomalyError('threshold must be > 0');
  }

  get fitted(): boolean { return this._fitted; }

  fit(samples: AnomalySample[] | number[] | number[][]): void {
    const vectors = normaliseFitInput(samples);
    if (vectors.length === 0) throw new AnomalyError('training set must not be empty');
    const dim = vectors[0]!.length;
    this._means = Array.from({ length: dim }, (_, j) => mean(vectors.map((v) => v[j]!)));
    this._stds = Array.from({ length: dim }, (_, j) => {
      const s = stddev(vectors.map((v) => v[j]!), this._means[j]!);
      return s === 0 ? 1 : s; // avoid division by zero for constant features
    });
    this._fitted = true;
  }

  score(sample: AnomalySample | number[]): number {
    if (!this._fitted) throw new AnomalyError('detector has not been fitted');
    const v = toVector(sample);
    if (v.length !== this._means.length) {
      throw new AnomalyError(`expected ${this._means.length} features, got ${v.length}`);
    }
    return Math.max(...v.map((x, j) => Math.abs(x - this._means[j]!) / this._stds[j]!));
  }

  isAnomaly(sample: AnomalySample | number[]): boolean {
    return this.score(sample) >= this._threshold;
  }

  detect(samples: AnomalySample[] | number[] | number[][]): DetectionResult[] {
    return normaliseFitInput(samples).map((v, i) => {
      const raw = Array.isArray(samples[i]) ? samples[i] as number[] : samples[i] as AnomalySample;
      const s = toSample(raw);
      const sc = this.score(v);
      return { sample: s, score: sc, isAnomaly: sc >= this._threshold };
    });
  }
}

// ---------------------------------------------------------------------------
// 2. IQR Detector
// ---------------------------------------------------------------------------

/** Options for {@link IQRDetector}. */
export interface IQROptions {
  /**
   * Multiplier applied to the inter-quartile range to form the fence.
   * A point outside [Q1 − k·IQR, Q3 + k·IQR] is anomalous.
   * @default 1.5
   */
  multiplier?: number;
}

/**
 * Inter-Quartile Range anomaly detector.
 *
 * Robust to skewed distributions because it uses quartiles instead of the
 * mean. The anomaly score for a sample is the maximum per-feature number of
 * IQRs it falls outside the fence:
 *
 * ```
 * excess_j = max(0, Q1_j − x_j, x_j − Q3_j) / IQR_j
 * score(x)  = max_j excess_j
 * ```
 *
 * A score > 0 means at least one feature is outside the Tukey fence, and a
 * score ≥ `multiplier` (default 1.5) flags the sample as anomalous.
 *
 * @example
 * ```ts
 * const det = new IQRDetector({ multiplier: 1.5 });
 * det.fit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
 * det.isAnomaly(100); // true
 * ```
 */
export class IQRDetector implements AnomalyDetector {
  private readonly _multiplier: number;
  private _q1: number[] = [];
  private _q3: number[] = [];
  private _iqr: number[] = [];
  private _fitted = false;

  constructor(options: IQROptions = {}) {
    this._multiplier = options.multiplier ?? 1.5;
    if (this._multiplier <= 0) throw new AnomalyError('multiplier must be > 0');
  }

  get fitted(): boolean { return this._fitted; }

  fit(samples: AnomalySample[] | number[] | number[][]): void {
    const vectors = normaliseFitInput(samples);
    if (vectors.length === 0) throw new AnomalyError('training set must not be empty');
    const dim = vectors[0]!.length;
    this._q1 = [];
    this._q3 = [];
    this._iqr = [];
    for (let j = 0; j < dim; j++) {
      const col = vectors.map((v) => v[j]!).sort((a, b) => a - b);
      const q1 = percentile(col, 0.25);
      const q3 = percentile(col, 0.75);
      const iqr = q3 - q1 === 0 ? 1 : q3 - q1; // constant feature guard
      this._q1.push(q1);
      this._q3.push(q3);
      this._iqr.push(iqr);
    }
    this._fitted = true;
  }

  score(sample: AnomalySample | number[]): number {
    if (!this._fitted) throw new AnomalyError('detector has not been fitted');
    const v = toVector(sample);
    if (v.length !== this._q1.length) {
      throw new AnomalyError(`expected ${this._q1.length} features, got ${v.length}`);
    }
    return Math.max(
      ...v.map((x, j) => {
        const lo = this._q1[j]! - this._multiplier * this._iqr[j]!;
        const hi = this._q3[j]! + this._multiplier * this._iqr[j]!;
        const excess = Math.max(0, lo - x, x - hi);
        return excess / this._iqr[j]!;
      }),
    );
  }

  isAnomaly(sample: AnomalySample | number[]): boolean {
    return this.score(sample) > 0;
  }

  detect(samples: AnomalySample[] | number[] | number[][]): DetectionResult[] {
    return normaliseFitInput(samples).map((v, i) => {
      const raw = Array.isArray(samples[i]) ? samples[i] as number[] : samples[i] as AnomalySample;
      const s = toSample(raw);
      const sc = this.score(v);
      return { sample: s, score: sc, isAnomaly: sc > 0 };
    });
  }
}

// ---------------------------------------------------------------------------
// 3. Isolation Forest
// ---------------------------------------------------------------------------

/** Options for {@link IsolationForest}. */
export interface IsolationForestOptions {
  /**
   * Number of isolation trees.
   * @default 100
   */
  nTrees?: number;
  /**
   * Sub-sample size used to build each tree. Smaller values make trees shorter
   * and anomalies easier to isolate.
   * @default 256 (capped to dataset size)
   */
  subSampleSize?: number;
  /**
   * Contamination estimate — the expected fraction of anomalies in the
   * training set. Used to derive the decision threshold automatically.
   * @default 0.1
   */
  contamination?: number;
  /**
   * Seed for reproducible trees.
   */
  seed?: number;
}

interface ITreeNode {
  isLeaf: boolean;
  size?: number;           // leaf: sample count
  splitFeature?: number;
  splitValue?: number;
  left?: ITreeNode;
  right?: ITreeNode;
}

/** Average path length for a BST of n nodes (Liu et al., 2008). */
function cFactor(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * (Math.log(n - 1) + 0.5772156649) - 2 * (n - 1) / n;
}

function buildTree(vectors: number[][], depth: number, maxDepth: number, rng: () => number): ITreeNode {
  if (vectors.length <= 1 || depth >= maxDepth) {
    return { isLeaf: true, size: vectors.length };
  }
  const dim = vectors[0]!.length;
  // Pick a random feature that has variance.
  let feature = 0;
  let lo = 0;
  let hi = 0;
  for (let attempt = 0; attempt < dim; attempt++) {
    feature = Math.floor(rng() * dim);
    const col = vectors.map((v) => v[feature]!);
    lo = Math.min(...col);
    hi = Math.max(...col);
    if (hi > lo) break;
  }
  if (hi <= lo) return { isLeaf: true, size: vectors.length };
  const splitValue = lo + rng() * (hi - lo);
  const left = vectors.filter((v) => v[feature]! < splitValue);
  const right = vectors.filter((v) => v[feature]! >= splitValue);
  if (left.length === 0 || right.length === 0) {
    return { isLeaf: true, size: vectors.length };
  }
  return {
    isLeaf: false,
    splitFeature: feature,
    splitValue,
    left: buildTree(left, depth + 1, maxDepth, rng),
    right: buildTree(right, depth + 1, maxDepth, rng),
  };
}

function pathLength(node: ITreeNode, v: number[], depth: number): number {
  if (node.isLeaf) return depth + cFactor(node.size ?? 1);
  const goLeft = v[node.splitFeature!]! < node.splitValue!;
  return pathLength(goLeft ? node.left! : node.right!, v, depth + 1);
}

/**
 * Isolation Forest anomaly detector.
 *
 * Anomalies are isolated quickly in random trees because they reside in
 * sparse regions. The anomaly score is the normalised average path length
 * across all trees (Liu et al., 2008):
 *
 * ```
 * score(x) = 2^(−E[path(x)] / c(n))
 * ```
 *
 * Scores close to 1 indicate anomalies; scores near 0.5 are inliers.
 * The decision threshold is derived from the `contamination` fraction.
 *
 * @example
 * ```ts
 * const det = new IsolationForest({ nTrees: 50, seed: 42, contamination: 0.05 });
 * det.fit(normalSamples);
 * det.isAnomaly(outlierSample); // true
 * ```
 */
export class IsolationForest implements AnomalyDetector {
  private readonly _nTrees: number;
  private readonly _subSampleSize: number;
  private readonly _contamination: number;
  private readonly _seed: number | undefined;
  private _trees: ITreeNode[] = [];
  private _threshold = 0.5;
  private _trainSize = 0;
  private _fitted = false;

  constructor(options: IsolationForestOptions = {}) {
    this._nTrees = options.nTrees ?? 100;
    this._subSampleSize = options.subSampleSize ?? 256;
    this._contamination = options.contamination ?? 0.1;
    this._seed = options.seed;
    if (this._nTrees < 1) throw new AnomalyError('nTrees must be >= 1');
    if (this._contamination <= 0 || this._contamination >= 0.5) {
      throw new AnomalyError('contamination must be in (0, 0.5)');
    }
  }

  get fitted(): boolean { return this._fitted; }

  fit(samples: AnomalySample[] | number[] | number[][]): void {
    const vectors = normaliseFitInput(samples);
    if (vectors.length < 2) throw new AnomalyError('training set must have at least 2 samples');

    this._trainSize = vectors.length;
    const subSize = Math.min(this._subSampleSize, vectors.length);
    const maxDepth = Math.ceil(Math.log2(subSize));
    const rng = makePrng(this._seed ?? Math.floor(Math.random() * 0x7fffffff));

    this._trees = Array.from({ length: this._nTrees }, () => {
      // Sub-sample without replacement.
      const indices = Array.from({ length: vectors.length }, (_, i) => i);
      for (let i = indices.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [indices[i], indices[j]] = [indices[j]!, indices[i]!];
      }
      const sub = indices.slice(0, subSize).map((i) => vectors[i]!);
      return buildTree(sub, 0, maxDepth, rng);
    });

    // Derive threshold from training scores at contamination quantile.
    const scores = vectors.map((v) => this._rawScore(v));
    const sorted = [...scores].sort((a, b) => a - b);
    this._threshold = percentile(sorted, 1 - this._contamination);
    this._fitted = true;
  }

  private _rawScore(v: number[]): number {
    const avgPath = this._trees.reduce((s, t) => s + pathLength(t, v, 0), 0) / this._trees.length;
    return Math.pow(2, -avgPath / cFactor(Math.min(this._subSampleSize, this._trainSize)));
  }

  score(sample: AnomalySample | number[]): number {
    if (!this._fitted) throw new AnomalyError('detector has not been fitted');
    return this._rawScore(toVector(sample));
  }

  isAnomaly(sample: AnomalySample | number[]): boolean {
    return this.score(sample) >= this._threshold;
  }

  detect(samples: AnomalySample[] | number[] | number[][]): DetectionResult[] {
    return normaliseFitInput(samples).map((v, i) => {
      const raw = Array.isArray(samples[i]) ? samples[i] as number[] : samples[i] as AnomalySample;
      const s = toSample(raw);
      const sc = this.score(v);
      return { sample: s, score: sc, isAnomaly: sc >= this._threshold };
    });
  }
}

// ---------------------------------------------------------------------------
// Normalise mixed fit inputs
// ---------------------------------------------------------------------------

/** Accepts both `number[]` (1-D shorthand) and `AnomalySample[]` / `number[][]`. */
function normaliseFitInput(input: AnomalySample[] | number[] | number[][]): number[][] {
  if (input.length === 0) return [];
  const first = input[0];
  if (typeof first === 'number') {
    // 1-D flat number array → wrap each value as a 1-feature vector.
    return (input as number[]).map((v) => [v]);
  }
  if (Array.isArray(first)) {
    return input as number[][];
  }
  return (input as AnomalySample[]).map((s) => s.features);
}

// ---------------------------------------------------------------------------
// Rule Engine
// ---------------------------------------------------------------------------

/** A data point fed to the rule engine — a map of metric name → value. */
export type DataPoint = Record<string, number>;

/** Severity level for rule violations and alerts. */
export type Severity = 'info' | 'warning' | 'critical';

/** A single rule violation returned by {@link RuleEngine.evaluate}. */
export interface RuleViolation {
  /** Rule id. */
  ruleId: string;
  /** Human-readable explanation. */
  message: string;
  severity: Severity;
  /** The metric value that triggered the violation (when applicable). */
  value?: number | undefined;
  /** ISO timestamp of detection. */
  detectedAt: string;
}

/** Base interface that every rule must implement. */
export interface Rule {
  readonly id: string;
  readonly severity: Severity;
  /** Return a {@link RuleViolation} when the rule fires, or `null` otherwise. */
  evaluate(point: DataPoint): RuleViolation | null;
}

// ---------------------
// ThresholdRule
// ---------------------

/** Options for {@link ThresholdRule}. */
export interface ThresholdRuleOptions {
  id: string;
  /** Metric name to watch in the data point. */
  metric: string;
  /** Fire when value < min. */
  min?: number;
  /** Fire when value > max. */
  max?: number;
  /** @default 'warning' */
  severity?: Severity;
  /** Override the default violation message. */
  message?: string;
}

/**
 * Fires when a named metric falls outside [min, max].
 *
 * @example
 * ```ts
 * const rule = new ThresholdRule({ id: 'hi-lat', metric: 'latencyMs', max: 500 });
 * rule.evaluate({ latencyMs: 600 }); // → RuleViolation
 * ```
 */
export class ThresholdRule implements Rule {
  readonly id: string;
  readonly severity: Severity;
  private readonly metric: string;
  private readonly min: number | undefined;
  private readonly max: number | undefined;
  private readonly _message: string | undefined;

  constructor(opts: ThresholdRuleOptions) {
    this.id = opts.id;
    this.severity = opts.severity ?? 'warning';
    this.metric = opts.metric;
    this.min = opts.min;
    this.max = opts.max;
    this._message = opts.message;
    if (this.min === undefined && this.max === undefined) {
      throw new AnomalyError('ThresholdRule: at least one of min or max must be specified');
    }
  }

  evaluate(point: DataPoint): RuleViolation | null {
    const value = point[this.metric];
    if (value === undefined) return null;
    const minViolated = this.min !== undefined && value < this.min;
    const maxViolated = this.max !== undefined && value > this.max;
    if (!minViolated && !maxViolated) return null;
    const direction = minViolated ? `below min ${this.min}` : `above max ${this.max}`;
    return {
      ruleId: this.id,
      message: this._message ?? `${this.metric} (${value}) is ${direction}`,
      severity: this.severity,
      value,
      detectedAt: new Date().toISOString(),
    };
  }
}

// ---------------------
// RateRule
// ---------------------

/** Options for {@link RateRule}. */
export interface RateRuleOptions {
  id: string;
  /** Metric name containing an event counter (monotonically increasing). */
  metric: string;
  /** Maximum allowed per-second rate. */
  maxRatePerSecond: number;
  /**
   * Window over which to compute the rate (ms).
   * @default 60000
   */
  windowMs?: number;
  /** @default 'warning' */
  severity?: Severity;
}

/**
 * Fires when the per-second rate of a counter metric exceeds a threshold.
 *
 * The rule maintains a sliding window of the last `windowMs` milliseconds of
 * observations. Rate = Δvalue / Δtime_seconds over that window.
 */
export class RateRule implements Rule {
  readonly id: string;
  readonly severity: Severity;
  private readonly metric: string;
  private readonly maxRate: number;
  private readonly windowMs: number;
  private history: Array<{ value: number; ts: number }> = [];

  constructor(opts: RateRuleOptions) {
    this.id = opts.id;
    this.severity = opts.severity ?? 'warning';
    this.metric = opts.metric;
    this.maxRate = opts.maxRatePerSecond;
    this.windowMs = opts.windowMs ?? 60_000;
    if (this.maxRate <= 0) throw new AnomalyError('RateRule: maxRatePerSecond must be > 0');
  }

  evaluate(point: DataPoint): RuleViolation | null {
    const value = point[this.metric];
    if (value === undefined) return null;
    const now = Date.now();
    this.history.push({ value, ts: now });
    // Prune entries outside the window.
    const cutoff = now - this.windowMs;
    this.history = this.history.filter((e) => e.ts >= cutoff);
    if (this.history.length < 2) return null;
    const oldest = this.history[0]!;
    const newest = this.history[this.history.length - 1]!;
    const deltaTime = (newest.ts - oldest.ts) / 1000; // seconds
    if (deltaTime === 0) return null;
    const rate = (newest.value - oldest.value) / deltaTime;
    if (rate <= this.maxRate) return null;
    return {
      ruleId: this.id,
      message: `${this.metric} rate (${rate.toFixed(2)}/s) exceeds max ${this.maxRate}/s`,
      severity: this.severity,
      value: rate,
      detectedAt: new Date().toISOString(),
    };
  }

  /** Reset the sliding-window history. */
  reset(): void {
    this.history = [];
  }
}

// ---------------------
// SequenceRule
// ---------------------

/** Options for {@link SequenceRule}. */
export interface SequenceRuleOptions {
  id: string;
  /** Ordered list of predicates that must each match a consecutive data point. */
  predicates: Array<(point: DataPoint) => boolean>;
  /** @default 'warning' */
  severity?: Severity;
  message?: string;
}

/**
 * Fires when a consecutive sequence of data points satisfies all predicates
 * in order. The window is a sliding buffer; once the full sequence matches the
 * violation is raised and the buffer resets.
 */
export class SequenceRule implements Rule {
  readonly id: string;
  readonly severity: Severity;
  private readonly predicates: Array<(p: DataPoint) => boolean>;
  private readonly _message: string | undefined;
  private buffer: DataPoint[] = [];

  constructor(opts: SequenceRuleOptions) {
    if (opts.predicates.length === 0) throw new AnomalyError('SequenceRule: predicates must not be empty');
    this.id = opts.id;
    this.severity = opts.severity ?? 'warning';
    this.predicates = opts.predicates;
    this._message = opts.message;
  }

  evaluate(point: DataPoint): RuleViolation | null {
    // Advance: try to extend the current match.
    const nextIdx = this.buffer.length;
    if (this.predicates[nextIdx]!(point)) {
      this.buffer.push(point);
      if (this.buffer.length === this.predicates.length) {
        this.buffer = [];
        return {
          ruleId: this.id,
          message: this._message ?? `Sequence pattern matched for rule "${this.id}"`,
          severity: this.severity,
          detectedAt: new Date().toISOString(),
        };
      }
      return null;
    }
    // Start over: check if this point matches the first predicate.
    this.buffer = this.predicates[0]!(point) ? [point] : [];
    return null;
  }

  /** Reset the internal sequence buffer. */
  reset(): void {
    this.buffer = [];
  }
}

// ---------------------
// CompositeRule
// ---------------------

/** Options for {@link CompositeRule}. */
export interface CompositeRuleOptions {
  id: string;
  rules: Rule[];
  /** 'and' fires when ALL child rules fire; 'or' fires when ANY child fires. */
  operator: 'and' | 'or';
  /** @default highest severity among triggered children */
  severity?: Severity;
  message?: string;
}

const SEVERITY_RANK: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };

/**
 * Composes multiple rules with AND or OR logic.
 *
 * - **and**: fires only when every child rule fires for the same data point.
 * - **or**: fires when at least one child rule fires.
 */
export class CompositeRule implements Rule {
  readonly id: string;
  readonly severity: Severity;
  private readonly rules: Rule[];
  private readonly operator: 'and' | 'or';
  private readonly _message: string | undefined;

  constructor(opts: CompositeRuleOptions) {
    if (opts.rules.length === 0) throw new AnomalyError('CompositeRule: rules must not be empty');
    this.id = opts.id;
    this.rules = opts.rules;
    this.operator = opts.operator;
    this._message = opts.message;
    // Default severity: highest among children.
    this.severity = opts.severity ?? (
      opts.rules.reduce<Severity>((max, r) =>
        SEVERITY_RANK[r.severity] > SEVERITY_RANK[max] ? r.severity : max, 'info')
    );
  }

  evaluate(point: DataPoint): RuleViolation | null {
    const violations = this.rules.map((r) => r.evaluate(point)).filter((v): v is RuleViolation => v !== null);
    const fired = this.operator === 'and'
      ? violations.length === this.rules.length
      : violations.length > 0;
    if (!fired) return null;
    return {
      ruleId: this.id,
      message: this._message ?? violations.map((v) => v.message).join('; '),
      severity: this.severity,
      detectedAt: new Date().toISOString(),
    };
  }
}

// ---------------------
// RuleEngine
// ---------------------

/** Options for {@link RuleEngine}. */
export interface RuleEngineOptions {
  /**
   * When true, evaluation stops at the first violation.
   * @default false
   */
  stopOnFirst?: boolean;
}

/**
 * Evaluates a registry of rules against incoming data points and returns all
 * violations.
 *
 * @example
 * ```ts
 * const engine = new RuleEngine();
 * engine.addRule(new ThresholdRule({ id: 'err-rate', metric: 'errorRate', max: 0.05 }));
 * const violations = engine.evaluate({ errorRate: 0.1 });
 * ```
 */
export class RuleEngine {
  private readonly rules = new Map<string, Rule>();
  private readonly stopOnFirst: boolean;

  constructor(options: RuleEngineOptions = {}) {
    this.stopOnFirst = options.stopOnFirst ?? false;
  }

  /** Register a rule. Replaces any existing rule with the same id. */
  addRule(rule: Rule): this {
    this.rules.set(rule.id, rule);
    return this;
  }

  /** Remove a rule by id. Returns true if the rule existed. */
  removeRule(id: string): boolean {
    return this.rules.delete(id);
  }

  /** All registered rule ids. */
  get ruleIds(): string[] {
    return [...this.rules.keys()];
  }

  /** Evaluate all rules against a data point. */
  evaluate(point: DataPoint): RuleViolation[] {
    const violations: RuleViolation[] = [];
    for (const rule of this.rules.values()) {
      const v = rule.evaluate(point);
      if (v) {
        violations.push(v);
        if (this.stopOnFirst) break;
      }
    }
    return violations;
  }

  /** Evaluate a stream of data points and return all violations in order. */
  evaluateAll(points: DataPoint[]): RuleViolation[] {
    return points.flatMap((p) => this.evaluate(p));
  }
}

// ---------------------------------------------------------------------------
// Alert system
// ---------------------------------------------------------------------------

/** An alert raised through {@link AlertManager}. */
export interface Alert {
  /** Stable identifier — used for deduplication. */
  id: string;
  message: string;
  severity: Severity;
  /** Numeric context value (e.g. the anomalous metric reading). */
  value?: number | undefined;
  /** ISO timestamp when the alert was raised. */
  raisedAt: string;
  /** Number of times this alert has fired (counts deduplicated repetitions). */
  count: number;
}

/** A subscriber callback registered with {@link AlertManager}. */
export type AlertSubscriber = (alert: Alert) => void;

/** Options for {@link AlertManager}. */
export interface AlertManagerOptions {
  /**
   * Per-alert cooldown in milliseconds: once an alert fires, identical alerts
   * (same id + same severity) are suppressed until the cooldown elapses.
   * @default 0 (no cooldown)
   */
  cooldownMs?: number;
  /**
   * Maximum number of alerts to keep in the history ring buffer.
   * @default 500
   */
  maxHistory?: number;
}

/**
 * Manages alert routing, deduplication, cooldown, and history.
 *
 * Subscribe to a severity level (or `'*'` for all) to receive callbacks when
 * alerts are raised. Alerts with the same `id` raised within the cooldown
 * window increment the existing alert's `count` instead of re-notifying.
 *
 * @example
 * ```ts
 * const mgr = new AlertManager({ cooldownMs: 5000 });
 * mgr.subscribe('critical', (a) => page(a.message));
 * mgr.subscribe('*', (a) => logToAudit(a));
 *
 * mgr.raise({ id: 'db-down', message: 'DB unreachable', severity: 'critical' });
 * ```
 */
export class AlertManager {
  private readonly cooldownMs: number;
  private readonly maxHistory: number;
  private readonly subscribers = new Map<Severity | '*', Set<AlertSubscriber>>();
  private readonly active = new Map<string, Alert>();
  private readonly cooldowns = new Map<string, number>(); // id → last-raised timestamp
  private history: Alert[] = [];

  constructor(options: AlertManagerOptions = {}) {
    this.cooldownMs = options.cooldownMs ?? 0;
    this.maxHistory = options.maxHistory ?? 500;
  }

  // ---- Subscriptions ----

  /**
   * Register a subscriber for `severity` or `'*'` (all severities).
   * Returns an unsubscribe function.
   */
  subscribe(severity: Severity | '*', subscriber: AlertSubscriber): () => void {
    if (!this.subscribers.has(severity)) this.subscribers.set(severity, new Set());
    this.subscribers.get(severity)!.add(subscriber);
    return () => this.subscribers.get(severity)?.delete(subscriber);
  }

  // ---- Raising alerts ----

  /**
   * Raise an alert. When a cooldown is active for the same `id`, the existing
   * alert's `count` is incremented but subscribers are not notified again.
   */
  raise(input: Omit<Alert, 'raisedAt' | 'count'>): Alert {
    const now = Date.now();
    const cooldownKey = `${input.id}:${input.severity}`;
    const lastRaised = this.cooldowns.get(cooldownKey);

    if (lastRaised !== undefined && this.cooldownMs > 0 && now - lastRaised < this.cooldownMs) {
      // Within cooldown: increment count only.
      const existing = this.active.get(input.id);
      if (existing) existing.count++;
      return existing ?? this._buildAlert(input, now);
    }

    this.cooldowns.set(cooldownKey, now);
    const alert = this._buildAlert(input, now);
    this.active.set(alert.id, alert);
    this._addToHistory(alert);
    this._notify(alert);
    return alert;
  }

  /** Raise a {@link RuleViolation} as an alert. */
  raiseFromViolation(violation: RuleViolation): Alert {
    return this.raise({
      id: violation.ruleId,
      message: violation.message,
      severity: violation.severity,
      value: violation.value,
    });
  }

  // ---- Resolution ----

  /** Resolve (clear) an active alert by id. Returns true if it existed. */
  resolve(id: string): boolean {
    return this.active.delete(id);
  }

  /** Resolve all active alerts. */
  resolveAll(): void {
    this.active.clear();
  }

  // ---- Introspection ----

  /** Currently active (unresolved) alerts. */
  get activeAlerts(): Alert[] {
    return [...this.active.values()];
  }

  /** All alerts raised since creation (bounded by maxHistory). */
  get alertHistory(): Alert[] {
    return [...this.history];
  }

  /** Count of active alerts by severity. */
  countBySeverity(): Record<Severity, number> {
    const counts: Record<Severity, number> = { info: 0, warning: 0, critical: 0 };
    for (const alert of this.active.values()) counts[alert.severity]++;
    return counts;
  }

  // ---- Internals ----

  private _buildAlert(input: Omit<Alert, 'raisedAt' | 'count'>, now: number): Alert {
    const alert: Alert = {
      id: input.id,
      message: input.message,
      severity: input.severity,
      raisedAt: new Date(now).toISOString(),
      count: 1,
    };
    if (input.value !== undefined) alert.value = input.value;
    return alert;
  }

  private _addToHistory(alert: Alert): void {
    this.history.push(alert);
    if (this.history.length > this.maxHistory) {
      this.history = this.history.slice(-this.maxHistory);
    }
  }

  private _notify(alert: Alert): void {
    this.subscribers.get(alert.severity)?.forEach((cb) => cb(alert));
    this.subscribers.get('*')?.forEach((cb) => cb(alert));
  }
}

// ---------------------------------------------------------------------------
// Convenience: wire a RuleEngine directly to an AlertManager
// ---------------------------------------------------------------------------

/**
 * Evaluate `point` against `engine` and raise an alert through `manager` for
 * every violation. Returns the list of alerts raised.
 */
export function evaluateAndAlert(
  engine: RuleEngine,
  manager: AlertManager,
  point: DataPoint,
): Alert[] {
  return engine.evaluate(point).map((v) => manager.raiseFromViolation(v));
}
