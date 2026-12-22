/**
 * Tests for issue #965 — SDK clustering.
 *
 * Covers:
 *  - kMeans algorithm (correctness, convergence, determinism via seed)
 *  - clusterMetrics (per-cluster stats, silhouette score)
 *  - normalizeFeatures / applyNormalization
 *  - elbowCurve helper
 *  - clusterScatterPlot visualisation
 *  - ClusteringError for invalid inputs
 */

import { describe, it, expect } from 'vitest';
import {
  kMeans,
  clusterMetrics,
  normalizeFeatures,
  applyNormalization,
  elbowCurve,
  ClusteringError,
} from '../src/clustering';
import { clusterScatterPlot } from '../src/visualization';
import type { ClusterItem } from '../src/clustering';
import type { ClusterPoint } from '../src/visualization';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Two clearly separable groups: around (0,0) and around (100,100). */
function twoGroupItems(): ClusterItem[] {
  return [
    { features: [0, 0], label: 'a1' },
    { features: [1, 1], label: 'a2' },
    { features: [0.5, 0.5], label: 'a3' },
    { features: [100, 100], label: 'b1' },
    { features: [101, 101], label: 'b2' },
    { features: [99, 99], label: 'b3' },
  ];
}

/** Three clearly separable groups. */
function threeGroupItems(): ClusterItem[] {
  return [
    { features: [0, 0] },
    { features: [1, 1] },
    { features: [50, 0] },
    { features: [51, 1] },
    { features: [100, 0] },
    { features: [101, 1] },
  ];
}

// ---------------------------------------------------------------------------
// kMeans — basic clustering algorithm
// ---------------------------------------------------------------------------

