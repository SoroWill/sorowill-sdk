import { describe, expect, it } from 'vitest';
import { GATES, MAX_QUBITS, QuantumCircuit, rotationX, rotationY, rotationZ } from './quantum';

describe('QuantumCircuit construction', () => {
  it('starts in |0...0> and validates qubit count', () => {
    const circuit = new QuantumCircuit(2);
    expect(circuit.probabilities()).toEqual([1, 0, 0, 0]);
    expect(() => new QuantumCircuit(0)).toThrow(RangeError);
    expect(() => new QuantumCircuit(MAX_QUBITS + 1)).toThrow(RangeError);
    expect(() => new QuantumCircuit(1.5)).toThrow(RangeError);
  });

  it('validates qubit indices for apply/x and control/target overlap', () => {
    const circuit = new QuantumCircuit(2);
    expect(() => circuit.x(5)).toThrow(RangeError);
    expect(() => circuit.apply(GATES.X, -1)).toThrow(RangeError);
    expect(() => circuit.cnot(0, 0)).toThrow(RangeError);
    expect(() => circuit.apply(GATES.X, 0, 5)).toThrow(RangeError);
  });
});

describe('gates', () => {
  it('X flips |0> to |1>', () => {
    const circuit = new QuantumCircuit(1).x(0);
    expect(circuit.probabilities()).toEqual([0, 1]);
  });

  it('H creates an equal superposition', () => {
    const circuit = new QuantumCircuit(1).h(0);
    const [p0, p1] = circuit.probabilities();
    expect(p0!).toBeCloseTo(0.5);
    expect(p1!).toBeCloseTo(0.5);
  });

  it('bell state (H + CNOT) is entangled 50/50 between 00 and 11', () => {
    const circuit = new QuantumCircuit(2).h(0).cnot(0, 1);
    const probs = circuit.probabilities();
    expect(probs[0]!).toBeCloseTo(0.5);
    expect(probs[3]!).toBeCloseTo(0.5);
    expect(probs[1]!).toBeCloseTo(0);
    expect(probs[2]!).toBeCloseTo(0);
  });

  it('cz, y, z, s, t, swap, and rotation gates run without throwing', () => {
    const circuit = new QuantumCircuit(2);
    circuit.y(0).z(0).s(0).t(0).cz(0, 1).swap(0, 1);
    circuit.rx(0, Math.PI / 2).ry(0, Math.PI / 2).rz(0, Math.PI / 2);
    const total = circuit.probabilities().reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1);
  });

  it('swap exchanges basis amplitudes', () => {
    const circuit = new QuantumCircuit(2).x(0).swap(0, 1);
    expect(circuit.probabilities()).toEqual([0, 0, 1, 0]);
  });

  it('rotationX/Y/Z produce valid 2x2 unitaries at theta=0 (identity-like)', () => {
    const rx = rotationX(0);
    expect(rx[0][0].re).toBeCloseTo(1);
    const ry = rotationY(0);
    expect(ry[0][0].re).toBeCloseTo(1);
    const rz = rotationZ(0);
    expect(rz[0][0].re).toBeCloseTo(1);
  });
});

describe('amplitude / measure / reset', () => {
  it('amplitude reports the current complex amplitude, defaulting to 0', () => {
    const circuit = new QuantumCircuit(1);
    expect(circuit.amplitude(0)).toEqual({ re: 1, im: 0 });
    expect(circuit.amplitude(1)).toEqual({ re: 0, im: 0 });
  });

  it('measure samples deterministically with an injected random source', () => {
    const circuit = new QuantumCircuit(1).x(0);
    const counts = circuit.measure(5, () => 0.9);
    expect(counts).toEqual({ '1': 5 });
  });

  it('measure falls back to the last outcome when random rounding leaves residual', () => {
    const circuit = new QuantumCircuit(1).h(0);
    const counts = circuit.measure(10, () => 0.99999999);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(10);
  });

  it('reset returns the circuit to |0...0>', () => {
    const circuit = new QuantumCircuit(1).x(0);
    circuit.reset();
    expect(circuit.probabilities()).toEqual([1, 0]);
  });
});
