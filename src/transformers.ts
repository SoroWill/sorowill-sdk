/**
 * Data transformation between formats (#848).
 *
 * A {@link TransformerRegistry} maps `(from, to)` format pairs to functions.
 * Built-ins cover the conversions the SDK deals with most: stroop amounts,
 * Unix/ISO timestamps, and camelCase/snake_case object keys. Custom transforms
 * are added with `register()`.
 */

export type TransformFn<I = unknown, O = unknown> = (input: I) => O;

export class TransformError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransformError';
  }
}

const STROOPS_PER_UNIT = 10_000_000n;

/** `1.5` -> `15000000n`. Accepts up to 7 decimal places. */
export function decimalToStroops(value: string | number): bigint {
  const text = typeof value === 'number' ? value.toFixed(7) : value.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,7}))?$/.exec(text);
  if (!match) throw new TransformError(`Invalid decimal amount: ${text}`);
  const [, sign, whole = '0', frac = ''] = match;
  const stroops = BigInt(whole) * STROOPS_PER_UNIT + BigInt(frac.padEnd(7, '0'));
  return sign === '-' ? -stroops : stroops;
}

/** `15000000n` -> `'1.5'`. */
export function stroopsToDecimal(stroops: bigint | number | string): string {
  const value = BigInt(stroops);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / STROOPS_PER_UNIT;
  const frac = (abs % STROOPS_PER_UNIT).toString().padStart(7, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

const toSnake = (key: string): string => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const toCamel = (key: string): string => key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

/** Recursively renames object keys with `rename`. Arrays and plain objects are walked. */
export function mapKeys(value: unknown, rename: (key: string) => string): unknown {
  if (Array.isArray(value)) return value.map((v) => mapKeys(v, rename));
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[rename(k)] = mapKeys(v, rename);
    return out;
  }
  return value;
}

export class TransformerRegistry {
  private readonly transforms = new Map<string, TransformFn>();

  constructor(includeBuiltins = true) {
    if (!includeBuiltins) return;
    this.register('stroops', 'decimal', (v) => stroopsToDecimal(v as bigint | number | string));
    this.register('decimal', 'stroops', (v) => decimalToStroops(v as string | number));
    this.register('unix', 'iso', (v) => new Date(Number(v) * 1000).toISOString());
    this.register('iso', 'unix', (v) => {
      const ms = Date.parse(String(v));
      if (Number.isNaN(ms)) throw new TransformError(`Invalid ISO date: ${String(v)}`);
      return Math.floor(ms / 1000);
    });
    this.register('camel', 'snake', (v) => mapKeys(v, toSnake));
    this.register('snake', 'camel', (v) => mapKeys(v, toCamel));
    this.register('json', 'object', (v) => JSON.parse(String(v)) as unknown);
    this.register('object', 'json', (v) => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? x.toString() : x)));
  }

  /** Adds or replaces the transform for a format pair. */
  register<I, O>(from: string, to: string, fn: TransformFn<I, O>): this {
    this.transforms.set(`${from}->${to}`, fn as TransformFn);
    return this;
  }

  has(from: string, to: string): boolean {
    return from === to || this.transforms.has(`${from}->${to}`);
  }

  /** Lists registered `from->to` pairs. */
  formats(): string[] {
    return [...this.transforms.keys()];
  }

  convert<O = unknown>(from: string, to: string, input: unknown): O {
    if (from === to) return input as O;
    const fn = this.transforms.get(`${from}->${to}`);
    if (!fn) throw new TransformError(`No transform registered for ${from} -> ${to}`);
    return fn(input) as O;
  }

  /** Chains several pairs, e.g. `chain(['iso', 'unix'], 'x')`. */
  pipe(steps: ReadonlyArray<readonly [string, string]>, input: unknown): unknown {
    return steps.reduce((value, [from, to]) => this.convert(from, to, value), input);
  }
}
