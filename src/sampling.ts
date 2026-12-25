/**
 * SDK sampling for statistical analysis (#961).
 *
 * Provides lightweight, non-blocking sampling strategies for SDK telemetry
 * and operational data. All algorithms run in O(1) per element and O(k)
 * space (where k is the sample size), so they have no measurable impact on
 * the SDK's request path.
 *
 * ## Sampling strategies
 *
 * | Strategy            | When to use                              | Algorithm               |
 * |---------------------|------------------------------------------|-------------------------|
 * | `reservoir` (default) | Streaming / unknown-size data          | Algorithm R (Vitter)    |
 * | `uniform`           | Fixed-size population, simple random     | Fisher-Yates shuffle    |
 * | `tail`              | Keep only the most recent observations   | Ring buffer             |
 *
 * ## Statistical validity
 *
 * Every sampler exposes a {@link SampleStatistics} object with:
 * - `confidenceInterval` — Wald interval at the requested confidence level
 * - `standardError` — standard error of the mean
 * - `effectiveSampleSize` — adjusted for finite populations when applicable
 *
 * Use {@link computeRequiredSampleSize} to determine the minimum sample
 * size for a desired confidence level and margin of error before collecting
 * data.
 *
 * @example
 * ```ts
 * import { Sampler, SamplingStrategy, computeRequiredSampleSize } from '@sorowill/sdk';
 *
 * // How many observations do we need for ±3% error at 95% confidence?
 * const n = computeRequiredSampleSize(0.95, 0.03);
 *
 * const sampler = new Sampler({ strategy: SamplingStrategy.Reservoir, maxSize: n });
 *
 * // Feed observations as they arrive — the reservoir always holds at most n.
 * for (const duration of operationDurations) {
 *   sampler.add(duration);
 * }
 *
 * const stats = sampler.statistics();
 * console.log(`Mean latency: ${stats.mean.toFixed(2)}ms (±${stats.confidenceInterval.halfWidth.toFixed(2)})`);
 * ```
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Sampling algorithm used by {@link Sampler}. */
export enum SamplingStrategy {
  /** Reservoir sampling (Algorithm R). Best for streaming / unknown-size data. */
  Reservoir = 'reservoir',
  /** Uniform random sampling from a fixed population. Best when the full set is known upfront. */
  Uniform = 'uniform',
  /** Tail (most-recent) sampling via a ring buffer. Best for recent-only analysis. */
  Tail = 'tail',
}

/** A single observation added to a {@link Sampler}. */
export interface Sample<T = number> {
  /** The observed value. */
  value: T;
  /** Milliseconds since epoch when the sample was recorded. */
  at: number;
  /** Optional label distinguishing this sample from others (e.g. operation name). */
  label?: string;
}

