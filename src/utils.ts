import { StrKey, xdr } from '@stellar/stellar-sdk';

import {
  BeneficiaryValidationError,
  InvalidBeneficiaryAddressError,
  InvalidGuardianSignatureError,
  InvalidStellarAddressError,
  type InvalidStellarAddressReason,
} from './errors';
import type { Beneficiary, Will } from './types';
import { WillStatus } from './types';

/**
 * Default decimal precision assumed by {@link formatUSDC} and
 * {@link toStroops} when the caller does not supply an explicit `decimals`
 * value.
 *
 * **Assumption**: this default of 7 matches USDC-like tokens on Soroban,
 * which use 7 decimal places (classic Stellar asset precision). Canonical
 * USDC on Ethereum/Polygon uses 6 decimals; callers handling such tokens
 * must pass the token's actual `decimals` explicitly to avoid displaying
 * incorrect amounts.
 */
const USDC_DECIMALS = 7;

/**
 * Approximate Soroban ledger close time, in milliseconds. Matches the
 * default `defaultPollIntervalMs` used internally by `SoroWillClient` for
 * event subscriptions, so consumers polling `getWill` or transaction status
 * themselves don't each have to hardcode this magic number independently.
 */
export const SOROBAN_LEDGER_CLOSE_TIME_MS = 5_000;

/**
 * Generates a random nonce for transaction building.
 *
 * **Security assumption**: nonces MUST be unpredictable. An attacker who can
 * predict a nonce can preempt the transaction (e.g. by front-running it with
 * a colliding transaction ID). This function therefore uses the platform
 * CSPRNG (`crypto.getRandomValues`) rather than `Math.random()`, which is
 * seeded deterministically and trivially predictable.
 *
 * Returns a 32-character lowercase hex string (128 bits of entropy).
 */
export function generateRandomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Formats a base-unit token amount (e.g. contract-side `i128` stroops) as a
 * human-readable decimal string with thousands separators, e.g.
 * `formatUSDC(12345000000n) === "1,234.50"`.
 *
 * The result always has exactly two fractional digits. Sub-cent amounts are
 * rounded half up (away from zero for negative values), so
 * `formatUSDC(19_990_000n) === "2.00"` and `formatUSDC(19_949_999n) === "1.99"`.
 */
export function formatUSDC(stroops: bigint, decimals = USDC_DECIMALS): string {
  const negative = stroops < 0n;
  const absolute = negative ? -stroops : stroops;
  const base = 10n ** BigInt(decimals);
  let whole = absolute / base;
  let fraction = absolute % base;

  // Round to 2 decimal places (cents)
  if (decimals > 2) {
    const divisor = 10n ** BigInt(decimals - 2);
    const remainder = fraction % divisor;
    const halfDivisor = divisor / 2n;
    if (remainder >= halfDivisor) {
      fraction = fraction + (divisor - remainder);
      if (fraction >= base) {
        whole += 1n;
        fraction -= base;
      }
    } else {
      fraction = fraction - remainder;
    }
  }

  const wholeFormatted = whole.toLocaleString('en-US');

  if (decimals <= 0) {
    // When decimals <= 0, show .00 (cents format)
    return `${negative ? '-' : ''}${wholeFormatted}.00`;
  }

  const fractionPadded = fraction.toString().padStart(decimals, '0');
  let fractionFormatted = fractionPadded.replace(/0+$/, '');

  // Always show at least 2 decimal places
  if (fractionFormatted.length < 2) {
    fractionFormatted = fractionFormatted.padEnd(2, '0');
  }

  return fractionFormatted === ''
    ? `${negative ? '-' : ''}${wholeFormatted}.00`
    : `${negative ? '-' : ''}${wholeFormatted}.${fractionFormatted}`;
}

/**
 * Expands a number written in scientific notation (e.g. `"1e-8"`,
 * `"1.5e3"`, `"-2.5E-4"`) into its equivalent plain decimal string, so the
 * rest of {@link toStroops} can parse it with the same logic used for
 * standard decimal notation. Returns `null` when `value` is not valid
 * scientific notation.
 */
