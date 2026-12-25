import { describe, expect, it, vi } from 'vitest';
import { SoroWillClient } from '../src/index';
import type { SoroWillRpcServer } from '../src/SoroWillClient';

const CONTRACT_ID = 'CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE';

function createRpcServer(getHealth: () => Promise<unknown>) {
  return {
    getHealth: vi.fn(getHealth),
    simulateTransaction: vi.fn(),
    getAccount: vi.fn(),
    prepareTransaction: vi.fn(),
    sendTransaction: vi.fn(),
    pollTransaction: vi.fn(),
    getContractWasmByContractId: vi.fn(),
  } as unknown as SoroWillRpcServer & { getHealth: ReturnType<typeof vi.fn> };
}

describe('issue #894 — SDK health checks and status reporting', () => {
  it('reports healthy only when the RPC status is healthy', async () => {
    const server = createRpcServer(async () => ({ status: 'healthy' }));
    const client = new SoroWillClient({ network: 'testnet', contractId: CONTRACT_ID, rpcServer: server });

    await expect(client.isHealthy()).resolves.toBe(true);
    expect(server.getHealth).toHaveBeenCalledOnce();
  });

  it('reports unhealthy statuses and rejected checks without throwing', async () => {
    const server = createRpcServer(async () => ({ status: 'degraded' }));
    const client = new SoroWillClient({ network: 'testnet', contractId: CONTRACT_ID, rpcServer: server });
    await expect(client.isHealthy()).resolves.toBe(false);

    server.getHealth.mockRejectedValueOnce(new Error('offline'));
    await expect(client.isHealthy()).resolves.toBe(false);
  });

  it('returns per endpoint status and latency for health reporting', async () => {
    const server = createRpcServer(async () => ({ status: 'healthy' }));
    const client = new SoroWillClient({ network: 'testnet', contractId: CONTRACT_ID, rpcServer: server });

    const result = await client.checkRpcHealth();
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ healthy: true });
    expect(result[0]!.latencyMs).toEqual(expect.any(Number));
  });
});
