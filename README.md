# Kairos – Axiom Pulse & Terminal Trenches helper

Kairos is a browser extension (Chrome & Edge, Manifest V3) for [axiom.trade](https://axiom.trade) and, since 2.0.0, [Terminal](https://trade.padre.gg) (Solana only).
It **only reads and colors what is already on the page** and adds a **paper trading** (practice) panel.

- Colors Global Fees, holder count and the dev crown on Pulse cards (red / yellow / green)
- Shortcuts over a card: copy contract, open DexScreener / RugCheck / X search
- Top-holder sell check (estimated price drop if the biggest wallet sells)
- Paper trading panel with fake SOL balance, PnL, TP/SL, trade history
- **New in 1.9.0 (PRO):**
  - **Alerts** – up to 5 rules (column, fees, holders, dev crown, market cap) → desktop notification when a Pulse card matches
  - **Bundle & sniper check** – "B %" badge on the coin page (Axiom's own value, or an on-chain check of the top-20 holders' funders)
  - **Buyers above big candles** – marks green candles ≥ X % on the coin chart and shows the top buyers (from Axiom's trades list) as a small label; click copies the wallet
  - **Own RPC** – optional custom Solana RPC URL (e.g. Helius), read-only
  - Popup grouped into Free / PRO sections
- **New in 1.9.4:** 24-hour PRO trial (starts when you first open axiom.trade); paper trading is now free, all Pulse tools are PRO
- **New in 2.0.0:** support for **Terminal** (`trade.padre.gg`, Solana only). Same colors on Trenches cards (New / Soon = Final Stretch / Migrated), shortcuts over Trenches cards (also in the sidebar on the coin page), alerts, bundle & sniper check, Shift+L top-holder check and the paper trading panel on `/trade/solana/<CA>`. Avg. Buy / Avg. Sell lines on the Terminal chart if its TradingView chart is reachable; "buyers above big candles" stays Axiom-only for now. Axiom behaviour is unchanged.
- **New in 1.9.5 (Free):** PnL calendar in paper trading – realized PnL per day (green/red), month summary (PnL, trades, win rate, best/worst day), trades per day, SOL/% toggle, "Share month" image. No new permissions.
- **2.0.4:** Fix: Candle buyers on Axiom after header rename (Axiom now shows "Amnt" instead of "Amount" in the trades list).

## Security – what Kairos does NOT do

Kairos is **not a wallet tool** and **cannot move funds**.

| | |
|---|---|
| Wallet connection | **None.** No access to Phantom, Solflare, Axiom or Terminal wallets or any `window.solana` object. |
| Private keys / seed phrases | **Never** read, requested or stored. |
| Transactions | **None.** Kairos never signs or sends a transaction. All RPC calls are read-only (`getAccountInfo`, `getTokenLargestAccounts` …). |
| Clicking on Axiom / Terminal | **None.** Kairos never clicks buy/sell buttons (including Terminal's quick-buy buttons) or fills forms on either site. |
| Remote code | **None.** No `eval`, no code loaded from the internet. Everything that runs is in this repository. |
| Tracking / analytics | **None.** |

### Permissions (manifest.json)

| Permission | Why |
|---|---|
| `storage` | Save your settings and paper trades locally in the browser |
| `clipboardWrite` | "Copy contract" shortcut, copy a buyer wallet from the candle labels (PRO), copy the contract in the paper panel |
| `notifications` (PRO) | Alerts: a desktop notification when a Pulse card matches one of your alert rules (ticker, column, fees, holders, dev crown, market cap). Clicking it only opens the coin page on axiom.trade (or on Terminal for Terminal matches) – nothing is bought or clicked. Hits are stored locally (last 20). |
| Content scripts on `axiom.trade` and `trade.padre.gg` only | Color the cards and show the panel. Kairos runs on no other website. |
| `https://trade.padre.gg/*` (new in 2.0.0) | Lets Kairos run its content scripts on Terminal (Trenches cards, coin page, holder table, paper panel) – the same read-only work it does on axiom.trade. Kairos only reads the page (`data-*`, `aria-label` and texts), never clicks, never sends requests to Terminal and never touches Terminal accounts or wallets. Only Solana pages are used; other chains are ignored. |
| `api.dexscreener.com` | Public token prices (read-only) |
| `api.mainnet-beta.solana.com`, `solana-rpc.publicnode.com` | Public Solana RPC, read-only (bonding curve, top holders) |
| `optional_host_permissions: https://*/*` (optional, PRO) | Only for **your own RPC** (e.g. Helius). Nothing is granted at install. When you save a custom RPC URL in the popup, Chrome asks once for access to **exactly that one domain** (e.g. `https://mainnet.helius-rpc.com/*`); changing the URL gives the old domain back. The URL is stored only in `chrome.storage.local`, never logged and only sent to that RPC itself. Read-only calls as above. |

No `tabs`, `cookies`, `webRequest`, `scripting`, `<all_urls>` or `history` permissions.
The bundle & sniper check (PRO) needs no new permission: it uses the same read-only RPC calls (`getTokenLargestAccounts`, `getSignaturesForAddress`, `getTransaction`) to find who funded the top-20 holder wallets.
"Buyers above big candles" (PRO) needs no new permission either (Axiom only): it only reads Axiom's trades list on the page and the chart candles (`chart-lines.js`, page context, read-only + its own locked text labels). Wallets are kept in memory only.
All Solana RPC calls go through `rpc.js` (short cache, max. 3 requests at a time, short wait and retry on HTTP 429).

### Check it yourself

- All code is in this repository – read `manifest.json` first, it lists everything Kairos may access.
- Search the code for network calls: `grep -n "fetch(" *.js` – you will only find the domains above.
- The release ZIP contains exactly the files of the tagged commit.

## Installation

See [INSTALL.md](INSTALL.md).

## License

**Free:** paper trading (panel, presets P1–P3, PnL, TP/SL, chart markers) and color themes.
**PRO (paid license):** all Pulse / Trenches tools – holder colors, dev crown, fee colors, shortcuts, top-holder check (Shift+L), alert rules with notifications, bundle & sniper check, top buyers above big green candles, custom RPC.
**24-hour PRO trial, starts when you first open axiom.trade or Terminal.** During the trial everything works like PRO; afterwards Kairos falls back to Free (your settings are kept). The trial start time is stored only locally (`chrome.storage.local`, see `trial.js`); the trial never creates or stores a license key.
A PRO key is bound to one device code and checked **offline**
(ECDSA P-256 signature, see `license.js`) – no license server, no data sent anywhere. A valid key always takes priority over the trial.
Source code is public for transparency – see [LICENSE](LICENSE).

## Privacy

See [PRIVACY.md](PRIVACY.md).
