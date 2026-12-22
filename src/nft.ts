/**
 * NFT operations (#872).
 *
 * - **Metadata**: {@link validateNftMetadata} checks the common token-metadata
 *   shape (name, description, image, attributes).
 * - **Minting / trading**: {@link NftBackend} is the interface for the chain or
 *   marketplace; {@link NftClient} validates input and delegates to it.
 *   {@link InMemoryNftBackend} is a complete in-process implementation for
 *   local development and tests.
 */

export interface NftAttribute {
  trait_type: string;
  value: string | number;
}

export interface NftMetadata {
  name: string;
  description?: string;
  /** URI of the image (`https:`, `ipfs:` or `data:image/`). */
  image: string;
  attributes?: NftAttribute[];
}

export interface Nft {
  tokenId: string;
  owner: string;
  metadata: NftMetadata;
}

export interface Listing {
  tokenId: string;
  seller: string;
  /** Asking price in smallest units. */
  price: bigint;
}

export interface NftBackend {
  mint(owner: string, metadata: NftMetadata): Promise<Nft>;
  transfer(tokenId: string, from: string, to: string): Promise<void>;
  get(tokenId: string): Promise<Nft | undefined>;
  list(tokenId: string, seller: string, price: bigint): Promise<Listing>;
  cancelListing(tokenId: string, seller: string): Promise<void>;
  buy(tokenId: string, buyer: string): Promise<{ nft: Nft; listing: Listing }>;
  listings(): Promise<Listing[]>;
}

export class NftError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NftError';
  }
}

const IMAGE_URI = /^(https:\/\/|ipfs:\/\/|data:image\/)/i;

/** Returns every problem found in `metadata`; empty when valid. */
export function validateNftMetadata(metadata: unknown): string[] {
  if (metadata === null || typeof metadata !== 'object') return ['metadata must be an object'];
  const m = metadata as Record<string, unknown>;
  const problems: string[] = [];
  if (typeof m['name'] !== 'string' || m['name'].trim() === '') problems.push('name is required');
  if (m['description'] !== undefined && typeof m['description'] !== 'string') problems.push('description must be a string');
  if (typeof m['image'] !== 'string' || !IMAGE_URI.test(m['image'])) problems.push('image must be an https:, ipfs: or data:image/ URI');
  const attributes = m['attributes'];
  if (attributes !== undefined) {
    if (!Array.isArray(attributes)) problems.push('attributes must be an array');
    else {
      attributes.forEach((a: unknown, i) => {
        const attr = a as Record<string, unknown> | null;
        if (!attr || typeof attr['trait_type'] !== 'string' || !['string', 'number'].includes(typeof attr['value'])) {
          problems.push(`attributes[${i}] needs a string trait_type and a string or number value`);
        }
      });
    }
  }
  return problems;
}

export class NftClient {
  constructor(private readonly backend: NftBackend) {}

  async mint(owner: string, metadata: NftMetadata): Promise<Nft> {
    const problems = validateNftMetadata(metadata);
    if (problems.length > 0) throw new NftError(`Invalid metadata: ${problems.join('; ')}`);
    return this.backend.mint(owner, metadata);
  }

  transfer(tokenId: string, from: string, to: string): Promise<void> {
    if (from === to) return Promise.reject(new NftError('Cannot transfer to the current owner'));
    return this.backend.transfer(tokenId, from, to);
  }

  getMetadata(tokenId: string): Promise<Nft | undefined> {
    return this.backend.get(tokenId);
  }

  list(tokenId: string, seller: string, price: bigint): Promise<Listing> {
    if (price <= 0n) return Promise.reject(new NftError('Price must be positive'));
    return this.backend.list(tokenId, seller, price);
  }

  cancelListing(tokenId: string, seller: string): Promise<void> {
    return this.backend.cancelListing(tokenId, seller);
  }

  buy(tokenId: string, buyer: string): Promise<{ nft: Nft; listing: Listing }> {
    return this.backend.buy(tokenId, buyer);
  }

  listings(): Promise<Listing[]> {
    return this.backend.listings();
  }
}

/** Complete in-process backend: ownership and listings live in memory. Payment is out of scope. */
export class InMemoryNftBackend implements NftBackend {
  private readonly tokens = new Map<string, Nft>();
  private readonly open = new Map<string, Listing>();
  private nextId = 1;

  async mint(owner: string, metadata: NftMetadata): Promise<Nft> {
    const nft: Nft = { tokenId: String(this.nextId++), owner, metadata: structuredClone(metadata) };
    this.tokens.set(nft.tokenId, nft);
    return { ...nft };
  }

  private owned(tokenId: string, owner: string): Nft {
    const nft = this.tokens.get(tokenId);
    if (!nft) throw new NftError(`Unknown token: ${tokenId}`);
    if (nft.owner !== owner) throw new NftError('Caller does not own this token');
    return nft;
  }

  async transfer(tokenId: string, from: string, to: string): Promise<void> {
    const nft = this.owned(tokenId, from);
    this.open.delete(tokenId);
    nft.owner = to;
  }

  async get(tokenId: string): Promise<Nft | undefined> {
    const nft = this.tokens.get(tokenId);
    return nft ? { ...nft } : undefined;
  }

  async list(tokenId: string, seller: string, price: bigint): Promise<Listing> {
    this.owned(tokenId, seller);
    const listing: Listing = { tokenId, seller, price };
    this.open.set(tokenId, listing);
    return { ...listing };
  }

  async cancelListing(tokenId: string, seller: string): Promise<void> {
    const listing = this.open.get(tokenId);
    if (!listing || listing.seller !== seller) throw new NftError('No such listing for this seller');
    this.open.delete(tokenId);
  }

  async buy(tokenId: string, buyer: string): Promise<{ nft: Nft; listing: Listing }> {
    const listing = this.open.get(tokenId);
    if (!listing) throw new NftError('Token is not listed');
    if (listing.seller === buyer) throw new NftError('Seller cannot buy their own listing');
    const nft = this.owned(tokenId, listing.seller);
    nft.owner = buyer;
    this.open.delete(tokenId);
    return { nft: { ...nft }, listing };
  }

  async listings(): Promise<Listing[]> {
    return [...this.open.values()].map((l) => ({ ...l }));
  }
}
