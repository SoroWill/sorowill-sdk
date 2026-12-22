/**
 * SDK item clustering (#965).
 *
 * Implements k-means clustering for grouping similar SDK items (operations,
 * metrics, events, etc.) based on numeric feature vectors. Each cluster is
 * described by its centroid, member indices, and a set of aggregate metrics.
 *
 * Usage:
 * ```ts
 * import { kMeans, clusterMetrics } from '@sorowill/sdk';
 *
 * const result = kMeans(items, { k: 3 });
 * const metrics = clusterMetrics(result);
 * ```
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * An item that can be clustered. Provide a `features` array of numeric values
 * and an optional `label` for identification in charts and diagnostics.
 */
export interface ClusterItem {
  /** Numeric feature vector. All items in one run must have the same length. */
  features: number[];
  /** Human-readable identifier used in visualizations and reports. */
  label?: string;
}

/** A single cluster produced by {@link kMeans}. */
export interface Cluster {
  /** Zero-based cluster index. */
  id: number;
  /** Feature-space centroid of this cluster (mean of member vectors). */
  centroid: number[];
  /** Indices into the original `items` array that belong to this cluster. */
  memberIndices: number[];
  /** Members themselves (references to original items). */
  members: ClusterItem[];
}

/** Full result returned by {@link kMeans}. */
export interface KMeansResult {
  /** Ordered list of clusters. */
  clusters: Cluster[];
  /** Cluster assignment for each input item (parallel to the input array). */
  assignments: number[];
  /** Number of iterations until convergence (or max iterations reached). */
  iterations: number;
  /** Whether the algorithm converged before reaching `maxIterations`. */
  converged: boolean;
  /**
   * Total within-cluster sum of squared distances (inertia).
   * Lower is better; use it to compare runs or to find the optimal `k`.
   */
  inertia: number;
}

/** Options accepted by {@link kMeans}. */
export interface KMeansOptions {
  /**
   * Number of clusters.
   * @default 3
   */
  k?: number;
  /**
   * Maximum number of Lloyd's iterations before giving up.
   * @default 100
   */
  maxIterations?: number;
  /**
   * Distance below which centroid movement is considered convergence.
   * @default 1e-6
   */
  tolerance?: number;
  /**
   * Random seed for reproducible centroid initialisation.
   * When omitted a random seed is used.
   */
  seed?: number;
}

// ---------------------------------------------------------------------------
// Cluster metrics
// ---------------------------------------------------------------------------

/** Aggregate statistics for a single cluster returned by {@link clusterMetrics}. */
export interface ClusterMetrics {
  clusterId: number;
  /** Number of items in the cluster. */
  size: number;
  /** Feature-space centroid. */
  centroid: number[];
  /**
   * Average distance from member items to the centroid.
   * Measures how tightly packed the cluster is; lower is tighter.
   */
  avgDistanceToCentroid: number;
  /**
   * Maximum distance from any member to the centroid.
   * Useful for identifying outliers.
   */
  maxDistanceToCentroid: number;
  /** Per-feature mean across all members. */
  featureMeans: number[];
  /** Per-feature standard deviation across all members. */
  featureStdDevs: number[];
}

/** Summary metrics across all clusters. */
export interface ClusteringSummary {
  /** Per-cluster metrics. */
  clusters: ClusterMetrics[];
  /** Total number of input items. */
  totalItems: number;
  /** Inertia (within-cluster sum of squares) from the k-means run. */
  inertia: number;
  /** Number of k-means iterations. */
  iterations: number;
  /** True when k-means converged within maxIterations. */
  converged: boolean;
  /**
   * Silhouette score in [-1, 1]. Higher is better; a value close to 1 means
   * clusters are well-separated, 0 means overlapping, negative means items
   * may be in the wrong cluster. Returns `null` when fewer than two clusters
   * have members (score is undefined in that case).
   */
  silhouetteScore: number | null;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function euclidean(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function meanVector(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  const dim = vectors[0]!.length;
  const result = new Array<number>(dim).fill(0);
  for (const v of vectors) {
    for (let j = 0; j < dim; j++) result[j]! += v[j] ?? 0;
  }
  for (let j = 0; j < dim; j++) result[j]! /= vectors.length;
  return result;
}

/** Simple LCG pseudo-random generator for reproducible seeds. */
function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return (): number => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** k-means++ initialisation for better starting centroids. */
function kMeansPlusPlusInit(items: ClusterItem[], k: number, rng: () => number): number[][] {
  const vectors = items.map((it) => it.features);
  const chosen: number[] = [];

  // Pick first centroid uniformly at random.
  chosen.push(Math.floor(rng() * vectors.length));

  while (chosen.length < k) {
    // Compute D² weights.
    const weights = vectors.map((v) => {
      const minDist = Math.min(...chosen.map((ci) => euclidean(v, vectors[ci]!)));
      return minDist * minDist;
    });
    const total = weights.reduce((s, w) => s + w, 0);
    if (total === 0) {
      // All remaining items are identical to existing centroids; pick randomly.
      chosen.push(Math.floor(rng() * vectors.length));
      continue;
    }
    let r = rng() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i]!;
      if (r <= 0) { chosen.push(i); break; }
    }
    // Fallback: last index.
    if (chosen.length < k) chosen.push(vectors.length - 1);
  }

