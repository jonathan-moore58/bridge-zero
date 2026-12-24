import { useEffect, useRef, useState } from "preact/hooks";
import { bytesToHex } from "../../lib/hex.ts";
import { formatUnits } from "../../lib/format.ts";
import { BscRequired, checkAccount, isBscMainnet, switchToBsc, walletProvider, type Provider } from "../swap/router.ts";
import { WPOT } from "../pricing.ts";
import { endpoint, closes } from "./deployment.ts";
import { requestCheck, ServiceUnavailable, walletRead, type Action } from "./mobile.ts";
import { Icon } from "../ui.tsx";
import { canonical, checkTicket, issues, loginMessage, origin, terminal, unpaidMode, type TestInput, type Ticket, type Outcome } from "./unpaid.ts";
import "./unpaid.css";

const cta = "btn btn--primary btn--lg btn--block";
const historyLink = <a class="text-link" href="https://bridge.portaldot.dev/en/history" target="_blank" rel="noopener noreferrer">Check official iBridge history</a>;

// An invitation allows viewing this one check. It cannot authorize login or spending.
// Keep it in the URL fragment, out of Pages requests, analytics and browser storage.
const invite = location.hash.slice(1);
const invited = /^[0-9a-f]{32}$/.test(invite);
const direct = location.origin === endpoint;
const hostedPage = endpoint + "/bridge-zero/mainnet/unpaid/";
const statusOnly = new URLSearchParams(location.search).get("status") === "1";
const receiptKey = "bridge-zero:unpaid:" + closes;
function alreadySent() {
  try { return sessionStorage.getItem(receiptKey) === "sent"; } catch { return false; }
}
function markSent() {
  try { sessionStorage.setItem(receiptKey, "sent"); } catch { /* Server owns the single-use guard. */ }
}
function post(action: Action, data: object = {}) {
  return requestCheck(action, () => postOnce(action, data));
}
async function postOnce(action: Action, data: object) {
  if ((!direct && location.origin !== origin) || window.top !== window || !invited ||
      location.hash.slice(1) !== invite || !window.isSecureContext)
    throw Error("Open your private Bridge Zero link in your wallet browser.");
  if (statusOnly && action !== "status") throw Error("Status only. Login is disabled.");
  if (Date.now() >= closes) throw Error("Test window closed. Do not sign.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), action === "start" ? 59000 : action === "status" ? 6000 : 14000);
  let response: Response;
  let result;
  try {
    // A plain UTF-8 body avoids cross-origin preflights on wallet WebViews.
    // The direct page needs only a same-origin request. Never follow redirects.
    response = await fetch(endpoint + "/api/unpaid", {
      method: "POST", mode: direct ? "same-origin" : "cors", redirect: "error", credentials: "omit",
      referrerPolicy: direct ? "origin" : "no-referrer", headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ ...data, invite, action }), signal: controller.signal,
    });
    result = await response.json();
  } catch {
    throw new ServiceUnavailable(action === "prepare" ? "Could not load the login review. No order sent." :
      "The status check timed out. Do not sign again if you already signed.");
  } finally {
    clearTimeout(timer);
  }
  if (result.mode !== unpaidMode) throw Error("Unrecognized server response.");
  if (!response.ok) throw Error(result.error || "The server could not verify this request.");
  return result as { progress?: Outcome | null; ticket?: Ticket; revision?: number };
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
type Review = { input: TestInput; ticket: Ticket; revision: number };

async function inspect(provider: Provider): Promise<Wallet> {
  const connected = await provider.request({method:"eth_accounts"});
  const address = await checkAccount(provider, undefined, !(Array.isArray(connected) && connected.length));
  const data = "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0");
  const result = await provider.request({ method: "eth_call", params: [{ to: WPOT, data }, "latest"] });
  if (typeof result !== "string" || !/^0x[0-9a-f]{64}$/i.test(result)) throw Error("WPOT balance unavailable.");
  await checkAccount(provider, address);
  return { provider, address, balance: BigInt(result) };
}

