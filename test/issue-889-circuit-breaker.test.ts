import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcEndpointPool } from '../src/rpc';
import type { SoroWillRpcServer } from '../src/SoroWillClient';

const PRIMARY = 'https://primary.example';
const BACKUP = 'https://backup.example';

describe('issue #889: RPC circuit breaker', () => {
  afterEach(() => vi.useRealTimers());

  it('opens after the configured failures, routes around the endpoint, and recovers after cooldown', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const pool = new RpcEndpointPool(
      [PRIMARY, BACKUP], {} as SoroWillRpcServer, 60_000, 0, 1, 1, 1, 8_000,
      { threshold: 2, cooldownMs: 1_000 },
    );
    const attempts: string[] = [];
    const operation = async (_server: SoroWillRpcServer, url: string): Promise<string> => {
      attempts.push(url);
      if (url === PRIMARY) throw new Error('fetch failed');
      return 'ok';
    };

    await expect(pool.withFailover(operation)).resolves.toBe('ok');
    vi.setSystemTime(Date.now() + 2_000);
    await expect(pool.withFailover(operation)).resolves.toBe('ok');
    expect(pool.getEndpointFailureCount(0)).toBe(2);
    expect(pool.isCircuitOpen(0)).toBe(true);

    attempts.length = 0;
    await expect(pool.withFailover(operation)).resolves.toBe('ok');
    expect(attempts).toEqual([BACKUP]);

    vi.setSystemTime(Date.now() + 1_001);
    attempts.length = 0;
    await expect(pool.withFailover(operation)).resolves.toBe('ok');
    expect(attempts[0]).toBe(PRIMARY);
    expect(pool.getEndpointFailureCount(0)).toBe(1);
  });
});
