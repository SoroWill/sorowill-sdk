/**
 * SDK audit logging (#821).
 *
 * Wraps any object (typically a `SoroWillClient`) so that every method call
 * and its response — or error — is reported to an audit sink with timestamps.
 *
 * Verbosity controls how much is recorded:
 * - `off`      — nothing is recorded.
 * - `minimal`  — method name, status and duration only.
 * - `standard` — adds the argument count and the result type.
 * - `verbose`  — adds redacted arguments and the redacted result.
 *
 * Following the SDK's rules for sensitive data, Stellar keys and contract IDs
 * (strkeys) found in arguments/results are replaced with `[REDACTED]` before
 * they reach the sink, even in verbose mode.
 */

export type AuditVerbosity = 'off' | 'minimal' | 'standard' | 'verbose';

export interface AuditEntry {
  /** Monotonic sequence number, starting at 1. */
  seq: number;
  /** Method that was called. */
  method: string;
  /** ISO-8601 time the call started. */
  startedAt: string;
  /** ISO-8601 time the call settled (response or error). */
  finishedAt: string;
  /** Wall-clock duration in milliseconds. */
  durationMs: number;
  status: 'ok' | 'error';
  /** Present from `standard` upwards. */
  argCount?: number;
  /** Present from `standard` upwards: the `typeof` the result (or error name). */
  resultType?: string;
  /** Present in `verbose` only (redacted). */
  args?: unknown[];
  /** Present in `verbose` only (redacted). */
  result?: unknown;
  /** Present for failed calls from `standard` upwards (message is redacted). */
  error?: string;
}

export type AuditSink = (entry: AuditEntry) => void;

export interface AuditLoggerOptions {
  /** Where entries go. Defaults to an in-memory buffer readable via `entries()`. */
  sink?: AuditSink;
  verbosity?: AuditVerbosity;
  /** Clock override, mainly for deterministic output. */
  now?: () => number;
  /** Maximum entries kept in the in-memory buffer. Default 1000. */
  maxEntries?: number;
}

const STRKEY_PATTERN = /\b[GCSMTP][A-Z2-7]{55,68}\b/g;
const REDACTED = '[REDACTED]';

/** Replaces Stellar strkeys inside strings (recursively) with `[REDACTED]`. */
export function redactAuditValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.replace(STRKEY_PATTERN, REDACTED);
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 4) return '[Object]';
  if (Array.isArray(value)) return value.map((v) => redactAuditValue(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = redactAuditValue(v, depth + 1);
  }
  return out;
}

export class AuditLogger {
  private verbosity: AuditVerbosity;
  private readonly sink: AuditSink | undefined;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly buffer: AuditEntry[] = [];
  private seq = 0;

  constructor(options: AuditLoggerOptions = {}) {
    this.verbosity = options.verbosity ?? 'standard';
    this.sink = options.sink;
    this.now = options.now ?? (() => Date.now());
    this.maxEntries = options.maxEntries ?? 1000;
  }

  getVerbosity(): AuditVerbosity {
    return this.verbosity;
  }

  setVerbosity(verbosity: AuditVerbosity): void {
    this.verbosity = verbosity;
  }

  /** Entries held in the in-memory buffer (empty when a custom sink is used). */
  entries(): readonly AuditEntry[] {
    return this.buffer;
  }

  clear(): void {
    this.buffer.length = 0;
  }

  /** Runs `fn`, recording the call and its outcome. Errors are rethrown. */
  async record<T>(method: string, args: unknown[], fn: () => T | Promise<T>): Promise<T> {
    if (this.verbosity === 'off') return fn();
    const start = this.now();
    try {
      const result = await fn();
      this.emit(method, args, start, 'ok', result, undefined);
      return result;
    } catch (err) {
      this.emit(method, args, start, 'error', undefined, err);
      throw err;
    }
  }

  /**
   * Returns a proxy of `target` whose function properties are audited. Every
   * audited method returns a Promise, since responses are awaited.
   */
  wrap<T extends object>(target: T): T {
    return new Proxy(target, {
      get: (obj, prop, receiver) => {
        const value = Reflect.get(obj, prop, receiver) as unknown;
        if (typeof value !== 'function' || typeof prop === 'symbol') return value;
        return (...args: unknown[]) =>
          this.record(prop, args, () => (value as (...a: unknown[]) => unknown).apply(obj, args));
      },
    });
  }

  private emit(
    method: string,
    args: unknown[],
    start: number,
    status: 'ok' | 'error',
    result: unknown,
    error: unknown,
  ): void {
    const end = this.now();
    const entry: AuditEntry = {
      seq: ++this.seq,
      method,
      startedAt: new Date(start).toISOString(),
      finishedAt: new Date(end).toISOString(),
      durationMs: end - start,
      status,
    };
    if (this.verbosity !== 'minimal') {
      entry.argCount = args.length;
      if (status === 'ok') {
        entry.resultType = result === null ? 'null' : typeof result;
      } else {
        entry.resultType = error instanceof Error ? error.name : typeof error;
        entry.error = String(redactAuditValue(error instanceof Error ? error.message : String(error)));
      }
    }
    if (this.verbosity === 'verbose') {
      entry.args = redactAuditValue(args) as unknown[];
      if (status === 'ok') entry.result = redactAuditValue(result);
    }
    if (this.sink) {
      this.sink(entry);
      return;
    }
    this.buffer.push(entry);
    if (this.buffer.length > this.maxEntries) this.buffer.shift();
  }
}
