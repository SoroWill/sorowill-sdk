import { describe, expect, it } from 'vitest';
import { DIContainer, DIError } from './container';

describe('DIContainer', () => {
  it('registers and resolves a singleton by default, building only once', () => {
    const container = new DIContainer();
    let builds = 0;
    container.register('svc', () => {
      builds += 1;
      return { id: builds };
    });
    const a = container.resolve<{ id: number }>('svc');
    const b = container.resolve<{ id: number }>('svc');
    expect(a).toBe(b);
    expect(builds).toBe(1);
  });

  it('builds a new instance on every resolve when singleton is false', () => {
    const container = new DIContainer();
    let builds = 0;
    container.register('svc', () => ({ id: ++builds }), { singleton: false });
    const a = container.resolve<{ id: number }>('svc');
    const b = container.resolve<{ id: number }>('svc');
    expect(a).not.toBe(b);
  });

  it('registerValue stores an already-built value', () => {
    const container = new DIContainer();
    container.registerValue('cfg', { env: 'test' });
    expect(container.resolve('cfg')).toEqual({ env: 'test' });
  });

  it('resolves dependencies through the container passed to the factory', () => {
    const container = new DIContainer();
    container.registerValue('a', 1);
    container.register('b', (c) => c.resolve<number>('a') + 1);
    expect(container.resolve('b')).toBe(2);
  });

  it('throws DIError for an unknown token', () => {
    const container = new DIContainer();
    expect(() => container.resolve('missing')).toThrow(DIError);
  });

  it('detects circular dependencies', () => {
    const container = new DIContainer();
    container.register('a', (c) => c.resolve('b'));
    container.register('b', (c) => c.resolve('a'));
    expect(() => container.resolve('a')).toThrow(/Circular dependency/);
  });

  it('a child container falls back to the parent for unknown tokens', () => {
    const parent = new DIContainer();
    parent.registerValue('shared', 'from-parent');
    const child = parent.createChild();
    expect(child.has('shared')).toBe(true);
    expect(child.resolve('shared')).toBe('from-parent');

    child.registerValue('own', 'from-child');
    expect(parent.has('own')).toBe(false);
  });
});
