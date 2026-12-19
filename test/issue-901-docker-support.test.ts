import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');

describe('Issue #901 — Docker support configuration', () => {
  it('defines a multi-stage Docker build with a minimal runtime stage', () => {
    const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
    const stages = [...dockerfile.matchAll(/^FROM\s+\S+(?:\s+AS\s+(\S+))?/gim)];

    expect(stages.length).toBeGreaterThanOrEqual(2);
    expect(dockerfile).toMatch(/FROM\s+\S+\s+AS\s+build/i);
    expect(dockerfile).toMatch(/FROM\s+\S+\s+AS\s+runtime/i);
    expect(dockerfile).toMatch(/COPY\s+--from=build/i);
    expect(dockerfile).toMatch(/USER\s+(?!root\b)\S+/i);
  });

  it('excludes local and build-only files from the Docker context', () => {
    const dockerignore = fs.readFileSync(path.join(root, '.dockerignore'), 'utf8');
    for (const entry of ['node_modules', '.git', 'coverage', 'test', 'Dockerfile']) {
      expect(dockerignore).toMatch(new RegExp(`^${entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/?$`, 'm'));
    }
  });

  it('provides a dev container configuration that installs project dependencies', () => {
    const config = path.join(root, '.devcontainer', 'devcontainer.json');
    expect(fs.existsSync(config)).toBe(true);
    const devcontainer = JSON.parse(fs.readFileSync(config, 'utf8'));
    expect(devcontainer.name).toBeTruthy();
    expect(devcontainer).toHaveProperty('build');
    expect(devcontainer.postCreateCommand).toMatch(/npm\s+(ci|install)/);
  });
});
