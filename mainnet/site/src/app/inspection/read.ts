import { ANCHOR, checkRuntime, matchLog } from "../anchor.ts";
// Read-only. The scanner locates the block. The node must return the same extrinsic hash,
// successful execution and matching events at that exact index in a finalized block.
import { ApiPromise, HttpProvider } from "@polkadot/api";
import { verifyEvents } from "./state-proof.ts";
import type { Hex } from "../../lib/hex.ts";
import { request, AllFailed } from "../../lib/rpc.ts";
import { V3_GENESIS, senderOf } from "../substrate/account.ts";
import { eventTopic } from "../../lib/hashes.ts";
import { WPOT } from "../pricing.ts";
import { bsc, bscHistory, live, scanner } from "./nodes.ts";
import {
  ACCOUNT,
  bscLegs,
  checkReceipt,
  ensure,
  finalBlock,
  isHash,
  type Block,
  type Evidence,
  type Leg,
  type Log,
  type Receipt,
} from "./checks.ts";

function reader(url: string) {
  return async <T>(method: string, params: unknown[]) =>
    (
      await request<T>([{ id: "bsc-live", label: "BSC", url }], method, params, {
        timeoutMs: 12000,
        retries: 0,
        accept: (value) => value != null,
      })
    ).result;
}
const evm = reader(bsc);

// Keep the chain, canonical block and receipt on one RPC. Switch providers
// only for unavailable data. An invalid receipt is always a hard failure.
async function bscRead(hash: Hex): Promise<Evidence> {
  try {
    return await readAt(hash, reader(bscHistory));
  } catch (e) {
    if (!(e instanceof AllFailed)) throw e;
    return readAt(hash, evm);
  }
}
async function readAt(hash: Hex, evm: ReturnType<typeof reader>): Promise<Evidence> {
  const [id, r] = await Promise.all([
    evm<string>("eth_chainId", []),
    evm<Receipt | null>("eth_getTransactionReceipt", [hash]),
  ]);
  ensure(id === "0x38", "Unexpected BSC chain ID.");
  ensure(r, "Receipt unavailable. Check the BSC mainnet hash or retry after inclusion.");
  const [head, block] = await Promise.all([
    evm<Block>("eth_getBlockByNumber", ["finalized", false]),
    evm<Block>("eth_getBlockByNumber", [r.blockNumber, false]),
  ]);
  ensure(head && block, "Missing finalized or historical BSC block.");
  const finalized = Number(head.number);
  checkReceipt(hash, r, block, finalized);
  return {
    mode: "bsc",
    hash,
    height: Number(block.number),
    index: Number(r.transactionIndex),
    finalized,
    time: Number(block.timestamp),
    legs: bscLegs(r),
  };
}

export async function connect() {
  const api = await ApiPromise.create({
    provider: new HttpProvider(live),
    noInitWarn: true,
    signedExtensions: { AuthorizeCall: { extrinsic: {}, payload: {} }, EthSetOrigin: { extrinsic: {}, payload: {} } },
    initWasm: false,
    throwOnConnect: true,
  });
  if (
    api.genesisHash.toHex() !== V3_GENESIS ||
    api.registry.chainDecimals[0] !== 14 ||
    api.consts.revive?.chainId?.toString() !== "780780777"
  ) {
    await api.disconnect();
    throw Error("Unexpected Portaldot network.");
  }
  return api;
}

