import { verifyRaw } from "../substrate/verify.ts";
import { formatUnits } from "../../lib/format.ts";
import { keccak256 } from "../../lib/hashes.ts";
import { bytesToHex, concatBytes, hexToBytes, type Hex } from "../../lib/hex.ts";
import { ensure } from "../inspection/checks.ts";
import { accountIdOf, V3_GENESIS } from "../substrate/account.ts";
import { compact, reviveCall } from "../substrate/call.ts";
import { potRecipient } from "../plan.ts";
import { quantity } from "../pricing.ts";

// An undeployed guard has a separate signing domain. Preview invoices can never become payable.
export const GUARD: Hex | null = null;
export const GUARD_HASH = "0x3d8d649bc01a6066119efa03110f1068656c83dfa2fa7dffecc4715b6bd289ba";
export const UNIT = 10n ** 14n;
export const MIN = UNIT / 10n;
export const MAX_ROWS = 20;
export const nowSec = () => Math.floor(Date.now() / 1000);
export const pot = (n: bigint) => formatUnits(n, 14);
export type Row = { address: string; amount: string };
export type Payment = {
  kind: "request" | "send";
  rows: Row[];
  memo: string;
  created: number;
  expiry: number;
  nonce: string;
  signature: Hex | null;
};
const utf = (s: string) => new TextEncoder().encode(s);
const hash = (s: string) => bytesToHex(keccak256(utf(s)));
export const total = (rows: Row[]) => rows.reduce((n, r) => n + quantity(r.amount, 14), 0n);

export function normalize(rows: Row[], sender?: string): Row[] {
  ensure(rows.length > 0 && rows.length <= MAX_ROWS, "Choose 1 to " + MAX_ROWS + " recipients.");
  const used = new Set<string>();
  const clean = rows.map(({ address, amount }, i) => {
    try {
      const addr = potRecipient(address.trim());
      ensure(addr !== sender, "Choose a different recipient from the sending wallet.");
      ensure(!used.has(addr), "This recipient already appears in the batch.");
      used.add(addr);
      const value = quantity(amount.trim(), 14);
      return { address: addr, amount: pot(value).replaceAll(",", "") };
    } catch (e) {
      throw Error("Recipient " + (i + 1) + " · " + (e as Error).message);
    }
  });
  ensure(total(clean) < 1n << 128n, "Total exceeds the V3 balance limit.");
  return clean;
}

