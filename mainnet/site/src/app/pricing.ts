export const GAS_PAIR = "0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae";
export const WBNB = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
export const USDT = "0x55d398326f99059ff775485246999027b3197955";
export const ROUTER = "0x10ed43c718714eb63d5aa57b78b54704e256024e";
export const PAIR = "0xd354bb09e83a0949f0fdb1d660f1b364efeac3db";
export const WPOT = "0x123b057a772d463174fcfbf0f97e6ccdb166a999";
export function quantity(text: string, decimals: number): bigint {
  if (text.length > 60 || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) throw Error("Enter a positive decimal amount.");
  const [whole, part = ""] = text.split(".");
  if (part.length > decimals) throw Error(`Use at most ${decimals} decimal places.`);
  const amount = BigInt(whole + part.padEnd(decimals, "0"));
  if (!amount || amount >= 1n << 128n) throw Error("Amount out of range.");
  return amount;
}

// Exact-input PancakeSwap V2 quote. WPOT and USDT both use 18 decimals on BSC.
export function swapQuote(amount: bigint, reserveIn: bigint, reserveOut: bigint) {
  if (amount <= 0n || reserveIn <= 0n || reserveOut <= 0n) throw Error("No liquidity.");
  const effective = amount * 9975n;
  const output = (effective * reserveOut) / (reserveIn * 10000n + effective);
  return { output, impactBps: 10000n - (output * reserveIn * 10000n) / (amount * reserveOut) };
}

// Buying the exact WPOT input for an inbound transfer, rounded up as in V2 getAmountIn.
export function buyQuote(amount: bigint, usdt: bigint, wpot: bigint) {
  if (amount <= 0n || usdt <= 0n || amount >= wpot) throw Error("Not enough WPOT in the pool.");
  const input = (usdt * amount * 10000n) / ((wpot - amount) * 9975n) + 1n;
  return { input, impactBps: 10000n - (amount * usdt * 10000n) / (input * wpot) };
}
