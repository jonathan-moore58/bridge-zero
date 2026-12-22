import { decodeFunctionData, erc20Abi, keccak256, stringToHex, type Hex } from "viem";
import { isHash, checkReceipt, bscLegs, ensure, type Block, type Receipt } from "../inspection/checks.ts";
import { WPOT, USDT, WBNB, PAIR, GAS_PAIR, ROUTER } from "../pricing.ts";
import { call, isBscMainnet, routerAbi, type Provider, type Tx } from "./router.ts";
import { exact } from "../routes.ts";
export type Pending = { hash: Hex; tx: Tx };
type Mined = { from: string; to: string; value: Hex; input: Hex; blockHash: Hex; hash: Hex };
export async function settlement(p: Provider, { hash, tx }: Pending) {
  ensure(isHash(hash) && isBscMainnet(await call(p, "eth_chainId")), "Check the BSC mainnet wallet and hash.");
  const receipt = await call<Receipt | null>(p, "eth_getTransactionReceipt", hash);
  if (!receipt) return;
  ensure(receipt.transactionHash === hash, "Unexpected BSC receipt.");
  const [head, block, mined] = await Promise.all([
    call<Block>(p, "eth_getBlockByNumber", "finalized", false),
    call<Block>(p, "eth_getBlockByNumber", receipt.blockNumber, false),
    call<Mined>(p, "eth_getTransactionByHash", hash),
  ]);
  ensure(head && block && mined && Number.isSafeInteger(Number(head.number)), "Cannot determine finality yet.");
  if (Number(head.number) < Number(receipt.blockNumber)) return;
  const from = tx.from.toLowerCase();
  ensure(
    mined.hash === hash &&
      mined.from === from &&
      mined.to === tx.to &&
      mined.input === tx.data &&
      BigInt(mined.value) === BigInt(tx.value) &&
      mined.blockHash === block.hash &&
      receipt.from === from &&
      receipt.to === tx.to,
    "The mined transaction differs from the wallet review.",
  );
  checkReceipt(hash, receipt, block, Number(head.number));
  if (tx.to !== ROUTER) {
    const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: tx.data });
    ensure(
      (tx.to === WPOT || tx.to === USDT) && functionName === "approve" && args[0].toLowerCase() === ROUTER,
      "Unexpected approval.",
    );
    return { token: "approval" as const, amount: exact(args[1]) };
  }
  const swap = decodeFunctionData({ abi: routerAbi, data: tx.data });
  ensure(swap.functionName !== "getAmountsOut", "Missing swap call.");
  const nativeIn = swap.functionName === "swapExactETHForTokens";
  const nativeOut = swap.functionName === "swapExactTokensForETH";
  const [minimum, path, recipient] =
    swap.functionName === "swapExactETHForTokens" ? swap.args : ([swap.args[1], swap.args[2], swap.args[3]] as const);
  ensure(recipient.toLowerCase() === from, "Unexpected swap recipient.");
  const addresses = path.map((a) => a.toLowerCase());
  const selling = addresses[0] === WPOT;
  const route = nativeIn ? [WBNB, USDT, WPOT] : nativeOut ? [WPOT, USDT, WBNB] : selling ? [WPOT, USDT] : [USDT, WPOT];
  ensure(addresses.join() === route.join(), "Unexpected swap path.");
  const legs = bscLegs(receipt).filter((l) => l.kind === "swap");
  const finalToken = nativeOut ? "WBNB" : selling ? "USDT" : "WPOT";
  const payout = legs.filter(
    (l) => l.from === (nativeOut ? GAS_PAIR : PAIR) && l.token === finalToken && l.to === (nativeOut ? ROUTER : from),
  );
  ensure(payout.length === 1 && payout[0]!.amount >= minimum, "No matching final pool output.");
  const value = payout[0]!.amount;
  if (nativeIn || nativeOut)
    ensure(
      legs.some(
        (l) => l.token === "USDT" && l.from === (nativeIn ? GAS_PAIR : PAIR) && l.to === (nativeIn ? PAIR : GAS_PAIR),
      ),
      "Missing intermediate USDT swap.",
    );
  if (nativeOut)
    ensure(
      receipt.logs.some(
        (l) =>
          l.address === WBNB &&
          l.topics[0] === keccak256(stringToHex("Withdrawal(address,uint256)")) &&
          l.topics[1] === "0x" + ROUTER.slice(2).padStart(64, "0") &&
          BigInt(l.data) === value,
      ),
      "Missing WBNB withdrawal.",
    );
  return {
    token: nativeOut ? ("BNB" as const) : selling ? ("USDT" as const) : ("WPOT" as const),
    amount: exact(value),
  };
}
