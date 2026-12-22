/**
 * Multi-chain interaction (#870).
 *
 * The SDK does not talk to other chains itself. Instead this module defines the
 * pieces an app needs to describe cross-chain activity and plug in real bridge
 * implementations:
 *
 * - **Cross-chain support**: {@link ChainRegistry} lists known chains.
 * - **Bridge integration**: {@link BridgeProvider} is the interface a bridge
 *   adapter implements; {@link InteropClient} picks a provider that supports a
 *   route, quotes it and submits transfers.
 * - **Asset wrapping**: {@link wrappedAssetId} builds a deterministic ID for the
 *   wrapped form of an asset on another chain and {@link parseWrappedAssetId}
 *   reverses it.
 */

export interface ChainInfo {
  /** Unique chain ID, e.g. `stellar:testnet` or `eip155:1`. */
  id: string;
  name: string;
  nativeSymbol: string;
}

export interface TransferRequest {
  fromChain: string;
  toChain: string;
  /** Asset symbol or ID on the source chain. */
  asset: string;
  /** Smallest-unit amount. */
  amount: bigint;
  /** Destination address on `toChain`. */
  recipient: string;
}

export interface TransferQuote {
  providerId: string;
  /** Fee in smallest units of `request.asset`. */
  fee: bigint;
  /** Amount the recipient receives. */
  receiveAmount: bigint;
  estimatedSeconds?: number;
}

export type TransferState = 'pending' | 'bridging' | 'completed' | 'failed';

export interface TransferReceipt {
  providerId: string;
  transferId: string;
}

export interface BridgeProvider {
  readonly id: string;
  supports(fromChain: string, toChain: string, asset: string): boolean;
  quote(request: TransferRequest): Promise<TransferQuote>;
  transfer(request: TransferRequest): Promise<TransferReceipt>;
  status(transferId: string): Promise<TransferState>;
}

export class InteropError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InteropError';
  }
}

export class ChainRegistry {
  private readonly chains = new Map<string, ChainInfo>();

  register(chain: ChainInfo): this {
    this.chains.set(chain.id, chain);
    return this;
  }

  get(id: string): ChainInfo | undefined {
    return this.chains.get(id);
  }

  has(id: string): boolean {
    return this.chains.has(id);
  }

  list(): ChainInfo[] {
    return [...this.chains.values()];
  }
}

const WRAPPED_PREFIX = 'wrapped';

/** `wrapped:<originChain>:<asset>@<hostChain>` */
export function wrappedAssetId(originChain: string, asset: string, hostChain: string): string {
  return `${WRAPPED_PREFIX}:${originChain}:${asset}@${hostChain}`;
}

export function parseWrappedAssetId(id: string): { originChain: string; asset: string; hostChain: string } | undefined {
  const at = id.lastIndexOf('@');
  if (at < 0 || !id.startsWith(`${WRAPPED_PREFIX}:`)) return undefined;
  const rest = id.slice(WRAPPED_PREFIX.length + 1, at);
  const cut = rest.lastIndexOf(':');
  if (cut < 0) return undefined;
  const originChain = rest.slice(0, cut);
  const asset = rest.slice(cut + 1);
  const hostChain = id.slice(at + 1);
  return originChain && asset && hostChain ? { originChain, asset, hostChain } : undefined;
}

export class InteropClient {
  private readonly providers: BridgeProvider[] = [];

  constructor(readonly chains: ChainRegistry = new ChainRegistry()) {}

  addProvider(provider: BridgeProvider): this {
    this.providers.push(provider);
    return this;
  }

  private validate(request: TransferRequest): void {
    if (!this.chains.has(request.fromChain)) throw new InteropError(`Unknown source chain: ${request.fromChain}`);
    if (!this.chains.has(request.toChain)) throw new InteropError(`Unknown destination chain: ${request.toChain}`);
    if (request.fromChain === request.toChain) throw new InteropError('Source and destination chains must differ');
    if (request.amount <= 0n) throw new InteropError('Transfer amount must be positive');
  }

  providersFor(request: Pick<TransferRequest, 'fromChain' | 'toChain' | 'asset'>): BridgeProvider[] {
    return this.providers.filter((p) => p.supports(request.fromChain, request.toChain, request.asset));
  }

  /** Quotes every capable provider and returns quotes cheapest-first. */
  async quote(request: TransferRequest): Promise<TransferQuote[]> {
    this.validate(request);
    const capable = this.providersFor(request);
    if (capable.length === 0) throw new InteropError(`No bridge supports ${request.fromChain} -> ${request.toChain} for ${request.asset}`);
    const quotes = await Promise.all(capable.map((p) => p.quote(request)));
    return quotes.sort((a, b) => (a.fee < b.fee ? -1 : a.fee > b.fee ? 1 : 0));
  }

  /** Submits through `providerId`, or through the cheapest quote when omitted. */
  async transfer(request: TransferRequest, providerId?: string): Promise<TransferReceipt> {
    this.validate(request);
    const id = providerId ?? (await this.quote(request))[0]?.providerId;
    const provider = this.providers.find((p) => p.id === id);
    if (!provider || !provider.supports(request.fromChain, request.toChain, request.asset)) {
      throw new InteropError(`Provider ${String(id)} cannot handle this transfer`);
    }
    return provider.transfer(request);
  }

  status(receipt: TransferReceipt): Promise<TransferState> {
    const provider = this.providers.find((p) => p.id === receipt.providerId);
    if (!provider) return Promise.reject(new InteropError(`Unknown provider: ${receipt.providerId}`));
    return provider.status(receipt.transferId);
  }
}