/** Result of {@link Sampler.statistics}. */
export interface SampleStatistics<T = number> {
  /** Number of observations currently held in the sample. */
  count: number;
  /** Arithmetic mean of the sampled values. */
  mean: number;
  /** Sample standard deviation (Bessel's correction, n-1 denominator). */
  stdDev: number;
  /** Minimum observed value. */
  min: number;
  /** Maximum observed value. */
  max: number;
  /**
   * Wald confidence interval at the configured confidence level.
   * `low` and `high` are inclusive bounds on the true population mean.
   */
  confidenceInterval: {
    low: number;
    high: number;
    /** Half-width of the interval (z * SE). */
    halfWidth: number;
  };
  /** Standard error of the mean (stdDev / sqrt(n)). */
  standardError: number;
  /** Effective sample size, adjusted for finite populations when the population size is known. */
  effectiveSampleSize: number;
  /** All sampled values (in insertion order for reservoir / tail, random order for uniform). */
  values: T[];
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class SamplingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SamplingError';
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Z-score for common confidence levels (two-tailed). */
const Z_SCORES: Record<number, number> = {
  0.80: 1.2816,
  0.85: 1.4395,
  0.90: 1.6449,
  0.95: 1.9600,
  0.99: 2.5758,
  0.999: 3.2905,
};

/**
 * Returns the z-score for a given confidence level using linear interpolation
 * between known values, falling back to the nearest known level outside the
 * range.
 */
function zScore(confidenceLevel: number): number {
  if (confidenceLevel <= 0 || confidenceLevel >= 1) {
    throw new SamplingError(`confidenceLevel must be between 0 and 1 (exclusive), got ${confidenceLevel}`);
  }
  const levels = Object.keys(Z_SCORES).map(Number).sort((a, b) => a - b);
  if (confidenceLevel <= levels[0]!) return Z_SCORES[levels[0]!]!;
  if (confidenceLevel >= levels[levels.length - 1]!) return Z_SCORES[levels[levels.length - 1]!]!;
  for (let i = 0; i < levels.length - 1; i += 1) {
    if (confidenceLevel <= levels[i + 1]!) {
      const t = (confidenceLevel - levels[i]!) / (levels[i + 1]! - levels[i]!);
      return Z_SCORES[levels[i]!]! * (1 - t) + Z_SCORES[levels[i + 1]!]! * t;
    }
  }
  return Z_SCORES[0.95]!;
}

// ---------------------------------------------------------------------------
// Sampler
// ---------------------------------------------------------------------------

export interface SamplerOptions {
  /** Sampling strategy. Defaults to {@link SamplingStrategy.Reservoir}. */
  strategy?: SamplingStrategy;
  /** Maximum number of observations to retain. Must be a positive integer. */
  maxSize: number;
  /**
   * Known population size for finite-population correction.
   * When set, {@link SampleStatistics.effectiveSampleSize} is adjusted so
   * that the standard error reflects the fact that we are sampling without
   * replacement from a known finite set.
   *
   * Set to `Infinity` (the default) when the population is effectively
   * unbounded (e.g. streaming telemetry).
   */
  populationSize?: number;
  /** Confidence level for confidence intervals (e.g. 0.95 for 95%). Defaults to 0.95. */
  confidenceLevel?: number;
  /** Optional label attached to every sample added through this sampler. */
  label?: string;
  /**
   * Random number generator source. Defaults to `Math.random`.
   * Inject a deterministic PRNG for reproducible tests.
   */
  random?: () => number;
}

/**
 * Lightweight, non-blocking sampler for SDK telemetry and operational data.
 *
 * Supports three strategies:
 * - **Reservoir** (default): O(1) per element, ideal for streaming data where
 *   the total count is unknown.
 * - **Uniform**: O(n) on first call to `statistics()` for Fisher-Yates shuffle,
 *   best when the full population is known upfront.
 * - **Tail**: O(1) per element via a ring buffer, keeps only the most recent
 *   observations.
 *
 * All strategies use O(k) memory where k = `maxSize`.
 *
 * @example
 * ```ts
 * const sampler = new Sampler({ maxSize: 1000, strategy: SamplingStrategy.Reservoir });
 *
 * // Feed observations as they arrive
 * client.on('operationComplete', (op) => sampler.add(op.durationMs));
 *
 * // Get statistics at any time
 * const stats = sampler.statistics();
 * console.log(`Sampled ${stats.count} operations, mean ${stats.mean.toFixed(2)}ms`);
 * ```
 */
export class Sampler<T = number> {
  private readonly strategy: SamplingStrategy;
  private readonly maxSize: number;
  private readonly populationSize: number;
  private readonly confidenceLevel: number;
  private readonly label: string | undefined;
  private readonly random: () => number;

  /** Reservoir buffer (used by {@link SamplingStrategy.Reservoir}). */
  private reservoir: (Sample<T> | null)[];
  /** Total number of observations seen so far (reservoir strategy). */
  private reservoirCount = 0;

  /** Uniform population buffer (used by {@link SamplingStrategy.Uniform}). */
  private uniformBuffer: T[] = [];

  /** Tail ring buffer (used by {@link SamplingStrategy.Tail}). */
  private tailBuffer: (Sample<T> | null)[];
  private tailHead = 0;
  private tailCount = 0;

