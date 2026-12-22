import {
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  keccak256,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { ROUTER, WPOT, USDT, WBNB, quantity } from "../pricing.ts";
import { bscRecipient } from "../plan.ts";
import { ensure } from "../inspection/checks.ts";
import type { Quote } from "../routes.ts";

export type SwapAsset = "USDT" | "BNB";
export const tolerances = [10, 50, 100] as const;
export type Tolerance = (typeof tolerances)[number];
export const routerHash = "0x69aef35de7236f9ae83edadff736f01ea40edd8919b2e73d87dea5d3255b8c3e";
export const routerAbi = parseAbi([
  "function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[])",
  "function swapExactTokensForTokens(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline) returns (uint256[])",
  "function swapExactETHForTokens(uint256 amountOutMin,address[] path,address to,uint256 deadline) payable returns (uint256[])",
  "function swapExactTokensForETH(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline) returns (uint256[])",
]);
export interface Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(name: string, callback: () => void): void;
  removeListener?(name: string, callback: () => void): void;
}
export const walletProvider = (): Provider => {
  const provider = (window as { ethereum?: Provider }).ethereum;
  ensure(provider?.request, "Open Bridge Zero in a browser with a BSC wallet such as MetaMask.");
  return provider;
};
export const call = async <T>(provider: Provider, method: string, ...params: unknown[]) =>
  (await provider.request({ method, params })) as T;

// Some mobile wallets return a decimal chain ID instead of an RPC hex quantity.
export function isBscMainnet(id: unknown) {
  return id === 56 || id === "56" || (typeof id === "string" && /^0x0*38$/i.test(id));
}
export class BscRequired extends Error {
  constructor() { super("Select BSC mainnet (chain 56) in your wallet."); }
}
export async function switchToBsc(p: Provider) {
  if (isBscMainnet(await call(p, "eth_chainId"))) return;
  try {
    await call(p, "wallet_switchEthereumChain", { chainId: "0x38" });
  } catch (error) {
    const code = (error as { code?: number } | null)?.code;
    if (code === 4001) throw Error("Network switch cancelled.");
    if (code === 4902) throw Error("Enable BNB Smart Chain mainnet (56) in your wallet, then reconnect.");
    throw Error("Switch to BNB Smart Chain mainnet (56) in your wallet, then reconnect.");
  }
  // A successful wallet prompt alone does not establish the active network.
  if (!isBscMainnet(await call(p, "eth_chainId"))) throw new BscRequired();
}
export function planSwap(q: Quote, asset: SwapAsset, out: boolean, bps: Tolerance) {
  ensure(
    q.action === "PancakeSwap" && q.swap && q.out === out && q.asset === asset,
    "Select a matching BSC swap quote.",
  );
  ensure(tolerances.includes(bps), "Select a supported slippage tolerance.");
  const path: Address[] = asset === "BNB" ? [WPOT, USDT, WBNB] : [WPOT, USDT];
  if (!out) path.reverse();
  const amount = quantity(q.source, 18);
  ensure(q.swap.amounts.length === path.length && amount === q.swap.amounts[0], "Swap input changed.");
  const min = (q.swap.output * BigInt(10000 - bps) + 9999n) / 10000n;
  ensure(min > 0n, "Minimum output is too small.");
  const method: "swapExactTokensForTokens" | "swapExactTokensForETH" | "swapExactETHForTokens" =
    asset === "USDT" ? "swapExactTokensForTokens" : out ? "swapExactTokensForETH" : "swapExactETHForTokens";
  // A wallet may leave a prompt open, so the deadline is part of the signed calldata.
  return {
    asset,
    out,
    bps,
    amount,
    min,
    path,
    method,
    quote: q,
    deadline: BigInt(Math.floor(q.at / 1000) + 300),
    source: out ? "WPOT" : asset,
    destination: out ? asset : "WPOT",
    native: method === "swapExactETHForTokens",
  };
}
export type Swap = ReturnType<typeof planSwap>;
export type Kind = "reset" | "approve" | "swap";
export type Tx = { from: Address; to: Address; value: Hex; data: Hex };
export function transaction(s: Swap, account: string, kind: Kind): Tx {
  const from = bscRecipient(account) as Address;
  if (kind !== "swap") {
    ensure(!s.native, "Native BNB needs no approval.");
    return {
      from,
      to: s.path[0]!,
      value: "0x0",
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [ROUTER, kind === "reset" ? 0n : s.amount],
      }),
    };
  }
  const args = [s.min, s.path, from, s.deadline] as const;
  const data =
    s.method === "swapExactETHForTokens"
      ? encodeFunctionData({ abi: routerAbi, functionName: s.method, args })
      : encodeFunctionData({ abi: routerAbi, functionName: s.method, args: [s.amount, ...args] });
  return { from, to: ROUTER, value: toHex(s.native ? s.amount : 0n), data };
}

