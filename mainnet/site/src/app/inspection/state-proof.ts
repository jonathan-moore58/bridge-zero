import { provenValue } from "../../lib/proof/trie.ts";
import { equalBytes, hexToBytes } from "../../lib/hex.ts";
// Twox128(System) ++ Twox128(Events)
export const EVENTS = "0x26aa394eea5630e07c48ae0c9558cef780d41e5e16056765bc8461851072c9d7";
export function verifyEvents(root: string, nodes: string[], key: string, raw: Uint8Array) {
  if (
    key !== EVENTS ||
    nodes.length === 0 ||
    nodes.length > 128 ||
    nodes.reduce((n, x) => n + x.length, 0) > 16_777_216
  )
    throw Error("Invalid V3 event proof.");
  const value = provenValue(hexToBytes(root), nodes.map(hexToBytes), hexToBytes(key), "V3 events");
  if (!equalBytes(value, raw)) throw Error("Event bytes differ from the V3 state proof.");
}
