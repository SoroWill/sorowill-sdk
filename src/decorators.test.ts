import { describe, expect, it, vi } from 'vitest';
import {
  applyMethodDecorators,
  DecoratorValidationError,
  getClassTags,
  logCalls,
  memoize,
  retryOnError,
  sealed,
  tagClass,
  validateParams,
} from './decorators';

describe('logCalls', () => {
  it('invokes onCall with the method name and args before calling through', () => {
    const onCall = vi.fn();
    function add(this: unknown, ...args: unknown[]) {
      const [a, b] = args as [number, number];
      return a + b;
    }
    const wrapped = applyMethodDecorators(add, logCalls(onCall));
    expect(wrapped(1, 2)).toBe(3);
    expect(onCall).toHaveBeenCalledWith('add', [1, 2]);
  });
});

describe('memoize', () => {
  it('caches by JSON-keyed args until the ttl expires', () => {
    let now = 0;
    let calls = 0;
    function compute(this: unknown, ...args: unknown[]) {
      calls += 1;
      return (args[0] as number) * 2;
    }
    const wrapped = applyMethodDecorators(compute, memoize(10, () => now));
    expect(wrapped(5)).toBe(10);
    expect(wrapped(5)).toBe(10);
    expect(calls).toBe(1);
    now = 11;
    expect(wrapped(5)).toBe(10);
    expect(calls).toBe(2);
  });

  it('handles bigint args in the cache key', () => {
    function identity(this: unknown, ...args: unknown[]) {
      return args[0] as bigint;
    }
    const wrapped = applyMethodDecorators(identity, memoize());
    expect(wrapped(5n)).toBe(5n);
    expect(wrapped(5n)).toBe(5n);
  });
});

describe('retryOnError', () => {
  it('retries until success within the attempt budget', async () => {
    let calls = 0;
    async function flaky() {
      calls += 1;
      if (calls < 2) throw new Error('fail');
      return 'ok';
    }
    const wrapped = applyMethodDecorators(flaky, retryOnError(3));
    await expect(wrapped()).resolves.toBe('ok');
    expect(calls).toBe(2);
  });

  it('throws the last error once attempts are exhausted', async () => {
    async function alwaysFails() {
      throw new Error('nope');
    }
    const wrapped = applyMethodDecorators(alwaysFails, retryOnError(2));
    await expect(wrapped()).rejects.toThrow('nope');
  });
});

describe('validateParams', () => {
  it('passes through valid args and skips null/undefined validators', () => {
    function fn(this: unknown, ...args: unknown[]) {
      const [a, b] = args as [number, string];
      return `${a}-${b}`;
    }
    const wrapped = applyMethodDecorators(fn, validateParams([(v) => (typeof v === 'number' ? true : 'bad'), null]));
    expect(wrapped(1, 'x')).toBe('1-x');
  });

  it('throws DecoratorValidationError for an invalid arg', () => {
    function fn(this: unknown, ...args: unknown[]) {
      return args[0];
    }
    const wrapped = applyMethodDecorators(
      fn,
      validateParams([(v) => (typeof v === 'number' ? true : 'must be a number')]),
    );
    expect(() => wrapped('x')).toThrow(DecoratorValidationError);
  });
});

describe('applyMethodDecorators', () => {
  it('applies decorators with the last one outermost', () => {
    const order: string[] = [];
    const tag = (name: string) => (method: (...a: unknown[]) => unknown) =>
      function (this: unknown, ...args: unknown[]) {
        order.push(name);
        return method.apply(this, args);
      };
    function base() {
      return 'done';
    }
    const wrapped = applyMethodDecorators(base, tag('first'), tag('second'));
    expect(wrapped()).toBe('done');
    expect(order).toEqual(['second', 'first']);
  });
});

describe('sealed / tagClass / getClassTags', () => {
  it('freezes the class and its prototype', () => {
    class Foo {}
    const result = sealed(Foo);
    expect(result).toBe(Foo);
    expect(Object.isFrozen(Foo)).toBe(true);
    expect(Object.isFrozen(Foo.prototype)).toBe(true);
  });

  it('attaches and merges metadata readable via getClassTags', () => {
    class Bar {}
    tagClass({ a: 1 })(Bar);
    tagClass({ b: 2 })(Bar);
    expect(getClassTags(Bar)).toEqual({ a: 1, b: 2 });

    class Untagged {}
    expect(getClassTags(Untagged)).toEqual({});
  });
});
