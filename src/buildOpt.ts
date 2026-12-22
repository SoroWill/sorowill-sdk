export interface BuildOptimizationOptions {
  splitting: boolean;
  treeshake: boolean;
  minify: boolean;
  sideEffects: false;
  target: 'es2022';
}

export interface BundleChunkReport {
  chunk: string;
  rawBytes: number;
  optimizedBytes: number;
}

export interface BuildOptimizationStrategy {
  readonly name: string;
  optimize(
    chunks: Array<{ name: string; rawBytes: number }>,
    options: BuildOptimizationOptions,
  ): BundleChunkReport[];
}

const defaultStrategy: BuildOptimizationStrategy = {
  name: 'default',
  optimize(chunks, options) {
    const factor = (options.treeshake ? 0.7 : 1) * (options.minify ? 0.65 : 1);
    return chunks.map((c) => ({
      chunk: c.name,
      rawBytes: c.rawBytes,
      optimizedBytes: Math.max(1, Math.round(c.rawBytes * factor)),
    }));
  },
};

const aggressiveStrategy: BuildOptimizationStrategy = {
  name: 'aggressive',
  optimize(chunks, options) {
    const factor = (options.treeshake ? 0.6 : 1) * (options.minify ? 0.55 : 1);
    return chunks.map((c) => ({
      chunk: c.name,
      rawBytes: c.rawBytes,
      optimizedBytes: Math.max(1, Math.round(c.rawBytes * factor)),
    }));
  },
};

const strategies: Record<string, BuildOptimizationStrategy> = {
  default: defaultStrategy,
  aggressive: aggressiveStrategy,
};

export function getBuildOptimizationStrategy(
  name: string = 'default',
): BuildOptimizationStrategy {
  const strategy = strategies[name];
  if (!strategy) {
    throw new Error(`Unknown build optimization strategy: ${name}`);
  }
  return strategy;
}

export function createBuildOptimizationConfig(
  overrides: Partial<BuildOptimizationOptions> = {},
): BuildOptimizationOptions {
  return {
    splitting: overrides.splitting ?? true,
    treeshake: overrides.treeshake ?? true,
    minify: overrides.minify ?? true,
    sideEffects: false,
    target: 'es2022',
  };
}

export function optimizeBundleChunks(
  chunks: Array<{ name: string; rawBytes: number }>,
  options: BuildOptimizationOptions = createBuildOptimizationConfig(),
  strategy: BuildOptimizationStrategy = defaultStrategy,
): BundleChunkReport[] {
  return strategy.optimize(chunks, options);
}
