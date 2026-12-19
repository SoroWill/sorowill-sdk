/**
 * Schema-based input validation (#847).
 *
 * Build a schema from small composable pieces, then call `.validate(value)` or
 * `.parse(value)`. Custom validators can be attached to any schema with
 * `.refine()`.
 *
 * ```ts
 * const createWill = schema.object({
 *   owner: schema.string().matches(/^G[A-Z2-7]{55}$/),
 *   periodDays: schema.number().integer().min(1),
 * });
 * createWill.parse(input); // throws SchemaValidationError on failure
 * ```
 */

export interface SchemaIssue {
  /** Dotted path to the offending value, `''` for the root. */
  path: string;
  message: string;
}

export type SchemaResult<T> = { ok: true; value: T } | { ok: false; issues: SchemaIssue[] };

export class SchemaValidationError extends Error {
  constructor(readonly issues: SchemaIssue[]) {
    super(
      `Validation failed: ${issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ')}`,
    );
    this.name = 'SchemaValidationError';
  }
}

export type CustomValidator<T> = (value: T) => true | string;

export abstract class Schema<T> {
  private readonly refinements: Array<(value: never) => true | string> = [];

  /** Type-specific checks. Return issues, or an empty array when valid. */
  protected abstract check(value: unknown, path: string): SchemaIssue[];

  /** Adds a custom validator, run after the built-in checks pass. */
  refine(validator: CustomValidator<T>): this {
    this.refinements.push(validator);
    return this;
  }

  validate(value: unknown, path = ''): SchemaResult<T> {
    const issues = this.check(value, path);
    if (issues.length === 0) {
      for (const refinement of this.refinements) {
        const outcome = (refinement as CustomValidator<T>)(value as T);
        if (outcome !== true) issues.push({ path, message: outcome });
      }
    }
    return issues.length === 0 ? { ok: true, value: value as T } : { ok: false, issues };
  }

  parse(value: unknown): T {
    const result = this.validate(value);
    if (!result.ok) throw new SchemaValidationError(result.issues);
    return result.value;
  }

  optional(): Schema<T | undefined> {
    return new OptionalSchema(this);
  }
}

class OptionalSchema<T> extends Schema<T | undefined> {
  constructor(private readonly inner: Schema<T>) {
    super();
  }
  protected check(value: unknown, path: string): SchemaIssue[] {
    if (value === undefined) return [];
    const result = this.inner.validate(value, path);
    return result.ok ? [] : result.issues;
  }
}

export class StringSchema extends Schema<string> {
  private min = 0;
  private max = Infinity;
  private pattern: RegExp | undefined;

  minLength(n: number): this {
    this.min = n;
    return this;
  }
  maxLength(n: number): this {
    this.max = n;
    return this;
  }
  matches(pattern: RegExp): this {
    this.pattern = pattern;
    return this;
  }
  protected check(value: unknown, path: string): SchemaIssue[] {
    if (typeof value !== 'string') return [{ path, message: 'expected a string' }];
    const issues: SchemaIssue[] = [];
    if (value.length < this.min) issues.push({ path, message: `must be at least ${this.min} characters` });
    if (value.length > this.max) issues.push({ path, message: `must be at most ${this.max} characters` });
    if (this.pattern && !this.pattern.test(value)) issues.push({ path, message: 'has an invalid format' });
    return issues;
  }
}

export class NumberSchema extends Schema<number> {
  private lo = -Infinity;
  private hi = Infinity;
  private whole = false;

  min(n: number): this {
    this.lo = n;
    return this;
  }
  max(n: number): this {
    this.hi = n;
    return this;
  }
  integer(): this {
    this.whole = true;
    return this;
  }
  protected check(value: unknown, path: string): SchemaIssue[] {
    if (typeof value !== 'number' || Number.isNaN(value)) return [{ path, message: 'expected a number' }];
    const issues: SchemaIssue[] = [];
    if (this.whole && !Number.isInteger(value)) issues.push({ path, message: 'must be an integer' });
    if (value < this.lo) issues.push({ path, message: `must be at least ${this.lo}` });
    if (value > this.hi) issues.push({ path, message: `must be at most ${this.hi}` });
    return issues;
  }
}

export class BooleanSchema extends Schema<boolean> {
  protected check(value: unknown, path: string): SchemaIssue[] {
    return typeof value === 'boolean' ? [] : [{ path, message: 'expected a boolean' }];
  }
}

export class ArraySchema<T> extends Schema<T[]> {
  private min = 0;
  private max = Infinity;
  constructor(private readonly item: Schema<T>) {
    super();
  }
  minItems(n: number): this {
    this.min = n;
    return this;
  }
  maxItems(n: number): this {
    this.max = n;
    return this;
  }
  protected check(value: unknown, path: string): SchemaIssue[] {
    if (!Array.isArray(value)) return [{ path, message: 'expected an array' }];
    const issues: SchemaIssue[] = [];
    if (value.length < this.min) issues.push({ path, message: `must have at least ${this.min} items` });
    if (value.length > this.max) issues.push({ path, message: `must have at most ${this.max} items` });
    value.forEach((entry: unknown, i) => {
      const result = this.item.validate(entry, path ? `${path}.${i}` : String(i));
      if (!result.ok) issues.push(...result.issues);
    });
    return issues;
  }
}

type Shape = Record<string, Schema<unknown>>;
type Infer<S extends Shape> = { [K in keyof S]: S[K] extends Schema<infer U> ? U : never };

export class ObjectSchema<S extends Shape> extends Schema<Infer<S>> {
  constructor(private readonly shape: S) {
    super();
  }
  protected check(value: unknown, path: string): SchemaIssue[] {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return [{ path, message: 'expected an object' }];
    }
    const record = value as Record<string, unknown>;
    const issues: SchemaIssue[] = [];
    for (const [key, schema] of Object.entries(this.shape)) {
      const result = schema.validate(record[key], path ? `${path}.${key}` : key);
      if (!result.ok) issues.push(...result.issues);
    }
    return issues;
  }
}

export const schema = {
  string: () => new StringSchema(),
  number: () => new NumberSchema(),
  boolean: () => new BooleanSchema(),
  array: <T>(item: Schema<T>) => new ArraySchema(item),
  object: <S extends Shape>(shape: S) => new ObjectSchema(shape),
};
