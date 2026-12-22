// Read-only, fixed destinations. Neither wallet addresses nor user input leave the browser here.
const endpoints = ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.bnbchain.org"];
const pair = "0xd354bb09e83a0949f0fdb1d660f1b364efeac3db";
const wpot = "0x123b057a772d463174fcfbf0f97e6ccdb166a999";
const usdt = "0x55d398326f99059ff775485246999027b3197955";
const gasPair = "0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae";
const wbnb = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
const factory = "0xca143ce32fe78f1f7019d7d551a6402fc5350c73";

async function read(url, options) {
  const r = await fetch(url, { ...options, signal: AbortSignal.timeout(8500), redirect: "error" });
  if (!r.ok) throw Error("Read failed");
  return r.json();
}
async function rawRpc(bsc, method, params = []) {
  const { result } = await read(bsc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params }),
  });
  return result;
}
async function rpc(bsc, method, params = []) {
  const result = await rawRpc(bsc, method, params);
  if (!/^0x[a-f0-9]+$/i.test(result)) throw Error("Invalid RPC response");
  return result.toLowerCase();
}

async function pairAt(bsc, to, first, second, block) {
  const call = (data) => rpc(bsc, "eth_call", [{ to, data }, block]);
  const [t0, t1, owner, reserves] = await Promise.all([
    call("0x0dfe1681"),
    call("0xd21220a7"),
    call("0xc45a0155"),
    call("0x0902f1ac"),
  ]);
  const word = (a) => "0x" + a.slice(2).padStart(64, "0");
  if (t0 !== word(first) || t1 !== word(second) || owner !== word(factory) || reserves.length !== 194)
    throw Error("Pair mismatch");
  const values = [2, 66].map((i) => BigInt("0x" + reserves.slice(i, i + 64)));
  if (values.some((v) => v < 1n || v >= 2n ** 112n)) throw Error("Empty reserves");
  return values.map(String);
}

// Use one mainnet height for both V2 hops. A missing gas-token pool only blocks BNB.
async function readAt(bsc) {
  const [network, block] = await Promise.all([rpc(bsc, "eth_chainId"), rpc(bsc, "eth_blockNumber")]);
  if (BigInt(network) !== 56n || !Number.isSafeInteger(Number(block))) throw Error("Wrong network");
  const [primary, gas, header] = await Promise.all([
    pairAt(bsc, pair, wpot, usdt, block),
    pairAt(bsc, gasPair, usdt, wbnb, block).catch(() => null),
    rawRpc(bsc, "eth_getBlockByNumber", [block, false]),
  ]);
  const at = Number(header?.timestamp) * 1000;
  if (header?.number !== block || !Number.isSafeInteger(at) || Math.abs(Date.now() - at) > 30000)
    throw Error("Stale BSC block");
  return {
    block: Number(block),
    at,
    wpot: primary[0],
    usdt: primary[1],
    bnb: gas ? { usdt: gas[0], wbnb: gas[1] } : null,
  };
}

// Retry the full snapshot on another node. Never mix blocks or chains.
export async function poolRead() {
  for (const endpoint of endpoints) {
    try {
      return await readAt(endpoint);
    } catch {
      // A failed or stale read is not usable for pricing.
    }
  }
  throw Error("No recent BSC snapshot available.");
}
