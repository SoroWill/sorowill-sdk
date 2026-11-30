import { describe, it, expect } from 'vitest';
import { isSignatureResponse, extractEnvelopeXdr } from '../src/adapters/types';

describe('isSignatureResponse', () => {
  it('accepts an object with only envelope_xdr', () => {
    expect(isSignatureResponse({ envelope_xdr: 'AAAA' })).toBe(true);
  });

  it('accepts an object with envelope_xdr and a string hash', () => {
    expect(isSignatureResponse({ envelope_xdr: 'AAAA', hash: 'h' })).toBe(true);
  });

  it('rejects non-objects', () => {
    expect(isSignatureResponse(null)).toBe(false);
    expect(isSignatureResponse('AAAA')).toBe(false);
    expect(isSignatureResponse(undefined)).toBe(false);
  });

  it('rejects a missing or non-string envelope_xdr', () => {
    expect(isSignatureResponse({})).toBe(false);
    expect(isSignatureResponse({ envelope_xdr: 123 })).toBe(false);
  });

  it('rejects a non-string hash', () => {
    expect(isSignatureResponse({ envelope_xdr: 'AAAA', hash: 123 })).toBe(false);
  });
});

describe('extractEnvelopeXdr', () => {
  it('returns a raw string response unchanged', () => {
    expect(extractEnvelopeXdr('AAAA')).toBe('AAAA');
  });

  it('extracts envelope_xdr from a SignatureResponse object', () => {
    expect(extractEnvelopeXdr({ envelope_xdr: 'AAAA', hash: 'h' })).toBe('AAAA');
  });

  it('throws TypeError for an invalid response shape', () => {
    expect(() => extractEnvelopeXdr({})).toThrow(TypeError);
    expect(() => extractEnvelopeXdr(null)).toThrow(TypeError);
    expect(() => extractEnvelopeXdr(123)).toThrow(TypeError);
  });
});
