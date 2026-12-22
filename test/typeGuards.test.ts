import { describe, it, expect } from 'vitest';
import {
  isWillStatus,
  isBeneficiaryRecord,
  isWill,
  isTransaction,
  isSoroWillEvent,
  isPaginatedWillsResult,
  isCreateWillParams,
  isUpdateBeneficiariesParams,
  isBatchOperationResult,
  isBatchResult,
} from '../src/typeGuards';
import { WillStatus } from '../src/types';

const OWNER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const BENEFICIARY = 'GC6HGXZGSXRY2NLLRYGVHCCDNULAQ6N2QX6Q47UUW42FTH2HBAXTM2WO';
const TOKEN = 'CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE';

function validBeneficiary(overrides: Partial<{ address: unknown; percentage: unknown }> = {}) {
  return { address: BENEFICIARY, percentage: 100, ...overrides };
}

function validWill(overrides: Record<string, unknown> = {}) {
  return {
    id: '1',
    owner: OWNER,
    token: TOKEN,
    balance: '1000000',
    beneficiaries: [validBeneficiary()],
    checkinPeriodDays: 30,
    gracePeriodDays: 7,
    lastCheckin: new Date(),
    triggerTime: null,
    status: WillStatus.Active,
    guardians: [],
    guardianVotes: 0,
    ...overrides,
  };
}

function validCreateWillParams(overrides: Record<string, unknown> = {}) {
  return {
    token: TOKEN,
    amount: '1000000',
    beneficiaries: [validBeneficiary()],
    checkinPeriodDays: 30,
    gracePeriodDays: 7,
    guardians: [],
    ...overrides,
  };
}

describe('isWillStatus', () => {
  it('accepts every WillStatus value', () => {
    for (const status of Object.values(WillStatus)) {
      expect(isWillStatus(status)).toBe(true);
    }
  });

  it('rejects non-member strings and non-strings', () => {
    expect(isWillStatus('NotAStatus')).toBe(false);
    expect(isWillStatus(123)).toBe(false);
    expect(isWillStatus(undefined)).toBe(false);
    expect(isWillStatus(null)).toBe(false);
  });
});

describe('isBeneficiaryRecord', () => {
  it('accepts a valid beneficiary', () => {
    expect(isBeneficiaryRecord(validBeneficiary())).toBe(true);
  });

  it('rejects non-objects, arrays, and null', () => {
    expect(isBeneficiaryRecord(null)).toBe(false);
    expect(isBeneficiaryRecord('x')).toBe(false);
    expect(isBeneficiaryRecord([])).toBe(false);
  });

  it('rejects an invalid address', () => {
    expect(isBeneficiaryRecord(validBeneficiary({ address: 'not-an-address' }))).toBe(false);
    expect(isBeneficiaryRecord(validBeneficiary({ address: 123 }))).toBe(false);
  });

  it('rejects a non-numeric or out-of-range percentage', () => {
    expect(isBeneficiaryRecord(validBeneficiary({ percentage: '100' }))).toBe(false);
    expect(isBeneficiaryRecord(validBeneficiary({ percentage: NaN }))).toBe(false);
    expect(isBeneficiaryRecord(validBeneficiary({ percentage: -1 }))).toBe(false);
    expect(isBeneficiaryRecord(validBeneficiary({ percentage: 100.1 }))).toBe(false);
  });

  it('accepts boundary percentages 0 and 100', () => {
    expect(isBeneficiaryRecord(validBeneficiary({ percentage: 0 }))).toBe(true);
    expect(isBeneficiaryRecord(validBeneficiary({ percentage: 100 }))).toBe(true);
  });
});

