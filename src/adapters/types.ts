export type {
  SignTransactionOptions,
  WalletAdapter,
  WalletAdapterError,
  WalletConnection,
  WalletSession,
} from '../wallet';
export {
  isFreighterInstallCheckError,
  isSignTransactionTimeoutError,
  isWalletNetworkMismatchError,
  isWalletSessionError,
  WalletSessionError,
} from '../wallet';

/**
 * Response returned by WalletConnect's signTransaction method.
 *
 * WalletConnect returns a `SignedTransaction` object rather than a raw
 * string, so callers must extract `envelope_xdr` before passing the result
 * to downstream serialization logic.
 */
export interface SignatureResponse {
  envelope_xdr: string;
  hash?: string;
}

/**
 * Type guard that validates an unknown value is a {@link SignatureResponse}.
 *
 * Guards against the SDK treating the WalletConnect object response as a
 * string, which previously caused a cast error during serialization.
 */
export function isSignatureResponse(value: unknown): value is SignatureResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  if (typeof candidate.envelope_xdr !== 'string') {
    return false;
  }

  if (candidate.hash !== undefined && typeof candidate.hash !== 'string') {
    return false;
  }

  return true;
}

/**
 * Normalizes a WalletConnect signTransaction response into the envelope XDR
 * string expected by the SDK's TransactionSigner.
 *
 * Accepts either a raw string (already an envelope XDR) or a
 * {@link SignatureResponse} object, extracting `envelope_xdr` from the
 * latter. Throws when the response shape is invalid.
 */
export function extractEnvelopeXdr(response: unknown): string {
  if (typeof response === 'string') {
    return response;
  }

  if (isSignatureResponse(response)) {
    return response.envelope_xdr;
  }

  throw new TypeError(
    'Invalid WalletConnect signTransaction response: expected a string or a SignatureResponse object with an envelope_xdr string',
  );
}

/**
 * Context passed through the SDK middleware pipeline for a single operation.
 */
export interface MiddlewareContext {
  /** Logical operation name, e.g. "signTransaction" or "connect". */
  operation: string;
  /** Request payload supplied to the operation. */
  request: unknown;
  /** Response payload produced by the operation (populated on the way out). */
  response?: unknown;
  /** Arbitrary metadata attached to the invocation. */
  metadata?: Record<string, unknown>;
}

/**
 * Middleware hook invoked around an SDK operation.
 *
 * `next` continues the chain and resolves with the operation's response.
 * Middleware may inspect or mutate `context.request` before calling `next`,
 * inspect or transform the resolved response, or throw/reject to propagate an
 * error through the chain.
 */
export type Middleware = (
  context: MiddlewareContext,
  next: () => Promise<unknown>,
) => Promise<unknown> | unknown;

/**
 * Executes a chain of middleware in registration order around `terminal`.
 *
 * Each middleware receives the shared context and a `next` function that
 * invokes the remaining middleware (and finally `terminal`). Errors thrown or
 * rejected by any middleware or by `terminal` propagate to the caller without
 * being swallowed.
 */
export async function runMiddlewareChain(
  middleware: readonly Middleware[],
  context: MiddlewareContext,
  terminal: (context: MiddlewareContext) => Promise<unknown> | unknown,
): Promise<unknown> {
  let index = -1;

  const dispatch = async (position: number): Promise<unknown> => {
    if (position <= index) {
      throw new Error('next() called multiple times in middleware chain');
    }
    index = position;

    const current = middleware[position];
    if (!current) {
      return terminal(context);
    }

    return current(context, () => dispatch(position + 1));
  };

  return dispatch(0);
}
