import { describe, it, expect } from 'vitest';
import { SoroWillClient } from './SoroWillClient';

/**
 * Strategy pattern support (#977)
 *
 * Verifies that a strategy can be selected at construction time,
 * switched at runtime, and that algorithm details stay encapsulated
 * behind the strategy interface.
 */
describe('SoroWillClient strategy pattern', () => {
  const strategyA = {
    name: 'strategy-a',
    execute: (input: unknown) => ({ strategy: 'strategy-a', input }),
  };

  const strategyB = {
    name: 'strategy-b',
    execute: (input: unknown) => ({ strategy: 'strategy-b', input }),
  };

  it('selects a strategy at construction time', () => {
    const client = new SoroWillClient({ strategy: strategyA });
    expect(client.getStrategy()).toBe(strategyA);
    expect(client.getStrategy().name).toBe('strategy-a');
  });

  it('switches strategies at runtime', () => {
    const client = new SoroWillClient({ strategy: strategyA });
    expect(client.getStrategy()).toBe(strategyA);

    client.setStrategy(strategyB);
    expect(client.getStrategy()).toBe(strategyB);
    expect(client.getStrategy().name).toBe('strategy-b');
  });

  it('encapsulates algorithm behavior behind the strategy interface', () => {
    const client = new SoroWillClient({ strategy: strategyA });
    const resultA = client.executeStrategy('payload');
    expect(resultA).toEqual({ strategy: 'strategy-a', input: 'payload' });

    client.setStrategy(strategyB);
    const resultB = client.executeStrategy('payload');
    expect(resultB).toEqual({ strategy: 'strategy-b', input: 'payload' });
  });

  it('rejects switching to an invalid strategy', () => {
    const client = new SoroWillClient({ strategy: strategyA });
    expect(() => client.setStrategy(undefined as never)).toThrow();
    expect(client.getStrategy()).toBe(strategyA);
  });
});

/**
 * SDK middleware support (#979)
 *
 * Verifies that registered middleware executes in order around SDK
 * operations, can handle requests and responses, and that errors
 * propagate through the chain without being swallowed.
 */
describe('SoroWillClient middleware support', () => {
  it('executes middleware in registration order', async () => {
    const order: string[] = [];
    const client = new SoroWillClient();

    client.use(async (ctx, next) => {
      order.push('first:before');
      const result = await next(ctx);
      order.push('first:after');
      return result;
    });
    client.use(async (ctx, next) => {
      order.push('second:before');
      const result = await next(ctx);
      order.push('second:after');
      return result;
    });

    await client.runMiddleware({ request: { method: 'GET', path: '/ping' } });

    expect(order).toEqual([
      'first:before',
      'second:before',
      'second:after',
      'first:after',
    ]);
  });

  it('supports request and response handling hooks', async () => {
    const client = new SoroWillClient();

    client.use(async (ctx, next) => {
      ctx.request.headers = { ...(ctx.request.headers ?? {}), 'x-trace': 'abc' };
      const response = await next(ctx);
      return { ...response, headers: { ...(response.headers ?? {}), 'x-handled': 'true' } };
    });

    const response = await client.runMiddleware({
      request: { method: 'POST', path: '/will', body: { amount: 10 } },
    });

    expect(response.headers?.['x-handled']).toBe('true');
  });

  it('propagates errors thrown by middleware', async () => {
    const client = new SoroWillClient();
    const seen: string[] = [];

    client.use(async (ctx, next) => {
      seen.push('outer');
      return next(ctx);
    });
    client.use(async () => {
      throw new Error('middleware boom');
    });

    await expect(
      client.runMiddleware({ request: { method: 'GET', path: '/fail' } }),
    ).rejects.toThrow('middleware boom');
    expect(seen).toEqual(['outer']);
  });
});
