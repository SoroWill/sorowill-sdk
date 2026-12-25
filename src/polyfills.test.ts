import { describe, expect, it } from 'vitest';
import { detectCapabilities, loadPolyfills } from './polyfills';

describe('polyfills', () => {
  it('detectCapabilities reports what the environment provides', () => {
    expect(detectCapabilities({})).toEqual({
      hasFetch: false,
      hasCryptoRandomUUID: false,
      hasTextEncoder: false,
    });
    const full = detectCapabilities({
      fetch: (() => Promise.resolve()) as unknown as typeof fetch,
      crypto: { randomUUID: () => 'id' } as unknown as Crypto,
      TextEncoder: class {} as unknown as typeof TextEncoder,
    });
    expect(full).toEqual({ hasFetch: true, hasCryptoRandomUUID: true, hasTextEncoder: true });
  });

  it('loadPolyfills loads missing features and skips available ones', async () => {
    const result = await loadPolyfills({});
    expect(result.loaded.sort()).toEqual(['TextEncoder', 'crypto.randomUUID', 'fetch'].sort());
    expect(result.skipped).toEqual([]);
    expect(result.estimatedBytesSaved).toBe(0);

    const full = await loadPolyfills({
      fetch: (() => Promise.resolve()) as unknown as typeof fetch,
      crypto: { randomUUID: () => 'id' } as unknown as Crypto,
      TextEncoder: class {} as unknown as typeof TextEncoder,
    });
    expect(full.loaded).toEqual([]);
    expect(full.skipped.sort()).toEqual(['TextEncoder', 'crypto.randomUUID', 'fetch'].sort());
    expect(full.estimatedBytesSaved).toBe(14_200 + 2_400 + 4_800);
  });
});
