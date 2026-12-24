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

The [balance page](https://jonathan-moore58.github.io/bridge-zero/mainnet/unpaid/) reads WPOT through the connected BSC wallet. A private invitation opens the same page with one temporary hosted test. No phone installation is required. Keep the full invitation link private. A copy of the invitation can reveal the test result but cannot sign for the wallet.

1. Open the link in the invited BSC wallet. The page checks service availability and looks for an existing result before asking you to connect. If GitHub Pages cannot reach the service before login, choose **Open direct mobile page** to load the same test from the backend host. Both pages use one reservation key. Switch to BNB Smart Chain (56) if prompted. Review the source, native Portaldot V3 destination and 1 WPOT amount.
2. Only sign the displayed **Login to Portaldot Bridge** message with its timestamp and nonce. Reject requests for payments, permits, fees or token approvals. The login grants an iBridge session. The signed message itself does not constrain that session to one order.
3. The hosted function checks the signature, obtains the quote and requests one unpaid reservation. It verifies identity, amount, destination, idempotency key and unpaid state before requesting immediate cancellation. It checks for a final **CANCELLED** response on the same order. A provider outage can leave an order open or quota reserved. If uncertain, use **Check status only** and check [official history](https://bridge.portaldot.dev/en/history). Never fund the test or repeat an ambiguous submission.

The browser contacts only the pinned HTTPS endpoint for this check. The Vercel function receives the login signature and authenticates with the official service. It never caches signatures, addresses, tokens or the original provider responses. Only the limited outcome is cached temporarily. Cache reads can be unavailable, so the wallet and iBridge history remain the final sources of order status. This does not establish partner API access or prove that iBridge will accept a funded wallet.

The server adapter is in [hosted.ts](site/build/ibridge/hosted.ts). Its private deployment supplies a hashed invitation, hashed BSC account, fixed V3 recipient, challenge secret, one provider idempotency key and cutoff. The function is limited to one wallet pair and one amount. The public client pins its server and cutoff in [deployment.ts](site/src/app/ibridge/deployment.ts). After expiry, signing stays disabled until a fresh deployment. The main planner, swap and testnet pages are independent.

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
