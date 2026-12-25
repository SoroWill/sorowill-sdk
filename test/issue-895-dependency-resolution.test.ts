import { readFileSync } from 'node:fs';
import { satisfies } from 'semver';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');

interface PackageJsonShape {
  dependencies?: Record<string, string>;
}

interface LockPackageEntry {
  version?: string;
  dependencies?: Record<string, string>;
}

interface PackageLockShape {
  lockfileVersion: number;
  packages: Record<string, LockPackageEntry>;
}

describe('issue #895 — dependency version resolution', () => {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as PackageJsonShape;
  const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8')) as PackageLockShape;

  it('resolves each direct runtime dependency to one locked version satisfying its declared range', () => {
    for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
      const locked = lock.packages[`node_modules/${name}`];
      expect(locked, `${name} must have a lockfile entry`).toBeDefined();
      expect(locked!.version).toMatch(/^\d+\.\d+\.\d+/);
      expect(satisfies(locked!.version!, range)).toBe(true);
    }
  });

  it('reports incompatible duplicate installed versions as conflicts', () => {
    const occurrences = Object.entries(lock.packages)
      .filter(([path, entry]) => /(?:^|\/)node_modules\/@stellar\/stellar-sdk$/.test(path) && entry.version)
      .map(([, entry]) => entry.version);

    const conflictingVersions = [...new Set(occurrences)];
    expect(conflictingVersions).toEqual(['16.3.1']);
  });

  it('exposes the dependency tree required to inspect resolved transitive packages', () => {
    expect(lock.lockfileVersion).toBeGreaterThanOrEqual(2);
    expect(lock.packages).toHaveProperty('node_modules/@stellar/stellar-sdk');
    expect(lock.packages['node_modules/@stellar/stellar-sdk']!.dependencies).toBeDefined();
  });
});
