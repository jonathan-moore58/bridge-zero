import { useState, useEffect, useRef } from "preact/hooks";
import { formatUnits } from "../lib/format.ts";
import type { Hex } from "../lib/hex.ts";
import type { Connection } from "./Wallet.tsx";
import type { Reviewed } from "./publish.ts";
import { ANCHOR } from "./anchor.ts";

export function RecordReceipt({ digest, connection }: { digest: Hex; connection?: Connection }) {
  const [approved, review] = useState<Reviewed>();
  const [busy, wait] = useState(false),
    [message, tell] = useState(""),
    [hash, save] = useState("");
  const active = useRef(true);
  useEffect(
    () => () => {
      active.current = false;
    },
    [],
  );
  async function submit() {
    if (!connection || !ANCHOR || busy || hash) return;
    wait(true);
    tell("");
    try {
      const { prepare } = await import("./publish.ts");
      const r = await prepare(digest, connection, () => active.current, approved);
      if ("hash" in r) {
        save(r.hash);
        tell(
          r.pending
            ? "Submitted. Check finality with the hash below."
            : "Submission uncertain. Check this hash before retrying.",
        );
      } else if (r.call) review(r);
    } catch (e) {
      review(undefined);
      tell(e instanceof Error ? e.message : "Could not prepare the publication.");
    } finally {
      wait(false);
    }
  }
  return (
    <section class="bz-evidence">
      <div class="bz-line">
        <strong>Receipt fingerprint</strong>
        <button
          class="text-link"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(digest);
              tell("Copied.");
            } catch {
              tell("Select the fingerprint to copy it.");
            }
          }}
        >
          Copy
        </button>
      </div>
      <p class="mono">{digest}</p>
      <p>Identifies the transaction hashes. This cannot prove that two payments belong to the same order.</p>
      {!ANCHOR ? (
        <p>Computed locally. On-chain publication is disabled until the contract is deployed.</p>
      ) : !connection ? (
        <p>Connect Portaldot Wallet to publish the fingerprint on V3.</p>
      ) : (
        <>
          <p>
            Publishing costs a network fee and permanently links your account to this fingerprint. It creates no bridge
            order.
          </p>
          <p class="mono">Contract {ANCHOR}</p>
          <p class="mono">Publisher {connection.address}</p>
          {approved && <p>Estimated fee {formatUnits(approved.fee, 14)} POT · value 0 · storage 0.</p>}
          {hash ? (
            <a class="text-link mono" href={"#/verify?check=anchor&hash=" + hash}>
              Check {hash}
            </a>
          ) : (
            <button class="btn btn--secondary" disabled={busy} onClick={submit}>
              {approved ? "Sign and publish" : "Simulate publication"}
            </button>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
