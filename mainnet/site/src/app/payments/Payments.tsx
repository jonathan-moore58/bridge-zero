import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import qrcode from "qrcode-generator";
import { Icon, short } from "../ui.tsx";
import { ChainMark } from "../marks.tsx";
import { ensure } from "../inspection/checks.ts";
import type { Connection } from "../Wallet.tsx";
import type { Reviewed } from "../publish.ts";
import { quantity } from "../pricing.ts";
import {
  MAX_ROWS,
  MIN,
  GUARD,
  makePayment,
  encode,
  decode,
  signingData,
  reference,
  authenticate,
  nowSec,
  validAt,
  preview,
  total,
  pot,
  guardData,
  type Row,
  type Payment,
} from "./core.ts";
import { recent, pending, save } from "./history.ts";

const empty = () => ({ address: "", amount: "" });
const examples = [
  { address: "5DDqWU3pDgJsbH5BDsKoY2d8g5SD7jaAZVaYN3YJjtHygLwZ", amount: "5" },
  { address: "5DcDPjV7FAVzGYmQchnQRkmtrJuq45cbmpgYsVPCAsjUdVG4", amount: "3" },
  { address: "5DzbGzvQGeh6wpTe1YF1KUvf2YPSzRf2z9nZNwE5bsAyakax", amount: "2" },
];
const reason = (e: unknown) => (e instanceof Error ? e.message : "The wallet declined the request.");
const href = (token: string) => "#/request?invoice=" + token;
const stamp = (n: number) =>
  new Date(n * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  });
const quantityText = (rows: Row[]) => {
  try {
    return pot(total(rows));
  } catch {
    return "—";
  }
};
const primary = "btn btn--primary btn--lg btn--block";
function Alert({ value }: { value: string }) {
  return value ? (
    <p class="bz-error" role="alert">
      {value}
    </p>
  ) : null;
}
type ViewProps = { kind: Payment["kind"]; connection?: Connection; token: string | null };

