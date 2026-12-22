import { GUARD, GUARD_HASH } from "../payments/core.ts";
import { useEffect, useState } from "preact/hooks";
import { formatUnits } from "../../lib/format.ts";
import source from "../../../../contracts/src/bridge/PaymentDeadlineGuard.sol?raw";

import { challenge, scenarios } from "./lab.ts";
import { useMarket } from "./market.ts";

type Snapshot = Awaited<ReturnType<typeof import("./read.ts").network>>;
export function MainnetStatus() {
  const [snap, set] = useState<Snapshot | null>();
  const [revision, refresh] = useState(0);
  const market = useMarket(revision);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      if (!active) return;
      set(undefined);
      try {
        const x = await (await import("./read.ts")).network();
        if (active) set(x);
      } catch {
        if (active) set(null);
      }
      if (active) timer = setTimeout(read, 60000);
    };
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [revision]);
  const pool = market?.pool;
  const status = market === undefined ? "Reading…" : "Unavailable";
  return (
    <section class="bz-inspect panel">
      <div class="bz-line">
        <h2>Mainnet monitor</h2>
        <button class="text-link" onClick={() => refresh((n) => n + 1)}>
          Refresh
        </button>
      </div>
      <div class="bz-columns">
        <div>
          <strong>Portaldot V3</strong>
          {snap ? (
            <>
              <p class="bz-line">
                Active validators <b>{snap.validators}</b>
              </p>
              <p class="bz-line">
                Best block <b>{snap.best.toLocaleString("en-US")}</b>
              </p>
              <p class="bz-line">
                Finalized <b>{snap.finalized.toLocaleString("en-US")}</b>
              </p>
              <p class="bz-line">
                GRANDPA set <b>{snap.set}</b>
              </p>
              <p class="bz-line">
                Sudo <b>{snap.sudo}</b>
              </p>
              <p class="bz-line">
                RPC{" "}
                <b>
                  {snap.syncing
                    ? "Syncing"
                    : Math.abs(Date.now() - snap.timestamp) > 120000
                      ? "Check block age"
                      : "Responding"}
                </b>
              </p>
            </>
          ) : (
            <p>{snap === null ? "RPC unavailable" : "Reading finalized state…"}</p>
          )}
        </div>
        <div>
          <strong>PancakeSwap V2 · BSC</strong>
          <p class="bz-line">
            WPOT · WPOT / USDT <b>{pool ? formatUnits(pool.wpot, 18, 2) : status}</b>
          </p>
          <p class="bz-line">
            USDT · WPOT / USDT <b>{pool ? formatUnits(pool.usdt, 18, 2) : status}</b>
          </p>
          <p class="bz-line">
            WBNB · USDT / WBNB <b>{pool?.bnb ? formatUnits(pool.bnb.wbnb, 18, 2) : status}</b>
          </p>
          <p class="bz-line">
            USDT · USDT / WBNB <b>{pool?.bnb ? formatUnits(pool.bnb.usdt, 18, 2) : status}</b>
          </p>
          <p class="bz-line">
            BSC block <b>{pool ? pool.block.toLocaleString("en-US") : status}</b>
          </p>
        </div>
      </div>
      <p>Pool reserves use a single BSC block. Check route availability and bridge fees on official iBridge.</p>
      <details class="bz-source">
        <summary>Read PaymentDeadlineGuard.sol · Portaldot V3</summary>
        <p>
          Checks the deadline before a native batch payment. The guard rejects attached POT and cannot hold an
          invoice or confirm a transfer.
        </p>
        <p>
          Deployment <span class="mono">{GUARD ?? "Not configured on mainnet"}</span>
        </p>
        <p>
          Expected runtime hash <span class="mono">{GUARD_HASH}</span>
        </p>
        <pre>
          <code>{source}</code>
        </pre>
      </details>
    </section>
  );
}

export function ReceiptLab() {
  const [results, set] = useState<string[]>([]);
  const [broken, fail] = useState(false);
  const run = () => {
    try {
      challenge();
    } catch {
      fail(true);
      set([]);
      return;
    }
    fail(false);
    set(
      scenarios.map((name) => {
        try {
          challenge(name);
          return "";
        } catch (e) {
          return e instanceof Error ? e.message : "";
        }
      }),
    );
  };
  return (
    <section class="bz-inspect panel">
      <div class="bz-line">
        <h2>Receipt checks · local lab</h2>
        <button class="btn btn--secondary" onClick={run}>
          {results.length ? "Run again" : "Test 8 changes"}
        </button>
      </div>
      <p>
        Run a valid sample first, then change one field at a time using the same checks as Verify. No transactions
        are sent.
      </p>
      <div aria-live="polite">
        {broken && <p role="alert">The valid control failed. Results withheld.</p>}
        {!!results.length && (
          <>
            <strong class={results.every(Boolean) ? "bz-good" : "bz-bad"}>
              Control passed · {results.filter(Boolean).length} of {scenarios.length} changes rejected
            </strong>
            <div class="bz-columns">
              {scenarios.map((name, i) => (
                <div key={name}>
                  <b>{name}</b>
                  <p class={results[i] ? "" : "bz-bad"}>{results[i] || "Unexpectedly accepted"}</p>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
