import { useEffect, useRef, useState } from "preact/hooks";
import { formatUnits } from "../lib/format.ts";
import { type Connection, bscAccount } from "./Wallet.tsx";
import { bridgePlan, officialBridge, swapLink } from "./handoff.ts";
import { poolUrl } from "./plan.ts";
import { SwapPanel } from "./swap/SwapPanel.tsx";
import { GAS_PAIR } from "./pricing.ts";
import { ChainMark } from "./marks.tsx";
import { Icon } from "./ui.tsx";
import { marketNow, useMarket } from "./inspection/market.ts";
import { swapAssets, routeNames, quoteRoute, checkQuote, type Quote, type Asset } from "./routes.ts";

function Copy({ value, title = "Copy" }: { value: string; title?: string }) {
  const [label, set] = useState(title);
  useEffect(() => set(title), [value, title]);
  return (
    <button
      class="text-link"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set("Copied");
        } catch {
          set("Select text to copy");
        }
      }}
    >
      {label}
    </button>
  );
}
const message = (e: unknown) => (e instanceof Error ? e.message : "Check the details and try again.");
const display = (amount: bigint, decimals = 18) => {
  const v = formatUnits(amount, decimals, 8);
  return v === "0" && amount > 0n ? "< 0.00000001" : v;
};
const example = (asset: Asset, out: boolean) =>
  asset === "WPOT" ? "1" : out ? "5" : asset === "BNB" ? "0.03" : "15";

function Details({ quote: q, asset }: { quote: Quote; asset: Asset }) {
  const swap = q.swap;
  return (
    <details class="route-details">
      <summary>Fees &amp; route details</summary>
      <section class="bz-market">
        {swap && (
          <>
            <div>
              <span>PancakeSwap V2</span>
              <b>
                0.25% × {swap.amounts.length - 1} {swap.amounts.length === 2 ? "pool" : "pools"}
              </b>
            </div>
            {asset === "BNB" && (
              <div>
                <span>Intermediate USDT</span>
                <b>{display(swap.amounts[1]!)}</b>
              </div>
            )}
            <div>
              <span>Price impact incl. pool fees</span>
              <b>{formatUnits(swap.impactBps, 2)}%</b>
            </div>
            <div>
              <span>BSC block</span>
              <b>#{swap.block.toLocaleString("en-US")}</b>
            </div>
            <div>
              <a class="text-link" href={poolUrl} target="_blank" rel="noopener noreferrer">
                WPOT / USDT <Icon id="i-external" cls="i--14" />
              </a>
              {asset === "BNB" && (
                <a
                  class="text-link"
                  href={"https://pancake.xyz/liquidity/pool/bsc/" + GAS_PAIR}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  USDT / WBNB <Icon id="i-external" cls="i--14" />
                </a>
              )}
            </div>
            <p>
              {asset === "BNB" ? "The router wraps or unwraps BNB within the swap. " : ""}This estimate uses a
              fixed V2 path. Check the final price and route on PancakeSwap.
            </p>
          </>
        )}
        <p>The estimate includes pool fees. Keep BNB for network fees.</p>
      </section>
    </details>
  );
}

type Review = { quote: Quote; recipient: string };
type Props = {
  params: URLSearchParams;
} & ({ mode: "bridge"; connection?: Connection } | { mode: "swap"; account: string });

