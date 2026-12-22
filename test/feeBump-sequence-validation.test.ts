import { describe, it, expect } from 'vitest';
import { Account, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { validateInnerTransactionSequence, StaleTransactionSequenceError } from '../src/feeBump';

const SOURCE = Keypair.random().publicKey();
const FEE_SOURCE = Keypair.random();

function buildInnerTx(accountSequence: string): string {
  const account = new Account(SOURCE, accountSequence);
  return new TransactionBuilder(account, { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.manageData({ name: 'test', value: 'value' }))
    .setTimeout(30)
    .build()
    .toXDR();
}

function buildFeeBumpTx(innerXdr: string): string {
  const inner = TransactionBuilder.fromXDR(innerXdr, Networks.TESTNET);
  return TransactionBuilder.buildFeeBumpTransaction(FEE_SOURCE, '1000', inner as never, Networks.TESTNET).toXDR();
}

describe('validateInnerTransactionSequence', () => {
  it('does not throw when the transaction sequence matches the expected value', () => {
    const innerXdr = buildInnerTx('100');
    expect(() => validateInnerTransactionSequence(innerXdr, '101')).not.toThrow();
  });

  it('accepts a bigint expectedSequence', () => {
    const innerXdr = buildInnerTx('100');
    expect(() => validateInnerTransactionSequence(innerXdr, 101n)).not.toThrow();
  });

  it('throws StaleTransactionSequenceError when the sequence does not match', () => {
    const innerXdr = buildInnerTx('100');
    expect(() => validateInnerTransactionSequence(innerXdr, '999')).toThrow(
      StaleTransactionSequenceError,
    );
  });

  it('includes the expected and actual sequence in the error message', () => {
    const innerXdr = buildInnerTx('100');
    expect(() => validateInnerTransactionSequence(innerXdr, '999')).toThrow(
      'expected 999, got 101',
    );
  });

  it('validates the inner transaction of a fee-bump envelope', () => {
    const innerXdr = buildInnerTx('100');
    const feeBumpXdr = buildFeeBumpTx(innerXdr);
    expect(() => validateInnerTransactionSequence(feeBumpXdr, '101')).not.toThrow();
    expect(() => validateInnerTransactionSequence(feeBumpXdr, '999')).toThrow(
      StaleTransactionSequenceError,
    );
  });

  it('wraps a malformed XDR in a generic Error, not StaleTransactionSequenceError', () => {
    expect(() => validateInnerTransactionSequence('not-valid-xdr', '1')).toThrow(
      'Failed to validate transaction sequence',
    );
    expect(() => validateInnerTransactionSequence('not-valid-xdr', '1')).not.toThrow(
      StaleTransactionSequenceError,
    );
  });
});
