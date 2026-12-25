import { describe, expect, it } from 'vitest';
import { ChainRegistry, InteropClient, InteropError, parseWrappedAssetId, wrappedAssetId, type BridgeProvider } from './interop';

function makeProvider(id: string, overrides: Partial<BridgeProvider> = {}): BridgeProvider {
  return {
    id,
    supports: () => true,
    quote: async () => ({ providerId: id, fee: 1n, receiveAmount: 99n }),
    transfer: async () => ({ providerId: id, transferId: 't1' }),
    status: async () => 'pending',
    ...overrides,
  };
}

describe('ChainRegistry', () => {
  it('registers and looks up chains', () => {
    const registry = new ChainRegistry();
    const chain = { id: 'stellar:testnet', name: 'Stellar Testnet', nativeSymbol: 'XLM' };
    registry.register(chain);
    expect(registry.get('stellar:testnet')).toEqual(chain);
    expect(registry.has('stellar:testnet')).toBe(true);
    expect(registry.has('nope')).toBe(false);
    expect(registry.list()).toEqual([chain]);
  });
});

describe('wrappedAssetId / parseWrappedAssetId', () => {
  it('builds and parses a wrapped asset id', () => {
    const id = wrappedAssetId('stellar', 'USDC', 'eip155:1');
    expect(id).toBe('wrapped:stellar:USDC@eip155:1');
    expect(parseWrappedAssetId(id)).toEqual({ originChain: 'stellar', asset: 'USDC', hostChain: 'eip155:1' });
  });

  it('returns undefined for malformed ids', () => {
    expect(parseWrappedAssetId('notwrapped:a:b@c')).toBeUndefined();
    expect(parseWrappedAssetId('wrapped:onlyone@c')).toBeUndefined();
    expect(parseWrappedAssetId('wrapped::@')).toBeUndefined();
  });
});

describe('InteropClient', () => {
  function setup() {
    const chains = new ChainRegistry();
    chains.register({ id: 'a', name: 'A', nativeSymbol: 'A' });
    chains.register({ id: 'b', name: 'B', nativeSymbol: 'B' });
    return new InteropClient(chains);
  }

  const request = { fromChain: 'a', toChain: 'b', asset: 'X', amount: 10n, recipient: 'r' };

  it('validates unknown chains, same-chain transfers, and non-positive amounts', async () => {
    const client = setup();
    await expect(client.quote({ ...request, fromChain: 'nope' })).rejects.toThrow(InteropError);
    await expect(client.quote({ ...request, toChain: 'nope' })).rejects.toThrow(InteropError);
    await expect(client.quote({ ...request, toChain: 'a' })).rejects.toThrow(InteropError);
    await expect(client.quote({ ...request, amount: 0n })).rejects.toThrow(InteropError);
  });

  it('throws when no provider supports the route', async () => {
    const client = setup();
    await expect(client.quote(request)).rejects.toThrow(/No bridge supports/);
  });

  it('quotes capable providers cheapest-first', async () => {
    const client = setup();
    client.addProvider(makeProvider('expensive', { quote: async () => ({ providerId: 'expensive', fee: 10n, receiveAmount: 1n }) }));
    client.addProvider(makeProvider('cheap', { quote: async () => ({ providerId: 'cheap', fee: 1n, receiveAmount: 9n }) }));
    client.addProvider(makeProvider('unsupported', { supports: () => false }));
    const quotes = await client.quote(request);
    expect(quotes.map((q) => q.providerId)).toEqual(['cheap', 'expensive']);
    expect(client.providersFor(request).map((p) => p.id)).toEqual(['expensive', 'cheap']);
  });

  it('transfers via the cheapest provider by default, or an explicit providerId', async () => {
    const client = setup();
    client.addProvider(makeProvider('cheap', { quote: async () => ({ providerId: 'cheap', fee: 1n, receiveAmount: 9n }) }));
    client.addProvider(makeProvider('other', { quote: async () => ({ providerId: 'other', fee: 5n, receiveAmount: 5n }) }));
    const receipt = await client.transfer(request);
    expect(receipt.providerId).toBe('cheap');
    const explicit = await client.transfer(request, 'other');
    expect(explicit.providerId).toBe('other');
  });

  it('transfer throws when the resolved provider cannot handle the route', async () => {
    const client = setup();
    client.addProvider(makeProvider('p1'));
    await expect(client.transfer(request, 'unknown')).rejects.toThrow(InteropError);
  });

  it('status delegates to the owning provider and rejects for unknown providers', async () => {
    const client = setup();
    client.addProvider(makeProvider('p1', { status: async () => 'completed' }));
    await expect(client.status({ providerId: 'p1', transferId: 't1' })).resolves.toBe('completed');
    await expect(client.status({ providerId: 'nope', transferId: 't1' })).rejects.toThrow(InteropError);
  });
});
