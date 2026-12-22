import { ANCHOR, checkRuntime, digestOK } from "./anchor.ts";
// An optional, zero-value Revive call. This path is disabled until a deployment is pinned.
import { connect } from "./inspection/read.ts";
import { ensure } from "./inspection/checks.ts";
import { V3_GENESIS, reviveCall, payloadProblem, type PayloadJson } from "./substrate/call.ts";
import { type Connection } from "./substrate/inject.ts";
import { type Hex } from "../lib/hex.ts";

export type Reviewed = { call: Hex; address: string; expiry: number; fee: bigint };
export async function prepare(input: Hex, connection: Connection, current: () => boolean, approval?: Reviewed) {
  ensure(digestOK(input), "Invalid fingerprint.");
  ensure(ANCHOR, "Receipt deployment required.");
  const { address } = connection;
  const api = await connect();
  try {
    const at = await api.at(await api.rpc.chain.getFinalizedHead());
    const code = at.call.reviveApi?.code,
      simulate = api.call.reviveApi?.call,
      build = api.tx.revive?.call;
    ensure(code && simulate && build, "Revive unavailable.");
    checkRuntime((await code(ANCHOR)).toHex());
    const now = Math.floor(Number(await api.query.timestamp!.now!()) / 1000);
    ensure(Math.abs(Date.now() / 1000 - now) < 90, "Stale V3 block.");
    const expiry = approval?.expiry ?? now + 180;
    ensure(expiry > now + 60 && expiry <= now + 180, "Publication expired. Review again.");
    const dry = (await simulate(address, ANCHOR, 0, null, null, input)).toJSON() as unknown as {
      result: { ok?: { flags: { bits: number }; data: string } };
      weightRequired: { refTime: string; proofSize: string };
      storageDeposit: { charge: number };
    };
    ensure(
      dry.result.ok?.flags.bits === 0 && dry.result.ok.data === "0x" && BigInt(dry.storageDeposit.charge) === 0n,
      "Publication simulation failed.",
    );
    const pad = (v: string) => (BigInt(v) * 11n) / 10n;
    const weight = { refTime: pad(dry.weightRequired.refTime), proofSize: pad(dry.weightRequired.proofSize) };
    const tx = build(ANCHOR, 0, weight, 0, input);
    const call = reviveCall({ contract: ANCHOR, data: input, value: 0n, depositLimit: 0n, ...weight });
    ensure(tx.method.toHex() === call, "Unexpected Revive call.");
    const fee = (await tx.paymentInfo(address)).partialFee.toBigInt();
    ensure(fee > 0n && fee <= 10n ** 13n, "Unexpected network fee.");
    if (!approval) return { call, address, expiry, fee };
    ensure(
      approval.address === address && call === approval.call && fee <= approval.fee && current(),
      "Publication changed. Review again.",
    );
    return await sendReviewed(api, tx, connection, approval, current);
  } finally {
    await api.disconnect();
  }
}

export async function sendReviewed(
  api: Awaited<ReturnType<typeof connect>>,
  tx: ReturnType<NonNullable<NonNullable<typeof api.tx.revive>["call"]>>,
  connection: Connection,
  approval: Reviewed,
  current: () => boolean,
  beforeBroadcast?: (hash: Hex) => void,
) {
  const { wallet, address } = connection;
  const { call, expiry } = approval;
  ensure(approval.address === address && tx.method.toHex() === call && current(), "Wallet or call changed.");
  const nonce = (await api.rpc.system.accountNextIndex(address)).toNumber();
  let asked = false;
  const signer = {
    signPayload: async (payload: PayloadJson) => {
      ensure(!asked && current() && wallet.signer.signPayload, "Signature unavailable.");
      ensure(
        !payloadProblem(payload, { address, call, genesis: V3_GENESIS }) && BigInt(payload.nonce) === BigInt(nonce),
        "Wallet payload mismatch.",
      );
      asked = true;
      const signed = await wallet.signer.signPayload(payload);
      ensure(!signed.signedTransaction, "Use a wallet returning just the signature.");
      return signed;
    },
  };
  await tx.signAsync(address, { signer, nonce, era: 64, tip: 0 } as unknown as Parameters<typeof tx.signAsync>[1]);
  const signed = api.createType("Extrinsic", tx.toHex());
  ensure(
    asked &&
      signed.isSigned &&
      signed.method.toHex() === call &&
      signed.signer.toString() === address &&
      signed.nonce.toNumber() === nonce &&
      signed.tip.toString() === "0" &&
      current() &&
      Date.now() / 1000 < expiry - 10,
    "Refusing changed or expired transaction.",
  );
  const hash = signed.hash.toHex();
  beforeBroadcast?.(hash);
  // Never resubmit if the node lost the response. Check the locally derived hash.
  try {
    const result = await api.rpc.author.submitExtrinsic(signed);
    ensure(result.toHex() === hash, "Hash mismatch.");
    return { hash, pending: true };
  } catch {
    return { hash, pending: false };
  }
}
