import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const workflowDir = path.join(root, '.github', 'workflows');

describe('Issue #900 — CI/CD integration', () => {
  it('runs pull request and main branch checks with Node 22 and reproducible installs', () => {
    const workflow = fs.readFileSync(path.join(workflowDir, 'test.yml'), 'utf8');

    expect(workflow).toMatch(/pull_request:/);
    expect(workflow).toMatch(/branches:\s*\[main\]/);
    expect(workflow).toMatch(/node-version:\s*22/);
    expect(workflow).toMatch(/npm ci/);
    expect(workflow).toMatch(/npm run lint/);
    expect(workflow).toMatch(/npm run typecheck/);
    expect(workflow).toMatch(/npm run build/);
    expect(workflow).toMatch(/npm run test:coverage/);
  });

  it('has a workflow that automates deployment on a published release', () => {
    const workflow = fs.readFileSync(path.join(workflowDir, 'publish.yml'), 'utf8');

    expect(workflow).toMatch(/release:/);
    expect(workflow).toMatch(/types:\s*\[published\]/);
    expect(workflow).toMatch(/npm test/);
    expect(workflow).toMatch(/npm run build/);
    expect(workflow).toMatch(/npm publish/);
    expect(workflow).toMatch(/NODE_AUTH_TOKEN/);
  });

  it('checks coverage thresholds in the test runner configuration', () => {
    const config = fs.readFileSync(path.join(root, 'vitest.config.ts'), 'utf8');
    expect(config).toMatch(/provider:\s*['"]v8['"]/);
    expect(config).toMatch(/thresholds:\s*\{/);
    for (const metric of ['lines', 'functions', 'branches', 'statements']) {
      expect(config).toMatch(new RegExp(`${metric}:\\s*\\d`));
    }
  });
});
