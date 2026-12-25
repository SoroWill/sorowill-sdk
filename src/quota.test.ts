import { describe, expect, it } from 'vitest';
import { InvalidQuotaError, QuotaExceededError, QuotaManager } from './quota';

describe('QuotaManager', () => {
  it('rejects invalid definitions', () => {
    expect(() => new QuotaManager({ quotas: { a: { limit: -1 } } })).toThrow(InvalidQuotaError);
    expect(() => new QuotaManager({ quotas: { a: { limit: Infinity } } })).toThrow(InvalidQuotaError);
    expect(() => new QuotaManager({ quotas: { a: { limit: 1, periodMs: 0 } } })).toThrow(InvalidQuotaError);
  });

  it('throws for unknown quotas', () => {
    const qm = new QuotaManager();
    expect(() => qm.usage('nope')).toThrow(InvalidQuotaError);
    expect(() => qm.consume('nope')).toThrow(InvalidQuotaError);
    expect(() => qm.canConsume('nope')).toThrow(InvalidQuotaError);
    expect(() => qm.reset('nope')).toThrow(InvalidQuotaError);
  });

  it('consumes a lifetime quota and throws when exceeded', () => {
    const qm = new QuotaManager({ quotas: { calls: { limit: 2 } } });
    expect(() => qm.consume('calls', -1)).toThrow(InvalidQuotaError);

    const first = qm.consume('calls');
    expect(first).toMatchObject({ used: 1, remaining: 1, periodEndsAt: undefined });
    expect(qm.canConsume('calls', 1)).toBe(true);
    qm.consume('calls');
    expect(qm.canConsume('calls', 1)).toBe(false);
    expect(() => qm.consume('calls')).toThrow(QuotaExceededError);
  });

  it('rolls over a periodic quota and skips elapsed periods', () => {
    let now = 0;
    const qm = new QuotaManager({ quotas: { calls: { limit: 1, periodMs: 100 } }, now: () => now });
    qm.consume('calls');
    expect(qm.usage('calls').used).toBe(1);

    now = 50;
    expect(qm.usage('calls').used).toBe(1);

    now = 350;
    const usage = qm.usage('calls');
    expect(usage.used).toBe(0);
    expect(usage.periodEndsAt).toBe(400);
  });

  it('define redefines an existing quota and remove deletes it', () => {
    const qm = new QuotaManager();
    qm.define('calls', { limit: 5 });
    qm.consume('calls', 2);
    qm.define('calls', { limit: 10 });
    expect(qm.usage('calls')).toMatchObject({ used: 2, limit: 10 });

    qm.define('calls', { limit: 10, periodMs: 100 });
    expect(qm.usage('calls').periodEndsAt).toBeDefined();

    expect(qm.remove('calls')).toBe(true);
    expect(qm.remove('calls')).toBe(false);
  });

  it('reset clears usage for one quota or all quotas, and list reports every quota', () => {
    const qm = new QuotaManager({ quotas: { a: { limit: 5 }, b: { limit: 5 } } });
    qm.consume('a', 2);
    qm.consume('b', 2);
    qm.reset('a');
    expect(qm.usage('a').used).toBe(0);
    expect(qm.usage('b').used).toBe(2);

    qm.reset();
    expect(qm.list().every((u) => u.used === 0)).toBe(true);
    expect(qm.list().map((u) => u.name).sort()).toEqual(['a', 'b']);
  });
});
