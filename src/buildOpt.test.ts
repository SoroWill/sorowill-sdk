import { describe, expect, it } from 'vitest';
import { createBuildOptimizationConfig, getBuildOptimizationStrategy, optimizeBundleChunks } from './buildOpt';

describe('createBuildOptimizationConfig', () => {
  it('applies defaults and overrides', () => {
    expect(createBuildOptimizationConfig()).toEqual({
      splitting: true,
      treeshake: true,
      minify: true,
      sideEffects: false,
      target: 'es2022',
    });
    expect(createBuildOptimizationConfig({ minify: false }).minify).toBe(false);
  });
});

describe('getBuildOptimizationStrategy', () => {
  it('returns the default and aggressive strategies by name', () => {
    expect(getBuildOptimizationStrategy().name).toBe('default');
    expect(getBuildOptimizationStrategy('aggressive').name).toBe('aggressive');
  });

  it('throws for an unknown strategy name', () => {
    expect(() => getBuildOptimizationStrategy('nope')).toThrow(/Unknown build optimization strategy/);
  });
});

describe('optimizeBundleChunks', () => {
  it('applies the default strategy and options', () => {
    const report = optimizeBundleChunks([{ name: 'main', rawBytes: 1000 }]);
    expect(report).toEqual([{ chunk: 'main', rawBytes: 1000, optimizedBytes: Math.round(1000 * 0.7 * 0.65) }]);
  });

  it('skips treeshake/minify factors when disabled', () => {
    const report = optimizeBundleChunks(
      [{ name: 'main', rawBytes: 1000 }],
      createBuildOptimizationConfig({ treeshake: false, minify: false }),
    );
    expect(report[0]).toEqual({ chunk: 'main', rawBytes: 1000, optimizedBytes: 1000 });
  });

  it('never reports less than 1 optimized byte', () => {
    const report = optimizeBundleChunks([{ name: 'tiny', rawBytes: 1 }]);
    expect(report[0]!.optimizedBytes).toBeGreaterThanOrEqual(1);
  });

  it('uses the aggressive strategy when supplied', () => {
    const aggressive = getBuildOptimizationStrategy('aggressive');
    const report = optimizeBundleChunks([{ name: 'main', rawBytes: 1000 }], createBuildOptimizationConfig(), aggressive);
    expect(report[0]!.optimizedBytes).toBe(Math.round(1000 * 0.6 * 0.55));
  });
});
