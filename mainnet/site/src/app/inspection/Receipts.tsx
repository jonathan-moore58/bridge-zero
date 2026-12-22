import { RecordReceipt } from "../RecordReceipt.tsx";
import type { Connection } from "../Wallet.tsx";
import type { Hex } from "../../lib/hex.ts";
import { ANCHOR, fingerprint, digestOK } from "../anchor.ts";
import { useState } from "preact/hooks";

import { Icon, short } from "../ui.tsx";
import { compare, describe, examples, isHash, modes, type Evidence, type Leg, type Mode } from "./checks.ts";

type Saved = {
  mode: Evidence["mode"];
  hash: string;
  kind: Leg["kind"];
  height: number;
  count: number;
  checked: number;
};
const storage = "bz-mainnet.rpc-checks.1";
function saved(): Saved[] {
  try {
    const rows: Saved[] = JSON.parse(localStorage.getItem(storage) ?? "[]");
    return rows
      .filter(
        (r) =>
          r &&
          (r.mode === "bsc" || r.mode === "pot" || (ANCHOR && r.mode === "anchor")) &&
          isHash(r.hash) &&
          ["swap", "deposit", "payout", "anchor"].includes(r.kind) &&
          [r.height, r.checked, r.count].every((n) => Number.isSafeInteger(n) && n > 0),
      )
      .slice(0, 24);
  } catch {
    return [];
  }
}
function save(e: Evidence) {
  const row: Saved = {
    mode: e.mode,
    hash: e.hash,
    kind: e.legs[0]?.kind ?? "anchor",
    height: e.height,
    count: e.legs.length || 1,
    checked: Date.now(),
  };
  try {
    localStorage.setItem(storage, JSON.stringify([row, ...saved().filter((r) => r.hash !== e.hash)].slice(0, 24)));
  } catch {
    /* Private browsing. */
  }
}
export const recheck = (mode: Evidence["mode"], hash: string) =>
  "#/verify?check=" + mode + "&hash=" + encodeURIComponent(hash);
export function CheckedActivity() {
  const list = saved();
  const [all, show] = useState(false);
  return (
    <section class="bz-inspect panel">
      <div class="bz-line">
        <h2>Receipt checks</h2>
        <a href="#/verify?check=bsc" class="text-link">
          Check a hash <Icon id="i-external" cls="i--14" />
        </a>
      </div>
      <p>
        {list.length
          ? "Recent checks in this browser. Open a row to check again."
          : "Check a mainnet deposit, payout or swap without connecting a wallet. Results appear here."}
      </p>
      <WalletSearch />
      {list.slice(0, all ? 24 : 3).map((r) => (
        <a key={r.hash} href={recheck(r.mode, r.hash)} class="bz-line bz-saved">
          <span>
            {modes[r.mode]} · {r.count > 1 ? r.count + " events" : r.kind}
            <small>RPC checked · block {r.height.toLocaleString("en-US")}</small>
          </span>
          <span class="mono">{short(r.hash)} →</span>
        </a>
      ))}
      {list.length > 3 && (
        <button class="text-link" onClick={() => show(!all)}>
          {all ? "Show less" : "Show all " + list.length}
        </button>
      )}
    </section>
  );
}

function WalletSearch() {
  const [text, edit] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [result, set] = useState<Awaited<ReturnType<typeof import("./read.ts").discover>>>();
  const search = async (event: Event) => {
    event.preventDefault();
    if (busy) return;
    set(undefined);
    fail("");
    wait(true);
    try {
      const { discover } = await import("./read.ts");
      set(await discover(text.trim().toLowerCase()));
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not read BSC.");
    } finally {
      wait(false);
    }
  };
  return (
    <details class="bz-search">
      <summary>Find recent WPOT activity on BSC</summary>
      <form class="bz-fields" onSubmit={search}>
        <label>
          BSC mainnet wallet
          <input
            placeholder="0x…"
            required
            autoComplete="off"
            spellcheck={false}
            maxLength={42}
            value={text}
            disabled={busy}
            onInput={(e) => {
              edit(e.currentTarget.value);
              set(undefined);
              fail("");
            }}
          />
        </label>
        <p>
          Search sends this address to the public BSC node. Checks up to five transactions in the last 5,000 finalized
          blocks.
        </p>
        <button class="btn btn--secondary" disabled={busy}>
          {busy ? "Searching…" : "Search WPOT"}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {result && (
        <div aria-live="polite">
          <p>
            Blocks {result.from}–{result.head} · {result.items.length} results
          </p>
          {result.items.map(({ hash, evidence }) => (
            <a class="bz-line bz-saved" key={hash} href={recheck("bsc", hash)}>
              <span>
                {evidence
                  ? evidence.legs.map((l) => l.kind + " · " + describe(l)).join(", ")
                  : "Other transfer or unverified"}
                <small>{evidence ? "RPC checked · block " + evidence.height : "Open to check the receipt"}</small>
              </span>
              <span class="mono">{short(hash)} →</span>
            </a>
          ))}
        </div>
      )}
    </details>
  );
}

