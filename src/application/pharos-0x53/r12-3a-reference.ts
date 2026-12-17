/**
 * RAKSA — R12.3a INDEPENDENT REFERENCE IMPLEMENTATION (validation-only)
 *
 * ── WHAT THIS FILE IS ───────────────────────────────────────────────────
 * A second, independently written implementation of the Pharos 0x53
 * serialization, hashing, and sender-recovery rules, used ONLY as an oracle by
 * `r12-3a-differential.test.ts`.
 *
 * It exists so that RAKSA's output can be compared against something that is
 * not RAKSA. Every rule below was written from the specification text
 * (`PharosNetwork/pharos-proposal@64682a4`, `proposals/sponsored_transaction.md`)
 * and the RLP specification — NOT by reading RAKSA's implementation and
 * restating it.
 *
 * ── INDEPENDENCE CONSTRAINTS (enforced, not asserted) ───────────────────
 *  1. This file imports NO RAKSA module. Its only imports are `@noble/hashes`
 *     and `@noble/curves` — a different cryptographic stack from RAKSA, which
 *     uses `viem`. `r12-3a-differential.test.ts` reads this file's own source
 *     and asserts that no `pharos-0x53` or `native-sponsored-transaction`
 *     import exists, so the claim is mechanically checked rather than trusted.
 *  2. It has its OWN RLP encoder and OWN RLP decoder. It does not call RAKSA's
 *     decoder, nor the frozen encoder.
 *  3. It has its OWN digest construction and its OWN ECDSA recovery.
 *
 * ── SCOPE / STATUS ──────────────────────────────────────────────────────
 * VALIDATION-ONLY ARTIFACT. It is NOT exported from `pharos-0x53/index.ts`, is
 * not imported by any production module, and is not a protocol capability of
 * RAKSA. It is compiled only because `tsconfig.json` includes every file under
 * `src` and `tsconfig.json` is frozen. It must not be treated as a production
 * surface.
 *
 * No network, no keys, no signing, no chain access.
 */

import { keccak_256 } from '@noble/hashes/sha3';
import { secp256k1 } from '@noble/curves/secp256k1';

/* ════════════════════════════════════════════════════════════════════════
 * Byte / hex helpers
 * ════════════════════════════════════════════════════════════════════════ */

/** Concatenate byte arrays. */
export function cat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Big-endian minimal byte representation of a non-negative integer. */
export function minimalBytes(value: bigint): Uint8Array {
  if (value < 0n) throw new Error('negative integer');
  if (value === 0n) return new Uint8Array(0);
  let hex = value.toString(16);
  if (hex.length % 2 !== 0) hex = `0${hex}`;
  return fromHex(`0x${hex}`);
}

