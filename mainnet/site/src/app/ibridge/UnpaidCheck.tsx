import { useEffect, useRef, useState } from "preact/hooks";
import { bytesToHex } from "../../lib/hex.ts";
import { formatUnits } from "../../lib/format.ts";
import { checkAccount, walletProvider, type Provider } from "../swap/router.ts";
import { WPOT } from "../pricing.ts";
import { Icon } from "../ui.tsx";
import { canonical, checkTicket, issues, loginMessage, origin, phone, terminal, unpaidMode, type TestInput, type Ticket, type Outcome } from "./unpaid.ts";
import "./unpaid.css";

declare const __HELPER_DIGEST__: string;
const command = "pkg install -y nodejs-lts curl && cd \"$(mktemp -d)\" && curl -fSs " + origin +
  "/bridge-zero/mainnet/unpaid/phone-" + __HELPER_DIGEST__.slice(0,12) +
  ".mjs -o bz-phone.mjs && echo '" + __HELPER_DIGEST__ +
  "  bz-phone.mjs' | sha256sum -c - && node bz-phone.mjs";
const cta = "btn btn--primary btn--lg btn--block";
const historyLink = <a class="text-link" href="https://bridge.portaldot.dev/en/history" target="_blank" rel="noopener noreferrer">Check official iBridge history</a>;

async function post(action: "prepare" | "start" | "status", code: string, data: object = {}) {
  if (location.origin !== origin || window.top !== window || !/^[a-zA-Z0-9_-]{12}$/.test(code))
    throw Error("Use the pairing code from this phone on the official GitHub page.");
  const response = await fetch(phone + "/" + action, {
    method: "POST", mode: "cors", cache: "no-store", redirect: "error", credentials: "omit",
    headers: { "Content-Type": "application/json", "X-Bridge-Pair": code },
    body: JSON.stringify(data), signal: AbortSignal.timeout(18000),
  });
  const result = await response.json();
  if (result.mode !== unpaidMode) throw Error("Unexpected helper version.");
  if (!response.ok) throw Error(result.error || "Check the helper.");
  return result as { progress?: Outcome | null; ticket?: Ticket };
}

const phases = {
  login: "Verifying iBridge login",
  quote: "Checking the fee quote",
  reserve: "Requesting one unpaid order",
  checking: "Checking the new order",
  cancelling: "Cancelling immediately",
  confirming: "Verifying cancellation",
  cancelled: "Cancellation verified",
  declined: "Test stopped",
  attention: "Check iBridge before retrying",
};
function Result({ progress: p }: { progress: Outcome }) {
  return (
    <section aria-live="polite" class="bz-market panel check-summary">
      <strong class={p.phase === "cancelled" ? "check-ok" : "route-demo"}>{phases[p.phase]}</strong>
      {p.id && (
        <>
          <span>Official order ID</span>
          <p class="mono">{p.id}</p>
        </>
      )}
      {p.before && (
        <div>
          <span>Initial status</span>
          <b>{p.before}</b>
        </div>
      )}
      {p.after && (
        <div>
          <span>Latest status</span>
          <b>{p.after}</b>
        </div>
      )}
      {p.funds && (
        <div>
          <span>Funds status</span>
          <b>{p.funds}</b>
        </div>
      )}
      {p.reason && (
        <>
          {p.rejectedAt && <span>Stopped at {({ login: "wallet login", quote: "fee quote", reserve: "order creation" })[p.rejectedAt]}</span>}
          <b class="mono">{p.reason}</b>
          <p>{issues[p.reason] ?? "The official API declined the request."}</p>
          {p.reasonCode && <b class="mono">{p.reasonCode}</b>}
          {p.reasonCode && issues[p.reasonCode] && <p>{issues[p.reasonCode]}</p>}
          {p.reason === "NO_ROUTE" && !p.reasonCode && <p>iBridge supplied no reason code. Ask support about this wallet’s route eligibility before retrying.</p>}
          {p.history === "empty" && <p>The iBridge history check returned no orders.</p>}
          {p.history === "no-match" && <p>No matching reservation in the ten most recent orders.</p>}
          {p.history === "unavailable" && <p>History unavailable. Check iBridge before retrying.</p>}
        </>
      )}
      {p.phase === "attention" && (
        <p role="alert">
          Cancellation is unconfirmed. Check your official iBridge history now. Do not fund this order or repeat the
          test.
        </p>
      )}
      {p.phase === "cancelled" && (
        <p>iBridge returned CANCELLED for this order. No payment or approval was requested.</p>
      )}
      {!terminal(p) && <p>Do not send funds. The server handles the status check and cancellation.</p>}
    </section>
  );
}
type Wallet = { provider: Provider; address: string; balance: bigint };
type Review = { input: TestInput; ticket: Ticket };