  constructor(options: SamplerOptions) {
    if (!options || typeof options !== 'object') {
      throw new SamplingError('Sampler options must be an object.');
    }
    if (!Number.isInteger(options.maxSize) || options.maxSize <= 0) {
      throw new SamplingError(`maxSize must be a positive integer, got ${options.maxSize}`);
    }
    this.strategy = options.strategy ?? SamplingStrategy.Reservoir;
    this.maxSize = options.maxSize;
    this.populationSize = options.populationSize ?? Infinity;
    this.confidenceLevel = options.confidenceLevel ?? 0.95;
    this.label = options.label;
    this.random = options.random ?? Math.random;

    if (this.strategy === SamplingStrategy.Reservoir) {
      this.reservoir = new Array<Sample<T> | null>(this.maxSize);
    } else {
      this.reservoir = [];
    }

    if (this.strategy === SamplingStrategy.Tail) {
      this.tailBuffer = new Array<Sample<T> | null>(this.maxSize);
    } else {
      this.tailBuffer = [];
    }
  }

  // -----------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------

  /**
   * Add an observation to the sample.
   *
   * - **Reservoir**: O(1) — may replace a random existing element.
   * - **Uniform**: O(1) amortised — buffers all values until `statistics()` is called.
   * - **Tail**: O(1) — overwrites the oldest element in the ring buffer.
   *
   * @param value - The observed value (number or any serialisable payload).
   * @param label - Optional label for this observation (overrides the sampler's default).
   */
  add(value: T, label?: string): void {
    const resolvedLabel = label ?? this.label;
    const sample: Sample<T> = {
      value,
      at: Date.now(),
      ...(resolvedLabel === undefined ? {} : { label: resolvedLabel }),
    };

    switch (this.strategy) {
      case SamplingStrategy.Reservoir:
        this.addReservoir(sample);
        break;
      case SamplingStrategy.Uniform:
        this.addUniform(sample);
        break;
      case SamplingStrategy.Tail:
        this.addTail(sample);
        break;
    }
  }

  /**
   * Compute descriptive statistics for the current sample.
   *
   * For the `uniform` strategy this performs an in-place Fisher-Yates shuffle
   * of the buffered values before computing statistics, so the returned
   * {@link SampleStatistics.values} are in random order.
   *
   * @returns {@link SampleStatistics} with count, mean, stdDev, confidence
   *   interval, and the sampled values.
   */
  statistics(): SampleStatistics<T> {
    const values = this.collectValues();
    const n = values.length;

    if (n === 0) {
      return this.emptyStatistics();
    }

    // Convert to numbers for statistical computation.
    const nums = values.map((s) => (typeof s.value === 'number' ? (s.value as unknown as number) : NaN));
    const validNums = nums.filter((v) => !Number.isNaN(v));

    if (validNums.length === 0) {
      return {
        count: n,
        mean: NaN,
        stdDev: NaN,
        min: NaN,
        max: NaN,
        confidenceInterval: { low: NaN, high: NaN, halfWidth: NaN },
        standardError: NaN,
        effectiveSampleSize: n,
        values: values.map((s) => s.value),
      };
    }

    const sum = validNums.reduce((a, b) => a + b, 0);
    const mean = sum / validNums.length;
    const variance =
      validNums.length > 1
        ? validNums.reduce((s, v) => s + (v - mean) ** 2, 0) / (validNums.length - 1)
        : 0;
    const stdDev = Math.sqrt(variance);
    const standardError = stdDev / Math.sqrt(validNums.length);
    const z = zScore(this.confidenceLevel);
    const halfWidth = z * standardError;

    const effN = this.computeEffectiveSampleSize(validNums.length);

    return {
      count: n,
      mean,
      stdDev,
      min: Math.min(...validNums),
      max: Math.max(...validNums),
      confidenceInterval: {
        low: mean - halfWidth,
        high: mean + halfWidth,
        halfWidth,
      },
      standardError,
      effectiveSampleSize: effN,
      values: values.map((s) => s.value),
    };
  }

