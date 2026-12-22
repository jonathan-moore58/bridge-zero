import { bscRecipient, potRecipient } from "../plan.ts";
type Wallet = { chain: "BSC"; address: string };

// Only these test parameters are accepted on either side of the single-use hosted check.
export const phone = "http://127.0.0.1:37373";
export const origin = "https://jonathan-moore58.github.io";
export const unpaidMode = "ibridge-unpaid-v1";
export const signatureLifetime = 120;
export type TestInput = Wallet & { recipient: string; amount: "1" };
export type LoginTicket = Wallet & { recipient: string; amount: string; timestamp: number; nonce: string; origin: string };
export type Ticket = LoginTicket & TestInput;
export type Phase =
  | "login"
  | "quote"
  | "reserve"
  | "checking"
  | "cancelling"
  | "confirming"
  | "cancelled"
  | "declined"
  | "attention";
export type Outcome = {
  phase: Phase;
  id?: string;
  before?: string;
  after?: string;
  funds?: string;
  reason?: string;
  reasonCode?: string;
  rejectedAt?: "login" | "quote" | "reserve";
  history?: "empty" | "no-match" | "unavailable";
};
export const terminal = (x: Outcome) => ["cancelled", "declined", "attention"].includes(x.phase);
export const uuid = (x: unknown): x is string =>
  typeof x === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
export function canonical(input: TestInput): TestInput {
  const { chain, amount, address, recipient } = input;
  if (
    chain !== "BSC" ||
    amount !== "1" ||
    typeof recipient !== "string" ||
    typeof address !== "string"
  )
    throw Error("Invalid order check.");

  return {
    chain,
    amount,
    address: bscRecipient(address.trim()),
    recipient: potRecipient(recipient.trim()),
  };
}
// This is the official off-chain login. Never sign a free-form message returned by an API.
export function loginMessage(t: LoginTicket) {
  if (!uuid(t.nonce) || !Number.isSafeInteger(t.timestamp)) throw Error("Invalid login challenge.");
  return ["Login to Portaldot Bridge", "Timestamp: " + t.timestamp, "Nonce: " + t.nonce].join("\n");
}
export function checkTicket(t: Ticket, input: TestInput, origin: string, now = Date.now()) {
  const age = Math.floor(now / 1000) - t.timestamp;
  if (
    t.origin !== origin ||
    t.chain !== input.chain ||
    t.amount !== input.amount ||
    t.address !== input.address ||
    t.recipient !== input.recipient ||
    age < -15 ||
    age >= signatureLifetime
  )
    throw Error("Login expired or details changed. Review again.");
  return loginMessage(t);
}
export const issues: Record<string, string> = {
  MANUAL_REVIEW: "iBridge has flagged this order for manual review. Do not pay or retry.",
  INSUFFICIENT_WPOT: "The selected BSC wallet needs enough WPOT for this amount. USDT alone cannot cover it.",
  INSUFFICIENT_BNB: "iBridge requires a BNB balance for its fee or gas check. Nothing was spent.",
  INSUFFICIENT_FUNDS: "The service reported insufficient balance. No transfer was attempted.",
  NO_ROUTE: "iBridge lists this direction but declined this request. A listed route does not guarantee availability for a given wallet.",
  PENSION_BINDING_MISSING: "iBridge reports a missing pension account binding. Check your binding with Portaldot support.",
  INSUFFICIENT_POT: "iBridge reported insufficient POT for this request.",
  INSUFFICIENT_LIQUIDITY: "iBridge reported insufficient route liquidity. Try again when the provider has liquidity.",
  V2_REQUIRED: "iBridge requires the V2 order service. The legacy precheck cannot confirm availability.",
  ALLOWANCE_REQUIRED: "iBridge requires an existing token allowance. This test cannot grant one.",
  QUOTE_EXPIRED: "The fee quote expired. No order was confirmed.",
  QUOTE_REQUIRED: "The service requires a different fee quote. The test stopped.",
  APPROVAL_REQUIRED: "iBridge requested a token approval. This check cannot approve tokens.",
  LOGIN_FAILED: "iBridge rejected the login or returned a different wallet.",
  INVALID_SIGNATURE: "The signature does not match this wallet and login message.",
  QUOTE_CHANGED: "The quote did not match the expected BSC route or amount.",
  UNAVAILABLE: "The official API did not respond before the reservation step.",
  ORDER_UNKNOWN: "The service did not confirm whether it created the order.",
  CHECK_ORDER: "Could not verify that this exact order is unpaid and belongs to this test.",
  CANCEL_UNKNOWN: "iBridge has not confirmed cancellation.",
};