describe('isWill', () => {
  it('accepts a fully valid will', () => {
    expect(isWill(validWill())).toBe(true);
  });

  it('rejects non-records', () => {
    expect(isWill(null)).toBe(false);
    expect(isWill([])).toBe(false);
  });

  it('rejects a missing/empty id', () => {
    expect(isWill(validWill({ id: '' }))).toBe(false);
    expect(isWill(validWill({ id: 42 }))).toBe(false);
  });

  it('rejects an invalid owner address', () => {
    expect(isWill(validWill({ owner: 'bad' }))).toBe(false);
  });

  it('rejects an invalid token contract id', () => {
    expect(isWill(validWill({ token: 'bad' }))).toBe(false);
  });

  it('rejects a non-digit-string balance', () => {
    expect(isWill(validWill({ balance: '12.5' }))).toBe(false);
    expect(isWill(validWill({ balance: 100 }))).toBe(false);
  });

  it('rejects beneficiaries that are not an array of valid records', () => {
    expect(isWill(validWill({ beneficiaries: 'nope' }))).toBe(false);
    expect(isWill(validWill({ beneficiaries: [validBeneficiary({ percentage: -5 })] }))).toBe(false);
  });

  it('rejects an invalid checkinPeriodDays', () => {
    expect(isWill(validWill({ checkinPeriodDays: 0 }))).toBe(false);
    expect(isWill(validWill({ checkinPeriodDays: 1.5 }))).toBe(false);
    expect(isWill(validWill({ checkinPeriodDays: '30' }))).toBe(false);
  });

  it('rejects a negative gracePeriodDays but accepts zero', () => {
    expect(isWill(validWill({ gracePeriodDays: -1 }))).toBe(false);
    expect(isWill(validWill({ gracePeriodDays: 0 }))).toBe(true);
  });

  it('rejects an invalid lastCheckin date', () => {
    expect(isWill(validWill({ lastCheckin: 'not-a-date' }))).toBe(false);
    expect(isWill(validWill({ lastCheckin: new Date(NaN) }))).toBe(false);
  });

  it('allows triggerTime to be null or a valid Date, rejects anything else', () => {
    expect(isWill(validWill({ triggerTime: null }))).toBe(true);
    expect(isWill(validWill({ triggerTime: new Date() }))).toBe(true);
    expect(isWill(validWill({ triggerTime: 'nope' }))).toBe(false);
  });

  it('allows releaseAfter to be undefined, null, or a valid Date', () => {
    expect(isWill(validWill({ releaseAfter: undefined }))).toBe(true);
    expect(isWill(validWill({ releaseAfter: null }))).toBe(true);
    expect(isWill(validWill({ releaseAfter: new Date() }))).toBe(true);
    expect(isWill(validWill({ releaseAfter: 'nope' }))).toBe(false);
  });

  it('rejects an invalid status', () => {
    expect(isWill(validWill({ status: 'Bogus' }))).toBe(false);
  });

  it('rejects guardians that are not valid addresses', () => {
    expect(isWill(validWill({ guardians: 'nope' }))).toBe(false);
    expect(isWill(validWill({ guardians: ['not-an-address'] }))).toBe(false);
    expect(isWill(validWill({ guardians: [OWNER] }))).toBe(true);
  });

  it('rejects an invalid guardianVotes', () => {
    expect(isWill(validWill({ guardianVotes: -1 }))).toBe(false);
    expect(isWill(validWill({ guardianVotes: 1.5 }))).toBe(false);
  });
});