export function UnpaidCheck() {
  const [wallet, setWallet] = useState<Wallet>();
  const [wrongNetwork, setWrongNetwork] = useState(false);
  const [busy, wait] = useState("");
  const [notice, notify] = useState("");
  const [service, setService] = useState<"checking" | "online" | "offline">("checking");
  const [review, show] = useState<Review>();
  const [result, update] = useState<Outcome>();
  const [now, tick] = useState(Date.now);
  const sending = useRef(alreadySent());
  const done = !!result && terminal(result);
  const closed = now >= closes;
  const ready = invited && !closed && !sending.current && !statusOnly;
  const stale = review && now >= (review.ticket.timestamp + 115) * 1000;

  // Detect connectivity and restore a previous result before requesting a wallet.
  useEffect(() => {
    if (!invited || closed || sending.current || result) return;
    let active = true;
    void post("status").then(({progress}) => {
      if (!active) return;
      setService("online");
      if (progress) {
        sending.current = true;
        update(progress);
      }
    }).catch((error) => {
      if (!active) return;
      setService("offline");
      notify(error instanceof Error ? error.message : "Service unavailable.");
    });
    return () => { active = false; };
  }, [closed, !!result]);

  useEffect(() => {
    if (closed || sending.current || result || statusOnly) return;
    let provider: Provider;
    try { provider = wallet?.provider ?? walletProvider(); } catch { return; }
    let active = true;
    const detect = async () => {
      try {
        const id = await provider.request({ method: "eth_chainId" });
        if (active) setWrongNetwork(!isBscMainnet(id));
      } catch { /* Some wallets require an explicit connection first. */ }
    };
    const reset = () => {
      if (!active || sending.current) return;
      show(undefined);
      setWallet(undefined);
      notify("");
      void detect();
    };
    void detect();
    const events = ["chainChanged", "accountsChanged", "disconnect"];
    for (const event of events) provider.on?.(event, reset);
    return () => {
      active = false;
      for (const event of events) provider.removeListener?.(event, reset);
    };
  }, [wallet?.provider, closed, !!result]);

  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!invited || closed || done || (!sending.current && !result)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const poll = async () => {
      try {
        const { progress } = await post("status");
        if (cancelled) return;
        if (progress && terminal(progress)) {
          update(progress);
          notify("");
          return;
        }
      } catch { /* A status read never repeats login or reservation. */ }
      if (cancelled) return;
      if (++attempts >= 24) {
        notify("Result unconfirmed. Check official iBridge history before taking any action. Do not pay or sign again.");
        return;
      }
      timer = setTimeout(poll, 2600);
    };
    timer = setTimeout(poll, 1800);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [closed, done, !!result]);

  async function perform(label: string, action: () => Promise<void>) {
    if (busy) return;
    wait(label);
    notify("");
    try { await action(); }
    catch (e) {
      if (e instanceof BscRequired) {
        setWrongNetwork(true);
        return;
      }
      if (e instanceof ServiceUnavailable) setService("offline");
      notify(e instanceof TypeError ? "Wallet error. Check the selected account and network." :
        e instanceof Error ? e.message.slice(0, 160) : "Request declined. Check the current status.");
    } finally { wait(""); }
  }

  async function status() {
    const { progress } = await post("status");
    setService("online");
    if (progress) {
      sending.current = true;
      update(progress);
      show(undefined);
    } else if (sending.current) notify("No result found. Check official history. Do not repeat the order.");
    else notify("Service connected. If you already signed, check official history before continuing.");
  }

  async function connect(switchNetwork = false) {
    show(undefined);
    setWallet(undefined);
    const injected = walletProvider();
    const provider: Provider = {
      request: (args) => walletRead(injected, args),
      on: injected.on?.bind(injected),
      removeListener: injected.removeListener?.bind(injected),
    };
    if (switchNetwork) await switchToBsc(provider);
    const w = await inspect(provider);
    setWrongNetwork(false);
    setWallet(w);
    if (!ready || w.balance < 10n ** 18n) return;
    const { ticket, revision, progress } = await post("prepare", {address:w.address});
    if (progress) { update(progress); sending.current = true; return; }
    if (!ticket || !Number.isSafeInteger(revision)) throw Error("The server did not confirm the route.");
    const input = canonical({ chain: "BSC", amount: "1", address: w.address, recipient: ticket.recipient });
    checkTicket(ticket, input, location.origin);
    await checkAccount(w.provider, input.address);
    show({ input, ticket, revision:revision! });
  }

  async function sign() {
    if (!wallet || !review || !ready || stale || busy) return;
    sending.current = true;
    let submitted = false;
    try {
      const { input, ticket, revision } = review;
      const { progress } = await post("status");
      if (progress) { update(progress); submitted = true; return; }
      await checkAccount(wallet.provider, input.address);
      const text = checkTicket(ticket, input, location.origin);
      if (Date.now() >= closes || location.hash.slice(1) !== invite) throw Error();
      const signature = await wallet.provider.request({
        method: "personal_sign",
        params: [bytesToHex(new TextEncoder().encode(text)), input.address],
      });
      if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) throw Error();
      await checkAccount(wallet.provider, input.address);
      checkTicket(ticket, input, location.origin);
      if (Date.now() >= closes || location.hash.slice(1) !== invite) throw Error();
      submitted = true;
      markSent();
      update({ phase: "login" });
      const response = await post("start", {
        address:input.address, timestamp:ticket.timestamp, nonce:ticket.nonce, revision, signature,
      });
      if (response.progress) update(response.progress);
    } catch (error) {
      if (error instanceof BscRequired) {
        setWrongNetwork(true);
        setWallet(undefined);
      }
      if (submitted) notify("Checking the original request. Do not sign again.");
      else if (error instanceof ServiceUnavailable) {
        setService("offline");
        notify("Connection failed before login. No order was submitted by this page.");
      }
      else notify("Login cancelled, expired or wallet changed. No order was submitted by this page.");
    } finally {
      show(undefined);
      if (!submitted) sending.current = false;
    }
  }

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
          {result ? <Result progress={result} /> : statusOnly ? (
            <section class="bz-market panel check-summary" role="status">
              <strong>Status only · Wallet disabled</strong>
              <p>{closed || !invited ? "Test link unavailable. Check official iBridge history." :
                sending.current ? "Checking the previous request. Do not pay or sign again." :
                service === "checking" ? "Checking the original request…" :
                service === "offline" ? "Cannot reach the service. Check official iBridge history." :
                "Service connected. No result on file. This does not rule out an open order. If you signed, check official history."}</p>
            </section>
          ) : invited && !closed && !sending.current && service !== "online" ? (
            service === "checking" ? <p role="status">Checking the test service before wallet login…</p> : (
              <>
                <p>No new login or order was sent by this page. If you already signed elsewhere, check iBridge history first.</p>
                {!direct && <button class={cta} disabled={!!busy} onClick={() => location.assign(hostedPage + "#" + invite)}>
                  Open direct mobile page
                </button>}
              </>
            )
          ) : (
            <>
              {!wrongNetwork && !review && !sending.current && (
                <p>Connect your BSC wallet to read your WPOT balance. Only a signed login can start the unpaid order test.</p>
              )}
              {wallet && (
                <section class="bz-market panel check-summary">
                  <strong>{formatUnits(wallet.balance, 18, 8)} WPOT on BSC</strong>
                  <span>From · BSC</span><p class="mono">{wallet.address}</p>
                  {review && <><span>To · Portaldot V3</span><p class="mono">{review.input.recipient}</p></>}
                  {wallet.balance < 10n ** 18n && <p role="alert">Less than 1 WPOT. Do not deposit for this test.</p>}
                </section>
              )}
              {closed ? <p role="alert">This hosted test has closed. Check iBridge history if you already signed.</p>
              : wrongNetwork && !sending.current ? (
                <>
                  <p>Use BNB Smart Chain mainnet (chain 56) to check your WPOT balance. Switching networks will not sign in or create an order.</p>
                  <button class={cta} disabled={!!busy} onClick={() => void perform("switch", () => connect(true))}>
                    {busy === "switch" ? "Switching network…" : "Switch to BNB Smart Chain"}
                  </button>
                </>
              )
              : !invited ? <p>Balance check only. Open your private invitation to test an order.</p>
              : sending.current ? <p>Checking your original request. Do not sign again.</p>
              : review && !stale ? (
                <>
                  <p>Confirm both addresses. This message grants an iBridge login session. The hosted server uses it for one unpaid order, requests immediate cancellation and verifies the final status.</p>
                  <pre class="mono">{loginMessage(review.ticket)}</pre>
                  <p>Only sign the exact login above. Reject transfers, permits, fees and approvals. A failed cancellation can leave quota reserved.</p>
                  <button class={cta} disabled={!!busy} onClick={() => void perform("sign", sign)}>Sign login &amp; run unpaid test</button>
                </>
              ) : stale ? <p>Login expired. Refresh your review before signing.</p> : (
                <p>Use the wallet that received your WPOT. Check your Portaldot address before signing. The server will automatically try to cancel the unpaid order.</p>
              )}
              {!closed && !sending.current && (!review || stale) && (
                <button class={wrongNetwork ? "text-link" : cta} disabled={!!busy} onClick={() => void perform("connect", connect)}>
                  {busy === "connect" ? "Checking wallet…" : stale ? "Refresh review" : wallet ? "Reconnect BSC wallet" : "Connect BSC wallet"}
                </button>
              )}
            </>
          )}
          {notice && <p role="alert">{notice}</p>}
          {invited && !done && !closed && (service !== "checking" || sending.current) && (
            <button class="text-link" disabled={!!busy} onClick={() => void perform("status", status)}>Check status only</button>
          )}
          {historyLink}
          <a class="text-link" href={origin + "/bridge-zero/mainnet/"}>Back to Bridge Zero</a>
        </section>
      </div>
    </div>
  );
}
