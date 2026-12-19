/**
 * Service worker integration (#856).
 *
 * - **Service worker setup**: {@link generateServiceWorkerSource} returns the
 *   source of a ready-to-host worker script, and {@link registerServiceWorker}
 *   registers it from the page.
 * - **Offline support**: the generated worker precaches a list of URLs and
 *   serves `GET` requests network-first, falling back to the cache. RPC
 *   traffic is never cached: a stale ledger response would be wrong.
 * - **Sync support**: {@link OfflineQueue} holds operations the user performed
 *   offline and replays them when the browser is back online, and
 *   {@link requestBackgroundSync} asks for a Background Sync wake-up where the
 *   browser supports it.
 *
 * The worker script is generated rather than imported because a service worker
 * must be served as a separate file from the origin it controls.
 */

export interface ServiceWorkerSourceOptions {
  /** Cache name. Bump it to invalidate old caches. */
  cacheName?: string;
  /** URLs to cache on install. */
  precache?: string[];
  /** URL prefixes that are never cached (default: `/rpc`, `/soroban`). */
  bypassPrefixes?: string[];
  /** Background Sync tag the worker forwards to open pages. */
  syncTag?: string;
}

/** Source code of a service worker implementing offline caching and sync forwarding. */
export function generateServiceWorkerSource(options: ServiceWorkerSourceOptions = {}): string {
  const config = {
    cacheName: options.cacheName ?? 'sorowill-sdk-v1',
    precache: options.precache ?? [],
    bypass: options.bypassPrefixes ?? ['/rpc', '/soroban'],
    syncTag: options.syncTag ?? 'sorowill-sync',
  };
  // JSON-encode the configuration; `<` is escaped so the string is safe inside inline <script> too.
  const json = JSON.stringify(config).replace(/</g, '\\u003c');
  return `'use strict';
const CONFIG = ${json};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CONFIG.cacheName).then((cache) => cache.addAll(CONFIG.precache)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CONFIG.cacheName).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (CONFIG.bypass.some((prefix) => url.pathname.startsWith(prefix))) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CONFIG.cacheName).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((hit) => hit || Response.error())),
  );
});

self.addEventListener('sync', (event) => {
  if (event.tag !== CONFIG.syncTag) return;
  event.waitUntil(
    self.clients.matchAll().then((clients) => clients.forEach((client) => client.postMessage({ type: 'sync', tag: CONFIG.syncTag }))),
  );
});
`;
}

export interface ServiceWorkerContainerLike {
  register(scriptUrl: string, options?: { scope?: string }): Promise<ServiceWorkerRegistrationLike>;
}

export interface ServiceWorkerRegistrationLike {
  readonly scope?: string;
  sync?: { register(tag: string): Promise<void> };
}

export function isServiceWorkerSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

/** Registers the worker script at `scriptUrl`. Resolves to `undefined` when unsupported. */
export async function registerServiceWorker(
  scriptUrl: string,
  options: { scope?: string } = {},
  container: ServiceWorkerContainerLike | undefined = isServiceWorkerSupported() ? navigator.serviceWorker : undefined,
): Promise<ServiceWorkerRegistrationLike | undefined> {
  if (!container) return undefined;
  return container.register(scriptUrl, options);
}

/** Asks for a Background Sync event with `tag`. Returns `false` when the browser has no support. */
export async function requestBackgroundSync(registration: ServiceWorkerRegistrationLike | undefined, tag: string): Promise<boolean> {
  if (!registration?.sync) return false;
  await registration.sync.register(tag);
  return true;
}

export interface QueuedOperation<T = unknown> {
  id: number;
  payload: T;
  queuedAt: number;
}

/**
 * Operations queued while offline. `flush` replays them in order through
 * `handler` and stops at the first failure, keeping the failed operation and
 * everything after it queued.
 */
export class OfflineQueue<T = unknown> {
  private readonly items: QueuedOperation<T>[] = [];
  private nextId = 1;
  private flushing: Promise<number> | undefined;

  constructor(
    private readonly handler: (payload: T) => Promise<void>,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.items.length;
  }

  enqueue(payload: T): QueuedOperation<T> {
    const op = { id: this.nextId++, payload, queuedAt: this.now() };
    this.items.push(op);
    return op;
  }

  /** Replays the queue; resolves to the number of operations completed. */
  flush(): Promise<number> {
    if (this.flushing) return this.flushing;
    const run = async (): Promise<number> => {
      let done = 0;
      while (this.items.length > 0) {
        const op = this.items[0] as QueuedOperation<T>;
        await this.handler(op.payload);
        this.items.shift();
        done++;
      }
      return done;
    };
    this.flushing = run().finally(() => {
      this.flushing = undefined;
    });
    return this.flushing;
  }

  /** Flushes whenever the browser reports it is online again. Returns a function that stops listening. */
  flushWhenOnline(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = globalThis): () => void {
    const onOnline = (): void => {
      this.flush().catch(() => undefined);
    };
    target.addEventListener('online', onOnline);
    return () => target.removeEventListener('online', onOnline);
  }
}