function validate(p: Payment) {
  ensure((p.kind === "send" || p.kind === "request") && Array.isArray(p.rows), "Invalid payment.");
  ensure(p.kind !== "request" || p.rows.length === 1, "A request must have one merchant.");
  ensure(JSON.stringify(normalize(p.rows)) === JSON.stringify(p.rows), "Invalid payment format.");
  ensure(
    typeof p.memo === "string" && p.memo === p.memo.trim() && p.memo.length <= 80 && !/[\p{Cc}\p{Cf}<>]/u.test(p.memo),
    "Use up to 80 plain text characters.",
  );
  ensure(
    Number.isSafeInteger(p.created) &&
      p.created > 0 &&
      Number.isSafeInteger(p.expiry) &&
      p.expiry > p.created &&
      p.expiry - p.created <= 604800 &&
      p.expiry <= 0xffffffff,
    "Invalid expiry.",
  );
  ensure(typeof p.nonce === "string" && /^[0-9a-f]{32}$/.test(p.nonce), "Invalid request ID.");
  ensure(
    p.signature === null ||
      (p.kind === "request" && typeof p.signature === "string" && /^0x([\da-f]{2}){64,65}$/.test(p.signature)),
    "Invalid signature.",
  );
}
export function makePayment(
  kind: Payment["kind"],
  rows: Row[],
  memo: string,
  seconds: number,
  sender?: string,
): Payment {
  const created = nowSec();
  const p = {
    kind,
    rows: normalize(rows, kind === "send" ? sender : undefined),
    memo: memo.trim(),
    created,
    expiry: created + seconds,
    nonce: bytesToHex(crypto.getRandomValues(new Uint8Array(16))).slice(2),
    signature: null,
  };
  validate(p);
  return p;
}
export function message(p: Payment) {
  validate(p);
  return [
    "Bridge Zero / Portaldot V3 / " + p.kind + " / v1",
    V3_GENESIS,
    GUARD ?? "Preview only",
    p.nonce,
    String(p.created),
    String(p.expiry),
    ...p.rows.map((r) => r.amount + " POT to " + r.address),
    JSON.stringify(p.memo),
  ].join("\n");
}
export const reference = (p: Payment) => hash(message(p));
export function guardData(p: Payment): Hex {
  return ("0x" + p.expiry.toString(16).padStart(8, "0") + reference(p).slice(2, 58)) as Hex;
}
export async function authenticate(p: Payment) {
  validate(p);
  if (!p.signature) return false;
  const valid = await verifyRaw(p.rows[0]!.address, message(p), p.signature);
  ensure(valid, "The merchant signature does not match this request.");
  return true;
}
export const signingData = (p: Payment) => bytesToHex(utf(message(p)));
function base64(s: string) {
  return btoa(String.fromCharCode(...utf(s)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
export function encode(p: Payment) {
  const body = JSON.stringify([
    1,
    p.kind,
    p.rows.map((r) => [r.address, r.amount]),
    p.memo,
    p.created,
    p.expiry,
    p.nonce,
    p.signature,
  ]);
  // Checksum detects accidental changes. Only the merchant signature authenticates a request.
  return base64(body) + "." + hash(body + reference(p)).slice(2, 18);
}
export function decode(raw: string): Payment {
  try {
    ensure(raw.length < 4096 && /^[A-Za-z0-9_-]+\.[\da-f]{16}$/.test(raw), "Invalid link.");
    const data = atob(raw.split(".")[0]!.replaceAll("-", "+").replaceAll("_", "/"));
    const [version, kind, list, memo, created, expiry, nonce, signature] = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(data, (c) => c.charCodeAt(0))),
    );
    ensure(version === 1 && Array.isArray(list) && list.length <= MAX_ROWS, "Unknown version.");
    const p = {
      kind,
      rows: list.map(([address, amount]) => ({ address, amount })),
      memo,
      created,
      expiry,
      nonce,
      signature,
    };
    ensure(encode(p) === raw, "Checksum mismatch.");
    return p;
  } catch {
    throw Error("This payment link is incomplete, changed or for a different release. Ask for a new link.");
  }
}
export function validAt(p: Payment, now: number) {
  validate(p);
  ensure(
    Number.isSafeInteger(now) && now > 0 && p.created <= now + 60,
    "Request date is in the future. Check your clock.",
  );
  ensure(p.expiry > now, "This payment has expired. Create a new one.");
}
export function checkCode(code: Hex) {
  const raw = code.length === 50 && code.startsWith("0x5c") ? "0x" + code.slice(4) : code;
  ensure(raw.length === 48 && bytesToHex(keccak256(hexToBytes(raw))) === GUARD_HASH, "Payment guard code mismatch.");
}
// Independent SCALE encoding of V3 spec 3002. Require an exact match to the metadata-built call.
export const weight = { refTime: 1000000000n, proofSize: 10000n };
export function batchBytes(p: Payment, contract: Hex): Hex {
  const guard = reviveCall({ contract, data: guardData(p), value: 0n, depositLimit: 0n, ...weight });
  const sends = p.rows.map((r) =>
    concatBytes(hexToBytes("0x060300"), accountIdOf(r.address)!.id, compact(quantity(r.amount, 14))),
  );
  return bytesToHex(concatBytes(hexToBytes("0x0102"), compact(BigInt(sends.length + 1)), hexToBytes(guard), ...sends));
}
export type Transfer = { from: string; to: string; units: bigint };
export type Receipt = { signer: string; method: Hex; time: number; completed: number; transfers: Transfer[] };
export function matchPayment(p: Payment, contract: Hex, receipt: Receipt) {
  validAt(p, receipt.time);
  normalize(p.rows, receipt.signer);
  ensure(receipt.method === batchBytes(p, contract), "Wrong guard, payment reference, amount or call order.");
  ensure(receipt.completed === p.rows.length + 1 && receipt.transfers.length === p.rows.length, "Incomplete batch.");
  p.rows.forEach(({ address, amount }, i) => {
    const t = receipt.transfers[i]!;
    ensure(
      t.from === receipt.signer && t.to === address && t.units === quantity(amount, 14),
      "Transfer event mismatch.",
    );
  });
}
// Preview only. The runtime tests exercise the real batchAll transaction separately.
export function preview(p: Payment, spendable: bigint, now: number) {
  validAt(p, now);
  let remaining = spendable;
  for (const [i, r] of p.rows.entries()) {
    remaining -= quantity(r.amount, 14);
    if (remaining < 0n) return { failed: i + 1, remaining: spendable, count: 0 };
  }
  return { failed: 0, remaining, count: p.rows.length };
}
