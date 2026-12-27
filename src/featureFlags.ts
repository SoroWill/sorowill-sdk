/**
 * Lightweight, deterministic feature flags for SDK consumers.
 *
 * Rollouts and variant assignment are evaluated locally. A stable subject
 * key keeps a caller in the same cohort without sending identifiers anywhere.
 */

export type FeatureFlagValue = string | boolean | number;

export interface FeatureFlagVariant<T extends FeatureFlagValue = FeatureFlagValue> {
  /** Value returned when this variant is selected. */
  value: T;
  /** Relative weight used to distribute subjects between variants. */
  weight: number;
}

export interface FeatureFlagDefinition<T extends FeatureFlagValue = FeatureFlagValue> {
  /** Stable, application-defined flag key. */
  key: string;
  /** Value used when the flag is disabled, unknown, or outside its rollout. */
  defaultValue: T;
  /** Master switch. Defaults to true. */
  enabled?: boolean;
  /** Percentage of stable subjects eligible for this flag (0–100). */
  rolloutPercentage?: number;
  /** Optional weighted A/B (or multivariate) variants. */
  variants?: readonly FeatureFlagVariant<T>[];
}

export type FeatureFlagEvaluationReason =
  | 'unknown'
  | 'disabled'
  | 'default'
  | 'rollout'
  | 'variant';

export interface FeatureFlagEvaluation<T extends FeatureFlagValue = FeatureFlagValue> {
  key: string;
  value: T;
  reason: FeatureFlagEvaluationReason;
}

export interface FeatureFlagEvent<T extends FeatureFlagValue = FeatureFlagValue> {
  /** Flag key and selected value only; subject identifiers are never included. */
  key: string;
  value: T;
  reason: FeatureFlagEvaluationReason;
}

export interface FeatureFlagOptions {
  onEvaluation?: (event: FeatureFlagEvent) => void;
}

function hashBucket(input: string): number {
  // FNV-1a, kept deliberately small and deterministic across runtimes.
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 10_000;
}

function validateDefinition(definition: FeatureFlagDefinition): void {
  if (!definition.key || definition.key.trim() !== definition.key) {
    throw new TypeError('Feature flag key must be a non-empty, trimmed string');
  }
  const rollout = definition.rolloutPercentage ?? 100;
  if (!Number.isFinite(rollout) || rollout < 0 || rollout > 100) {
    throw new RangeError('Feature flag rolloutPercentage must be between 0 and 100');
  }
  if (definition.variants?.length) {
    const totalWeight = definition.variants.reduce((total, variant) => {
      if (!Number.isFinite(variant.weight) || variant.weight <= 0) {
        throw new RangeError('Feature flag variant weights must be positive finite numbers');
      }
      return total + variant.weight;
    }, 0);
    if (totalWeight <= 0) throw new RangeError('Feature flag variants need a positive total weight');
  }
}

/**
 * Defines and evaluates local feature flags, including stable percentage
 * rollouts and weighted A/B variants.
 */
export class FeatureFlagManager {
  private readonly definitions = new Map<string, FeatureFlagDefinition>();
  private readonly onEvaluation: FeatureFlagOptions['onEvaluation'];

  constructor(
    definitions: readonly FeatureFlagDefinition[] = [],
    options: FeatureFlagOptions = {},
  ) {
    this.onEvaluation = options.onEvaluation;
    for (const definition of definitions) this.define(definition);
  }

  /** Add or replace a flag definition. */
  define<T extends FeatureFlagValue>(definition: FeatureFlagDefinition<T>): void {
    validateDefinition(definition);
    this.definitions.set(definition.key, {
      ...definition,
      ...(definition.variants ? { variants: [...definition.variants] } : {}),
    });
  }

  /** Remove a flag definition. Returns false when the key is unknown. */
  remove(key: string): boolean {
    return this.definitions.delete(key);
  }

  /** Return a defensive copy of a flag definition. */
  getDefinition(key: string): FeatureFlagDefinition | undefined {
    const definition = this.definitions.get(key);
    return definition
      ? { ...definition, ...(definition.variants ? { variants: [...definition.variants] } : {}) }
      : undefined;
  }

  /** List all known flag keys. */
  keys(): string[] {
    return [...this.definitions.keys()];
  }

  /** Evaluate a flag. Pass a stable, non-sensitive subject key for rollouts. */
  evaluate<T extends FeatureFlagValue = FeatureFlagValue>(
    key: string,
    subject?: string,
  ): T {
    return this.evaluateDetailed<T>(key, subject).value;
  }

  /** Evaluate and return the reason, useful for debugging and analytics. */
  evaluateDetailed<T extends FeatureFlagValue = FeatureFlagValue>(
    key: string,
    subject?: string,
  ): FeatureFlagEvaluation<T> {
    const definition = this.definitions.get(key) as FeatureFlagDefinition<T> | undefined;
    let result: FeatureFlagEvaluation<T>;

    if (!definition) {
      result = { key, value: false as T, reason: 'unknown' };
    } else if (definition.enabled === false) {
      result = { key, value: definition.defaultValue, reason: 'disabled' };
    } else if (subject === undefined || subject.length === 0) {
      result = { key, value: definition.defaultValue, reason: 'default' };
    } else {
      const bucket = hashBucket(`${key}:${subject}:rollout`);
      const rollout = Math.round((definition.rolloutPercentage ?? 100) * 100);
      if (bucket >= rollout) {
        result = { key, value: definition.defaultValue, reason: 'rollout' };
      } else if (definition.variants?.length) {
        const totalWeight = definition.variants.reduce((sum, variant) => sum + variant.weight, 0);
        const variantBucket = hashBucket(`${key}:${subject}:variant`);
        const target = (variantBucket / 10_000) * totalWeight;
        let cumulative = 0;
        const selected = definition.variants.find((variant) => {
          cumulative += variant.weight;
          return target < cumulative;
        }) ?? definition.variants[definition.variants.length - 1];
        result = { key, value: selected.value, reason: 'variant' };
      } else {
        result = { key, value: definition.defaultValue, reason: 'variant' };
      }
    }

    this.onEvaluation?.({ key: result.key, value: result.value, reason: result.reason });
    return result;
  }
}
