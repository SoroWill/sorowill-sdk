/**
 * Machine-learning inference in the browser (#863).
 *
 * A small, dependency-free engine for feed-forward (dense) networks. Models are
 * plain JSON ({@link ModelSpec}) so they can be fetched, cached, or exported
 * from a training tool, then loaded with {@link InferenceEngine.load}. Batches
 * are processed row by row.
 */

export type Activation = 'linear' | 'relu' | 'sigmoid' | 'tanh' | 'softmax';

export interface DenseLayerSpec {
  /** Weight matrix as `[outputs][inputs]`. */
  weights: number[][];
  /** One bias per output. */
  biases: number[];
  activation?: Activation;
}

export interface ModelSpec {
  name?: string;
  inputSize: number;
  layers: DenseLayerSpec[];
}

export class ModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelError';
  }
}

function activate(values: number[], kind: Activation): number[] {
  switch (kind) {
    case 'relu':
      return values.map((v) => Math.max(0, v));
    case 'sigmoid':
      return values.map((v) => 1 / (1 + Math.exp(-v)));
    case 'tanh':
      return values.map((v) => Math.tanh(v));
    case 'softmax': {
      const max = Math.max(...values);
      const exps = values.map((v) => Math.exp(v - max));
      const total = exps.reduce((a, b) => a + b, 0);
      return exps.map((v) => v / total);
    }
    default:
      return values;
  }
}

/** Checks the shapes in a model and throws {@link ModelError} on the first problem. */
export function validateModel(spec: ModelSpec): void {
  if (!Number.isInteger(spec.inputSize) || spec.inputSize < 1) throw new ModelError('inputSize must be a positive integer');
  if (spec.layers.length === 0) throw new ModelError('A model needs at least one layer');
  let width = spec.inputSize;
  spec.layers.forEach((layer, i) => {
    if (layer.weights.length === 0) throw new ModelError(`Layer ${i} has no neurons`);
    if (layer.biases.length !== layer.weights.length) throw new ModelError(`Layer ${i}: biases must match the number of neurons`);
    for (const row of layer.weights) {
      if (row.length !== width) throw new ModelError(`Layer ${i}: expected ${width} weights per neuron, got ${row.length}`);
    }
    width = layer.weights.length;
  });
}

export class InferenceEngine {
  private model: ModelSpec | undefined;

  /** Loads a model from a spec object or a JSON string. */
  load(source: ModelSpec | string): this {
    const spec = typeof source === 'string' ? (JSON.parse(source) as ModelSpec) : source;
    validateModel(spec);
    this.model = spec;
    return this;
  }

  /** Fetches a JSON model from `url` and loads it. */
  async loadFromUrl(url: string): Promise<this> {
    const response = await fetch(url);
    if (!response.ok) throw new ModelError(`Failed to fetch model: HTTP ${response.status}`);
    return this.load((await response.json()) as ModelSpec);
  }

  get loaded(): boolean {
    return this.model !== undefined;
  }

  /** Runs one input vector through the network. */
  predict(input: ArrayLike<number>): number[] {
    const model = this.model;
    if (!model) throw new ModelError('No model loaded');
    if (input.length !== model.inputSize) throw new ModelError(`Expected ${model.inputSize} inputs, got ${input.length}`);
    let values = Array.from(input);
    for (const layer of model.layers) {
      const raw = layer.weights.map((row, o) => row.reduce((sum, w, k) => sum + w * (values[k] as number), layer.biases[o] as number));
      values = activate(raw, layer.activation ?? 'linear');
    }
    return values;
  }

  /** Runs many input vectors. */
  predictBatch(inputs: ReadonlyArray<ArrayLike<number>>): number[][] {
    return inputs.map((input) => this.predict(input));
  }

  /** Index of the largest output for each input. */
  classify(input: ArrayLike<number>): number {
    const out = this.predict(input);
    return out.indexOf(Math.max(...out));
  }
}
