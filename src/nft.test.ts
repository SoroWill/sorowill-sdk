import { describe, expect, it } from 'vitest';
import { InMemoryNftBackend, NftClient, NftError, validateNftMetadata } from './nft';

describe('validateNftMetadata', () => {
  it('accepts valid metadata', () => {
    expect(validateNftMetadata({ name: 'x', image: 'https://a.com/b.png', attributes: [{ trait_type: 't', value: 1 }] })).toEqual([]);
  });

  it('flags a non-object', () => {
    expect(validateNftMetadata(null)).toEqual(['metadata must be an object']);
  });

  it('flags missing/blank name, bad description, bad image, and bad attributes', () => {
    expect(validateNftMetadata({ name: '  ', description: 1, image: 'ftp://x' })).toEqual(
      expect.arrayContaining(['name is required', 'description must be a string', 'image must be an https:, ipfs: or data:image/ URI']),
    );
    expect(validateNftMetadata({ name: 'x', image: 'ipfs://y', attributes: 'nope' })).toContain('attributes must be an array');
    expect(validateNftMetadata({ name: 'x', image: 'data:image/png', attributes: [{}] })).toEqual(
      expect.arrayContaining([expect.stringContaining('attributes[0]')]),
    );
  });
});

describe('NftClient + InMemoryNftBackend', () => {
  function setup() {
    return new NftClient(new InMemoryNftBackend());
  }

  it('mints with valid metadata and rejects invalid metadata', async () => {
    const client = setup();
    const nft = await client.mint('alice', { name: 'Art', image: 'https://x.com/a.png' });
    expect(nft.owner).toBe('alice');
    expect(nft.tokenId).toBe('1');
    await expect(client.mint('alice', { name: '', image: 'https://x.com/a.png' })).rejects.toThrow(NftError);
  });

  it('transfers between owners and rejects self-transfer or non-owner transfer', async () => {
    const client = setup();
    const nft = await client.mint('alice', { name: 'Art', image: 'https://x.com/a.png' });
    await expect(client.transfer(nft.tokenId, 'alice', 'alice')).rejects.toThrow(NftError);
    await client.transfer(nft.tokenId, 'alice', 'bob');
    const updated = await client.getMetadata(nft.tokenId);
    expect(updated?.owner).toBe('bob');
    await expect(client.transfer(nft.tokenId, 'alice', 'carol')).rejects.toThrow(NftError);
  });

  it('getMetadata returns undefined for unknown tokens', async () => {
    const client = setup();
    await expect(client.getMetadata('999')).resolves.toBeUndefined();
  });

  it('lists, buys, and cancels listings, validating price and ownership', async () => {
    const client = setup();
    const nft = await client.mint('alice', { name: 'Art', image: 'https://x.com/a.png' });
    await expect(client.list(nft.tokenId, 'alice', 0n)).rejects.toThrow(NftError);
    await client.list(nft.tokenId, 'alice', 100n);
    expect(await client.listings()).toEqual([{ tokenId: nft.tokenId, seller: 'alice', price: 100n }]);

    await expect(client.buy(nft.tokenId, 'alice')).rejects.toThrow(NftError);
    const { nft: bought } = await client.buy(nft.tokenId, 'bob');
    expect(bought.owner).toBe('bob');
    expect(await client.listings()).toEqual([]);

    await client.list(nft.tokenId, 'bob', 50n);
    await expect(client.cancelListing(nft.tokenId, 'alice')).rejects.toThrow(NftError);
    await client.cancelListing(nft.tokenId, 'bob');
    expect(await client.listings()).toEqual([]);
  });

  it('buy throws for an unlisted token', async () => {
    const client = setup();
    const nft = await client.mint('alice', { name: 'Art', image: 'https://x.com/a.png' });
    await expect(client.buy(nft.tokenId, 'bob')).rejects.toThrow(NftError);
  });

  it('listing/transfer/cancel throw for unknown tokens or non-owners', async () => {
    const backend = new InMemoryNftBackend();
    await expect(backend.list('999', 'alice', 1n)).rejects.toThrow(NftError);
    const nft = await backend.mint('alice', { name: 'Art', image: 'https://x.com/a.png' });
    await expect(backend.list(nft.tokenId, 'bob', 1n)).rejects.toThrow(NftError);
  });
});
