/**
 * Aspect-oriented programming for cross-cutting concerns (#851).
 *
 * An {@link Aspect} declares advice (`before`, `after`, `afterThrowing`) and an
 * optional pointcut selecting which methods it applies to. {@link weaveAspects}
 * returns a proxy of the target in which every matching method call runs the
 * advice of all matching aspects. Multiple aspects are supported: `before`
 * advice runs in registration order, `after`/`afterThrowing` in reverse
 * (innermost first), like nested wrappers.
 */

export interface JoinPoint {
  /** Name of the method being called. */
  method: string;
  args: unknown[];
  target: object;
}

export interface Aspect {
  name: string;
  /** Which methods this aspect applies to. Default: all. */
  pointcut?: string | RegExp | ((method: string) => boolean);
  before?(jp: JoinPoint): void;
  /** Receives the result; may return a replacement result. */
  after?(jp: JoinPoint, result: unknown): unknown;
  afterThrowing?(jp: JoinPoint, error: unknown): void;
}

function matches(aspect: Aspect, method: string): boolean {
  const p = aspect.pointcut;
  if (p === undefined) return true;
  if (typeof p === 'string') return p === method;
  if (p instanceof RegExp) return p.test(method);
  return p(method);
}

const isThenable = (v: unknown): v is PromiseLike<unknown> =>
  v !== null && (typeof v === 'object' || typeof v === 'function') && typeof (v as { then?: unknown }).then === 'function';

/** Returns a proxy of `target` with `aspects` woven into its methods. */
export function weaveAspects<T extends object>(target: T, aspects: readonly Aspect[]): T {
  return new Proxy(target, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver) as unknown;
      if (typeof value !== 'function' || typeof prop === 'symbol') return value;
      const applicable = aspects.filter((a) => matches(a, prop));
      if (applicable.length === 0) return value;
      return function (...args: unknown[]) {
        const jp: JoinPoint = { method: prop, args, target: obj };
        for (const a of applicable) a.before?.(jp);
        const reversed = [...applicable].reverse();
        const onSuccess = (result: unknown): unknown => {
          let out = result;
          for (const a of reversed) if (a.after) out = a.after(jp, out);
          return out;
        };
        const onError = (error: unknown): never => {
          for (const a of reversed) a.afterThrowing?.(jp, error);
          throw error;
        };
        let result: unknown;
        try {
          result = (value as (...a: unknown[]) => unknown).apply(obj, args);
        } catch (error) {
          return onError(error);
        }
        return isThenable(result) ? Promise.resolve(result).then(onSuccess, onError) : onSuccess(result);
      };
    },
  });
}
