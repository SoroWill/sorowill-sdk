import { describe, expect, it } from 'vitest';
import { InvalidRateLimitRuleError, RateLimitExceededError, SdkRateLimiter } from './rateLimiter';

describe('SdkRateLimiter', () => {
  it('rejects invalid rules', () => {
    expect(() => new SdkRateLimiter({ rules: { a: { limit: 0, windowMs: 1000 } } })).toThrow(
      InvalidRateLimitRuleError,
    );
    expect(() => new SdkRateLimiter({ rules: { a: { limit: 1.5, windowMs: 1000 } } })).toThrow(
      InvalidRateLimitRuleError,
    );
    expect(() => new SdkRateLimiter({ rules: { a: { limit: 1, windowMs: 0 } } })).toThrow(
      InvalidRateLimitRuleError,
    );
    expect(() => new SdkRateLimiter({ rules: { a: { limit: 1, windowMs: Infinity } } })).toThrow(
      InvalidRateLimitRuleError,
    );
    expect(() => new SdkRateLimiter({ defaultRule: { limit: 0, windowMs: 1000 } })).toThrow(
      InvalidRateLimitRuleError,
    );
  });

  it('allows unlimited calls for operations without a rule', () => {
    const limiter = new SdkRateLimiter();
    const result = limiter.tryAcquire('unruled');
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(Infinity);
    expect(limiter.getRule('unruled')).toBeUndefined();
  });

  it('enforces limit and resets after the window', () => {
    let now = 0;
    const limiter = new SdkRateLimiter({ rules: { op: { limit: 2, windowMs: 100 } }, now: () => now });
    expect(limiter.tryAcquire('op')).toMatchObject({ allowed: true, remaining: 1 });
    expect(limiter.tryAcquire('op')).toMatchObject({ allowed: true, remaining: 0 });
    const denied = limiter.tryAcquire('op');
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBe(100);

    now = 101;
    expect(limiter.tryAcquire('op')).toMatchObject({ allowed: true, remaining: 1 });
  });

  it('acquire throws RateLimitExceededError when denied', () => {
    const now = 0;
    const limiter = new SdkRateLimiter({ rules: { op: { limit: 1, windowMs: 50 } }, now: () => now });
    limiter.acquire('op');
    expect(() => limiter.acquire('op')).toThrow(RateLimitExceededError);
  });

  it('falls back to the default rule when no per-operation rule exists', () => {
    const limiter = new SdkRateLimiter({ defaultRule: { limit: 1, windowMs: 1000 } });
    expect(limiter.getRule('anything')).toEqual({ limit: 1, windowMs: 1000 });
    expect(limiter.tryAcquire('anything').allowed).toBe(true);
    expect(limiter.tryAcquire('anything').allowed).toBe(false);
  });

  it('setRule, removeRule, getCounter, and reset manage rules and counters', () => {
    let now = 0;
    const limiter = new SdkRateLimiter({ now: () => now });
    limiter.setRule('op', { limit: 1, windowMs: 100 });
    limiter.tryAcquire('op');
    expect(limiter.getCounter('op')).toMatchObject({ count: 1 });

    now = 200;
    expect(limiter.getCounter('op')).toBeUndefined();

    now = 0;
    limiter.tryAcquire('op');
    limiter.reset('op');
    expect(limiter.getCounter('op')).toBeUndefined();

    limiter.tryAcquire('op');
    limiter.reset();
    expect(limiter.getCounter('op')).toBeUndefined();

    expect(limiter.removeRule('op')).toBe(true);
    expect(limiter.removeRule('op')).toBe(false);
    expect(limiter.getRule('op')).toBeUndefined();
  });
});
