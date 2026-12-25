import { describe, expect, it } from 'vitest';
import { isSimdSupported, scalar, vectorAdd, vectorDot, vectorMul, vectorSum } from './simd';

describe('isSimdSupported', () => {
  it('returns a cached boolean', () => {
    const first = isSimdSupported();
    expect(typeof first).toBe('boolean');
    expect(isSimdSupported()).toBe(first);
  });
});

describe('scalar reference implementation', () => {
  it('add, mul, dot, and sum match hand-computed results', () => {
    const a = Float64Array.from([1, 2, 3]);
    const b = Float64Array.from([4, 5, 6]);
    expect(Array.from(scalar.add(a, b, new Float64Array(3)))).toEqual([5, 7, 9]);
    expect(Array.from(scalar.mul(a, b, new Float64Array(3)))).toEqual([4, 10, 18]);
    expect(scalar.dot(a, b)).toBe(32);
    expect(scalar.sum(a)).toBe(6);
  });
});

describe('vectorAdd / vectorMul', () => {
  it('matches the scalar reference for lengths spanning multiple lane widths', () => {
    for (const n of [0, 1, 3, 4, 5, 9]) {
      const a = Float32Array.from({ length: n }, (_, i) => i + 1);
      const b = Float32Array.from({ length: n }, (_, i) => i * 2);
      expect(Array.from(vectorAdd(a, b))).toEqual(Array.from(scalar.add(a, b, new Float32Array(n))));
      expect(Array.from(vectorMul(a, b))).toEqual(Array.from(scalar.mul(a, b, new Float32Array(n))));
    }
  });

  it('writes into a supplied out array instead of allocating', () => {
    const a = Float64Array.from([1, 2, 3, 4, 5]);
    const b = Float64Array.from([1, 1, 1, 1, 1]);
    const out = new Float64Array(5);
    const result = vectorAdd(a, b, out);
    expect(result).toBe(out);
    expect(Array.from(out)).toEqual([2, 3, 4, 5, 6]);
  });

  it('throws RangeError on length mismatch', () => {
    expect(() => vectorAdd(Float64Array.from([1]), Float64Array.from([1, 2]))).toThrow(RangeError);
    expect(() => vectorMul(Float64Array.from([1]), Float64Array.from([1, 2]))).toThrow(RangeError);
  });
});

describe('vectorDot / vectorSum', () => {
  it('matches the scalar reference for various lengths', () => {
    for (const n of [0, 1, 4, 5, 10]) {
      const a = Float64Array.from({ length: n }, (_, i) => i + 1);
      const b = Float64Array.from({ length: n }, (_, i) => i - 1);
      expect(vectorDot(a, b)).toBeCloseTo(scalar.dot(a, b));
      expect(vectorSum(a)).toBeCloseTo(scalar.sum(a));
    }
  });

  it('vectorDot throws RangeError on length mismatch', () => {
    expect(() => vectorDot(Float64Array.from([1]), Float64Array.from([1, 2]))).toThrow(RangeError);
  });
});
