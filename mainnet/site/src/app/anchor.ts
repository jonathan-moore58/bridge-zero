import { keccak256 } from "../lib/hashes.ts";
import { bytesToHex, hexToBytes, type Hex } from "../lib/hex.ts";
import { V3_GENESIS } from "./substrate/account.ts";
import type { Log } from "./inspection/checks.ts";

// Only a reviewed deployment may be pinned in source. No storage or URL overrides.
export const ANCHOR: Hex | null = null;
export const ANCHOR_HASH = "0xbf6c588437479fcfbfaf0a5e98fe61f03dc82036b8b4bd0fb261c9ed5c77768b";
export function checkRuntime(code: Hex) {
  // Revive may wrap the 23 bytes in a SCALE compact-length prefix.
  const raw = code.length === 50 && code.startsWith("0x5c") ? "0x" + code.slice(4) : code;
  if (raw.length !== 48 || bytesToHex(keccak256(hexToBytes(raw))) !== ANCHOR_HASH)
    throw Error("Receipt contract code mismatch.");
}
export function digestOK(s: string): s is Hex {
  return /^0x[0-9a-f]{64}$/.test(s) && BigInt(s) !== 0n;
}
// Commit to transaction identities, independent of changing chain height, RPC fields or UI text.
export function fingerprint(pot?: Hex, bsc?: Hex): Hex {
  if ((!pot && !bsc) || (pot !== undefined && !digestOK(pot)) || (bsc !== undefined && !digestOK(bsc)))
    throw Error("Invalid receipt references.");
  const text = ["BridgeZero/receipt/v1", V3_GENESIS, pot ?? "-", "56", bsc ?? "-"].join("\n");
  return bytesToHex(keccak256(new TextEncoder().encode(text)));
}
export function matchLog(address: Hex, publisher: Hex, digest: Hex, logs: Log[]) {
  const topic = "0x" + publisher.slice(2).padStart(64, "0");
  return (
    digestOK(digest) &&
    logs.length === 1 &&
    logs[0]?.address === address &&
    logs[0].topics.length === 2 &&
    logs[0].topics[0] === topic &&
    logs[0].topics[1] === digest &&
    logs[0].data === "0x"
  );
}
