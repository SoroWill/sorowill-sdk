import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcEndpointPool } from '../src/rpc';
import type { SoroWillRpcServer } from '../src/SoroWillClient';

const urls = ['https://timeout-primary.example', 'https://timeout-backup.example'];
const never = () => new Promise<never>(() => undefined);

describe('SDK timeout management (#893)', () => {
  afterEach(() => vi.useRealTimers());

  it('applies the configured timeout to each endpoint and cascades to a healthy backup', async () => {
    vi.useFakeTimers();
    const server = { getHealth: vi.fn().mockImplementationOnce(never).mockResolvedValue({ status: 'healthy' }) } as unknown as SoroWillRpcServer;
    const pool = new RpcEndpointPool(urls, server, 60_000, 25, 1);

    const result = pool.withFailover((rpc) => rpc.getHealth!());
    await vi.advanceTimersByTimeAsync(25);
    await expect(result).resolves.toEqual({ status: 'healthy' });
    expect(server.getHealth).toHaveBeenCalledTimes(2);
  });

  it('honors the per-operation RPC timeout instead of allowing a hung call to complete', async () => {
    vi.useFakeTimers();
    const server = { getHealth: vi.fn(never) } as unknown as SoroWillRpcServer;
    const pool = new RpcEndpointPool([urls[0]!], server, 60_000, 40, 1);

    const result = pool.withFailover((rpc) => rpc.getHealth!());
    const assertion = expect(result).rejects.toThrow(/timed out/i);
    await vi.advanceTimersByTimeAsync(40);
    await assertion;
    expect(server.getHealth).toHaveBeenCalledTimes(1);
  });
});
