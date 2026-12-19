/**
 * Decorators for SDK methods and classes (#846).
 *
 * Method and class decorators use the standard (TC39) decorator signatures, so
 * they work with `@decorator` syntax in TypeScript 5+ without
 * `experimentalDecorators`. The standard has no parameter decorators, so
 * parameter checks are expressed with {@link validateParams}, which takes one
 * validator per argument position. All decorators are plain functions and can
 * also be applied without syntax through {@link applyMethodDecorators}.
 */

type AnyFn = (this: unknown, ...args: unknown[]) => unknown;

/** A standard method decorator: receives the method, returns a replacement. */
export type SdkMethodDecorator = (method: AnyFn, context?: { name?: string | symbol }) => AnyFn;

/** A validator for one parameter: return `true`, or a message describing the problem. */
export type ParameterValidator = (value: unknown) => true | string;

export class DecoratorValidationError extends Error {
  constructor(
    message: string,
    readonly parameterIndex: number,
  ) {
    super(message);
    this.name = 'DecoratorValidationError';
  }
}

/** Calls `onCall(methodName, args)` before every invocation. */
export function logCalls(onCall: (method: string, args: unknown[]) => void): SdkMethodDecorator {
  return (method, context) =>
    function (this: unknown, ...args: unknown[]) {
      onCall(String(context?.name ?? method.name), args);
      return method.apply(this, args);
    };
}

/** Caches the result per call arguments (JSON-keyed) for `ttlMs` milliseconds. */
export function memoize(ttlMs = Infinity, now: () => number = Date.now): SdkMethodDecorator {
  return (method) => {
    const cache = new Map<string, { at: number; value: unknown }>();
    return function (this: unknown, ...args: unknown[]) {
      const key = JSON.stringify(args, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v));
      const hit = cache.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      const value = method.apply(this, args);
      cache.set(key, { at: now(), value });
      return value;
    };
  };
}

/** Retries a failing (sync-throwing or rejecting) method up to `attempts` times in total. */
export function retryOnError(attempts = 3): SdkMethodDecorator {
  return (method) =>
    async function (this: unknown, ...args: unknown[]) {
      let lastError: unknown;
      for (let i = 0; i < attempts; i++) {
        try {
          return await method.apply(this, args);
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError;
    };
}

/**
 * Parameter validation: `validators[i]` checks argument `i`. A `null`/`undefined`
 * entry skips that position.
 */
export function validateParams(
  validators: ReadonlyArray<ParameterValidator | null | undefined>,
): SdkMethodDecorator {
  return (method) =>
    function (this: unknown, ...args: unknown[]) {
      validators.forEach((validate, index) => {
        if (!validate) return;
        const outcome = validate(args[index]);
        if (outcome !== true) {
          throw new DecoratorValidationError(
            `Invalid argument ${index} for ${method.name || 'method'}: ${outcome}`,
            index,
          );
        }
      });
      return method.apply(this, args);
    };
}

/** Applies decorators to a function, last one outermost, without decorator syntax. */
export function applyMethodDecorators<F extends AnyFn>(
  method: F,
  ...decorators: SdkMethodDecorator[]
): F {
  return decorators.reduce<AnyFn>((fn, decorate) => decorate(fn, { name: method.name }), method) as F;
}

/** Class decorator: freezes the constructor and its prototype. */
export function sealed<T extends abstract new (...args: never[]) => object>(
  target: T,
  _context?: unknown,
): T {
  Object.freeze(target);
  Object.freeze(target.prototype);
  return target;
}

const CLASS_TAGS = new WeakMap<object, Record<string, unknown>>();

/** Class decorator: attaches metadata readable through {@link getClassTags}. */
export function tagClass(tags: Record<string, unknown>) {
  return <T extends abstract new (...args: never[]) => object>(target: T, _context?: unknown): T => {
    CLASS_TAGS.set(target, { ...(CLASS_TAGS.get(target) ?? {}), ...tags });
    return target;
  };
}

export function getClassTags(target: object): Record<string, unknown> {
  return { ...(CLASS_TAGS.get(target) ?? {}) };
}