describe('isTransaction', () => {
  it('accepts a minimal transaction with only status', () => {
    expect(isTransaction({ status: 'SUCCESS' })).toBe(true);
  });

  it('rejects non-records and empty status', () => {
    expect(isTransaction(null)).toBe(false);
    expect(isTransaction({ status: '' })).toBe(false);
  });

  it('validates optional hash/txHash as non-empty strings', () => {
    expect(isTransaction({ status: 'SUCCESS', hash: 'h' })).toBe(true);
    expect(isTransaction({ status: 'SUCCESS', hash: '' })).toBe(false);
    expect(isTransaction({ status: 'SUCCESS', txHash: 't' })).toBe(true);
    expect(isTransaction({ status: 'SUCCESS', txHash: 123 })).toBe(false);
  });

  it('validates optional ledger as a non-negative integer', () => {
    expect(isTransaction({ status: 'SUCCESS', ledger: 5 })).toBe(true);
    expect(isTransaction({ status: 'SUCCESS', ledger: -1 })).toBe(false);
    expect(isTransaction({ status: 'SUCCESS', ledger: 1.5 })).toBe(false);
    expect(isTransaction({ status: 'SUCCESS', ledger: '5' })).toBe(false);
  });

  it('validates optional createdAt as a finite number or non-empty string', () => {
    expect(isTransaction({ status: 'SUCCESS', createdAt: 123 })).toBe(true);
    expect(isTransaction({ status: 'SUCCESS', createdAt: '123' })).toBe(true);
    expect(isTransaction({ status: 'SUCCESS', createdAt: '' })).toBe(false);
    expect(isTransaction({ status: 'SUCCESS', createdAt: Infinity })).toBe(false);
    expect(isTransaction({ status: 'SUCCESS', createdAt: true })).toBe(false);
  });

  it('validates optional resultXdr/resultMetaXdr as strings', () => {
    expect(isTransaction({ status: 'SUCCESS', resultXdr: 'xdr' })).toBe(true);
    expect(isTransaction({ status: 'SUCCESS', resultXdr: 5 })).toBe(false);
    expect(isTransaction({ status: 'SUCCESS', resultMetaXdr: 'xdr' })).toBe(true);
    expect(isTransaction({ status: 'SUCCESS', resultMetaXdr: 5 })).toBe(false);
  });
});

describe('isSoroWillEvent', () => {
  function validEvent(overrides: Record<string, unknown> = {}) {
    return {
      id: 'evt-1',
      type: 'will_created',
      cursor: 'cursor-1',
      ledger: 10,
      ledgerClosedAt: new Date(),
      contractId: TOKEN,
      txHash: 'hash',
      topics: [],
      value: {},
      raw: {},
      ...overrides,
    };
  }

  it('accepts a fully valid event', () => {
    expect(isSoroWillEvent(validEvent())).toBe(true);
  });

  it('rejects non-records', () => {
    expect(isSoroWillEvent(null)).toBe(false);
  });

  it('rejects missing/empty id or type', () => {
    expect(isSoroWillEvent(validEvent({ id: '' }))).toBe(false);
    expect(isSoroWillEvent(validEvent({ type: '' }))).toBe(false);
  });

  it('rejects a non-string cursor', () => {
    expect(isSoroWillEvent(validEvent({ cursor: 5 }))).toBe(false);
  });

  it('allows ledger to be null but rejects invalid non-null values', () => {
    expect(isSoroWillEvent(validEvent({ ledger: null }))).toBe(true);
    expect(isSoroWillEvent(validEvent({ ledger: -1 }))).toBe(false);
    expect(isSoroWillEvent(validEvent({ ledger: 1.5 }))).toBe(false);
  });

  it('allows ledgerClosedAt to be null but rejects an invalid date', () => {
    expect(isSoroWillEvent(validEvent({ ledgerClosedAt: null }))).toBe(true);
    expect(isSoroWillEvent(validEvent({ ledgerClosedAt: 'nope' }))).toBe(false);
  });

  it('rejects an invalid contractId', () => {
    expect(isSoroWillEvent(validEvent({ contractId: 'bad' }))).toBe(false);
  });

  it('allows txHash to be null but rejects an empty string', () => {
    expect(isSoroWillEvent(validEvent({ txHash: null }))).toBe(true);
    expect(isSoroWillEvent(validEvent({ txHash: '' }))).toBe(false);
  });

  it('rejects a non-array topics', () => {
    expect(isSoroWillEvent(validEvent({ topics: 'nope' }))).toBe(false);
  });

  it('rejects when value or raw is missing', () => {
    const base = validEvent();
    const { value, ...withoutValue } = base as Record<string, unknown>;
    expect(isSoroWillEvent(withoutValue)).toBe(false);
    const { raw, ...withoutRaw } = base as Record<string, unknown>;
    expect(isSoroWillEvent(withoutRaw)).toBe(false);
  });
});