export async function checkAccount(p: Provider, expected?: string, connect = false) {
  const rows = await call<string[]>(p, connect ? "eth_requestAccounts" : "eth_accounts");
  if (!isBscMainnet(await call(p, "eth_chainId"))) throw new BscRequired();
  ensure(Array.isArray(rows) && typeof rows[0] === "string", "Connect a BSC wallet first.");
  const account = bscRecipient(rows[0]) as Address;
  ensure(
    !expected || account.toLowerCase() === expected.toLowerCase(),
    "Use the same BSC wallet that receives the swap funds.",
  );
  return account;
}
function fresh(s: Swap) {
  ensure(Date.now() < s.quote.until && Date.now() >= s.quote.at - 10000, "Quote expired. Review the route again.");
}

export async function prepare(p: Provider, s: Swap, expected?: string) {
  fresh(s);
  const from = await checkAccount(p, expected);
  const token = s.path[0]!;
  const read = (to: Address, data: Hex) => call<Hex>(p, "eth_call", { from, to, data }, "latest");
  const [code, bnb, balance, allowance, price, gasPrice] = await Promise.all([
    call<Hex>(p, "eth_getCode", ROUTER, "latest"),
    call<Hex>(p, "eth_getBalance", from, "latest"),
    s.native ? null : read(token, encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [from] })),
    s.native
      ? null
      : read(token, encodeFunctionData({ abi: erc20Abi, functionName: "allowance", args: [from, ROUTER] })),
    read(ROUTER, encodeFunctionData({ abi: routerAbi, functionName: "getAmountsOut", args: [s.amount, s.path] })),
    call<Hex>(p, "eth_gasPrice"),
  ]);
  ensure(keccak256(code) === routerHash, "Unexpected PancakeSwap V2 router code on this network.");
  ensure(
    /^0x[0-9a-f]+$/i.test(bnb) &&
      (s.native ||
        (typeof balance === "string" &&
          typeof allowance === "string" &&
          /^0x[0-9a-f]{64}$/i.test(balance) &&
          /^0x[0-9a-f]{64}$/i.test(allowance))),
    "Invalid balance or allowance response.",
  );
  const available = BigInt(balance ?? bnb);
  ensure(available >= s.amount, "Insufficient " + s.source + " balance in the connected BSC wallet.");
  const allowed = allowance === null ? null : BigInt(allowance);
  const kind: Kind = allowed === null || allowed >= s.amount ? "swap" : allowed > 0n ? "reset" : "approve";
  const quoted = decodeFunctionResult({ abi: routerAbi, functionName: "getAmountsOut", data: price });
  const checkAmounts = (values: readonly bigint[]) => {
    const value = values.at(-1)!;
    ensure(
      values.length === s.path.length && values[0] === s.amount && value >= s.min,
      "Price fell below the minimum. Review again.",
    );
    return value;
  };
  const output = checkAmounts(quoted);
  const tx = transaction(s, from, kind);
  const [simulation, estimate] = await Promise.all([
    call<Hex>(p, "eth_call", tx, "latest"),
    call<Hex>(p, "eth_estimateGas", tx),
  ]);
  if (kind === "swap") checkAmounts(decodeFunctionResult({ abi: routerAbi, functionName: s.method, data: simulation }));
  else
    ensure(
      decodeFunctionResult({ abi: erc20Abi, functionName: "approve", data: simulation }) === true,
      "Token approval simulation failed.",
    );
  const gas = (BigInt(estimate) * 120n + 99n) / 100n;
  const fee = gas * BigInt(gasPrice);
  ensure(gas > 0n && gas <= 1000000n && fee > 0n, "Invalid BSC gas estimate.");
  ensure(BigInt(bnb) >= fee + BigInt(tx.value), "Keep more BNB in the wallet for gas.");
  await checkAccount(p, from);
  fresh(s);
  return { tx, kind, available, allowed, output, gas, fee, gasPrice: BigInt(gasPrice) };
}
export type Prepared = Awaited<ReturnType<typeof prepare>>;
