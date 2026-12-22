import { describe, expect, it } from 'vitest';
import { contract, xdr } from '@stellar/stellar-sdk';

import {
  SDK_REQUIRED_CONTRACT_METHODS,
  computeContractSpecVersion,
  describeContractVersionMismatch,
} from '../src/contractVersion';

const fnEntry = (name: string) =>
  xdr.ScSpecEntry.scSpecEntryFunctionV0(
    new xdr.ScSpecFunctionV0({ doc: '', name, inputs: [], outputs: [] }),
  );

describe('issue #897 — SDK version compatibility', () => {
  it('parses a contract spec into a stable fingerprint and sorted method version', () => {
    const version = computeContractSpecVersion(
      new contract.Spec([...SDK_REQUIRED_CONTRACT_METHODS].reverse().map(fnEntry)),
    );

    expect(version.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(version.methods).toEqual([...SDK_REQUIRED_CONTRACT_METHODS].sort());
    expect(version.compatible).toBe(true);
    expect(version.missingMethods).toEqual([]);
  });

  it('flags an incompatible contract version and explains missing methods', () => {
    const version = computeContractSpecVersion(new contract.Spec([fnEntry('check_in')]));
    const message = describeContractVersionMismatch(version, '1.2.0');

    expect(version.compatible).toBe(false);
    expect(version.missingMethods).toContain('create_will');
    expect(message).toContain('contract spec is missing method(s)');
    expect(message).toContain('create_will');
  });

  it('accepts a matching embedded version and reports a mismatched expected version', () => {
    const compatible = computeContractSpecVersion(
      new contract.Spec(SDK_REQUIRED_CONTRACT_METHODS.map(fnEntry)),
    );

    expect(describeContractVersionMismatch({ ...compatible, contractVersion: '1.2.0' }, '1.2.0'))
      .toBeNull();
    expect(describeContractVersionMismatch({ ...compatible, contractVersion: '2.0.0' }, '1.2.0'))
      .toContain('expected contract version "1.2.0"');
  });
});
