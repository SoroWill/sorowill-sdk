import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');

describe('Issue #898 — changelog management', () => {
  it('documents Keep a Changelog and Semantic Versioning formats', () => {
    const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');

    expect(changelog).toMatch(/Keep a Changelog/);
    expect(changelog).toMatch(/Semantic Versioning/);
    expect(changelog).toMatch(/^## \[Unreleased\]/m);
  });

  it('uses recognized change categories in the unreleased section', () => {
    const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
    // index [0] is the preamble *before* "## [Unreleased]"; [1] is its content.
    const unreleased = changelog.split(/^## \[/m)[1];

    expect(unreleased).toMatch(/^### Added$/m);
    expect(unreleased).toMatch(/^### Fixed$/m);
    expect(unreleased).toMatch(/^### Changed$/m);
    expect(unreleased).toMatch(/^- .+/m);
  });

  it('keeps released entries in descending version order', () => {
    const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
    const versions = [...changelog.matchAll(/^## \[(\d+)\.(\d+)\.(\d+)(?:-[^\]]+)?\]/gm)]
      .map(([, major, minor, patch]): [number, number, number] => [Number(major), Number(minor), Number(patch)]);

    expect(versions.length).toBeGreaterThan(0);
    for (let index = 1; index < versions.length; index += 1) {
      const [previousMajor, previousMinor, previousPatch] = versions[index - 1]!;
      const [major, minor, patch] = versions[index]!;
      const previous = previousMajor * 1_000_000 + previousMinor * 1_000 + previousPatch;
      const current = major * 1_000_000 + minor * 1_000 + patch;
      expect(previous).toBeGreaterThanOrEqual(current);
    }
  });
});
