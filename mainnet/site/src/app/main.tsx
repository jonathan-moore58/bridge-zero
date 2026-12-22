import { ANCHOR } from "./anchor.ts";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { insertSprite } from "./sprite.ts";
import { Icon, Mark } from "./ui.tsx";
import { PaymentView, PaymentActivity, VerifyLink } from "./payments/Payments.tsx";
import { TradeCard } from "./Bridge.tsx";
import { BscConnect, Wallet, type Connection } from "./Wallet.tsx";
import { CheckedActivity, ReceiptChecks } from "./inspection/Receipts.tsx";
import { MainnetStatus, ReceiptLab } from "./inspection/Panels.tsx";
import { isHash, type Mode } from "./inspection/checks.ts";
import "./styles/tokens.css";
import "./styles/components.css";
import "./styles/bg.css";
import "./styles/app.css";
import "./styles/screens.css";
import "./styles/v3.css";
import "./styles/live.css";
import "./styles/payments.css";
import "./styles/routes.css";

const nav = [
  ["bridge", "Bridge", "i-bridge"],
  ["swap", "Swap", "i-swap-h"],
  ["send", "Send", "i-arrow-right"],
  ["request", "Request", "i-doc"],
  ["activity", "Activity", "i-activity"],
  ["verify", "Verify", "i-shield-check"],
  ["network", "Network", "i-network"],
  ["lab", "Attack lab", "i-flask"],
] as const;
function App() {
  const [url, go] = useState(location.hash);
  const [account, setAccount] = useState("");
  const [wallet, change] = useState<Connection>();
  useEffect(() => {
    const listener = () => {
      go(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", listener);
    return () => window.removeEventListener("hashchange", listener);
  }, []);
  const [route, query] = url.slice(2).split("?");
  const page = nav.find((n) => n[0] === route) || nav[0];
  const params = new URLSearchParams(query);
  const check = params.get("check");
  const mode: Mode = check === "pot" || check === "compare" || (check === "anchor" && ANCHOR) ? check : "bsc";
  const hash = params.get("hash") ?? "";
  const links = (mobile: boolean) => (
    <nav class={mobile ? "tabbar" : "nav"} aria-label="Main">
      {nav.map(([key, label, icon]) => (
        <a
          class={mobile ? "tabbar__item" : "nav__link"}
          key={key}
          href={"#/" + key}
          aria-current={page[0] === key ? "page" : undefined}
        >
          {mobile && <Icon id={icon} cls="i--20" />}
          <span>{mobile && key === "lab" ? "Lab" : label}</span>
        </a>
      ))}
    </nav>
  );
  return (
    <>
      <header class="topbar">
        <div class="topbar__in">
          <a class="brand" href="#/bridge">
            <Mark id="m-zero" cls="brand__mark" />
            <span class="brand__name">Bridge Zero</span>
            <span class="badge badge--mainnet brand__badge">
              {page[0] === "bridge"
                ? "V3 · BSC"
                : page[0] === "swap"
                  ? "BSC quote"
                  : ["send", "request"].includes(page[0])
                    ? "Preview"
                    : "Mainnet"}
            </span>
          </a>
          {links(false)}
          <div class="topbar__end">
            {page[0] === "swap" ? (
              <BscConnect account={account} change={setAccount} />
            ) : (
              <Wallet connection={wallet} change={change} />
            )}
          </div>
        </div>
      </header>
      <main class="view" id="view">
        {page[0] === "bridge" ? (
          <TradeCard mode="bridge" key={url} connection={wallet} params={params} />
        ) : page[0] === "swap" ? (
          <TradeCard mode="swap" key={url} account={account} params={params} />
        ) : page[0] === "request" || page[0] === "send" ? (
          <PaymentView key={url} kind={page[0]} connection={wallet} token={params.get("invoice")} />
        ) : (
          <div class="bz-page">
            <p class="intro__eyebrow">
              <span class="intro__dot" />
              Portaldot V3 · BSC mainnet
            </p>
            <h1 class="intro__title">{page[1]}</h1>
            {page[0] === "network" ? (
              <MainnetStatus />
            ) : page[0] === "activity" ? (
              <>
                <PaymentActivity connection={wallet} />
                <CheckedActivity />
              </>
            ) : page[0] === "lab" ? (
              <ReceiptLab />
            ) : (
              <>
                <VerifyLink />
                <ReceiptChecks connection={wallet} mode={mode} initial={isHash(hash) ? hash : ""} />
              </>
            )}
          </div>
        )}
      </main>
      {links(true)}
    </>
  );
}
insertSprite();
render(<App />, document.getElementById("app")!);
