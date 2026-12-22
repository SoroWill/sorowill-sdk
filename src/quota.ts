/**
 * Quota management for the SDK (#948).
 *
 * {@link QuotaManager} defines named quotas, tracks how much of each has been
 * used, and enforces the limit. A quota is either lifetime (no `periodMs`), or
 * periodic: usage resets when each period of `periodMs` ends.
 *
 * Usage is charged atomically: a charge that would exceed the limit is rejected
 * and nothing is recorded.
 */

export interface QuotaDefinition {
  /** Maximum total usage within one period (or over the lifetime). Finite, >= 0. */
  limit: number;
  /** Period length in milliseconds. Omit for a lifetime quota that never resets. */
  periodMs?: number;
}

export interface QuotaUsage {
  name: string;
  limit: number;
  used: number;
  remaining: number;
  /** Epoch milliseconds when the current period ends. `undefined` for lifetime quotas. */
  periodEndsAt: number | undefined;
}

/** Raised when a charge would exceed a quota's limit. */
export class QuotaExceededError extends Error {
  readonly quota: string;
  readonly limit: number;
  readonly used: number;
  readonly requested: number;

  constructor(quota: string, limit: number, used: number, requested: number) {
    super(
      `Quota "${quota}" exceeded: ${used} of ${limit} used, cannot consume ${requested} more. ` +
        'Wait for the quota to reset or raise its limit.',
    );
    this.name = 'QuotaExceededError';
    this.quota = quota;
    this.limit = limit;
    this.used = used;
    this.requested = requested;
  }
}

/** Raised when a quota name is unknown or a definition or amount is invalid. */
export class InvalidQuotaError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidQuotaError';
  }
}

interface QuotaState {
  definition: QuotaDefinition;
  used: number;
  periodEndsAt: number | undefined;
}

export interface QuotaManagerOptions {
  /** Initial quota definitions keyed by name. */
  quotas?: Record<string, QuotaDefinition>;
  /** Clock source in epoch milliseconds. Defaults to `Date.now`. */
  now?: () => number;
}

function validateDefinition(name: string, definition: QuotaDefinition): void {
  if (!Number.isFinite(definition.limit) || definition.limit < 0) {
    throw new InvalidQuotaError(`limit for quota "${name}" must be a finite number >= 0`);
  }
  if (definition.periodMs !== undefined && (!Number.isFinite(definition.periodMs) || definition.periodMs <= 0)) {
    throw new InvalidQuotaError(`periodMs for quota "${name}" must be a finite number > 0`);
  }
}

export class QuotaManager {
  private readonly quotas = new Map<string, QuotaState>();
  private readonly now: () => number;

  constructor(options: QuotaManagerOptions = {}) {
    this.now = options.now ?? Date.now;
    for (const [name, definition] of Object.entries(options.quotas ?? {})) {
      this.define(name, definition);
    }
  }

  /** Defines a quota, or redefines it. Redefining keeps current usage but applies the new limit and period. */
  define(name: string, definition: QuotaDefinition): void {
    validateDefinition(name, definition);
    const existing = this.quotas.get(name);
    const def = { ...definition };
    if (existing) {
      existing.definition = def;
      if (def.periodMs === undefined) {
        existing.periodEndsAt = undefined;
      } else if (existing.periodEndsAt === undefined) {
        existing.periodEndsAt = this.now() + def.periodMs;
      }
      return;
    }
    this.quotas.set(name, {
      definition: def,
      used: 0,
      periodEndsAt: def.periodMs === undefined ? undefined : this.now() + def.periodMs,
    });
  }

  /** Removes a quota and its usage. Returns true if it existed. */
  remove(name: string): boolean {
    return this.quotas.delete(name);
  }

  /**
   * Records `amount` of usage against a quota. Throws {@link QuotaExceededError}
   * without recording anything if the charge would exceed the limit.
   */
  consume(name: string, amount = 1): QuotaUsage {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new InvalidQuotaError(`amount must be a finite number >= 0, received ${amount}`);
    }
    const state = this.current(name);
    if (state.used + amount > state.definition.limit) {
      throw new QuotaExceededError(name, state.definition.limit, state.used, amount);
    }
    state.used += amount;
    return this.snapshot(name, state);
  }

  /** Returns true if `amount` could be consumed right now, without recording it. */
  canConsume(name: string, amount = 1): boolean {
    const state = this.current(name);
    return state.used + amount <= state.definition.limit;
  }

  /** Returns current usage for a quota. */
  usage(name: string): QuotaUsage {
    return this.snapshot(name, this.current(name));
  }

  /** Clears usage for one quota, or for all quotas when omitted. */
  reset(name?: string): void {
    const targets = name === undefined ? [...this.quotas.keys()] : [name];
    for (const target of targets) {
      const state = this.quotas.get(target);
      if (!state) {
        if (name !== undefined) throw new InvalidQuotaError(`Unknown quota "${name}"`);
        continue;
      }
      state.used = 0;
      state.periodEndsAt =
        state.definition.periodMs === undefined ? undefined : this.now() + state.definition.periodMs;
    }
  }

  /** Lists usage for every defined quota. */
  list(): QuotaUsage[] {
    return [...this.quotas.keys()].map((name) => this.usage(name));
  }

  /**
   * Returns the state for a quota, rolling over to a new period if the current
   * one has ended. Throws for unknown names.
   */
  private current(name: string): QuotaState {
    const state = this.quotas.get(name);
    if (!state) {
      throw new InvalidQuotaError(`Unknown quota "${name}"`);
    }
    const { periodMs } = state.definition;
    if (periodMs !== undefined && state.periodEndsAt !== undefined) {
      const now = this.now();
      if (now >= state.periodEndsAt) {
        // Skip over any fully elapsed periods so the next one ends in the future.
        const elapsed = Math.floor((now - state.periodEndsAt) / periodMs) + 1;
        state.used = 0;
        state.periodEndsAt += elapsed * periodMs;
      }
    }
    return state;
  }

  private snapshot(name: string, state: QuotaState): QuotaUsage {
    return {
      name,
      limit: state.definition.limit,
      used: state.used,
      remaining: Math.max(state.definition.limit - state.used, 0),
      periodEndsAt: state.periodEndsAt,
    };
  }
}
