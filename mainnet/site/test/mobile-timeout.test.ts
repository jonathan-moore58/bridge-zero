import test from "node:test";
import assert from "node:assert/strict";
import { requestCheck, ServiceUnavailable, walletRead } from "../src/app/ibridge/mobile.ts";

test("lost status and review responses can retry once, a signed start never does", async () => {
  for (const action of ["status", "prepare", "start"] as const) {
    let count = 0;
    const call = requestCheck(action, async () => {
      if (++count === 1) throw new ServiceUnavailable();
      return "received";
    });
    if (action === "start") await assert.rejects(call, ServiceUnavailable);
    else assert.equal(await call, "received");
    assert.equal(count, action === "start" ? 1 : 2);
  }
  let count = 0;
  await assert.rejects(requestCheck("prepare", async () => {
    count++;
    throw Error("Declined");
  }), /Declined/);
  assert.equal(count, 1);
});

test("wallet read timeout recovers without prompting or replaying user actions", async () => {
  for (const method of ["eth_call", "eth_accounts", "eth_chainId", "eth_requestAccounts", "personal_sign", "wallet_switchEthereumChain"]) {
    let count = 0;
    const result = walletRead({ request: async () => {
      if (++count === 1) throw Error("Request timeout");
      return "ok";
    }}, { method });
    if (["eth_call", "eth_accounts", "eth_chainId"].includes(method)) {
      assert.equal(await result, "ok");
      assert.equal(count, 2);
    } else {
      await assert.rejects(result, /timeout/);
      assert.equal(count, 1);
    }
  }
});

test("hung balance reads stop and a wallet rejection is final", async () => {
  let count = 0;
  await assert.rejects(walletRead({request: () => {
    count++;
    return new Promise(() => {});
  }}, {method:"eth_call"}, 5), /WPOT balance/);
  assert.equal(count, 2);
  count = 0;
  await assert.rejects(walletRead({request: async () => {
    count++;
    throw Object.assign(Error("timeout"), { code: 4001 });
  }}, {method:"eth_chainId"}), /timeout/);
  assert.equal(count, 1);
});
