import { connect, inspectPayment } from "../inspection/read.ts";
import { ensure } from "../inspection/checks.ts";
import {
  GUARD,
  authenticate,
  normalize,
  guardData,
  batchBytes,
  validAt,
  checkCode,
  nowSec,
  total,
  weight,
  reference,
  type Payment,
} from "./core.ts";
import { pending, reserve, save } from "./history.ts";
import { sendReviewed, type Reviewed } from "../publish.ts";
import { quantity } from "../pricing.ts";
import type { Connection } from "../substrate/inject.ts";

// Only reachable after pinning the production contract in source and rebuilding.
export async function reviewPayment(p: Payment, connection: Connection, current: () => boolean, approval?: Reviewed) {
  ensure(GUARD, "Payments stay in preview until the guard deployment is verified.");
  const { address } = connection;
  normalize(p.rows, address);
  validAt(p, nowSec());
  if (p.kind === "request") ensure(await authenticate(p), "A signed invoice is required.");
  ensure(!pending(p), "Payment already submitted. Check the transaction in Activity.");
  const api = await connect();
  try {
    const at = await api.at(await api.rpc.chain.getFinalizedHead());
    const build = api.tx.revive?.call,
      all = api.tx.utility?.batchAll,
      transfer = api.tx.balances?.transferKeepAlive;
    const read = at.call.reviveApi?.code,
      simulate = at.call.reviveApi?.call;
    ensure(
      build && all && transfer && read && simulate && at.runtimeVersion.specVersion.toNumber() === 3002,
      "Unsupported V3 runtime.",
    );
    checkCode((await read(GUARD)).toHex());
    const stamp = Number(await at.query.timestamp!.now!()) / 1000;
    ensure(Math.abs(nowSec() - stamp) < 90, "Stale V3 block.");
    const expiry = approval?.expiry ?? Math.min(p.expiry, nowSec() + 180);
    ensure(
      Math.max(stamp, nowSec()) + 30 < expiry && expiry <= p.expiry,
      "Review expired or too close to the deadline.",
    );
    const data = guardData(p);
    const result = (await simulate(address, GUARD, 0, weight, 0, data)).toJSON() as unknown as {
      result: { ok?: { flags: { bits: number }; data: string } };
      storageDeposit: { charge: number };
    };
    ensure(
      result.result.ok?.flags.bits === 0 && result.result.ok.data === "0x" && result.storageDeposit.charge === 0,
      "Guard call failed. Check your wallet mapping and expiry.",
    );
    const tx = all([
      build(GUARD, 0, weight, 0, data),
      ...p.rows.map((r) => transfer(r.address, quantity(r.amount, 14))),
    ]);
    const call = batchBytes(p, GUARD);
    ensure(tx.method.toHex() === call, "Unexpected call encoding.");
    const fee = (await tx.paymentInfo(address)).partialFee.toBigInt();
    ensure(fee > 0 && fee <= 10n ** 14n && current(), "Review changed or fee unavailable.");
    const min = BigInt(String(at.consts.balances!.existentialDeposit));
    const balance = async (who: string) => {
      const raw = await at.query.system!.account!(who);
      const { data } = raw as unknown as { data: { free: { toBigInt(): bigint }; frozen: { toBigInt(): bigint } } };
      return { free: data.free.toBigInt(), frozen: data.frozen.toBigInt() };
    };
    const { free, frozen } = await balance(address);
    ensure(
      free >= total(p.rows) + fee + (frozen > min ? frozen : min),
      "Balance too low after fees and account minimum.",
    );
    for (const r of p.rows)
      if (quantity(r.amount, 14) < min)
        ensure((await balance(r.address)).free >= min, "A new recipient must receive at least the account minimum.");
    if (!approval) return { call, address, expiry, fee };
    ensure(
      approval.call === call && approval.address === address && approval.fee >= fee,
      "Payment or fee changed. Review again.",
    );
    return await sendReviewed(
      api,
      tx,
      connection,
      approval,
      () => current() && nowSec() < expiry && !pending(p),
      (hash) => {
        reserve(p, hash);
        save(p, "pending", hash);
      },
    );
  } finally {
    await api.disconnect();
  }
}

export function confirmPayment(p: Payment, c: Connection, current: () => boolean, approval: Reviewed) {
  ensure(navigator.locks, "This browser cannot protect against duplicate submissions.");
  return navigator.locks.request("bz-" + reference(p), () => reviewPayment(p, c, current, approval));
}
export async function checkSettlement(p: Payment, hash: string) {
  ensure(GUARD, "No guard deployment is configured.");
  const e = await inspectPayment(p, hash);
  reserve(p, e.hash);
  save(p, "verified", e.hash);
  return e;
}
