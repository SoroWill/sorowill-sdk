/**
 * Decorator pattern for behavior modification (#852).
 *
 * A {@link Component} is anything with an `execute(input)` method. A
 * {@link ComponentDecorator} wraps a component and returns another component
 * with the same interface, so decorators can be chained and composed freely.
 * Built-in decorators add retry, timeout and result post-processing.
 */

export interface Component<I, O> {
  execute(input: I): Promise<O>;
}

export type ComponentDecorator<I, O> = (inner: Component<I, O>) => Component<I, O>;

/** Wraps a plain function as a component. */
export function component<I, O>(fn: (input: I) => O | Promise<O>): Component<I, O> {
  return { execute: async (input) => fn(input) };
}

/** Applies decorators to `base`. The first decorator is the innermost. */
export function decorate<I, O>(
  base: Component<I, O>,
  ...decorators: ComponentDecorator<I, O>[]
): Component<I, O> {
  return decorators.reduce((inner, wrap) => wrap(inner), base);
}

/** Composes several decorators into one, keeping the same ordering as {@link decorate}. */
export function composeDecorators<I, O>(...decorators: ComponentDecorator<I, O>[]): ComponentDecorator<I, O> {
  return (inner) => decorate(inner, ...decorators);
}

/** Fluent chaining: `chain(base).with(a).with(b).build()`. */
export class DecoratorChain<I, O> {
  constructor(private readonly current: Component<I, O>) {}

  with(decorator: ComponentDecorator<I, O>): DecoratorChain<I, O> {
    return new DecoratorChain(decorator(this.current));
  }

  build(): Component<I, O> {
    return this.current;
  }
}

export function chain<I, O>(base: Component<I, O>): DecoratorChain<I, O> {
  return new DecoratorChain(base);
}

/** Retries a failing component up to `attempts` times in total. */
export function withRetryDecorator<I, O>(attempts = 3): ComponentDecorator<I, O> {
  return (inner) => ({
    async execute(input) {
      let lastError: unknown;
      for (let i = 0; i < attempts; i++) {
        try {
          return await inner.execute(input);
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError;
    },
  });
}

/** Rejects if the component takes longer than `ms` milliseconds. */
export function withTimeoutDecorator<I, O>(ms: number): ComponentDecorator<I, O> {
  return (inner) => ({
    execute(input) {
      return new Promise<O>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
        inner.execute(input).then(
          (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          (error: unknown) => {
            clearTimeout(timer);
            reject(error instanceof Error ? error : new Error(String(error)));
          },
        );
      });
    },
  });
}

/** Maps the result of the component. */
export function withResultMapper<I, O>(map: (output: O, input: I) => O): ComponentDecorator<I, O> {
  return (inner) => ({
    async execute(input) {
      return map(await inner.execute(input), input);
    },
  });
}
