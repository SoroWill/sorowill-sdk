import { describe, it, expect } from 'vitest';
import { Account, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { signWithSecretKey } from '../src/multisig';
import { InvalidSecretKeyError } from '../src/errors';

function buildTxXdr(): string {
  const account = new Account(Keypair.random().publicKey(), '100');
  return new TransactionBuilder(account, { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.manageData({ name: 'k', value: 'v' }))
    .setTimeout(30)
    .build()
    .toXDR();
}

describe('signWithSecretKey', () => {
  it('signs a transaction with the given secret key', () => {
    const keypair = Keypair.random();
    const signedXdr = signWithSecretKey(buildTxXdr(), keypair.secret(), Networks.TESTNET);
    expect(typeof signedXdr).toBe('string');
    expect(signedXdr).not.toBe('');
  });

  it('throws InvalidSecretKeyError for a malformed secret key', () => {
    expect(() => signWithSecretKey(buildTxXdr(), 'not-a-secret-key', Networks.TESTNET)).toThrow(
      InvalidSecretKeyError,
    );
  });
});
