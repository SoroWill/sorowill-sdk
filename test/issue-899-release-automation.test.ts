import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');

describe('Issue #899 — release automation', () => {
  it('uses semantic versioning and exposes release build scripts', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
    expect(pkg.scripts.build).toBeTruthy();
    expect(pkg.scripts.prepublishOnly).toMatch(/typecheck/);
    expect(pkg.scripts.prepublishOnly).toMatch(/build/);
    expect(pkg.publishConfig.access).toBe('public');
  });

  it('runs verification and build before publishing a release', () => {
    const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'publish.yml'), 'utf8');
    const checkIndex = workflow.indexOf('npm run typecheck');
    const testIndex = workflow.indexOf('npm test');
    const buildIndex = workflow.indexOf('npm run build');
    const publishIndex = workflow.indexOf('npm publish');

    expect(checkIndex).toBeGreaterThan(-1);
    expect(testIndex).toBeGreaterThan(checkIndex);
    expect(buildIndex).toBeGreaterThan(testIndex);
    expect(publishIndex).toBeGreaterThan(buildIndex);
  });

  it('builds distributable ESM, CommonJS, and declaration output', () => {
    const config = fs.readFileSync(path.join(root, 'tsup.config.ts'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

    expect(config).toMatch(/format:\s*\[['"]esm['"],\s*['"]cjs['"]\]/);
    expect(config).toMatch(/dts:\s*true/);
    expect(pkg.files).toContain('dist');
  });
});
