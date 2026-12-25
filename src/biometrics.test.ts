import { describe, expect, it } from 'vitest';
import {
  authenticateBiometric,
  authenticateWithFallback,
  availableBiometricMethods,
  BiometricError,
  fromBase64Url,
  isWebAuthnSupported,
  registerBiometric,
} from './biometrics';

describe('biometrics (Node: no WebAuthn available)', () => {
  it('isWebAuthnSupported is false without window/navigator', () => {
    expect(isWebAuthnSupported()).toBe(false);
  });

  it('availableBiometricMethods returns an empty list', async () => {
    await expect(availableBiometricMethods()).resolves.toEqual([]);
  });

  it('registerBiometric throws BiometricError("unsupported")', async () => {
    await expect(
      registerBiometric({ userId: 'u1', userName: 'Alice' }),
    ).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('authenticateBiometric throws BiometricError("unsupported")', async () => {
    await expect(authenticateBiometric()).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('authenticateWithFallback falls back when biometrics are unsupported', async () => {
    const fallback = async (reason: BiometricError) => {
      expect(reason.code).toBe('unsupported');
      return 'pin-ok';
    };
    const result = await authenticateWithFallback(fallback);
    expect(result).toEqual({ method: 'fallback', value: 'pin-ok' });
  });

  it('fromBase64Url decodes a base64url string back to bytes', () => {
    const bytes = fromBase64Url('AQID');
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
  });

  it('BiometricError sets name and code', () => {
    const error = new BiometricError('nope', 'failed');
    expect(error.name).toBe('BiometricError');
    expect(error.code).toBe('failed');
  });
});
