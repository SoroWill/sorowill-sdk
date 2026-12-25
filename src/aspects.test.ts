import { describe, expect, it, vi } from 'vitest';
import {
  PluginManager,
  StrategyContext,
  weaveAspects,
  type Aspect,
  type Plugin,
  type Strategy,
} from './aspects';

describe('StrategyContext', () => {
  it('runs the selected strategy and allows switching at runtime', () => {
    const double: Strategy<number, number> = { name: 'double', execute: (n) => n * 2 };
    const triple: Strategy<number, number> = { name: 'triple', execute: (n) => n * 3 };
    const ctx = new StrategyContext(double);
    expect(ctx.current).toBe('double');
    expect(ctx.execute(5)).toBe(10);
    ctx.setStrategy(triple);
    expect(ctx.current).toBe('triple');
    expect(ctx.execute(5)).toBe(15);
  });
});

describe('PluginManager', () => {
  function makePlugin(overrides: Partial<Plugin> = {}): Plugin {
    return { name: 'p1', ...overrides };
  }

  it('registers a plugin, runs initialize, and tracks state', async () => {
    const manager = new PluginManager();
    const initialize = vi.fn();
    await manager.register(makePlugin({ initialize }), { opt: 1 });
    expect(manager.getState('p1')).toBe('initialized');
    expect(manager.list()).toEqual(['p1']);
    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ config: { opt: 1 } }));
  });

  it('rejects registering the same plugin name twice', async () => {
    const manager = new PluginManager();
    await manager.register(makePlugin());
    await expect(manager.register(makePlugin())).rejects.toThrow(/already registered/);
  });

  it('activate/deactivate drive the lifecycle and are idempotent', async () => {
    const manager = new PluginManager();
    const activate = vi.fn();
    const deactivate = vi.fn();
    await manager.register(makePlugin({ activate, deactivate }));
    await manager.activate('p1');
    expect(manager.getState('p1')).toBe('active');
    await manager.activate('p1');
    expect(activate).toHaveBeenCalledTimes(1);

    await manager.deactivate('p1');
    expect(manager.getState('p1')).toBe('inactive');
    await manager.deactivate('p1');
    expect(deactivate).toHaveBeenCalledTimes(1);
  });

  it('dispose deactivates an active plugin, runs dispose, and removes it', async () => {
    const manager = new PluginManager();
    const dispose = vi.fn();
    await manager.register(makePlugin({ dispose }));
    await manager.activate('p1');
    await manager.dispose('p1');
    expect(dispose).toHaveBeenCalled();
    expect(manager.getState('p1')).toBeUndefined();
    // The record is removed on dispose, so a second dispose() has nothing to find.
    await expect(manager.dispose('p1')).rejects.toThrow(/not registered/);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('throws for unknown plugins and disposed-plugin activation', async () => {
    const manager = new PluginManager();
    await expect(manager.activate('nope')).rejects.toThrow(/not registered/);

    await manager.register(makePlugin());
    await manager.dispose('p1');
    await manager.register(makePlugin());
    const record = manager as unknown as { records: Map<string, { state: string }> };
    record.records.get('p1')!.state = 'disposed';
    await expect(manager.activate('p1')).rejects.toThrow(/has been disposed/);
  });

  it('plugin communication API sends, subscribes, and unsubscribes', async () => {
    const manager = new PluginManager();
    let captured: unknown;
    const handler = vi.fn((payload: unknown) => {
      captured = payload;
    });
    await manager.register(makePlugin({ name: 'listener', initialize: (ctx) => { ctx.api.on('topic', handler); } }));
    await manager.register(makePlugin({ name: 'sender', initialize: (ctx) => ctx.api.send('topic', 'hello') }));
    expect(handler).toHaveBeenCalledWith('hello', 'sender');
    expect(captured).toBe('hello');
  });

  it('once() delivers a single message then unsubscribes', () => {
    const manager = new PluginManager();
    const handler = vi.fn();
    const api = (manager as unknown as { createApi(name: string): { once: PluginManager['on'] } }).createApi('x');
    api.once('t', handler);
    manager.emit('t', 1);
    manager.emit('t', 2);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(1, 'sdk');
  });

  it('emit is a no-op for a topic with no listeners, and on() unsubscribe works', () => {
    const manager = new PluginManager();
    expect(() => manager.emit('nobody-listening', 1)).not.toThrow();
    const handler = vi.fn();
    const off = manager.on('t', handler);
    off();
    manager.emit('t', 1);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('weaveAspects', () => {
  it('runs before/after advice around a successful synchronous call', () => {
    const calls: string[] = [];
    const aspect: Aspect = {
      name: 'log',
      before: () => calls.push('before'),
      after: (_jp, result) => {
        calls.push('after');
        return `${result as string}!`;
      },
    };
    const target = { greet: (name: string) => `hi ${name}` };
    const woven = weaveAspects(target, [aspect]);
    expect(woven.greet('x')).toBe('hi x!');
    expect(calls).toEqual(['before', 'after']);
  });

  it('runs afterThrowing when the method throws synchronously, and rethrows', () => {
    const calls: string[] = [];
    const aspect: Aspect = { name: 'log', afterThrowing: () => calls.push('caught') };
    const target = {
      fail() {
        throw new Error('boom');
      },
    };
    const woven = weaveAspects(target, [aspect]);
    expect(() => woven.fail()).toThrow('boom');
    expect(calls).toEqual(['caught']);
  });

  it('awaits a promise result, applying after/afterThrowing asynchronously', async () => {
    const aspect: Aspect = { name: 'log', after: (_jp, result) => `${result as string}!` };
    const target = { greet: async (name: string) => `hi ${name}` };
    const woven = weaveAspects(target, [aspect]);
    await expect(woven.greet('x')).resolves.toBe('hi x!');

    const failing = { fail: async () => Promise.reject(new Error('async boom')) };
    const wovenFailing = weaveAspects(failing, [{ name: 'noop' }]);
    await expect(wovenFailing.fail()).rejects.toThrow('async boom');
  });

  it('applies multiple aspects in registration order for before, reverse for after', () => {
    const order: string[] = [];
    const a: Aspect = { name: 'a', before: () => order.push('a-before'), after: (_jp, r) => (order.push('a-after'), r) };
    const b: Aspect = { name: 'b', before: () => order.push('b-before'), after: (_jp, r) => (order.push('b-after'), r) };
    const target = { run: () => 'ok' };
    const woven = weaveAspects(target, [a, b]);
    woven.run();
    expect(order).toEqual(['a-before', 'b-before', 'b-after', 'a-after']);
  });

  it('respects string, RegExp, and function pointcuts, and passes through non-functions', () => {
    const calls: string[] = [];
    const aspects: Aspect[] = [
      { name: 'string', pointcut: 'a', before: () => calls.push('string') },
      { name: 'regex', pointcut: /^b/, before: () => calls.push('regex') },
      { name: 'fn', pointcut: (m) => m === 'c', before: () => calls.push('fn') },
    ];
    const target = { a: () => 1, b: () => 2, c: () => 3, value: 42 };
    const woven = weaveAspects(target, aspects);
    woven.a();
    woven.b();
    woven.c();
    expect(calls).toEqual(['string', 'regex', 'fn']);
    expect(woven.value).toBe(42);
  });

  it('returns the method unwrapped when no aspect matches', () => {
    const target = { noop: () => 'x' };
    const woven = weaveAspects(target, [{ name: 'never', pointcut: 'other' }]);
    expect(woven.noop()).toBe('x');
  });
});
