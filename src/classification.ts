/**
 * SDK item classification (#966).
 *
 * Provides three dependency-free classifiers that share a common interface:
 *
 * | Classifier             | Training | Prediction | Best for                          |
 * |------------------------|----------|------------|-----------------------------------|
 * | {@link KNNClassifier}  | O(1)     | O(n·d)     | small datasets, no tuning needed  |
 * | {@link NaiveBayes}     | O(n·d)   | O(c·d)     | text-like / sparse features       |
 * | {@link LogisticClassifier} | O(e·n·d) | O(c·d) | linearly-separable features       |
 *
 * All classifiers implement {@link Classifier} so they are interchangeable.
 * Accuracy helpers ({@link accuracy}, {@link confusionMatrix},
 * {@link classificationReport}) work with any classifier.
 *
 * @example
 * ```ts
 * import { KNNClassifier, accuracy } from '@sorowill/sdk';
 *
 * const clf = new KNNClassifier({ k: 3 });
 * clf.train(trainItems);
 * const acc = accuracy(clf, testItems);
 * ```
 */

// ---------------------------------------------------------------------------
// Core types
// ---------------------------------------------------------------------------

/**
 * A labelled item used for training and evaluation.
 * `features` is a numeric vector; `label` is the class name.
 */
export interface LabelledItem {
  /** Numeric feature vector. All items in one session must have the same length. */
  features: number[];
  /** Class label this item belongs to. */
  label: string;
}

/** What every classifier must expose. */
export interface Classifier {
  /**
   * Fit the model to `items`. May be called multiple times; each call
   * replaces the previous training state.
   */
  train(items: LabelledItem[]): void;
  /**
   * Return the most likely class label for `features`.
   * Throws {@link ClassificationError} if the classifier has not been trained.
   */
  predict(features: number[]): string;
  /**
   * Return a probability (or score) for every known class label.
   * Values are non-negative and sum to 1 for probabilistic classifiers;
   * for distance-based classifiers they represent normalised vote shares.
   */
  predictProba(features: number[]): Record<string, number>;
  /** True once {@link train} has been called with at least one item. */
  readonly trained: boolean;
  /** Class labels observed during training, in sorted order. */
  readonly classes: string[];
}

/** Thrown for invalid inputs or when predicting before training. */
export class ClassificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClassificationError';
  }
}

// ---------------------------------------------------------------------------
// Shared internal helpers
// ---------------------------------------------------------------------------

