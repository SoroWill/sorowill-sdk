/**
 * Self-sovereign identity support (#874).
 *
 * - **DID support**: `did:stellar:<network>:<G-address>` identifiers
 *   ({@link createDid}, {@link parseDid}) and a minimal DID document
 *   ({@link buildDidDocument}).
 * - **Credentials**: {@link issueCredential} produces a signed verifiable
 *   credential envelope.
 * - **Verification**: {@link verifyCredential} checks the signature, the
 *   issuer binding, expiry and the subject.
 *
 * Signing is injected ({@link CredentialSigner} / {@link SignatureVerifier}) so
 * the module has no key-handling code of its own. {@link keypairSigner} and
 * {@link keypairVerifier} adapt `@stellar/stellar-sdk` Keypairs (Ed25519).
 * The signed payload is a canonical JSON serialisation (sorted keys), which is
 * stable across runtimes.
 */
import { Keypair, StrKey } from '@stellar/stellar-sdk';

export type DidNetwork = 'public' | 'testnet';

export interface ParsedDid {
  network: DidNetwork;
  address: string;
}

export class IdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdentityError';
  }
}

export function createDid(address: string, network: DidNetwork = 'public'): string {
  if (!StrKey.isValidEd25519PublicKey(address)) throw new IdentityError('DID address must be a valid Stellar account ID');
  return `did:stellar:${network}:${address}`;
}

export function parseDid(did: string): ParsedDid {
  const m = /^did:stellar:(public|testnet):(G[A-Z2-7]{55})$/.exec(did);
  if (!m || !StrKey.isValidEd25519PublicKey(m[2] as string)) throw new IdentityError(`Invalid Stellar DID: ${did}`);
  return { network: m[1] as DidNetwork, address: m[2] as string };
}

export interface DidDocument {
  id: string;
  verificationMethod: Array<{ id: string; type: 'Ed25519VerificationKey2018'; controller: string; publicKeyStellar: string }>;
  authentication: string[];
  assertionMethod: string[];
}

export function buildDidDocument(did: string): DidDocument {
  const { address } = parseDid(did);
  const keyId = `${did}#key-1`;
  return {
    id: did,
    verificationMethod: [{ id: keyId, type: 'Ed25519VerificationKey2018', controller: did, publicKeyStellar: address }],
    authentication: [keyId],
    assertionMethod: [keyId],
  };
}

export interface CredentialClaims {
  [claim: string]: string | number | boolean | null;
}

export interface VerifiableCredential {
  id: string;
  /** Issuer DID. */
  issuer: string;
  /** Subject DID. */
  subject: string;
  type: string;
  claims: CredentialClaims;
  /** Unix seconds. */
  issuedAt: number;
  expiresAt?: number;
  /** Base64 signature over {@link credentialPayload}. */
  signature: string;
}

export type CredentialSigner = (payload: string) => Promise<string> | string;
export type SignatureVerifier = (issuerAddress: string, payload: string, signature: string) => Promise<boolean> | boolean;

/** Canonical JSON: object keys sorted recursively. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function credentialPayload(credential: Omit<VerifiableCredential, 'signature'>): string {
  return canonicalJson(credential);
}

export interface IssueOptions {
  id: string;
  issuer: string;
  subject: string;
  type: string;
  claims: CredentialClaims;
  issuedAt?: number;
  expiresAt?: number;
}

export async function issueCredential(options: IssueOptions, sign: CredentialSigner): Promise<VerifiableCredential> {
  parseDid(options.issuer);
  parseDid(options.subject);
  const unsigned: Omit<VerifiableCredential, 'signature'> = {
    id: options.id,
    issuer: options.issuer,
    subject: options.subject,
    type: options.type,
    claims: options.claims,
    issuedAt: options.issuedAt ?? Math.floor(Date.now() / 1000),
  };
  if (options.expiresAt !== undefined) unsigned.expiresAt = options.expiresAt;
  return { ...unsigned, signature: await sign(credentialPayload(unsigned)) };
}

export interface VerificationResult {
  valid: boolean;
  reasons: string[];
}

export async function verifyCredential(
  credential: VerifiableCredential,
  verify: SignatureVerifier,
  options: { now?: number; expectedSubject?: string } = {},
): Promise<VerificationResult> {
  const reasons: string[] = [];
  let issuerAddress: string | undefined;
  try {
    issuerAddress = parseDid(credential.issuer).address;
  } catch {
    reasons.push('issuer is not a valid DID');
  }
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (credential.expiresAt !== undefined && now >= credential.expiresAt) reasons.push('credential has expired');
  if (credential.issuedAt > now) reasons.push('credential is not yet valid');
  if (options.expectedSubject !== undefined && credential.subject !== options.expectedSubject) reasons.push('subject does not match');
  if (issuerAddress !== undefined) {
    const { signature, ...unsigned } = credential;
    let ok = false;
    try {
      ok = await verify(issuerAddress, credentialPayload(unsigned), signature);
    } catch {
      ok = false;
    }
    if (!ok) reasons.push('signature is invalid');
  }
  return { valid: reasons.length === 0, reasons };
}

/** Signer backed by a Stellar secret key. The secret stays inside the closure. */
export function keypairSigner(secret: string): CredentialSigner {
  const keypair = Keypair.fromSecret(secret);
  return (payload) => keypair.sign(Buffer.from(payload, 'utf8')).toString('base64');
}

/** Verifier that checks Ed25519 signatures against the issuer's Stellar address. */
export const keypairVerifier: SignatureVerifier = (address, payload, signature) =>
  Keypair.fromPublicKey(address).verify(Buffer.from(payload, 'utf8'), Buffer.from(signature, 'base64'));