describe('isPaginatedWillsResult', () => {
  it('accepts an empty page with a null cursor', () => {
    expect(isPaginatedWillsResult({ wills: [], nextCursor: null })).toBe(true);
  });

  it('accepts a page of valid wills with a string cursor', () => {
    expect(isPaginatedWillsResult({ wills: [validWill()], nextCursor: 'abc' })).toBe(true);
  });

  it('rejects non-records', () => {
    expect(isPaginatedWillsResult(null)).toBe(false);
  });

  it('rejects wills that are not an array of valid Will records', () => {
    expect(isPaginatedWillsResult({ wills: 'nope', nextCursor: null })).toBe(false);
    expect(isPaginatedWillsResult({ wills: [{}], nextCursor: null })).toBe(false);
  });

  it('rejects an empty-string nextCursor', () => {
    expect(isPaginatedWillsResult({ wills: [], nextCursor: '' })).toBe(false);
  });
});

describe('isCreateWillParams', () => {
  it('accepts valid params', () => {
    expect(isCreateWillParams(validCreateWillParams())).toBe(true);
  });

  it('rejects non-records', () => {
    expect(isCreateWillParams(null)).toBe(false);
  });

  it('rejects an invalid token', () => {
    expect(isCreateWillParams(validCreateWillParams({ token: 'bad' }))).toBe(false);
  });

  it('rejects a non-digit-string amount', () => {
    expect(isCreateWillParams(validCreateWillParams({ amount: '1.5' }))).toBe(false);
    expect(isCreateWillParams(validCreateWillParams({ amount: 100 }))).toBe(false);
  });

  it('rejects empty or invalid beneficiaries', () => {
    expect(isCreateWillParams(validCreateWillParams({ beneficiaries: [] }))).toBe(false);
    expect(isCreateWillParams(validCreateWillParams({ beneficiaries: 'nope' }))).toBe(false);
    expect(
      isCreateWillParams(validCreateWillParams({ beneficiaries: [validBeneficiary({ percentage: -1 })] })),
    ).toBe(false);
  });

  it('rejects an invalid checkinPeriodDays or gracePeriodDays', () => {
    expect(isCreateWillParams(validCreateWillParams({ checkinPeriodDays: 0 }))).toBe(false);
    expect(isCreateWillParams(validCreateWillParams({ gracePeriodDays: -1 }))).toBe(false);
  });

  it('rejects guardians that are not valid addresses', () => {
    expect(isCreateWillParams(validCreateWillParams({ guardians: ['bad'] }))).toBe(false);
    expect(isCreateWillParams(validCreateWillParams({ guardians: 'nope' }))).toBe(false);
  });

  it('allows timeLockDays to be omitted but validates it when present', () => {
    expect(isCreateWillParams(validCreateWillParams({ timeLockDays: undefined }))).toBe(true);
    expect(isCreateWillParams(validCreateWillParams({ timeLockDays: 5 }))).toBe(true);
    expect(isCreateWillParams(validCreateWillParams({ timeLockDays: 0 }))).toBe(false);
    expect(isCreateWillParams(validCreateWillParams({ timeLockDays: 1.5 }))).toBe(false);
  });

  it('allows releaseAfter to be omitted but validates it when present', () => {
    expect(isCreateWillParams(validCreateWillParams({ releaseAfter: undefined }))).toBe(true);
    expect(isCreateWillParams(validCreateWillParams({ releaseAfter: new Date() }))).toBe(true);
    expect(isCreateWillParams(validCreateWillParams({ releaseAfter: 'nope' }))).toBe(false);
  });
});

