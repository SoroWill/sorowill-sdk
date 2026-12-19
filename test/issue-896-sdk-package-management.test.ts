import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');

describe('issue #896 — SDK package management metadata', () => {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8'));

  it('declares stable package identity and a semver version', () => {
    expect(pkg.name).toBe('@sorowill/sdk');
    expect(pkg.version).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
    expect(lock.name).toBe(pkg.name);
    expect(lock.version).toBe(pkg.version);
  });

  it('defines installable package entry points and published files', () => {
    expect(pkg.exports['.'].import).toBe(pkg.module);
    expect(pkg.exports['.'].require).toBe(pkg.main);
    expect(pkg.exports['.'].types).toBe(pkg.types);
    expect(pkg.files).toContain('dist');
    expect(pkg.publishConfig.access).toBe('public');
  });

  it('pins runtime dependency resolution in the lockfile', () => {
    for (const [name, range] of Object.entries(pkg.dependencies)) {
      const resolved = lock.packages[`node_modules/${name}`];
      expect(resolved, `${name} should be represented in package-lock`).toBeDefined();
      expect(resolved.version).toMatch(/^\d+\.\d+\.\d+/);
      expect(range).toMatch(/^[~^]?\d/);
    }
  });
});
