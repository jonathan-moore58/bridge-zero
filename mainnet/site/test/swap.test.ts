import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, erc20Abi } from "viem";
import {
  planSwap,
  transaction,
  checkAccount,
  prepare,
  routerAbi,
  type Provider,
  type SwapAsset,
} from "../src/app/swap/router.ts";
import { settlement } from "../src/app/swap/settlement.ts";
import { quoteRoute } from "../src/app/routes.ts";
import { ROUTER, USDT, WPOT, WBNB } from "../src/app/pricing.ts";
const address = "0x1234567890abcdef1234567890abcdef12345678";
const time = Date.now();
const market = {
  at: time,
  pool: {
    at: time,
    block: 12,
    wpot: "90000000000000000000000",
    usdt: "250000000000000000000000",
    bnb: { usdt: "6000000000000000000000000", wbnb: "13000000000000000000000" },
  },
  bridge: { fee: "0.5", maxPot: "100", maxWpot: "500", minimum: null, inbound: true, outbound: true, revision: 51 },
};
function make(asset: SwapAsset, out: boolean) {
  const q = quoteRoute(
    { out, asset, amount: out ? "3.1" : asset === "BNB" ? "0.03" : "15" },
    { ...market, bridge: null },
  );
  return planSwap(q, asset, out, 50);
}
for (const [asset, out, name, route] of [
  ["USDT", false, "swapExactTokensForTokens", [USDT, WPOT]],
  ["USDT", true, "swapExactTokensForTokens", [WPOT, USDT]],
  ["BNB", false, "swapExactETHForTokens", [WBNB, USDT, WPOT]],
  ["BNB", true, "swapExactTokensForETH", [WPOT, USDT, WBNB]],
] as const) {
  test("PancakeSwap V2 exact input, protected output, fixed path and owner: " + route.join(" → "), () => {
    const s = make(asset, out);
    const tx = transaction(s, address, "swap");
    assert.equal(tx.to, ROUTER);
    assert.equal(BigInt(tx.value), s.native ? s.amount : 0n);
    const fn = decodeFunctionData({ abi: routerAbi, data: tx.data });
    assert.equal(fn.functionName, name);
    const args = Array.from(fn.args as readonly unknown[]);
    if (!s.native) assert.equal(args.shift(), s.amount);
    const [minimum, path, owner, until] = args;
    assert.equal((owner as string).toLowerCase(), address);
    assert.deepEqual(
      (path as string[]).map((a) => a.toLowerCase()),
      route,
    );
    assert.equal(until, BigInt(Math.floor(time / 1000) + 300));
    assert.equal(minimum, s.min);
    assert.ok(s.min * 10000n >= s.quote.swap!.output * 9950n);
    assert.ok((s.min - 1n) * 10000n < s.quote.swap!.output * 9950n);
    if (s.native) assert.throws(() => transaction(s, address, "approve"));
    else
      for (const kind of ["approve", "reset"] as const) {
        const a = transaction(s, address, kind);
        assert.equal(a.to, route[0]);
        assert.equal(BigInt(a.value), 0n);
        const approval = decodeFunctionData({ abi: erc20Abi, data: a.data });
        assert.equal(approval.functionName, "approve");
        assert.equal(String(approval.args[0]).toLowerCase(), ROUTER);
        assert.equal(approval.args[1], kind === "reset" ? 0n : s.amount);
      }
  });
}
test("Reject bridge quotes, wrong swap directions, tokens and invalid tolerances", () => {
  const direct = quoteRoute({ asset: "WPOT", out: true, amount: "5" }, market);
  assert.throws(() => planSwap(direct, "USDT", true, 50));
  const sell = quoteRoute({ asset: "USDT", out: true, amount: "5" }, market);
  assert.throws(() => planSwap(sell, "USDT", false, 50));
  const s = make("BNB", false);
  assert.throws(() => planSwap(s.quote, "USDT", false, 50));
  assert.throws(() => planSwap(s.quote, "BNB", false, 9999 as 50));
  assert.throws(() => transaction(s, ROUTER, "swap"));
});
test("Reject stale quote before the wallet can be touched", async () => {
  const s = make("BNB", false);
  let n = 0;
  await assert.rejects(
    prepare(
      {
        request: async () => {
          n++;
        },
      },
      { ...s, quote: { ...s.quote, until: time - 1 } },
    ),
    /expired/,
  );
  assert.equal(n, 0);
});
test("Connected owner must match the receiving wallet on BSC mainnet", async () => {
  const wallet = (rows: string[], chain: string): Provider => ({
    request: async ({ method }) => (method === "eth_chainId" ? chain : rows),
  });
  await assert.rejects(checkAccount(wallet([address], "0x1")), /BSC/);
  await assert.rejects(checkAccount(wallet([], "0x38")), /Connect/);
  await assert.rejects(checkAccount(wallet([address], "0x38"), "0x" + "3".repeat(40)), /same BSC/);
  assert.equal((await checkAccount(wallet([address], "0x38"))).toLowerCase(), address);
});
test("A substituted router runtime fails before any wallet send request", async () => {
  const methods: string[] = [];
  await assert.rejects(
    prepare(
      {
        request: async ({ method }) => {
          methods.push(method);
          if (method === "eth_accounts") return [address];
          if (method === "eth_chainId") return "0x38";
          return "0x1234";
        },
      },
      make("USDT", false),
    ),
    /router code/,
  );
  assert.equal(methods.includes("eth_sendTransaction"), false);
});
test("Pending transactions cannot be treated as finalized payouts", async () => {
  const tx = transaction(make("BNB", false), address, "swap");
  const hash = ("0x" + "2".repeat(64)) as `0x${string}`;
  const p: Provider = { request: async ({ method }) => (method === "eth_chainId" ? "0x38" : null) };
  assert.equal(await settlement(p, { tx, hash }), undefined);
  await assert.rejects(
    settlement(
      { request: async ({ method }) => (method === "eth_chainId" ? "0x38" : { transactionHash: "0x1234" }) },
      { tx, hash },
    ),
    /Unexpected/,
  );
});