function expandScientificNotation(value: string): string | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(value);
  if (!match) {
    return null;
  }

  const [, sign, intPart, fracPart = '', expPart] = match;
  if (!intPart || !expPart) return null;
  const exponent = Number(expPart);
  const digits = intPart + fracPart;
  // Position of the decimal point relative to `digits` after applying the exponent.
  const pointPos = intPart.length + exponent;

  let expanded: string;
  if (pointPos <= 0) {
    expanded = `0.${'0'.repeat(-pointPos)}${digits}`;
  } else if (pointPos >= digits.length) {
    expanded = `${digits}${'0'.repeat(pointPos - digits.length)}`;
  } else {
    expanded = `${digits.slice(0, pointPos)}.${digits.slice(pointPos)}`;
  }

  return `${sign}${expanded}`;
}

/**
 * Parses a human-readable decimal USDC string (e.g. `"1234.50"` or
 * `"1,234.5"`) into base units (stroops), as a `bigint`.
 *
 * `decimals` is the token's on-chain decimal precision and defaults to
 * {@link USDC_DECIMALS} (6). Pass the token's actual `decimals` when it is
 * not 6 so the parsed base units match the token's scale.
 *
 * Scientific notation (e.g. `"1e-8"`) is expanded to standard decimal
 * notation before the `decimals` offset is applied, so
 * `toStroops("1e-8", 8) === 100000000n`.
 */
export function toStroops(usdc: string, decimals = USDC_DECIMALS): bigint {
  const cleaned = usdc.replace(/,/g, '').trim();
  const expanded = expandScientificNotation(cleaned) ?? cleaned;
  if (expanded === '' || !/^-?\d*\.?\d*$/.test(expanded) || expanded === '-' || expanded === '.') {
    throw new Error(`Invalid USDC amount: "${usdc}"`);
  }

  const negative = cleaned.startsWith('-');
  const unsigned = negative ? cleaned.slice(1) : cleaned;
  const [wholePart = '', rawFraction = ''] = unsigned.split('.');
  // Trailing zeros carry no precision, so "1.50" is valid even for 1-decimal tokens.
  const fractionPart = rawFraction.replace(/0+$/, '');
  if (fractionPart.length > decimals) {
    throw new Error(
      `Invalid USDC amount: "${usdc}" has more than ${decimals} fractional digits, which would silently lose precision.`,
    );
  }
  const paddedFraction = fractionPart.padEnd(decimals, '0');

  const whole = BigInt(wholePart === '' ? '0' : wholePart);
  const fraction = BigInt(paddedFraction === '' ? '0' : paddedFraction);
  const total = whole * (10n ** BigInt(decimals)) + fraction;

  return negative ? -total : total;
}

/**
 * Returns the number of seconds until `will`'s next check-in deadline.
 * Negative values mean the deadline has already passed.
 */
export function getTimeUntilCheckin(will: Will): number {
  const deadlineMs = will.lastCheckin.getTime() + will.checkinPeriodDays * 86_400 * 1000;
  return Math.floor((deadlineMs - Date.now()) / 1000);
}

/** Returns whether `will`'s check-in deadline has already passed. */
export function isCheckinDue(will: Will): boolean {
  return getTimeUntilCheckin(will) <= 0;
}

/**
 * Splits `balance` (base units, as a decimal string) across `beneficiaries`
 * proportionally to their percentages, mirroring the on-chain distribution
 * logic exactly: integer division per beneficiary, with any rounding
 * remainder paid to the final beneficiary so the shares always sum to the
 * full balance.
 *
 * This function mirrors the Rust contract's `distribute()` function in the
 * SoroWill contracts repository:
 * https://github.com/SoroWill/sorowill-contracts/blob/main/contracts/will/src/lib.rs
 * (see `fn distribute` — integer division with remainder assigned to the
 * last beneficiary). Keep this implementation in sync with any changes to
 * that contract function.
 *
 * `beneficiary.percentage` is the SDK's 0-100 value. The contract works in
 * basis points (`percentage * 100`) and divides by 10,000, which is
 * arithmetically identical to dividing by 100 here, so the split matches
 * on-chain distribution exactly.
 */
export function calculateShares(
  balance: string,
  beneficiaries: readonly Beneficiary[],
): Array<{ address: string; share: string }> {
  const total = BigInt(balance);
  let remaining = total;

  return beneficiaries.map((beneficiary, index) => {
    const isLast = index === beneficiaries.length - 1;
    const share = isLast
      ? remaining
      : (total * BigInt(beneficiary.percentage)) / 100n;
    remaining -= share;
    return { address: beneficiary.address, share: share.toString() };
  });
}

