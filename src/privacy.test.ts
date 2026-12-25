import { describe, expect, it } from 'vitest';
import {
  buildMerkleTree,
  commit,
  maskAddress,
  maskAmount,
  merkleProof,
  randomSalt,
  redactFields,
  toHex,
  verifyCommitment,
  verifyMerkleProof,
} from './privacy';

describe('toHex / randomSalt', () => {
  it('converts bytes to lowercase hex', () => {
    expect(toHex(new Uint8Array([0, 255, 16]))).toBe('00ff10');
  });

  it('generates a 64-char hex salt', () => {
    const salt = randomSalt();
    expect(salt).toMatch(/^[0-9a-f]{64}$/);
    expect(randomSalt()).not.toBe(salt);
  });
});

describe('commit / verifyCommitment', () => {
  it('verifies a correct reveal and rejects a wrong value or salt', async () => {
    const { commitment, salt } = await commit('secret-bid');
    await expect(verifyCommitment(commitment, 'secret-bid', salt)).resolves.toBe(true);
    await expect(verifyCommitment(commitment, 'wrong-bid', salt)).resolves.toBe(false);
    await expect(verifyCommitment(commitment, 'secret-bid', await randomSalt2())).resolves.toBe(false);
  });

  async function randomSalt2(): Promise<string> {
    return randomSalt();
  }
});

describe('Merkle tree', () => {
  it('builds a tree, proves, and verifies membership for each leaf', async () => {
    const values = ['a', 'b', 'c', 'd', 'e'];
    const tree = await buildMerkleTree(values);
    for (let i = 0; i < values.length; i++) {
      const proof = merkleProof(tree, i);
      await expect(verifyMerkleProof(values[i]!, proof, tree.root)).resolves.toBe(true);
    }
    await expect(verifyMerkleProof('not-in-tree', merkleProof(tree, 0), tree.root)).resolves.toBe(false);
  });

  it('throws for an empty value list', async () => {
    await expect(buildMerkleTree([])).rejects.toThrow(RangeError);
  });

  it('merkleProof validates the leaf index', async () => {
    const tree = await buildMerkleTree(['a', 'b']);
    expect(() => merkleProof(tree, -1)).toThrow(RangeError);
    expect(() => merkleProof(tree, 5)).toThrow(RangeError);
    expect(() => merkleProof(tree, 1.5)).toThrow(RangeError);
  });

  it('handles a single-value tree', async () => {
    const tree = await buildMerkleTree(['solo']);
    expect(tree.levels).toHaveLength(1);
    await expect(verifyMerkleProof('solo', merkleProof(tree, 0), tree.root)).resolves.toBe(true);
  });
});

describe('masking', () => {
  it('maskAddress keeps the first/last N chars, masking the rest for short strings', () => {
    expect(maskAddress('GABCDEFGHIJKL', 4)).toBe('GABC...IJKL');
    expect(maskAddress('short', 4)).toBe('*****');
  });

  it('maskAmount replaces digits with asterisks', () => {
    expect(maskAmount(12345)).toBe('*****');
    expect(maskAmount('12.34')).toBe('**.**');
    expect(maskAmount(100n)).toBe('***');
  });

  it('redactFields deep-redacts listed keys case-insensitively, including in arrays', () => {
    const value = { secret: 'x', nested: { secret: 'y', keep: 1 }, list: [{ secret: 'z' }] };
    expect(redactFields(value, ['Secret'])).toEqual({
      secret: '[REDACTED]',
      nested: { secret: '[REDACTED]', keep: 1 },
      list: [{ secret: '[REDACTED]' }],
    });
  });
});
