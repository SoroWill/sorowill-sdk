import { describe, expect, it } from 'vitest';
import { createCompute, CpuCompute, GpuError, isGpuAvailable, WebGlCompute } from './gpu';

describe('gpu (Node: no WebGL2 available)', () => {
  it('isGpuAvailable is false without a WebGL2 context', () => {
    expect(isGpuAvailable()).toBe(false);
  });

  it('WebGlCompute.create returns undefined', () => {
    expect(WebGlCompute.create()).toBeUndefined();
  });

  it('createCompute falls back to CpuCompute', () => {
    const compute = createCompute();
    expect(compute).toBeInstanceOf(CpuCompute);
    expect(compute.kind).toBe('cpu');
  });

  it('CpuCompute.map applies the function element-wise', () => {
    const compute = new CpuCompute();
    const input = Float32Array.from([1, 2, 3]);
    const out = compute.map((x) => x * x, input);
    expect(Array.from(out)).toEqual([1, 4, 9]);
  });

  it('GpuError sets its name', () => {
    const error = new GpuError('boom');
    expect(error.name).toBe('GpuError');
    expect(error.message).toBe('boom');
  });
});
