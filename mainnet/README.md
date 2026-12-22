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

The public build contains no iBridge order server or login flow. The amount displayed for a bridge is a 1:1 planning assumption before fees. A BSC swap can succeed even if a later bridge transfer is unavailable. Verify token addresses and fees separately on each external site.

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
