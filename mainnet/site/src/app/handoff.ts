import { WPOT, USDT, quantity } from "./pricing.ts";
import { exact, recipientFor, type Route } from "./routes.ts";

export const officialBridge = "https://bridge.portaldot.dev/en";

// iBridge does not accept partner orders here. Validate locally, then let users
// copy the address. No user-controlled values are appended to the bridge link.
export function bridgePlan(out: boolean, amount: string, recipient: string) {
  const size = exact(quantity(amount.trim(), 14), 14);
  return { size, recipient: recipient.trim() ? recipientFor(out, recipient) : "" };
}

// Only the two BSC assets and the quantity are shared with PancakeSwap.
export function swapLink({ asset, amount, out }: Route) {
  if (asset !== "USDT" && asset !== "BNB") throw Error("Choose USDT or BNB.");
  const currency = asset === "USDT" ? USDT : "BNB";
  const url = new URL("https://pancake.xyz/swap");
  url.search = new URLSearchParams({
    chain: "bsc",
    inputCurrency: out ? WPOT : currency,
    outputCurrency: out ? currency : WPOT,
    exactAmount: exact(quantity(amount.trim(), 18)),
    exactField: "input",
  }).toString();
  return url.href;
}