async function nativeRead(
  mode: "pot" | "anchor",
  hash: Hex,
  payment?: import("../payments/core.ts").Payment,
): Promise<Evidence> {
  if (mode === "anchor") ensure(ANCHOR, "No pinned deployment.");
  const response = await fetch(scanner + "/extrinsics/" + hash, {
    signal: AbortSignal.timeout(12000),
    credentials: "omit",
  });
  ensure(response.ok, "Extrinsic not indexed. Check the network and hash.");
  const record = await response.json();
  const height = record?.indexer?.blockHeight;
  const index = record?.indexer?.extrinsicIndex;
  ensure(
    record?.hash === hash && Number.isSafeInteger(height) && Number.isSafeInteger(index) && index >= 0,
    "Scanner could not locate the exact extrinsic.",
  );
  const api = await connect();
  try {
    const [fin, h] = await Promise.all([api.rpc.chain.getFinalizedHead(), api.rpc.chain.getBlockHash(height)]);
    const finalized = (await api.rpc.chain.getHeader(fin)).number.toNumber();
    finalBlock(height, finalized);
    ensure(h.toHex() === record.indexer.blockHash, "Scanner block differs from the canonical block.");
    const [{ block }, at] = await Promise.all([api.rpc.chain.getBlock(h), api.at(h)]);
    const tx = block.extrinsics[index];
    ensure(
      block.header.hash.eq(h) &&
        tx &&
        tx.hash.toHex() === hash &&
        tx.isSigned &&
        block.header.number.toNumber() === height,
      "Signed extrinsic does not match this block and index.",
    );
    const query = at.query as unknown as {
      system: {
        events: () => Promise<
          Array<{
            phase: { isApplyExtrinsic: boolean; asApplyExtrinsic: { toNumber(): number } };
            event: {
              section: string;
              method: string;
              data: { toJSON(): unknown; toArray(): { toString(): string }[] };
            };
          }>
        >;
      };
      timestamp: { now: () => Promise<unknown> };
    };
    const key = api.query.system!.events!.key();
    const [records, stamp, proof] = await Promise.all([
      query.system.events(),
      query.timestamp.now(),
      api.rpc.state.getReadProof([key], h),
    ]);
    ensure(proof.at.eq(h), "Proof belongs to a different block.");
    const root = block.header.stateRoot.toHex();
    verifyEvents(
      root,
      proof.proof.map((x) => x.toHex()),
      key,
      (records as unknown as { toU8a(): Uint8Array }).toU8a(),
    );
    const events = records
      .filter((e) => e.phase.isApplyExtrinsic && e.phase.asApplyExtrinsic.toNumber() === index)
      .map((e) => e.event);
    ensure(
      events.some((e) => e.section === "system" && e.method === "ExtrinsicSuccess") &&
        !events.some((e) => e.section === "system" && e.method === "ExtrinsicFailed"),
      "Extrinsic did not succeed.",
    );
    const signer = tx.signer.toString();
    const time = Math.floor(Number(stamp) / 1000);
    const legs: Leg[] = [];
    if (payment) {
      const { GUARD, checkCode, matchPayment, authenticate } = await import("../payments/core.ts");
      ensure(GUARD, "No verified guard deployment.");
      if (payment.kind === "request") ensure(await authenticate(payment), "Missing merchant signature.");
      const readCode = at.call.reviveApi?.code;
      ensure(readCode && at.runtimeVersion.specVersion.toNumber() === 3002, "Unsupported V3 runtime.");
      checkCode((await readCode(GUARD)).toHex());
      const utility = events.filter((e) => e.section === "utility").map((e) => e.method);
      ensure(
        utility.at(-1) === "BatchCompleted" && utility.slice(0, -1).every((v) => v === "ItemCompleted"),
        "The payment batch did not complete.",
      );
      const transfers = events
        .filter((e) => e.section === "balances" && e.method === "Transfer")
        .map((e) => {
          const [from, to, amount] = e.data.toArray().map((v) => v.toString());
          return { from: from!, to: to!, units: BigInt(amount!) };
        });
      matchPayment(payment, GUARD, {
        signer,
        time,
        method: tx.method.toHex(),
        completed: utility.length - 1,
        transfers,
      });
      return { mode, hash, height, index, finalized, time, legs, root, publisher: signer };
    }
    if (mode === "anchor") {
      const [dest, value, , , input] = tx.method.args;
      const who = senderOf(signer);
      ensure(
        tx.method.section === "revive" &&
          tx.method.method === "call" &&
          ANCHOR &&
          dest?.toHex() === ANCHOR &&
          value?.toString() === "0" &&
          who &&
          input,
        "Expected a zero-value call to the V3 mainnet anchor.",
      );
      const revive = at.call.reviveApi?.code;
      ensure(revive && ANCHOR, "Revive code read unavailable.");
      checkRuntime((await revive(ANCHOR)).toHex());
      const logs = events
        .filter((e) => e.section === "revive" && e.method === "ContractEmitted")
        .map((e) => {
          const [address, data, topics] = e.data.toJSON() as [string, string, string[]];
          return { address, data, topics } satisfies Log;
        });
      const digest = input.toHex();
      ensure(matchLog(ANCHOR, who, digest, logs), "Anchor event, signer or fingerprint mismatch.");
      return { mode, hash, height, index, finalized, time, legs, root, digest, publisher: signer };
    } else {
      for (const event of events) {
        if (event.section !== "balances" || event.method !== "Transfer") continue;
        const [from, to, raw] = event.data.toArray().map((v) => v.toString());
        if (!from || !to || !raw || from !== signer || from === to || BigInt(raw) <= 0n) continue;
        if (from !== ACCOUNT && to !== ACCOUNT) continue;
        legs.push({ kind: from === ACCOUNT ? "payout" : "deposit", from, to, amount: BigInt(raw), token: "POT" });
      }
      ensure(legs.length, "No native POT transfer involving the configured custody account.");
    }
    return { mode, hash, height, index, finalized, time, legs, root };
  } finally {
    await api.disconnect();
  }
}