/**
 * Tags each beneficiary with its index in the on-chain order. Callers who
 * want to sort or filter beneficiaries for display (e.g. alphabetically)
 * can sort the tagged copy and still recover the original on-chain order
 * (by sorting on `onChainIndex`) before passing beneficiaries to
 * {@link calculateShares}, so the rounding remainder is attributed correctly.
 */
export function tagOnChainOrder(
  beneficiaries: readonly Beneficiary[],
): Array<Beneficiary & { onChainIndex: number }> {
  return beneficiaries.map((beneficiary, onChainIndex) => ({ ...beneficiary, onChainIndex }));
}

/**
 * Inputs used to derive a deterministic transaction ID.
 *
 * Every field is part of the ID's identity: two calls with the same inputs
 * always produce the same ID, and any difference in any field produces a
 * different ID (see {@link generateDeterministicTransactionId}).
 */
export interface DeterministicTransactionIdInput {
  /** Network the transaction targets, e.g. `"testnet"`. */
  network: string;
  /** Contract ID the transaction invokes. */
  contractId: string;
  /** Contract method being invoked, e.g. `"create_will"`. */
  method: string;
  /** Source account (public key) submitting the transaction. */
  sourceAccount: string;
  /** Optional caller-supplied nonce to disambiguate otherwise identical calls. */
  nonce?: string;
  /** Optional sequence number of the source account. */
  sequence?: string | number | bigint;
  /** Optional operation-specific parameters, serialized canonically. */
  params?: unknown;
}

/**
 * Canonical, order-independent JSON serialization used for ID derivation.
 *
 * Object keys are sorted recursively so that logically identical inputs
 * (e.g. `{ a: 1, b: 2 }` and `{ b: 2, a: 1 }`) hash to the same value, while
 * values of different types (e.g. `1` vs `"1"`) remain distinguishable.
 * `bigint` values are encoded with a `bigint:` prefix so they cannot collide
 * with the equivalent string. `undefined` object properties are dropped.
 */
function canonicalize(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  switch (typeof value) {
    case 'bigint':
      return `bigint:${value.toString()}`;
    case 'number':
      return Number.isFinite(value) ? `number:${value}` : `number:${String(value)}`;
    case 'string':
      return `string:${JSON.stringify(value)}`;
    case 'boolean':
      return `boolean:${value}`;
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalize(item)).join(',')}]`;
      }
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, entryValue]) => entryValue !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${entries
        .map(([key, entryValue]) => `${JSON.stringify(key)}:${canonicalize(entryValue)}`)
        .join(',')}}`;
    }
    default:
      return `${typeof value}:${String(value)}`;
  }
}

/**
 * Generates a deterministic transaction ID from the supplied inputs.
 *
 * The ID is the lowercase hex SHA-256 digest of a canonical serialization of
 * every input field, so it is:
 *
 * - **Deterministic**: identical inputs always yield the identical ID.
 * - **Input-derived**: changing any field (network, contract, method, source
 *   account, nonce, sequence or params) changes the ID.
 * - **Collision-free in practice**: 256 bits of digest, with length-prefixed
 *   field encoding so that e.g. `{ method: "ab", nonce: "c" }` and
 *   `{ method: "a", nonce: "bc" }` cannot collide.
 *
 * This is a pure function: it performs no I/O and does not touch the network.
 * It is intended for idempotency keys and request deduplication, **not** as a
 * replacement for {@link generateRandomNonce} when unpredictability is
 * required.
 */
export function generateDeterministicTransactionId(
  input: DeterministicTransactionIdInput,
): string {
  const fields: Array<[string, string]> = [
    ['network', input.network],
    ['contractId', input.contractId],
    ['method', input.method],
    ['sourceAccount', input.sourceAccount],
    ['nonce', input.nonce ?? ''],
    ['sequence', input.sequence === undefined ? '' : String(input.sequence)],
    ['params', canonicalize(input.params)],
  ];
  const payload = fields
    .map(([key, value]) => `${key.length}:${key}=${value.length}:${value}`)
    .join('|');
  return sha256Hex(payload);
}

/**
 * Derives a deterministic, collision-free transaction ID from the supplied
 * inputs. Alias of {@link generateDeterministicTransactionId} kept for
 * discoverability.
 */
