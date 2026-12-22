import { useEffect, useState } from "preact/hooks";
import { enableWallet, accountRows, type Connection, type InjectedWindow } from "./substrate/inject.ts";
import { potRecipient, bscRecipient } from "./plan.ts";
import { walletProvider, checkAccount, isBscMainnet } from "./swap/router.ts";
import { short } from "./ui.tsx";
export type { Connection } from "./substrate/inject.ts";
export function Wallet({ connection, change }: { connection?: Connection; change: (c?: Connection) => void }) {
  const [message, set] = useState("");
  const [busy, wait] = useState(false);
  const [choices, list] = useState<Connection[]>([]);
  const [open, toggle] = useState(false);
  const reset = () => {
    change();
    list([]);
    toggle(false);
    set("");
  };
  const connect = async () => {
    wait(true);
    set("");
    toggle(true);
    try {
      const wallet = await enableWallet(window as InjectedWindow, "portaldot extension");
      const accounts = accountRows(await wallet.accounts.get())
        .filter((a) => !a.why)
        .flatMap((a) => {
          try {
            return [{ address: potRecipient(a.address), wallet }];
          } catch {
            return [];
          }
        });
      if (!accounts.length) throw Error();
      list(accounts);
    } catch {
      set(
        "Open this app with Portaldot Wallet and allow access to a V3 account. You can also paste your address on the bridge card.",
      );
    } finally {
      wait(false);
    }
  };
  useEffect(() => {
    if (!connection) return;
    let active = true,
      stop: unknown;
    void Promise.resolve(
      connection.wallet.accounts.subscribe?.((rows) => {
        if (active && !accountRows(rows).some((r) => !r.why && r.address === connection.address)) reset();
      }),
    )
      .then((sub) => {
        if (!active && typeof sub === "function") sub();
        else stop = sub;
      })
      .catch(() => {
        if (active) reset();
      });
    return () => {
      active = false;
      if (typeof stop === "function") stop();
    };
  }, [connection]);
  return (
    <div class="wallet-wrap">
      <button
        class="btn btn--secondary"
        disabled={busy}
        onClick={() => (open ? toggle(false) : connection ? toggle(true) : void connect())}
      >
        {busy ? "Connecting…" : connection ? short(connection.address) : "Connect wallet"}
      </button>
      {open && (
        <section class="bz-pop bz-inspect panel" aria-label="Portaldot Wallet">
          <div class="bz-line">
            <strong>Portaldot Wallet</strong>
            <button class="text-link" onClick={() => toggle(false)}>
              Close
            </button>
          </div>
          {message && <p role="alert">{message}</p>}
          {!!choices.length && <p>Choose a V3 account. Connecting only shares addresses.</p>}
          {choices.map((c) => (
            <button
              key={c.address}
              class="text-link mono"
              onClick={() => {
                change(c);
                toggle(false);
              }}
            >
              {c.address}
            </button>
          ))}
          {connection && (
            <button class="btn btn--secondary" onClick={reset}>
              Disconnect
            </button>
          )}
        </section>
      )}
    </div>
  );
}
export async function bscAccount() {
  const wallet = (window as { ethereum?: { request: (args: { method: string }) => Promise<unknown> } }).ethereum;
  if (!wallet) throw Error("Open a BSC wallet or paste the receiving address.");
  const rows = await wallet.request({ method: "eth_requestAccounts" });
  if (!isBscMainnet(await wallet.request({ method: "eth_chainId" })) || !Array.isArray(rows))
    throw Error("Select BSC mainnet in your wallet.");
  return bscRecipient(rows[0]);
}

// Only the BSC account may receive a swap. Forget it when the provider changes.
export function BscConnect({ account, change }: { account: string; change: (address: string) => void }) {
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [open, show] = useState(false);
  useEffect(() => {
    if (!account) return;
    let active = true;
    const reset = () => {
      if (active) {
        change("");
        show(false);
      }
    };
    try {
      const provider = walletProvider();
      const events = ["accountsChanged", "chainChanged", "disconnect"];
      for (const event of events) provider.on?.(event, reset);
      void checkAccount(provider, account).catch(reset);
      return () => {
        active = false;
        for (const event of events) provider.removeListener?.(event, reset);
      };
    } catch {
      reset();
    }
  }, [account]);
  async function connect() {
    if (account || open) {
      show(!open);
      return;
    }
    fail("");
    wait(true);
    try {
      change(await checkAccount(walletProvider(), undefined, true));
    } catch (e) {
      fail(e instanceof Error ? e.message.slice(0, 160) : "Connect a BSC mainnet wallet.");
      show(true);
    } finally {
      wait(false);
    }
  }
  return (
    <div class="wallet-wrap">
      <button class="btn btn--secondary" disabled={busy} onClick={connect}>
        {busy ? "Connecting…" : account ? short(account) : "Connect wallet"}
      </button>
      {open && (
        <section class="bz-pop bz-inspect panel" aria-label="BSC wallet">
          <div class="bz-line">
            <strong>BSC wallet</strong>
            <button class="text-link" onClick={() => show(false)}>
              Close
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          {account && (
            <>
              <p class="mono">{account}</p>
              <button
                class="btn btn--secondary"
                onClick={() => {
                  change("");
                  show(false);
                }}
              >
                Disconnect
              </button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
