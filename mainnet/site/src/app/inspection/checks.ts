import { eventTopic } from "../../lib/hashes.ts";
import { checksum } from "../../lib/display.ts";
import { decode } from "../../lib/abi.ts";
import type { Hex } from "../../lib/hex.ts";
import { formatUnits } from "../../lib/format.ts";
import { PAIR, GAS_PAIR, WPOT, WBNB, USDT, quantity } from "../pricing.ts";
import { accountIdOf } from "../substrate/account.ts";

export const CUSTODY = "0x3c255f8068b923eaa986ea0c4836702a08ce181a";
export const SENDER = "0x7ad5141ee3ed7771f6f89088df26c24ce5de900d";
export const ACCOUNT = "5DFSpdFBFU1eXYUKf6887djpFAhrEuzgUEDHHb9ksi2javoo";

const TRANSFER = eventTopic("Transfer(address,address,uint256)");
const SWAP = eventTopic("Swap(address,uint256,uint256,uint256,uint256,address)");
const PAYMENT = "0x25b1def1215edffc3dd33e3a84ecbebb3f592728a744552e758ee1412c7ec237";

export type Mode = "bsc" | "pot" | "compare" | "anchor";
export const modes: Record<Mode, string> = {
  bsc: "BSC",
  pot: "Portaldot",
  compare: "Compare legs",
  anchor: "Fingerprint",
};
export const examples = {
  swap: "0x233afbac963304e21ac572509353fda8f2076accdc3e6344540ba5362a777696",
  bsc: "0x82de3908d6a89692c91436aee95d7549855bbfb72407fa0891e8b3d7ed8252c9",
  pot: "0x5354f6016ea0f7536df9ccbdf7483e2ee497ee136fdeee0142eeff4d6960a2c6",
} as const;
export const isHash = (s: string): s is Hex => /^0x[0-9a-f]{64}$/.test(s);
export function ensure(ok: unknown, why: string): asserts ok {
  if (!ok) throw Error(why);
}

export interface Leg {
  kind: "deposit" | "payout" | "swap" | "anchor";
  from: string;
  to: string;
  amount: bigint;
  token: "WPOT" | "POT" | "USDT" | "WBNB";
  detail?: string;
}
export interface Evidence {
  mode: Exclude<Mode, "compare">;
  hash: Hex;
  height: number;
  finalized: number;
  time: number;
  index: number;
  legs: Leg[];
  root?: Hex;
  digest?: Hex;
  publisher?: string;
}
export interface Log {
  address: string;
  topics: string[];
  data: string;
}
export interface Receipt {
  transactionHash: Hex;
  blockNumber: Hex;
  blockHash: Hex;
  transactionIndex: Hex;
  from: string;
  to: string;
  status: string;
  logs: (Log & { removed: boolean; transactionHash: string; blockHash: string; logIndex: Hex })[];
}
export interface Block {
  number: Hex;
  timestamp: Hex;
  hash: Hex;
  transactions: Hex[];
}