function Details({ e }: { e: Evidence }) {
  const href =
    e.mode === "bsc"
      ? "https://bscscan.com/tx/" + e.hash
      : `https://scanner-live-v3.portaldot.dev/#/extrinsics/${e.height}-${e.index}`;
  return (
    <section class="bz-evidence">
      <div class="bz-line">
        <strong>{modes[e.mode]}</strong>
        <a class="text-link mono" href={href} target="_blank" rel="noopener noreferrer">
          {short(e.hash)} <Icon id="i-external" cls="i--12" />
        </a>
      </div>
      <p>
        Block {e.height.toLocaleString("en-US")} · index {e.index} · finalized head{" "}
        {e.finalized.toLocaleString("en-US")}
      </p>
      <p class="bz-good">
        <Icon id="i-check" cls="i--14" /> Hash and block matched · execution succeeded
      </p>
      <p>
        {e.mode === "anchor"
          ? "The contract code, signer, fingerprint and event match. Anyone can publish a fingerprint."
          : e.mode === "bsc"
            ? "Checked against the pinned WPOT, custody and PancakeSwap addresses."
            : "Checked the signed POT transfers involving the configured custody account."}
      </p>
      {e.root && (
        <details>
          <summary>Events proven against the V3 state root</summary>
          <p class="mono">{e.root}</p>
          <p>The browser checks the trie proof. The node supplies the finalized header.</p>
        </details>
      )}
      {e.publisher && (
        <>
          <p>Publisher</p>
          <p class="mono">{e.publisher}</p>
          <p class="mono">{e.digest}</p>
        </>
      )}
      {e.legs.map((l, i) => (
        <details key={i} open={e.legs.length === 1}>
          <summary>
            {l.kind} · {describe(l)} · {short(l.to)}
          </summary>
          {l.detail && <p>{l.detail}</p>}
          <p>
            From <span class="mono">{l.from}</span>
          </p>
          <p>
            To <span class="mono">{l.to}</span>
          </p>
        </details>
      ))}
    </section>
  );
}
type Outcome = { rows: Evidence[]; error?: string; difference?: string; digest?: Hex };

