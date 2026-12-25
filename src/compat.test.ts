import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  emitDeprecationWarning,
  getMigrationPath,
  resetDeprecationWarnings,
  resolveCompatAlias,
} from './compat';

describe('compat', () => {
  afterEach(() => resetDeprecationWarnings());

  it('emitDeprecationWarning logs once per legacy name and returns null for unknown names', () => {
    const logger = vi.fn();
    const msg = emitDeprecationWarning('createWillV1', logger);
    expect(msg).toContain('createWillV1');
    expect(logger).toHaveBeenCalledTimes(1);

    emitDeprecationWarning('createWillV1', logger);
    expect(logger).toHaveBeenCalledTimes(1);

    expect(emitDeprecationWarning('unknownLegacyFn', logger)).toBeNull();
  });

  it('resetDeprecationWarnings allows the warning to fire again', () => {
    const logger = vi.fn();
    emitDeprecationWarning('getWillStatusLegacy', logger);
    resetDeprecationWarnings();
    emitDeprecationWarning('getWillStatusLegacy', logger);
    expect(logger).toHaveBeenCalledTimes(2);
  });

  it('resolveCompatAlias normalizes legacy input and warns about createWillV1', () => {
    const logger = vi.fn();
    const result = resolveCompatAlias({ foo: 1 }, logger);
    expect(result).toEqual({ foo: 1, __compatNormalized: true });
    expect(logger).toHaveBeenCalledTimes(1);
  });

  it('getMigrationPath returns a copy of the known mappings', () => {
    const path = getMigrationPath();
    expect(path.length).toBeGreaterThan(0);
    path.push({ legacyName: 'x', replacement: 'y', removeInVersion: '1', migrationNote: 'z' });
    expect(getMigrationPath().length).toBeLessThan(path.length);
  });
});
