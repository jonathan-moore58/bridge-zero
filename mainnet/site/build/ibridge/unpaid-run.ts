import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { SENDER } from "../../src/app/inspection/checks.ts";
import { quantity } from "../../src/app/pricing.ts";
import { loginMessage, type Outcome, type Ticket, type LoginTicket } from "../../src/app/ibridge/unpaid.ts";
import { object, loginPath, quotePath, orderPath, type Transport } from "./v2.ts";
import { verifyMessage, type Address, type Hex } from "viem";

type Data = Record<string, unknown>;
const host = "https://bridge-api.portaldot.dev";
const history = "/api/bridge/v2/transactions?page=1&page_size=10";
const idOk = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const same = (a: unknown, b: string) =>
  typeof a === "string" && (b.startsWith("0x") ? a.toLowerCase() === b.toLowerCase() : a === b);
const label = (s: unknown) => (typeof s === "string" && /^[A-Z][A-Z_0-9]{0,48}$/.test(s) ? s : undefined);
function amountOk(v: unknown, t: LoginTicket) {
  try {
    return typeof v === "string" && quantity(v, 18) === quantity(t.amount, 18);
  } catch {
    return false;
  }
}
export function identity(o: Data, t: LoginTicket, key: string) {
  return (
    o.idempotency_key === key &&
    idOk(o.id) &&
    typeof o.source_chain === "string" &&
    o.source_chain.toUpperCase() === t.chain &&
    same(o.source_address, t.address) &&
    same(o.target_address, t.recipient) &&
    amountOk(o.amount, t) &&
    o.currency === "POT"
  );
}
export function noPayment(o: Data) {
  return (
    (o.funds_status == null || o.funds_status === "NOT_RECEIVED") &&
    !o.application_id &&
    !o.tx_hash &&
    !o.fee_tx_hash &&
    !o.pending_fee_tx_hash &&
    !o.source_tx_hash &&
    !o.pending_source_tx_hash &&
    !o.target_tx_hash &&
    (o.payment_parts == null ||
      (Array.isArray(o.payment_parts) &&
        o.payment_parts.every(
          (x) =>
            object(x) && !x.candidate_tx_hash && !x.confirmed_tx_hash && !x.tx_hash && !x.pending_tx_hash &&
            (x.state === "UNPAID" || x.state === "NOT_REQUIRED"),
        )))
  );
}
const unpaid = (o: Data) => o.status === "AWAITING_PAYMENT" && noPayment(o);
export class Refused extends Error {
  reasonCode?: string;
  constructor(code: string, reasonCode?: string) {
    super(code);
    this.reasonCode = reasonCode;
  }
}
// Only named endpoints on a pinned HTTPS host. The browser never supplies a path,
// token, idempotency key or order ID. Never retry POST /requests after ambiguity.
export function service(transport: Transport) {
  let bearer = "";
  const call = async (path: string, body?: Data, ms = 10000): Promise<Data> => {
    const response = await transport(
      new Request(host + path, {
        method: body ? "POST" : "GET",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(ms),
        headers: {
          "User-Agent": "BridgeZero/0.2 (iBridge order client)",
          "Cache-Control": "no-store",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    const data: unknown = await response.json().catch(() => null);
    if (response.redirected) throw Error();
    if (!response.ok) {
      const envelope = object(data) ? data : {};
      const detail = object(envelope.detail) ? envelope.detail : envelope;
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        throw new Refused(label(detail.code) ?? "HTTP_" + response.status,
          label(detail.reason_code) ?? label(envelope.reason_code));
      }
      throw Error();
    }
    if (!object(data)) throw Error();
    return data;
  };
  const route = (id: string) => {
    if (!idOk(id)) throw Error();
    return orderPath + "/" + id;
  };
  return {
    async login(ticket: LoginTicket, signature: string) {
      const { chain, address, timestamp, nonce } = ticket;
      const result = await call(loginPath, {
        chain,
        address,
        timestamp,
        nonce,
        signature,
        message: loginMessage(ticket),
      });
      if (
        typeof result.access_token !== "string" ||
        !result.access_token ||
        !same(result.address, address) ||
        typeof result.chain !== "string" ||
        result.chain.toUpperCase() !== chain
      )
        throw new Refused("LOGIN_FAILED");
      bearer = result.access_token;
    },
    quote: (body: Data) => call(quotePath, body, 16000),
    reserve: (body: Data) => call(orderPath, body, 18000),
    read: (id: string) => call(route(id), undefined, 4500),
    cancel: (id: string) => call(route(id) + "/cancel", {}, 6000),
    async recover(t: LoginTicket, key: string) {
      const page = await call(history, undefined, 5000);
      const rows = page.items ?? page.transactions ?? page.records;
      if (!Array.isArray(rows)) throw Error();
      const matches = rows.filter((row): row is Data => object(row) && row.idempotency_key === key);
      const order = matches.length === 1 && identity(matches[0]!, t, key) ? matches[0] : undefined;
      return { order, ambiguous: !order && matches.length > 0, empty: rows.length === 0 };
    },
    clear() {
      bearer = "";
    },
  };
}
export async function runUnpaid(
  ticket: Ticket,
  signature: string,
  progress: Outcome,
  revision: number,
  transport: Transport = fetch,
  key: string = randomUUID(),
) {
  const serviceApi = service(transport);
  const body: Data = { amount: ticket.amount, target_address: ticket.recipient, currency: "POT", idempotency_key: key };
  let attempted = false;
  const stop = (reason: string, attention = false) => {
    progress.phase = attention ? "attention" : "declined";
    progress.reason = reason;
  };
  try {
    if (ticket.chain !== "BSC" || ticket.amount !== "1" || !(await verifyMessage({
      address: ticket.address as Address, message: loginMessage(ticket), signature: signature as Hex,
    }).catch(() => false))) return stop("INVALID_SIGNATURE");
    await serviceApi.login(ticket, signature);
    signature = "";
    {
      progress.phase = "quote";
      const q = await serviceApi.quote(body);
      if (
        typeof q.quote_id !== "string" ||
        !q.quote_id ||
        q.chain_id !== 56 ||
        q.currency !== "POT" ||
        !amountOk(q.amount, ticket) ||
        q.revision !== revision ||
        q.plan_version !== "bnb-sender-v1" ||
        !same(q.sender_contract, SENDER) ||
        typeof q.expires_at !== "string" ||
        !(Date.parse(q.expires_at) > Date.now() + 10000)
      )
        return stop("QUOTE_CHANGED");
      body.quote_id = q.quote_id;
    }
    progress.phase = "reserve";
    attempted = true;
    let created: Data | undefined;
    try {
      created = await serviceApi.reserve(body);
      if (!created.id && created.code === "NO_ROUTE") throw new Refused("NO_ROUTE", label(created.reason_code));
    } catch (e) {
      if (e instanceof Refused) {
        if (e.message !== "NO_ROUTE") throw e;
        // Reconcile once using the exact reservation key. Never change the amount,
        // substitute a destination, use a preview quote or retry a rejected order.
        const lookup = await serviceApi.recover(ticket, key).catch(() => undefined);
        if (lookup?.ambiguous) return stop("CHECK_ORDER", true);
        if (!lookup?.order) {
          progress.history = !lookup ? "unavailable" : lookup.empty ? "empty" : "no-match";
          throw e;
        }
        created = lookup.order;
      }
    }
    if (!created || !identity(created, ticket, key)) {
      // Never cancel by amount or address alone, even if the wallet has pending orders.
      for (let i = 0; i < 3; i++) {
        if (i) await wait(900 * i);
        created = (await serviceApi.recover(ticket, key).catch(() => undefined))?.order;
        if (created) break;
      }
    }
    if (!created || !identity(created, ticket, key) || !idOk(created.id)) return stop("ORDER_UNKNOWN", true);
    const id = created.id;
    progress.id = id;
    progress.phase = "checking";
    const before = await serviceApi.read(id).catch(() => undefined);
    const initial = before ?? created;
    if (initial.id !== id || !identity(initial, ticket, key)) return stop("CHECK_ORDER", true);
    progress.before = label(initial.status);
    progress.funds = label(initial.funds_status);
    if (!unpaid(initial)) return stop("CHECK_ORDER", true);

    // The server owns cleanup even if the tab closes. A cancel response alone
    // is insufficient. Confirm terminal state by reading the exact same order.
    for (let i = 0; i < 4; i++) {
      if (i) await wait(i * 750);
      progress.phase = "cancelling";
      await serviceApi.cancel(id).catch(() => undefined);
      progress.phase = "confirming";
      const after = await serviceApi.read(id).catch(() => undefined);
      if (!after) continue;
      if (after.id !== id || !identity(after, ticket, key)) return stop("CHECK_ORDER", true);
      progress.after = label(after.status);
      progress.funds = label(after.funds_status) ?? progress.funds;
      if (after.status === "CANCELLED" && noPayment(after)) {
        progress.phase = "cancelled";
        return;
      }
      if (!unpaid(after)) break;
    }
    stop("CANCEL_UNKNOWN", true);
  } catch (e) {
    if (e instanceof Refused) {
      if (e.reasonCode) progress.reasonCode = e.reasonCode;
      if (progress.phase === "login" || progress.phase === "quote" || progress.phase === "reserve")
        progress.rejectedAt = progress.phase;
      return stop(e.message);
    }
    return stop(attempted ? "ORDER_UNKNOWN" : "UNAVAILABLE", attempted);
  } finally {
    serviceApi.clear();
  }
}
