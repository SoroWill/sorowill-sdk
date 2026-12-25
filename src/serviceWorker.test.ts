import { describe, expect, it, vi } from 'vitest';
import {
  generateServiceWorkerSource,
  isServiceWorkerSupported,
  OfflineQueue,
  registerServiceWorker,
  requestBackgroundSync,
  type ServiceWorkerContainerLike,
  type ServiceWorkerRegistrationLike,
} from './serviceWorker';

describe('generateServiceWorkerSource', () => {
  it('embeds config defaults and escapes "<" for inline-script safety', () => {
    const src = generateServiceWorkerSource();
    expect(src).toContain('sorowill-sdk-v1');
    expect(src).toContain('sorowill-sync');
    expect(src).toContain('/rpc');

    const custom = generateServiceWorkerSource({ precache: ['</script>'] });
    expect(custom).toContain('\\u003c/script>');
    expect(custom).not.toContain('<script>');
  });
});

describe('isServiceWorkerSupported', () => {
  it('reflects whether navigator.serviceWorker is present', () => {
    expect(typeof isServiceWorkerSupported()).toBe('boolean');
  });
});

describe('registerServiceWorker', () => {
  it('returns undefined when no container is supplied', async () => {
    await expect(registerServiceWorker('sw.js', {}, undefined)).resolves.toBeUndefined();
  });

  it('delegates to the supplied container', async () => {
    const registration: ServiceWorkerRegistrationLike = { scope: '/' };
    const container: ServiceWorkerContainerLike = { register: vi.fn().mockResolvedValue(registration) };
    const result = await registerServiceWorker('sw.js', { scope: '/app' }, container);
    expect(result).toBe(registration);
    expect(container.register).toHaveBeenCalledWith('sw.js', { scope: '/app' });
  });
});

describe('requestBackgroundSync', () => {
  it('returns false when sync is unsupported', async () => {
    await expect(requestBackgroundSync(undefined, 'tag')).resolves.toBe(false);
    await expect(requestBackgroundSync({}, 'tag')).resolves.toBe(false);
  });

  it('registers the sync tag when supported', async () => {
    const register = vi.fn().mockResolvedValue(undefined);
    await expect(requestBackgroundSync({ sync: { register } }, 'tag')).resolves.toBe(true);
    expect(register).toHaveBeenCalledWith('tag');
  });
});

describe('OfflineQueue', () => {
  it('enqueues operations and flushes them in order through the handler', async () => {
    const processed: number[] = [];
    const queue = new OfflineQueue<number>(async (payload) => {
      processed.push(payload);
    });
    queue.enqueue(1);
    queue.enqueue(2);
    expect(queue.size).toBe(2);
    await expect(queue.flush()).resolves.toBe(2);
    expect(processed).toEqual([1, 2]);
    expect(queue.size).toBe(0);
  });

  it('stops at the first failure, leaving it and the rest queued', async () => {
    const queue = new OfflineQueue<number>(async (payload) => {
      if (payload === 2) throw new Error('fail');
    });
    queue.enqueue(1);
    queue.enqueue(2);
    queue.enqueue(3);
    await expect(queue.flush()).rejects.toThrow('fail');
    expect(queue.size).toBe(2);
  });

  it('dedupes concurrent flush calls into the same in-flight promise', async () => {
    let resolveHandler!: () => void;
    const queue = new OfflineQueue<number>(
      () =>
        new Promise((resolve) => {
          resolveHandler = resolve;
        }),
    );
    queue.enqueue(1);
    const p1 = queue.flush();
    const p2 = queue.flush();
    resolveHandler();
    await expect(p1).resolves.toBe(1);
    await expect(p2).resolves.toBe(1);
  });

  it('flushWhenOnline listens for the online event and stops on request', () => {
    const listeners = new Map<string, EventListener>();
    const target = {
      addEventListener: vi.fn((type: string, fn: EventListener) => listeners.set(type, fn)),
      removeEventListener: vi.fn((type: string) => listeners.delete(type)),
    };
    const queue = new OfflineQueue<number>(async () => undefined);
    const stop = queue.flushWhenOnline(target as unknown as EventTarget);
    expect(target.addEventListener).toHaveBeenCalledWith('online', expect.any(Function));
    queue.enqueue(1);
    listeners.get('online')?.(new Event('online'));
    stop();
    expect(target.removeEventListener).toHaveBeenCalledWith('online', expect.any(Function));
  });
});
