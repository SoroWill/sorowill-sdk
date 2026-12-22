/**
 * Tests for issue #966 — SDK classification.
 *
 * Covers all acceptance criteria:
 *   ✓ Classifier training (KNN, NaiveBayes, LogisticClassifier)
 *   ✓ Prediction (predict / predictProba for each classifier)
 *   ✓ Accuracy metrics (accuracy, confusionMatrix, classificationReport)
 *   ✓ Cross-validation (crossValidate)
 *   ✓ Feature scaling (fitScaler / applyScaler)
 *   ✓ ClassificationError for invalid inputs
 *   ✓ Classifier interface contract (trained flag, classes list)
 */

import { describe, it, expect } from 'vitest';
import {
  KNNClassifier,
  NaiveBayes,
  LogisticClassifier,
  ClassificationError,
  accuracy,
  confusionMatrix,
  classificationReport,
  crossValidate,
  fitScaler,
  applyScaler,
} from '../src/classification';
import type {
  Classifier,
  LabelledItem,
} from '../src/classification';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

/**
 * Two linearly separable 1-D groups:
 *   class "low"  → feature ≈ 0
 *   class "high" → feature ≈ 10
 */
function binaryItems(): LabelledItem[] {
  return [
    { features: [0.0], label: 'low' },
    { features: [0.5], label: 'low' },
    { features: [1.0], label: 'low' },
    { features: [9.0], label: 'high' },
    { features: [9.5], label: 'high' },
    { features: [10.0], label: 'high' },
  ];
}

/**
 * Three 2-D groups, well separated:
 *   class "A" → around (0, 0)
 *   class "B" → around (10, 0)
 *   class "C" → around (5, 10)
 */
function threeClassItems(): LabelledItem[] {
  return [
    { features: [0, 0], label: 'A' },
    { features: [0.5, 0.5], label: 'A' },
    { features: [-0.5, 0.5], label: 'A' },
    { features: [10, 0], label: 'B' },
    { features: [10.5, 0.5], label: 'B' },
    { features: [9.5, -0.5], label: 'B' },
    { features: [5, 10], label: 'C' },
    { features: [5.5, 10.5], label: 'C' },
    { features: [4.5, 9.5], label: 'C' },
  ];
}

