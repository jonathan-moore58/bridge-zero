import test from "node:test";
import assert from "node:assert/strict";
import { bridgePlan, officialBridge, swapLink } from "../src/app/handoff.ts";
import { USDT, WPOT } from "../src/app/pricing.ts";
import { GUARD } from "../src/app/payments/core.ts";
import { ACCOUNT, CUSTODY } from "../src/app/inspection/checks.ts";
import { poolRead } from "../build/market.mjs";

test("Bridge plan checks address and units locally while the official link stays fixed", () => {
  const pot = "5DDqWU3pDgJsbH5BDsKoY2d8g5SD7jaAZVaYN3YJjtHygLwZ";
  const bsc = "0x1234567890123456789012345678901234567890";
  assert.deepEqual(bridgePlan(true, "1.230", bsc), { recipient: bsc, size: "1.23" });
  assert.deepEqual(bridgePlan(false, "0.00000000000001", pot), { recipient: pot, size: "0.00000000000001" });
  for (const dest of [pot, CUSTODY, WPOT, USDT]) assert.throws(() => bridgePlan(true, "1", dest));
  for (const dest of [bsc, ACCOUNT]) assert.throws(() => bridgePlan(false, "1", dest));
  for (const n of ["0", "1e5", "0.000000000000001", "1&redirect=x"]) assert.throws(() => bridgePlan(true, n, ""));
  assert.equal(officialBridge, "https://bridge.portaldot.dev/en");
  assert.equal(GUARD, null);
});

test("Only BSC pairs reach PancakeSwap and no address or order is included", () => {
  for (const asset of ["BNB", "USDT"] as const) {
    for (const out of [true, false]) {
      const currency = asset === "BNB" ? asset : USDT;
      const url = new URL(swapLink({ asset, out, amount: "1.500" }));
      assert.equal(url.origin + url.pathname, "https://pancake.xyz/swap");
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        chain: "bsc",
        inputCurrency: out ? WPOT : currency,
        outputCurrency: out ? currency : WPOT,
        exactAmount: "1.5",
        exactField: "input",
      });
    }
  }
  assert.throws(() => swapLink({ asset: "WPOT", out: true, amount: "1" }));
  assert.throws(() => swapLink({ asset: "USDT", out: true, amount: "1&inputCurrency=ETH" }));
});

test("Market reads fail closed on wrong chain without calling the bridge API", async () => {
  const requests: string[] = [];
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url, options) => {
      requests.push(String(url));
      const { method } = JSON.parse(String(options?.body));
      assert.ok(["eth_blockNumber", "eth_chainId"].includes(method));
      return Response.json({ result: "0x1" });
    };
    await assert.rejects(poolRead(), /No recent BSC snapshot/);
    assert.deepEqual(
      [...new Set(requests)],
      ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.bnbchain.org"],
    );
  } finally {
    globalThis.fetch = original;
  }
});
