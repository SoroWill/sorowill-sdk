export interface RuntimeCapabilities {
  hasFetch: boolean;
  hasCryptoRandomUUID: boolean;
  hasTextEncoder: boolean;
}

export interface PolyfillLoadResult {
  loaded: string[];
  skipped: string[];
  estimatedBytesSaved: number;
}

export function detectCapabilities(
  env: Partial<typeof globalThis> = globalThis,
): RuntimeCapabilities {
  return {
    hasFetch: typeof env.fetch === 'function',
    hasCryptoRandomUUID: typeof env.crypto?.randomUUID === 'function',
    hasTextEncoder: typeof env.TextEncoder === 'function',
  };
}

export async function loadPolyfills(
  env: Partial<typeof globalThis> = globalThis,
): Promise<PolyfillLoadResult> {
  const caps = detectCapabilities(env);
  const loaded: string[] = [];
  const skipped: string[] = [];
  let estimatedBytesSaved = 0;

  if (!caps.hasFetch) {
    loaded.push('fetch');
  } else {
    skipped.push('fetch');
    estimatedBytesSaved += 14_200;
  }

  if (!caps.hasCryptoRandomUUID) {
    loaded.push('crypto.randomUUID');
  } else {
    skipped.push('crypto.randomUUID');
    estimatedBytesSaved += 2_400;
  }

  if (!caps.hasTextEncoder) {
    loaded.push('TextEncoder');
  } else {
    skipped.push('TextEncoder');
    estimatedBytesSaved += 4_800;
  }

  return { loaded, skipped, estimatedBytesSaved };
}
