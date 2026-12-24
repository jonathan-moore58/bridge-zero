import { render } from "preact";
import { insertSprite } from "./sprite.ts";
import { Mark } from "./ui.tsx";
import { UnpaidCheck } from "./ibridge/UnpaidCheck.tsx";
import { origin } from "./ibridge/unpaid.ts";
import "./styles/tokens.css";
import "./styles/components.css";
import "./styles/bg.css";
import "./styles/app.css";
import "./styles/screens.css";
import "./styles/v3.css";
import "./styles/live.css";
import "./styles/payments.css";
import "./styles/routes.css";


function App() {
  return (
    <>
      <header class="topbar"><div class="topbar__in">
        <a class="brand" href={origin + "/bridge-zero/mainnet/"}><Mark id="m-zero" cls="brand__mark" />
          <span class="brand__name">Bridge Zero</span>
        </a>
        <strong class="badge badge--mainnet">1 WPOT · BSC</strong>
      </div></header>
      <main class="view" id="view"><UnpaidCheck /></main>
    </>
  );
}
insertSprite();
render(<App />, document.getElementById("app")!);
