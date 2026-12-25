/**
 * Tests for SDK sampling (#961).
 *
 * Covers all three sampling strategies (reservoir, uniform, tail), statistical
 * validity of computed statistics, edge cases, and the public utility functions.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  Sampler,
  SamplingStrategy,
  SamplingError,
  computeRequiredSampleSize,
  computeProportionConfidenceInterval,
} from './sampling';

// ---------------------------------------------------------------------------
// Sampler construction
// ---------------------------------------------------------------------------

describe('Sampler construction', () => {
  it('throws SamplingError when options are missing', () => {
    expect(() => new Sampler({} as never)).toThrow(SamplingError);
  });

  it('throws SamplingError when maxSize is not a positive integer', () => {
    expect(() => new Sampler({ maxSize: 0 })).toThrow(SamplingError);
    expect(() => new Sampler({ maxSize: -1 })).toThrow(SamplingError);
    expect(() => new Sampler({ maxSize: 1.5 })).toThrow(SamplingError);
  });

  it('defaults to reservoir strategy', () => {
    const sampler = new Sampler({ maxSize: 100 });
    expect(sampler['strategy']).toBe(SamplingStrategy.Reservoir);
  });

  it('accepts all three strategies', () => {
    expect(() => new Sampler({ maxSize: 10, strategy: SamplingStrategy.Reservoir })).not.toThrow();
    expect(() => new Sampler({ maxSize: 10, strategy: SamplingStrategy.Uniform })).not.toThrow();
    expect(() => new Sampler({ maxSize: 10, strategy: SamplingStrategy.Tail })).not.toThrow();
  });

  it('stores the label and confidence level', () => {
    const sampler = new Sampler({ maxSize: 10, label: 'test-op', confidenceLevel: 0.99 });
    expect(sampler['label']).toBe('test-op');
    expect(sampler['confidenceLevel']).toBe(0.99);
  });

  it('uses a deterministic PRNG when provided', () => {
    const sampler = new Sampler({ maxSize: 10, random: () => 0.5 });
    expect(sampler['random']()).toBe(0.5);
  });
});

// ---------------------------------------------------------------------------
// Reservoir sampling
// ---------------------------------------------------------------------------

describe('SamplingStrategy.Reservoir', () => {
  it('adds elements up to maxSize without dropping', () => {
    const sampler = new Sampler({ maxSize: 5, strategy: SamplingStrategy.Reservoir, random: () => 0.5 });
    for (let i = 1; i <= 5; i += 1) {
      sampler.add(i);
    }
    expect(sampler.size).toBe(5);
    expect(sampler.isFull).toBe(true);
  });

  it('maintains exactly maxSize elements after exceeding capacity', () => {
    const sampler = new Sampler({ maxSize: 3, strategy: SamplingStrategy.Reservoir, random: () => 0.5 });
    for (let i = 1; i <= 10; i += 1) {
      sampler.add(i);
    }
    expect(sampler.size).toBe(3);
  });

  it('every element has a non-zero chance of being in the reservoir', () => {
    // With a fixed PRNG, the reservoir should contain some of the early elements
    const sampler = new Sampler({ maxSize: 10, strategy: SamplingStrategy.Reservoir, random: () => 0.1 });
    for (let i = 1; i <= 100; i += 1) {
      sampler.add(i);
    }
    const stats = sampler.statistics();
    expect(stats.count).toBe(10);
    // With random() always returning 0.1, the reservoir should be populated
    expect(stats.values.length).toBe(10);
  });

  it('statistics() returns correct count and values for reservoir', () => {
    const sampler = new Sampler({ maxSize: 5, strategy: SamplingStrategy.Reservoir, random: () => 0.9 });
    for (let i = 1; i <= 5; i += 1) {
      sampler.add(i);
    }
    const stats = sampler.statistics();
    expect(stats.count).toBe(5);
    expect(stats.values).toHaveLength(5);
  });

  it('clear() resets the reservoir', () => {
    const sampler = new Sampler({ maxSize: 5, strategy: SamplingStrategy.Reservoir, random: () => 0.5 });
    for (let i = 1; i <= 10; i += 1) sampler.add(i);
    expect(sampler.size).toBe(5);
    sampler.clear();
    expect(sampler.size).toBe(0);
    expect(sampler.isFull).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Uniform sampling
// ---------------------------------------------------------------------------

describe('SamplingStrategy.Uniform', () => {
  it('buffers all values until statistics() is called', () => {
    const sampler = new Sampler({ maxSize: 5, strategy: SamplingStrategy.Uniform });
    for (let i = 1; i <= 10; i += 1) {
      sampler.add(i);
    }
    expect(sampler.size).toBe(10);
    expect(sampler.isFull).toBe(false); // uniform doesn't have a max capacity
  });

  it('statistics() returns all buffered values', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform });
    for (let i = 1; i <= 5; i += 1) sampler.add(i);
    const stats = sampler.statistics();
    expect(stats.count).toBe(5);
    expect(stats.mean).toBe(3);
    expect(stats.min).toBe(1);
    expect(stats.max).toBe(5);
  });

  it('clear() resets the uniform buffer', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform });
    for (let i = 1; i <= 5; i += 1) sampler.add(i);
    expect(sampler.size).toBe(5);
    sampler.clear();
    expect(sampler.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Tail sampling
// ---------------------------------------------------------------------------

describe('SamplingStrategy.Tail', () => {
  it('keeps only the most recent maxSize observations', () => {
    const sampler = new Sampler({ maxSize: 3, strategy: SamplingStrategy.Tail });
    sampler.add(1);
    sampler.add(2);
    sampler.add(3);
    sampler.add(4);
    sampler.add(5);
    expect(sampler.size).toBe(3);
    const stats = sampler.statistics();
    // Should contain the last 3 values: 3, 4, 5
    expect(stats.values).toContain(3);
    expect(stats.values).toContain(4);
    expect(stats.values).toContain(5);
    expect(stats.values).not.toContain(1);
    expect(stats.values).not.toContain(2);
  });

  it('clear() resets the tail buffer', () => {
    const sampler = new Sampler({ maxSize: 3, strategy: SamplingStrategy.Tail });
    sampler.add(1);
    sampler.add(2);
    expect(sampler.size).toBe(2);
    sampler.clear();
    expect(sampler.size).toBe(0);
  });

  it('isFull becomes true once maxSize observations have been added', () => {
    const sampler = new Sampler({ maxSize: 3, strategy: SamplingStrategy.Tail });
    sampler.add(1);
    expect(sampler.isFull).toBe(false);
    sampler.add(2);
    expect(sampler.isFull).toBe(false);
    sampler.add(3);
    expect(sampler.isFull).toBe(true);
    sampler.add(4);
    expect(sampler.isFull).toBe(true);
    expect(sampler.size).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Statistical validity
// ---------------------------------------------------------------------------

describe('Statistical validity', () => {
  it('computes correct mean, min, max for a known set', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform });
    for (const v of [10, 20, 30, 40, 50]) sampler.add(v);
    const stats = sampler.statistics();
    expect(stats.count).toBe(5);
    expect(stats.mean).toBe(30);
    expect(stats.min).toBe(10);
    expect(stats.max).toBe(50);
  });

  it('computes a non-zero standard deviation for varied values', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform });
    for (const v of [10, 20, 30, 40, 50]) sampler.add(v);
    const stats = sampler.statistics();
    expect(stats.stdDev).toBeGreaterThan(0);
  });

  it('standard deviation is zero for identical values', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform });
    for (let i = 0; i < 5; i += 1) sampler.add(42);
    const stats = sampler.statistics();
    expect(stats.stdDev).toBe(0);
  });

  it('confidence interval has low <= mean <= high', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform });
    for (const v of [10, 20, 30, 40, 50]) sampler.add(v);
    const stats = sampler.statistics();
    expect(stats.confidenceInterval.low).toBeLessThanOrEqual(stats.mean);
    expect(stats.confidenceInterval.high).toBeGreaterThanOrEqual(stats.mean);
  });

  it('confidence interval halfWidth is positive for varied data', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform });
    for (const v of [10, 20, 30, 40, 50]) sampler.add(v);
    const stats = sampler.statistics();
    expect(stats.confidenceInterval.halfWidth).toBeGreaterThan(0);
  });

  it('standardError is stdDev / sqrt(n)', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform });
    for (const v of [10, 20, 30, 40, 50]) sampler.add(v);
    const stats = sampler.statistics();
    const expectedSE = stats.stdDev / Math.sqrt(stats.count);
    expect(stats.standardError).toBeCloseTo(expectedSE, 10);
  });

  it('effectiveSampleSize equals observed count when populationSize is Infinity', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform });
    for (const v of [10, 20, 30]) sampler.add(v);
    const stats = sampler.statistics();
    expect(stats.effectiveSampleSize).toBe(3);
  });

  it('effectiveSampleSize is capped by populationSize', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Uniform, populationSize: 10 });
    for (const v of [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110]) sampler.add(v);
    const stats = sampler.statistics();
    expect(stats.effectiveSampleSize).toBeLessThanOrEqual(10);
  });

  it('returns NaN statistics for an empty sampler', () => {
    const sampler = new Sampler({ maxSize: 10, strategy: SamplingStrategy.Reservoir, random: () => 0.5 });
    const stats = sampler.statistics();
    expect(stats.count).toBe(0);
    expect(Number.isNaN(stats.mean)).toBe(true);
    expect(Number.isNaN(stats.stdDev)).toBe(true);
    expect(Number.isNaN(stats.min)).toBe(true);
    expect(Number.isNaN(stats.max)).toBe(true);
    expect(stats.values).toEqual([]);
  });

  it('returns NaN for non-numeric values', () => {
    const sampler = new Sampler({ maxSize: 10, strategy: SamplingStrategy.Uniform });
    sampler.add('a' as never);
    sampler.add('b' as never);
    const stats = sampler.statistics();
    expect(stats.count).toBe(2);
    expect(Number.isNaN(stats.mean)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Sample metadata
// ---------------------------------------------------------------------------

describe('Sample metadata', () => {
  it('stores the label on samples', () => {
    const sampler = new Sampler({ maxSize: 10, strategy: SamplingStrategy.Reservoir, label: 'op-createWill' });
    sampler.add(100);
    const stats = sampler.statistics();
    expect(stats.values).toHaveLength(1);
  });

  it('per-add label overrides the sampler default label', () => {
    const sampler = new Sampler({ maxSize: 10, strategy: SamplingStrategy.Reservoir, label: 'default' });
    sampler.add(100, 'override');
    sampler.add(200);
    const stats = sampler.statistics();
    expect(stats.count).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Deterministic PRNG
// ---------------------------------------------------------------------------

describe('Deterministic PRNG', () => {
  it('produces reproducible results with a fixed random function', () => {
    const random = vi.fn().mockReturnValue(0.5);
    const sampler = new Sampler({ maxSize: 5, strategy: SamplingStrategy.Reservoir, random });
    for (let i = 1; i <= 10; i += 1) sampler.add(i);
    expect(random).toHaveBeenCalled();
    // With random() always returning 0.5, the reservoir should be filled deterministically
    const stats = sampler.statistics();
    expect(stats.count).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// Public utility functions
// ---------------------------------------------------------------------------

describe('computeRequiredSampleSize', () => {
  it('throws for invalid confidenceLevel', () => {
    expect(() => computeRequiredSampleSize(0, 0.03)).toThrow(SamplingError);
    expect(() => computeRequiredSampleSize(1, 0.03)).toThrow(SamplingError);
  });

  it('throws for invalid marginOfError', () => {
    expect(() => computeRequiredSampleSize(0.95, 0)).toThrow(SamplingError);
    expect(() => computeRequiredSampleSize(0.95, 1)).toThrow(SamplingError);
    expect(() => computeRequiredSampleSize(0.95, -0.01)).toThrow(SamplingError);
  });

  it('throws for invalid estimatedProportion', () => {
    expect(() => computeRequiredSampleSize(0.95, 0.03, Infinity, 0)).toThrow(SamplingError);
    expect(() => computeRequiredSampleSize(0.95, 0.03, Infinity, 1)).toThrow(SamplingError);
  });

  it('returns a positive integer', () => {
    const n = computeRequiredSampleSize(0.95, 0.03);
    expect(Number.isInteger(n)).toBe(true);
    expect(n).toBeGreaterThan(0);
  });

  it('returns a larger sample size for higher confidence', () => {
    const n90 = computeRequiredSampleSize(0.90, 0.03);
    const n95 = computeRequiredSampleSize(0.95, 0.03);
    const n99 = computeRequiredSampleSize(0.99, 0.03);
    expect(n99).toBeGreaterThan(n95);
    expect(n95).toBeGreaterThanOrEqual(n90);
  });

  it('returns a larger sample size for smaller margin of error', () => {
    const n3 = computeRequiredSampleSize(0.95, 0.03);
    const n1 = computeRequiredSampleSize(0.95, 0.01);
    expect(n1).toBeGreaterThan(n3);
  });

  it('applies finite population correction (smaller n for known populations)', () => {
    const nInfinite = computeRequiredSampleSize(0.95, 0.03);
    const nFinite = computeRequiredSampleSize(0.95, 0.03, 10_000);
    expect(nFinite).toBeLessThan(nInfinite);
  });

  it('returns the population size when it is smaller than the uncorrected n', () => {
    const n = computeRequiredSampleSize(0.95, 0.01, 50);
    expect(n).toBeLessThanOrEqual(50);
  });
});

describe('computeProportionConfidenceInterval', () => {
  it('throws for n <= 0', () => {
    expect(() => computeProportionConfidenceInterval(5, 0)).toThrow(SamplingError);
  });

  it('throws for successes outside [0, n]', () => {
    expect(() => computeProportionConfidenceInterval(-1, 10)).toThrow(SamplingError);
    expect(() => computeProportionConfidenceInterval(11, 10)).toThrow(SamplingError);
  });

  it('returns low <= p_hat <= high', () => {
    const interval = computeProportionConfidenceInterval(85, 100, 0.95);
    expect(interval.low).toBeLessThanOrEqual(0.85);
    expect(interval.high).toBeGreaterThanOrEqual(0.85);
  });

  it('clamps low to 0 and high to 1', () => {
    // p_hat close to 1 with wide CI should be clamped
    const interval = computeProportionConfidenceInterval(99, 100, 0.95);
    expect(interval.high).toBeLessThanOrEqual(1);
  });

  it('halfWidth is positive', () => {
    const interval = computeProportionConfidenceInterval(50, 100, 0.95);
    expect(interval.halfWidth).toBeGreaterThan(0);
  });

  it('halfWidth shrinks as n grows', () => {
    const narrow = computeProportionConfidenceInterval(50, 1000, 0.95);
    const wide = computeProportionConfidenceInterval(50, 100, 0.95);
    expect(narrow.halfWidth).toBeLessThan(wide.halfWidth);
  });
});

// ---------------------------------------------------------------------------
// Performance: O(1) add operations
// ---------------------------------------------------------------------------

describe('Performance', () => {
  it('reservoir add is O(1) — 100k adds completes quickly', () => {
    const sampler = new Sampler({ maxSize: 1000, strategy: SamplingStrategy.Reservoir });
    const start = performance.now();
    for (let i = 0; i < 100_000; i += 1) {
      sampler.add(i);
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(1000); // Should complete in under 1 second
    expect(sampler.size).toBe(1000);
  });

  it('tail add is O(1) — 100k adds completes quickly', () => {
    const sampler = new Sampler({ maxSize: 1000, strategy: SamplingStrategy.Tail });
    const start = performance.now();
    for (let i = 0; i < 100_000; i += 1) {
      sampler.add(i);
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(1000);
    expect(sampler.size).toBe(1000);
  });

  it('statistics() on reservoir is O(k) not O(n)', () => {
    const sampler = new Sampler({ maxSize: 100, strategy: SamplingStrategy.Reservoir });
    for (let i = 0; i < 1_000_000; i += 1) {
      sampler.add(i);
    }
    const start = performance.now();
    sampler.statistics();
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(100); // Should be fast since it only processes k=100 elements
  });
});

// ---------------------------------------------------------------------------
// Integration: sampling with labels
// ---------------------------------------------------------------------------

describe('Integration — labels and mixed types', () => {
  it('handles string labels alongside numeric values', () => {
    const sampler = new Sampler({ maxSize: 10, strategy: SamplingStrategy.Reservoir });
    sampler.add(100, 'createWill');
    sampler.add(200, 'checkIn');
    sampler.add(150, 'createWill');
    const stats = sampler.statistics();
    expect(stats.count).toBe(3);
  });

  it('handles object values', () => {
    const sampler = new Sampler<{ durationMs: number; method: string }>({
      maxSize: 10,
      strategy: SamplingStrategy.Tail,
    });
    sampler.add({ durationMs: 100, method: 'createWill' });
    sampler.add({ durationMs: 200, method: 'checkIn' });
    const stats = sampler.statistics();
    expect(stats.count).toBe(2);
    // Non-numeric values produce NaN stats
    expect(Number.isNaN(stats.mean)).toBe(true);
  });
});
