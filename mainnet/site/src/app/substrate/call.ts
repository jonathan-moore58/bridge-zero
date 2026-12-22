import { bytesToHex, concatBytes, hexToBytes, type Hex } from "../../lib/hex.ts";

export { V3_GENESIS } from "./account.ts";

/** Revive.call: pallet 80, call 1 (V3's metadata, spec 3002). */
export const REVIVE_CALL: Hex = "0x5001";

/** POT on the Substrate side: 14 decimals. revive.call's value is in these units; the contract sees it times 10,000 (NativeToEthRatio). */
export const NATIVE_DECIMALS = 14;

/** The extrinsic's mortal era: 64 blocks, about 6.4 minutes of V3's 6 s blocks. */
export const ERA_PERIOD = 64;

/** SCALE's compact encoding of an unsigned integer. */
export function compact(n: bigint): Uint8Array {
  if (n < 0n) throw new RangeError("compact of a negative number");
  if (n < 1n << 6n) return Uint8Array.of(Number(n << 2n));
  if (n < 1n << 14n) {
    const v = Number((n << 2n) | 1n);
    return Uint8Array.of(v & 0xff, v >> 8);
  }
  if (n < 1n << 30n) {
    const v = (n << 2n) | 2n;
    return Uint8Array.of(Number(v & 0xffn), Number((v >> 8n) & 0xffn), Number((v >> 16n) & 0xffn), Number((v >> 24n) & 0xffn));
  }
  const bytes: number[] = [];
  for (let x = n; x > 0n; x >>= 8n) bytes.push(Number(x & 0xffn));
  if (bytes.length > 67) throw new RangeError("compact of a number over 536 bits");
  return Uint8Array.from([((bytes.length - 4) << 2) | 3, ...bytes]);
}

/** What a request's revive.call carries. Amounts in native units (14 decimals). */
export interface RouteCall {
  contract: Hex;
  value: bigint;
  refTime: bigint;
  proofSize: bigint;
  depositLimit: bigint;
  data: Hex;
}

/** Revive.call(dest: H160, value: Compact<u128>, weight_limit: {Compact<u64>, Compact<u64>}, storage_deposit_limit: Compact<u128>, data: Vec<u8>). */
export function reviveCall(c: RouteCall): Hex {
  const dest = hexToBytes(c.contract);
  const data = hexToBytes(c.data);
  if (dest.length !== 20) throw new RangeError("the contract's address is 20 bytes");
  return bytesToHex(concatBytes(hexToBytes(REVIVE_CALL), dest, compact(c.value), compact(c.refTime), compact(c.proofSize), compact(c.depositLimit), compact(BigInt(data.length)), data));
}

// ---------------------------------------------------------------------------------------------
// The dry run: reviveApi.call(origin, dest, value, None, None, data), read in its JSON form

/** The SignerPayloadJSON polkadot{.js}-style wallets take (the fields this page checks). */
export interface PayloadJson {
  address: string;
  blockHash: string;
  blockNumber: string;
  era: string;
  genesisHash: string;
  method: string;
  nonce: string;
  specVersion: string;
  tip: string;
  transactionVersion: string;
  signedExtensions: string[];
  version: number;
  withSignedTransaction?: boolean;
  mode?: number;
  metadataHash?: string | null;
  assetId?: string | null;
}

/** What the page expects the wallet to be asked: the account, the call, the chain. */
export interface PayloadExpect {
  address: string;
  call: Hex;
  genesis: Hex;
}

/**
 * Whether the payload @polkadot/api built for the wallet is the request the page checked: from the
 * account, this exact call, on V3, mortal, no tip, and the wallet allowed to add what it must
 * (a metadata hash) as long as the call stays. Null when it is; else what differs.
 */
export function payloadProblem(p: PayloadJson, e: PayloadExpect): string | null {
  if (p.address !== e.address) return `it names ${p.address}, not ${e.address}`;
  if (p.method.toLowerCase() !== e.call.toLowerCase()) return "its call is not the request this page checked";
  if (p.genesisHash.toLowerCase() !== e.genesis.toLowerCase()) return "it is for another chain than Portaldot V3";
  if (!/^0x[0-9a-fA-F]{4}$/.test(p.era)) return "its era is not a mortal one";
  if (BigInt(p.tip) !== 0n) return "it carries a tip";
  if (!/^0x[0-9a-fA-F]+$/.test(p.nonce) || !/^0x[0-9a-fA-F]+$/.test(p.blockNumber)) return "its nonce or block does not read";
  return null;
}