/** Parse `0x`-prefixed hex (even length) into bytes. */
export function fromHex(value: string): Uint8Array {
  const body = value.startsWith('0x') ? value.slice(2) : value;
  if (body.length % 2 !== 0) throw new Error('odd-length hex');
  const out = new Uint8Array(body.length / 2);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = Number.parseInt(body.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

/** Lower-case `0x` hex. */
export function toHex(bytes: Uint8Array): string {
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/* ════════════════════════════════════════════════════════════════════════
 * Independent RLP encoder (written from the RLP specification)
 *
 * ── VALUE TREE, NOT PRE-ENCODED ITEMS ───────────────────────────────────
 * `rlpEncode` takes a VALUE tree and encodes it recursively:
 *
 *     bigint          -> minimal big-endian byte string, then encoded
 *     Uint8Array      -> a byte string
 *     readonly array  -> a list of values
 *
 * The distinction matters. An earlier draft of this file passed
 * already-encoded byte arrays into `rlpEncode` and re-encoded them, which
 * silently double-encoded every field (nonce 0 became `0x81 0x80` instead of
 * `0x80`). The differential suite caught it immediately as a Tier-2-vs-SPEC
 * mismatch. Keeping the encoder value-based makes that class of error
 * unrepresentable rather than merely unlikely.
 * ════════════════════════════════════════════════════════════════════════ */

/** A value to RLP-encode: integer, byte string, or list of values. */
export type RefValue = bigint | Uint8Array | readonly RefValue[];

/** Encode a byte string as an RLP string item. */
function encodeBytes(item: Uint8Array): Uint8Array {
  // A single byte below 0x80 encodes as itself.
  if (item.length === 1 && item[0] <= 0x7f) return item;
  if (item.length <= 55) return cat([Uint8Array.of(0x80 + item.length), item]);
  const lengthBytes = minimalBytes(BigInt(item.length));
  return cat([Uint8Array.of(0xb7 + lengthBytes.length), lengthBytes, item]);
}

/** Encode a value tree as RLP. */
export function rlpEncode(value: RefValue): Uint8Array {
  if (typeof value === 'bigint') return encodeBytes(minimalBytes(value));
  if (value instanceof Uint8Array) return encodeBytes(value);

  const payload = cat(value.map(rlpEncode));
  if (payload.length <= 55) return cat([Uint8Array.of(0xc0 + payload.length), payload]);
  const lengthBytes = minimalBytes(BigInt(payload.length));
  return cat([Uint8Array.of(0xf7 + lengthBytes.length), lengthBytes, payload]);
}

/** Raw bytes of a `0x` hex string, as a value. */
export function bytesOf(hexValue: string): Uint8Array {
  return fromHex(hexValue);
}

/* ════════════════════════════════════════════════════════════════════════
 * Independent RLP decoder (canonical-form strict, written from the RLP spec)
 *
 * Returns a `RefValue`-compatible tree of `Uint8Array` leaves and arrays, so a
 * decoded tree can be re-encoded directly by `rlpEncode`. Used to obtain an
 * expected structure to compare RAKSA's decoded output against.
 * ════════════════════════════════════════════════════════════════════════ */

interface Cursor {
  readonly bytes: Uint8Array;
  pos: number;
}

function readLength(cursor: Cursor, lengthOfLength: number): number {
  if (lengthOfLength === 0) throw new Error('rlp: zero length-of-length');
  if (cursor.pos + lengthOfLength > cursor.bytes.length) throw new Error('rlp: truncated length');
  if (cursor.bytes[cursor.pos] === 0x00) throw new Error('rlp: non-minimal length');
  let length = 0;
  for (let index = 0; index < lengthOfLength; index += 1) {
    length = length * 256 + cursor.bytes[cursor.pos + index];
  }
  cursor.pos += lengthOfLength;
  if (length < 56) throw new Error('rlp: long form used for short payload');
  return length;
}

function readItem(cursor: Cursor): RefValue {
  if (cursor.pos >= cursor.bytes.length) throw new Error('rlp: truncated');
  const prefix = cursor.bytes[cursor.pos];

  if (prefix <= 0x7f) {
    cursor.pos += 1;
    return cursor.bytes.slice(cursor.pos - 1, cursor.pos);
  }

  if (prefix <= 0xb7) {
    const length = prefix - 0x80;
    const start = cursor.pos + 1;
    const end = start + length;
    if (end > cursor.bytes.length) throw new Error('rlp: truncated string');
    if (length === 1 && cursor.bytes[start] <= 0x7f) {
      throw new Error('rlp: non-canonical single byte');
    }
    cursor.pos = end;
    return cursor.bytes.slice(start, end);
  }

  if (prefix <= 0xbf) {
    cursor.pos += 1;
    const length = readLength(cursor, prefix - 0xb7);
    const start = cursor.pos;
    const end = start + length;
    if (end > cursor.bytes.length) throw new Error('rlp: truncated long string');
    cursor.pos = end;
    return cursor.bytes.slice(start, end);
  }

  if (prefix <= 0xf7) {
    const payloadLength = prefix - 0xc0;
    cursor.pos += 1;
    return readList(cursor, cursor.pos + payloadLength);
  }

  cursor.pos += 1;
  const payloadLength = readLength(cursor, prefix - 0xf7);
  const end = cursor.pos + payloadLength;
  if (end > cursor.bytes.length) throw new Error('rlp: truncated long list');
  return readList(cursor, end);
}

function readList(cursor: Cursor, end: number): RefValue {
  const items: RefValue[] = [];
  while (cursor.pos < end) {
    const item = readItem(cursor);
    if (cursor.pos > end) throw new Error('rlp: element overran list');
    items.push(item);
  }
  if (cursor.pos !== end) throw new Error('rlp: list not consumed exactly');
  return items;
}

/** Decode exactly one RLP item, rejecting trailing bytes. */
export function rlpDecode(bytes: Uint8Array): RefValue {
  const cursor: Cursor = { bytes, pos: 0 };
  const item = readItem(cursor);
  if (cursor.pos !== bytes.length) throw new Error('rlp: trailing bytes');
  return item;
}

/* ════════════════════════════════════════════════════════════════════════
 * Protocol constants and field model
 * ════════════════════════════════════════════════════════════════════════ */

/** `TX_TYPE` (EIP-2718 type byte). */
export const REF_TX_TYPE = 0x53;

/** `PAYER_AUTHORIZATION_MAGIC` — domain separator for the payer digest. */
export const REF_PAYER_MAGIC = 0x00;

/** The 14-field transaction shape used by the reference. */
export interface RefTransaction {
  readonly chainId: bigint;
  readonly nonce: bigint;
  readonly maxPriorityFeePerGas: bigint;
  readonly maxFeePerGas: bigint;
  readonly gasLimit: bigint;
  /** `null` encodes the empty string, i.e. contract creation. */
  readonly to: string | null;
  readonly value: bigint;
  readonly data: string;
  readonly accessList: readonly {
    readonly address: string;
    readonly storageKeys: readonly string[];
  }[];
  readonly payer: string;
  readonly payerData: string;
  readonly yParity: bigint;
  readonly r: bigint;
  readonly s: bigint;
}

/** Address as a value; `null` means the empty string (contract creation). */
function addressValue(address: string | null): Uint8Array {
  return address === null || address === '' ? new Uint8Array(0) : fromHex(address);
}

/** Access list as a value tree. */
function accessListValue(accessList: RefTransaction['accessList']): RefValue {
  return accessList.map((entry) => [
    addressValue(entry.address),
    entry.storageKeys.map((key) => fromHex(key)),
  ]);
}

/* ════════════════════════════════════════════════════════════════════════
 * Digests, hash, envelope — built from the SPEC text
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * `sender_digest = keccak256(TX_TYPE ‖ rlp([chain_id … payer_data]))`
 * — 11 fields, signature excluded (SPEC §Sender authorization).
 */
export function refSenderDigest(tx: RefTransaction): Uint8Array {
  const payload = rlpEncode([
    tx.chainId,
    tx.nonce,
    tx.maxPriorityFeePerGas,
    tx.maxFeePerGas,
    tx.gasLimit,
    addressValue(tx.to),
    tx.value,
    fromHex(tx.data),
    accessListValue(tx.accessList),
    addressValue(tx.payer),
    fromHex(tx.payerData),
  ]);
  return keccak_256(cat([Uint8Array.of(REF_TX_TYPE), payload]));
}

/**
 * `payer_digest = keccak256(TX_TYPE ‖ 0x00 ‖ rlp([chain_id, sender, nonce,
 * max_priority_fee_per_gas, max_fee_per_gas, gas_limit]))`
 * — SPEC §Payer authorization. Included so the two signing domains can be
 * shown to be distinct; R12.3a does not validate payer authorization itself.
 */
export function refPayerDigest(tx: RefTransaction, sender: string): Uint8Array {
  const payload = rlpEncode([
    tx.chainId,
    fromHex(sender),
    tx.nonce,
    tx.maxPriorityFeePerGas,
    tx.maxFeePerGas,
    tx.gasLimit,
  ]);
  return keccak_256(cat([Uint8Array.of(REF_TX_TYPE, REF_PAYER_MAGIC), payload]));
}

/**
 * `transaction_hash = keccak256(TX_TYPE ‖ rlp(14 fields))` — the COMPLETE
 * typed envelope, signature included (SPEC §Test Cases + KIT `hash`).
 */
export function refTransactionHash(envelope: Uint8Array): Uint8Array {
  return keccak_256(envelope);
}

/** Serialize the complete signed envelope. */
export function refSerialize(tx: RefTransaction): Uint8Array {
  return cat([
    Uint8Array.of(REF_TX_TYPE),
    rlpEncode([
      tx.chainId,
      tx.nonce,
      tx.maxPriorityFeePerGas,
      tx.maxFeePerGas,
      tx.gasLimit,
      addressValue(tx.to),
      tx.value,
      fromHex(tx.data),
      accessListValue(tx.accessList),
      addressValue(tx.payer),
      fromHex(tx.payerData),
      tx.yParity,
      tx.r,
      tx.s,
    ]),
  ]);
}

/* ════════════════════════════════════════════════════════════════════════
 * Independent ECDSA public-key recovery (SPEC §Sender authorization)
 *
 * Steps, each explicit:
 *   1. `R = recover(r, s, yParity, digest)` via @noble/curves (not viem).
 *   2. `pubkey = R.toRawBytes(false)` — 65 bytes, `04 ‖ X ‖ Y`.
 *   3. `address = keccak256(X ‖ Y)[12:]` — last 20 bytes.
 * ════════════════════════════════════════════════════════════════════════ */

/** Recover the signer address from a digest and `(r, s, yParity)`. */
export function refRecoverSender(
  digest: Uint8Array,
  yParity: bigint,
  r: bigint,
  s: bigint,
): string {
  // `addRecoveryBit` attaches the recovery id; `recoverPublicKey` then solves
  // for R = (r, s, yParity) and returns the signer's public key.
  const signature = new secp256k1.Signature(r, s).addRecoveryBit(Number(yParity));
  const publicKey = signature.recoverPublicKey(digest);
  const uncompressed = publicKey.toRawBytes(false);
  const addressBytes = keccak_256(uncompressed.slice(1)).slice(12);
  return toHex(addressBytes);
}

/** secp256k1 curve order `n`. */
export const REF_SECP256K1_N =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** `n / 2` — the EIP-2 low-s boundary. */
export const REF_HALF_N = REF_SECP256K1_N / 2n;

/* ════════════════════════════════════════════════════════════════════════
 * The official fixture, expressed in this module's own model
 *
 * Values transcribed from SPEC §Test Cases. The EXPECTED constants are in the
 * test file, so this module never asserts anything about itself.
 * ════════════════════════════════════════════════════════════════════════ */

/** Official fixture as a reference transaction struct. */
export const REF_OFFICIAL_FIXTURE: RefTransaction = {
  chainId: 1337n,
  nonce: 0n,
  maxPriorityFeePerGas: 1n,
  maxFeePerGas: 10n,
  gasLimit: 50000n,
  to: null,
  value: 0n,
  data: '0x6000',
  accessList: [],
  payer: '0x1563915e194d8cfba1943570603f7606a3115508',
  payerData:
    '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a97868' +
    '13be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00',
  yParity: 1n,
  r: 0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0n,
  s: 0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441ebn,
};
