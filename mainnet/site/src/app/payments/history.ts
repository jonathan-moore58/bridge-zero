import { isHash, ensure } from "../inspection/checks.ts";
import { decode, encode, reference, type Payment } from "./core.ts";
import type { Hex } from "../../lib/hex.ts";
const prefix = "bz-v3.payments.v1.";
export type Status = "created" | "reviewed" | "simulated" | "rollback" | "pending" | "verified";
export type Entry = { token: string; status: Status; at: number; hash?: Hex };

export function recent(): Entry[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(prefix + "history") ?? "[]");
    if (!Array.isArray(items)) return [];
    return items.slice(0, 25).filter((e) => {
      try {
        decode(e.token);
        return (
          Number.isSafeInteger(e.at) &&
          ["created", "reviewed", "simulated", "rollback", "pending", "verified"].includes(e.status) &&
          (!e.hash || isHash(e.hash))
        );
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}
export function save(p: Payment, status: Status, hash?: Hex) {
  const token = encode(p);
  try {
    const next = recent().filter((e) => e.token !== token);
    localStorage.setItem(
      prefix + "history",
      JSON.stringify([{ token, status, at: Date.now(), hash }, ...next].slice(0, 25)),
    );
    return true;
  } catch {
    return false;
  }
}
// A local replay lock survives history eviction. Only chain proof can establish settlement.
export function pending(p: Payment) {
  const value = localStorage.getItem(prefix + reference(p));
  ensure(value === null || isHash(value), "Corrupt local payment record.");
  return value;
}
export function reserve(p: Payment, hash: Hex) {
  const old = pending(p);
  ensure(old === null || old === hash, "This payment already has a recorded transaction. Check it before retrying.");
  localStorage.setItem(prefix + reference(p), hash);
  ensure(pending(p) === hash, "Could not protect against a duplicate payment.");
}