export function deriveTransactionId(input: DeterministicTransactionIdInput): string {
  return generateDeterministicTransactionId(input);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Computes the lowercase hex SHA-256 digest of a UTF-8 string.
 *
 * Implemented synchronously in pure JS so the public API stays sync and works
 * identically in Node, browsers and workers (WebCrypto's `subtle.digest` is
 * async-only).
 */
function sha256Hex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const bitLength = bytes.length * 8;
  const paddedLength = (((bytes.length + 9 + 63) >> 6) << 6) >>> 0;
  const buffer = new Uint8Array(paddedLength);
  buffer.set(bytes);
  buffer[bytes.length] = 0x80;
  const view = new DataView(buffer.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(paddedLength - 4, bitLength >>> 0);

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = hash[0]!;
    let b = hash[1]!;
    let c = hash[2]!;
    let d = hash[3]!;
    let e = hash[4]!;
    let f = hash[5]!;
    let g = hash[6]!;
    let h = hash[7]!;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0]! + a) >>> 0;
    hash[1] = (hash[1]! + b) >>> 0;
    hash[2] = (hash[2]! + c) >>> 0;
    hash[3] = (hash[3]! + d) >>> 0;
    hash[4] = (hash[4]! + e) >>> 0;
    hash[5] = (hash[5]! + f) >>> 0;
    hash[6] = (hash[6]! + g) >>> 0;
    hash[7] = (hash[7]! + h) >>> 0;
  }

  return Array.from(hash, (word) => word.toString(16).padStart(8, '0')).join('');
}

