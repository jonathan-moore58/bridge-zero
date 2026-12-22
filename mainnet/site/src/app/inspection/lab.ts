// Local adversarial fixtures exercise exactly the receipt checks used by Verify.
import { eventTopic } from "../../lib/hashes.ts";
import type { Hex } from "../../lib/hex.ts";
import { WPOT } from "../pricing.ts";
import { bscLegs, checkReceipt, compare, CUSTODY, type Block, type Evidence, type Receipt } from "./checks.ts";
const hash = ("0x" + "11".repeat(32)) as Hex;
const other = ("0x" + "22".repeat(32)) as Hex;
const recipient = "0x" + "55".repeat(20);
const topic = (s: string) => "0x" + s.slice(2).padStart(64, "0");
const amount = 5n * 10n ** 18n;
export const scenarios = [
  "Changed transaction hash",
  "Imitation WPOT",
  "Wrong recipient",
  "Changed payout",
  "Duplicate log",
  "Unfinalized block",
  "Forked block",
  "Failed transaction",
] as const;
export type Scenario = (typeof scenarios)[number];

export function challenge(change?: Scenario) {
  const block: Block = { hash: other, number: "0x64", timestamp: "0x20", transactions: [hash] };
  const receipt: Receipt = {
    blockHash: other,
    blockNumber: "0x64",
    transactionIndex: "0x0",
    transactionHash: hash,
    from: CUSTODY,
    to: WPOT,
    status: "0x1",
    logs: [
      {
        address: WPOT,
        topics: [eventTopic("Transfer(address,address,uint256)"), topic(CUSTODY), topic(recipient)],
        data: "0x" + amount.toString(16).padStart(64, "0"),
        removed: false,
        transactionHash: hash,
        blockHash: other,
        logIndex: "0x0",
      },
    ],
  };
  let finalized = 102;
  const log = receipt.logs[0]!;
  switch (change) {
    case "Changed transaction hash":
      receipt.transactionHash = other;
      break;
    case "Imitation WPOT":
      log.address = recipient;
      break;
    case "Wrong recipient":
      log.topics[2] = topic(WPOT);
      break;
    case "Changed payout":
      log.data = "0x" + (amount - 1n).toString(16).padStart(64, "0");
      break;
    case "Duplicate log":
      receipt.logs.push({ ...log });
      break;
    case "Unfinalized block":
      finalized = 99;
      break;
    case "Forked block":
      block.hash = hash;
      break;
    case "Failed transaction":
      receipt.status = "0x0";
      break;
  }
  checkReceipt(hash, receipt, block, finalized);
  const bsc: Evidence = { mode: "bsc", hash, height: 100, finalized, time: 32, index: 0, legs: bscLegs(receipt) };
  const pot: Evidence = {
    mode: "pot",
    hash: other,
    height: 10,
    finalized: 15,
    time: 20,
    index: 1,
    legs: [{ kind: "deposit", from: "sender", to: "custody", amount: 500000000000000n, token: "POT" }],
  };
  return compare(bsc, pot, recipient, "5");
}
