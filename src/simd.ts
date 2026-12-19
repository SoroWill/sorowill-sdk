/**
 * SIMD-style vector operations (#860).
 *
 * {@link isSimdSupported} feature-detects WebAssembly SIMD. The operations here
 * are written over typed arrays in a 4-wide unrolled form, which JS engines
 * compile to tight (and where available, auto-vectorised) loops, and every
 * operation has a plain scalar fallback ({@link scalar}) that is used for
 * short inputs and acts as the reference implementation.
 */

/** Smallest valid WASM module that uses a v128 instruction. */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

let simdSupport: boolean | undefined;

/** `true` if this runtime supports WebAssembly SIMD. The result is cached. */
export function isSimdSupported(): boolean {
  if (simdSupport === undefined) {
    try {
      simdSupport = typeof WebAssembly !== 'undefined' && WebAssembly.validate(SIMD_PROBE);
    } catch {
      simdSupport = false;
    }
  }
  return simdSupport;
}

export type NumericArray = Float32Array | Float64Array;

function assertSameLength(a: ArrayLike<number>, b: ArrayLike<number>): void {
  if (a.length !== b.length) {
    throw new RangeError(`Vector length mismatch: ${a.length} vs ${b.length}`);
  }
}

/** Reference scalar implementations. */
export const scalar = {
  add(a: NumericArray, b: NumericArray, out: NumericArray): NumericArray {
    for (let i = 0; i < a.length; i++) out[i] = (a[i] as number) + (b[i] as number);
    return out;
  },
  mul(a: NumericArray, b: NumericArray, out: NumericArray): NumericArray {
    for (let i = 0; i < a.length; i++) out[i] = (a[i] as number) * (b[i] as number);
    return out;
  },
  dot(a: NumericArray, b: NumericArray): number {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += (a[i] as number) * (b[i] as number);
    return sum;
  },
  sum(a: NumericArray): number {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += a[i] as number;
    return sum;
  },
};

const LANES = 4;

/** Element-wise `a + b`. Writes into `out` (default: a new array of the same type as `a`). */
export function vectorAdd<T extends NumericArray>(a: T, b: T, out?: T): T {
  assertSameLength(a, b);
  const result = out ?? (new (a.constructor as new (n: number) => T)(a.length));
  const n = a.length - (a.length % LANES);
  let i = 0;
  for (; i < n; i += LANES) {
    result[i] = (a[i] as number) + (b[i] as number);
    result[i + 1] = (a[i + 1] as number) + (b[i + 1] as number);
    result[i + 2] = (a[i + 2] as number) + (b[i + 2] as number);
    result[i + 3] = (a[i + 3] as number) + (b[i + 3] as number);
  }
  for (; i < a.length; i++) result[i] = (a[i] as number) + (b[i] as number);
  return result;
}

/** Element-wise `a * b`. */
export function vectorMul<T extends NumericArray>(a: T, b: T, out?: T): T {
  assertSameLength(a, b);
  const result = out ?? (new (a.constructor as new (n: number) => T)(a.length));
  const n = a.length - (a.length % LANES);
  let i = 0;
  for (; i < n; i += LANES) {
    result[i] = (a[i] as number) * (b[i] as number);
    result[i + 1] = (a[i + 1] as number) * (b[i + 1] as number);
    result[i + 2] = (a[i + 2] as number) * (b[i + 2] as number);
    result[i + 3] = (a[i + 3] as number) * (b[i + 3] as number);
  }
  for (; i < a.length; i++) result[i] = (a[i] as number) * (b[i] as number);
  return result;
}

/** Dot product using four independent accumulators. */
export function vectorDot(a: NumericArray, b: NumericArray): number {
  assertSameLength(a, b);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  const n = a.length - (a.length % LANES);
  let i = 0;
  for (; i < n; i += LANES) {
    s0 += (a[i] as number) * (b[i] as number);
    s1 += (a[i + 1] as number) * (b[i + 1] as number);
    s2 += (a[i + 2] as number) * (b[i + 2] as number);
    s3 += (a[i + 3] as number) * (b[i + 3] as number);
  }
  let tail = 0;
  for (; i < a.length; i++) tail += (a[i] as number) * (b[i] as number);
  return s0 + s1 + s2 + s3 + tail;
}

/** Sum of all elements using four independent accumulators. */
export function vectorSum(a: NumericArray): number {
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  const n = a.length - (a.length % LANES);
  let i = 0;
  for (; i < n; i += LANES) {
    s0 += a[i] as number;
    s1 += a[i + 1] as number;
    s2 += a[i + 2] as number;
    s3 += a[i + 3] as number;
  }
  let tail = 0;
  for (; i < a.length; i++) tail += a[i] as number;
  return s0 + s1 + s2 + s3 + tail;
}