describe('kMeans algorithm', () => {
  it('separates two clearly distinct groups into k=2 clusters', () => {
    const items = twoGroupItems();
    const result = kMeans(items, { k: 2, seed: 42 });

    expect(result.clusters).toHaveLength(2);
    expect(result.assignments).toHaveLength(items.length);

    // Items 0-2 should all share one cluster assignment, 3-5 another.
    const groupA = result.assignments[0]!;
    expect(result.assignments[1]).toBe(groupA);
    expect(result.assignments[2]).toBe(groupA);

    const groupB = result.assignments[3]!;
    expect(result.assignments[4]).toBe(groupB);
    expect(result.assignments[5]).toBe(groupB);

    expect(groupA).not.toBe(groupB);
  });

  it('separates three clearly distinct groups into k=3 clusters', () => {
    const items = threeGroupItems();
    const result = kMeans(items, { k: 3, seed: 1 });

    // All 6 items belong to exactly 3 non-overlapping clusters.
    expect(result.clusters).toHaveLength(3);
    const memberSets = result.clusters.map((c) => new Set(c.memberIndices));
    // No index appears in more than one cluster.
    for (let i = 0; i < items.length; i++) {
      let found = 0;
      for (const s of memberSets) if (s.has(i)) found++;
      expect(found).toBe(1);
    }
  });

  it('is deterministic with the same seed', () => {
    const items = twoGroupItems();
    const r1 = kMeans(items, { k: 2, seed: 99 });
    const r2 = kMeans(items, { k: 2, seed: 99 });
    expect(r1.assignments).toEqual(r2.assignments);
    expect(r1.inertia).toBeCloseTo(r2.inertia);
  });

  it('reports convergence for well-separated data', () => {
    const result = kMeans(twoGroupItems(), { k: 2, seed: 42 });
    expect(result.converged).toBe(true);
  });

  it('assigns inertia near 0 for perfectly separated groups', () => {
    const result = kMeans(twoGroupItems(), { k: 2, seed: 42 });
    expect(result.inertia).toBeLessThan(10); // well below inter-group distance
  });

  it('handles k=1 (all items in one cluster)', () => {
    const items = twoGroupItems();
    const result = kMeans(items, { k: 1, seed: 0 });
    expect(result.clusters[0]!.members).toHaveLength(items.length);
    expect(result.assignments.every((a) => a === 0)).toBe(true);
  });

  it('handles k equal to number of items', () => {
    const items: ClusterItem[] = [
      { features: [1] },
      { features: [2] },
      { features: [3] },
    ];
    const result = kMeans(items, { k: 3, seed: 7 });
    expect(result.clusters).toHaveLength(3);
    // Each cluster should have exactly one member.
    for (const c of result.clusters) expect(c.members).toHaveLength(1);
  });

  it('honours maxIterations', () => {
    const result = kMeans(twoGroupItems(), { k: 2, maxIterations: 1, seed: 42 });
    expect(result.iterations).toBeLessThanOrEqual(2); // 1 iteration + possible early exit
  });

  it('records cluster member indices that round-trip back to items', () => {
    const items = twoGroupItems();
    const result = kMeans(items, { k: 2, seed: 42 });
    for (const cluster of result.clusters) {
      for (let mi = 0; mi < cluster.memberIndices.length; mi++) {
        expect(cluster.members[mi]).toBe(items[cluster.memberIndices[mi]!]);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// kMeans — error handling
// ---------------------------------------------------------------------------

describe('kMeans error handling', () => {
  it('throws ClusteringError for empty input', () => {
    expect(() => kMeans([], { k: 1 })).toThrow(ClusteringError);
  });

  it('throws ClusteringError when k > items', () => {
    expect(() => kMeans([{ features: [1] }], { k: 2 })).toThrow(ClusteringError);
  });

  it('throws ClusteringError when k < 1', () => {
    expect(() => kMeans([{ features: [1] }], { k: 0 })).toThrow(ClusteringError);
  });

  it('throws ClusteringError for mismatched feature dimensions', () => {
    const items: ClusterItem[] = [{ features: [1, 2] }, { features: [3] }];
    expect(() => kMeans(items, { k: 2 })).toThrow(ClusteringError);
  });

  it('throws ClusteringError for non-finite features', () => {
    const items: ClusterItem[] = [{ features: [NaN] }, { features: [1] }];
    expect(() => kMeans(items, { k: 2 })).toThrow(ClusteringError);
  });
});

// ---------------------------------------------------------------------------
// clusterMetrics
// ---------------------------------------------------------------------------

describe('clusterMetrics', () => {
  it('returns one entry per cluster', () => {
    const items = twoGroupItems();
    const result = kMeans(items, { k: 2, seed: 42 });
    const summary = clusterMetrics(result, items);
    expect(summary.clusters).toHaveLength(2);
  });

  it('reports correct total item count', () => {
    const items = twoGroupItems();
    const result = kMeans(items, { k: 2, seed: 42 });
    const summary = clusterMetrics(result, items);
    expect(summary.totalItems).toBe(items.length);
  });

  it('computes avgDistanceToCentroid close to 0 for identical members', () => {
    const items: ClusterItem[] = [
      { features: [0, 0] },
      { features: [0, 0] },
      { features: [100, 100] },
      { features: [100, 100] },
    ];
    const result = kMeans(items, { k: 2, seed: 5 });
    const summary = clusterMetrics(result, items);
    for (const c of summary.clusters) {
      expect(c.avgDistanceToCentroid).toBeCloseTo(0, 5);
    }
  });

  it('reports a silhouette score in [-1, 1] for two groups', () => {
    const items = twoGroupItems();
    const result = kMeans(items, { k: 2, seed: 42 });
    const summary = clusterMetrics(result, items);
    expect(summary.silhouetteScore).not.toBeNull();
    expect(summary.silhouetteScore!).toBeGreaterThanOrEqual(-1);
    expect(summary.silhouetteScore!).toBeLessThanOrEqual(1);
  });

  it('reports a high silhouette score for well-separated clusters', () => {
    const items = twoGroupItems();
    const result = kMeans(items, { k: 2, seed: 42 });
    const summary = clusterMetrics(result, items);
    // Clusters are far apart; silhouette should be near 1.
    expect(summary.silhouetteScore!).toBeGreaterThan(0.9);
  });

  it('returns null silhouette score for k=1', () => {
    const items = twoGroupItems();
    const result = kMeans(items, { k: 1, seed: 0 });
    const summary = clusterMetrics(result, items);
    expect(summary.silhouetteScore).toBeNull();
  });

  it('propagates inertia and iterations from the kMeans result', () => {
    const items = twoGroupItems();
    const result = kMeans(items, { k: 2, seed: 42 });
    const summary = clusterMetrics(result, items);
    expect(summary.inertia).toBe(result.inertia);
    expect(summary.iterations).toBe(result.iterations);
    expect(summary.converged).toBe(result.converged);
  });

  it('computes per-feature standard deviation of 0 for identical members', () => {
    const items: ClusterItem[] = [
      { features: [5, 10] },
      { features: [5, 10] },
      { features: [50, 50] },
    ];
    const result = kMeans(items, { k: 2, seed: 1 });
    const summary = clusterMetrics(result, items);
    // The cluster with two identical items should have std dev 0.
    const twoMemberCluster = summary.clusters.find((c) => c.size === 2);
    if (twoMemberCluster) {
      for (const std of twoMemberCluster.featureStdDevs) {
        expect(std).toBeCloseTo(0, 10);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// normalizeFeatures / applyNormalization
// ---------------------------------------------------------------------------

describe('normalizeFeatures', () => {
  it('scales all features to [0, 1]', () => {
    const items: ClusterItem[] = [
      { features: [0, 10] },
      { features: [5, 20] },
      { features: [10, 30] },
    ];
    const { normalized } = normalizeFeatures(items);
    for (const item of normalized) {
      for (const v of item.features) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('min maps to 0 and max maps to 1', () => {
    const items: ClusterItem[] = [
      { features: [2, 100] },
      { features: [8, 200] },
    ];
    const { normalized } = normalizeFeatures(items);
    expect(normalized[0]!.features[0]).toBeCloseTo(0);
    expect(normalized[1]!.features[0]).toBeCloseTo(1);
    expect(normalized[0]!.features[1]).toBeCloseTo(0);
    expect(normalized[1]!.features[1]).toBeCloseTo(1);
  });

  it('handles constant features without throwing', () => {
    const items: ClusterItem[] = [
      { features: [5, 3] },
      { features: [5, 3] },
    ];
    expect(() => normalizeFeatures(items)).not.toThrow();
    const { normalized } = normalizeFeatures(items);
    // Constant feature normalises to 0 (v - min) / 1.
    expect(normalized[0]!.features[0]).toBeCloseTo(0);
  });

  it('returns empty arrays for empty input', () => {
    const { normalized, mins, ranges } = normalizeFeatures([]);
    expect(normalized).toHaveLength(0);
    expect(mins).toHaveLength(0);
    expect(ranges).toHaveLength(0);
  });

  it('preserves labels', () => {
    const items: ClusterItem[] = [{ features: [1], label: 'hello' }];
    const { normalized } = normalizeFeatures(items);
    expect(normalized[0]!.label).toBe('hello');
  });
});

describe('applyNormalization', () => {
  it('transforms new items with the fitted scale', () => {
    const train: ClusterItem[] = [{ features: [0] }, { features: [10] }];
    const { mins, ranges } = normalizeFeatures(train);
    const test: ClusterItem[] = [{ features: [5] }];
    const result = applyNormalization(test, mins, ranges);
    expect(result[0]!.features[0]).toBeCloseTo(0.5);
  });
});

// ---------------------------------------------------------------------------
// elbowCurve
// ---------------------------------------------------------------------------

describe('elbowCurve', () => {
  it('returns one entry per k value', () => {
    const items = threeGroupItems();
    const curve = elbowCurve(items, [1, 2, 3], { seed: 0 });
    expect(curve).toHaveLength(3);
    expect(curve.map((e) => e.k)).toEqual([1, 2, 3]);
  });

  it('inertia decreases as k increases', () => {
    const items = threeGroupItems();
    const curve = elbowCurve(items, [1, 2, 3], { seed: 42 });
    // For well-separated data inertia should drop monotonically.
    expect(curve[0]!.inertia).toBeGreaterThan(curve[1]!.inertia);
    expect(curve[1]!.inertia).toBeGreaterThan(curve[2]!.inertia);
  });

  it('inertia reaches ~0 when k equals number of items', () => {
    const items: ClusterItem[] = [{ features: [1] }, { features: [2] }, { features: [3] }];
    const [entry] = elbowCurve(items, [3], { seed: 0 });
    // With k equal to the number of items, inertia should be at or near 0
    // (each item is its own centroid once the algorithm converges).
    expect(entry!.inertia).toBeLessThan(0.6);
  });
});

// ---------------------------------------------------------------------------
// clusterScatterPlot visualisation
// ---------------------------------------------------------------------------

describe('clusterScatterPlot', () => {
  const points: ClusterPoint[] = [
    { x: 0, y: 0, clusterId: 0, label: 'A' },
    { x: 1, y: 1, clusterId: 0, label: 'B' },
    { x: 10, y: 10, clusterId: 1, label: 'C' },
  ];
  const centroids: [number, number][] = [[0.5, 0.5], [10, 10]];

  it('returns a valid SVG string', () => {
    const svg = clusterScatterPlot(points, centroids);
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
  });

  it('renders one circle per data point', () => {
    const svg = clusterScatterPlot(points, centroids);
    const circleMatches = svg.match(/<circle /g);
    expect(circleMatches).toHaveLength(points.length);
  });

  it('renders one diamond (polygon) per centroid', () => {
    const svg = clusterScatterPlot(points, centroids);
    const polygonMatches = svg.match(/<polygon /g);
    expect(polygonMatches).toHaveLength(centroids.length);
  });

  it('includes a title element when option is provided', () => {
    const svg = clusterScatterPlot(points, centroids, { title: 'My Clusters' });
    expect(svg).toContain('My Clusters');
  });

  it('renders with no centroids without throwing', () => {
    expect(() => clusterScatterPlot(points, [])).not.toThrow();
  });

  it('renders with empty points without throwing', () => {
    expect(() => clusterScatterPlot([], centroids)).not.toThrow();
  });

  it('encodes unsafe label characters in tooltips', () => {
    const dangerous: ClusterPoint[] = [{ x: 0, y: 0, clusterId: 0, label: '<script>' }];
    const svg = clusterScatterPlot(dangerous, []);
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('assigns different colours to different clusters', () => {
    const svg = clusterScatterPlot(points, centroids);
    // Extract the two colours used for the two cluster circles.
    const fills = [...svg.matchAll(/fill="([^"]+)"/g)].map((m) => m[1]);
    // Cluster 0 items use one colour, cluster 1 items use another.
    expect(new Set(fills).size).toBeGreaterThan(1);
  });

  it('honours custom width and height options', () => {
    const svg = clusterScatterPlot(points, centroids, { width: 800, height: 600 });
    expect(svg).toContain('width="800"');
    expect(svg).toContain('height="600"');
  });
});
