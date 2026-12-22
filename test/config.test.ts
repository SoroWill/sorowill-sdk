import { describe, it, expect } from 'vitest';
import { DEFAULT_NETWORK, getDefaultContractId, resolveSoroWillConfig } from '../src/config';
import { DEFAULT_CONTRACT_IDS } from '../src/SoroWillClient';

describe('getDefaultContractId', () => {
  it('returns the default contract id for each network', () => {
    expect(getDefaultContractId('testnet')).toBe(DEFAULT_CONTRACT_IDS.testnet);
    expect(getDefaultContractId('mainnet')).toBe(DEFAULT_CONTRACT_IDS.mainnet);
  });
});

describe('resolveSoroWillConfig', () => {
  it('defaults to testnet with its default contract id and RPC URL', () => {
    const config = resolveSoroWillConfig();
    expect(config.network).toBe(DEFAULT_NETWORK);
    expect(config.contractId).toBe(DEFAULT_CONTRACT_IDS.testnet);
    expect(config.rpcUrl).toBe('https://rpc-testnet.stellar.org');
  });

  it('resolves defaults for an explicit network', () => {
    const config = resolveSoroWillConfig({ network: 'mainnet' });
    expect(config.network).toBe('mainnet');
    expect(config.contractId).toBe(DEFAULT_CONTRACT_IDS.mainnet);
    expect(config.rpcUrl).toBe('https://rpc-mainnet.stellar.org');
  });

  it('honours explicit overrides for contractId and rpcUrl', () => {
    const config = resolveSoroWillConfig({
      network: 'mainnet',
      contractId: 'CCUSTOM',
      rpcUrl: 'https://custom.example.com',
    });
    expect(config.contractId).toBe('CCUSTOM');
    expect(config.rpcUrl).toBe('https://custom.example.com');
  });

  it('resolves both explicitly selected supported networks with network-specific defaults', () => {
    for (const network of ['testnet', 'mainnet'] as const) {
      const config = resolveSoroWillConfig({ network });

      expect(config).toEqual({
        network,
        contractId: DEFAULT_CONTRACT_IDS[network],
        rpcUrl: `https://rpc-${network}.stellar.org`,
      });
    }
  });

  it('preserves caller supplied values when they are empty strings', () => {
    const config = resolveSoroWillConfig({ contractId: '', rpcUrl: '' });

    expect(config.contractId).toBe('');
    expect(config.rpcUrl).toBe('');
  });
});
