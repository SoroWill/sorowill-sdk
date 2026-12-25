import { describe, expect, it } from 'vitest';
import { MiddlewareChain } from './middleware';

describe('MiddlewareChain', () => {
  it('runs request middleware, handler, and response middleware in order', async () => {
    const chain = new MiddlewareChain();
    chain.useRequest((req) => ({ ...req, meta: { ...req.meta, seen: true } }));
    chain.useResponse((res) => `${res as string}!`);
    const result = await chain.run('m', [1], (req) => {
      expect(req.meta.seen).toBe(true);
      return 'ok';
    });
    expect(result).toBe('ok!');
  });

  it('request middleware returning void keeps the previous request', async () => {
    const chain = new MiddlewareChain();
    chain.useRequest(() => {});
    const result = await chain.run('m', [1], (req) => req.args[0]);
    expect(result).toBe(1);
  });

  it('error middleware can recover from a thrown error', async () => {
    const chain = new MiddlewareChain();
    chain.useError((_err) => ({ recovered: 'fallback' }));
    const result = await chain.run('m', [], () => {
      throw new Error('boom');
    });
    expect(result).toBe('fallback');
  });

  it('rethrows when no error middleware recovers', async () => {
    const chain = new MiddlewareChain();
    chain.useError(() => undefined);
    await expect(
      chain.run('m', [], () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });

  it('remove deletes a registered middleware of any kind', async () => {
    const chain = new MiddlewareChain();
    const reqFn = (req: Parameters<Parameters<MiddlewareChain['useRequest']>[0]>[0]) => req;
    chain.useRequest(reqFn);
    expect(chain.remove(reqFn)).toBe(true);
    expect(chain.remove(reqFn)).toBe(false);

    const resFn = (res: unknown) => res;
    chain.useResponse(resFn);
    expect(chain.remove(resFn)).toBe(true);

    const errFn = () => undefined;
    chain.useError(errFn);
    expect(chain.remove(errFn)).toBe(true);
  });

  it('wrap proxies method calls through the chain and passes non-function props through', async () => {
    const chain = new MiddlewareChain();
    const calls: string[] = [];
    chain.useRequest((req) => {
      calls.push(req.method);
      return req;
    });
    const target = {
      value: 42,
      greet(name: string) {
        return `hi ${name}`;
      },
    };
    const wrapped = chain.wrap(target);
    expect(wrapped.value).toBe(42);
    await expect(wrapped.greet('x')).resolves.toBe('hi x');
    expect(calls).toEqual(['greet']);
  });
});
