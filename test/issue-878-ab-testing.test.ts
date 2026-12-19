import { describe, expect, it } from 'vitest';

/** Contract tests for the planned SDK experiment API. */
describe('A/B testing framework contract', () => {
  it.todo('sets up an experiment with named variants and a control variant');
  it.todo('allocates a participant deterministically to exactly one configured variant');
  it.todo('respects variant weights and handles zero or invalid allocation weights');
  it.todo('records variant exposure and result events without identifying wallet data');
});