describe('isUpdateBeneficiariesParams', () => {
  it('accepts valid params', () => {
    expect(
      isUpdateBeneficiariesParams({ willId: '1', beneficiaries: [validBeneficiary()] }),
    ).toBe(true);
  });

  it('rejects non-records, a missing willId, and empty/invalid beneficiaries', () => {
    expect(isUpdateBeneficiariesParams(null)).toBe(false);
    expect(isUpdateBeneficiariesParams({ willId: '', beneficiaries: [validBeneficiary()] })).toBe(false);
    expect(isUpdateBeneficiariesParams({ willId: '1', beneficiaries: [] })).toBe(false);
    expect(isUpdateBeneficiariesParams({ willId: '1', beneficiaries: 'nope' })).toBe(false);
    expect(
      isUpdateBeneficiariesParams({ willId: '1', beneficiaries: [validBeneficiary({ percentage: -1 })] }),
    ).toBe(false);
  });
});

describe('isBatchOperationResult', () => {
  function validResult(overrides: Record<string, unknown> = {}) {
    return { index: 0, method: 'check_in', status: 'success', attempts: 1, ...overrides };
  }

  it('accepts a valid result for each status', () => {
    expect(isBatchOperationResult(validResult({ status: 'success' }))).toBe(true);
    expect(isBatchOperationResult(validResult({ status: 'failed' }))).toBe(true);
    expect(isBatchOperationResult(validResult({ status: 'skipped' }))).toBe(true);
  });

  it('rejects non-records', () => {
    expect(isBatchOperationResult(null)).toBe(false);
  });

  it('rejects an invalid index', () => {
    expect(isBatchOperationResult(validResult({ index: -1 }))).toBe(false);
    expect(isBatchOperationResult(validResult({ index: 1.5 }))).toBe(false);
  });

  it('rejects an empty method', () => {
    expect(isBatchOperationResult(validResult({ method: '' }))).toBe(false);
  });

  it('rejects an unrecognized status', () => {
    expect(isBatchOperationResult(validResult({ status: 'bogus' }))).toBe(false);
  });

  it('rejects an invalid attempts count', () => {
    expect(isBatchOperationResult(validResult({ attempts: -1 }))).toBe(false);
  });

  it('validates optional txHash and error fields', () => {
    expect(isBatchOperationResult(validResult({ txHash: 'h' }))).toBe(true);
    expect(isBatchOperationResult(validResult({ txHash: 5 }))).toBe(false);
    expect(isBatchOperationResult(validResult({ error: new Error('x') }))).toBe(true);
    expect(isBatchOperationResult(validResult({ error: 'not-an-error' }))).toBe(false);
  });
});

describe('isBatchResult', () => {
  function validBatchResult(overrides: Record<string, unknown> = {}) {
    return {
      success: true,
      txHash: 'h',
      createdAt: Date.now(),
      results: [{ index: 0, method: 'check_in', status: 'success', attempts: 1 }],
      ...overrides,
    };
  }

  it('accepts a valid batch result', () => {
    expect(isBatchResult(validBatchResult())).toBe(true);
  });

  it('rejects non-records', () => {
    expect(isBatchResult(null)).toBe(false);
  });

  it('rejects a non-boolean success', () => {
    expect(isBatchResult(validBatchResult({ success: 'true' }))).toBe(false);
  });

  it('rejects a non-string txHash', () => {
    expect(isBatchResult(validBatchResult({ txHash: 5 }))).toBe(false);
  });

  it('rejects a non-finite createdAt', () => {
    expect(isBatchResult(validBatchResult({ createdAt: NaN }))).toBe(false);
    expect(isBatchResult(validBatchResult({ createdAt: 'now' }))).toBe(false);
  });

  it('rejects results that are not an array of valid BatchOperationResult entries', () => {
    expect(isBatchResult(validBatchResult({ results: 'nope' }))).toBe(false);
    expect(isBatchResult(validBatchResult({ results: [{}] }))).toBe(false);
  });

  it('validates the optional error field', () => {
    expect(isBatchResult(validBatchResult({ error: new Error('x') }))).toBe(true);
    expect(isBatchResult(validBatchResult({ error: 'not-an-error' }))).toBe(false);
  });
});