export async function inspect(mode: Evidence["mode"], raw: string): Promise<Evidence> {
  const hash = raw.trim().toLowerCase();
  ensure(isHash(hash), "Use a 32-byte transaction hash starting with 0x.");
  const evidence = await (mode === "bsc" ? bscRead(hash) : nativeRead(mode, hash));
  ensure(Number.isSafeInteger(evidence.time) && evidence.time > 0, "Invalid block timestamp.");
  return evidence;
}

export async function network() {
  const api = await connect();
  try {
    const fin = await api.rpc.chain.getFinalizedHead();
    const [at, header, best, health] = await Promise.all([
      api.at(fin),
      api.rpc.chain.getHeader(fin),
      api.rpc.chain.getHeader(),
      api.rpc.system.health(),
    ]);
    const q = at.query as unknown as {
      session: { validators: () => Promise<{ length: number }> };
      grandpa: { currentSetId: () => Promise<unknown> };
      sudo?: { key?: () => Promise<{ isSome: boolean }> };
      timestamp: { now: () => Promise<unknown> };
    };
    const [v, set, key, stamp] = await Promise.all([
      q.session.validators(),
      q.grandpa.currentSetId(),
      q.sudo?.key?.(),
      q.timestamp.now(),
    ]);
    return {
      validators: v.length,
      set: String(set),
      sudo: key ? (key.isSome ? "Key set" : "No key") : "Unavailable",
      finalized: header.number.toNumber(),
      best: best.number.toNumber(),
      syncing: health.isSyncing.isTrue,
      timestamp: Number(stamp),
    };
  } finally {
    await api.disconnect();
  }
}

// Search only after explicit input. A transfer log identifies a candidate hash, never settlement.
export async function discover(address: string) {
  ensure(/^0x[0-9a-f]{40}$/.test(address) && BigInt(address) > 0n, "Enter a BSC wallet address.");
  const [id, head] = await Promise.all([
    evm<string>("eth_chainId", []),
    evm<Block>("eth_getBlockByNumber", ["finalized", false]),
  ]);
  ensure(id === "0x38" && Number.isSafeInteger(Number(head?.number)), "Could not read BSC finality.");
  const who = "0x" + address.slice(2).padStart(64, "0");
  const from = Number(head.number) - 4999;
  const query = (topics: (string | null)[]) =>
    evm<(Receipt["logs"][number] & { blockNumber: Hex })[]>("eth_getLogs", [
      {
        address: WPOT,
        topics: [eventTopic("Transfer(address,address,uint256)"), ...topics],
        fromBlock: "0x" + from.toString(16),
        toBlock: head.number,
      },
    ]);
  const logs = (await Promise.all([query([who]), query([null, who])]))
    .flat()
    .filter((l) => !l.removed && l.address === WPOT && isHash(l.transactionHash) && l.topics.slice(1, 3).includes(who))
    .sort((a, b) => Number(b.blockNumber) - Number(a.blockNumber));
  const hashes = [...new Set(logs.map((l) => l.transactionHash).filter(isHash))].slice(0, 5);
  const items = await Promise.all(
    hashes.map(async (hash) => {
      try {
        return { hash, evidence: await bscRead(hash) };
      } catch {
        return { hash, evidence: null };
      }
    }),
  );
  return { items, from, head: Number(head.number) };
}

export async function inspectPayment(p: import("../payments/core.ts").Payment, raw: string) {
  const hash = raw.trim().toLowerCase();
  ensure(isHash(hash), "Enter a V3 extrinsic hash.");
  return nativeRead("pot", hash, p);
}
