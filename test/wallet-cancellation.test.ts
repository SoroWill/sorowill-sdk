import { describe, it, expect } from 'vitest';
import { isUserCancellationError, toWalletCancelledError, WalletCancelledError } from '../src/errors';

describe('isUserCancellationError', () => {
  it('returns true for a WalletCancelledError instance', () => {
    expect(isUserCancellationError(new WalletCancelledError())).toBe(true);
  });

  it('returns false for null, undefined, and other primitive types', () => {
    expect(isUserCancellationError(null)).toBe(false);
    expect(isUserCancellationError(undefined)).toBe(false);
    expect(isUserCancellationError(42)).toBe(false);
  });

  it('returns true for known wallet rejection codes', () => {
    expect(isUserCancellationError({ code: -4 })).toBe(true);
    expect(isUserCancellationError({ code: 4001 })).toBe(true);
    expect(isUserCancellationError({ code: 5000 })).toBe(true);
  });

  it('returns false for an unrelated code', () => {
    expect(isUserCancellationError({ code: -32000 })).toBe(false);
  });

  it('returns true for a Ledger 0x6985 status code', () => {
    expect(isUserCancellationError({ statusCode: 0x6985 })).toBe(true);
  });

  it('returns true for a message containing the Ledger 0x6985 code', () => {
    expect(isUserCancellationError(new Error('Ledger device: 0x6985'))).toBe(true);
    expect(isUserCancellationError('Ledger device: 0x6985')).toBe(true);
  });

  it('returns true for an Error whose message matches a cancellation pattern', () => {
    expect(isUserCancellationError(new Error('User rejected the transaction'))).toBe(true);
    expect(isUserCancellationError(new Error('User declined to sign'))).toBe(true);
    expect(isUserCancellationError(new Error('Action request was rejected'))).toBe(true);
  });

  it('returns true for a plain string matching a cancellation pattern', () => {
    expect(isUserCancellationError('rejected by the user')).toBe(true);
  });

  it('returns true for an object with a message property matching a cancellation pattern', () => {
    expect(isUserCancellationError({ message: 'Transaction was cancelled' })).toBe(true);
  });

  it('returns false for an object with no usable message', () => {
    expect(isUserCancellationError({})).toBe(false);
    expect(isUserCancellationError({ message: 42 })).toBe(false);
  });

  it('returns false for a network/timeout error message', () => {
    expect(isUserCancellationError(new Error('Network request timed out'))).toBe(false);
  });

  it('returns false for an empty string', () => {
    expect(isUserCancellationError('')).toBe(false);
  });
});

describe('toWalletCancelledError', () => {
  it('returns the same instance when already a WalletCancelledError', () => {
    const original = new WalletCancelledError('custom message');
    expect(toWalletCancelledError(original)).toBe(original);
  });

  it('returns null for a non-cancellation error', () => {
    expect(toWalletCancelledError(new Error('network down'))).toBeNull();
  });

  it('wraps a user cancellation with a generic message when no operation is given', () => {
    const original = new Error('User rejected the transaction');
    const wrapped = toWalletCancelledError(original);
    expect(wrapped).toBeInstanceOf(WalletCancelledError);
    expect(wrapped!.message).toBe('Wallet request was cancelled by the user.');
    expect(wrapped!.cause).toBe(original);
    expect(wrapped!.operation).toBeUndefined();
  });

  it('includes the operation name in the message when given', () => {
    const original = new Error('User declined to sign');
    const wrapped = toWalletCancelledError(original, 'signTransaction');
    expect(wrapped!.message).toBe('Wallet signTransaction was cancelled by the user.');
    expect(wrapped!.operation).toBe('signTransaction');
  });
});
