import { describe, expect, it, vi } from 'vitest';
import { AuditLogger, redactAuditValue } from './audit';

const STRKEY = 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ23';

describe('redactAuditValue', () => {
  it('redacts strkeys in strings, recurses into objects/arrays, and stringifies bigints', () => {
    expect(redactAuditValue(STRKEY)).toBe('[REDACTED]');
    expect(redactAuditValue({ addr: STRKEY, n: 1 })).toEqual({ addr: '[REDACTED]', n: 1 });
    expect(redactAuditValue([STRKEY, 2])).toEqual(['[REDACTED]', 2]);
    expect(redactAuditValue(5n)).toBe('5');
    expect(redactAuditValue(null)).toBeNull();
    expect(redactAuditValue(42)).toBe(42);
  });

  it('caps recursion depth', () => {
    const deep = { a: { b: { c: { d: { e: 1 } } } } };
    expect(redactAuditValue(deep)).toEqual({ a: { b: { c: { d: '[Object]' } } } });
  });
});

describe('AuditLogger', () => {
  it('does nothing when verbosity is off', async () => {
    const logger = new AuditLogger({ verbosity: 'off' });
    await logger.record('m', [], () => 'ok');
    expect(logger.entries()).toEqual([]);
  });

  it('records minimal entries without argCount/resultType', async () => {
    let now = 0;
    const logger = new AuditLogger({ verbosity: 'minimal', now: () => now });
    now = 0;
    await logger.record('m', [1, 2], () => {
      now = 5;
      return 'ok';
    });
    const [entry] = logger.entries();
    expect(entry).toMatchObject({ seq: 1, method: 'm', status: 'ok', durationMs: 5 });
    expect(entry!.argCount).toBeUndefined();
  });

  it('standard verbosity adds argCount and resultType, and getVerbosity/setVerbosity work', async () => {
    const logger = new AuditLogger();
    expect(logger.getVerbosity()).toBe('standard');
    await logger.record('m', [1], () => 'hello');
    expect(logger.entries()[0]).toMatchObject({ argCount: 1, resultType: 'string' });

    logger.setVerbosity('minimal');
    expect(logger.getVerbosity()).toBe('minimal');
  });

  it('records and rethrows errors, redacting the message', async () => {
    const logger = new AuditLogger();
    await expect(logger.record('m', [], () => Promise.reject(new Error(STRKEY)))).rejects.toThrow();
    const entry = logger.entries()[0]!;
    expect(entry.status).toBe('error');
    expect(entry.error).toBe('[REDACTED]');
    expect(entry.resultType).toBe('Error');
  });

  it('verbose mode includes redacted args and result', async () => {
    const logger = new AuditLogger({ verbosity: 'verbose' });
    await logger.record('m', [STRKEY], () => ({ addr: STRKEY }));
    const entry = logger.entries()[0]!;
    expect(entry.args).toEqual(['[REDACTED]']);
    expect(entry.result).toEqual({ addr: '[REDACTED]' });
  });

  it('sends entries to a custom sink instead of the buffer', async () => {
    const sink = vi.fn();
    const logger = new AuditLogger({ sink });
    await logger.record('m', [], () => 'ok');
    expect(sink).toHaveBeenCalled();
    expect(logger.entries()).toEqual([]);
  });

  it('caps the in-memory buffer at maxEntries and clear() empties it', async () => {
    const logger = new AuditLogger({ maxEntries: 1 });
    await logger.record('a', [], () => 1);
    await logger.record('b', [], () => 2);
    expect(logger.entries()).toHaveLength(1);
    expect(logger.entries()[0]!.method).toBe('b');
    logger.clear();
    expect(logger.entries()).toEqual([]);
  });

  it('wrap() proxies method calls through record() and returns a Promise', async () => {
    const logger = new AuditLogger();
    const target = { greet: (name: string) => `hi ${name}`, value: 1 };
    const wrapped = logger.wrap(target);
    await expect(wrapped.greet('x')).resolves.toBe('hi x');
    expect(wrapped.value).toBe(1);
    expect(logger.entries()[0]!.method).toBe('greet');
  });
});