export function TradeCard(props: Props) {
  const { params, mode } = props;
  const swapping = mode === "swap";
  const initial: Asset = swapping ? (swapAssets.find((a) => a === params.get("asset")) ?? "USDT") : "WPOT";
  const [out, reverse] = useState(params.get("direction") === "out");
  const [asset, choose] = useState<Asset>(initial);
  const [amount, edit] = useState(example(initial, out));
  const [recipient, fill] = useState("");
  const reviewPanel = useRef<HTMLElement>(null);
  const [rev, refresh] = useState(0);
  const [review, set] = useState<Review>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const fromRequest = !swapping && params.get("source") === "request";
  const data = useMarket(rev, swapping);
  const route = { asset, out, amount: amount.trim() };
  const names = routeNames(route);
  const from = names[0]!,
    to = names.at(-1)!;
  const clear = () => {
    set(undefined);
    fail("");
  };
  const select = (a: Asset, dir: boolean) => {
    clear();
    if (out !== dir) {
      fill("");
      reverse(dir);
    }
    if (out !== dir || !out) edit(example(a, dir));
    choose(a);
  };
  let current: Quote | undefined,
    issue = "";
  let plan: ReturnType<typeof bridgePlan> | undefined;
  let swapUrl: string | undefined;
  try {
    if (swapping) {
      swapUrl = swapLink(route);
      if (data) current = quoteRoute(route, data);
      else if (data === null) issue = "Live quote unavailable. Refresh or check the price on PancakeSwap.";
    } else {
      plan = bridgePlan(out, amount, recipient);
    }
  } catch (e) {
    if (amount || recipient) issue = message(e);
  }
  const quote = review?.quote ?? current;
  const reviewNow = async () => {
    if (busy || !current) return;
    wait(true);
    clear();
    try {
      if (props.mode !== "swap") return;
      const target = props.account;
      const latest = await marketNow();
      const fresh = quoteRoute(route, latest);
      checkQuote(current, fresh);
      set({ quote: fresh, recipient: target });
    } catch (e) {
      fail(message(e));
      refresh((n) => n + 1);
    } finally {
      wait(false);
    }
  };
  useEffect(() => {
    if (!review || busy) return;
    const expire = (reason: string) => {
      set(undefined);
      fail(reason);
    };
    try {
      if (!data) throw Error("Market data unavailable. Refresh before continuing.");
      if (data.at >= review.quote.at) checkQuote(review.quote, quoteRoute(route, data));
    } catch (e) {
      expire(message(e));
      return;
    }
    const timer = setTimeout(
      () => expire("Quote expired. Review again for current prices."),
      Math.max(0, review.quote.until - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [review, data, busy]);
  useEffect(() => {
    if (review) reviewPanel.current?.scrollIntoView({ block: "nearest" });
  }, [review]);
  const account = props.mode === "swap" ? props.account : "";
  useEffect(() => {
    if (swapping && review && review.recipient !== account) clear();
  }, [account, review]);
  const useWallet = async () => {
    if (props.mode !== "bridge") return;
    wait(true);
    clear();
    try {
      if (!out && !props.connection) throw Error("Connect Portaldot Wallet above or paste your address.");
      fill(out ? await bscAccount() : props.connection!.address);
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  };
  const face = (token: string, isFrom: boolean) => (
    <div class="chain-btn bz-face">
      {swapping && token === "USDT" ? (
        <span class="mark route-dollar" aria-hidden="true">
          $
        </span>
      ) : (
        <ChainMark mark={token === "POT" || (swapping && token === "WPOT") ? "portaldot" : "bnb"} />
      )}
      <span class="chain-btn__text">
        <span class="chain-btn__label">{isFrom ? "From" : "To"}</span>
        <span class="chain-btn__name">{swapping ? token : token === "POT" ? "Portaldot V3" : "BSC"}</span>
        <span class="chain-btn__sub">{swapping ? "BSC" : token}</span>
      </span>
    </div>
  );
  const locked = busy;
  const amountText = quote ? display(quote.gross, to === "POT" ? 14 : 18) : "—";
  return (
    <div class="stage" data-dir={out ? "in" : "back"}>
      <section class="intro">
        <p class="intro__eyebrow">
          <span class="intro__dot" />
          {swapping ? "PancakeSwap V2 · BSC" : "Portaldot V3 · BSC · iBridge"}
        </p>
        <h1 class="intro__title">
          {swapping ? "Swap" : "Bridge"} {from} to <span class="intro__grad">{to}.</span>
        </h1>
      </section>
      <div class="cardcol">
        <section class="card card--lit bridge route-card">
          <div class="pair">
            {face(from, true)}
            <button
              class="swap-btn"
              disabled={locked}
              aria-label="Reverse direction"
              onClick={() => select(asset, !out)}
            >
              <Icon id="i-swap-h" />
            </button>
            {face(to, false)}
          </div>
          {swapping && (
            <fieldset class="pay-exp swap-assets" disabled={locked} aria-label="BSC asset">
              <div>
                {swapAssets.map((a) => (
                  <button
                    key={a}
                    aria-pressed={asset === a}
                    onClick={() => {
                      if (a !== asset) select(a, out);
                    }}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {fromRequest && (
            <p class="pay-hint">Funding preview for a payment request. No payment is due in this preview.</p>
          )}
          <div class="panel amount">
            <label class="amount__label" for="bridge-size">
              You send
            </label>
            <input
              id="bridge-size"
              class={"amount__input" + (amount.length > 11 ? " route-long" : "")}
              placeholder="0"
              autoComplete="off"
              value={amount}
              disabled={locked}
              maxLength={60}
              inputMode="decimal"
              onInput={(e) => {
                clear();
                edit(e.currentTarget.value);
              }}
            />
            <span class="token">
              <span class="token__mark">
                {from === "USDT" ? (
                  <span class="route-dollar" aria-hidden="true">
                    $
                  </span>
                ) : (
                  <ChainMark mark={from === "BNB" ? "bnb" : "portaldot"} />
                )}
              </span>
              {from}
            </span>
          </div>
          {swapping ? (
            <section class="bz-market panel route-quote" aria-live="polite">
              <div>
                <span>Estimated output</span>
                <strong class="route-total">
                  {quote ? "≈ " : ""}
                  {amountText} {to}
                </strong>
              </div>
              <div>
                <b>{names.join(" → ")}</b>
                <button
                  disabled={locked}
                  class="text-link"
                  onClick={() => {
                    clear();
                    refresh((n) => n + 1);
                  }}
                >
                  Refresh
                </button>
              </div>
              {quote && <Details quote={quote} asset={asset} />}
              {quote?.swap && quote.swap.impactBps >= 300n && (
                <p role="alert">High price impact. You may lose more than 3% on this swap.</p>
              )}
              {data === undefined && <p>Checking mainnet prices…</p>}
              {issue && !error && <p role="alert">{issue}</p>}
            </section>
          ) : (
            <section class="bz-market panel route-quote" aria-live="polite">
              <div>
                <span>Before fees · 1:1 estimate</span>
                <strong class="route-total">
                  {plan?.size ?? "—"} {to}
                </strong>
              </div>
              <div>
                <b>{names.join(" → ")}</b>
                {plan && <Copy title="Copy amount" value={plan.size} />}
              </div>
              <p>Confirm the route, fee and amount received on official iBridge.</p>
            </section>
          )}
          {!swapping && !fromRequest && (
            <div class="bz-fields">
              <label>
                {out ? "BSC recipient" : "Portaldot V3 recipient"}
                <input
                  value={recipient}
                  disabled={locked}
                  spellcheck={false}
                  autoComplete="off"
                  maxLength={55}
                  placeholder={(out ? "0x…" : "5…") + "   Optional address check"}
                  onInput={(e) => {
                    clear();
                    fill(e.currentTarget.value);
                  }}
                />
              </label>
              <div class="bz-line">
                <button class="text-link" disabled={locked} onClick={useWallet}>
                  Use {out ? "BSC" : "Portaldot"} wallet
                </button>
                {plan?.recipient && <Copy title="Copy address" key={plan.recipient} value={plan.recipient} />}
              </div>
            </div>
          )}
          {swapping && !review && (
            <p class="pay-hint">
              You receive {to} in your BSC wallet. A swap cannot reserve a bridge route or be reversed if bridging
              fails.
            </p>
          )}
          {!swapping && !fromRequest && (
            <p class="pay-hint">
              Enter the amount and recipient again on iBridge. Nothing is sent from this page.
            </p>
          )}
          {!swapping && issue && !error && (
            <p class="bz-error" role="alert">
              {issue}
            </p>
          )}
          {error && (
            <p class="bz-error" role="alert">
              {error}
            </p>
          )}
          {!swapping ? (
            fromRequest ? (
              <a class="text-link bz-check" href="#/request">
                Back to payment requests
              </a>
            ) : plan ? (
              <a
                class="btn btn--primary btn--lg btn--block"
                href={officialBridge}
                target="_blank"
                rel="noreferrer noopener"
              >
                Open official iBridge <Icon id="i-external" cls="i--14" />
              </a>
            ) : (
              <button disabled class="btn btn--primary btn--lg btn--block">
                Open official iBridge <Icon id="i-external" cls="i--14" />
              </button>
            )
          ) : review ? (
            <section class="bz-market bz-review" ref={reviewPanel}>
              <div>
                <strong>{review.quote.action} · BSC</strong>
                <button class="text-link" disabled={locked} onClick={clear}>
                  Edit
                </button>
              </div>
              <div>
                <b>
                  {review.quote.source} {from} → {to}
                </b>
                <Copy value={review.quote.source} />
              </div>
              {review.recipient && (
                <>
                  <div>
                    <strong>BSC wallet</strong>
                    <Copy value={review.recipient} />
                  </div>
                  <p class="mono">{review.recipient}</p>
                </>
              )}
              {asset !== "WPOT" && (
                <SwapPanel asset={asset} out={out} quote={review.quote} recipient={review.recipient} lock={wait} />
              )}
            </section>
          ) : (
            <button class="btn btn--primary btn--lg btn--block" disabled={busy || !current} onClick={reviewNow}>
              {busy ? "Checking…" : "Review swap"}
            </button>
          )}
          {swapping && swapUrl && (
            <a class="text-link bz-check" href={swapUrl} target="_blank" rel="noreferrer noopener">
              Open pair on PancakeSwap <Icon id="i-external" cls="i--14" />
            </a>
          )}
          {!swapping && !out && !fromRequest && (
            <a class="text-link bz-check" href="/bridge-zero/mainnet/unpaid/">
              Test a 1 WPOT unpaid order <Icon id="i-arrow-right" cls="i--14" />
            </a>
          )}
          <a class="text-link bz-check" href={swapping ? "#/verify?check=bsc" : "#/verify?check=compare"}>
            {swapping ? "Verify a completed BSC swap" : "Verify a completed bridge transfer"}{" "}
            <Icon id="i-shield-check" cls="i--14" />
          </a>
        </section>
      </div>
    </div>
  );
}
