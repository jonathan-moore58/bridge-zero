import { formatUnits } from "../lib/format.ts";
import { quantity, swapQuote } from "./pricing.ts";
import { validateBridgeAmount, bscRecipient, potRecipient } from "./plan.ts";
import { ensure, finalBlock, type Evidence } from "./inspection/checks.ts";
import type { Market } from "./inspection/market.ts";

export const swapAssets = ["USDT", "BNB"] as const;
export type Asset = (typeof swapAssets)[number] | "WPOT";
export type Route = { asset: Asset; out: boolean; amount: string };
export const exact = (amount: bigint, decimals = 18) => formatUnits(amount, decimals).replaceAll(",", "");
export function routeNames({ asset, out }: Pick<Route, "asset" | "out">) {
  const path = asset === "WPOT" ? ["POT", "WPOT"] : asset === "USDT" ? ["WPOT", "USDT"] : ["WPOT", "USDT", "BNB"];
  return out ? path : path.reverse();
}
export function priceSwap(
  asset: Exclude<Asset, "WPOT">,
  out: boolean,
  input: bigint,
  pool: Market["pool"],
  now = Date.now(),
) {
  ensure(
    pool && Number.isSafeInteger(pool.block) && pool.block > 0 && Math.abs(now - pool.at) < 60000,
    "Fresh WPOT / USDT reserves unavailable.",
  );
  const pairs: [bigint, bigint][] = [[BigInt(pool.wpot), BigInt(pool.usdt)]];
  if (asset === "BNB") {
    ensure(pool.bnb, "The USDT / WBNB pool is unavailable. Try USDT or refresh.");
    pairs.push([BigInt(pool.bnb.usdt), BigInt(pool.bnb.wbnb)]);
  }
  if (!out) pairs.reverse();
  let output = input,
    numerator = 1n,
    denominator = 1n;
  const amounts = [input];
  for (const [a, b] of pairs) {
    const [from, to] = out ? [a, b] : [b, a];
    ensure(from > 0n && to > 0n && from < 2n ** 112n && to < 2n ** 112n, "Invalid liquidity.");
    output = swapQuote(output, from, to).output;
    ensure(output > 0n, "Amount too small for this swap.");
    amounts.push(output);
    numerator *= to;
    denominator *= from;
  }
  ensure(output > 1n, "Amount too small for a nonzero swap minimum.");
  const impactBps = 10000n - (output * denominator * 10000n) / (input * numerator);
  return { output, amounts, impactBps, block: pool.block, at: pool.at };
}

// A quote belongs to exactly one venue. POT has 14 decimals, all BSC amounts have 18.
// "out" means selling POT on the bridge or selling WPOT in the BSC pool.
export function quoteRoute(route: Route, market: Market, now = Date.now()) {
  const { asset, out, amount } = route;
  ensure(
    Number.isSafeInteger(market.at) && Math.abs(market.at - now) < 60000,
    "Expired market data. Refresh the quote.",
  );
  if (asset === "WPOT") {
    const decimals = out ? 14 : 18;
    const input = quantity(amount, decimals);
    const source = exact(input, decimals);
    const cfg = validateBridgeAmount({ out, amount: source }, market);
    return {
      asset,
      out,
      action: "iBridge" as const,
      at: market.at,
      until: market.at + 60000,
      source,
      gross: out ? input * 10000n : input / 10000n,
      cfg,
      swap: null,
    };
  }
  ensure(swapAssets.includes(asset), "Unknown BSC token.");
  const input = quantity(amount, 18);
  const swap = priceSwap(asset, out, input, market.pool, now);
  return {
    asset,
    out,
    action: "PancakeSwap" as const,
    at: market.at,
    until: Math.min(market.at, swap.at) + 60000,
    source: exact(input),
    gross: swap.output,
    cfg: null,
    swap,
  };
}
export type Quote = ReturnType<typeof quoteRoute>;
export function checkQuote(prev: Quote, next: Quote) {
  ensure(
    prev.action === next.action &&
      prev.asset === next.asset &&
      prev.out === next.out &&
      prev.source === next.source &&
      prev.cfg?.revision === next.cfg?.revision &&
      prev.cfg?.fee === next.cfg?.fee &&
      prev.cfg?.minimum === next.cfg?.minimum &&
      prev.cfg?.maxPot === next.cfg?.maxPot &&
      prev.cfg?.maxWpot === next.cfg?.maxWpot,
    "Route terms changed. Please review the new quote.",
  );
  ensure(next.gross * 10000n >= prev.gross * 9950n, "Quote fell by more than 0.5%. Check the new amount.");
}
export function recipientFor(out: boolean, recipient: string) {
  return out ? bscRecipient(recipient.trim()) : potRecipient(recipient.trim());
}
export function receiptAmount(evidence: Evidence, out: boolean, bscAddress: string) {
  ensure(evidence.mode === "bsc", "Enter a BSC transaction.");
  finalBlock(evidence.height, evidence.finalized);
  const wallet = bscRecipient(bscAddress.trim()).toLowerCase();
  const legs = evidence.legs.filter(
    (l) => l.kind === (out ? "payout" : "swap") && l.token === "WPOT" && l.to.toLowerCase() === wallet && l.amount > 0n,
  );
  ensure(
    legs.length === 1,
    "Need one direct WPOT transfer to the specified BSC wallet. Check the receipt or enter the received amount manually.",
  );
  return exact(legs[0]!.amount);
}
