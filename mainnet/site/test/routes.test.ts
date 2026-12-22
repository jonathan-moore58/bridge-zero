import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteRoute, routeNames, checkQuote, receiptAmount } from "../src/app/routes.ts";
import { GAS_PAIR, PAIR, USDT, WBNB, ROUTER } from "../src/app/pricing.ts";
import { bscRecipient } from "../src/app/plan.ts";
import { bscLegs, type Evidence } from "../src/app/inspection/checks.ts";
import { eventTopic } from "../src/lib/hashes.ts";

// BSC block 140220554, integer reserves. Compare to getAmountsOut at the same reserves.
const at = Date.now();
const pool = {
  at,
  block: 140220554,
  wpot: "91583119949950400501110",
  usdt: "254578945776018349430365",
  bnb: { usdt: "6174038198925634112999524", wbnb: "13540361504092237824804" },
};
const bridge = {
  fee: "0.5",
  outbound: true,
  inbound: true,
  maxPot: "100",
  maxWpot: "500",
  minimum: null,
  revision: 51,
};
const market = { at, pool, bridge };
const inbound = { asset: "BNB", out: false, amount: "0.03" } as const;
const outbound = { asset: "BNB", out: true, amount: "5" } as const;
for (const [asset, out, amount, path, results] of [
  ["BNB", false, "0.03", "BNB USDT WPOT", [30000000000000000n, 13644959532402231223n, 4896151962130603849n]],
  ["USDT", false, "15", "USDT WPOT", [15000000000000000000n, 5382345718835922366n]],
  ["BNB", true, "5", "WPOT USDT BNB", [5000000000000000000n, 13863289977377724819n, 30327679812087283n]],
  ["USDT", true, "5", "WPOT USDT", [5000000000000000000n, 13863289977377724819n]],
] as const) {
  test("Route and exact V2 output: " + path, () => {
    const route = { asset, out, amount };
    const q = quoteRoute(route, market);
    assert.equal(routeNames(route).join(" "), path);
    assert.deepEqual(q.swap?.amounts, results);
    const last = results.at(-1)!;
    assert.equal(q.gross, last);
    assert.equal(q.action, "PancakeSwap");
    assert.equal(q.cfg, null);
  });
}
test("BSC quotes need neither iBridge availability nor a bridge cap", () => {
  for (const route of [inbound, outbound, { ...inbound, asset: "USDT" as const }]) {
    const q = quoteRoute(route, { ...market, bridge: null });
    assert.equal(q.action, "PancakeSwap");
    assert.ok(!routeNames(route).includes("POT"));
    assert.deepEqual(
      q,
      quoteRoute(route, {
        ...market,
        bridge: { ...bridge, inbound: false, outbound: false, maxWpot: "1", maxPot: "1" },
      }),
    );
  }
  const q = quoteRoute({ ...outbound, amount: "4.250000000000000001" }, { ...market, bridge: null });
  assert.equal(q.swap?.amounts[0], 4250000000000000001n);
  assert.doesNotThrow(() => quoteRoute({ ...inbound, amount: "4" }, market));
});
test("Direct bridge uses native POT precision and its own limits only", () => {
  const direct = { asset: "WPOT", out: false, amount: "4.250000000000000001" } as const;
  assert.throws(() => quoteRoute(direct, market), /14 decimal/);
  assert.equal(quoteRoute({ ...direct, amount:"4.25" }, market).gross, 425000000000000n);
  assert.equal(quoteRoute({ ...direct, out: true, amount: "4.25" }, market).gross, 4250000000000000000n);
  assert.throws(() => quoteRoute({ ...direct, amount: "500.000000000000000001" }, market), /500 WPOT/);
  assert.throws(() => quoteRoute({ ...direct, out: true, amount: "100.01" }, market), /100 POT/);
  assert.throws(() => quoteRoute(direct, { ...market, bridge: { ...bridge, minimum: "5" } }), /minimum/);
  assert.throws(() => quoteRoute({ ...direct, amount: "0.000000000000001" }, market));
  assert.throws(() => quoteRoute({ ...direct, amount: "0" }, market));
});
test("Quote freshness, missing liquidity, primary-pair and direct fallback", () => {
  const partial = { ...market, pool: { ...pool, bnb: null } };
  assert.throws(() => quoteRoute(inbound, partial), /WBNB/);
  assert.doesNotThrow(() => quoteRoute({ ...inbound, asset: "USDT" }, partial));
  assert.throws(() => quoteRoute(inbound, { ...market, pool: { ...pool, at: at - 60001 } }));
  assert.throws(() => quoteRoute(outbound, { ...market, at: at - 60001 }));
  assert.throws(() => quoteRoute(outbound, { ...market, pool: { ...pool, wpot: "0" } }));
  for (const out of [true, false]) {
    const direct = { asset: "WPOT", out, amount: "5" } as const;
    const q = quoteRoute(direct, { ...market, pool: null });
    assert.equal(q.action, "iBridge");
    assert.equal(q.swap, null);
    assert.deepEqual(routeNames(direct), out ? ["POT", "WPOT"] : ["WPOT", "POT"]);
    assert.throws(() => quoteRoute(direct, { ...market, bridge: null }));
  }
});
test("Review invalidates on fee, cap, action, input or adverse quote change", () => {
  const q = quoteRoute(inbound, market);
  checkQuote(q, q);
  assert.throws(() => checkQuote(q, { ...q, out: !q.out }));
  assert.throws(() => checkQuote(q, { ...q, source: "10" }));
  assert.throws(() => checkQuote(q, { ...q, gross: (q.gross * 99n) / 100n }));
  const target = { asset: "WPOT", out: true, amount: "5" } as const;
  const direct = quoteRoute(target, market);
  assert.throws(() => checkQuote(q, direct));
  for (const cfg of [
    { ...bridge, fee: "1" },
    { ...bridge, maxWpot: "200" },
  ])
    assert.throws(() => checkQuote(direct, quoteRoute(target, { ...market, bridge: cfg })));
});
test("Reject router, wrapped BNB and gas pair as destinations", () => {
  for (const a of [WBNB, GAS_PAIR, ROUTER]) assert.throws(() => bscRecipient(a));
});
const wallet = "0x1234567890abcdef1234567890abcdef12345678";
test("Receipt must be final, unambiguous and pay WPOT to the specified wallet", () => {
  const e: Evidence = {
    mode: "bsc",
    height: 1,
    finalized: 1,
    hash: "0x1234",
    time: 1,
    index: 0,
    legs: [{ kind: "swap", token: "WPOT", amount: 10n ** 18n, to: wallet, from: PAIR }],
  };
  assert.equal(receiptAmount(e, false, wallet), "1");
  assert.throws(() => receiptAmount({ ...e, finalized: 0 }, false, wallet));
  assert.throws(() => receiptAmount({ ...e, legs: e.legs.concat(e.legs) }, false, wallet));
  assert.throws(() => receiptAmount(e, false, wallet.replace("12", "34")));
  assert.throws(() => receiptAmount(e, true, wallet));
});
test("Verify V2 hop events and distinguish wrapped output from native BNB", () => {
  const pad = (address: string) => "0x" + address.slice(2).padStart(64, "0");
  const word = (x: number) => x.toString(16).padStart(64, "0");
  const swap = {
    address: GAS_PAIR,
    topics: [eventTopic("Swap(address,uint256,uint256,uint256,uint256,address)"), pad(ROUTER), pad(ROUTER)],
    data: "0x" + [5, 0, 0, 1].map(word).join(""),
  };
  const transfer = {
    address: WBNB,
    topics: [eventTopic("Transfer(address,address,uint256)"), pad(GAS_PAIR), pad(ROUTER)],
    data: "0x" + word(1),
  };
  const r = { to: ROUTER, from: wallet, logs: [swap, transfer] };
  assert.equal(bscLegs(r)[0]?.token, "WBNB");
  assert.throws(() => bscLegs({ ...r, logs: [swap, { ...transfer, address: USDT }] }));
  assert.throws(() => bscLegs({ ...r, logs: [swap, { ...transfer, data: "0x" + word(2) }] }));
});