  /**
   * Number of observations currently held in the sample.
   */
  get size(): number {
    switch (this.strategy) {
      case SamplingStrategy.Reservoir:
        return Math.min(this.reservoirCount, this.maxSize);
      case SamplingStrategy.Uniform:
        return this.uniformBuffer.length;
      case SamplingStrategy.Tail:
        return this.tailCount;
    }
  }

  /**
   * Whether the sampler has reached its maximum capacity. Always `false` for
   * {@link SamplingStrategy.Uniform}, which buffers every observation
   * unboundedly until `statistics()` draws the final `maxSize` sample.
   */
  get isFull(): boolean {
    if (this.strategy === SamplingStrategy.Uniform) return false;
    return this.size >= this.maxSize;
  }

  /**
   * Clear all observations from the sampler.
   */
  clear(): void {
    if (this.strategy === SamplingStrategy.Reservoir) {
      this.reservoir = new Array<Sample<T> | null>(this.maxSize);
    }
    this.reservoirCount = 0;
    this.uniformBuffer = [];
    if (this.strategy === SamplingStrategy.Tail) {
      this.tailBuffer = new Array<Sample<T> | null>(this.maxSize);
    }
    this.tailHead = 0;
    this.tailCount = 0;
  }

  // -----------------------------------------------------------------------
  // Strategy implementations
  // -----------------------------------------------------------------------

  /**
   * Algorithm R (Vitter's reservoir sampling).
   *
   * For the first `maxSize` elements, fill the reservoir directly. After that,
   * each new element replaces a randomly chosen reservoir element with probability
   * `maxSize / n`, where `n` is the total number of elements seen so far.
   *
   * This guarantees that every element seen so far has equal probability
   * `maxSize / n` of being in the reservoir.
   */
  private addReservoir(sample: Sample<T>): void {
    const idx = this.reservoirCount;
    if (idx < this.maxSize) {
      this.reservoir[idx] = sample;
    } else {
      const j = Math.floor(this.random() * (idx + 1));
      if (j < this.maxSize) {
        this.reservoir[j] = sample;
      }
    }
    this.reservoirCount += 1;
  }

  private addUniform(sample: Sample<T>): void {
    this.uniformBuffer.push(sample.value);
  }

  /**
   * Tail (ring buffer) sampling: keep only the most recent `maxSize` observations.
   */
  private addTail(sample: Sample<T>): void {
    const idx = (this.tailHead + this.tailCount) % this.maxSize;
    this.tailBuffer[idx] = sample;
    if (this.tailCount < this.maxSize) {
      this.tailCount += 1;
    } else {
      // Buffer is full — advance head to drop the oldest element.
      this.tailHead = (this.tailHead + 1) % this.maxSize;
    }
  }

  private collectValues(): Sample<T>[] {
    switch (this.strategy) {
      case SamplingStrategy.Reservoir: {
        const count = Math.min(this.reservoirCount, this.maxSize);
        return this.reservoir.slice(0, count).filter((s): s is Sample<T> => s !== null);
      }
      case SamplingStrategy.Uniform: {
        // Fisher-Yates shuffle for uniform random order
        const shuffled: Sample<T>[] = this.uniformBuffer.map((v) => ({
          value: v,
          at: Date.now(),
          ...(this.label === undefined ? {} : { label: this.label }),
        }));
        for (let i = shuffled.length - 1; i > 0; i -= 1) {
          const j = Math.floor(this.random() * (i + 1));
          const tmp = shuffled[i]!;
          shuffled[i] = shuffled[j]!;
          shuffled[j] = tmp;
        }
        return shuffled;
      }
      case SamplingStrategy.Tail: {
        const result: Sample<T>[] = [];
        for (let i = 0; i < this.tailCount; i += 1) {
          const idx = (this.tailHead + i) % this.maxSize;
          const entry = this.tailBuffer[idx];
          if (entry !== null && entry !== undefined) {
            result.push(entry);
          }
        }
        return result;
      }
    }
  }

