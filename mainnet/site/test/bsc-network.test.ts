import assert from "node:assert/strict";
import { test } from "node:test";
import { BscRequired, isBscMainnet, switchToBsc, type Provider } from "../src/app/swap/router.ts";

test("recognizes only BSC mainnet across hex and mobile decimal IDs", () => {
  for (const id of [56, "56", "0x38", "0X038"]) assert.equal(isBscMainnet(id), true);
  for (const id of [1, 97, "0x61", "0x56", "38", "56abc", [56], null]) assert.equal(isBscMainnet(id), false);
});

function wallet(initial: unknown, next: unknown, reject?: number) {
  const calls: string[] = [];
  let current = initial;
  const provider: Provider = {
    async request({method, params}) {
      calls.push(method);
      if (method === "eth_chainId") return current;
      assert.equal(method, "wallet_switchEthereumChain");
      assert.deepEqual(params, [{chainId:"0x38"}]);
      if (reject) throw {code:reject};
      current = next;
      return null;
    },
  };
  return {calls, provider};
}

test("switches only to chain 56 and rechecks the actual network without signing", async () => {
  const {provider, calls} = wallet("0x1", "0x38");
  await switchToBsc(provider);
  assert.deepEqual(calls, ["eth_chainId", "wallet_switchEthereumChain", "eth_chainId"]);
  const same = wallet("56", "56");
  await switchToBsc(same.provider);
  assert.deepEqual(same.calls, ["eth_chainId"]);
});

test("wrong chain after a successful prompt, rejection or unknown network stops the switch", async () => {
  await assert.rejects(switchToBsc(wallet("0x1", "0x61").provider), BscRequired);
  for (const [code, reason] of [[4001, /cancelled/], [4902, /Enable/], [4200, /in your wallet/]] as const) {
    const {provider, calls} = wallet("0x1", "0x38", code);
    await assert.rejects(switchToBsc(provider), reason);
    assert.deepEqual(calls, ["eth_chainId", "wallet_switchEthereumChain"]);
  }
});