function Frame({ title, accent, children }: { title: string; accent: string; children: ComponentChildren }) {
  return (
    <div class="stage pay-stage">
      <section class="intro">
        <p class="intro__eyebrow">
          <span class="intro__dot" />
          Portaldot V3 · {GUARD ? "Mainnet" : "Payment preview"}
        </p>
        <h1 class="intro__title">
          {title} <span class="intro__grad">{accent}</span>
        </h1>
      </section>
      <div class="cardcol">{children}</div>
    </div>
  );
}
function Expiry({ seconds, set }: { seconds: number; set: (seconds: number) => void }) {
  return (
    <fieldset class="pay-exp">
      <legend>Expires in</legend>
      <div>
        {(
          [
            [900, "15 min"],
            [3600, "1 hour"],
            [86400, "24 hours"],
            [604800, "7 days"],
          ] as const
        ).map(([val, label]) => (
          <button key={val} aria-pressed={seconds === val} onClick={() => set(val)}>
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
export function PaymentView({ kind, connection, token }: ViewProps) {
  const request = kind === "request";
  const [rows, setRows] = useState<Row[]>([empty()]);
  const [seconds, setSeconds] = useState(request ? 86400 : 900);
  const [memo, setMemo] = useState("");
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Payment>();
  const walletRef = useRef(connection);
  walletRef.current = connection;
  const active = useRef(true);
  useEffect(
    () => () => {
      active.current = false;
    },
    [],
  );
  function edit(i: number, patch: Partial<Row>) {
    fail("");
    setRows(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  }
  async function create() {
    if (busy) return;
    setBusy(true);
    fail("");
    try {
      const p = makePayment(
        kind,
        request && connection ? [{ address: connection.address, amount: rows[0]!.amount }] : rows,
        memo,
        seconds,
        connection?.address,
      );
      if (request) {
        if (connection) {
          const signer = connection.wallet.signer;
          ensure(signer.signRaw, "This wallet does not support message signing. Disconnect to try a preview.");
          const result = await signer.signRaw({ address: connection.address, type: "bytes", data: signingData(p) });
          ensure(!result.signedTransaction, "Expected a message signature only.");
          p.signature = result.signature.toLowerCase() as `0x${string}`;
          await authenticate(p);
        } else ensure(!GUARD, "Connect Portaldot Wallet to sign your request.");
        if (!active.current) return;
        ensure(connection === walletRef.current, "Wallet changed. Review the request again.");
        validAt(p, nowSec());
        save(p, "created");
        location.hash = href(encode(p));
      } else {
        setReview(p);
        save(p, "reviewed");
        window.scrollTo(0, 0);
      }
    } catch (e) {
      fail(reason(e));
    } finally {
      setBusy(false);
    }
  }
  if (token !== null) {
    try {
      const p = decode(token);
      ensure(request && p.kind === "request", "Only invoice links can be opened here.");
      return <Review key={connection?.address} p={p} connection={connection} />;
    } catch (e) {
      return (
        <Frame title="Check" accent="payment link">
          <section class="card bridge">
            <Alert value={reason(e)} />
            <a href="#/request" class="text-link">
              Create a request
            </a>
          </section>
        </Frame>
      );
    }
  }
  if (review)
    return <Review key={connection?.address} p={review} connection={connection} edit={() => setReview(undefined)} />;
  return (
    <Frame title={request ? "Request" : "Send"} accent={request ? "a payment." : "POT in one batch."}>
      <section class="card card--lit bridge pay-card">
        <div class="bz-line pay-head">
          <strong>
            <Icon id={request ? "i-doc" : "i-users"} />
            {request ? "Payment request" : "Batch send"}
          </strong>
          {!GUARD && (!request || !connection) && (
            <button
              class="text-link"
              disabled={busy}
              onClick={() => {
                setRows(request ? [{ ...examples[0]!, amount: "10" }] : examples);
                setMemo(request ? "Website design" : "Community rewards");
                fail("");
              }}
            >
              Use example
            </button>
          )}
        </div>
        <fieldset class="pay-form" disabled={busy}>
          {request ? (
            <>
              <div class="panel amount">
                <label for="want" class="amount__label">
                  You request
                </label>
                <input
                  id="want"
                  class="amount__input"
                  inputMode="decimal"
                  maxLength={60}
                  placeholder="0"
                  value={rows[0]!.amount}
                  onInput={(e) => edit(0, { amount: e.currentTarget.value })}
                />
                <span class="token">
                  <span class="token__mark">
                    <ChainMark mark="portaldot" />
                  </span>
                  POT
                </span>
              </div>
              <div class="bz-fields">
                <label>
                  Receiving address
                  <input
                    spellcheck={false}
                    autoComplete="off"
                    readOnly={!!connection}
                    value={connection?.address ?? rows[0]!.address}
                    maxLength={50}
                    onInput={(e) => edit(0, { address: e.currentTarget.value })}
                    placeholder="5… Portaldot V3"
                  />
                </label>
              </div>
            </>
          ) : (
            <>
              <div class="pay-list">
                {rows.map((r, i) => (
                  <div class="panel pay-row" key={i}>
                    <div class="bz-line">
                      <strong>Recipient {i + 1}</strong>
                      {rows.length > 1 && (
                        <button
                          class="text-link"
                          aria-label={"Remove recipient " + (i + 1)}
                          onClick={() => {
                            setRows(rows.filter((_, n) => n !== i));
                            fail("");
                          }}
                        >
                          <Icon id="i-x" />
                        </button>
                      )}
                    </div>
                    <div class="bz-fields">
                      <input
                        aria-label={"Recipient " + (i + 1) + " address"}
                        autoComplete="off"
                        spellcheck={false}
                        placeholder="5… Portaldot V3"
                        maxLength={50}
                        value={r.address}
                        onInput={(e) => edit(i, { address: e.currentTarget.value })}
                      />
                      <label class="pay-value">
                        <input
                          aria-label={"Recipient " + (i + 1) + " amount"}
                          inputMode="decimal"
                          maxLength={60}
                          value={r.amount}
                          placeholder="0"
                          onInput={(e) => edit(i, { amount: e.currentTarget.value })}
                        />
                        <span>POT</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
              <button
                class="text-link pay-add"
                disabled={rows.length >= MAX_ROWS}
                onClick={() => {
                  setRows([...rows, empty()]);
                  fail("");
                }}
              >
                <Icon id="i-plus" />
                Add recipient
              </button>
            </>
          )}
          <div class="bz-fields">
            <label>
              {request ? "Description" : "Batch label"} <span class="pay-sub">· optional</span>
              <input
                value={memo}
                maxLength={80}
                placeholder={request ? "What’s this for?" : "e.g. Contributor rewards"}
                onInput={(e) => {
                  setMemo(e.currentTarget.value);
                  fail("");
                }}
              />
            </label>
          </div>
          <Expiry seconds={seconds} set={setSeconds} />
        </fieldset>
        {!request && (
          <div class="bz-line pay-total">
            <span>
              {rows.length} {rows.length === 1 ? "recipient" : "recipients"}
            </span>
            <b>{quantityText(rows)} POT</b>
          </div>
        )}
        <Alert value={error} />
        <button class={primary} disabled={busy} onClick={create}>
          {busy
            ? "Checking…"
            : request
              ? connection
                ? "Sign & create request"
                : GUARD
                  ? "Connect wallet first"
                  : "Create preview link"
              : "Review batch"}{" "}
          <Icon id="i-arrow-right" />
        </button>
        <p class="pay-hint">
          {request
            ? connection
              ? "Sign a message to prove wallet ownership. This request is a preview and cannot be paid."
              : "Connect a wallet to sign your request. Preview links are unsigned and cannot be paid."
            : "Simulate payments to multiple recipients. If one transfer fails, the entire batch rolls back. This preview sends no funds."}
        </p>
      </section>
    </Frame>
  );
}
function Share({ p }: { p: Payment }) {
  const url = location.origin + location.pathname + href(encode(p));
  const [copied, set] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const [width, fit] = useState(320);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) fit(Math.floor(entry.contentRect.width));
    });
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const qr = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();
    return qr;
  }, [url]);
  // Use an integer number of pixels per QR module, including a four-module quiet zone.
  const scale = Math.max(1, Math.min(4, Math.floor(width / (qr.getModuleCount() + 8))));
  const image = useMemo(() => qr.createDataURL(scale, scale * 4), [qr, scale]);
  return (
    <section class="panel bz-inspect pay-share">
      <div class="bz-line">
        <h2>Payment link</h2>
        <button
          class="text-link"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              set(true);
            } catch {
              const field = document.querySelector<HTMLInputElement>("#pay-url");
              field?.select();
            }
          }}
        >
          <Icon id="i-copy" cls="i--14" />
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      <div class="bz-fields">
        <input id="pay-url" aria-label="Payment link" value={url} readOnly onFocus={(e) => e.currentTarget.select()} />
      </div>
      <div ref={container} class="pay-qr">
        <img src={image} alt="Payment request QR code" />
      </div>
      <p class="pay-hint">
        {GUARD
          ? "The link contains your request details."
          : "Anyone with this link can see the request. This preview cannot receive funds."}
      </p>
    </section>
  );
}
function Review({
  p,
  connection,
  edit,
  history,
}: {
  p: Payment;
  connection?: Connection;
  edit?: () => void;
  history?: boolean;
}) {
  const request = p.kind === "request";
  const ref = reference(p),
    sum = total(p.rows);
  const [at, tick] = useState(nowSec);
  const [valid, auth] = useState(!p.signature);
  const [issue, invalid] = useState("");
  const [error, fail] = useState("");
  const [info, tell] = useState("");
  const [budget, setBudget] = useState(pot(sum).replaceAll(",", ""));
  const [approved, approve] = useState<Reviewed>();
  const [hash, setHash] = useState(() => {
    try {
      return pending(p) ?? "";
    } catch {
      return "";
    }
  });
  const [busy, wait] = useState(false);
  const [paid, settle] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    const timer = setInterval(() => tick(nowSec()), 1000);
    if (p.signature)
      void authenticate(p)
        .then(() => auth(true))
        .catch((e) => invalid(reason(e)));
    return () => {
      clearInterval(timer);
      active.current = false;
    };
  }, [ref]);
  const expired = at >= p.expiry;
  const status = paid
    ? "Verified payment"
    : expired
      ? "Expired"
      : issue
        ? "Invalid signature"
        : !valid
          ? "Checking signature…"
          : request
            ? p.signature
              ? "Merchant signed"
              : "Unsigned preview"
            : "Ready for review";
  function run(atExpiry = false) {
    fail("");
    tell("");
    try {
      if (atExpiry) {
        validAt(p, p.expiry);
        return;
      }
      const available = budget === "0" ? 0n : quantity(budget.trim(), 14);
      const r = preview(p, available, nowSec());
      save(p, r.failed ? "rollback" : "simulated");
      if (r.failed)
        fail(
          "Batch rolled back at recipient " +
            r.failed +
            ". Insufficient funds. No recipients were credited. Available balance stays at " +
            pot(r.remaining) +
            " POT.",
        );
      else
        tell(
          "Simulation passed · " +
            r.count +
            " of " +
            r.count +
            (r.count === 1
              ? " transfer would complete. Remaining balance "
              : " transfers would complete. Remaining balance ") +
            pot(r.remaining) +
            " POT. No funds moved.",
        );
    } catch (e) {
      if (atExpiry) {
        save(p, "rollback");
        fail(
          "At the deadline the guard rejects the batch. No transfers would complete. The actual expiry is unchanged.",
        );
      } else fail(reason(e));
    }
  }
  async function send() {
    if (!connection || busy || !valid || !GUARD) return;
    wait(true);
    fail("");
    tell("");
    try {
      const { reviewPayment, confirmPayment } = await import("./live.ts");
      const current = () => active.current;
      const result = approved
        ? await confirmPayment(p, connection, current, approved)
        : await reviewPayment(p, connection, current);
      if ("call" in result) approve(result);
      else {
        setHash(result.hash);
        tell(
          result.pending
            ? "Submitted. Verify when finalized."
            : "Submission uncertain. Verify this hash before retrying.",
        );
      }
    } catch (e) {
      approve(undefined);
      fail(reason(e));
    } finally {
      wait(false);
    }
  }
  async function check() {
    if (!GUARD || !valid || busy) return;
    wait(true);
    fail("");
    tell("");
    try {
      const e = await (await import("./live.ts")).checkSettlement(p, hash);
      settle(true);
      tell("Verified all transfers in finalized V3 block #" + e.height + ".");
    } catch (e) {
      fail(reason(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Frame title={request ? "Payment" : "Review"} accent={request ? "request." : "batch."}>
      <section class="card card--lit bridge pay-card">
        <div class="bz-line pay-head">
          <strong>
            <Icon id={request ? "i-doc" : "i-users"} />
            {request ? "Invoice" : "Batch"} · {ref.slice(2, 10).toUpperCase()}
          </strong>
          {edit ? (
            <button disabled={busy} class="text-link" onClick={edit}>
              {history ? "Back to activity" : "Edit batch"}
            </button>
          ) : (
            <a class="text-link" href={request ? "#/request" : "#/send"}>
              New {request ? "request" : "batch"}
            </a>
          )}
        </div>
        <div class="panel pay-summary">
          <div class="bz-line">
            <strong class="pay-sum">{pot(sum)} POT</strong>
            <span class={"pay-tag" + (issue || (expired && !paid) ? " bad" : "")}>{status}</span>
          </div>
          {p.memo && <p>{p.memo}</p>}
          <div class="pay-sub">Expires {stamp(p.expiry)}</div>
        </div>
        {p.rows.map((r, i) => (
          <div class="pay-to" key={r.address}>
            <div class="bz-line">
              <span>{request ? "Pay to" : "Recipient " + (i + 1)}</span>
              <strong>{r.amount} POT</strong>
            </div>
            <div class="mono">{r.address}</div>
          </div>
        ))}
        <details class="pay-meta">
          <summary>Verification details</summary>
          <p>
            {p.signature && valid
              ? "The receiving wallet signed these exact terms. Confirm you recognize the address."
              : request
                ? "The checksum detects changes to this link. An unsigned link cannot prove the merchant’s identity."
                : "The batch reference covers every address and exact amount in order."}
          </p>
          <p>Guard input · deadline and reference</p>
          <div class="mono">{guardData(p)}</div>
          <p>
            V3 · utility.batchAll · 1 deadline check + {p.rows.length} {p.rows.length === 1 ? "transfer" : "transfers"}
          </p>
        </details>
        <Alert value={issue} />
        {!issue && valid && !GUARD && !expired && (
          <div class="pay-sim">
            <div class="bz-fields">
              <label>
                Simulated spendable balance (POT)
                <input
                  inputMode="decimal"
                  maxLength={60}
                  value={budget}
                  onInput={(e) => {
                    setBudget(e.currentTarget.value);
                    fail("");
                    tell("");
                  }}
                />
              </label>
            </div>
            <div class="bz-line">
              <button
                class="text-link"
                onClick={() => {
                  setBudget(pot(sum).replaceAll(",", ""));
                  tell("");
                  fail("");
                }}
              >
                Cover total
              </button>
              <button
                class="text-link"
                onClick={() => {
                  const last = quantity(p.rows.at(-1)!.amount, 14);
                  setBudget(pot(sum - last).replaceAll(",", ""));
                  tell("");
                  fail("");
                }}
              >
                Try insufficient funds
              </button>
            </div>
            {p.rows.some((r) => quantity(r.amount, 14) < MIN) && (
              <p class="bz-error">
                This simulation assumes existing accounts. A new account needs at least 0.1 POT or the entire batch will
                fail.
              </p>
            )}
            <button class={primary} onClick={() => run()}>
              Simulate {request ? "payment" : "batch"} <Icon id="i-play" />
            </button>
            <button class="text-link bz-check" onClick={() => run(true)}>
              <Icon id="i-clock" cls="i--14" /> Test at expiry
            </button>
            <p class="pay-hint">
              Local preview only. Balance excludes fees and the account minimum. The guard is undeployed. No funds will
              move.
            </p>
          </div>
        )}
        {GUARD && valid && !issue && !paid && (
          <>
            {!expired && (
              <>
                <p>Transfers are irreversible. Check each address and amount. Failed batches can cost a network fee.</p>
                {approved && (
                  <div class="bz-line">
                    Estimated network fee <strong>{pot(approved.fee)} POT</strong>
                  </div>
                )}
                <button class={primary} disabled={busy || !connection || !!hash} onClick={send}>
                  {!connection ? "Connect wallet first" : approved ? "Sign & send" : "Check fee and balance"}
                </button>
              </>
            )}
            <div class="bz-fields">
              <label>
                V3 transaction hash
                <input placeholder="0x…" value={hash} disabled={busy} onInput={(e) => setHash(e.currentTarget.value)} />
              </label>
              <button class="text-link" disabled={!hash || busy} onClick={check}>
                Verify payment
              </button>
            </div>
          </>
        )}
        {expired && !paid && <p class="bz-error">This payment has expired. Create a new one.</p>}
        <Alert value={error} />
        {info && (
          <p role="status" class="pay-feedback">
            {info}
          </p>
        )}
      </section>
      {request && valid && !issue && !expired && !paid && <Share p={p} />}
      {request && valid && !issue && !expired && !paid && <Funding amount={p.rows[0]!.amount} />}
    </Frame>
  );
}
function Funding({ amount }: { amount: string }) {
  const [asset, choose] = useState("POT");
  return (
    <section class="panel bz-inspect">
      <h2>Funding options</h2>
      <div class="pay-exp swap-assets">
        <div>
          {["POT", "WPOT"].map((a) => (
            <button key={a} aria-pressed={asset === a} onClick={() => choose(a)}>
              {a}
            </button>
          ))}
        </div>
      </div>
      {asset === "POT" ? (
        <p>A live payment would use native POT. No funds are needed for this preview.</p>
      ) : (
        <>
          <p>
            WPOT → POT via iBridge.
            A live request for {amount} POT would also need fees and the account minimum.
          </p>
          <p>The bridge transfer cannot roll back if this request expires.</p>
          <a
            class="text-link"
            target="_blank"
            rel="noopener noreferrer"
            href="#/bridge?direction=in&source=request"
          >
            Preview {asset} → POT route
          </a>
          {!GUARD && <p>Preview only. Do not transfer funds for this request.</p>}
        </>
      )}
    </section>
  );
}
export function PaymentActivity({ connection }: { connection?: Connection }) {
  const items = recent();
  const [open, show] = useState<Payment>();
  if (open)
    return <Review key={connection?.address} p={open} history connection={connection} edit={() => show(undefined)} />;
  return (
    <section class="bz-inspect panel pay-extra">
      <div class="bz-line">
        <h2>Requests & batches</h2>
        <a class="text-link" href="#/request">
          New request
        </a>
      </div>
      <p>
        {items.length
          ? "Local history on this device. Open a payment to recheck it."
          : "Your requests and batch reviews will appear here on this device."}
      </p>
      {items.map(({ token, status, at }) => {
        const p = decode(token);
        const label =
          status === "verified"
            ? "Previously verified"
            : status === "pending"
              ? "Check hash"
              : p.expiry <= nowSec()
                ? "Expired"
                : status === "rollback"
                  ? "Rollback preview"
                  : status === "simulated"
                    ? "Simulated"
                    : status === "created"
                      ? "Created"
                      : "Reviewed";
        return (
          <a
            class="bz-saved bz-line"
            key={token}
            href={p.kind === "request" ? href(token) : "#/activity"}
            onClick={(e) => {
              if (p.kind === "send") {
                e.preventDefault();
                show(p);
              }
            }}
          >
            <span>
              <strong>
                {p.kind === "request" ? "Request" : "Batch"} · {pot(total(p.rows))} POT
              </strong>
              <small>
                {stamp(Math.floor(at / 1000))} · {short(reference(p))}
              </small>
            </span>
            <span class="pay-tag">{label}</span>
          </a>
        );
      })}
    </section>
  );
}
export function VerifyLink() {
  const [link, set] = useState(""),
    [error, fail] = useState(""),
    [ok, tell] = useState("");
  const [checked, remember] = useState("");
  const sequence = useRef(0);
  async function verify() {
    const id = ++sequence.current;
    fail("");
    tell("");
    remember("");
    try {
      const url = new URL(link.trim(), location.href);
      ensure(
        url.origin === location.origin && url.hash.startsWith("#/request?invoice="),
        "Paste a Bridge Zero payment link from this site.",
      );
      const token = url.hash.slice("#/request?invoice=".length);
      const p = decode(token);
      ensure(p.kind === "request", "Expected a payment request.");
      const signed = await authenticate(p);
      if (id !== sequence.current) return;
      validAt(p, nowSec());
      tell(
        (signed ? "Merchant signature verified" : "Unsigned preview · checksum valid") +
          " · " +
          p.rows[0]!.amount +
          " POT · No proof of payment.",
      );
      remember(token);
    } catch (e) {
      if (id === sequence.current) fail(reason(e));
    }
  }
  return (
    <section class="bz-inspect panel pay-extra">
      <h2>Payment request</h2>
      <div class="bz-fields">
        <label>
          Request link
          <input
            value={link}
            spellcheck={false}
            placeholder="Paste a payment link"
            onInput={(e) => {
              sequence.current++;
              set(e.currentTarget.value);
              remember("");
              tell("");
              fail("");
            }}
          />
        </label>
      </div>
      <div class="bz-line">
        <button class="btn btn--secondary" onClick={verify}>
          Check request
        </button>
        {checked && (
          <a class="text-link" href={href(checked)}>
            Open request <Icon id="i-arrow-right" />
          </a>
        )}
      </div>
      <Alert value={error} />
      {ok && <p role="status">{ok}</p>}
    </section>
  );
}
