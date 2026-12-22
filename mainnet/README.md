# Bridge Zero for Portaldot V3 and BSC

[Open the public app](https://jonathan-moore58.github.io/bridge-zero/mainnet/)

The web app reads mainnet data. Bridge Zero does not submit transactions or approvals in this release.

| Feature | What works |
| --- | --- |
| Bridge | Plan POT ↔ WPOT. Check an optional receiving address locally, copy the details and open [official iBridge](https://bridge.portaldot.dev/en). Enter the details again there. Only iBridge can confirm eligibility, fees, liquidity and order status. |
| Swap | Read the PancakeSwap V2 WPOT/USDT and USDT/WBNB pairs at the same BSC block. Review the estimate or simulate with a BSC wallet. Open the pair on PancakeSwap to check the final price. Each swap is separate from any bridge transfer. |
| Send | Simulate a batch of native POT payments and check how expiry or insufficient funds affect the entire batch. |
| Request | Create a preview link and QR code. A connected Portaldot wallet can sign the request as an off-chain message. Anyone with the link can read it. Preview requests cannot be paid. |
| Verify and Activity | Check receipts against public nodes and review local history. Matching receipts alone cannot prove cross-chain settlement. |
| Network and Attack lab | Inspect live V3 state and BSC reserves, read the guard source, or test eight changes to sample receipts locally. |

## Payment contract

[PaymentDeadlineGuard.sol](contracts/src/bridge/PaymentDeadlineGuard.sol) is **undeployed**. The app leaves the guard address unset. The intended first call in a native utility.batchAll checks the deadline, the exact input length and zero attached value. Subsequent native transfers pay the recipients directly. The guard does not validate recipients or amounts, prevent replay, or custody funds. Never fund an address from a preview.

The ordinary bridge planner does not log in or submit orders. The amount displayed for a bridge is a 1:1 planning assumption before fees. A BSC swap can succeed even if a later bridge transfer is unavailable. Verify token addresses and fees separately on each external site.

## Private 1 WPOT order test

[Open the mobile test](https://jonathan-moore58.github.io/bridge-zero/mainnet/unpaid/) in the BSC wallet browser. The page can read a WPOT balance without a signature. Its only backend connection is to an optional helper on the same phone.

GitHub Pages cannot run a Node.js backend. The public origin was rejected by iBridge browser preflight checks. The test page offers a command for Termux on Android that installs Node.js and curl, downloads the helper into a new temporary directory, verifies the bundled file's SHA-256 and starts it. Read the source in [site/build/ibridge](site/build/ibridge) before running it. This is a private client experiment. Partner access and acceptance of a reservation are unconfirmed.

- The helper listens only on 127.0.0.1 port 37373. It displays a random pairing code. Keep that code on this phone. Enter it only on the GitHub page above. Wallet browsers may block local connections.
- Review your V3 address, 1 WPOT, the wallet account and the exact login text. Reject any transaction, token approval, fee or unexpected message. Never share a key, seed, signature or session. The login itself grants a real iBridge session. The helper restricts its use to one attempted order.
- The helper checks the exact reservation and its unpaid state, requests cancellation and reads it again. Only CANCELLED confirms cancellation. A provider outage can leave an order open or quota reserved. Keep the helper running, even if the tab closes. Re-enter the pairing code and use **Recover status only** after reloading. If uncertain, check official history and never fund the test.
- The terminal prints a limited result. No private API token, signature or order data is sent to GitHub. Stop with Ctrl+C after the result. Pairing is valid for a new run for 20 minutes and the helper closes after 35 minutes once idle.

## Local checks

Use Node.js 24. From this directory run

```sh
cd site
npm ci
npm run check
npm run build
npm run preview
```

Open the printed URL at /bridge-zero/mainnet/. The public app is served from the separate site/public/mainnet directory at the repository root. After rebuilding, copy the contents of mainnet/site/dist there and verify the production site build. The root site and its /app/ entry point have separate sources.
