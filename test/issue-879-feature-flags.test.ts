import { describe, expect, it } from 'vitest';

/** Contract tests for the planned feature flag API. */
describe('feature flag management contract', () => {
  it.todo('defines a flag with a stable key, default value, and optional rollout percentage');
  it.todo('returns the default value when a flag is unknown or rollout is disabled');
  it.todo('evaluates percentage rollout deterministically for a stable subject');
  it.todo('tracks flag evaluation analytics without recording wallet or subject identifiers');
});
