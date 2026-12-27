import { describe, expect, it, vi } from 'vitest';
import { FeatureFlagManager } from './featureFlags';

describe('FeatureFlagManager', () => {
  it('defines, reads, lists, replaces, and removes flags', () => {
    const flags = new FeatureFlagManager([{ key: 'checkout', defaultValue: false }]);
    expect(flags.keys()).toEqual(['checkout']);
    expect(flags.getDefinition('checkout')?.defaultValue).toBe(false);
    flags.define({ key: 'checkout', defaultValue: true });
    expect(flags.evaluate('checkout', 'user-1')).toBe(true);
    expect(flags.remove('checkout')).toBe(true);
    expect(flags.remove('checkout')).toBe(false);
  });

  it('returns the fallback for unknown, disabled, and missing-subject evaluations', () => {
    const flags = new FeatureFlagManager([
      { key: 'off', defaultValue: false, enabled: false },
      { key: 'partial', defaultValue: 'control', rolloutPercentage: 50 },
    ]);
    expect(flags.evaluate('missing')).toBe(false);
    expect(flags.evaluateDetailed('missing').reason).toBe('unknown');
    expect(flags.evaluate('off', 'user-1')).toBe(false);
    expect(flags.evaluateDetailed('off', 'user-1').reason).toBe('disabled');
    expect(flags.evaluate('partial')).toBe('control');
    expect(flags.evaluateDetailed('partial').reason).toBe('default');
  });

  it('assigns a stable rollout cohort for a stable subject', () => {
    const flags = new FeatureFlagManager([
      { key: 'new-dashboard', defaultValue: false, rolloutPercentage: 50 },
    ]);
    const first = flags.evaluateDetailed('new-dashboard', 'account-42');
    const second = flags.evaluateDetailed('new-dashboard', 'account-42');
    expect(second).toEqual(first);
    expect(['rollout', 'variant']).toContain(first.reason);
  });

  it('assigns a weighted A/B variant deterministically', () => {
    const flags = new FeatureFlagManager([
      {
        key: 'button-copy',
        defaultValue: 'control',
        variants: [
          { value: 'control', weight: 1 },
          { value: 'treatment', weight: 1 },
        ],
      },
    ]);
    expect(flags.evaluate('button-copy', 'subject-a')).toBe(
      flags.evaluate('button-copy', 'subject-a'),
    );
    expect(['control', 'treatment']).toContain(flags.evaluate('button-copy', 'subject-b'));
    expect(flags.evaluateDetailed('button-copy', 'subject-a').reason).toBe('variant');
  });

  it('emits privacy-safe evaluation events without subject identifiers', () => {
    const onEvaluation = vi.fn();
    const flags = new FeatureFlagManager(
      [{ key: 'experiment', defaultValue: 'A', variants: [{ value: 'A', weight: 1 }, { value: 'B', weight: 1 }] }],
      { onEvaluation },
    );
    flags.evaluate('experiment', 'private-subject-id');
    expect(onEvaluation).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'experiment', reason: 'variant' }),
    );
    expect(JSON.stringify(onEvaluation.mock.calls)).not.toContain('private-subject-id');
  });

  it('validates keys, rollout percentages, and variant weights', () => {
    const flags = new FeatureFlagManager();
    expect(() => flags.define({ key: '', defaultValue: false })).toThrow(TypeError);
    expect(() => flags.define({ key: 'bad-rollout', defaultValue: false, rolloutPercentage: 101 })).toThrow(RangeError);
    expect(() => flags.define({
      key: 'bad-weight',
      defaultValue: 'A',
      variants: [{ value: 'A', weight: 0 }],
    })).toThrow(RangeError);
  });
});
