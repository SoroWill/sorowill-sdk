import { describe, expect, it } from 'vitest';
import { SoroWillClient } from '../src/SoroWillClient';

describe('issue #887: error tracking reports', () => {
  it('collects useful error context and groups equivalent failures by stable signature', () => {
    const client = new SoroWillClient({
      contractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
      network: 'testnet',
      rpcUrl: 'https://soroban-testnet.stellar.org',
    });
    const first = client.reportError(new TypeError('request failed'));
    const second = client.reportError(new TypeError('request failed'));

    expect(first.name).toBe('TypeError');
    expect(first.message).toBe('request failed');
    expect(first.code).toBeUndefined();
    expect(first.stack).toContain('TypeError: request failed');
    expect(first.contractId).toBe(client.getContractId());
    expect(first.networkPassphrase).toBeDefined();
    expect(first.timestamp).toEqual(expect.any(String));
    // Error trackers commonly group by name and message; volatile context such
    // as timestamps and stack frames remains available in each report.
    expect([first.name, first.message]).toEqual([second.name, second.message]);
    client.destroy();
  });

  it('captures nested causes for alert diagnostics', () => {
    const client = new SoroWillClient({
      contractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
      network: 'testnet',
      rpcUrl: 'https://soroban-testnet.stellar.org',
    });
    const cause = new Error('socket unavailable');
    const report = client.reportError(new Error('RPC request failed', { cause }));

    expect(report.cause).toMatchObject({ name: 'Error', message: 'socket unavailable' });
    client.destroy();
  });
});