  return chosen.map((ci) => [...vectors[ci]!]);
}

// ---------------------------------------------------------------------------
// k-means
// ---------------------------------------------------------------------------

/**
 * Cluster `items` into `k` groups using Lloyd's k-means algorithm with k-means++
 * initialisation.
 *
 * All feature vectors must have the same dimension and contain only finite
 * numbers. Throws {@link ClusteringError} when the input does not meet
 * those requirements.
 *
 * @example
 * ```ts
 * const result = kMeans(
 *   [{ features: [1, 2] }, { features: [8, 9] }, { features: [1.5, 2.5] }],
 *   { k: 2 }
 * );
 * ```
 */
export function kMeans(items: ClusterItem[], options: KMeansOptions = {}): KMeansResult {
  const k = options.k ?? 3;
  const maxIterations = options.maxIterations ?? 100;
  const tolerance = options.tolerance ?? 1e-6;
  const rng = makePrng(options.seed ?? Math.floor(Math.random() * 0x7fffffff));

  if (items.length === 0) throw new ClusteringError('items must not be empty');
  if (k < 1) throw new ClusteringError('k must be >= 1');
  if (k > items.length) throw new ClusteringError(`k (${k}) cannot exceed the number of items (${items.length})`);

  const dim = items[0]!.features.length;
  for (let i = 0; i < items.length; i++) {
    const f = items[i]!.features;
    if (f.length !== dim) {
      throw new ClusteringError(`item at index ${i} has ${f.length} features but expected ${dim}`);
    }
    for (let j = 0; j < f.length; j++) {
      if (!Number.isFinite(f[j]!)) {
        throw new ClusteringError(`item at index ${i}, feature ${j} is not finite`);
      }
    }
  }

  // Initialise centroids via k-means++.
  let centroids = kMeansPlusPlusInit(items, k, rng);
  let assignments = new Array<number>(items.length).fill(0);
  let converged = false;

  let iter = 0;
  for (; iter < maxIterations; iter++) {
    // Assignment step.
    for (let i = 0; i < items.length; i++) {
      let bestCluster = 0;
      let bestDist = Infinity;
      for (let c = 0; c < k; c++) {
        const d = euclidean(items[i]!.features, centroids[c]!);
        if (d < bestDist) { bestDist = d; bestCluster = c; }
      }
      assignments[i] = bestCluster;
    }

    // Update step — recompute centroids.
    const newCentroids: number[][] = Array.from({ length: k }, () => new Array<number>(dim).fill(0));
    const counts = new Array<number>(k).fill(0);
    for (let i = 0; i < items.length; i++) {
      const c = assignments[i]!;
      counts[c]!++;
      for (let j = 0; j < dim; j++) newCentroids[c]![j]! += items[i]!.features[j]!;
    }
    for (let c = 0; c < k; c++) {
      if (counts[c]! === 0) {
        // Empty cluster: re-seed from a random item.
        const ri = Math.floor(rng() * items.length);
        newCentroids[c] = [...items[ri]!.features];
      } else {
        for (let j = 0; j < dim; j++) newCentroids[c]![j]! /= counts[c]!;
      }
    }

    // Convergence check.
    const shift = centroids.reduce((max, old, c) => Math.max(max, euclidean(old, newCentroids[c]!)), 0);
    centroids = newCentroids;
    if (shift < tolerance) { converged = true; iter++; break; }
  }

  // Build cluster objects.
  const memberSets: ClusterItem[][] = Array.from({ length: k }, () => []);
  const memberIndexSets: number[][] = Array.from({ length: k }, () => []);
  for (let i = 0; i < items.length; i++) {
    const c = assignments[i]!;
    memberSets[c]!.push(items[i]!);
    memberIndexSets[c]!.push(i);
  }

  const clusters: Cluster[] = Array.from({ length: k }, (_, c) => ({
    id: c,
    centroid: centroids[c]!,
    memberIndices: memberIndexSets[c]!,
    members: memberSets[c]!,
  }));

  // Inertia: total within-cluster sum of squares.
  const inertia = items.reduce((sum, item, i) => {
    const c = assignments[i]!;
    const d = euclidean(item.features, centroids[c]!);
    return sum + d * d;
  }, 0);

  return { clusters, assignments, iterations: iter, converged, inertia };
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

/**
 * Compute per-cluster and overall statistics from a {@link KMeansResult}.
 *
 * The silhouette score requires at least two non-empty clusters; it is `null`
 * when that condition is not met (e.g. all items ended up in one cluster, or
 * only one cluster was requested).
 */
export function clusterMetrics(result: KMeansResult, items: ClusterItem[]): ClusteringSummary {
  const clusterStats: ClusterMetrics[] = result.clusters.map((cluster) => {
    const members = cluster.members;
    const size = members.length;

    if (size === 0) {
      return {
        clusterId: cluster.id,
        size: 0,
        centroid: cluster.centroid,
        avgDistanceToCentroid: 0,
        maxDistanceToCentroid: 0,
        featureMeans: cluster.centroid.map(() => 0),
        featureStdDevs: cluster.centroid.map(() => 0),
      };
    }

    const distances = members.map((m) => euclidean(m.features, cluster.centroid));
    const avgDist = distances.reduce((s, d) => s + d, 0) / size;
    const maxDist = Math.max(...distances);
    const featureMeans = meanVector(members.map((m) => m.features));
    const dim = featureMeans.length;
    const featureStdDevs = Array.from({ length: dim }, (_, j) => {
      const mean = featureMeans[j]!;
      const variance = members.reduce((s, m) => { const d = (m.features[j] ?? 0) - mean; return s + d * d; }, 0) / size;
      return Math.sqrt(variance);
    });

    return {
      clusterId: cluster.id,
      size,
      centroid: cluster.centroid,
      avgDistanceToCentroid: avgDist,
      maxDistanceToCentroid: maxDist,
      featureMeans,
      featureStdDevs,
    };
  });

  // Silhouette score.
  const activeClusters = result.clusters.filter((c) => c.members.length > 0);
  let silhouetteScore: number | null = null;
  if (activeClusters.length >= 2 && items.length >= 2) {
    const scores = items.map((item, idx) => {
      const myClusterId = result.assignments[idx]!;
      const myCluster = result.clusters[myClusterId]!;

      // a(i): mean distance to same-cluster members.
      const sameMembers = myCluster.members.filter((_, mi) => myCluster.memberIndices[mi] !== idx);
      const a = sameMembers.length === 0
        ? 0
        : sameMembers.reduce((s, m) => s + euclidean(item.features, m.features), 0) / sameMembers.length;

      // b(i): mean distance to nearest other cluster.
      const b = Math.min(
        ...result.clusters
          .filter((c) => c.id !== myClusterId && c.members.length > 0)
          .map((c) => c.members.reduce((s, m) => s + euclidean(item.features, m.features), 0) / c.members.length),
      );

      const denom = Math.max(a, b);
      return denom === 0 ? 0 : (b - a) / denom;
    });
    silhouetteScore = scores.reduce((s, v) => s + v, 0) / scores.length;
  }

  return {
    clusters: clusterStats,
    totalItems: items.length,
    inertia: result.inertia,
    iterations: result.iterations,
    converged: result.converged,
    silhouetteScore,
  };
}

// ---------------------------------------------------------------------------
// Normalisation helpers
// ---------------------------------------------------------------------------

/**
 * Normalise feature vectors to [0, 1] per dimension (min-max scaling).
 *
 * Returns the scaled items alongside the per-dimension `min` and `range`
 * values so that new items can be transformed consistently.
 */
export function normalizeFeatures(items: ClusterItem[]): {
  normalized: ClusterItem[];
  mins: number[];
  ranges: number[];
} {
  if (items.length === 0) return { normalized: [], mins: [], ranges: [] };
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
    return r === 0 ? 1 : r;   // Avoid division by zero for constant features.
  });

  const normalized: ClusterItem[] = items.map((item) => ({
    ...item,
    features: item.features.map((v, j) => (v - mins[j]!) / ranges[j]!),
  }));

  return { normalized, mins, ranges };
}