async function inspect(): Promise<Wallet> {
  const provider = walletProvider();
  const address = await checkAccount(provider, undefined, true);
  const data = "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0");
  const result = await provider.request({ method: "eth_call", params: [{ to: WPOT, data }, "latest"] });
  if (typeof result !== "string" || !/^0x[0-9a-f]{64}$/i.test(result)) throw Error("WPOT balance unavailable.");
  await checkAccount(provider, address);
  return { provider, address, balance: BigInt(result) };
}

export function UnpaidCheck() {
  const [wallet, setWallet] = useState<Wallet>();
  const [code, setCode] = useState("");
  const [recipient, setRecipient] = useState("");
  const [busy, wait] = useState("");
  const [notice, notify] = useState("");
  const [review, show] = useState<Review>();
  const [result, update] = useState<Outcome>();
  const [copied, copy] = useState(false);
  const sending = useRef(false);
  const active = !!result && !terminal(result);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let misses = 0;
    const poll = async () => {
      try {
        const { progress } = await post("status", code);
        if (stopped) return;
        if (!progress) throw Error();
        update(progress);
        notify("");
        misses = 0;
        if (terminal(progress)) return;
      } catch {
        if (stopped) return;
        if (++misses >= 4) {
          notify("Status unavailable. Check the terminal and iBridge history. Do not sign again.");
          return;
        }
      }
      timer = setTimeout(poll, 1400);
    };
    timer = setTimeout(poll, 500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [active, code]);

  async function perform(label: string, action: () => Promise<void>) {
    if (busy) return;
    wait(label);
    notify("");
    try { await action(); }
    catch (e) {
      notify(e instanceof TypeError ? "Phone helper unavailable. Keep Termux open and use a wallet browser that supports local connections." :
        e instanceof Error ? e.message.slice(0, 160) : "Request declined. Check the current status.");
    } finally { wait(""); }
  }

  async function copySetup() {
    try {
      await navigator.clipboard.writeText(command);
      copy(true);
    } catch { notify("Select the command and copy it manually."); }
  }
  async function status() {
    const { progress } = await post("status", code);
    if (progress) update(progress);
    else notify("Paired. This helper has not started an order.");
  }
  async function prepare() {
    if (!wallet || wallet.balance < 10n ** 18n) return;
    const input = canonical({ chain: "BSC", amount: "1", address: wallet.address, recipient });
    await checkAccount(wallet.provider, wallet.address);
    const { progress } = await post("status", code);
    if (progress) return update(progress);
    const { ticket } = await post("prepare", code, input);
    if (!ticket) throw Error("Unable to confirm the test details.");
    checkTicket(ticket, input, origin);
    show({ input, ticket });
  }
  async function sign() {
    if (!wallet || !review || sending.current) return;
    sending.current = true;
    let sent = false;
    try {
      const { input, ticket } = review;
      const { progress } = await post("status", code);
      if (progress) return update(progress);
      await checkAccount(wallet.provider, input.address);
      const text = checkTicket(ticket, input, origin);
      const signature = await wallet.provider.request({
        method: "personal_sign",
        params: [bytesToHex(new TextEncoder().encode(text)), input.address],
      });
      if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature))
        throw Error("Wallet login was not signed.");
      await checkAccount(wallet.provider, input.address);
      checkTicket(ticket, input, origin);
      sent = true;
      update({ phase: "login" });
      const reply = await post("start", code, { nonce: ticket.nonce, signature });
      if (reply.progress) update(reply.progress);
    } catch {
      if (sent) notify("Checking the original request. Do not sign again.");
      else notify("Login declined, expired or account changed. No order submitted by this page.");
    } finally {
      show(undefined);
      if (!sent) sending.current = false;
    }
  }

  const pairedFormat = /^[A-Za-z0-9_-]{12}$/.test(code);
  return (
    <div class="stage pay-stage">
      <section class="intro">
        <p class="intro__eyebrow"><span class="intro__dot" /> BSC → Portaldot V3</p>
        <h1 class="intro__title">Unpaid <span class="intro__grad">order test.</span></h1>
      </section>
      <div class="cardcol">
        <section class="card card--lit bridge pay-card route-card unpaid-card">
          <div class="bz-line pay-head">
            <strong><Icon id="i-shield-check" /> 1 WPOT → POT</strong>
            <span class="route-demo">No payment or approval</span>
          </div>
          {result ? <Result progress={result} /> : review ? (
            <>
              <section class="bz-market panel check-summary">
                <strong>One unpaid order · 1 WPOT</strong>
                <span>From · BSC</span><p class="mono">{review.input.address}</p>
                <span>To · Portaldot V3</span><p class="mono">{review.input.recipient}</p>
              </section>
              <p>Signing logs you in to iBridge. The message grants a session. The helper limits this run to one order, checks it is unpaid, then requests cancellation and verifies the result.</p>
              <pre class="mono">{loginMessage(review.ticket)}</pre>
              <p>Sign only this exact message. Keep Termux open. A failed cancellation can hold quota until expiry.</p>
              <button class={cta} disabled={!!busy} onClick={() => void perform("sign", sign)}>
                {busy ? "Waiting for login…" : "Sign login & run unpaid test"}
              </button>
              <button class="text-link" disabled={!!busy} onClick={() => show(undefined)}>Edit details</button>
            </>
          ) : (
            <>
              <p>Check your WPOT balance for free. To test a real reservation, pair the Android helper on this phone. It requests immediate cancellation if iBridge accepts the order.</p>
              {wallet ? (
                <section class="bz-market panel check-summary">
                  <strong>{formatUnits(wallet.balance, 18, 8)} WPOT on BSC</strong>
                  <p class="mono">{wallet.address}</p>
                  {wallet.balance < 10n ** 18n && <p role="alert">This account holds less than 1 WPOT. Do not deposit for this test.</p>}
                  <button class="text-link" disabled={!!busy} onClick={() => setWallet(undefined)}>Change account</button>
                </section>
              ) : (
                <button class={cta} disabled={!!busy} onClick={() => void perform("connect", async () => setWallet(await inspect()))}>
                  {busy === "connect" ? "Reading balance…" : "Connect BSC wallet"}
                </button>
              )}
              <details class="route-details bz-market panel check-summary">
                <summary>Set up the Android helper</summary>
                <p>GitHub Pages cannot create orders. The local helper uses your login on this phone. Only run it if you trust the code. Never paste a private key or wallet password.</p>
                <ol>
                  <li>Open <a class="text-link" href="https://f-droid.org/packages/com.termux/" target="_blank" rel="noopener noreferrer">Termux</a> on this phone.</li>
                  <li>Run the command below. It installs Node.js and curl, downloads the helper, checks its SHA-256 and starts it on your phone.</li>
                  <li>Keep Termux running. Enter its pairing code below. Allow a local network prompt only for this test. If you already signed, use Recover status only.</li>
                </ol>
                <pre class="mono">{command}</pre>
                <button class="btn btn--secondary" onClick={() => void copySetup()}>{copied ? "Command copied" : "Copy setup command"}</button>
                <a class="text-link" href="https://github.com/jonathan-moore58/bridge-zero/tree/main/mainnet/site/build/ibridge" target="_blank" rel="noopener noreferrer">Review helper source</a>
              </details>
              <div class="bz-fields">
                <label>Phone pairing code
                  <input value={code} placeholder="12 characters from Termux" autoComplete="off" spellcheck={false} autoCapitalize="none" disabled={!!busy} maxLength={12} onInput={e => setCode(e.currentTarget.value.trim())} />
                </label>
                <label>Portaldot V3 receiving address
                  <input value={recipient} placeholder="5…" autoComplete="off" disabled={!!busy} maxLength={55} spellcheck={false} onInput={e => setRecipient(e.currentTarget.value.trim())} />
                </label>
              </div>
              <button class={cta} disabled={!!busy || !pairedFormat || !wallet || wallet.balance < 10n ** 18n || !recipient} onClick={() => void perform("review", prepare)}>
                {busy === "review" ? "Checking…" : "Review unpaid test"}
              </button>
              <button class="text-link" disabled={!!busy || !pairedFormat} onClick={() => void perform("status", status)}>Recover status only</button>
            </>
          )}
          {notice && <p role="alert">{notice}</p>}
          {historyLink}
          <a class="text-link" href="../">Back to Bridge Zero</a>
        </section>
      </div>
    </div>
  );
}