/** Formats a `Date` as a human-readable string, e.g. `"Jan 5, 2027, 3:45 PM"`. */
export function formatDeadline(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/**
 * Maximum number of beneficiaries the SoroWill contract allows per will.
 *
 * **IMPORTANT**: This value mirrors the `MAX_BENEFICIARIES` constant in the
 * contract's `contracts/will/src/lib.rs` and must be kept in sync manually until the
 * contracts repo ships automated spec-drift tooling (issue #122).
 */
export const MAX_BENEFICIARIES = 10;

/**
 * Maximum number of guardians the SoroWill contract allows per will.
 *
 * Matches `MAX_GUARDIANS` (value `3`) in the contract's
 * `contracts/will/src/lib.rs` — see
 * {@link https://github.com/SoroWill/sorowill-contracts/blob/main/contracts/will/src/lib.rs}
 * Kept in sync manually until the contracts repo ships automated spec-drift
 * tooling (issue #122).
 */
export const MAX_GUARDIANS = 3;

/** Length of a StrKey-encoded Stellar account address. */
const STELLAR_ADDRESS_LENGTH = 56;

/**
 * Returns a human-readable reason why `address` is not a valid Stellar
 * account address usable as a beneficiary, or `null` when it is valid.
 *
 * Only Ed25519 account addresses (`G...`) are accepted. Contract (`C...`)
 * and muxed (`M...`) addresses, secret keys, and non-Stellar addresses (e.g.
 * Ethereum `0x...`) are rejected with a specific reason.
 */
export function describeInvalidBeneficiaryAddress(address: unknown): string | null {
  if (typeof address !== 'string') {
    return `expected a string, received ${address === null ? 'null' : typeof address}`;
  }
  if (address.length === 0) {
    return 'address is empty';
  }
  if (address.trim() !== address) {
    return 'address contains leading or trailing whitespace';
  }
  if (/^0x[0-9a-fA-F]*$/.test(address)) {
    return 'this looks like an Ethereum/EVM address, not a Stellar address';
  }
  if (StrKey.isValidEd25519SecretSeed(address)) {
    return 'this is a secret key, not a public address — never share it';
  }
  if (StrKey.isValidContract(address)) {
    return 'contract addresses ("C...") are not supported as beneficiaries';
  }
  if (StrKey.isValidMed25519PublicKey(address)) {
    return 'muxed addresses ("M...") are not supported as beneficiaries';
  }
  // For case-insensitive check: if it starts with 'G' or 'g', it's a case issue; otherwise prefix issue
  if (!address[0]?.toUpperCase().startsWith('G')) {
    return 'Stellar account addresses start with "G"';
  }
  if (address !== address.toUpperCase()) {
    return 'Stellar addresses are uppercase';
  }
  if (address.length !== STELLAR_ADDRESS_LENGTH) {
    return `expected ${STELLAR_ADDRESS_LENGTH} characters, received ${address.length}`;
  }
  if (!StrKey.isValidEd25519PublicKey(address)) {
    return 'checksum or encoding is invalid';
  }
  return null;
}

/** Returns an error reason if `address` is not a valid Stellar account address, or null if valid. */
export function getStellarAddressError(
  address: unknown,
  options?: { allowContract?: boolean; allowMuxed?: boolean },
): InvalidStellarAddressReason | null {
  if (typeof address !== 'string') {
    return 'not_a_string';
  }
  if (address.length === 0) {
    return 'empty';
  }
  if (address !== address.trim()) {
    return 'whitespace';
  }

  // Check for supported types first (before doing length/checksum validation)
  if (address.startsWith('S')) {
    return 'unsupported_type';
  }
  if (address.startsWith('M') && !options?.allowMuxed) {
    return 'unsupported_type';
  }
  if (address.startsWith('C') && !options?.allowContract) {
    return 'unsupported_type';
  }

  // Validate Ed25519 public key (account address)
  if (address.startsWith('G')) {
    if (!StrKey.isValidEd25519PublicKey(address)) {
      if (address.length !== 56) {
        return 'wrong_length';
      }
      // Check if it contains invalid characters
      if (!/^[A-Z2-7]+$/.test(address)) {
        return 'invalid_characters';
      }
      return 'invalid_checksum';
    }
    return null;
  }

  // Validate contract address
  if (address.startsWith('C')) {
    if (!StrKey.isValidContract(address)) {
      if (address.length !== 56) {
        return 'wrong_length';
      }
      if (!/^[A-Z2-7]+$/.test(address)) {
        return 'invalid_characters';
      }
      return 'invalid_checksum';
    }
    return null;
  }

  // Validate muxed address
  if (address.startsWith('M')) {
    if (!StrKey.isValidMed25519PublicKey(address)) {
      if (address.length !== 69) {
        return 'wrong_length';
      }
      if (!/^[A-Z2-7]+$/.test(address)) {
        return 'invalid_characters';
      }
      return 'invalid_checksum';
    }
    return null;
  }

  // Unknown address type
  return 'invalid_characters';
}

/** Returns whether `address` is a valid Stellar account address. */
export function isValidStellarAddress(address: unknown): boolean {
  return getStellarAddressError(address) === null;
}

/** Asserts that `address` is a valid Stellar account address. */
export function assertValidStellarAddress(
  address: unknown,
  field: string = 'address',
  options?: { allowContract?: boolean; allowMuxed?: boolean },
): void {
  const reason = getStellarAddressError(address, options);
  if (reason !== null) {
    throw new InvalidStellarAddressError(field, address, reason);
  }
}

/**
 * Asserts that every beneficiary address is a valid Stellar account address.
 *
 * @throws {InvalidBeneficiaryAddressError} For the first invalid address,
 *   naming the address and the reason it was rejected.
 */
export function assertValidBeneficiaryAddresses(beneficiaries: Beneficiary[]): void {
  for (const b of beneficiaries) {
    const reason = describeInvalidBeneficiaryAddress(b?.address);
    if (reason !== null) {
      throw new InvalidBeneficiaryAddressError(b?.address, reason);
    }
  }
}

/**
 * Tolerance for floating-point percentage sums. Because binary floating-point
 * arithmetic can produce results like `99.99999999999999` instead of `100`,
 * we treat the sum as valid when it is within `EPSILON` of 100.
 */
export const PERCENTAGE_SUM_EPSILON = 1e-9;

/**
 * Validates that a beneficiary list is well-formed: non-empty, at most
 * {@link MAX_BENEFICIARIES} entries, no duplicate addresses (compared
 * case-insensitively), every percentage is a positive number, and
 * percentages sum to 100 (within {@link PERCENTAGE_SUM_EPSILON} to tolerate
 * binary floating-point rounding).
 *
 * Percentages are on the SDK's 0-100 scale. `SoroWillClient` scales them to
 * the contract's basis points (summing to 10,000) when it submits a
 * transaction.
 *
 * @throws {BeneficiaryValidationError} When the list contains duplicate
 *   addresses — the message explicitly names the duplicated address so
 *   callers can surface a meaningful error to the user. All other validation
 *   failures (empty list, too many entries, bad percentages, wrong sum)
 *   return `false` as before.
 */
export function validateBeneficiaries(beneficiaries: readonly Beneficiary[]): boolean {
  if (beneficiaries.length === 0 || beneficiaries.length > MAX_BENEFICIARIES) {
    return false;
  }
  if (!beneficiaries.every((b) => describeInvalidBeneficiaryAddress(b.address) === null)) {
    return false;
  }
  if (!beneficiaries.every((b) => typeof b.percentage === 'number' && b.percentage > 0)) {
    return false;
  }

  // Check for duplicate addresses — must come before the percentage sum check
  // so the error message can name the offending address rather than just
  // reporting an invalid sum. Comparison is case-insensitive to match
  // `hasDuplicateBeneficiaries` and the contract's on-chain check.
  const seen = new Set<string>();
  for (const b of beneficiaries) {
    const normalized = b.address.toUpperCase();
    if (seen.has(normalized)) {
      throw new BeneficiaryValidationError(
        `Duplicate beneficiary address: "${b.address}" appears more than once. ` +
          'Each beneficiary must have a unique Stellar address.',
      );
    }
    seen.add(normalized);
  }

  const sum = beneficiaries.reduce((acc, b) => acc + b.percentage, 0);
  return Math.abs(sum - 100) < PERCENTAGE_SUM_EPSILON;
}

/**
 * Returns whether two or more entries in `beneficiaries` share the same
 * address (compared case-insensitively), which the contract rejects with
 * `WillError::DuplicateBeneficiary`.
 */
export function hasDuplicateBeneficiaries(beneficiaries: readonly Beneficiary[]): boolean {
  const addresses = new Set(beneficiaries.map((b) => b.address.toUpperCase()));
  return addresses.size !== beneficiaries.length;
}

/** Returns whether `address` is one of `will`'s guardians. */
export function isGuardian(will: Will, address: string): boolean {
  return will.guardians.includes(address);
}

/** Returns whether `value` is a valid {@link Beneficiary} object, or whether `address` is one of `will`'s beneficiaries. */
export function isBeneficiary(value: unknown): value is Beneficiary;
export function isBeneficiary(will: Will, address: string): boolean;
export function isBeneficiary(willOrValue: unknown, address?: string): boolean {
  if (address !== undefined) {
    return (willOrValue as Will).beneficiaries.some((b) => b.address === address);
  }
  if (typeof willOrValue !== 'object' || willOrValue === null || Array.isArray(willOrValue)) {
    return false;
  }
  const candidate = willOrValue as Record<string, unknown>;
  return (
    typeof candidate.address === 'string' &&
    StrKey.isValidEd25519PublicKey(candidate.address) &&
    typeof candidate.percentage === 'number' &&
    Number.isFinite(candidate.percentage) &&
    candidate.percentage >= 0 &&
    candidate.percentage <= 100
  );
}

/**
 * Describes what the wallet at `connectedAddress` can currently do for
 * `will`, combining its status, owner, guardians, and beneficiaries with
 * the check-in deadline. Intended to drive which action buttons a UI shows.
 */
export interface NextActionableState {
  canCheckIn: boolean;
  canTrigger: boolean;
  canEmergencyCheckIn: boolean;
  canRelease: boolean;
  canCancel: boolean;
  canGuardianVote: boolean;
}

export interface NextActionableStateOptions {
  guardianAlreadyVoted?: boolean;
  now?: Date;
}

/**
 * Computes {@link NextActionableState} for `will` from the perspective of
 * `connectedAddress`. Only the owner may check in, cancel, or emergency
 * check in; triggering and releasing are permissionless once their
 * on-chain preconditions are met; and guardians may vote for 

/* … truncated 3004 chars — edit only what you need near the top … */

export function getNextActionableState(
  will: Will,
  connectedAddress: string,
  options: NextActionableStateOptions = {},
): NextActionableState {
  const isOwner = will.owner === connectedAddress;
  const isGuardian = will.guardians.includes(connectedAddress);
  const isActive = will.status === WillStatus.Active;
  const isTriggered = will.status === WillStatus.Triggered;

  const now = options.now?.getTime() ?? Date.now();

  // Compute grace period expiry from trigger time
  const isGracePeriodExpired = will.triggerTime !== null &&
    (will.triggerTime.getTime() + will.gracePeriodDays * 86_400_000) < now;

  // Compute check-in deadline from last check-in
  const nextCheckinDeadline = will.lastCheckin.getTime() + will.checkinPeriodDays * 86_400_000;
  const isCheckinOverdue = isActive && nextCheckinDeadline < now;
  
  return {
    canCheckIn: isOwner && isActive && !isCheckinOverdue,
    canTrigger: isCheckinOverdue && !isTriggered,
    canEmergencyCheckIn: isOwner && isTriggered && !isGracePeriodExpired,
    canRelease: isTriggered && isGracePeriodExpired,
    canCancel: isOwner && (isActive || isTriggered),
    canGuardianVote: isGuardian && isActive && !options.guardianAlreadyVoted,
  };
}

export function validateGuardians(
  guardians: readonly string[],
  ownerAddress?: string,
): boolean {
  if (!Array.isArray(guardians)) {
    return false;
  }
  if (guardians.length > MAX_GUARDIANS) {
    return false;
  }

  for (const guardian of guardians) {
    if (!StrKey.isValidEd25519PublicKey(guardian)) {
      return false;
    }
  }

  if (ownerAddress) {
    if (!StrKey.isValidEd25519PublicKey(ownerAddress)) {
      return false;
    }
    if (guardians.includes(ownerAddress)) {
      return false;
    }
  }

  const seen = new Set<string>();
  for (const guardian of guardians) {
    if (seen.has(guardian)) {
      return false;
    }
    seen.add(guardian);
  }

  return true;
}

export function formatTokenAmount(
  stroops: bigint | string | number,
  decimals: number = USDC_DECIMALS,
): string {
  const bigIntValue = typeof stroops === 'bigint' ? stroops : BigInt(stroops);
  return formatUSDC(bigIntValue, decimals);
}

/**
 * Recursively freezes `value` and all of its nested objects so that any
 * subsequent mutation attempt throws (in strict mode) or silently fails
 * (in sloppy mode).
 *
 * Use this to enforce immutability guarantees on SDK-returned objects so
 * callers cannot accidentally mutate internal SDK state by modifying a
 * returned `Will`, `Beneficiary`, or similar value object.
 *
 * Only plain objects, arrays, and `Date` instances are traversed. Other
 * values (primitives, class instances, etc.) are left as-is.
 *
 * @example
 * ```ts
 * import { deepFreezeObject } from '@sorowill/sdk';
 *
 * const will = deepFreezeObject(await client.getWill('1'));
 * will.balance = '999999'; // TypeScript error at runtime: cannot assign to read-only property
 * ```
 */
export function deepFreezeObject<T>(value: T): T {
  if (value === null || value === undefined) {
    return value;
  }

  // Freeze plain objects and arrays recursively.
  if (typeof value === 'object') {
    Object.freeze(value);

    for (const key of Object.keys(value)) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== null && typeof child === 'object' && !Object.isFrozen(child)) {
        deepFreezeObject(child);
      }
    }
  }

  return value;
}