/**
 * Apply the same normalisation that was fitted on a training set to new items.
 */
export function applyNormalization(
  items: ClusterItem[],
  mins: number[],
  ranges: number[],
): ClusterItem[] {
  return items.map((item) => ({
    ...item,
    features: item.features.map((v, j) => (v - (mins[j] ?? 0)) / (ranges[j] ?? 1)),
  }));
}

// ---------------------------------------------------------------------------
// Elbow helper
// ---------------------------------------------------------------------------

/**
 * Run k-means for each `k` in `ks` and return the inertia for each run.
 * Useful for plotting the "elbow curve" to choose an appropriate `k`.
 *
 * @example
 * ```ts
 * const curve = elbowCurve(items, [1, 2, 3, 4, 5]);
 * // curve => [{ k: 1, inertia: 123 }, { k: 2, inertia: 45 }, ...]
 * ```
 */
export function elbowCurve(
  items: ClusterItem[],
  ks: number[],
  options?: Omit<KMeansOptions, 'k'>,
): Array<{ k: number; inertia: number }> {
  return ks.map((k) => ({ k, inertia: kMeans(items, { ...options, k }).inertia }));
}

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

/** Thrown when clustering inputs do not meet the algorithm's requirements. */
export class ClusteringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClusteringError';
  }
}
