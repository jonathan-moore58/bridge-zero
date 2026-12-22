import { blake2b512, keccak256 } from "../../lib/hashes.ts";
import { bytesToHex, concatBytes, equalBytes, type Hex } from "../../lib/hex.ts";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Portaldot's SS58 prefix (V3's system_properties: ss58Format 42). */
export const SS58_PREFIX = 42;

export const V3_GENESIS: Hex = "0x6e7f1f24628d2fa3a1ac81a8b45157c63b1037fee4123a7664aae2c55cdbbc36";

/** Base58 to bytes, leading "1"s as zero bytes; null for a character outside the alphabet. */
export function base58Decode(text: string): Uint8Array | null {
  let n = 0n;
  for (const c of text) {
    const v = ALPHABET.indexOf(c);
    if (v < 0) return null;
    n = n * 58n + BigInt(v);
  }
  const body: number[] = [];
  for (; n > 0n; n >>= 8n) body.unshift(Number(n & 0xffn));
  let zeros = 0;
  while (zeros < text.length && text[zeros] === "1") zeros++;
  return Uint8Array.from([...new Array<number>(zeros).fill(0), ...body]);
}

/**
 * The account id of an SS58 address of a 32-byte key with a one-byte prefix, its checksum checked
 * (blake2b-512 of "SS58PRE", the prefix and the key, its first two bytes); null for anything else.
 */
export function accountIdOf(address: string): { id: Uint8Array; prefix: number } | null {
  const raw = base58Decode(address.trim());
  if (!raw || raw.length !== 35) return null;
  const prefix = raw[0] ?? 255;
  if (prefix > 63) return null;
  const sum = blake2b512(concatBytes(new TextEncoder().encode("SS58PRE"), raw.subarray(0, 33))).subarray(0, 2);
  if (!equalBytes(sum, raw.subarray(33))) return null;
  return { id: raw.slice(1, 33), prefix };
}

/** An account id that stands for an Ethereum address on V3: its H160 followed by twelve 0xEE bytes. */
export const ethDerived = (id: Uint8Array): boolean => id.length === 32 && id.subarray(20).every((b) => b === 0xee);

/**
 * pallet-revive's address of an account (AutoMap): keccak-256 of the 32 bytes, its last 20, as the
 * contract sees msg.sender; the first 20 bytes for an account that stands for an Ethereum address.
 * reviveApi.address gives the same for every account checked on V3 (Oct 27).
 */
export function reviveAddress(id: Uint8Array): Hex {
  if (id.length !== 32) throw new RangeError(`an account id is 32 bytes, got ${id.length}`);
  return bytesToHex(ethDerived(id) ? id.subarray(0, 20) : keccak256(id).subarray(12));
}

/** The contract's sender for a call signed by this SS58 address, lower case; null when it does not read as one. */
export function senderOf(address: string): Hex | null {
  const a = accountIdOf(address);
  return a ? reviveAddress(a.id) : null;
}

/** 5Grw…utQY. */
export const shortSs58 = (address: string): string => (address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address);
