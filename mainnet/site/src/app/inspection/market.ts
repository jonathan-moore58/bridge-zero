import { poolRead } from "../../../build/market.mjs";
import { useEffect, useState } from "preact/hooks";
export type Market = {
  at: number;
  pool: {
    block: number;
    at: number;
    bnb: { usdt: string; wbnb: string } | null;
    wpot: string;
    usdt: string;
  } | null;
  bridge: {
    fee: string;
    outbound: boolean;
    inbound: boolean;
    maxPot: string;
    maxWpot: string;
    minimum: string | null;
    revision: number;
  } | null;
};

export async function marketNow(): Promise<Market> {
  return { pool: await poolRead(), bridge: null, at: Date.now() };
}

export function useMarket(revision: number, enabled = true) {
  const [data, set] = useState<Market | null>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const update = async () => {
      try {
        const m = await marketNow();
        if (live) set(m);
      } catch {
        if (live) set(null);
      }
    };
    set(undefined);
    void update();
    const timer = setInterval(update, 30000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [revision, enabled]);
  return data;
}