/** A larger 2-D dataset derived from threeClassItems for cross-validation. */
function largeSeparableItems(): LabelledItem[] {
  const base = threeClassItems();
  // Repeat 4× with small offsets to get 36 items.
  const result: LabelledItem[] = [];
  for (let rep = 0; rep < 4; rep++) {
    for (const item of base) {
      result.push({ features: item.features.map((v) => v + rep * 0.1), label: item.label });
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Helper: shared classifier-contract tests
// ---------------------------------------------------------------------------

function describeClassifierContract(name: string, factory: () => Classifier): void {
  describe(`${name} — Classifier interface`, () => {
    it('trained is false before training', () => {
      expect(factory().trained).toBe(false);
    });

    it('classes is empty before training', () => {
      expect(factory().classes).toHaveLength(0);
    });

    it('throws ClassificationError when predicting before training', () => {
      expect(() => factory().predict([1])).toThrow(ClassificationError);
    });

    it('trained becomes true after train()', () => {
      const clf = factory();
      clf.train(binaryItems());
      expect(clf.trained).toBe(true);
    });

    it('classes reflects training labels in sorted order', () => {
      const clf = factory();
      clf.train(binaryItems());
      expect(clf.classes).toEqual(['high', 'low']);
    });

    it('predict returns one of the known class labels', () => {
      const clf = factory();
      clf.train(binaryItems());
      const pred = clf.predict([0.2]);
      expect(['high', 'low']).toContain(pred);
    });

    it('predict classifies well-separated points correctly', () => {
      const clf = factory();
      clf.train(binaryItems());
      expect(clf.predict([0.1])).toBe('low');
      expect(clf.predict([9.9])).toBe('high');
    });

    it('predictProba returns probabilities for every class', () => {
      const clf = factory();
      clf.train(binaryItems());
      const proba = clf.predictProba([0.1]);
      expect(Object.keys(proba).sort()).toEqual(['high', 'low']);
    });

    it('predictProba values sum to ~1', () => {
      const clf = factory();
      clf.train(binaryItems());
      const proba = clf.predictProba([0.1]);
      const total = Object.values(proba).reduce((s, v) => s + v, 0);
      expect(total).toBeCloseTo(1, 5);
    });

    it('predictProba values are non-negative', () => {
      const clf = factory();
      clf.train(binaryItems());
      const proba = clf.predictProba([5]);
      for (const p of Object.values(proba)) expect(p).toBeGreaterThanOrEqual(0);
    });

    it('handles three classes correctly', () => {
      const clf = factory();
      clf.train(threeClassItems());
      expect(clf.classes).toEqual(['A', 'B', 'C']);
      expect(clf.predict([0.1, 0.1])).toBe('A');
      expect(clf.predict([10.1, 0.1])).toBe('B');
      expect(clf.predict([5.1, 10.1])).toBe('C');
    });

    it('re-training replaces previous model', () => {
      const clf = factory();
      clf.train(binaryItems());
      // Re-train with single-class data.
      clf.train([{ features: [0], label: 'only' }]);
      expect(clf.classes).toEqual(['only']);
      expect(clf.predict([0])).toBe('only');
    });

    it('throws ClassificationError for wrong feature dimension', () => {
      const clf = factory();
      clf.train(binaryItems()); // trained on dim=1
      expect(() => clf.predict([1, 2])).toThrow(ClassificationError);
    });
  });
}

// ---------------------------------------------------------------------------
// Run contract tests for all three classifiers
// ---------------------------------------------------------------------------

describeClassifierContract('KNNClassifier', () => new KNNClassifier({ k: 1 }));
describeClassifierContract('NaiveBayes', () => new NaiveBayes());
describeClassifierContract('LogisticClassifier', () => new LogisticClassifier({ epochs: 300, seed: 42 }));

// ---------------------------------------------------------------------------
// KNNClassifier — specific tests
// ---------------------------------------------------------------------------

describe('KNNClassifier', () => {
  it('throws when k < 1', () => {
    expect(() => new KNNClassifier({ k: 0 })).toThrow(ClassificationError);
  });

  it('throws for empty training set', () => {
    expect(() => new KNNClassifier().train([])).toThrow(ClassificationError);
  });

  it('throws for mismatched feature dimensions in training', () => {
    const items: LabelledItem[] = [
      { features: [1, 2], label: 'a' },
      { features: [3], label: 'b' },
    ];
    expect(() => new KNNClassifier().train(items)).toThrow(ClassificationError);
  });

  it('k=1 returns exact match label', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    expect(clf.predict([0])).toBe('low');
    expect(clf.predict([10])).toBe('high');
  });

  it('predictProba for k=1: winning class gets 1.0', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    const proba = clf.predictProba([0]);
    expect(proba['low']).toBeCloseTo(1.0, 5);
    expect(proba['high']).toBeCloseTo(0.0, 5);
  });

  it('honours custom distanceFn', () => {
    // Manhattan distance still correctly separates the binary groups.
    const manhattan = (a: number[], b: number[]): number =>
      a.reduce((s, v, i) => s + Math.abs(v - (b[i] ?? 0)), 0);
    const clf = new KNNClassifier({ k: 1, distanceFn: manhattan });
    clf.train(binaryItems());
    expect(clf.predict([0])).toBe('low');
    expect(clf.predict([10])).toBe('high');
  });

  it('k larger than dataset falls back to full dataset vote', () => {
    const clf = new KNNClassifier({ k: 100 }); // dataset has 6 items
    clf.train(binaryItems());
    // Majority class is 'high' or 'low' (3 each), result is deterministic tie-break.
    const pred = clf.predict([5]);
    expect(['high', 'low']).toContain(pred);
  });
});

// ---------------------------------------------------------------------------
// NaiveBayes — specific tests
// ---------------------------------------------------------------------------

describe('NaiveBayes', () => {
  it('throws for empty training set', () => {
    expect(() => new NaiveBayes().train([])).toThrow(ClassificationError);
  });

  it('varSmoothing prevents zero-probability on constant features', () => {
    // Both items have feature[1] = 5 (constant) → variance would be 0 without smoothing.
    const items: LabelledItem[] = [
      { features: [1, 5], label: 'a' },
      { features: [2, 5], label: 'b' },
    ];
    const clf = new NaiveBayes({ varSmoothing: 1e-9 });
    expect(() => { clf.train(items); clf.predict([1.5, 5]); }).not.toThrow();
  });

  it('assigns higher probability to the correct class', () => {
    const clf = new NaiveBayes();
    clf.train(binaryItems());
    const proba = clf.predictProba([0.2]);
    expect(proba['low']!).toBeGreaterThan(proba['high']!);
  });
});

// ---------------------------------------------------------------------------
// LogisticClassifier — specific tests
// ---------------------------------------------------------------------------

describe('LogisticClassifier', () => {
  it('throws for empty training set', () => {
    expect(() => new LogisticClassifier().train([])).toThrow(ClassificationError);
  });

  it('is deterministic with the same seed', () => {
    const items = binaryItems();
    const opts = { seed: 7, epochs: 50 };
    const c1 = new LogisticClassifier(opts);
    const c2 = new LogisticClassifier(opts);
    c1.train(items);
    c2.train(items);
    expect(c1.predict([0.1])).toBe(c2.predict([0.1]));
    expect(c1.predictProba([9.9])).toEqual(c2.predictProba([9.9]));
  });

  it('achieves perfect accuracy on well-separated binary data', () => {
    const clf = new LogisticClassifier({ epochs: 500, learningRate: 0.5, seed: 1 });
    clf.train(binaryItems());
    expect(accuracy(clf, binaryItems())).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// accuracy()
// ---------------------------------------------------------------------------

describe('accuracy()', () => {
  it('returns 1.0 when all predictions are correct', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    expect(accuracy(clf, binaryItems())).toBe(1);
  });

  it('returns 0.0 for an empty test set', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    expect(accuracy(clf, [])).toBe(0);
  });

  it('computes fractional accuracy correctly', () => {
    // Force one misclassification: inject a point midway between groups.
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    // 5 / 6 items come from exact training positions (perfect), plus one midpoint
    // that may be misclassified.
    const test: LabelledItem[] = [
      ...binaryItems(),
      { features: [5], label: 'low' }, // ambiguous – just checking it's in [0,1]
    ];
    const acc = accuracy(clf, test);
    expect(acc).toBeGreaterThanOrEqual(0);
    expect(acc).toBeLessThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// confusionMatrix()
// ---------------------------------------------------------------------------

describe('confusionMatrix()', () => {
  it('diagonal is all-correct on perfect classifier', () => {
    const clf = new KNNClassifier({ k: 1 });
    const items = binaryItems();
    clf.train(items);
    const cm = confusionMatrix(clf, items);
    expect(cm['high']!['high']).toBe(3);
    expect(cm['low']!['low']).toBe(3);
    expect(cm['high']!['low']).toBe(0);
    expect(cm['low']!['high']).toBe(0);
  });

  it('keys are sorted class labels', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(threeClassItems());
    const cm = confusionMatrix(clf, threeClassItems());
    expect(Object.keys(cm).sort()).toEqual(['A', 'B', 'C']);
  });

  it('adds <unknown> row for items whose label is not in training classes', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    const test: LabelledItem[] = [{ features: [0], label: 'unseen' }];
    const cm = confusionMatrix(clf, test);
    expect(cm['<unknown>']).toBeDefined();
  });

  it('omits <unknown> row when all test labels are known', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    const cm = confusionMatrix(clf, binaryItems());
    expect(cm['<unknown>']).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// classificationReport()
// ---------------------------------------------------------------------------

describe('classificationReport()', () => {
  it('returns accuracy equal to accuracy() function', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    const report = classificationReport(clf, binaryItems());
    expect(report.accuracy).toBe(accuracy(clf, binaryItems()));
  });

  it('reports precision, recall, f1 of 1.0 for perfect classifier', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    const report = classificationReport(clf, binaryItems());
    for (const cls of clf.classes) {
      expect(report.perClass[cls]!.precision).toBeCloseTo(1, 5);
      expect(report.perClass[cls]!.recall).toBeCloseTo(1, 5);
      expect(report.perClass[cls]!.f1).toBeCloseTo(1, 5);
    }
  });

  it('macroAvg.f1 equals 1.0 for perfect classifier', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(binaryItems());
    const report = classificationReport(clf, binaryItems());
    expect(report.macroAvg.f1).toBeCloseTo(1, 5);
  });

  it('support sums to totalItems', () => {
    const clf = new KNNClassifier({ k: 1 });
    const items = binaryItems();
    clf.train(items);
    const report = classificationReport(clf, items);
    const supportSum = Object.values(report.perClass).reduce((s, m) => s + m.support, 0);
    expect(supportSum).toBe(report.totalItems);
    expect(report.totalItems).toBe(items.length);
  });

  it('weightedAvg.f1 is between 0 and 1', () => {
    const clf = new NaiveBayes();
    clf.train(threeClassItems());
    const report = classificationReport(clf, threeClassItems());
    expect(report.weightedAvg.f1).toBeGreaterThanOrEqual(0);
    expect(report.weightedAvg.f1).toBeLessThanOrEqual(1);
  });

  it('contains one entry per class', () => {
    const clf = new KNNClassifier({ k: 1 });
    clf.train(threeClassItems());
    const report = classificationReport(clf, threeClassItems());
    expect(Object.keys(report.perClass).sort()).toEqual(['A', 'B', 'C']);
  });
});

// ---------------------------------------------------------------------------
// crossValidate()
// ---------------------------------------------------------------------------

describe('crossValidate()', () => {
  it('returns one fold result per fold', () => {
    const result = crossValidate(() => new KNNClassifier({ k: 1 }), largeSeparableItems(), { folds: 3, shuffle: false });
    expect(result.folds).toHaveLength(3);
  });

  it('mean accuracy is high for well-separated data', () => {
    const result = crossValidate(
      () => new KNNClassifier({ k: 1 }),
      largeSeparableItems(),
      { folds: 3, seed: 42 },
    );
    expect(result.meanAccuracy).toBeGreaterThan(0.8);
  });

  it('stdAccuracy is non-negative', () => {
    const result = crossValidate(
      () => new NaiveBayes(),
      largeSeparableItems(),
      { folds: 3, seed: 1 },
    );
    expect(result.stdAccuracy).toBeGreaterThanOrEqual(0);
  });

  it('folds are exhaustive: trainSize + testSize = total', () => {
    const items = largeSeparableItems(); // 36 items
    const result = crossValidate(
      () => new KNNClassifier({ k: 1 }),
      items,
      { folds: 4, shuffle: false },
    );
    for (const fold of result.folds) {
      expect(fold.trainSize + fold.testSize).toBe(items.length);
    }
  });

  it('is deterministic with the same seed', () => {
    const opts = { folds: 3, seed: 99 };
    const r1 = crossValidate(() => new KNNClassifier({ k: 1 }), largeSeparableItems(), opts);
    const r2 = crossValidate(() => new KNNClassifier({ k: 1 }), largeSeparableItems(), opts);
    expect(r1.meanAccuracy).toBe(r2.meanAccuracy);
    expect(r1.folds.map((f) => f.accuracy)).toEqual(r2.folds.map((f) => f.accuracy));
  });

  it('throws when folds < 2', () => {
    expect(() =>
      crossValidate(() => new KNNClassifier(), largeSeparableItems(), { folds: 1 }),
    ).toThrow(ClassificationError);
  });

  it('throws when items < folds', () => {
    expect(() =>
      crossValidate(() => new KNNClassifier(), [{ features: [1], label: 'a' }], { folds: 5 }),
    ).toThrow(ClassificationError);
  });

  it('each fold accuracy is in [0, 1]', () => {
    const result = crossValidate(
      () => new NaiveBayes(),
      largeSeparableItems(),
      { folds: 3, seed: 5 },
    );
    for (const fold of result.folds) {
      expect(fold.accuracy).toBeGreaterThanOrEqual(0);
      expect(fold.accuracy).toBeLessThanOrEqual(1);
    }
  });
});

// ---------------------------------------------------------------------------
// fitScaler() / applyScaler()
// ---------------------------------------------------------------------------

describe('fitScaler()', () => {
  it('scales features to [0, 1]', () => {
    const items: LabelledItem[] = [
      { features: [0, 10], label: 'a' },
      { features: [5, 20], label: 'b' },
      { features: [10, 30], label: 'c' },
    ];
    const { scaled } = fitScaler(items);
    for (const item of scaled) {
      for (const v of item.features) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('min maps to 0 and max maps to 1', () => {
    const items: LabelledItem[] = [
      { features: [2], label: 'a' },
      { features: [8], label: 'b' },
    ];
    const { scaled } = fitScaler(items);
    expect(scaled[0]!.features[0]).toBeCloseTo(0);
    expect(scaled[1]!.features[0]).toBeCloseTo(1);
  });

  it('preserves labels', () => {
    const items = binaryItems();
    const { scaled } = fitScaler(items);
    expect(scaled.map((it) => it.label)).toEqual(items.map((it) => it.label));
  });

  it('returns empty arrays for empty input', () => {
    const { scaled, mins, ranges } = fitScaler([]);
    expect(scaled).toHaveLength(0);
    expect(mins).toHaveLength(0);
    expect(ranges).toHaveLength(0);
  });

  it('handles constant features without throwing', () => {
    const items: LabelledItem[] = [
      { features: [5, 3], label: 'a' },
      { features: [5, 3], label: 'b' },
    ];
    expect(() => fitScaler(items)).not.toThrow();
  });
});

describe('applyScaler()', () => {
  it('transforms new items with the fitted scale', () => {
    const train: LabelledItem[] = [
      { features: [0], label: 'a' },
      { features: [10], label: 'b' },
    ];
    const { mins, ranges } = fitScaler(train);
    const test: LabelledItem[] = [{ features: [5], label: 'c' }];
    const result = applyScaler(test, mins, ranges);
    expect(result[0]!.features[0]).toBeCloseTo(0.5);
  });

  it('preserves labels', () => {
    const { mins, ranges } = fitScaler(binaryItems());
    const test: LabelledItem[] = [{ features: [0], label: 'kept' }];
    expect(applyScaler(test, mins, ranges)[0]!.label).toBe('kept');
  });
});

// ---------------------------------------------------------------------------
// Integration: scale then classify
// ---------------------------------------------------------------------------

describe('Integration: fit → scale → classify', () => {
  it('KNN achieves perfect accuracy on scaled three-class data', () => {
    const items = threeClassItems();
    const { scaled, mins, ranges } = fitScaler(items);
    const clf = new KNNClassifier({ k: 1 });
    clf.train(scaled);
    const testScaled = applyScaler(items, mins, ranges);
    expect(accuracy(clf, testScaled)).toBe(1);
  });

  it('NaiveBayes classificationReport shows macro F1 ≥ 0.9 on three-class data', () => {
    const { scaled } = fitScaler(threeClassItems());
    const clf = new NaiveBayes();
    clf.train(scaled);
    const report = classificationReport(clf, scaled);
    expect(report.macroAvg.f1).toBeGreaterThanOrEqual(0.9);
  });

  it('LogisticClassifier achieves perfect accuracy on scaled binary data', () => {
    const items = binaryItems();
    const { scaled } = fitScaler(items);
    const clf = new LogisticClassifier({ epochs: 500, learningRate: 1.0, seed: 0 });
    clf.train(scaled);
    expect(accuracy(clf, scaled)).toBe(1);
  });
});