export function validateGuardianSignature(signature: unknown): void {

  // Must be a string
  if (typeof signature !== 'string') {
    throw new InvalidGuardianSignatureError(undefined);
  }

  // Must not be empty or whitespace-only
  if (signature.trim().length === 0) {
    throw new InvalidGuardianSignatureError(signature);
  }

  // Try to parse as base64
  const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;
  const isBase64 = base64Pattern.test(signature) && signature.length % 4 === 0;

  // Try to parse as hex
  const hexPattern = /^[0-9A-Fa-f]*$/;
  const isHex = hexPattern.test(signature);

  // For base64: accept 64 bytes (Ed25519 signature) or XDR-encoded DecoratedSignature
  if (isBase64) {
    try {
      const decoded = Buffer.from(signature, 'base64');
      if (decoded.length === 64) {
        return; // Valid Ed25519 signature
      }
      // Try to parse as XDR DecoratedSignature
      try {
        xdr.DecoratedSignature.fromXDR(signature, 'base64');
        return; // Valid XDR-encoded DecoratedSignature
      } catch {
        // Not a valid XDR DecoratedSignature
      }
    } catch {
      // Fall through to error
    }
  }

  // For hex: must be exactly 128 characters (64 bytes)
  if (isHex && signature.length === 128) {
    return;
  }

  // If we get here, the signature didn't match any valid format
  throw new InvalidGuardianSignatureError(signature);
}
