import { describe, expect, it, vi } from 'vitest';
import { RpcEndpointPool } from '../src/rpc';
import type { SoroWillRpcServer } from '../src/SoroWillClient';

describe('SDK fallback mechanisms (#891)', () => {
  it('chains across degraded endpoints and succeeds on the first healthy fallback', async () => {
    const pool = new RpcEndpointPool(
      ['https://fallback-primary.example', 'https://fallback-secondary.example', 'https://fallback-tertiary.example'],
      {} as SoroWillRpcServer,
      60_000,
      0,
      1,
    );
    const calls: string[] = [];
    const operation = vi.fn(async (_server: SoroWillRpcServer, url: string) => {
      calls.push(url);
      if (!url.endsWith('tertiary.example')) throw new Error('fetch failed');
      return 'degraded-but-available';
    });

    await expect(pool.withFailover(operation)).resolves.toBe('degraded-but-available');
    expect(calls).toEqual([
      'https://fallback-primary.example',
      'https://fallback-secondary.example',
      'https://fallback-tertiary.example',
    ]);
  });

  it('surfaces the final endpoint failure when every fallback is unavailable', async () => {
    const pool = new RpcEndpointPool(
      ['https://fallback-primary.example', 'https://fallback-secondary.example'],
      {} as SoroWillRpcServer,
      60_000,
      0,
      1,
    );
    const operation = vi.fn(async (_server: SoroWillRpcServer, url: string) => {
      throw new Error(`fetch failed at ${url}`);
    });

    await expect(pool.withFailover(operation)).rejects.toThrow('fetch failed at https://fallback-secondary.example');
    expect(operation).toHaveBeenCalledTimes(2);
  });
});
