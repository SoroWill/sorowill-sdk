import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcEndpointPool } from '../src/rpc';
import type { SoroWillRpcServer } from '../src/SoroWillClient';

describe('SDK retry strategies (#892)', () => {
  afterEach(() => vi.useRealTimers());

  it('retries a timed out operation according to max attempts and exponential delay', async () => {
    vi.useFakeTimers();
    const server = { getHealth: vi.fn().mockRejectedValue(new Error('request timeout')) } as unknown as SoroWillRpcServer;
    const pool = new RpcEndpointPool(
      ['https://retry.example'], server, 60_000, 10, 3, 5,
    );
    const result = pool.withFailover((rpc) => rpc.getHealth!());
    const assertion = expect(result).rejects.toThrow('request timeout');

    await vi.advanceTimersByTimeAsync(15);
    await assertion;
    expect(server.getHealth).toHaveBeenCalledTimes(3);
  });

  it('does not retry a non-timeout error on the same endpoint', async () => {
    const server = { getHealth: vi.fn().mockRejectedValue(new Error('invalid contract state')) } as unknown as SoroWillRpcServer;
    const pool = new RpcEndpointPool(['https://retry.example'], server, 60_000, 10, 5, 1);

    await expect(pool.withFailover((rpc) => rpc.getHealth!())).rejects.toThrow('invalid contract state');
    expect(server.getHealth).toHaveBeenCalledTimes(1);
  });
});
