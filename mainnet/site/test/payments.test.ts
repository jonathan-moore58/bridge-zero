import test from "node:test";
import assert from "node:assert/strict";
import { encodeAddress } from "@polkadot/util-crypto";
import { ed25519 } from "@noble/curves/ed25519";
import * as sr from "@scure/sr25519";
import { bytesToHex, hexToBytes } from "../src/lib/hex.ts";
import {
  GUARD,
  authenticate,
  makePayment,
  encode,
  decode,
  normalize,
  reference,
  guardData,
  validAt,
  matchPayment,
  preview,
  checkCode,
  batchBytes,
  signingData,
  message,
  total,
  nowSec,
  UNIT,
  type Payment,
  type Receipt,
} from "../src/app/payments/core.ts";
import { readFileSync } from "node:fs";
import { pending, save, reserve, recent } from "../src/app/payments/history.ts";
import { ACCOUNT } from "../src/app/inspection/checks.ts";
import { reviewPayment, checkSettlement } from "../src/app/payments/live.ts";

const seed = crypto.getRandomValues(new Uint8Array(32));
const merchant = encodeAddress(ed25519.getPublicKey(seed), 42);
const to = encodeAddress(new Uint8Array(32).fill(0x33), 42);
const payer = encodeAddress(new Uint8Array(32).fill(0x44), 42);
const rows = [
  { address: merchant, amount: "5" },
  { address: to, amount: "3.00000000000001" },
];
const request = () => makePayment("request", rows.slice(0, 1), "Logo · کام", 86400);
const batch = () => makePayment("send", rows, "Rewards", 900);
const guard = "0xabababababababababababababababababababab" as const;
const sign = (p: Payment): Payment => ({ ...p, signature: bytesToHex(ed25519.sign(hexToBytes(signingData(p)), seed)) });
test("Signed request round-trips with Unicode. Every payment field is authenticated", async () => {
  const p = sign(request());
  assert.deepEqual(decode(encode(p)), p);
  assert(await authenticate(decode(encode(p))));
  for (const v of [
    { memo: "wrong" },
    { nonce: "22".repeat(16) },
    { created: p.created + 1 },
    { expiry: p.expiry - 1 },
    { rows: [rows[1]!] },
    { rows: [{ address: merchant, amount: "50" }] },
  ]) {
    const changed = { ...p, ...v };
    await assert.rejects(authenticate(decode(encode(changed))), /signature/);
  }
  assert.equal(await authenticate({ ...p, signature: null }), false);
});
test("sr25519 raw and wrapped signatures with the correct wallet tag", async () => {
  const secret = sr.secretFromSeed(seed);
  const p = makePayment("request", [{ address: encodeAddress(sr.getPublicKey(secret), 42), amount: "7" }], "", 3600);
  const raw = sr.sign(secret, hexToBytes(signingData(p)));
  assert(await authenticate({ ...p, signature: bytesToHex(raw) }));
  const wrapped = sr.sign(secret, new TextEncoder().encode("<Bytes>" + message(p) + "</Bytes>"));
  assert(await authenticate({ ...p, signature: bytesToHex(Uint8Array.from([1, ...wrapped])) }));
  await assert.rejects(authenticate({ ...p, signature: bytesToHex(Uint8Array.from([0, ...wrapped])) }));
});
test("Reject damaged links, excessive fields and out-of-range amounts", () => {
  const tok = encode(request());
  for (const input of ["", tok + "1", tok.slice(1), tok.repeat(50)]) assert.throws(() => decode(input));
  for (const amount of ["0", "-1", "0.000000000000001", "1e7", "1".repeat(42)])
    assert.throws(() => normalize([{ address: to, amount }]));
  assert.throws(() => makePayment("request", rows, "", 10));
  assert.throws(() => makePayment("send", rows, "\u202e", 10));
  assert.throws(() => makePayment("send", rows, "", 0));
});
test("Reject invalid, self, duplicate and custody recipients", () => {
  for (const address of [payer, ACCOUNT, to.slice(0, -2), to + "1", ""]) {
    assert.throws(() => normalize([{ address, amount: "1" }], payer));
  }
  assert.throws(() => normalize([...rows, rows[0]!]));
  assert.throws(() => normalize(Array.from({ length: 21 }, () => rows[0]!)));
  assert.throws(() => normalize([]));
});
test("Guard payload uses big-endian exclusive expiry and full 28-byte reference", () => {
  const p = batch();
  const v = hexToBytes(guardData(p));
  assert.equal(v.length, 32);
  assert.equal(new DataView(v.buffer).getUint32(0), p.expiry);
  assert.equal(bytesToHex(v.slice(4)), reference(p).slice(0, 58));
  validAt(p, p.expiry - 1);
  assert.throws(() => validAt(p, p.expiry));
  assert.throws(() => validAt(p, p.expiry + 1));
  assert.throws(() => validAt(p, p.created - 61));
  assert.notEqual(guardData(p), guardData({ ...p, rows: [...rows].reverse() }));
});
test("Budget simulation is exact and never leaves a partial amount", () => {
  const p = batch(),
    sum = total(rows);
  assert.equal(sum, 8n * UNIT + 1n);
  assert.deepEqual(preview(p, sum, nowSec()), { failed: 0, count: 2, remaining: 0n });
  assert.deepEqual(preview(p, sum - 1n, nowSec()), { failed: 2, count: 0, remaining: sum - 1n });
  assert.throws(() => preview(p, sum, p.expiry));
});
test("Verified transfer events must match every call, signer, recipient, amount and expiry", () => {
  const p = batch();
  const transfers = [
    { from: payer, to: merchant, units: 5n * UNIT },
    { from: payer, to, units: 3n * UNIT + 1n },
  ];
  const receipt: Receipt = { signer: payer, time: p.created, method: batchBytes(p, guard), completed: 3, transfers };
  matchPayment(p, guard, receipt);
  for (const x of [
    { signer: to },
    { time: p.expiry },
    { completed: 2 },
    { transfers: [] },
    { transfers: [...transfers].reverse() },
    { transfers: [transfers[0]!, { ...transfers[1]!, units: 3n * UNIT }] },
  ])
    assert.throws(() => matchPayment(p, guard, { ...receipt, ...x }));
  assert.throws(() => matchPayment({ ...p, nonce: "01".repeat(16) }, guard, receipt));
  assert.throws(() => matchPayment(p, "0x1111111111111111111111111111111111111111", receipt));
});
test("Contract pin and preview safety gate block every unconfigured live transaction", async () => {
  const { runtime } = JSON.parse(readFileSync(new URL("../../docs/guard-artifact.json", import.meta.url), "utf8"));
  checkCode(runtime);
  checkCode(("0x5c" + runtime.slice(2)) as `0x${string}`);
  assert.throws(() => checkCode((runtime.slice(0, -2) + "00") as `0x${string}`));
  assert.equal(GUARD, null);
  await assert.rejects(
    reviewPayment(batch(), {} as never, () => true),
    /preview/,
  );
  await assert.rejects(checkSettlement(request(), "0x00"), /deployment/);
});
test("Recorded transaction locks survive local activity eviction", () => {
  const state = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => state.get(k) ?? null, setItem: (k: string, v: string) => state.set(k, v) },
  });
  const p = request(),
    hash = bytesToHex(new Uint8Array(32).fill(1));
  reserve(p, hash);
  for (let i = 0; i < 26; i++) save(request(), "created");
  assert.equal(recent().length, 25);
  assert.equal(pending(p), hash);
  assert.throws(() => reserve(p, bytesToHex(new Uint8Array(32).fill(2))));
  Reflect.deleteProperty(globalThis, "localStorage");
});
