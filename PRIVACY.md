# Kairos – Privacy Policy

Last updated: December 2026 (v2.0.0)

**Data stored on your device:** your settings, paper trades, alert hits (last 20), a random device code, your license key, the start time of the 24-hour PRO trial (starts when you first open axiom.trade or Terminal) and – if you set one – your own RPC URL. Everything is saved with `chrome.storage.local` in your browser and never leaves your device (the RPC URL is only used to contact that RPC, see below).

**License check and trial:** both happen offline on your device. Nothing is sent. When the trial has ended, the "Get PRO" button opens the shop page with your device code – only if you click it.

**Page contents:** Kairos reads what axiom.trade and Terminal (`trade.padre.gg`, Solana pages only) already show (Pulse / Trenches cards, coin stats, holder table, trades list) to color it, for the paper trading panel and to find buyers above big candles (Axiom only). Nothing from these pages is sent to Axiom, Terminal or anyone else. Public wallet addresses from the trades list are kept **only in memory** for the open coin page – they are not saved and not sent anywhere.

**Data sent to third parties (read-only, no personal data):**
- **DexScreener** (`api.dexscreener.com`): token contract addresses, to read public prices.
- **Public Solana RPC nodes** (`api.mainnet-beta.solana.com`, `solana-rpc.publicnode.com`): token contract addresses and public holder/funder wallet addresses of that token, to read public blockchain data (bonding curve, top holders, bundle & sniper check).
- **Your own RPC (PRO, optional):** if you save an RPC URL in the popup, the same read-only blockchain queries go to **that address instead of / before** the public nodes. Nothing else is sent there. The URL (which may contain your API key) is never logged or shared.

All RPC calls are read-only queries of public blockchain data (`getAccountInfo`, `getTokenLargestAccounts`, `getSignaturesForAddress`, `getTransaction` …). Kairos never connects to a wallet, never reads private keys or seed phrases and never sends a transaction.

**Not collected:** your own wallet addresses, private keys, seed phrases, browsing history, analytics or tracking data.

**Contact:** kairostradehelp@gmail.com
