import { describe, it, expect, vi } from 'vitest';
import {
  WebhookManager,
  computeWebhookSignature,
  verifyWebhookSignature,
  InvalidWebhookUrlError,
  WebhookDeliveryError,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_ATTEMPT_HEADER,
  WEBHOOK_DELIVERY_ID_HEADER,
} from '../src/webhooks';
import type { WillEvent } from '../src/events';

const EVENT: WillEvent = { type: 'willCreated', willId: '1' };

function noopSleep(): () => Promise<void> {
  return () => Promise.resolve();
}

describe('computeWebhookSignature / verifyWebhookSignature', () => {
  it('computes a deterministic hex HMAC-SHA256 signature', async () => {
    const sig = await computeWebhookSignature('secret', 'body');
    expect(sig).toMatch(/^[0-9a-f]+$/);
    expect(sig).toBe(await computeWebhookSignature('secret', 'body'));
  });

  it('produces a different signature for a different secret or body', async () => {
    const sig1 = await computeWebhookSignature('secret', 'body');
    const sig2 = await computeWebhookSignature('other', 'body');
    const sig3 = await computeWebhookSignature('secret', 'other-body');
    expect(sig1).not.toBe(sig2);
    expect(sig1).not.toBe(sig3);
  });

  it('verifies a correctly signed payload', async () => {
    const sig = await computeWebhookSignature('secret', 'body');
    expect(await verifyWebhookSignature('secret', 'body', sig)).toBe(true);
  });

  it('rejects an incorrect signature', async () => {
    expect(await verifyWebhookSignature('secret', 'body', 'deadbeef')).toBe(false);
  });

  it('rejects a malformed (non-hex or odd-length) signature without throwing', async () => {
    expect(await verifyWebhookSignature('secret', 'body', 'not-hex!!')).toBe(false);
    expect(await verifyWebhookSignature('secret', 'body', 'abc')).toBe(false);
  });

  it('rejects a signature of the wrong length', async () => {
    expect(await verifyWebhookSignature('secret', 'body', 'ab')).toBe(false);
  });

  it('tolerates surrounding whitespace in the provided signature', async () => {
    const sig = await computeWebhookSignature('secret', 'body');
    expect(await verifyWebhookSignature('secret', 'body', `  ${sig}  `)).toBe(true);
  });
});

describe('WebhookManager registration', () => {
  it('registers a valid http(s) URL and returns a copy', () => {
    const manager = new WebhookManager();
    const reg = manager.register({ url: 'https://example.com/hook' });
    expect(reg.url).toBe('https://example.com/hook');
    expect(manager.list()).toHaveLength(1);
  });

  it('rejects an invalid URL', () => {
    const manager = new WebhookManager();
    expect(() => manager.register({ url: 'not-a-url' })).toThrow(InvalidWebhookUrlError);
    expect(() => manager.register({ url: 'ftp://example.com' })).toThrow(InvalidWebhookUrlError);
  });

  it('unregisters a known URL and reports unknown ones', () => {
    const manager = new WebhookManager();
    manager.register({ url: 'https://example.com/hook' });
    expect(manager.unregister('https://example.com/hook')).toBe(true);
    expect(manager.unregister('https://example.com/hook')).toBe(false);
  });

  it('clears all registrations', () => {
    const manager = new WebhookManager();
    manager.register({ url: 'https://example.com/a' });
    manager.register({ url: 'https://example.com/b' });
    manager.clear();
    expect(manager.list()).toHaveLength(0);
  });

  it('replaces a registration for the same URL', () => {
    const manager = new WebhookManager();
    manager.register({ url: 'https://example.com/hook', eventTypes: ['a'] });
    manager.register({ url: 'https://example.com/hook', eventTypes: ['b'] });
    expect(manager.list()).toHaveLength(1);
    expect(manager.list()[0]!.eventTypes).toEqual(['b']);
  });
});

