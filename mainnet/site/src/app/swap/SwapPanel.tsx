import { useState, useEffect, useRef } from "preact/hooks";
import { formatUnits } from "../../lib/format.ts";
import { ROUTER } from "../pricing.ts";
import { exact, type Quote } from "../routes.ts";
import {
  checkAccount,
  planSwap,
  prepare,
  tolerances,
  walletProvider,
  type Prepared,
  type SwapAsset,
  type Tolerance,
} from "./router.ts";
function problem(e: unknown) {
  if ((e as { code?: number })?.code === 4001) return "Wallet request declined.";
  return e instanceof Error ? e.message.slice(0, 220) : "The wallet could not complete this check.";
}
type Props = {
  quote: Quote;
  asset: SwapAsset;
  out: boolean;
  recipient: string;
  lock: (on: boolean) => void;
};
export function SwapPanel({ quote, asset, out, recipient, lock }: Props) {
  const [bps, choose] = useState<Tolerance>(50);
  const [ready, set] = useState<Prepared>();
  const [issue, fail] = useState("");
  const [busy, wait] = useState(false);
  const active = useRef(0);
  const working = useRef(false);
  const swap = planSwap(quote, asset, out, bps);
  useEffect(() => {
    const invalidate = () => {
      active.current++;
      set(undefined);
      fail("Wallet changed. Check the new account and network.");
    };
    let p;
    try {
      p = walletProvider();
    } catch {
      return () => {
        active.current++;
      };
    }
    const provider = p;
    const events = ["accountsChanged", "chainChanged", "disconnect"];
    events.forEach((n) => provider.on?.(n, invalidate));
    return () => {
      active.current++;
      events.forEach((n) => provider.removeListener?.(n, invalidate));
    };
  }, []);
  async function run() {
    if (working.current) return;
    let version = active.current;
    const valid = () => version === active.current;
    working.current = true;
    lock(true);
    wait(true);
    fail("");
    try {
      const p = walletProvider();
      const account = await checkAccount(p, recipient || undefined, true);
      // Some wallets emit accountsChanged during the initial connect prompt.
      version = active.current;
      fail("");
      const result = await prepare(p, swap, account);
      if (valid() && p === walletProvider()) set(result);
    } catch (e) {
      set(undefined);
      fail(problem(e));
    } finally {
      working.current = false;
      lock(false);
      wait(false);
    }
  }
  const action =
    ready?.kind === "reset"
      ? "Reset allowance to zero"
      : ready?.kind === "approve"
        ? "Approve " + quote.source + " " + swap.source
        : "Swap " + swap.source + " for " + swap.destination;
  return (
    <section class="bz-market panel swap-panel">
      <div>
        <strong>PancakeSwap V2 · BSC</strong>
        <span>Read-only preview</span>
      </div>
      <fieldset class="pay-exp route-assets" disabled={busy}>
        <legend>Slippage tolerance</legend>
        <div>
          {tolerances.map((t) => (
            <button
              key={t}
              aria-pressed={bps === t}
              onClick={() => {
                set(undefined);
                fail("");
                choose(t);
              }}
            >
              {formatUnits(BigInt(t), 2)}%
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <span>Estimated minimum</span>
        <b>
          {exact(swap.min)} {swap.destination}
        </b>
      </div>
      <p>
        {swap.native
          ? "Native BNB needs no token approval. Keep extra BNB for gas."
          : "If needed, approve only " +
            quote.source +
            " " +
            swap.source +
            " for this router. Each approval requires BNB gas."}
      </p>
      <p>
        This estimate uses the V2 path below. PancakeSwap may choose another path. Confirm the token, minimum
        output and fees there.
      </p>
      <details class="route-details">
        <summary>Router &amp; path</summary>
        <p class="mono">{ROUTER}</p>
        <p>{swap.method}</p>
        {swap.path.map((a) => (
          <p class="mono" key={a}>
            {a}
          </p>
        ))}
      </details>
      <>
        <button class="btn btn--secondary btn--block" disabled={busy} onClick={run}>
          {busy ? "Checking wallet…" : ready ? "Recheck wallet" : "Check BSC wallet & simulate"}
        </button>
        <p>Shares your BSC address and checks balances, allowance and gas. This check needs no signature.</p>
      </>
      {issue && <p role="alert">{issue}</p>}
      {ready && (
        <>
          <p class="mono">{ready.tx.from}</p>
          <div>
            <span>Balance</span>
            <b>
              {exact(ready.available)} {swap.source}
            </b>
          </div>
          {ready.allowed !== null && (
            <div>
              <span>Allowance</span>
              <b>{ready.allowed >= swap.amount ? "Sufficient" : exact(ready.allowed) + " " + swap.source}</b>
            </div>
          )}
          <div>
            <span>Current router quote</span>
            <b>
              {exact(ready.output)} {swap.destination}
            </b>
          </div>
          <div>
            <span>Gas budget for this step</span>
            <b>{exact(ready.fee)} BNB</b>
          </div>
          <p role="status">Simulation only · {action}</p>
        </>
      )}
      <p class="route-demo">This simulation cannot submit an approval or swap.</p>
    </section>
  );
}