function Inspector({ mode, initial, connection }: { mode: Mode; initial: string; connection?: Connection }) {
  const [hash, setHash] = useState(initial);
  const paired = new URLSearchParams(mode === "compare" ? location.hash.split("?")[1] : "");
  const potHash = paired.get("pot") ?? "";
  const [second, setSecond] = useState(isHash(potHash) ? potHash : "");
  const [to, setTo] = useState((paired.get("to") ?? "").slice(0, 55));
  const [net, setNet] = useState("");
  const [result, set] = useState<Outcome>();
  const [busy, wait] = useState(false);
  const pair = mode === "compare";
  const submit = async (event: Event) => {
    event.preventDefault();
    if (busy) return;
    wait(true);
    set(undefined);
    let rows: Evidence[] = [];
    try {
      const { inspect } = await import("./read.ts");
      rows = pair ? await Promise.all([inspect("bsc", hash), inspect("pot", second)]) : [await inspect(mode, hash)];
      const check = pair ? compare(rows[0]!, rows[1]!, to.trim(), net.trim()) : null;
      if (
        mode === "anchor" &&
        (!digestOK(second.trim().toLowerCase()) || rows[0]?.digest !== second.trim().toLowerCase())
      )
        throw Error("Publication does not match your receipt fingerprint.");
      const digest =
        mode === "anchor"
          ? undefined
          : fingerprint(rows.find((r) => r.mode === "pot")?.hash, rows.find((r) => r.mode === "bsc")?.hash);
      rows.forEach(save);
      set({ rows, digest, difference: check?.difference });
    } catch (e) {
      set({ rows, error: e instanceof Error ? e.message : "RPC unavailable. Please retry." });
    } finally {
      wait(false);
    }
  };
  const input = (label: string, value: string, update: (v: string) => void, placeholder = "0x…") => (
    <label>
      {label}
      <input
        value={value}
        required
        disabled={busy}
        autoComplete="off"
        spellcheck={false}
        maxLength={100}
        placeholder={placeholder}
        onInput={(e) => {
          set(undefined);
          update(e.currentTarget.value);
        }}
      />
    </label>
  );
  return (
    <>
      <p>
        {mode === "anchor"
          ? "Check a V3 publication against the expected fingerprint. Verify the publisher separately."
          : mode === "bsc"
            ? "Check an iBridge WPOT payment, custody payout or V2 swap in WPOT / USDT or USDT / WBNB. A WBNB output alone cannot confirm delivery of native BNB."
            : mode === "pot"
              ? "Check native POT transfers to or from iBridge custody on V3 mainnet."
              : "Compare two mainnet receipts against the recipient and exact net amount from your order."}
      </p>
      <form class="bz-fields" onSubmit={submit}>
        {input(
          mode === "anchor"
            ? "V3 mainnet extrinsic hash"
            : mode === "pot"
              ? "V3 mainnet extrinsic hash"
              : "BSC mainnet transaction hash",
          hash,
          setHash,
        )}
        {pair ? (
          <>
            {input("V3 mainnet extrinsic hash", second, setSecond)}
            {input("Expected recipient", to, setTo, "5… on V3 or 0x… on BSC")}
            {input("Expected amount after fees", net, setNet, "e.g. 5.25")}
          </>
        ) : mode === "anchor" ? (
          input("Expected fingerprint", second, setSecond)
        ) : (
          <div class="bz-line">
            <button
              type="button"
              disabled={busy}
              class="text-link"
              onClick={() => {
                set(undefined);
                setHash(examples[mode]);
              }}
            >
              Load {mode === "pot" ? "batch" : "payment"} example
            </button>
            {mode === "bsc" && (
              <button
                type="button"
                disabled={busy}
                class="text-link"
                onClick={() => {
                  set(undefined);
                  setHash(examples.swap);
                }}
              >
                Load swap example
              </button>
            )}
          </div>
        )}
        <button class="btn btn--primary btn--block" disabled={busy}>
          {busy ? "Reading finalized blocks…" : pair ? "Compare receipts" : "Check receipt"}
        </button>
      </form>
      <div aria-live="polite">
        {result?.error ? (
          <p role="alert">Could not verify · {result.error}</p>
        ) : (
          result && <strong class="bz-good">{pair ? "Receipt fields match" : "RPC checked"}</strong>
        )}
        {result?.difference !== undefined && (
          <p>Gross to net difference · {result.difference} POT at 1:1. Separate gas and platform fees are excluded.</p>
        )}
        {result?.digest && (
          <RecordReceipt
            key={result.digest + (connection?.address ?? "")}
            digest={result.digest}
            connection={connection}
          />
        )}
        {result?.rows.map((e) => (
          <Details e={e} key={e.hash} />
        ))}
      </div>
      <p>
        Public RPC checks trust the nodes. Matching entries alone cannot prove a shared order or cross-chain settlement.
        Check the order in official iBridge before taking any action.
      </p>
    </>
  );
}
export function ReceiptChecks({ mode, initial, connection }: { mode: Mode; initial: string; connection?: Connection }) {
  return (
    <div class="bz-inspect panel">
      <nav class="bz-modes" aria-label="Receipt type">
        {(Object.keys(modes) as Mode[])
          .filter((k) => k !== "anchor" || ANCHOR)
          .map((k) => (
            <a key={k} aria-current={mode === k ? "page" : undefined} href={"#/verify?check=" + k}>
              {modes[k]}
            </a>
          ))}
      </nav>
      <Inspector key={mode + initial} mode={mode} initial={initial} connection={connection} />
    </div>
  );
}