export function finalBlock(height: number, finalized: number) {
  ensure(
    Number.isSafeInteger(height) && height > 0 && Number.isSafeInteger(finalized) && finalized >= height,
    "Block is not confirmed by the finalized head. Check again later.",
  );
}
export function checkReceipt(hash: Hex, r: Receipt, block: Block, finalized: number) {
  ensure(isHash(hash) && r.transactionHash === hash, "Transaction hash mismatch.");
  ensure(r.status === "0x1", "Transaction failed or has no success status.");
  finalBlock(Number(r.blockNumber), finalized);
  ensure(
    isHash(block.hash) &&
      block.hash === r.blockHash &&
      block.number === r.blockNumber &&
      block.transactions[Number(r.transactionIndex)] === hash,
    "Receipt does not match the canonical block.",
  );
  const seen = new Set<bigint>();
  for (const l of r.logs) {
    ensure(
      l.removed === false && l.transactionHash === hash && l.blockHash === block.hash,
      "Removed or unrelated event.",
    );
    const i = BigInt(l.logIndex);
    ensure(!seen.has(i), "Duplicate event index.");
    seen.add(i);
  }
}
function indexed(word: string | undefined): string {
  ensure(word && /^0x0{24}[0-9a-f]{40}$/.test(word), "Malformed indexed address.");
  return "0x" + word.slice(-40);
}
export function bscLegs(r: Pick<Receipt, "to" | "from"> & { logs: Log[] }): Leg[] {
  const legs: Leg[] = [];
  for (const l of r.logs) {
    if (
      (l.address === PAIR || l.address === GAS_PAIR) &&
      l.topics[0] === SWAP &&
      l.topics.length === 3 &&
      l.data.length === 258
    ) {
      const [a, b, c, d] = decode("uint256,uint256,uint256,uint256", l.data) as [bigint, bigint, bigint, bigint];
      const sold = a > 0n && !b && !c && d > 0n;
      if (!sold && !(!a && b > 0n && c > 0n && !d)) continue;
      const to = indexed(l.topics[2]);
      const output = sold ? d : c;
      const first = l.address === PAIR ? "WPOT" : "USDT";
      const second = l.address === PAIR ? "USDT" : "WBNB";
      const symbol = sold ? second : first;
      const token = { WPOT, USDT, WBNB }[symbol];
      const paid = r.logs.some(
        (p) =>
          p.address === token &&
          p.topics[0] === TRANSFER &&
          p.topics.length === 3 &&
          indexed(p.topics[1]) === l.address &&
          indexed(p.topics[2]) === to &&
          p.data.length === 66 &&
          BigInt(p.data) === output,
      );
      ensure(paid, "Pool output transfer does not match the swap.");
      legs.push({
        kind: "swap",
        from: l.address,
        to,
        amount: output,
        token: symbol,
        detail: formatUnits(sold ? a : b, 18) + " " + (sold ? first : second) + " sold",
      });
    }
    if (l.address !== WPOT || l.topics[0] !== TRANSFER || l.topics.length !== 3 || l.data.length !== 66) continue;
    const from = indexed(l.topics[1]),
      to = indexed(l.topics[2]),
      amount = BigInt(l.data);
    if (amount <= 0n || from === to) continue;
    if (from === CUSTODY && r.from === from && r.to === WPOT)
      legs.push({ kind: "payout", from, to, amount, token: "WPOT" });
    if (to === CUSTODY && r.to === SENDER && r.from === from) {
      const payment = r.logs.some(
        (p) =>
          p.address === SENDER &&
          p.topics.length === 4 &&
          p.topics[0] === PAYMENT &&
          indexed(p.topics[2]) === from &&
          indexed(p.topics[3]) === to &&
          p.data.length >= 322 &&
          p.data.slice(66, 130) === WPOT.slice(2).padStart(64, "0") &&
          BigInt("0x" + p.data.slice(194, 258)) === amount,
      );
      if (payment) legs.push({ kind: "deposit", from, to, amount, token: "WPOT" });
    }
  }
  ensure(legs.length, "No supported iBridge payment, custody payout or supported V2 swap found.");
  return legs;
}
export const describe = (l: Leg) => formatUnits(l.amount, l.token === "POT" ? 14 : 18) + " " + l.token;

export function compare(bsc: Evidence, pot: Evidence, recipient: string, received: string) {
  ensure(bsc.mode === "bsc" && pot.mode === "pot", "Expected BSC and Portaldot mainnet receipts.");
  finalBlock(bsc.height, bsc.finalized);
  finalBlock(pot.height, pot.finalized);
  const inbound = !recipient.startsWith("0x");
  ensure(
    inbound ? recipient.length <= 50 && accountIdOf(recipient)?.prefix === 42 : /^0x[\da-fA-F]{40}$/.test(recipient),
    "Enter a destination SS58 or BSC address.",
  );
  if (!inbound)
    ensure(
      BigInt(recipient) > 0n &&
        (!/[a-f]/.test(recipient.slice(2)) || !/[A-F]/.test(recipient.slice(2)) || checksum(recipient) === recipient),
      "Invalid BSC address checksum.",
    );
  const [src, dst] = inbound ? [bsc, pot] : [pot, bsc];
  const deposits = src.legs.filter((l) => l.kind === "deposit" && l.token === (inbound ? "WPOT" : "POT"));
  ensure(deposits.length === 1, "A single supported deposit is required on the source chain.");
  ensure(dst.time >= src.time && src.time > 0, "Payout predates the deposit or a timestamp is missing.");
  const payouts = dst.legs.filter(
    (l) =>
      l.kind === "payout" &&
      l.token === (inbound ? "POT" : "WPOT") &&
      (inbound ? l.to === recipient : l.to === recipient.toLowerCase()),
  );
  ensure(payouts.length, "No custody payout to the expected recipient.");
  const net = quantity(received, inbound ? 14 : 18);
  const matches = payouts.filter((l) => l.amount === net);
  ensure(matches.length === 1, "Expected amount differs or matching payouts are ambiguous.");
  const sent = deposits[0]!.amount * (inbound ? 1n : 10000n);
  const difference = sent - net * (inbound ? 10000n : 1n);
  ensure(difference >= 0n, "Received amount exceeds the deposit at 1:1.");
  return { deposit: deposits[0]!, payout: matches[0]!, difference: formatUnits(difference, 18) };
}
