/**
 * Rate limiting for SDK operations (#947).
 *
 * {@link SdkRateLimiter} enforces rules of the form "at most `limit` calls per
 * `windowMs`" for named operations. Each rule keeps a counter that is reset when
 * its window expires. Rules can be registered per operation name, with an
 * optional default rule for operations that have no rule of their own.
 */

export interface RateLimitRule {
  /** Maximum number of allowed calls within one window. Must be an integer >= 1. */
  limit: number;
  /** Length of the fixed window in milliseconds. Must be a finite number > 0. */
  windowMs: number;
}

export interface RateLimitResult {
  /** Whether the call was counted and allowed. */
  allowed: boolean;
  /** Calls still available in the current window. */
  remaining: number;
  /** Epoch milliseconds when the current window resets. */
  resetAt: number;
  /** Milliseconds to wait before retrying. 0 when allowed. */
  retryAfterMs: number;
}

export interface RateLimitCounter {
  /** Calls counted in the current window. */
  count: number;
  /** Epoch milliseconds when the current window resets. */
  resetAt: number;
}

/** Raised by {@link SdkRateLimiter.acquire} when an operation exceeds its rule. */
export class RateLimitExceededError extends Error {
  readonly operation: string;
  readonly limit: number;
  readonly retryAfterMs: number;

  constructor(operation: string, limit: number, retryAfterMs: number) {
    super(
      `Rate limit exceeded for "${operation}": at most ${limit} calls per window. ` +
        `Retry after ${retryAfterMs} ms.`,
    );
    this.name = 'RateLimitExceededError';
    this.operation = operation;
    this.limit = limit;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Raised when a rule has an invalid limit or window. */
export class InvalidRateLimitRuleError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRateLimitRuleError';
  }
}

export interface SdkRateLimiterOptions {
  /** Rules keyed by operation name. */
  rules?: Record<string, RateLimitRule>;
  /** Rule applied to operations without their own rule. Omit to leave them unlimited. */
  defaultRule?: RateLimitRule;
  /** Clock source in epoch milliseconds. Defaults to `Date.now`. */
  now?: () => number;
}

function validateRule(rule: RateLimitRule, operation: string): void {
  if (!Number.isInteger(rule.limit) || rule.limit < 1) {
    throw new InvalidRateLimitRuleError(
      `limit for "${operation}" must be an integer >= 1, received ${rule.limit}`,
    );
  }
  if (!Number.isFinite(rule.windowMs) || rule.windowMs <= 0) {
    throw new InvalidRateLimitRuleError(
      `windowMs for "${operation}" must be a finite number > 0, received ${rule.windowMs}`,
    );
  }
}

export class SdkRateLimiter {
  private readonly rules = new Map<string, RateLimitRule>();
  private defaultRule: RateLimitRule | undefined;
  private readonly counters = new Map<string, RateLimitCounter>();
  private readonly now: () => number;

  constructor(options: SdkRateLimiterOptions = {}) {
    this.now = options.now ?? Date.now;
    for (const [operation, rule] of Object.entries(options.rules ?? {})) {
      this.setRule(operation, rule);
    }
    if (options.defaultRule !== undefined) {
      validateRule(options.defaultRule, '*');
      this.defaultRule = { ...options.defaultRule };
    }
  }

  /** Adds or replaces the rule for an operation. Existing counters are kept. */
  setRule(operation: string, rule: RateLimitRule): void {
    validateRule(rule, operation);
    this.rules.set(operation, { ...rule });
  }

  /** Removes the rule for an operation and its counter. */
  removeRule(operation: string): boolean {
    this.counters.delete(operation);
    return this.rules.delete(operation);
  }

  /** Returns the rule that applies to an operation, if any. */
  getRule(operation: string): RateLimitRule | undefined {
    const rule = this.rules.get(operation) ?? this.defaultRule;
    return rule ? { ...rule } : undefined;
  }

  /**
   * Counts a call against the operation's rule. Returns whether it is allowed.
   * A denied call is not counted, so it does not extend the wait.
   */
  tryAcquire(operation: string): RateLimitResult {
    const rule = this.rules.get(operation) ?? this.defaultRule;
    const now = this.now();
    if (!rule) {
      return { allowed: true, remaining: Number.POSITIVE_INFINITY, resetAt: now, retryAfterMs: 0 };
    }

    let counter = this.counters.get(operation);
    if (!counter || now >= counter.resetAt) {
      counter = { count: 0, resetAt: now + rule.windowMs };
      this.counters.set(operation, counter);
    }

    if (counter.count >= rule.limit) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: counter.resetAt,
        retryAfterMs: Math.max(counter.resetAt - now, 0),
      };
    }

    counter.count += 1;
    return {
      allowed: true,
      remaining: rule.limit - counter.count,
      resetAt: counter.resetAt,
      retryAfterMs: 0,
    };
  }

  /** Like {@link tryAcquire} but throws {@link RateLimitExceededError} when denied. */
  acquire(operation: string): RateLimitResult {
    const result = this.tryAcquire(operation);
    if (!result.allowed) {
      const rule = this.rules.get(operation) ?? this.defaultRule;
      throw new RateLimitExceededError(operation, rule?.limit ?? 0, result.retryAfterMs);
    }
    return result;
  }

  /** Returns the current counter for an operation, or undefined if none is active. */
  getCounter(operation: string): RateLimitCounter | undefined {
    const counter = this.counters.get(operation);
    if (!counter) return undefined;
    if (this.now() >= counter.resetAt) {
      this.counters.delete(operation);
      return undefined;
    }
    return { ...counter };
  }

  /** Clears the counter for one operation, or for all operations when omitted. */
  reset(operation?: string): void {
    if (operation === undefined) {
      this.counters.clear();
    } else {
      this.counters.delete(operation);
    }
  }
}