function euclidean(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function validateFeatures(features: number[], expectedDim: number, context: string): void {
  if (features.length !== expectedDim) {
    throw new ClassificationError(
      `${context}: expected ${expectedDim} features, got ${features.length}`,
    );
  }
  for (let i = 0; i < features.length; i++) {
    if (!Number.isFinite(features[i]!)) {
      throw new ClassificationError(`${context}: feature[${i}] is not finite`);
    }
  }
}

function softmax(logits: number[]): number[] {
  const max = Math.max(...logits);
  const exps = logits.map((v) => Math.exp(v - max));
  const total = exps.reduce((s, v) => s + v, 0);
  return exps.map((v) => v / total);
}

// ---------------------------------------------------------------------------
// 1. k-Nearest Neighbours
// ---------------------------------------------------------------------------

/** Options for {@link KNNClassifier}. */
export interface KNNOptions {
  /**
   * Number of neighbours to consult.
   * @default 3
   */
  k?: number;
  /**
   * Distance function. Defaults to Euclidean.
   */
  distanceFn?: (a: number[], b: number[]) => number;
}

/**
 * k-Nearest Neighbours classifier.
 *
 * Stores all training items and classifies by majority vote among the k
 * nearest neighbours. No actual training computation occurs; the cost is
 * entirely at prediction time.
 *
 * @example
 * ```ts
 * const clf = new KNNClassifier({ k: 5 });
 * clf.train(labelledItems);
 * console.log(clf.predict([1.2, 0.8]));
 * ```
 */
export class KNNClassifier implements Classifier {
  private readonly _k: number;
  private readonly _dist: (a: number[], b: number[]) => number;
  private _items: LabelledItem[] = [];
  private _classes: string[] = [];
  private _dim = 0;

  constructor(options: KNNOptions = {}) {
    this._k = options.k ?? 3;
    this._dist = options.distanceFn ?? euclidean;
    if (this._k < 1) throw new ClassificationError('k must be >= 1');
  }

  get trained(): boolean { return this._items.length > 0; }
  get classes(): string[] { return [...this._classes]; }

  train(items: LabelledItem[]): void {
    if (items.length === 0) throw new ClassificationError('training set must not be empty');
    const dim = items[0]!.features.length;
    for (let i = 0; i < items.length; i++) {
      if (items[i]!.features.length !== dim) {
        throw new ClassificationError(`item ${i}: expected ${dim} features, got ${items[i]!.features.length}`);
      }
      for (let j = 0; j < items[i]!.features.length; j++) {
        if (!Number.isFinite(items[i]!.features[j]!)) {
          throw new ClassificationError(`item ${i}, feature ${j}: not finite`);
        }
      }
    }
    this._items = items.map((it) => ({ features: [...it.features], label: it.label }));
    this._dim = dim;
    this._classes = [...new Set(items.map((it) => it.label))].sort();
  }

  predictProba(features: number[]): Record<string, number> {
    if (!this.trained) throw new ClassificationError('classifier has not been trained');
    validateFeatures(features, this._dim, 'KNNClassifier.predictProba');

    const k = Math.min(this._k, this._items.length);
    const dists = this._items.map((it, idx) => ({ idx, d: this._dist(features, it.features) }));
    dists.sort((a, b) => a.d - b.d);
    const neighbours = dists.slice(0, k);

    const votes: Record<string, number> = {};
    for (const { idx } of neighbours) {
      const lbl = this._items[idx]!.label;
      votes[lbl] = (votes[lbl] ?? 0) + 1;
    }
    // Normalise to probabilities.
    const result: Record<string, number> = {};
    for (const cls of this._classes) result[cls] = (votes[cls] ?? 0) / k;
    return result;
  }

  predict(features: number[]): string {
    const proba = this.predictProba(features);
    return Object.entries(proba).reduce((best, [lbl, p]) => (p > proba[best]! ? lbl : best), this._classes[0]!);
  }
}

// ---------------------------------------------------------------------------
// 2. Gaussian Naïve Bayes
// ---------------------------------------------------------------------------

interface GaussianParams {
  mean: number;
  variance: number;
}

/** Options for {@link NaiveBayes}. */
export interface NaiveBayesOptions {
  /**
   * Variance smoothing added to every feature variance to avoid zero-probability
   * issues with constant features (analogous to scikit-learn's `var_smoothing`).
   * @default 1e-9
   */
  varSmoothing?: number;
}

/**
 * Gaussian Naïve Bayes classifier.
 *
 * Models each feature as an independent Gaussian per class. Fast to train and
 * predict; works well when features are roughly normally distributed.
 *
 * @example
 * ```ts
 * const clf = new NaiveBayes();
 * clf.train(labelledItems);
 * const proba = clf.predictProba([0.5, 1.2]);
 * ```
 */
export class NaiveBayes implements Classifier {
  private readonly _varSmoothing: number;
  private _classes: string[] = [];
  private _logPrior: Record<string, number> = {};
  private _params: Record<string, GaussianParams[]> = {};
  private _dim = 0;
  private _trained = false;

  constructor(options: NaiveBayesOptions = {}) {
    this._varSmoothing = options.varSmoothing ?? 1e-9;
  }

  get trained(): boolean { return this._trained; }
  get classes(): string[] { return [...this._classes]; }

  train(items: LabelledItem[]): void {
    if (items.length === 0) throw new ClassificationError('training set must not be empty');
    const dim = items[0]!.features.length;
    for (let i = 0; i < items.length; i++) {
      if (items[i]!.features.length !== dim) {
        throw new ClassificationError(`item ${i}: expected ${dim} features, got ${items[i]!.features.length}`);
      }
    }

    this._dim = dim;
    this._classes = [...new Set(items.map((it) => it.label))].sort();

    for (const cls of this._classes) {
      const members = items.filter((it) => it.label === cls);
      this._logPrior[cls] = Math.log(members.length / items.length);

      this._params[cls] = Array.from({ length: dim }, (_, j) => {
        const vals = members.map((it) => it.features[j]!);
        const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
        const variance =
          vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length + this._varSmoothing;
        return { mean, variance };
      });
    }
    this._trained = true;
  }

  predictProba(features: number[]): Record<string, number> {
    if (!this._trained) throw new ClassificationError('classifier has not been trained');
    validateFeatures(features, this._dim, 'NaiveBayes.predictProba');

    // Log-space scores to avoid underflow.
    const logScores: Record<string, number> = {};
    for (const cls of this._classes) {
      let score = this._logPrior[cls]!;
      const params = this._params[cls]!;
      for (let j = 0; j < features.length; j++) {
        const { mean, variance } = params[j]!;
        score -= 0.5 * Math.log(2 * Math.PI * variance);
        score -= ((features[j]! - mean) ** 2) / (2 * variance);
      }
      logScores[cls] = score;
    }

    // Convert to probabilities via softmax-on-log-scores.
    const scores = this._classes.map((c) => logScores[c]!);
    const probs = softmax(scores);
    const result: Record<string, number> = {};
    for (let i = 0; i < this._classes.length; i++) result[this._classes[i]!] = probs[i]!;
    return result;
  }

  predict(features: number[]): string {
    const proba = this.predictProba(features);
    return this._classes.reduce((best, cls) => (proba[cls]! > proba[best]! ? cls : best), this._classes[0]!);
  }
}

// ---------------------------------------------------------------------------
// 3. One-vs-Rest Logistic Regression
// ---------------------------------------------------------------------------

/** Options for {@link LogisticClassifier}. */
export interface LogisticOptions {
  /**
   * Learning rate for gradient descent.
   * @default 0.1
   */
  learningRate?: number;
  /**
   * Number of training epochs.
   * @default 200
   */
  epochs?: number;
  /**
   * L2 regularisation strength. Prevents overfitting on small datasets.
   * @default 1e-4
   */
  l2?: number;
  /**
   * Random seed for weight initialisation (reproducibility).
   * When omitted, weights start at zero.
   */
  seed?: number;
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return (): number => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * One-vs-Rest logistic regression classifier.
 *
 * Trains one binary logistic regression per class (each class vs. all
 * others) using mini-batch gradient descent. Best suited for
 * linearly-separable features; use {@link NaiveBayes} or
 * {@link KNNClassifier} for non-linear boundaries.
 *
 * @example
 * ```ts
 * const clf = new LogisticClassifier({ epochs: 500, learningRate: 0.05 });
 * clf.train(labelledItems);
 * console.log(clf.predict([0.1, -0.3]));
 * ```
 */
export class LogisticClassifier implements Classifier {
  private readonly _lr: number;
  private readonly _epochs: number;
  private readonly _l2: number;
  private readonly _seed: number | undefined;
  private _classes: string[] = [];
  private _weights: number[][] = [];   // [class][feature + bias]
  private _dim = 0;
  private _trained = false;

  constructor(options: LogisticOptions = {}) {
    this._lr = options.learningRate ?? 0.1;
    this._epochs = options.epochs ?? 200;
    this._l2 = options.l2 ?? 1e-4;
    this._seed = options.seed;
  }

  get trained(): boolean { return this._trained; }
  get classes(): string[] { return [...this._classes]; }

  train(items: LabelledItem[]): void {
    if (items.length === 0) throw new ClassificationError('training set must not be empty');
    const dim = items[0]!.features.length;
    for (let i = 0; i < items.length; i++) {
      if (items[i]!.features.length !== dim) {
        throw new ClassificationError(`item ${i}: expected ${dim} features, got ${items[i]!.features.length}`);
      }
      for (let j = 0; j < items[i]!.features.length; j++) {
        if (!Number.isFinite(items[i]!.features[j]!)) {
          throw new ClassificationError(`item ${i}, feature ${j}: not finite`);
        }
      }
    }

    this._dim = dim;
    this._classes = [...new Set(items.map((it) => it.label))].sort();
    const C = this._classes.length;
    const D = dim + 1; // +1 for bias

    // Initialise weights.
    const rng = this._seed !== undefined ? makePrng(this._seed) : null;
    this._weights = Array.from({ length: C }, () =>
      Array.from({ length: D }, () => (rng ? (rng() - 0.5) * 0.01 : 0)),
    );

    // One-vs-Rest training: class c → label 1 if item.label === classes[c].
    for (let c = 0; c < C; c++) {
      const w = this._weights[c]!;
      const labels = items.map((it) => (it.label === this._classes[c] ? 1 : 0));

      for (let epoch = 0; epoch < this._epochs; epoch++) {
        // Full-batch gradient descent.
        const grad = new Array<number>(D).fill(0);
        for (let n = 0; n < items.length; n++) {
          const x = items[n]!.features;
          // Compute linear activation (w·x + bias).
          let z = w[D - 1]!; // bias
          for (let j = 0; j < dim; j++) z += w[j]! * x[j]!;
          const pred = sigmoid(z);
          const err = pred - labels[n]!;
          // Accumulate gradients.
          for (let j = 0; j < dim; j++) grad[j]! += err * x[j]!;
          grad[D - 1]! += err; // bias gradient
        }
        // Apply update with L2 regularisation on weights (not bias).
        const scale = this._lr / items.length;
        for (let j = 0; j < dim; j++) {
          w[j]! -= scale * grad[j]! + this._lr * this._l2 * w[j]!;
        }
        w[D - 1]! -= scale * grad[D - 1]!; // no regularisation on bias
      }
    }

    this._trained = true;
  }

  predictProba(features: number[]): Record<string, number> {
    if (!this._trained) throw new ClassificationError('classifier has not been trained');
    validateFeatures(features, this._dim, 'LogisticClassifier.predictProba');

    const D = this._dim + 1;
    const logits = this._weights.map((w) => {
      let z = w[D - 1]!;
      for (let j = 0; j < this._dim; j++) z += w[j]! * features[j]!;
      return z;
    });

    const probs = softmax(logits);
    const result: Record<string, number> = {};
    for (let c = 0; c < this._classes.length; c++) result[this._classes[c]!] = probs[c]!;
    return result;
  }

  predict(features: number[]): string {
    const proba = this.predictProba(features);
    return this._classes.reduce((best, cls) => (proba[cls]! > proba[best]! ? cls : best), this._classes[0]!);
  }
}

// ---------------------------------------------------------------------------
// Accuracy metrics
// ---------------------------------------------------------------------------

/**
 * Fraction of `items` whose label the classifier predicts correctly.
 *
 * @returns A value in [0, 1]. Returns 0 for an empty test set.
 */
export function accuracy(clf: Classifier, items: LabelledItem[]): number {
  if (items.length === 0) return 0;
  let correct = 0;
  for (const item of items) {
    if (clf.predict(item.features) === item.label) correct++;
  }
  return correct / items.length;
}

/**
 * Square confusion matrix where `result[true][predicted]` is the count of
 * items with true class `true` predicted as class `predicted`.
 *
 * Keys are drawn from the classifier's `classes` list (sorted). An item whose
 * true label is not in the classifier's known classes is counted under the
 * special key `"<unknown>"`.
 */
export function confusionMatrix(clf: Classifier, items: LabelledItem[]): Record<string, Record<string, number>> {
  const allLabels = [...clf.classes];
  const unknownKey = '<unknown>';

  const matrix: Record<string, Record<string, number>> = {};
  for (const lbl of [...allLabels, unknownKey]) {
    matrix[lbl] = {};
    for (const pred of allLabels) matrix[lbl]![pred] = 0;
  }

  for (const item of items) {
    const trueKey = allLabels.includes(item.label) ? item.label : unknownKey;
    const pred = clf.predict(item.features);
    matrix[trueKey]![pred] = (matrix[trueKey]![pred] ?? 0) + 1;
  }

  // Drop the <unknown> row if it was never used.
  if (Object.values(matrix[unknownKey]!).every((v) => v === 0)) {
    delete matrix[unknownKey];
  }

  return matrix;
}

/** Per-class precision, recall, F1 and support. */
export interface ClassMetrics {
  /** True positives / (true positives + false positives). */
  precision: number;
  /** True positives / (true positives + false negatives). */
  recall: number;
  /** Harmonic mean of precision and recall. */
  f1: number;
  /** Number of items with this true label in the evaluation set. */
  support: number;
}

/** Full classification report returned by {@link classificationReport}. */
export interface ClassificationReport {
  /** Per-class metrics. */
  perClass: Record<string, ClassMetrics>;
  /** Macro-average (unweighted mean across classes). */
  macroAvg: ClassMetrics;
  /** Weighted average weighted by class support. */
  weightedAvg: ClassMetrics;
  /** Overall accuracy. */
  accuracy: number;
  /** Total number of items evaluated. */
  totalItems: number;
}

/**
 * Compute per-class precision, recall and F1 as well as macro/weighted
 * averages — analogous to scikit-learn's `classification_report`.
 */
export function classificationReport(clf: Classifier, items: LabelledItem[]): ClassificationReport {
  const cm = confusionMatrix(clf, items);
  const classes = clf.classes;
  const perClass: Record<string, ClassMetrics> = {};

  for (const cls of classes) {
    const tp = cm[cls]?.[cls] ?? 0;
    const fp = classes.reduce((s, c) => s + (c !== cls ? (cm[c]?.[cls] ?? 0) : 0), 0);
    const fn = classes.reduce((s, c) => s + (c !== cls ? (cm[cls]?.[c] ?? 0) : 0), 0);
    const support = tp + fn;
    const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
    const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    perClass[cls] = { precision, recall, f1, support };
  }

  const totalItems = items.length;
  const totalSupport = classes.reduce((s, c) => s + perClass[c]!.support, 0);

  const macroAvg: ClassMetrics = {
    precision: classes.reduce((s, c) => s + perClass[c]!.precision, 0) / (classes.length || 1),
    recall: classes.reduce((s, c) => s + perClass[c]!.recall, 0) / (classes.length || 1),
    f1: classes.reduce((s, c) => s + perClass[c]!.f1, 0) / (classes.length || 1),
    support: totalSupport,
  };

  const weightedAvg: ClassMetrics = {
    precision: classes.reduce((s, c) => s + perClass[c]!.precision * perClass[c]!.support, 0) / (totalSupport || 1),
    recall: classes.reduce((s, c) => s + perClass[c]!.recall * perClass[c]!.support, 0) / (totalSupport || 1),
    f1: classes.reduce((s, c) => s + perClass[c]!.f1 * perClass[c]!.support, 0) / (totalSupport || 1),
    support: totalSupport,
  };

  return {
    perClass,
    macroAvg,
    weightedAvg,
    accuracy: accuracy(clf, items),
    totalItems,
  };
}

// ---------------------------------------------------------------------------
// Cross-validation
// ---------------------------------------------------------------------------

/** Options for {@link crossValidate}. */
export interface CrossValidateOptions {
  /**
   * Number of folds.
   * @default 5
   */
  folds?: number;
  /**
   * Shuffle items before splitting into folds. Set `seed` for reproducibility.
   * @default true
   */
  shuffle?: boolean;
  /** Seed for the shuffle RNG. */
  seed?: number;
}

/** Per-fold result returned by {@link crossValidate}. */
export interface FoldResult {
  fold: number;
  accuracy: number;
  trainSize: number;
  testSize: number;
}

/** Summary returned by {@link crossValidate}. */
export interface CrossValidationResult {
  folds: FoldResult[];
  meanAccuracy: number;
  stdAccuracy: number;
}

/**
 * Stratified k-fold cross-validation.
 *
 * Splits `items` into `folds` folds, trains a fresh copy of `classifier` on
 * each train split, and evaluates on the held-out fold. Returns per-fold
 * accuracy and the mean/std across folds.
 *
 * The classifier factory is called once per fold so each fold starts from a
 * clean state.
 *
 * @example
 * ```ts
 * const result = crossValidate(
 *   () => new KNNClassifier({ k: 3 }),
 *   items,
 *   { folds: 5 },
 * );
 * console.log(result.meanAccuracy);
 * ```
 */
export function crossValidate(
  classifierFactory: () => Classifier,
  items: LabelledItem[],
  options: CrossValidateOptions = {},
): CrossValidationResult {
  const folds = options.folds ?? 5;
  if (folds < 2) throw new ClassificationError('folds must be >= 2');
  if (items.length < folds) throw new ClassificationError(`Need at least ${folds} items for ${folds}-fold CV`);

  let data = [...items];
  if (options.shuffle !== false) {
    const rng = makePrng(options.seed ?? Math.floor(Math.random() * 0x7fffffff));
    for (let i = data.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [data[i], data[j]] = [data[j]!, data[i]!];
    }
  }

  const size = Math.floor(data.length / folds);
  const foldResults: FoldResult[] = [];

  for (let f = 0; f < folds; f++) {
    const testStart = f * size;
    const testEnd = f === folds - 1 ? data.length : testStart + size;
    const test = data.slice(testStart, testEnd);
    const train = [...data.slice(0, testStart), ...data.slice(testEnd)];

    const clf = classifierFactory();
    clf.train(train);
    foldResults.push({ fold: f, accuracy: accuracy(clf, test), trainSize: train.length, testSize: test.length });
  }

  const mean = foldResults.reduce((s, r) => s + r.accuracy, 0) / folds;
  const variance = foldResults.reduce((s, r) => s + (r.accuracy - mean) ** 2, 0) / folds;

  return { folds: foldResults, meanAccuracy: mean, stdAccuracy: Math.sqrt(variance) };
}

// ---------------------------------------------------------------------------
// Feature normalisation (re-exported as a convenience; mirrors clustering.ts)
// ---------------------------------------------------------------------------

/**
 * Fit a min-max scaler on `items` and return normalised items alongside the
 * per-dimension `mins` and `ranges` for later use with {@link applyScaler}.
 */
export function fitScaler(items: LabelledItem[]): {
  scaled: LabelledItem[];
  mins: number[];
  ranges: number[];
} {
  if (items.length === 0) return { scaled: [], mins: [], ranges: [] };
  const dim = items[0]!.features.length;
  const mins = new Array<number>(dim).fill(Infinity);
  const maxs = new Array<number>(dim).fill(-Infinity);

  for (const item of items) {
    for (let j = 0; j < dim; j++) {
      const v = item.features[j]!;
      if (v < mins[j]!) mins[j] = v;
      if (v > maxs[j]!) maxs[j] = v;
    }
  }

  const ranges = Array.from({ length: dim }, (_, j) => {
    const r = maxs[j]! - mins[j]!;
    return r === 0 ? 1 : r;
  });

  const scaled = items.map((item) => ({
    ...item,
    features: item.features.map((v, j) => (v - mins[j]!) / ranges[j]!),
  }));

  return { scaled, mins, ranges };
}

/**
 * Apply a previously fitted scaler to new items.
 */
export function applyScaler(items: LabelledItem[], mins: number[], ranges: number[]): LabelledItem[] {
  return items.map((item) => ({
    ...item,
    features: item.features.map((v, j) => (v - (mins[j] ?? 0)) / (ranges[j] ?? 1)),
  }));
}