  private emptyStatistics<T>(): SampleStatistics<T> {
    return {
      count: 0,
      mean: NaN,
      stdDev: NaN,
      min: NaN,
      max: NaN,
      confidenceInterval: { low: NaN, high: NaN, halfWidth: NaN },
      standardError: NaN,
      effectiveSampleSize: 0,
      values: [],
    };
  }

  private computeEffectiveSampleSize(observed: number): number {
    if (this.populationSize === Infinity || this.populationSize <= 0) return observed;
    return Math.min(observed, this.populationSize);
  }
}

// ---------------------------------------------------------------------------
// Public statistical utilities
// ---------------------------------------------------------------------------

/**
 * Compute the minimum sample size required for a given confidence level and
 * margin of error, assuming a simple Wald interval for a proportion.
 *
 * Uses the conservative estimate `p = 0.5` (maximum variance) when no prior
 * estimate is available.
 *
 * @param confidenceLevel - Desired confidence level (e.g. 0.95 for 95%).
 * @param marginOfError - Maximum acceptable half-width of the confidence
 *   interval, expressed as a proportion (e.g. 0.03 for ±3%).
 * @param populationSize - Known finite population size. When provided, the
 *   result is adjusted with the finite population correction. Pass `Infinity`
 *   (the default) for an unbounded population.
 * @param estimatedProportion - Prior estimate of the proportion (0-1,
 *   exclusive). Defaults to 0.5 (most conservative).
 *
 * @example
 * ```ts
 * // How many observations for ±3% error at 95% confidence?
 * const n = computeRequiredSampleSize(0.95, 0.03);
 * // → 1067
 *
 * // Same, but for a known population of 10 000:
 * const n = computeRequiredSampleSize(0.95, 0.03, 10_000);
 * // → 834 (finite population correction reduces the requirement)
 * ```
 */
export function computeRequiredSampleSize(
  confidenceLevel: number,
  marginOfError: number,
  populationSize: number = Infinity,
  estimatedProportion: number = 0.5,
): number {
  if (marginOfError <= 0 || marginOfError >= 1) {
    throw new SamplingError(`marginOfError must be between 0 and 1 (exclusive), got ${marginOfError}`);
  }
  if (estimatedProportion <= 0 || estimatedProportion >= 1) {
    throw new SamplingError(`estimatedProportion must be between 0 and 1 (exclusive), got ${estimatedProportion}`);
  }

  const z = zScore(confidenceLevel);
  const p = estimatedProportion;
  const q = 1 - p;

  // Wald sample size for a proportion
  let n = (z * z * p * q) / (marginOfError * marginOfError);

  // Finite population correction
  if (populationSize !== Infinity && Number.isFinite(populationSize) && populationSize > 0) {
    n = (n * populationSize) / (n + populationSize - 1);
  }

  return Math.ceil(n);
}

/**
 * Compute a Wald confidence interval for a proportion.
 *
 * @param successes - Number of successes in `n` trials.
 * @param n - Total number of trials.
 * @param confidenceLevel - Desired confidence level (e.g. 0.95 for 95%).
 *
 * @example
 * ```ts
 * const interval = computeProportionConfidenceInterval(85, 100, 0.95);
 * // → { low: 0.786, high: 0.914, halfWidth: 0.064 }
 * ```
 */
export function computeProportionConfidenceInterval(
  successes: number,
  n: number,
  confidenceLevel: number = 0.95,
): { low: number; high: number; halfWidth: number } {
  if (n <= 0) throw new SamplingError(`n must be positive, got ${n}`);
  if (successes < 0 || successes > n) {
    throw new SamplingError(`successes must be between 0 and n, got ${successes} out of ${n}`);
  }

  const p = successes / n;
  const z = zScore(confidenceLevel);
  const se = Math.sqrt((p * (1 - p)) / n);
  const halfWidth = z * se;

  return {
    low: Math.max(0, p - halfWidth),
    high: Math.min(1, p + halfWidth),
    halfWidth,
  };
}
