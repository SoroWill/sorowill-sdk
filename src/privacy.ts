/**
 * Privacy-preserving operations (#875).
 *
 * What this module provides, and what it deliberately does not:
 *
 * - **Hash commitments** ({@link commit} / {@link verifyCommitment}): publish a
 *   binding, hiding commitment to a value now and reveal it later. This is the
 *   building block for commit-reveal flows (sealed bids, delayed disclosure).
 * - **Merkle membership proofs** ({@link buildMerkleTree} /
 *   {@link merkleProof} / {@link verifyMerkleProof}): prove a value belongs to
 *   a published set without revealing the rest of the set.
 * - **Masking** ({@link maskAddress}, {@link maskAmount}, {@link redactFields}):
 *   keep sensitive values out of logs and UIs.
 *
 * Not included: real zero-knowledge proof systems (they need a proving backend
 * and circuits that cannot be shipped as a few kB of SDK code), and coin
 * mixers or privacy-coin support, which have no legitimate use in an SDK that
 * also ships compliance tooling (see `compliance.ts`). Hashing uses Web Crypto
 * SHA-256.
 */

const encoder = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(data: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(data))));
}

/** 32 random bytes as hex, for use as a commitment blinding factor. */
export function randomSalt(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export interface Commitment {
  /** Publish this. */
  commitment: string;
  /** Keep this secret until reveal. */
  salt: string;
}

/** Commits to `value`. Length-prefixing the value prevents ambiguity between value and salt. */
export async function commit(value: string, salt: string = randomSalt()): Promise<Commitment> {
  return { commitment: await sha256(`${value.length}:${value}:${salt}`), salt };
}

export async function verifyCommitment(commitment: string, value: string, salt: string): Promise<boolean> {
  const expected = (await commit(value, salt)).commitment;
  return constantTimeEqual(expected, commitment);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// --- Merkle membership proofs -------------------------------------------------

export interface MerkleProofStep {
  hash: string;
  /** Side the sibling is on relative to the running hash. */
  position: 'left' | 'right';
}

export interface MerkleTree {
  root: string;
  /** `levels[0]` are the (hashed) leaves; the last level holds the root. */
  levels: string[][];
}

const leafHash = (value: string): Promise<string> => sha256(`leaf:${value}`);
const nodeHash = (left: string, right: string): Promise<string> => sha256(`node:${left}:${right}`);

export async function buildMerkleTree(values: readonly string[]): Promise<MerkleTree> {
  if (values.length === 0) throw new RangeError('Cannot build a Merkle tree from no values');
  let level = await Promise.all(values.map(leafHash));
  const levels = [level];
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i] as string;
      next.push(await nodeHash(left, level[i + 1] ?? left)); // an odd node is paired with itself
    }
    levels.push(next);
    level = next;
  }
  return { root: level[0] as string, levels };
}

/** Proof that the value at `index` is in the tree. */
export function merkleProof(tree: MerkleTree, index: number): MerkleProofStep[] {
  if (!Number.isInteger(index) || index < 0 || index >= (tree.levels[0] as string[]).length) {
    throw new RangeError('Leaf index out of range');
  }
  const proof: MerkleProofStep[] = [];
  let i = index;
  for (let l = 0; l < tree.levels.length - 1; l++) {
    const level = tree.levels[l] as string[];
    const siblingIndex = i % 2 === 0 ? i + 1 : i - 1;
    proof.push({ hash: level[siblingIndex] ?? (level[i] as string), position: i % 2 === 0 ? 'right' : 'left' });
    i = Math.floor(i / 2);
  }
  return proof;
}

export async function verifyMerkleProof(value: string, proof: readonly MerkleProofStep[], root: string): Promise<boolean> {
  let hash = await leafHash(value);
  for (const step of proof) {
    hash = step.position === 'left' ? await nodeHash(step.hash, hash) : await nodeHash(hash, step.hash);
  }
  return constantTimeEqual(hash, root);
}

// --- Masking ------------------------------------------------------------------

/** `GABC...WXYZ`: keeps the first and last `keep` characters. */
export function maskAddress(address: string, keep = 4): string {
  if (address.length <= keep * 2) return '*'.repeat(address.length);
  return `${address.slice(0, keep)}...${address.slice(-keep)}`;
}

/** Hides the digits of an amount while keeping its magnitude readable (`12345` -> `*****`). */
export function maskAmount(amount: string | bigint | number): string {
  return String(amount).replace(/\d/g, '*');
}

/** Returns a deep copy of `value` with the listed keys replaced by `'[REDACTED]'`. */
export function redactFields<T>(value: T, keys: readonly string[]): T {
  const hidden = new Set(keys.map((k) => k.toLowerCase()));
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, hidden.has(k.toLowerCase()) ? '[REDACTED]' : walk(x)]));
    }
    return v;
  };
  return walk(value) as T;
}
