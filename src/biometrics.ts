/**
 * Biometric authentication via WebAuthn (#869).
 *
 * Fingerprint / Face ID / Windows Hello are reached through platform
 * authenticators, which the browser exposes as WebAuthn credentials. The SDK
 * never sees biometric data; it only handles the resulting credential.
 *
 * - **Biometric auth**: {@link registerBiometric} / {@link authenticateBiometric}.
 * - **Multiple methods**: `platform` (built-in biometrics) or `cross-platform`
 *   (security keys); {@link availableBiometricMethods} reports what the device offers.
 * - **Fallback**: {@link authenticateWithFallback} runs a caller-supplied
 *   fallback (PIN, passphrase, ...) when biometrics are unavailable, cancelled
 *   or fail.
 *
 * Security note: WebAuthn is only as strong as the challenge. In production the
 * `challenge` must come from your server and the response must be verified
 * there; the random challenge generated here only guards against local replay
 * and is not a substitute for server-side verification.
 */

export type BiometricMethod = 'platform' | 'cross-platform';

export interface BiometricRegistration {
  /** Base64url credential ID to store and pass to later authentications. */
  credentialId: string;
  method: BiometricMethod;
}

export interface BiometricAssertion {
  credentialId: string;
  /** Raw WebAuthn response pieces (base64url) for server-side verification. */
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export class BiometricError extends Error {
  constructor(
    message: string,
    readonly code: 'unsupported' | 'cancelled' | 'failed',
  ) {
    super(message);
    this.name = 'BiometricError';
  }
}

function toBase64Url(buffer: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function isWebAuthnSupported(): boolean {
  return typeof window !== 'undefined' && typeof PublicKeyCredential !== 'undefined' && !!navigator.credentials;
}

/** Methods this device can use. Empty when WebAuthn is unsupported. */
export async function availableBiometricMethods(): Promise<BiometricMethod[]> {
  if (!isWebAuthnSupported()) return [];
  const methods: BiometricMethod[] = ['cross-platform'];
  try {
    if (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) methods.unshift('platform');
  } catch {
    // Treat a failing availability probe as "no platform authenticator".
  }
  return methods;
}

function randomChallenge(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytes;
}

function wrap(error: unknown): BiometricError {
  if (error instanceof BiometricError) return error;
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return new BiometricError('Biometric prompt was cancelled or timed out', 'cancelled');
  }
  return new BiometricError(`Biometric operation failed${name ? ` (${name})` : ''}`, 'failed');
}

export interface RegisterOptions {
  /** Relying-party ID; defaults to the current hostname. */
  rpId?: string;
  rpName?: string;
  /** Opaque user handle (not personal data). */
  userId: string;
  userName: string;
  method?: BiometricMethod;
  /** Server-issued challenge. */
  challenge?: Uint8Array<ArrayBuffer>;
  timeoutMs?: number;
}

export async function registerBiometric(options: RegisterOptions): Promise<BiometricRegistration> {
  if (!isWebAuthnSupported()) throw new BiometricError('WebAuthn is not supported', 'unsupported');
  const method = options.method ?? 'platform';
  try {
    const rp: PublicKeyCredentialRpEntity = { name: options.rpName ?? 'SoroWill' };
    if (options.rpId) rp.id = options.rpId;
    const credential = (await navigator.credentials.create({
      publicKey: {
        rp,
        user: { id: new TextEncoder().encode(options.userId), name: options.userName, displayName: options.userName },
        challenge: options.challenge ?? randomChallenge(),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { authenticatorAttachment: method, userVerification: 'required' },
        timeout: options.timeoutMs ?? 60_000,
      },
    })) as PublicKeyCredential | null;
    if (!credential) throw new BiometricError('No credential was created', 'failed');
    return { credentialId: toBase64Url(credential.rawId), method };
  } catch (error) {
    throw wrap(error);
  }
}

export interface AuthenticateOptions {
  /** Credentials to accept; empty/omitted lets the authenticator choose. */
  credentialIds?: string[];
  rpId?: string;
  challenge?: Uint8Array<ArrayBuffer>;
  timeoutMs?: number;
}

export async function authenticateBiometric(options: AuthenticateOptions = {}): Promise<BiometricAssertion> {
  if (!isWebAuthnSupported()) throw new BiometricError('WebAuthn is not supported', 'unsupported');
  try {
    const publicKey: PublicKeyCredentialRequestOptions = {
      challenge: options.challenge ?? randomChallenge(),
      userVerification: 'required',
      timeout: options.timeoutMs ?? 60_000,
      allowCredentials: (options.credentialIds ?? []).map((id) => ({ type: 'public-key' as const, id: fromBase64Url(id) })),
    };
    if (options.rpId) publicKey.rpId = options.rpId;
    const credential = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
    if (!credential) throw new BiometricError('No credential was returned', 'failed');
    const response = credential.response as AuthenticatorAssertionResponse;
    return {
      credentialId: toBase64Url(credential.rawId),
      clientDataJSON: toBase64Url(response.clientDataJSON),
      authenticatorData: toBase64Url(response.authenticatorData),
      signature: toBase64Url(response.signature),
    };
  } catch (error) {
    throw wrap(error);
  }
}

export type FallbackResult<F> = { method: 'biometric'; assertion: BiometricAssertion } | { method: 'fallback'; value: F };

/**
 * Tries biometrics first; on `unsupported`, `cancelled` or `failed`, runs
 * `fallback` (for example a PIN prompt) and returns its result.
 */
export async function authenticateWithFallback<F>(
  fallback: (reason: BiometricError) => Promise<F> | F,
  options: AuthenticateOptions = {},
): Promise<FallbackResult<F>> {
  try {
    return { method: 'biometric', assertion: await authenticateBiometric(options) };
  } catch (error) {
    return { method: 'fallback', value: await fallback(wrap(error)) };
  }
}
