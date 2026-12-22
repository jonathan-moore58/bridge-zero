import { ANCHOR } from "./anchor.ts";
import { PAIR, WPOT, USDT, GAS_PAIR, WBNB, ROUTER, quantity } from "./pricing.ts";
import { checksum } from "../lib/display.ts";
import { accountIdOf, ethDerived } from "./substrate/account.ts";
import { ACCOUNT, CUSTODY, SENDER, ensure } from "./inspection/checks.ts";
import type { Market } from "./inspection/market.ts";

export { USDT };
export const poolUrl = "https://pancake.xyz/liquidity/pool/bsc/" + PAIR;
export function bscRecipient(value: string) {
  ensure(/^0x[\da-fA-F]{40}$/.test(value) && BigInt(value) > 65535n, "Enter a BSC wallet address.");
  const lower = value.toLowerCase();
  ensure(
    ![
      USDT,
      PAIR,
      WPOT,
      GAS_PAIR,
      WBNB,
      ROUTER,
      CUSTODY,
      SENDER,
      ANCHOR,
      "0x000000000000000000000000000000000000dead",
    ].includes(lower),
    "Use your own receiving wallet, never a token, pool or custody address.",
  );
  ensure(
    !/[a-f]/.test(value.slice(2)) || !/[A-F]/.test(value.slice(2)) || checksum(value) === value,
    "Check the BSC address checksum.",
  );
  return checksum(value);
}
export function potRecipient(value: string) {
  const a = value.length <= 50 && accountIdOf(value);
  ensure(
    a && a.prefix === 42 && value !== ACCOUNT && a.id.some((x) => x) && !ethDerived(a.id),
    "Enter your native Portaldot V3 address starting with 5.",
  );
  return value;
}
export type Plan = { out: boolean; amount: string; recipient: string };
export function validateBridgeAmount(p: Pick<Plan, "out" | "amount">, market: Market | null | undefined) {
  const decimals = p.out ? 14 : 18;
  const units = quantity(p.amount, decimals);
  const cfg = market?.bridge;
  ensure(
    cfg && (p.out ? cfg.outbound : cfg.inbound),
    "The official route is not available. Refresh before continuing.",
  );
  const max = p.out ? cfg.maxPot : cfg.maxWpot;
  ensure(units <= quantity(max, decimals), "The published maximum is " + max + (p.out ? " POT." : " WPOT."));
  if (cfg.minimum && Number(cfg.minimum) > 0)
    ensure(units >= quantity(cfg.minimum, decimals), "Below the published minimum.");
  if (!p.out) ensure(units >= 10000n && units % 10000n === 0n, "Use up to 14 decimal places for Portaldot.");
  return cfg;
}
export function validatePlan(p: Plan, market: Market | null | undefined) {
  const cfg = validateBridgeAmount(p, market);
  const recipient = p.out ? bscRecipient(p.recipient) : potRecipient(p.recipient);
  return { ...p, recipient, fee: cfg.fee, revision: cfg.revision };
}
export function checkReview(plan: ReturnType<typeof validatePlan>, market: Market) {
  const next = validatePlan(plan, market);
  ensure(next.fee === plan.fee && plan.revision === next.revision, "iBridge terms changed. Review your route again.");
}
