/**
 * Quantum computing support (#862): a classical state-vector simulator.
 *
 * Build a circuit with chained gate calls, then simulate it. The simulation is
 * exact (no hardware involved) and holds `2^n` complex amplitudes, so it is
 * meant for small circuits — {@link MAX_QUBITS} is enforced.
 *
 * ```ts
 * const bell = new QuantumCircuit(2).h(0).cnot(0, 1);
 * bell.probabilities();   // [0.5, 0, 0, 0.5]
 * bell.measure(1000);     // { '00': ~500, '11': ~500 }
 * ```
 *
 * Bit order: qubit 0 is the least-significant bit of a basis-state index, and
 * measurement keys list qubit `n-1` first (`'q(n-1)...q0'`).
 */

export const MAX_QUBITS = 20;

export interface Complex {
  re: number;
  im: number;
}

/** A 2x2 unitary as `[[a, b], [c, d]]`. */
export type Gate2 = readonly [readonly [Complex, Complex], readonly [Complex, Complex]];

const c = (re: number, im = 0): Complex => ({ re, im });
const SQRT1_2 = Math.SQRT1_2;

export const GATES = {
  X: [[c(0), c(1)], [c(1), c(0)]] as Gate2,
  Y: [[c(0), c(0, -1)], [c(0, 1), c(0)]] as Gate2,
  Z: [[c(1), c(0)], [c(0), c(-1)]] as Gate2,
  H: [[c(SQRT1_2), c(SQRT1_2)], [c(SQRT1_2), c(-SQRT1_2)]] as Gate2,
  S: [[c(1), c(0)], [c(0), c(0, 1)]] as Gate2,
  T: [[c(1), c(0)], [c(0), c(SQRT1_2, SQRT1_2)]] as Gate2,
} as const;

export function rotationX(theta: number): Gate2 {
  const cos = Math.cos(theta / 2);
  const sin = Math.sin(theta / 2);
  return [[c(cos), c(0, -sin)], [c(0, -sin), c(cos)]];
}

export function rotationY(theta: number): Gate2 {
  const cos = Math.cos(theta / 2);
  const sin = Math.sin(theta / 2);
  return [[c(cos), c(-sin)], [c(sin), c(cos)]];
}

export function rotationZ(theta: number): Gate2 {
  return [[c(Math.cos(-theta / 2), Math.sin(-theta / 2)), c(0)], [c(0), c(Math.cos(theta / 2), Math.sin(theta / 2))]];
}

export class QuantumCircuit {
  private re: Float64Array;
  private im: Float64Array;

  constructor(readonly qubits: number) {
    if (!Number.isInteger(qubits) || qubits < 1 || qubits > MAX_QUBITS) {
      throw new RangeError(`qubits must be an integer from 1 to ${MAX_QUBITS}`);
    }
    this.re = new Float64Array(1 << qubits);
    this.im = new Float64Array(1 << qubits);
    this.re[0] = 1;
  }

  private check(q: number): void {
    if (!Number.isInteger(q) || q < 0 || q >= this.qubits) throw new RangeError(`Invalid qubit index: ${q}`);
  }

  /** Applies a single-qubit gate, optionally controlled by `control`. */
  apply(gate: Gate2, target: number, control?: number): this {
    this.check(target);
    if (control !== undefined) {
      this.check(control);
      if (control === target) throw new RangeError('control and target must differ');
    }
    const [[a, b], [cc, d]] = gate;
    const tBit = 1 << target;
    const cBit = control === undefined ? 0 : 1 << control;
    for (let i = 0; i < this.re.length; i++) {
      if (i & tBit) continue;
      if (cBit && !(i & cBit)) continue;
      const j = i | tBit;
      const r0 = this.re[i] as number;
      const i0 = this.im[i] as number;
      const r1 = this.re[j] as number;
      const i1 = this.im[j] as number;
      this.re[i] = a.re * r0 - a.im * i0 + b.re * r1 - b.im * i1;
      this.im[i] = a.re * i0 + a.im * r0 + b.re * i1 + b.im * r1;
      this.re[j] = cc.re * r0 - cc.im * i0 + d.re * r1 - d.im * i1;
      this.im[j] = cc.re * i0 + cc.im * r0 + d.re * i1 + d.im * r1;
    }
    return this;
  }

  x(q: number): this { return this.apply(GATES.X, q); }
  y(q: number): this { return this.apply(GATES.Y, q); }
  z(q: number): this { return this.apply(GATES.Z, q); }
  h(q: number): this { return this.apply(GATES.H, q); }
  s(q: number): this { return this.apply(GATES.S, q); }
  t(q: number): this { return this.apply(GATES.T, q); }
  rx(q: number, theta: number): this { return this.apply(rotationX(theta), q); }
  ry(q: number, theta: number): this { return this.apply(rotationY(theta), q); }
  rz(q: number, theta: number): this { return this.apply(rotationZ(theta), q); }
  cnot(control: number, target: number): this { return this.apply(GATES.X, target, control); }
  cz(control: number, target: number): this { return this.apply(GATES.Z, target, control); }

  swap(a: number, b: number): this {
    return this.cnot(a, b).cnot(b, a).cnot(a, b);
  }

  /** Current amplitude of basis state `index`. */
  amplitude(index: number): Complex {
    return { re: this.re[index] ?? 0, im: this.im[index] ?? 0 };
  }

  /** Probability of each basis state, indexed by state number. */
  probabilities(): number[] {
    return Array.from(this.re, (r, i) => r * r + (this.im[i] as number) ** 2);
  }

  /**
   * Samples `shots` measurements of all qubits and returns counts keyed by bit
   * string. Pass `random` for reproducible results.
   */
  measure(shots = 1, random: () => number = Math.random): Record<string, number> {
    const probs = this.probabilities();
    const counts: Record<string, number> = {};
    for (let s = 0; s < shots; s++) {
      let r = random();
      let outcome = probs.length - 1;
      for (let i = 0; i < probs.length; i++) {
        r -= probs[i] as number;
        if (r < 0) {
          outcome = i;
          break;
        }
      }
      const key = outcome.toString(2).padStart(this.qubits, '0');
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }

  /** Resets the circuit state to |0...0>. */
  reset(): this {
    this.re.fill(0);
    this.im.fill(0);
    this.re[0] = 1;
    return this;
  }
}
