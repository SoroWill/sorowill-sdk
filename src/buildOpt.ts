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
): BundleChunkReport[] {
  const factor = (options.treeshake ? 0.7 : 1) * (options.minify ? 0.65 : 1);
  return chunks.map((c) => ({
    chunk: c.name,
    rawBytes: c.rawBytes,
    optimizedBytes: Math.max(1, Math.round(c.rawBytes * factor)),
  }));
}
