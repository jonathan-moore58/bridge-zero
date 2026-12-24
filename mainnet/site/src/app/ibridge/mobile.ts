import type { Provider } from "../swap/router.ts";

export class ServiceUnavailable extends Error {}
export type Action = "prepare" | "status" | "start";

// Only reads may be repeated. A lost response to start must be reconciled via status.
export async function requestCheck<T>(action: Action, run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (action === "start" || !(error instanceof ServiceUnavailable)) throw error;
    return await run();
  }
}

const readLabels = new Map([
  ["eth_call", "WPOT balance"],
  ["eth_accounts", "wallet account"],
  ["eth_chainId", "BSC network"],
]);

// Bound slow wallet RPC reads. Never retry wallet prompts, switches or signatures.
export async function walletRead(p: Provider, args: Parameters<Provider["request"]>[0], timeout = 9000) {
  const label = readLabels.get(args.method);
  if (!label) return p.request(args);
  for (let i = 0; i < 2; i++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        p.request(args),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("Wallet timeout")), timeout);
        }),
      ]);
    } catch (error) {
      const info = error as {code?:number; message?:string} | null;
      if (info?.code === 4001 || !/timeout|timed out|network error/i.test(info?.message ?? "")) throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw Error("Wallet timed out reading the " + label + ". Check your BSC connection.");
}
