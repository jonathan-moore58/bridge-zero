import test from "node:test";
import assert from "node:assert/strict";

import { eventTopic } from "../src/lib/hashes.ts";
import { challenge, scenarios } from "../src/app/inspection/lab.ts";
import { bscLegs, compare, examples, type Evidence, SENDER, CUSTODY } from "../src/app/inspection/checks.ts";
import { WPOT, PAIR } from "../src/app/pricing.ts";

test("RPC control sample matches", () => assert.equal(challenge().difference, "0"));
for (const scenario of scenarios) test("RPC rejects " + scenario, () => assert.throws(() => challenge(scenario)));

const account = "5CMcQCiNUD6HeYXcSQuCYLebTaFqryFyg8ERL59JupCYwcx8";
const bsc: Evidence = {
  mode: "bsc",
  hash: examples.bsc,
  height: 1,
  finalized: 4,
  time: 20,
  index: 1,
  legs: [{ kind: "deposit", from: WPOT, to: CUSTODY, token: "WPOT", amount: 5500000000000000000n }],
};
const pot: Evidence = {
  mode: "pot",
  hash: examples.pot,
  height: 3,
  finalized: 5,
  time: 30,
  index: 1,
  legs: [{ kind: "payout", from: "custody", to: account, token: "POT", amount: 500000000000000n }],
};

test("compare uses the requested recipient in a batch and keeps 18 to 14 decimal precision", () => {
  const batch = { ...pot, legs: [{ ...pot.legs[0]!, to: "other" }, ...pot.legs] };
  assert.equal(compare(bsc, batch, account, "5").difference, "0.5");
  assert.throws(() => compare(bsc, pot, account, "5.00000000000001"), /amount/);
  assert.throws(() => compare(bsc, { ...pot, time: 10 }, account, "5"), /predates/);
  assert.throws(() => compare(bsc, { ...pot, legs: [...pot.legs, ...pot.legs] }, account, "5"), /ambiguous/);
  assert.throws(() => compare({ ...bsc, legs: [...bsc.legs, ...bsc.legs] }, pot, account, "5"), /single/);
  assert.throws(() => compare({ ...bsc, mode: "anchor" }, pot, account, "5"), /mainnet/);
  assert.throws(() => compare({ ...bsc, legs: [{ ...bsc.legs[0]!, amount: 1n }] }, pot, account, "5"), /exceeds/);
});

const word = (v: bigint) => v.toString(16).padStart(64, "0");
const pad = (a: string) => "0x" + a.slice(2).padStart(64, "0");
const transfer = eventTopic("Transfer(address,address,uint256)");
test("a random WPOT transfer to custody does not count as an iBridge payment", () => {
  const log = { address: WPOT, topics: [transfer, pad(PAIR), pad(CUSTODY)], data: "0x" + word(5n) };
  const pay = {
    address: SENDER,
    topics: [
      "0x25b1def1215edffc3dd33e3a84ecbebb3f592728a744552e758ee1412c7ec237",
      examples.bsc,
      pad(PAIR),
      pad(CUSTODY),
    ],
    data: "0x" + word(128n) + pad(WPOT).slice(2) + word(3n) + word(5n) + word(0n),
  };
  const r = { from: PAIR, to: SENDER, logs: [log, pay] };
  assert.equal(bscLegs(r)[0]?.kind, "deposit");
  assert.throws(() => bscLegs({ ...r, logs: [log] }));
  assert.throws(() => bscLegs({ ...r, logs: [{ ...log, data: "0x" + word(6n) }, pay] }));
  assert.throws(() => bscLegs({ ...r, to: CUSTODY }));
});
test("PancakeSwap needs the correct pair, output token, amount and recipient", () => {
  const swap = {
    address: PAIR,
    topics: [eventTopic("Swap(address,uint256,uint256,uint256,uint256,address)"), pad(SENDER), pad(SENDER)],
    data: "0x" + word(0n) + word(60n) + word(5n) + word(0n),
  };
  const paid = { address: WPOT, topics: [transfer, pad(PAIR), pad(SENDER)], data: "0x" + word(5n) };
  const r = { from: SENDER, to: PAIR, logs: [swap, paid] };
  assert.equal(bscLegs(r)[0]?.kind, "swap");
  assert.throws(() => bscLegs({ ...r, logs: [swap] }));
  assert.throws(() => bscLegs({ ...r, logs: [swap, { ...paid, address: PAIR }] }));
  assert.throws(() => bscLegs({ ...r, logs: [{ ...swap, address: SENDER }, paid] }));
});