describe('WebhookManager.deliver filtering', () => {
  it('delivers only to endpoints whose eventTypes include the event type', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep() });
    manager.register({ url: 'https://example.com/match', eventTypes: ['willCreated'] });
    manager.register({ url: 'https://example.com/no-match', eventTypes: ['willTriggered'] });

    const results = await manager.deliver(EVENT);
    expect(results).toHaveLength(1);
    expect(results[0]!.url).toBe('https://example.com/match');
  });

  it('delivers only to endpoints whose willIds include the event willId', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep() });
    manager.register({ url: 'https://example.com/match', willIds: ['1'] });
    manager.register({ url: 'https://example.com/no-match', willIds: ['2'] });

    const results = await manager.deliver(EVENT);
    expect(results).toHaveLength(1);
    expect(results[0]!.url).toBe('https://example.com/match');
  });

  it('delivers to every endpoint when no filters are set', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep() });
    manager.register({ url: 'https://example.com/a' });
    manager.register({ url: 'https://example.com/b' });

    const results = await manager.deliver(EVENT);
    expect(results).toHaveLength(2);
  });
});

describe('WebhookManager.deliverTo', () => {
  it('returns a successful result on the first 2xx response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep() });

    const result = await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(result.attempts).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('signs the request body when a secret is configured', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep() });

    await manager.deliverTo({ url: 'https://example.com/hook', secret: 'whsec' }, EVENT);
    const [, init] = fetchMock.mock.calls[0]!;
    const headers = init.headers as Record<string, string>;
    expect(headers[WEBHOOK_SIGNATURE_HEADER]).toMatch(/^[0-9a-f]+$/);
    expect(await verifyWebhookSignature('whsec', init.body as string, headers[WEBHOOK_SIGNATURE_HEADER]!)).toBe(
      true,
    );
  });

  it('does not sign the request when no secret is configured', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep() });

    await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    const [, init] = fetchMock.mock.calls[0]!;
    const headers = init.headers as Record<string, string>;
    expect(headers[WEBHOOK_SIGNATURE_HEADER]).toBeUndefined();
  });

  it('sets the attempt and delivery-id headers, stable across retries', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep(), maxAttempts: 3 });

    await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    const firstHeaders = fetchMock.mock.calls[0]![1].headers as Record<string, string>;
    const secondHeaders = fetchMock.mock.calls[1]![1].headers as Record<string, string>;
    expect(firstHeaders[WEBHOOK_ATTEMPT_HEADER]).toBe('1');
    expect(secondHeaders[WEBHOOK_ATTEMPT_HEADER]).toBe('2');
    expect(firstHeaders[WEBHOOK_DELIVERY_ID_HEADER]).toBe(secondHeaders[WEBHOOK_DELIVERY_ID_HEADER]);
  });

  it('retries on a non-2xx response and succeeds on a later attempt', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep(), maxAttempts: 3 });

    const result = await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries on a thrown network error', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce(
      new Response(null, { status: 200 }),
    );
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep(), maxAttempts: 3 });

    const result = await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after maxAttempts and reports the last status and error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep(), maxAttempts: 2 });

    const result = await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    expect(result.ok).toBe(false);
    expect(result.attempts).toBe(2);
    expect(result.status).toBe(500);
    expect(result.error).toBeInstanceOf(WebhookDeliveryError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports the thrown error when every attempt throws (no status received)', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('always fails'));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep(), maxAttempts: 2 });

    const result = await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    expect(result.ok).toBe(false);
    expect(result.status).toBeUndefined();
    expect((result.error as Error).message).toBe('always fails');
  });

  it('sleeps between attempts using the configured sleep function', async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep, maxAttempts: 3 });

    await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('does not sleep after the final attempt', async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep, maxAttempts: 1 });

    await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('throws when no fetch implementation is available', async () => {
    const manager = new WebhookManager({ sleep: noopSleep(), maxAttempts: 1 });
    const originalFetch = globalThis.fetch;
    // @ts-expect-error -- deliberately removing fetch to exercise the no-fetch branch.
    delete globalThis.fetch;
    try {
      await expect(manager.deliverTo({ url: 'https://example.com/hook' }, EVENT)).resolves.toMatchObject({
        ok: false,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('floors and clamps maxAttempts to at least 1', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
    const manager = new WebhookManager({ fetch: fetchMock, sleep: noopSleep(), maxAttempts: 0.4 });

    const result = await manager.deliverTo({ url: 'https://example.com/hook' }, EVENT);
    expect(result.attempts).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
