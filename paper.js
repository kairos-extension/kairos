// Kairos Papertrading-Panel (DryFlip-Stil). Erscheint NUR auf einer Coin-Seite, wenn im Popup aktiviert.
// Läuft komplett in einem Shadow-DOM, damit Axiom-Styles/Tastenkürzel nicht stören. Keine echten Trades, keine Wallets.
(() => {
  if (window.__pulsarPaper) return;
  window.__pulsarPaper = true;

  // ---------- Schutz gegen "Extension context invalidated" (Kairos neu geladen/aktualisiert, Seite noch offen) ----------
  // Gleicher Block in content.js, paper.js und candles.js (gemeinsame isolierte Welt): wer zuerst lädt, legt ihn an.
  // Danach: einmal Toast "bitte F5", alle Intervalle/Observer stoppen, keine chrome.*-Aufrufe mehr.
  const KX = globalThis.__kairosCtx || (globalThis.__kairosCtx = (() => {
    const X = { dead: false };
    const stops = [];
    const never = () => new Promise(() => {});
    const isCtxErr = (e) => /context invalidated/i.test(String((e && e.message) || e));
    const warn = (e) => { try { console.warn("[Kairos]", e); } catch (_) { /* egal */ } };
    function showToast() {
      try {
        if (document.getElementById("kr-ctx-toast")) return;
        const box = document.createElement("div");
        box.id = "kr-ctx-toast";
        box.setAttribute("style", "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:12px;" +
          "padding:10px 14px;background:#0d0a14;color:#ece6ff;border:1px solid #8b5cf6;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.55);" +
          "font:13px/1.35 system-ui,-apple-system,'Segoe UI',sans-serif");
        const t = document.createElement("span");
        t.textContent = "Kairos was updated – please reload the page (F5)";
        const x = document.createElement("button");
        x.type = "button"; x.textContent = "×"; x.title = "Close";
        x.setAttribute("style", "all:unset;cursor:pointer;color:#a78bfa;font-size:17px;line-height:1;padding:0 2px");
        x.addEventListener("click", () => box.remove());
        box.append(t, x);
        (document.body || document.documentElement).appendChild(box);
      } catch (e) { /* egal */ }
    }
    X.kill = () => {
      if (X.dead) return;
      X.dead = true;
      for (const f of stops.splice(0)) { try { f(); } catch (e) { /* egal */ } }
      showToast();
    };
    X.alive = () => {
      if (X.dead) return false;
      let ok = false;
      try { ok = !!(chrome.runtime && chrome.runtime.id); } catch (e) { ok = false; }
      if (!ok) X.kill();
      return ok;
    };
    // true = Kontext weg (abgeschaltet, Fehler geschluckt); false = anderer Fehler
    X.fail = (e) => { if (isCtxErr(e) || !X.alive()) { X.kill(); return true; } return false; };
    X.onStop = (f) => { if (X.dead) { try { f(); } catch (e) { /* egal */ } } else stops.push(f); };
    X.every = (fn, ms) => {
      const id = setInterval(() => {
        if (!X.alive()) return;
        try {
          const p = fn();
          if (p && typeof p.catch === "function") p.catch((e) => { if (!X.fail(e)) warn(e); });
        } catch (e) { if (!X.fail(e)) warn(e); }
      }, ms);
      stops.push(() => clearInterval(id));
      return id;
    };
    // Nachricht an den Hintergrund: nie ein Fehler; bei totem Kontext bleibt das Promise offen (keine Folgearbeit)
    X.send = (msg) => {
      if (!X.alive()) return never();
      return new Promise((res) => {
        try {
          chrome.runtime.sendMessage(msg, (r) => {
            let le = null;
            try { le = chrome.runtime.lastError; } catch (e) { le = e; }
            if (le) { if (!X.fail(le)) res({ ok: false, error: le.message || String(le) }); return; }
            res(r);
          });
        } catch (e) { if (!X.fail(e)) res({ ok: false, error: String((e && e.message) || e) }); }
      });
    };
    X.get = (keys) => {
      if (!X.alive()) return never();
      try { return chrome.storage.local.get(keys).catch((e) => { if (!X.fail(e)) warn(e); return never(); }); }
      catch (e) { if (!X.fail(e)) warn(e); return never(); }
    };
    const write = (fn) => {
      if (!X.alive()) return;
      try { const p = fn(); if (p && typeof p.catch === "function") p.catch((e) => { if (!X.fail(e)) warn(e); }); }
      catch (e) { if (!X.fail(e)) warn(e); }
    };
    X.set = (o) => write(() => chrome.storage.local.set(o));
    X.remove = (k) => write(() => chrome.storage.local.remove(k));
    X.onChanged = (fn) => {
      if (!X.alive()) return;
      try {
        chrome.storage.onChanged.addListener((...a) => {
          if (X.dead) return;
          try { fn(...a); } catch (e) { if (!X.fail(e)) warn(e); }
        });
      } catch (e) { if (!X.fail(e)) warn(e); }
    };
    X.url = (p) => { if (!X.alive()) return null; try { return chrome.runtime.getURL(p); } catch (e) { X.fail(e); return null; } };
    // Netz: übersehene Kontextfehler nicht rot in die Konsole lassen
    window.addEventListener("unhandledrejection", (ev) => { if (isCtxErr(ev.reason) && !X.alive()) ev.preventDefault(); });
    window.addEventListener("error", (ev) => { if (isCtxErr(ev.error || ev.message) && !X.alive()) ev.preventDefault(); });
    return X;
  })());

  const DEF = {
    enabled: true, paper: false, paperFee: 0.001, paperImpact: false, paperSlippage: 30, paperPrio: 0, paperTip: 0,
    paperDelay: 0, paperStart: 10, paperBuyPresets: [0.1, 0.5, 1, 3], paperSellPresets: [5, 25, 50, 100],
    paperWidget: 100, paperLivePnl: true, paperSound: true, paperVol: 50, paperPos: null, paperMin: false,
    paperSize: null, paperChart: false, paperUnit: "SOL", paperLastBuy: null, paperLastSell: null, paperChartLines: true, theme: "purple",
    paperProfile: 0, paperProfiles: null,     // P1–P3: je 8 Buy- (SOL) und 8 Sell-Presets (%)
    paperPresetsV2: false,                    // v1.9.2: P2/P3 einmalig mit eigenen Standard-Beträgen belegt
    paperTracker: true, paperTrkPos: null, paperTrkBase: 0,  // PnL-Tracker-Karte (Balance + PNL)
    shareName: "", shareSol: true, shareAuto: true, shareBg: "pulse", shareDim: 25,                         // Teilen-Karte: Name unten links, SOL-Beträge zeigen
    paperCalUnit: "SOL"                       // PnL-Kalender: Tageswert in SOL oder %
  };
  const MINW = 260, MAXW = 700, MINH = 200, MAXH = 900, DEFW = 340;
  let cfg = { ...DEF };
  let S = null;            // letzter Zustand vom Hintergrund
  let Q = {};              // Kurse
  let M = {};              // Live-Bewertung offener Positionen (vom Hintergrund)
  const HIST = {};         // Marketcap-Verlauf je Mint (für den Mini-Chart)
  let mint = null, mintUrl = "", mintAt = 0, mintBusy = false;
  let busy = false;
  let host = null, root = null, R = {};   // R = Referenzen auf UI-Elemente
  let modal = null;        // "wallet" | "history" | "settings" | null
  let histTab = "active", histPage = 0;
  let tsSide = "buy";      // Trading Settings: Buy- oder Sell-Seite
  let calY = 0, calM = 0, calSel = null;                  // PnL-Kalender: gezeigter Monat, gewählter Tag (YYYYMMDD)
  let calCache = { sig: "", days: new Map(), demo: 0 };   // Tageswerte aus der History (nur neu bei geänderter History)

  const send = (m) => KX.send(m);   // bei neu geladener Erweiterung: Toast + keine Antwort mehr
  const fmt = (n, d) => (n == null || !isFinite(n) ? "–" : Math.abs(n) >= 100 ? n.toFixed(1) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toFixed(d || 3));
  const sgn = (n) => (n >= 0 ? "+" : "−") + fmt(Math.abs(n));
  const sgnPct = (n) => (n == null || !isFinite(n) ? "–" : (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(Math.abs(n) < 10 ? 1 : 0) + "%");
  const short = (m) => m.slice(0, 4) + "…" + m.slice(-4);
  const fmtMc = (n) => (n == null || !isFinite(n) ? "–" : n >= 1e9 ? "$" + (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? "$" + (n / 1e3).toFixed(1) + "K" : "$" + n.toFixed(0));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function parseMc(s) {
    const m = String(s).trim().replace(/[$,\s]/g, "").match(/^(\d+(?:\.\d+)?)([kmb])?$/i);
    if (!m) return NaN;
    return parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || "").toLowerCase()] || 1);
  }
  const save = (o) => KX.set(o);

  // ---------- Coin erkennen ----------
  // Terminal (trade.padre.gg): Coin nur auf /trade/solana/<CA>, Kurs aus token-stats/token-info (site-terminal.js)
  const KT = globalThis.KairosTerm || { on: false };
  const TERM = !!KT.on;
  const rekeyed = new Set();   // Terminal: Pair-Adressen, für die das Umschlüsseln schon versucht wurde
  async function resolveCurrent() {
    const url = location.href;
    if (url !== mintUrl) { mintUrl = url; mint = null; mintAt = 0; }
    if (TERM) {
      // Terminal: CA aus token-info (die URL enthält nur die Pair-/Pool-Adresse). Andere Chains / Trenches → null.
      mint = KT.coinMint();
      const pair = KT.coinPair();
      // v2.0.0/2.0.1 haben Panel-Käufe unter der Pair-Adresse gespeichert → einmalig auf die CA umschlüsseln
      if (mint && pair && pair !== mint && !rekeyed.has(pair)) {
        rekeyed.add(pair);
        const r = await send({ type: "paperRekey", from: pair, to: mint });
        if (r && r.ok && r.moved) { toast("Paper position moved to the coin's CA", "good"); tick(); }
      }
      return;
    }
    if (mint || mintBusy || Date.now() - mintAt < 6000) return;
    mintBusy = true; mintAt = Date.now();
    try {
      const cands = location.pathname.split("/").filter(Boolean);
      new URLSearchParams(location.search).forEach((v) => cands.push(v));
      const list = cands.filter((x) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x)).slice(0, 4);
      // Ersatz: Token-Link auf der Seite (Solscan o. Ä.) – nur wenn genau EINE Token-Adresse verlinkt ist (sonst Verwechslungsgefahr)
      const linked = new Set();
      for (const a of document.querySelectorAll('a[href*="/token/"]')) {
        const m = (a.getAttribute("href") || "").match(/\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})/);
        if (m) linked.add(m[1]);
      }
      if (linked.size === 1) { const only = [...linked][0]; if (!list.includes(only)) list.push(only); }
      for (const c of list) {
        const r = await send({ type: "resolveMint", addr: c });
        if (r && r.mint && mintUrl === url) { mint = r.mint; break; }
      }
    } finally { mintBusy = false; }
  }

  // ---------- Kurs von der Axiom-Seite (Ersatz, wenn DexScreener kein Pair hat, z. B. LaunchLab) ----------
  // Nur LESEN: Header (MC/Liq), Tab-Titel (Ticker) und – falls offen – die Holders-Tabelle (Pool/Vault/Curve-Zeile).
  let PQ = null;                         // letzter Seitenkurs { mint, symbol, priceSol, liqSol, mcapUsd, liqSrc, … }
  let tickedFor = null;                  // für welchen Mint schon ein Tick zurückkam (Laden vs. "nicht lesbar")
  const suC = { v: 0, at: 0 };
  async function solUsd() {
    if (suC.v && Date.now() - suC.at < 30000) return suC.v;
    const r = await send({ type: "solUsd" });
    if (r && r.ok && r.solUsd > 0) { suC.v = r.solUsd; suC.at = Date.now(); }
    return suC.v;
  }
  const nrm = (t) => (t || "").replace(/[\s ]+/g, " ").trim();
  const cleanSym = (x) => (x && !/^(null|undefined)+$/i.test(String(x)) ? String(x) : "");
  function numKMB(str) {
    const m = String(str).trim().match(/^(\d[\d.,]*)\s?([KMB])?$/i);
    if (!m) return NaN;
    let s = m[1];
    if (s.includes(",") && s.includes(".")) s = s.replace(/,/g, "");
    else if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, "");
    else s = s.replace(",", ".");
    return parseFloat(s) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || "").toLowerCase()] || 1);
  }
  // "$48.5K" → { usd }, "234.2 SOL" → { sol }
  function moneyIn(t) {
    let m = t.match(/\$\s?(\d[\d.,]*)\s?([KMB])?(?![A-Za-z])/i);
    if (m) { const v = numKMB(m[1] + (m[2] || "")); if (v > 0) return { usd: v }; }
    m = t.match(/(\d[\d.,]*)\s?([KMB])?\s*SOL\b/i);
    if (m) { const v = numKMB(m[1] + (m[2] || "")); if (v > 0) return { sol: v }; }
    return null;
  }
  const desc = (el) => el ? `<${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? ' class="' + el.className.slice(0, 60) + '"' : ""}>` : "?";
  // Wert zu einem Label im Header (obere 320 px): "MC $48.5K" in einem Text oder Label + Wert im Nachbar-/Elternknoten
  function headerValue(alts) {
    const re = new RegExp(`^(?:${alts})\\b\\s*:?\\s*(.*)$`, "i");
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const t = nrm(n.nodeValue);
      if (!t || t.length > 30) continue;
      const mm = t.match(re);
      if (!mm) continue;
      const el = n.parentElement;
      if (!el || el.closest("#cr-toast,#cr-chip,#cr-debug")) continue;
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0) || r.top > 320 || r.bottom < 0) continue;
      if (mm[1]) { const v = moneyIn(mm[1]); if (v) return { ...v, el, text: t }; }
      const p = el.parentElement;
      for (const box of [el.nextElementSibling, p && p.nextElementSibling, p, p && p.parentElement, el.previousElementSibling]) {
        if (!box) continue;
        const bt = nrm(box.textContent);
        if (!bt || bt.length > 50) continue;
        const v = moneyIn(bt);
        if (v) return { ...v, el: box, text: bt };
      }
    }
    return null;
  }
  // Ticker aus dem Tab-Titel (z. B. "BWA $48.5K | Axiom"); "null"/"undefined" aus einem halb geladenen Titel zählen nicht
  function pageSymbol() {
    if (TERM) return KT.ticker() || null;   // [data-testid="token-info"]
    const first = nrm(document.title).split(/\s[|·•–—-]\s/)[0] || "";
    const w = first.split(" ").find((x) => /^\$?[A-Za-z][\w.-]{0,15}$/.test(x) && !/^\$?(axiom|null|undefined|nan)$/i.test(x));
    return w ? w.replace(/^\$/, "") : null;
  }
  // Ersatz: Ticker aus den On-Chain-Metadaten (Metaplex / Token-2022), einmal je Mint
  const metaC = {};
  async function metaSymbol(m) {
    if (!m) return null;
    const c = metaC[m];
    if (c && (c.sym || Date.now() - c.at < 30000)) return c.sym;
    metaC[m] = { at: Date.now(), sym: c ? c.sym : null };
    const r = await send({ type: "tokenMeta", mint: m });
    const sym = r && r.ok ? cleanSym(r.symbol) || cleanSym(r.name) || null : null;
    metaC[m] = { at: Date.now(), sym };
    return sym;
  }
  // Fallback-Liquidität: SOL-Wert der Pool/Vault/Curve-Zeile in der Holders-Tabelle (nur wenn der Tab offen ist)
  const POOL_LBL = /^(pump\s*curve|bonding\s*curve|raydium.*|meteora.*|pump\s*swap.*|orca.*|.{0,24}\b(vaults?|pools?|amm|curve)\b.{0,24})$/i;
  const PCT_LEAF = /^\d{1,3}(?:[.,]\d+)?\s?%$/;
  let poolC = { at: 0, url: "", v: null };
  function poolFromHolders() {
    if (poolC.url === location.href && Date.now() - poolC.at < 4000) return poolC.v;
    const leaves = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.children.length > 0) continue;
      const t = nrm(el.textContent);
      if (!t || t.length > 40) continue;
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) continue;
      leaves.push({ t, cy: (r.top + r.bottom) / 2, left: r.left });
    }
    let best = null;
    for (const lb of leaves.filter((l) => POOL_LBL.test(l.t))) {
      const band = leaves.filter((l) => Math.abs(l.cy - lb.cy) <= 12).sort((a, b) => a.left - b.left);
      const pct = band.find((b) => b.left > lb.left && PCT_LEAF.test(b.t));
      if (!pct) continue;   // ohne %-Badge ist es keine Holder-Zeile
      const vals = band.filter((b) => b.left < pct.left - 1 && b.left > lb.left && /^\d[\d.,]*\s?[KMB]?$/i.test(b.t));
      const sol = vals.length ? numKMB(vals[vals.length - 1].t) : NaN;
      if (!(sol > 0)) continue;
      if (!best || sol > best.sol) best = { name: lb.t, sol, pct: parseFloat(pct.t.replace(",", ".")), pump: band.some((b) => /^pump\s*curve$/i.test(b.t)) };
    }
    poolC = { at: Date.now(), url: location.href, v: best };
    return best;
  }
  // Marketcap der Seite: genauer Wert aus dem Chart (chart-lines.js, letzte Kerze), sonst Header / Tab-Titel (gerundet).
  // Kauf UND Live-PnL lesen beide hier → gleiche Quelle, PnL direkt nach dem Kauf = 0.
  let CHARTPX = null, lastHdr = null;
  // Header-MC nur frisch (≤ 3 s) und vom selben Coin an den Chart-Abgleich geben
  const hdrMcFresh = () => (lastHdr && lastHdr.mint === mint && Date.now() - lastHdr.at < 3000 ? lastHdr.usd : null);
  // Eine Marketcap unter 1.000 $ gibt es bei diesen Coins praktisch nicht (Pump-Start ≈ 4–5K) → so ein Wert ist
  // ein anderer Dollar-Betrag von der Seite (Volumen, Preis, Gebühren …) und wird nie als Marketcap genommen.
  const MIN_MC = 1000;
  // Referenz-Marketcap: zuerst der Tab-Titel ("TICKER $21.4K | Axiom" = Marketcap), erst danach die Suche im Header.
  function refMc() {
    if (TERM) {   // [data-testid="token-stats"] "Market cap" (Ersatz: Preis mit Index-Ziffern × Supply)
      const m = KT.marketCap();
      return m && m.value > 0 ? { usd: m.value, el: m.el, text: m.text, src: m.src } : null;   // Terminal-Feld ist eindeutig → auch < $1.000
    }
    const t = moneyIn(document.title || "");
    if (t && t.usd >= MIN_MC) return { usd: t.usd, el: null, text: document.title, src: "tab title" };
    const h = headerValue("mc|market\\s*cap|mkt\\s*cap|mcap");
    if (h && h.usd >= MIN_MC) return { ...h, src: "Header" };
    return null;
  }
  function pageMc() {
    const mc = refMc(), src = mc ? mc.src : "";
    const hdr = mc ? mc.usd : null;
    if (hdr) lastHdr = { mint, usd: hdr, at: Date.now() };
    const c = CHARTPX;
    // Chart-Kurs nur, wenn er zur gerundeten Header-MC passt (±20 %) – ohne Header-Wert nie.
    // Bis 5 s alt wird er weiter benutzt (kein Springen auf den gerundeten Header bei kurzer Lücke).
    if (hdr && c && c.mint === mint && Date.now() - c.at < 5000 && Math.abs(Math.log(c.mc / hdr)) < 0.2)
      return { usd: c.mc, el: null, text: `${c.mc.toFixed(0)} (Header ${hdr || "?"})`, src: c.src };
    return mc ? { ...mc, src } : null;
  }
  // Vor einem Trade: Liefert der Chart gerade Kurse, kurz auf einen ganz frischen warten,
  // damit Einstieg und Live-PnL aus derselben (genauen) Quelle kommen → PnL direkt nach dem Kauf = 0.
  async function freshChartPx(maxMs) {
    const c0 = CHARTPX;
    if (!c0 || c0.mint !== mint || Date.now() - c0.at > 10000) return;   // Chart liefert gerade nichts → Header
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      if (CHARTPX && CHARTPX.mint === mint && CHARTPX.at >= t0) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  let pqLogSig = "";
  async function readPageQuote() {
    if (!mint) return null;
    try {
      const symbol = pageSymbol() || await metaSymbol(mint);
      const mcH = pageMc(), mcSrc = mcH ? mcH.src : "";
      const mcapUsd = mcH ? mcH.usd : null;
      const su = await solUsd();
      const priceSol = mcapUsd && su ? mcapUsd / su / 1e9 : null;      // Supply 1 Mrd.
      let liqSol = null, liqSrc = null, liqDetail = "";
      const lq = TERM ? (() => { const l = KT.liquidity(); return l ? { usd: l.value, el: l.el, text: l.text } : null; })() : headerValue("liq|liquidity");
      if (lq && lq.sol) { liqSol = lq.sol; liqSrc = "Header"; liqDetail = `${desc(lq.el)} "${lq.text}"`; }
      else if (lq && lq.usd && su) { liqSol = lq.usd / 2 / su; liqSrc = "Header"; liqDetail = `${desc(lq.el)} "${lq.text}" (USD/2/SOL)`; }
      else {
        const pl = poolFromHolders();
        if (pl) {
          liqSol = pl.sol;
          if (pl.pump && pl.pct > 0) { const T = pl.pct * 10; liqSol = pl.sol * (T + 279.9) / T; }   // virtuelle Reserve der Pump-Curve
          liqSrc = "holder table"; liqDetail = `"${pl.name}" ${pl.sol} SOL ${pl.pct}%${pl.pump ? " (pump curve, virtual)" : ""}`;
        }
      }
      const pq = { mint, symbol, priceSol, liqSol, mcapUsd, liqSrc };
      const sig = JSON.stringify([mint, symbol, mcapUsd, liqSol && Math.round(liqSol * 100)]);
      if (sig !== pqLogSig) {
        pqLogSig = sig;
        console.log(`[Kairos] Page quote: Ticker=${symbol} · MC=${mcapUsd} USD from ${mcSrc} ${mcH ? desc(mcH.el) + ' "' + mcH.text + '"' : "(not found)"} · SOL=${su} USD → priceSol=${priceSol} · Liq=${liqSol != null ? liqSol.toFixed(2) + " SOL from " + liqSrc + " " + liqDetail : "unknown"}`);
      }
      return pq;
    } catch (e) { console.warn("[Kairos] Seitenkurs", e); return null; }
  }
  // Für die Engine: nur mitschicken, wenn ein Preis berechenbar ist
  async function pageQuoteFor(m) {
    if (!m || m !== mint) return null;
    const pq = await readPageQuote();
    if (pq) PQ = pq;
    if (!(pq && pq.mcapUsd > 0)) return null;
    const out = { mint: pq.mint, symbol: pq.symbol, priceSol: pq.priceSol, liqSol: pq.liqSol, mcapUsd: pq.mcapUsd };
    if (TERM) out.site = "terminal";   // Engine: auf Terminal gelten auch Marketcaps unter $1.000
    return out;
  }
  // Trades: Ausführungsverzögerung hier abwarten und DANACH die Seite lesen → Preis zum Ausführungszeitpunkt, nie aus dem letzten Tick
  async function quoteAtExec(m) {
    if (cfg.paperDelay > 0) { toast(`Executing in ${cfg.paperDelay}s …`); await new Promise((r) => setTimeout(r, Math.min(5, cfg.paperDelay) * 1000)); }
    await freshChartPx(1200);
    return pageQuoteFor(m);
  }

  // ---------- Töne ----------
  let ac = null;
  function beep(kind) {
    if (!cfg.paperSound) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const vol = Math.max(0, Math.min(1, cfg.paperVol / 100)) * 0.25;
      const seq = kind === "buy" ? [660, 880] : kind === "win" ? [660, 880, 1100] : [330, 247];
      seq.forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(ac.destination);
        const t = ac.currentTime + i * 0.11;
        g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        o.start(t); o.stop(t + 0.2);
      });
    } catch (e) { /* kein Ton */ }
  }

  // ---------- UI-Bausteine ----------
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === "class") e.className = v;
      else if (k === "on") for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
      else if (k === "text") e.textContent = v;
      else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null) e.append(kid.nodeType ? kid : document.createTextNode(kid));
    return e;
  }
  const SVGNS = "http://www.w3.org/2000/svg";
  function s(tag, attrs, text) {
    const e = document.createElementNS(SVGNS, tag);
    let style = "";
    for (const [k, v] of Object.entries(attrs || {})) {
      // Theme-Farben (var(--p-…)) gehen nur über CSS, nicht als SVG-Attribut
      if ((k === "fill" || k === "stroke") && String(v).startsWith("var(")) style += `${k}:${v};`;
      else e.setAttribute(k, String(v));
    }
    if (style) e.setAttribute("style", style);
    if (text != null) e.textContent = text;
    return e;
  }

  // Farben kommen aus themes.js als --p-* auf dem Shadow-Host (Fallback: Lila)
  const CSS = `
  :host{all:initial}
  [hidden]{display:none!important}
  *{box-sizing:border-box;font-family:Inter,system-ui,Segoe UI,sans-serif}
  .w{position:fixed;width:${DEFW}px;background:var(--p-bg,#0b0912);color:var(--p-tx,#e9e4f7);border:1px solid var(--p-ln2,#35295a);border-radius:12px;
     box-shadow:0 10px 40px var(--p-shadow,rgba(0,0,0,.6));font-size:12px;z-index:2147483646;user-select:none;display:flex;flex-direction:column;overflow:hidden}
  .head{flex:none;display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--p-ln,#231c3a);cursor:move;background:var(--p-bg2,#120e1f)}
  .head b{letter-spacing:.12em;color:var(--p-ac2,#a78bfa);font-size:11px}
  .grip{color:var(--p-mu,#8d80b8)}
  .sp{flex:1}
  .scroll{flex:1 1 auto;min-height:0;overflow:auto}
  button{cursor:pointer;border:0;color:inherit;font:inherit}
  .pill{background:var(--p-btn,#1b1430);border:1px solid var(--p-ln2,#35295a);border-radius:99px;padding:3px 10px;color:var(--p-tx,#e9e4f7);font-weight:600}
  .pill:hover{border-color:var(--p-ac,#8b5cf6)}
  .ib{background:transparent;color:var(--p-mu,#8d80b8);font-size:14px;padding:2px 5px;border-radius:6px}
  .ib:hover{background:var(--p-btn,#1b1430);color:var(--p-tx,#fff)}
  .body{padding:10px;display:flex;flex-direction:column;gap:9px}
  .min .scroll{display:none}
  .lbl{font-weight:700;letter-spacing:.1em;font-size:10px;color:var(--p-mu,#8d80b8)}
  .lbl.b{color:var(--p-buy,#34d399)}.lbl.s{color:var(--p-sell,#f87171)}
  .sec{display:flex;flex-direction:column;gap:5px}
  .box{background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);border-radius:10px;overflow:hidden}
  .boxh{display:flex;justify-content:space-between;color:var(--p-mu,#8d80b8);font-size:10px;padding:6px 9px;border-bottom:1px solid var(--p-ln,#231c3a)}
  .boxh .unit{font-weight:700;color:var(--p-tx,#e9e4f7)}
  .cells{display:flex;align-items:stretch}
  .cells .cell{flex:1;min-width:0;padding:8px 0;text-align:center;font-weight:700;font-size:12px;background:transparent;border:0;border-right:1px solid var(--p-ln,#231c3a);border-radius:0}
  .cells .cell.b{color:var(--p-buy,#34d399)}.cells .cell.b:hover{background:var(--p-buyBg,#0f2a22)}
  .cells .cell.s{color:var(--p-sell,#f87171)}.cells .cell.s:hover{background:var(--p-sellBg,#2e1218)}
  .cells .cell.last{box-shadow:inset 0 -2px 0 currentColor}
  .cells input.cell{width:100%;color:var(--p-tx,#fff);background:var(--p-inp,#0b0912);outline:none;user-select:text;padding:7px 2px}
  .cells input.cell:focus{background:var(--p-sel,#2b1c55)}
  .pen{flex:none;width:30px;background:transparent;color:var(--p-mu,#8d80b8);font-size:13px}
  .pen:hover,.pen.on{color:var(--p-tx,#fff);background:var(--p-btn,#1b1430)}
  input[type=number],input[type=text]{background:var(--p-inp,#0b0912);border:1px solid var(--p-ln2,#35295a);color:var(--p-tx,#fff);border-radius:7px;padding:6px 7px;font-size:12px;outline:none;user-select:text}
  input:focus{border-color:var(--p-ac,#8b5cf6)}
  .row{display:flex;gap:6px;align-items:center}
  .row input{flex:1;min-width:0}
  .go{padding:6px 12px;border-radius:7px;font-weight:700}
  .go.b{background:var(--p-buy,#34d399);color:var(--p-buyInk,#04140e)}
  .chips{display:flex;gap:4px;align-items:center}
  .chip{flex:1 1 0;min-width:0;display:flex;align-items:center;gap:3px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);border-radius:7px;padding:2px 5px;color:var(--p-mu,#8d80b8);font-size:10px}
  .chip i{font-style:normal;flex:none;font-size:11px}
  .chip input{flex:1;min-width:0;width:100%;padding:2px 0;border:0;background:transparent;font-size:11px;font-weight:600}
  .chip input::-webkit-inner-spin-button,.chip input::-webkit-outer-spin-button,.cells input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
  .chip.ro{color:var(--p-mu,#8d80b8)}.chip.ro b{font-size:11px;color:var(--p-tx,#e9e4f7);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .lnk{flex:none;background:transparent;color:var(--p-ac2,#a78bfa);font-weight:700;font-size:10px;letter-spacing:.06em;padding:3px 2px;text-decoration:underline;text-underline-offset:2px}
  .lnk:hover{color:var(--p-tx,#fff)}.lnk[disabled]{opacity:.35;cursor:default;text-decoration:none}
  .orow{display:flex;justify-content:space-between;align-items:center}
  .seg{display:flex;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);border-radius:7px;overflow:hidden}
  .seg button{background:transparent;padding:3px 10px;font-size:10px;font-weight:700;color:var(--p-mu,#8d80b8)}
  .seg button.on{background:var(--p-sel,#2b1c55);color:var(--p-tx,#fff)}
  .stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);border-radius:10px}
  .stats>div{padding:6px 8px;min-width:0;border-right:1px solid var(--p-ln,#231c3a)}.stats>div:last-child{border-right:0}
  .stats small{display:block;font-size:9px;letter-spacing:.08em;color:var(--p-mu,#8d80b8);margin-bottom:2px}
  .stats b{display:block;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .pnl{border:1px solid var(--p-ln2,#35295a);border-radius:10px;padding:8px 10px;background:var(--p-bg2,#120e1f);display:flex;flex-direction:column;gap:2px}
  .pnl.up{border-color:var(--p-buy,#34d399);background:var(--p-buyBg,#0f2a22)}
  .pnl.dn{border-color:var(--p-sell,#f87171);background:var(--p-sellBg,#2e1218)}
  .pnl .pt{font-size:9px;letter-spacing:.1em;color:var(--p-mu,#8d80b8);font-weight:700}
  .pnl .pv{font-size:20px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .pnl .pv small{font-size:12px;font-weight:700;margin-left:4px}
  .pnl.up .pv{color:var(--p-buy,#34d399)}.pnl.dn .pv{color:var(--p-sell,#f87171)}
  .pnl .pf,.pnl .ps{font-size:10px;color:var(--p-mu,#8d80b8);display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap}
  .info{color:var(--p-mu,#8d80b8);font-size:11px;line-height:1.4}
  .g{color:var(--p-buy,#34d399)}.r{color:var(--p-sell,#f87171)}
  .acc{background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);border-radius:10px}
  .acch{width:100%;background:transparent;text-align:left;padding:8px 9px;color:var(--p-tx,#e9e4f7);font-weight:700;letter-spacing:.06em;font-size:10px;display:flex;justify-content:space-between;align-items:center}
  .acch .ar{color:var(--p-mu,#8d80b8);font-size:13px;transition:transform .12s}
  .acc.open .acch .ar{transform:rotate(90deg)}
  .accb{padding:0 8px 8px;display:flex;flex-direction:column;gap:6px}
  .lb{font-size:10px;color:var(--p-mu,#8d80b8)}
  .chart svg{display:block;width:100%;height:120px}
  .chart text{font-size:9px;font-family:Inter,system-ui,sans-serif}
  .ol{display:flex;justify-content:space-between;align-items:center;gap:6px;padding:4px 0;border-top:1px solid var(--p-ln,#1d1733)}
  .ol button{background:var(--p-btn,#1b1430);border:1px solid var(--p-ln2,#35295a);border-radius:6px;padding:2px 8px;font-size:11px}
  .rz{position:absolute;z-index:3}
  .rz.n,.rz.s{left:8px;right:8px;height:6px;cursor:ns-resize}.rz.n{top:0}.rz.s{bottom:0}
  .rz.e,.rz.w{top:8px;bottom:8px;width:6px;cursor:ew-resize}.rz.e{right:0}.rz.w{left:0}
  .rz.ne,.rz.nw,.rz.se,.rz.sw{width:12px;height:12px}
  .rz.ne{top:0;right:0;cursor:nesw-resize}.rz.sw{bottom:0;left:0;cursor:nesw-resize}
  .rz.nw{top:0;left:0;cursor:nwse-resize}.rz.se{bottom:0;right:0;cursor:nwse-resize}
  .rz.se::after{content:"";position:absolute;right:3px;bottom:3px;width:6px;height:6px;border-right:2px solid var(--p-ln2,#35295a);border-bottom:2px solid var(--p-ln2,#35295a)}
  .modal{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:2147483647}
  .mc{width:min(420px,92vw);max-height:88vh;overflow:auto;background:var(--p-bg,#0b0912);border:1px solid var(--p-ln2,#35295a);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px;user-select:none;color:var(--p-tx,#e9e4f7);font-size:12px}
  .mc h3{margin:0;font-size:15px;display:flex;justify-content:space-between;align-items:center}
  .kv{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .kv div{background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);border-radius:10px;padding:8px}
  .kv small{display:block;color:var(--p-mu,#8d80b8);font-size:10px;margin-bottom:3px}
  .kv b{font-size:15px}
  .tabs{display:flex;gap:6px}
  .tabs button{flex:1;padding:6px;border-radius:8px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);color:var(--p-mu,#9d8fc7);font-weight:600}
  .tabs button.on{background:var(--p-sel,#2b1c55);border-color:var(--p-ac,#8b5cf6);color:var(--p-tx,#fff)}
  .tr{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-top:1px solid var(--p-ln,#1d1733)}
  .tr small{color:var(--p-mu,#8d80b8)}
  .pg{display:flex;justify-content:center;gap:10px;align-items:center}
  .btn{padding:8px 12px;border-radius:8px;background:var(--p-acb,#6d28d9);color:var(--p-onac,#fff);font-weight:700}
  .btn:hover{background:var(--p-ach,#7c3aed)}
  .btn.sec{background:var(--p-btn,#1b1430);border:1px solid var(--p-ln2,#35295a);color:var(--p-tx,#e9e4f7);font-weight:600}
  .btn.red{background:#7f1d1d;color:#fff}
  .set{display:flex;justify-content:space-between;align-items:center;gap:10px}
  .set input[type=range]{width:150px;accent-color:var(--p-ac,#8b5cf6)}
  /* ---- Layout im Stil des Axiom-Sofortkauf-Fensters, Farben aus dem Kairos-Thema ---- */
  .head{padding:7px 8px 7px 10px}
  .ptabs{display:flex;align-items:center;gap:2px;margin-left:4px}
  .ptabs .pt{background:transparent;padding:2px 7px;border-radius:6px;font-weight:700;font-size:12px;color:var(--p-mu,#8d80b8)}
  .ptabs .pt:hover{color:var(--p-tx,#fff)}
  .ptabs .pt.on{color:var(--p-tx,#fff);background:var(--p-btn,#1b1430)}
  .ib.on{color:var(--p-tx,#fff);background:var(--p-sel,#2b1c55)}
  .body{padding:10px 10px 8px;gap:8px}
  .sh{display:flex;align-items:center;gap:6px;min-width:0}
  .st{font-size:13px;font-weight:600;color:var(--p-tx,#e9e4f7)}
  .tag{font-size:10px;font-weight:700;padding:2px 7px;border-radius:99px;background:var(--p-btn,#1b1430);border:1px solid var(--p-ln2,#35295a);color:var(--p-tx,#e9e4f7)}
  .balb{background:transparent;font-weight:700;font-size:12px;color:var(--p-tx,#e9e4f7);padding:2px 4px;border-radius:6px;white-space:nowrap}
  .balb:hover{background:var(--p-btn,#1b1430)}
  .pinfo{font-size:11px;color:var(--p-mu,#8d80b8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;text-align:right}
  .grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
  .pb{min-width:0;padding:7px 0;border-radius:99px;text-align:center;font-weight:600;font-size:12.5px;background:transparent;border:1px solid}
  .pb.b{color:var(--p-buy,#34d399);border-color:var(--p-buy,#34d399)}
  .pb.s{color:var(--p-sell,#f87171);border-color:var(--p-sell,#f87171)}
  button.pb.b:hover,button.pb.b.last{background:var(--p-buyBg,#0f2a22)}
  button.pb.s:hover,button.pb.s.last{background:var(--p-sellBg,#2e1218)}
  input.pb{width:100%;color:var(--p-tx,#fff);background:var(--p-inp,#0b0912);outline:none;user-select:text;font-size:12px}
  input.pb:focus{background:var(--p-sel,#2b1c55)}
  input.pb::-webkit-inner-spin-button,input.pb::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
  .chips{gap:2px}
  .chip{background:transparent;border:0;padding:2px 3px}
  .chip input{font-size:11px}
  .lnk.s{color:var(--p-sell,#f87171);text-decoration:none;font-size:11px;letter-spacing:0}
  .lnk.s:hover{text-decoration:underline}
  .hr{height:1px;background:var(--p-ln,#231c3a);margin:2px 0}
  .note{font-size:10px;color:var(--p-mu,#8d80b8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .warn{font-size:10px;color:var(--p-sell,#f87171);display:flex;flex-direction:column;gap:2px}
  .bar{flex:none;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1.7fr);border-top:1px solid var(--p-ln,#231c3a);background:var(--p-bg2,#120e1f);cursor:pointer}
  .bar>div{padding:7px 4px;text-align:center;min-width:0;border-right:1px solid var(--p-ln,#231c3a)}
  .bar>div:last-child{border-right:0}
  .bar b{display:block;font-size:11.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .bar:hover{background:var(--p-btn,#1b1430)}
  /* ---- Trade History (modern) ---- */
  .mc.hx{width:min(400px,92vw);gap:10px;padding:16px 16px 14px;border-radius:16px}
  .mc.hx h3{font-size:16px;font-weight:700}
  .mc.hx h3 .ib{width:28px;height:28px;border-radius:99px;font-size:12px;display:inline-flex;align-items:center;justify-content:center;background:var(--p-btn,#1b1430)}
  .hx-hero{border-radius:14px;padding:14px;border:1px solid var(--p-ln,#231c3a);background:linear-gradient(135deg,var(--p-bg2,#120e1f),var(--p-bg,#0b0912));display:flex;flex-direction:column;gap:4px}
  .hx-hero.up{border-color:color-mix(in srgb,var(--p-buy,#34d399) 45%,transparent);background:linear-gradient(135deg,var(--p-buyBg,#0f2a22),var(--p-bg,#0b0912))}
  .hx-hero.dn{border-color:color-mix(in srgb,var(--p-sell,#f87171) 45%,transparent);background:linear-gradient(135deg,var(--p-sellBg,#2e1218),var(--p-bg,#0b0912))}
  .hx-hero small,.hx-stats small{color:var(--p-mu,#8d80b8);font-size:10.5px}
  .hx-big{font-size:26px;font-weight:800;letter-spacing:-.02em;line-height:1.1}
  .hx-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
  .hx-stats>div{background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);border-radius:12px;padding:9px 10px;display:flex;flex-direction:column;gap:3px;min-width:0}
  .hx-stats b{font-size:16px}
  .hx-bar{height:4px;border-radius:99px;background:var(--p-ln,#231c3a);overflow:hidden;margin-top:2px}
  .hx-bar i{display:block;height:100%;border-radius:99px;background:var(--p-buy,#34d399)}
  .hx-seg{display:flex;padding:3px;gap:3px;border-radius:12px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a)}
  .hx-seg button{flex:1;padding:7px;border-radius:9px;background:transparent;color:var(--p-mu,#8d80b8);font-weight:600;display:flex;align-items:center;justify-content:center;gap:6px}
  .hx-seg button.on{background:var(--p-sel,#2b1c55);color:var(--p-tx,#fff);box-shadow:0 1px 4px rgba(0,0,0,.35)}
  .hx-n{font-size:10px;padding:1px 6px;border-radius:99px;background:var(--p-btn,#1b1430);color:var(--p-tx,#e9e4f7)}
  .hx-list{display:flex;flex-direction:column;gap:6px}
  .hx-row{display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:12px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);transition:border-color .12s}
  .hx-row:hover{border-color:var(--p-ln2,#35295a)}
  .hx-av{flex:none;width:32px;height:32px;border-radius:99px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;background:var(--p-sel,#2b1c55);color:var(--p-ac2,#a78bfa)}
  .hx-mid{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
  .hx-mid small{color:var(--p-mu,#8d80b8);font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .hx-t{display:flex;align-items:center;gap:6px;min-width:0}
  .hx-t b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .hx-ca{flex:none;font-size:10px;padding:1px 6px;border-radius:6px;background:var(--p-btn,#1b1430);color:var(--p-mu,#8d80b8)}
  .hx-ca:hover{color:var(--p-tx,#fff)}
  .hx-r{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:3px}
  .hx-r b{font-size:12.5px;white-space:nowrap}
  .hx-pct{font-size:10px;font-weight:700;padding:1px 6px;border-radius:99px;background:var(--p-btn,#1b1430)}
  .hx-pct.g{background:var(--p-buyBg,#0f2a22)}.hx-pct.r{background:var(--p-sellBg,#2e1218)}
  .hx-del{flex:none;width:24px;height:24px;border-radius:99px;background:transparent;color:var(--p-mu,#8d80b8);font-size:11px}
  .hx-del:hover{background:var(--p-sellBg,#2e1218);color:var(--p-sell,#f87171)}
  .hx-sh{flex:none;width:24px;height:24px;border-radius:99px;background:transparent;color:var(--p-mu,#8d80b8);font-size:12px}
  .hx-sh:hover{background:var(--p-btn,#1b1430);color:var(--p-ac,#8b5cf6)}
  .shb{flex:none;display:block;margin:6px 10px;padding:8px 10px;border-radius:9px;background:var(--p-ac,#8b5cf6);color:#fff;font-size:12.5px;font-weight:800;letter-spacing:.3px;cursor:pointer;box-shadow:0 0 14px var(--p-ac,#8b5cf6)}
  .shb:hover{filter:brightness(1.15)}
  .shb.g{background:var(--p-buy,#34d399);color:#0a0712;box-shadow:0 0 14px var(--p-buy,#34d399)}
  .shb.r{background:var(--p-sell,#f87171);color:#0a0712;box-shadow:0 0 14px var(--p-sell,#f87171)}
  .shb[hidden]{display:none}
  .shc{width:100%;height:auto;border-radius:10px;display:block;border:1px solid var(--p-bd,#2a2140)}
  .shr{display:flex;gap:8px;align-items:center;margin-top:8px}
  .shr input[type=text]{flex:1;min-width:0;background:var(--p-btn,#1b1430);border:1px solid var(--p-bd,#2a2140);color:var(--p-tx,#fff);border-radius:8px;padding:6px 8px;font-size:12px}
  .shr .btn{flex:1}
  .shr[hidden]{display:none}
  .shr input[type=range]{flex:1;min-width:60px}
  .shr .btn.sec{flex:none;padding:6px 10px}
  .shl{font-size:11px;font-weight:700;letter-spacing:.4px;text-transform:uppercase;color:var(--p-mu,#8d80b8);margin-bottom:-6px}
  .shg{display:flex;flex-wrap:wrap;gap:6px}
  .shg button{padding:5px 11px;border-radius:99px;background:var(--p-btn,#1b1430);border:1px solid var(--p-ln2,#35295a);color:var(--p-tx,#e9e4f7);font-size:11.5px;font-weight:600;cursor:pointer}
  .shg button:hover{border-color:var(--p-ac,#8b5cf6)}
  .shg button.on{background:var(--p-ac,#8b5cf6);border-color:var(--p-ac,#8b5cf6);color:#fff}
  .mc.wide{width:min(580px,94vw)}
  .hx-empty{display:flex;flex-direction:column;align-items:center;gap:6px;padding:18px 0;color:var(--p-mu,#8d80b8);font-size:11.5px}
  .hx-ei{width:38px;height:38px;border-radius:99px;display:flex;align-items:center;justify-content:center;font-size:18px;background:var(--p-bg2,#120e1f);border:1px dashed var(--p-ln2,#35295a)}
  .hx-pg{display:flex;justify-content:center;align-items:center;gap:12px;color:var(--p-mu,#8d80b8);font-size:11px}
  .hx-pg button{width:28px;height:28px;border-radius:99px;background:var(--p-btn,#1b1430);color:var(--p-tx,#e9e4f7)}
  .hx-pg button[disabled]{opacity:.35;cursor:default}
  .hx-clear{padding:8px;border-radius:10px;background:transparent;border:1px solid var(--p-ln,#231c3a);color:var(--p-mu,#8d80b8);font-weight:600}
  .hx-clear:hover{border-color:var(--p-sell,#f87171);color:var(--p-sell,#f87171);background:var(--p-sellBg,#2e1218)}
  /* ---- PnL-Kalender ---- */
  .ib .cal-i{display:block}
  .mc.cal{width:min(540px,94vw)}
  .cal-nav{display:flex;align-items:center;gap:8px}
  .cal-nav>b{flex:1;text-align:center;font-size:14px}
  .cal-nav>button{flex:none;width:28px;height:28px;border-radius:99px;background:var(--p-btn,#1b1430);color:var(--p-tx,#e9e4f7);font-size:15px}
  .cal-nav>button[disabled]{opacity:.35;cursor:default}
  .cal-u{display:flex;padding:2px;gap:2px;border-radius:99px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a)}
  .cal-u button{padding:3px 9px;border-radius:99px;background:transparent;color:var(--p-mu,#8d80b8);font-size:10.5px;font-weight:700}
  .cal-u button.on{background:var(--p-sel,#2b1c55);color:var(--p-tx,#fff)}
  .cal-st{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
  .cal-st>div{background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);border-radius:10px;padding:7px 8px;display:flex;flex-direction:column;gap:2px;min-width:0}
  .cal-st small{color:var(--p-mu,#8d80b8);font-size:10px}
  .cal-st b{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cal-st i{font-style:normal;color:var(--p-mu,#8d80b8);font-size:9.5px;min-height:11px}
  .cal-g{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
  .cal-wd{text-align:center;color:var(--p-mu,#8d80b8);font-size:10px;font-weight:700}
  .cal-d{position:relative;min-height:50px;min-width:0;border-radius:9px;padding:4px 2px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;color:var(--p-tx,#e9e4f7);overflow:hidden}
  .cal-d.x{visibility:hidden}
  .cal-d.e{opacity:.5}.cal-d.f{opacity:.25}
  .cal-d .n{position:absolute;top:3px;left:5px;font-size:9.5px;font-weight:600;color:var(--p-mu,#8d80b8)}
  .cal-d b{font-size:12px;font-weight:800;margin-top:7px;white-space:nowrap}
  .cal-d small{font-size:9px;opacity:.8;white-space:nowrap}
  .cal-d.t{box-shadow:0 0 0 1px var(--p-ac2,#a78bfa)}
  .cal-d.t .n{color:var(--p-tx,#fff)}
  .cal-d.s{outline:2px solid var(--p-ac,#8b5cf6);outline-offset:1px}
  button.cal-d:hover{filter:brightness(1.15)}
  .cal-day{display:flex;flex-direction:column;gap:6px}
  .cal-dh{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11.5px;color:var(--p-mu,#8d80b8)}
  .cal-dh>b{color:var(--p-tx,#e9e4f7)}
  .cal-day .hx-list{max-height:230px;overflow:auto}
  .cal-row{cursor:pointer}
  .cal-row:hover .hx-t b{color:var(--p-ac2,#a78bfa)}
  .cal-demo{font-size:10.5px;color:var(--p-mu,#8d80b8);text-align:center;padding:5px;border:1px dashed var(--p-ln2,#35295a);border-radius:8px}
  /* ---- Wallet (gleicher Stil) ---- */
  .hx-stats b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .wx-sub{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;margin-top:2px}
  .wx-sub small{font-weight:400}
  .wx-dep{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:14px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a)}
  .wx-dep>small{color:var(--p-mu,#8d80b8);font-size:10.5px}
  .wx-field{display:flex;align-items:center;gap:2px;padding:0 10px;border-radius:10px;background:var(--p-inp,#0b0912);border:1px solid var(--p-ln2,#35295a)}
  .wx-field:focus-within{border-color:var(--p-ac,#8b5cf6)}
  .wx-field .sol{font-size:15px}
  input.wx-in{flex:1;min-width:0;border:0;background:transparent;padding:10px 0;font-size:15px;font-weight:700}
  input.wx-in::-webkit-inner-spin-button,input.wx-in::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
  .wx-unit{color:var(--p-mu,#8d80b8);font-size:11px;font-weight:700}
  .wx-chips{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
  .wx-chips button{padding:6px 0;border-radius:99px;background:var(--p-btn,#1b1430);border:1px solid var(--p-ln2,#35295a);font-weight:700;font-size:12px}
  .wx-chips button:hover{border-color:var(--p-ac,#8b5cf6);color:var(--p-tx,#fff)}
  .wx-go{padding:9px;border-radius:10px;background:var(--p-acb,#6d28d9);color:var(--p-onac,#fff);font-weight:700}
  .wx-go:hover{background:var(--p-ach,#7c3aed)}
  .wx-link{display:flex;align-items:center;gap:8px;padding:11px 12px;border-radius:12px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a);font-weight:600;text-align:left}
  .wx-link:hover{border-color:var(--p-ln2,#35295a)}
  .wx-link small{flex:1;color:var(--p-mu,#8d80b8);font-weight:400;font-size:10.5px}
  .wx-ar{color:var(--p-mu,#8d80b8);font-size:16px}
  .sol{display:inline-block;width:1em;height:.84em;vertical-align:-.04em;margin-right:.3em;flex:none}
  /* ---- Trading Settings (Preset 1–3, Slippage & Fees) ---- */
  .ptabs .pt.on::after{content:"";display:inline-block;width:5px;height:5px;margin-left:4px;border-radius:99px;background:var(--p-buy,#34d399);vertical-align:middle}
  .chips.off .chip:not(.ro){opacity:.4}
  .ts-pre,.ts-side{display:flex;gap:4px;padding:4px;border-radius:12px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a)}
  .ts-pre button,.ts-side button{flex:1;padding:8px 0;border-radius:9px;background:transparent;color:var(--p-mu,#8d80b8);font-weight:700;font-size:12px}
  .ts-pre button{letter-spacing:.03em}
  .ts-pre button.on{background:var(--p-sel,#2b1c55);color:var(--p-tx,#fff)}
  .ts-side button.b.on{background:var(--p-buyBg,#0f2a22);color:var(--p-buy,#34d399)}
  .ts-side button.s.on{background:var(--p-sellBg,#2e1218);color:var(--p-sell,#f87171)}
  .ts-mode{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:12px;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln,#231c3a)}
  .ts-mode>div{flex:1;display:flex;flex-direction:column;gap:3px}
  .ts-mode small{color:var(--p-mu,#8d80b8);font-size:10.5px}
  .ts-sw{flex:none;position:relative;width:40px;height:22px;padding:0;border-radius:99px;background:var(--p-btn,#1b1430);border:1px solid var(--p-ln2,#35295a)}
  .ts-sw i{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:99px;background:var(--p-mu,#8d80b8);transition:left .15s}
  .ts-sw.on{background:var(--p-buyBg,#0f2a22);border-color:var(--p-buy,#34d399)}
  .ts-sw.on i{left:20px;background:var(--p-buy,#34d399)}
  .ts-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
  .ts-row.off{opacity:.45}
  .ts-f{display:flex;flex-direction:column;border-radius:10px;overflow:hidden;background:var(--p-bg2,#120e1f);border:1px solid var(--p-ln2,#35295a)}
  .ts-f:focus-within{border-color:var(--p-ac,#8b5cf6)}
  .ts-v{display:flex;align-items:center;gap:3px;padding:8px 8px}
  .ts-v input{flex:1;width:100%;min-width:0;border:0;background:transparent;text-align:center;font-size:15px;font-weight:700}
  .ts-v input::-webkit-inner-spin-button,.ts-v input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
  .ts-v span{color:var(--p-mu,#8d80b8);font-weight:700}
  .ts-f small{text-align:center;padding:5px 0;border-top:1px solid var(--p-ln,#231c3a);color:var(--p-mu,#8d80b8);font-size:10px;letter-spacing:.06em}
  /* ---- PnL-Tracker (eigene Karte: Balance + PNL) ---- */
  .trk{position:fixed;z-index:2147483645;display:flex;gap:30px;padding:14px 22px 12px 18px;border-radius:12px;cursor:grab;user-select:none;
    font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff;border:1px solid rgba(255,255,255,.08);
    background:radial-gradient(120% 140% at 72% 40%,color-mix(in srgb,var(--p-ac,#8b5cf6) 30%,transparent),transparent 60%),
      repeating-linear-gradient(115deg,transparent 0 22px,rgba(255,255,255,.025) 22px 23px),
      linear-gradient(160deg,#141018,#060508 70%);box-shadow:0 10px 32px rgba(0,0,0,.55)}
  .trk[hidden]{display:none!important}
  .trk.drag{cursor:grabbing}
  .tk{display:flex;flex-direction:column;gap:2px}
  .tk b{display:flex;align-items:center;font-size:28px;font-weight:700;letter-spacing:-.02em;line-height:1.1;white-space:nowrap;color:#fff}
  .tk b.g{color:var(--p-buy,#34d399)}.tk b.r{color:var(--p-sell,#f87171)}
  .tk b .sol{margin-right:.28em}
  .tk small{font-size:13px;color:rgba(255,255,255,.45)}
  .tkb{position:absolute;top:4px;right:5px;display:flex;gap:2px;opacity:0;transition:opacity .12s}
  .trk:hover .tkb{opacity:1}
  .tkb button{width:18px;height:18px;padding:0;border-radius:99px;background:rgba(255,255,255,.08);color:rgba(255,255,255,.7);font-size:10px;line-height:18px;cursor:pointer}
  .tkb button:hover{background:rgba(255,255,255,.18);color:#fff}
  .toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);background:var(--p-bg2,#120e1f);border:1px solid var(--p-ac,#8b5cf6);color:var(--p-tx,#fff);padding:9px 14px;border-radius:10px;font-size:12px;z-index:2147483647;max-width:80vw;box-shadow:0 8px 30px var(--p-shadow,rgba(0,0,0,.6));opacity:0;pointer-events:none;transition:opacity .15s}
  .toast.show{opacity:1}.toast.warn{border-color:var(--p-sell,#f87171)}.toast.good{border-color:var(--p-buy,#34d399)}
  `;

  let toastT = null;
  function toast(text, kind) {
    if (!root) return;
    R.toast.textContent = text; R.toast.className = "toast show " + (kind || "");
    clearTimeout(toastT); toastT = setTimeout(() => R.toast.classList.remove("show"), 3200);
  }

  // Tasten/Mausereignisse nicht an Axiom durchlassen (Shift+Taste-Kürzel, Eingabefelder)
  function shield(el) {
    for (const ev of ["keydown", "keyup", "keypress", "mousedown", "mouseup", "click", "wheel", "pointerdown", "contextmenu", "dblclick"]) {
      el.addEventListener(ev, (e) => e.stopPropagation());
    }
  }

  function applyTheme() {
    if (host && globalThis.PulsarThemes) globalThis.PulsarThemes.apply(host, cfg.theme);
  }

  function build() {
    host = document.createElement("div");
    host.id = "pulsar-paper-host";
    root = host.attachShadow({ mode: "closed" });
    root.append(h("style", { text: CSS }));
    applyTheme();

    const w = h("div", { class: "w" });
    R.w = w;
    R.bal = h("button", { class: "balb", title: "Wallet & Trades", on: { click: () => openModal("wallet") } }, "–");
    R.min = h("button", { class: "ib", title: "Collapse", on: { click: () => { cfg.paperMin = !cfg.paperMin; save({ paperMin: cfg.paperMin }); layout(); } } }, "–");
    const gear = h("button", { class: "ib", title: "Settings", on: { click: () => openModal("settings") } }, "⚙");
    // Profile P1–P3 (eigene Presets je Profil) + Stift zum Bearbeiten
    // P1/P2/P3: Klick auf ein anderes Preset wechselt, Klick auf das aktive öffnet die Trading Settings
    R.profs = [0, 1, 2].map((i) => h("button", { class: "pt", on: { click: () => (i === profIdx() ? openModal("trading") : setProfile(i)) } }, "P" + (i + 1)));
    R.pen = h("button", { class: "ib", title: "Edit presets of the active profile", on: { click: () => toggleEdit() } }, "✎");
    // PnL-Kalender (kleines Kalender-Icon neben dem Zahnrad)
    const calIco = s("svg", { viewBox: "0 0 16 16", width: "13", height: "13", fill: "none", stroke: "currentColor", "stroke-width": "1.5", class: "cal-i" });
    calIco.append(s("rect", { x: "2", y: "3", width: "12", height: "11", rx: "2" }), s("path", { d: "M2 6.5h12M5.5 1.5v3M10.5 1.5v3", "stroke-linecap": "round" }));
    const calBtn = h("button", { class: "ib", title: "PnL Calendar", on: { click: openCal } }, calIco);
    const head = h("div", { class: "head" }, h("b", {}, "PAPER"), h("span", { class: "grip", title: "Verschieben" }, "⠿"),
      h("div", { class: "ptabs" }, ...R.profs, R.pen), h("span", { class: "sp" }), calBtn, gear, R.min);

    // Zuklappbarer Bereich mit Pfeil rechts
    const acc = (title, body, onToggle) => {
      const box = h("div", { class: "acc" + (body.hidden ? "" : " open") });
      box.append(h("button", { class: "acch", on: { click: () => {
        body.hidden = !body.hidden; box.classList.toggle("open", !body.hidden); if (onToggle) onToggle(!body.hidden);
      } } }, h("span", {}, title), h("span", { class: "ar" }, "›")), body);
      return box;
    };

    // Chip-Zeile (Slippage / Prio / Tip editierbar, 4. Chip = geschätzter Preis-Einfluss, nur Anzeige)
    R.chipIn = {}; R.chipRows = [];
    const chipRow = (side, tail) => {
      const chip = (icon, f, step, title) => {
        const i = h("input", { type: "number", step, min: "0", title });
        i.addEventListener("change", () => { const v = parseFloat(i.value); if (v >= 0) setFx((fx) => { fx[side][f] = v; }); else syncChips(); });
        (R.chipIn[side + "." + f] = R.chipIn[side + "." + f] || []).push(i);
        return h("label", { class: "chip", title }, h("i", {}, icon), i);
      };
      const imp = h("b", {}, "–");
      const impChip = h("span", { class: "chip ro", title: "Estimated price impact" }, h("i", {}, "↯"), imp);
      R["imp_" + side] = { v: imp, chip: impChip };
      const row = h("div", { class: "chips" },
        chip("⇅", "slip", "1", "Slippage %"), chip("⛽", "prio", "0.0001", "Priority (SOL)"), chip("◈", "tip", "0.0001", "Bribe (SOL)"), impChip, tail || null);
      R.chipRows.push(row);
      return row;
    };

    // BUY: "Buy · SOL" links, Guthaben rechts, 2 × 4 Pillen, Einstellungszeile
    R.buyPre = h("div", { class: "grid" });
    const buy = h("div", { class: "sec" },
      h("div", { class: "sh" }, h("span", { class: "st b" }, "Buy"), h("span", { class: "tag" }, "SOL"), h("span", { class: "sp" }), R.bal),
      R.buyPre,
      chipRow("buy"));

    // SELL: "Sell · %" links, Position rechts (Ticker • Wert), 2 × 4 Pillen, Einstellungszeile + Sell Init.
    R.sellPre = h("div", { class: "grid" });
    R.posInfo = h("span", { class: "pinfo" }, "–");
    R.init = h("button", { class: "lnk s", title: "Sell enough to get your stake back – the rest rides for free", on: { click: doInit } }, "Sell Init.");
    const sell = h("div", { class: "sec" },
      h("div", { class: "sh" }, h("span", { class: "st s" }, "Sell"), h("span", { class: "tag" }, "%"), h("span", { class: "sp" }), R.posInfo),
      R.sellPre,
      chipRow("sell", R.init));

    // Kontrollzeile (Einstieg MC → jetzt MC) und Warnungen
    R.pnlF = h("div", { class: "note" });
    R.pnlS = h("div", { class: "warn" });

    // Summenleiste unten (bleibt auch eingeklappt sichtbar): gekauft | verkauft | Restwert | PnL. Klick = SOL ⇄ $
    R.stB = h("b", { class: "g" }, "–"); R.stS = h("b", { class: "r" }, "–"); R.stR = h("b", {}, "–");
    R.pnlV = h("b", {}, "–");
    R.pnl = h("div", { title: "Live PnL (no fees)" }, R.pnlV);
    // Gut sichtbarer Teilen-Knopf direkt über der Leiste (nur wenn es auf diesem Coin einen Trade gibt)
    R.share = h("button", { class: "shb", title: "Share PnL card as image", on: { click: (e) => { e.stopPropagation(); shareCurrent(); } } }, "⤴  Share PnL");
    R.bar = h("div", { class: "bar", title: "Click: toggle SOL ⇄ $", on: { click: () => setUnit(cfg.paperUnit === "USD" ? "SOL" : "USD") } },
      h("div", { title: "Bought (total SOL into this coin)" }, R.stB),
      h("div", { title: "Sold (SOL returned from sells)" }, R.stS),
      h("div", { title: "Current value of remaining position" }, R.stR),
      R.pnl);

    // TP / SL
    R.tp = h("input", { type: "number", step: "any", min: "0", placeholder: "+% profit" });
    R.tps = h("input", { type: "number", step: "any", min: "0", max: "100", placeholder: "Sell %", value: "100" });
    R.sl = h("input", { type: "number", step: "any", min: "0", placeholder: "−% loss" });
    R.sls = h("input", { type: "number", step: "any", min: "0", max: "100", placeholder: "Sell %", value: "100" });
    const tpBody = h("div", { class: "accb", hidden: true },
      h("div", { class: "lb" }, "TAKE PROFIT – at profit of … %"), h("div", { class: "row" }, R.tp, R.tps),
      h("div", { class: "lb" }, "STOP LOSS – at loss of … %"), h("div", { class: "row" }, R.sl, R.sls),
      h("div", { class: "row" }, h("button", { class: "btn", style: "flex:1", on: { click: saveOrders } }, "Save"), h("button", { class: "btn sec", on: { click: () => { R.tp.value = ""; R.sl.value = ""; saveOrders(); } } }, "Delete")));
    const tpAcc = acc("TAKE PROFIT / STOP LOSS", tpBody);

    // LIMIT BUY
    R.lmc = h("input", { type: "text", placeholder: "Target MC (e.g. 30k)" });
    R.lsol = h("input", { type: "number", step: "any", min: "0", placeholder: "SOL" });
    R.lims = h("div", {});
    const limBody = h("div", { class: "accb", hidden: true },
      h("div", { class: "lb" }, "Buys automatically once the market cap drops to/below the target"),
      h("div", { class: "row" }, R.lmc, R.lsol, h("button", { class: "go b", on: { click: addLimit } }, "+")), R.lims);
    const limAcc = acc("LIMIT BUY", limBody);

    // Fallback: Mini-Chart im Panel (Marketcap-Verlauf, Avg. Buy / Avg. Sell, B/S-Marker)
    R.chart = h("div", { class: "chart" });
    R.chartNote = h("div", { class: "lb" });
    R.chartBody = h("div", { class: "accb", hidden: !cfg.paperChart }, R.chartNote, R.chart);
    const chartAcc = acc("CHART · AVG BUY / SELL", R.chartBody, (open) => { cfg.paperChart = open; save({ paperChart: open }); drawChart(); });

    R.others = h("div", { class: "info" });
    void chartAcc;   // Mini-Chart nicht mehr im Panel – Linien nur im Axiom-Chart
    R.body = h("div", { class: "body" }, buy, h("div", { class: "hr" }), sell, R.pnlF, R.pnlS, tpAcc, limAcc, R.others);
    R.scroll = h("div", { class: "scroll" }, R.body);
    w.append(head, R.scroll, R.share, R.bar);
    for (const d of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
      const hd = h("div", { class: "rz " + d, title: "Resize" });
      hd.addEventListener("mousedown", (e) => startResize(e, d));
      w.append(hd);
    }

    R.modalHost = h("div", {});
    R.toast = h("div", { class: "toast" });
    // PnL-Tracker: kleine Karte mit Balance + PNL (verschiebbar, Position gespeichert)
    R.trkBal = h("b", {}, "–"); R.trkPnl = h("b", {}, "–");
    R.trk = h("div", { class: "trk", hidden: true },
      h("div", { class: "tk", title: "Paper balance (cash)" }, R.trkBal, h("small", {}, "Balance")),
      h("div", { class: "tk", title: "PnL of all paper trades: closed + open (live)" }, R.trkPnl, h("small", {}, "PNL")),
      h("div", { class: "tkb" },
        h("button", { title: "Reset PNL to 0", on: { click: () => { cfg.paperTrkBase = trackerTotal(); save({ paperTrkBase: cfg.paperTrkBase }); renderTracker(); } } }, "↺"),
        h("button", { title: "Hide tracker (turn back on: Settings)", on: { click: () => { cfg.paperTracker = false; save({ paperTracker: false }); renderTracker(); } } }, "✕")));

    root.append(w, R.trk, R.modalHost, R.toast);
    shield(w); shield(R.modalHost); shield(R.trk);
    document.documentElement.append(host);

    // Tracker verschieben
    R.trk.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.target.closest("button")) return;
      const r = R.trk.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      R.trk.classList.add("drag");
      const move = (ev) => {
        R.trk.style.left = clamp(ev.clientX - dx, 0, innerWidth - 60) + "px"; R.trk.style.top = clamp(ev.clientY - dy, 0, innerHeight - 30) + "px";
        R.trk.style.bottom = "auto";
      };
      const up = () => {
        removeEventListener("mousemove", move, true); removeEventListener("mouseup", up, true);
        R.trk.classList.remove("drag");
        const b = R.trk.getBoundingClientRect();
        cfg.paperTrkPos = { l: b.left, t: b.top }; save({ paperTrkPos: cfg.paperTrkPos });
      };
      addEventListener("mousemove", move, true); addEventListener("mouseup", up, true);
      e.preventDefault();
    });

    // Verschieben
    head.addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return;
      const r = w.getBoundingClientRect(), z = zoom(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (ev) => {
        const l = clamp(ev.clientX - dx, 0, innerWidth - 80), t = clamp(ev.clientY - dy, 0, innerHeight - 40);
        w.style.left = l / z + "px"; w.style.top = t / z + "px"; w.style.right = "auto"; w.style.bottom = "auto";
      };
      const up = () => {
        removeEventListener("mousemove", move, true); removeEventListener("mouseup", up, true);
        const b = w.getBoundingClientRect();
        cfg.paperPos = { l: b.left, t: b.top }; save({ paperPos: cfg.paperPos });
      };
      addEventListener("mousemove", move, true); addEventListener("mouseup", up, true);
      e.preventDefault();
    });
    addEventListener("resize", () => layout());
    layout();
  }

  const zoom = () => clamp(cfg.paperWidget / 100, 0.6, 1.2);

  // ---------- Größe ändern (Ränder + Ecken), Größe wird gespeichert ----------
  function startResize(e, d) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const w = R.w, z = zoom(), r = w.getBoundingClientRect();
    const st = { x: e.clientX, y: e.clientY, l: r.left, t: r.top, w: r.width, h: r.height };
    let last = null;
    const move = (ev) => {
      const dx = ev.clientX - st.x, dy = ev.clientY - st.y;
      let W = st.w, H = st.h;
      if (d.includes("e")) W = st.w + dx;
      if (d.includes("w")) W = st.w - dx;
      if (d.includes("s")) H = st.h + dy;
      if (d.includes("n")) H = st.h - dy;
      W = clamp(W, MINW * z, Math.min(MAXW * z, innerWidth - 8));
      H = clamp(H, MINH * z, Math.min(MAXH * z, innerHeight - 8));
      const L = d.includes("w") ? st.l + st.w - W : st.l;
      const T = d.includes("n") ? st.t + st.h - H : st.t;
      w.style.left = clamp(L, 0, innerWidth - 80) / z + "px"; w.style.top = clamp(T, 0, innerHeight - 40) / z + "px";
      w.style.right = "auto"; w.style.bottom = "auto";
      w.style.width = W / z + "px";
      if (!cfg.paperMin && (d.includes("n") || d.includes("s"))) { w.style.height = H / z + "px"; w.style.maxHeight = "none"; }
      last = { W, H };
      drawChart();
    };
    const up = () => {
      removeEventListener("mousemove", move, true); removeEventListener("mouseup", up, true);
      if (!last) return;
      const b = w.getBoundingClientRect();
      const prev = cfg.paperSize || {};
      cfg.paperSize = { w: Math.round(last.W / z), h: (d.includes("n") || d.includes("s")) && !cfg.paperMin ? Math.round(last.H / z) : (prev.h || null) };
      cfg.paperPos = { l: b.left, t: b.top };
      save({ paperSize: cfg.paperSize, paperPos: cfg.paperPos });
    };
    addEventListener("mousemove", move, true); addEventListener("mouseup", up, true);
  }

  function layout() {
    if (!R.w) return;
    const z = zoom();
    R.w.style.zoom = z;
    const sz = cfg.paperSize || {};
    R.w.style.width = clamp(sz.w || DEFW, MINW, MAXW) + "px";
    const maxH = (innerHeight - 16) / z;
    if (!cfg.paperMin && sz.h) { R.w.style.height = Math.min(clamp(sz.h, MINH, MAXH), maxH) + "px"; R.w.style.maxHeight = "none"; }
    else { R.w.style.height = ""; R.w.style.maxHeight = maxH + "px"; }
    const p = cfg.paperPos;
    if (p && p.l != null) {
      R.w.style.left = clamp(p.l, 0, innerWidth - 80) / z + "px";
      R.w.style.top = clamp(p.t, 0, innerHeight - 40) / z + "px";
      R.w.style.right = "auto"; R.w.style.bottom = "auto";
    } else { R.w.style.right = "16px"; R.w.style.bottom = "16px"; R.w.style.left = "auto"; R.w.style.top = "auto"; }
    R.w.classList.toggle("min", !!cfg.paperMin);
    R.min.textContent = cfg.paperMin ? "+" : "–";
  }

  // ---------- Presets: Profile P1–P3 mit je 8 Buy- und 8 Sell-Werten ----------
  // Erste Reihe = die bisherigen 4 Werte (paperBuyPresets/paperSellPresets), zweite Reihe wird ergänzt.
  const BASE = { buy: [0.1, 0.5, 1, 3, 0.25, 2, 5, 10], sell: [5, 25, 50, 100, 10, 20, 33, 75] };
  function fit8(a, key) {
    const v = (Array.isArray(a) ? a : []).map(Number).filter((x) => x > 0).slice(0, 8);
    while (v.length < 8) v.push(BASE[key][v.length]);
    return v;
  }
  // Slippage & Fees je Preset (fx): on = mit Slippage/Prio/Bribe rechnen, sonst ganz ohne. Buy und Sell getrennt.
  const num0 = (v, d) => (v !== "" && v != null && Number(v) >= 0 ? Number(v) : d);
  function normFx(fx) {
    const d = { slip: cfg.paperSlippage > 0 ? cfg.paperSlippage : 20, prio: cfg.paperPrio > 0 ? cfg.paperPrio : 0.001, tip: cfg.paperTip > 0 ? cfg.paperTip : 0.001 };
    const side = (o) => ({ slip: num0(o && o.slip, d.slip), prio: num0(o && o.prio, d.prio), tip: num0(o && o.tip, d.tip) });
    return { on: !!(fx && fx.on), buy: side(fx && fx.buy), sell: side(fx && fx.sell) };
  }
  // Standard-Beträge: P1 = bisherige Werte, P2 kleiner, P3 größer; Sells überall wie P1
  const DEF_BUY = [null, [0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 3], [1, 2, 3, 5, 7, 10, 15, 20]];
  // TP/SL-Vorgabe je Preset (füllt die Felder, solange der Coin keine eigene TP/SL-Order hat)
  const normTpsl = (t) => ({ tp: num0(t && t.tp, 0), tps: Math.min(100, num0(t && t.tps, 100)) || 100, sl: num0(t && t.sl, 0), sls: Math.min(100, num0(t && t.sls, 100)) || 100 });
  const sameArr = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  function profiles() {
    const P = cfg.paperProfiles;
    if (Array.isArray(P) && P.length === 3 && P.every((p) => p && Array.isArray(p.buy) && Array.isArray(p.sell))) {
      const out = P.map((p) => ({ buy: fit8(p.buy, "buy"), sell: fit8(p.sell, "sell"), fx: normFx(p.fx), tpsl: normTpsl(p.tpsl) }));
      // Einmalige Übernahme: P2/P3 waren bisher nur Kopien von P1 → eigene Standard-Beträge (fx, Sells und P1 bleiben)
      if (!cfg.paperPresetsV2) {
        for (const i of [1, 2]) if (sameArr(out[i].buy, out[0].buy)) out[i].buy = DEF_BUY[i].slice();
        cfg.paperProfiles = out; cfg.paperPresetsV2 = true;
        save({ paperProfiles: out, paperPresetsV2: true });
      }
      return out;
    }
    const b = fit8(cfg.paperBuyPresets, "buy"), s = fit8(cfg.paperSellPresets, "sell");
    return [0, 1, 2].map((i) => ({ buy: i ? DEF_BUY[i].slice() : b.slice(), sell: s.slice(), fx: normFx(null), tpsl: normTpsl(null) }));
  }
  const profIdx = () => (cfg.paperProfile >= 0 && cfg.paperProfile <= 2 ? cfg.paperProfile | 0 : 0);
  const curPresets = (key) => profiles()[profIdx()][key];
  const curFx = () => profiles()[profIdx()].fx;
  // Preset wechseln: nur Vorgaben für künftige Trades, offene Positionen bleiben unberührt
  function setProfile(i) {
    if (!(i >= 0 && i <= 2)) return;
    if (i !== profIdx() && editPresets) toggleEdit(false);
    cfg.paperProfile = i; save({ paperProfile: i }); render();
  }
  // Shift+1 / Shift+2 / Shift+3 → Preset wechseln (nur bei offenem Panel und ohne fokussiertes Eingabefeld)
  function typingNow() {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    if (a && a === host && root) a = root.activeElement;
    return !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable);
  }
  if (!window.__kairosPresetKeys) {
    window.__kairosPresetKeys = true;
    window.addEventListener("keydown", (e) => {
      if (!e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      const m = /^Digit([1-3])$/.exec(e.code || "");
      if (!m) return;
      const open = cfg.enabled && cfg.paper && !!mint && host && host.isConnected && R.w && R.w.style.display !== "none";
      if (!open || typingNow()) return;
      e.preventDefault(); e.stopPropagation();
      const i = +m[1] - 1;
      if (i !== profIdx()) { setProfile(i); toast("Preset P" + (i + 1), "good"); }
    }, true);
  }
  function setFx(mut) { const P = profiles(); mut(P[profIdx()].fx); cfg.paperProfiles = P; save({ paperProfiles: P }); render(); }

  // 2 × 4 Pillen. Stift oben in der Kopfzeile → alle 16 Werte des Profils werden zu Eingabefeldern (✓ = fertig).
  let editPresets = false;
  function fillPresets(box, key) {
    const vals = curPresets(key);
    const last = key === "buy" ? cfg.paperLastBuy : cfg.paperLastSell;
    const sig = editPresets ? "edit" + profIdx() : JSON.stringify([vals, last, profIdx()]);   // beim Bearbeiten nicht neu aufbauen (Fokus bleibt)
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig; box.textContent = "";
    vals.forEach((v, i) => {
      if (editPresets) {
        const inp = h("input", { class: "pb " + (key === "buy" ? "b" : "s"), type: "number", step: "any", min: "0", value: String(v), title: key === "sell" ? "Anteil in %" : "Amount in SOL" });
        const commit = () => {
          const nv = parseFloat(inp.value);
          if (!(nv > 0)) { inp.value = String(curPresets(key)[i]); return; }
          const P = profiles();
          P[profIdx()][key][i] = key === "sell" ? Math.min(100, nv) : nv;
          cfg.paperProfiles = P; save({ paperProfiles: P });
        };
        inp.addEventListener("change", commit);
        inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { commit(); toggleEdit(false); } });
        box.append(inp);
      } else {
        const cls = "pb " + (key === "buy" ? "b" : "s") + (last === v ? " last" : "");
        box.append(h("button", { class: cls, on: { click: () => {
          if (key === "buy") { cfg.paperLastBuy = v; save({ paperLastBuy: v }); doBuy(v); }
          else { cfg.paperLastSell = v; save({ paperLastSell: v }); doSell(v); }
        } } }, key === "sell" ? v + "%" : String(v)));
      }
    });
  }
  function toggleEdit(on) {
    editPresets = on == null ? !editPresets : on;
    if (R.pen) { R.pen.classList.toggle("on", editPresets); R.pen.textContent = editPresets ? "✓" : "✎"; R.pen.title = editPresets ? "Done" : "Edit presets of the active profile"; }
    fillPresets(R.buyPre, "buy"); fillPresets(R.sellPre, "sell");
    if (editPresets) { const f = R.buyPre.querySelector("input"); if (f) { f.focus(); f.select(); } }
  }

  // ---------- Einheit (ORDER: USD | SOL), Chips, Preis-Einfluss ----------
  function setUnit(u) { cfg.paperUnit = u; save({ paperUnit: u }); if (u === "USD") solUsd().then(() => renderLive()); renderLive(); }
  const fmtSig = (n) => (n === 0 ? "0" : Math.abs(n) >= 0.01 ? fmt(n) : n.toFixed(Math.min(10, 1 - Math.floor(Math.log10(Math.abs(n))))));
  const fmtUsd = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e4 ? (n / 1e3).toFixed(1) + "K" : n >= 1 ? n.toFixed(2) : fmtSig(n));
  // Betrag in der gewählten Einheit; USD über getSolUsd() (Hintergrund, 60 s gecacht)
  function money(sol, signed) {
    if (sol == null || !isFinite(sol)) return "–";
    const sg = signed ? (sol >= 0 ? "+" : "−") : sol < 0 ? "−" : "";
    const a = Math.abs(sol);
    if (cfg.paperUnit === "USD") return suC.v > 0 ? sg + "$" + fmtUsd(a * suC.v) : "$ …";
    return sg + fmtSig(a) + " SOL";
  }
  // Solana-Logo (Inline-SVG: drei schräge Balken mit Verlauf). NUR bei Guthaben, Wallet und den Beträgen der Leiste –
  // nie bei Trades, Buy-Beträgen oder Werten mit +/−.
  let solGid = 0;
  function solIcon() {
    const id = "pulsarSol" + ++solGid;
    const svg = s("svg", { viewBox: "0 0 24 20", class: "sol", role: "img", "aria-label": "SOL" });
    const grad = s("linearGradient", { id, x1: "0", y1: "1", x2: "1", y2: "0" });
    grad.append(s("stop", { offset: "0", "stop-color": "#9945FF" }), s("stop", { offset: "1", "stop-color": "#14F195" }));
    const defs = s("defs"); defs.append(grad); svg.append(defs);
    for (const d of ["M4 0H24L20 4.5H0Z", "M0 7.75H20L24 12.25H4Z", "M4 15.5H24L20 20H0Z"]) svg.append(s("path", { d, fill: `url(#${id})` }));
    return svg;
  }
  // Betrag ohne Vorzeichen: in SOL als Logo + Zahl, in USD wie bisher. Baut nur neu, wenn sich etwas ändert.
  function setAmt(el, sol, text) {
    const usd = cfg.paperUnit === "USD";
    const key = text != null ? "t" + text : (usd ? "u" : "s") + money(sol);
    if (el.dataset.v === key) return;
    el.dataset.v = key; el.textContent = "";
    if (text != null) { el.textContent = text; return; }
    if (usd || sol == null || !isFinite(sol)) { el.textContent = money(sol); return; }
    el.append(solIcon(), fmtSig(Math.abs(sol)));
  }
  // Chip-Zeilen zeigen die Werte des aktiven Presets (Buy-Zeile = Buy Settings, Sell-Zeile = Sell Settings)
  function syncChips() {
    const fx = curFx();
    for (const [k, list] of Object.entries(R.chipIn || {})) {
      const [side, f] = k.split(".");
      for (const i of list) if (root.activeElement !== i) i.value = fx[side][f];
    }
    for (const row of R.chipRows || []) {
      row.classList.toggle("off", !fx.on);
      row.title = fx.on ? "" : "Preset without slippage & fees – enable via P" + (profIdx() + 1);
    }
  }
  const liqNow = () => { const q = Q[mint], pq = PQ && PQ.mint === mint ? PQ : null; return (q && q.liqSol > 0 && q.liqSol) || (pq && pq.liqSol > 0 && pq.liqSol) || 0; };
  // Schätzung (Formeln net/Liq bzw. x/(1+x)) – nur Anzeige; in der Rechnung wirkt der Preis-Einfluss derzeit nicht
  function renderImpact(pos, posValue) {
    const liq = liqNow(), on = curFx().on ? "ON (preset with slippage & fees)" : "off (preset without fees)";
    const amt = cfg.paperLastBuy > 0 ? cfg.paperLastBuy : curPresets("buy")[0];
    const bi = liq > 0 ? (amt * (1 - cfg.paperFee / 100)) / liq : null;
    R.imp_buy.v.textContent = bi == null ? "–" : "~" + (bi * 100).toFixed(bi < 0.1 ? 2 : 1) + "%";
    R.imp_buy.chip.title = `Estimated price impact for ${amt} SOL${liq > 0 ? ` (Liq ${fmt(liq, 1)} SOL)` : " – liquidity unknown"}. Engine: price impact ${on}.`;
    const pct = cfg.paperLastSell > 0 ? cfg.paperLastSell : curPresets("sell")[3];
    const val = pos && posValue > 0 ? posValue * (pct / 100) : null;
    const si = liq > 0 && val != null ? (val / liq) / (1 + val / liq) : null;
    R.imp_sell.v.textContent = si == null ? "–" : "~" + (si * 100).toFixed(si < 0.1 ? 2 : 1) + "%";
    R.imp_sell.chip.title = `Estimated price impact for ${pct}% of the position${val != null ? ` (≈ ${fmt(val)} SOL)` : ""}${liq > 0 ? "" : " – liquidity unknown"}. Engine: price impact ${on}.`;
  }

  // ---------- Aktionen ----------
  async function act(fn) {
    if (busy) { toast("Still running …", "warn"); return; }
    busy = true;
    try { await fn(); } finally { busy = false; }
    await tick();
  }
  const needMint = () => { if (!mint) { toast("Open a coin first (coin page)", "warn"); return false; } return true; };

  const doBuy = (sol) => act(async () => {
    if (!needMint()) return;
    if (!(sol > 0)) { toast("Please enter an amount", "warn"); return; }
    const pageQuote = await quoteAtExec(mint);
    const r = await send({ type: "paperBuy", mint, sol, pageQuote, noDelay: true });
    if (r && r.ok) {
      beep("buy");
      const fx = r.fees ? ` · Fees ${+r.fee.toFixed(6)} SOL (incl. impact ${r.liqKnown ? (r.impact * 100).toFixed(2) + "%" : "? – liquidity unknown"})` : "";
      toast(`Buy ${sol} SOL · ${cleanSym(r.symbol) || short(mint)} @ MC ${fmtMc(r.execMc || r.mc)} (total entry MC ${fmtMc(r.entryMc)})${fx}`, "good");
    }
    else { toast("Buy failed: " + ((r && r.error) || "?"), "warn"); }
  });
  const sellOne = async (m, pct) => {
    const pageQuote = await quoteAtExec(m);
    const r = await send({ type: "paperSell", mint: m, pct, pageQuote, noDelay: true });
    if (r && r.ok) { beep(r.pnl >= 0 ? "win" : "loss"); toast(`Sell ${cleanSym(r.symbol) || short(m)} @ MC ${fmtMc(r.mc)}: ${sgn(r.pnl)} SOL (${sgnPct(r.pnlPct)})`, r.pnl >= 0 ? "good" : "warn"); }
    else toast("Sell failed: " + ((r && r.error) || "?"), "warn");
  };
  const doSell = (pct) => act(async () => {
    if (!needMint()) return;
    if (!(pct > 0)) { toast("Please enter a share in %", "warn"); return; }
    await sellOne(mint, Math.min(100, pct));
  });
  const doInit = () => act(async () => {
    if (!needMint()) return;
    const pageQuote = await quoteAtExec(mint);
    const r = await send({ type: "paperSellInit", mint, pageQuote, noDelay: true });
    if (r && r.ok) { beep("win"); toast(`SELL INIT: ${r.initPct.toFixed(1)}% sold – stake out, the rest rides for free`, "good"); }
    else toast("SELL INIT failed: " + ((r && r.error) || "?"), "warn");
  });
  async function saveOrders() {
    if (!needMint()) return;
    const tp = parseFloat(R.tp.value), sl = parseFloat(R.sl.value);
    const orders = {};
    if (tp > 0) orders.tp = { pct: tp, sell: Math.min(100, parseFloat(R.tps.value) || 100) };
    if (sl > 0) orders.sl = { pct: sl, sell: Math.min(100, parseFloat(R.sls.value) || 100) };
    // gleichzeitig als TP/SL-Vorgabe des aktiven Presets merken
    const P = profiles();
    P[profIdx()].tpsl = normTpsl({ tp: orders.tp && orders.tp.pct, tps: orders.tp && orders.tp.sell, sl: orders.sl && orders.sl.pct, sls: orders.sl && orders.sl.sell });
    cfg.paperProfiles = P; save({ paperProfiles: P });
    const r = await send({ type: "paperSetOrders", mint, orders: orders.tp || orders.sl ? orders : null });
    toast(r && r.ok ? (orders.tp || orders.sl ? "TP/SL saved" : "TP/SL deleted") : "Open a position first", r && r.ok ? "good" : "warn");
    tick();
  }
  async function addLimit() {
    if (!needMint()) return;
    const mc = parseMc(R.lmc.value), sol = parseFloat(R.lsol.value);
    const r = await send({ type: "paperAddLimit", mint, symbol: (Q[mint] && Q[mint].symbol) || "", targetMc: mc, sol });
    toast(r && r.ok ? "Limit buy set" : "Limit buy: " + ((r && r.error) || "invalid"), r && r.ok ? "good" : "warn");
    if (r && r.ok) { R.lmc.value = ""; R.lsol.value = ""; }
    tick();
  }

  // ---------- Avg. Buy / Avg. Sell (gemeinsam für Axiom-Chart und Mini-Chart) ----------
  // Avg-Buy-Preis = solIn / tokensBought, Avg-Sell-Preis = solOut / tokensSold (SOL je Token)
  // → Marketcap in USD = Preis × 1 Mrd. × SOL-Kurs, weil die Chart-Achse in Marketcap steht.
  // Welcher Trade wird gezeigt? Offene Position – sonst der zuletzt geschlossene Trade auf diesem Coin (bis zum nächsten Kauf).
  function lineSrc(pos) {
    if (pos) return { from: pos.at || 0, to: Infinity, buy: pos.entryMc > 0 ? pos.entryMc : null, sell: pos.sellTok > 0 ? pos.sellSol / pos.sellTok : null };
    const c = S && (S.state.closed || []).find((x) => x.mint === mint);
    if (!c) return null;
    return { from: c.openedAt || 0, to: (c.at || 0) + 1000, buy: c.entryMc > 0 ? c.entryMc : null, sell: c.avgSellMc > 0 ? c.avgSellMc : null };
  }
  // Fallback für ältere Positionen ohne gespeicherte Avg-Sell-MC: aus den Trade-Markern (Σ SOL / Σ SOL/MC)
  function avgSellFromTrades(tr) {
    let s = 0, w = 0;
    for (const t of tr) if (t.side === "sell" && t.sol > 0 && t.mc > 0) { s += t.sol; w += t.sol / t.mc; }
    return w > 0 ? s / w : null;
  }
  const posTrades = (pos) => {
    const L = S ? lineSrc(pos) : null;
    if (!L) return [];
    return (S.state.trades || []).filter((x) => x.mint === mint && x.mc > 0 && x.at >= L.from - 1000 && x.at <= L.to).slice(-30);
  };
  function avgLines(pos) {
    const L = S ? lineSrc(pos) : null;
    if (!L) return { buy: null, sell: null };
    return { buy: L.buy, sell: L.sell || avgSellFromTrades(posTrades(pos)) };
  }

  // ---------- Linien im Axiom-Chart (Skript im Seitenkontext, chart-lines.js) ----------
  // Das Skript sucht das TradingView-API-Objekt (iframe.contentWindow.tradingViewApi / window.tvWidget …)
  // und zeichnet dort per createShape. Es meldet zurück, ob das geklappt hat – sonst bleibt der Mini-Chart.
  let chartStat = null, chartInjected = false, chartLogSig = "";
  // chart-lines.js wird über das Manifest direkt im Seitenkontext geladen ("world": "MAIN") – kein <script>-Tag, keine CSP-Sperre.
  function injectChartScript() { chartInjected = true; }
  addEventListener("message", (e) => {
    if (e.source !== window || !e.data) return;
    // genauer Kurs aus dem Chart → sofort PnL neu rechnen (folgt jeder Kerzenbewegung, ~0,4 s)
    if (e.data.__pulsarChart === "price") {
      const d = e.data, mc = +d.mc, hdr = hdrMcFresh();
      if (!mint || d.mint !== mint || !(mc > 0) || !hdr || Math.abs(Math.log(mc / hdr)) > 0.2) return;
      const changed = !CHARTPX || CHARTPX.mc !== mc;
      CHARTPX = { mint, mc, src: String(d.src || "Chart"), at: Date.now() };
      if (!changed || !S || !R.w || document.hidden) return;
      LIVE = { mint, mcapUsd: mc, priceSol: suC.v > 0 ? mc / suC.v / 1e9 : null, liqSol: (Q[mint] && Q[mint].liqSol) || 0, at: Date.now() };
      pushSample(mint, mc);
      renderLive();
      return;
    }
    if (e.data.__pulsarChart === "diag") { console.log("[Kairos] Chart price:", String(e.data.text || "")); return; }
    if (e.data.__pulsarChart !== "status") return;
    chartStat = e.data;
    const sig = JSON.stringify([chartStat.ok, chartStat.how, chartStat.axis, chartStat.reason]);
    if (sig !== chartLogSig) { chartLogSig = sig; console.log("[Kairos] Chart lines:", chartStat.ok ? `active via ${chartStat.how}, axis ${chartStat.axis}` : `not possible – ${chartStat.reason}`, chartStat.dom || ""); }
  });
  let chartPushAt = 0;
  function pushChartLines(force) {
    if (!cfg.paperChartLines) { clearChartLines(); return; }
    if (!force && Date.now() - chartPushAt < 900) return;
    chartPushAt = Date.now();
    injectChartScript();
    const pos = S && mint ? S.state.positions[mint] : null;
    const a = avgLines(pos);
    window.postMessage({
      __pulsarChart: "lines", mint, solUsd: suC.v || 0, curMc: curQuote() ? curQuote().mcapUsd : null,
      avgBuy: a.buy, avgSell: a.sell,
      marks: posTrades(pos).map((t) => ({ side: t.side, at: t.at, mc: t.mc })),
      feedMint: cfg.paper && mint ? mint : null, headerMc: hdrMcFresh()
    }, location.origin);
  }
  // Linien weg, Kurs-Feed (für den PnL) läuft weiter, solange Paper aktiv ist
  const clearChartLines = () => window.postMessage({ __pulsarChart: "lines", mint: null, avgBuy: null, avgSell: null, marks: [],
    feedMint: cfg.paper && mint ? mint : null, headerMc: hdrMcFresh(), solUsd: suC.v || 0 }, location.origin);

  // ---------- Mini-Chart (Fallback im Panel) ----------
  function pushSample(m, mc) {
    if (!(mc > 0)) return;
    const a = HIST[m] || (HIST[m] = []);
    const now = Date.now();
    if (a.length && now - a[a.length - 1].t < 1500) { a[a.length - 1].mc = mc; return; }
    a.push({ t: now, mc });
    if (a.length > 900) a.shift();
  }
  function drawChart() {
    if (!R.chart || !S || !mint) return;
    R.chartNote.textContent = !cfg.paperChartLines ? "Lines on the Axiom chart: off in Settings"
      : chartStat && chartStat.ok ? `Lines also active on the Axiom chart (${chartStat.how}, axis: ${chartStat.axis})`
      : `Axiom chart not reachable${chartStat && chartStat.reason ? " – " + chartStat.reason : " (checking …)"} → lines here`;
    if (R.chartBody.hidden) return;
    const pos = S.state.positions[mint] || null;
    const trades = posTrades(pos);
    const avg = avgLines(pos);
    const pts = HIST[mint] || [];
    const W = Math.max(200, Math.round(R.chart.clientWidth || 260)), H = 120;
    R.chart.textContent = "";
    if (!pts.length && !trades.length) { R.chart.append(h("div", { class: "info" }, "No price data yet …")); return; }
    const vals = pts.map((p) => p.mc).concat(trades.map((t) => t.mc), [avg.buy, avg.sell].filter((v) => v > 0));
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi - lo < hi * 0.02) { lo *= 0.98; hi *= 1.02; }
    const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    const now = Date.now();
    let t0 = pts.length ? pts[0].t : now - 60000;
    for (const t of trades) t0 = Math.min(t0, t.at);
    if (now - t0 < 30000) t0 = now - 30000;
    const L = 4, Rr = W - 4, T = 6, B = H - 6;
    const X = (t) => L + ((t - t0) / (now - t0)) * (Rr - L);
    const Y = (v) => B - ((v - lo) / (hi - lo)) * (B - T);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none" });
    svg.append(s("text", { x: L + 2, y: T + 8, fill: "var(--p-mu,#8d80b8)" }, fmtMc(hi - pad)));
    svg.append(s("text", { x: L + 2, y: B - 2, fill: "var(--p-mu,#8d80b8)" }, fmtMc(lo + pad)));
    if (pts.length > 1) {
      svg.append(s("polyline", { points: pts.map((p) => `${X(p.t).toFixed(1)},${Y(p.mc).toFixed(1)}`).join(" "), fill: "none", stroke: "var(--p-ac,#8b5cf6)", "stroke-width": 1.6, "stroke-linejoin": "round" }));
    }
    if (pts.length) {
      const p = pts[pts.length - 1];
      svg.append(s("circle", { cx: X(p.t), cy: Y(p.mc), r: 2.5, fill: "var(--p-ac,#8b5cf6)" }));
    }
    // Avg. Buy (türkis) / Avg. Sell (rot): gestrichelt, Beschriftung am rechten Rand
    const line = (v, col, label) => {
      if (!(v > 0)) return;
      const y = Y(v);
      svg.append(s("line", { x1: L, x2: Rr, y1: y, y2: y, stroke: col, "stroke-width": 1.2, "stroke-dasharray": "5 3" }));
      const ty = y - 4 < T + 10 ? y + 11 : y - 4;
      svg.append(s("text", { x: Rr - 2, y: ty, fill: col, "text-anchor": "end", "font-weight": 700 }, `${label} ${fmtMc(v).replace("$", "")}`));
    };
    line(avg.buy, "#2dd4bf", "Avg. Buy");
    line(avg.sell, "var(--p-sell,#f87171)", "Avg. Sell");
    // B/S-Marker an den Trade-Zeitpunkten
    for (const t of trades) {
      const col = t.side === "buy" ? "#2dd4bf" : "var(--p-sell,#f87171)";
      const x = clamp(X(t.at), L + 6, Rr - 6), y = Y(t.mc);
      svg.append(s("circle", { cx: x, cy: y, r: 6, fill: col, stroke: "var(--p-bg,#0b0912)", "stroke-width": 1 }));
      svg.append(s("text", { x, y: y + 3, fill: "#0b0912", "text-anchor": "middle", "font-weight": 800 }, t.side === "buy" ? "B" : "S"));
    }
    R.chart.append(svg);
  }

  // ---------- Modals ----------
  // ---------- Teilen-Karte (Bild im Kairos-Design, klar als Papertrade markiert) ----------
  let shareData = null, lastClosedAt = null;
  function shareFromClosed(c) {
    return { key: "c" + c.at + c.mint, sym: cleanSym(c.symbol) || short(c.mint), pnl: c.pnl, pct: c.pct, invested: c.solIn, out: c.solOut,
      value: 0, entryMc: c.entryMc, exitMc: c.avgSellMc, open: false, at: c.at };
  }
  function shareFromOpen(m, p, mk) {
    return { key: "o" + Date.now() + m, sym: cleanSym(p.symbol) || short(m), pnl: mk.pnl, pct: mk.pct, invested: p.solIn, out: p.solOut || 0,
      value: mk.value != null ? mk.value : mk.remaining, entryMc: p.entryMc, exitMc: mk.mc, open: true, at: Date.now() };
  }
  function shareCurrent() {
    if (!S || !mint) return;
    const pos = S.state.positions[mint] || null;
    const mk = pos ? localMark(pos, curQuote()) : null;
    const done = !pos ? (S.state.closed || []).find((c) => c.mint === mint) : null;
    if (pos && mk) openShare(shareFromOpen(mint, pos, mk));
    else if (done) openShare(shareFromClosed(done));
    else toast(pos ? "Price still loading …" : "No trade on this coin to share", "warn");
  }
  function openShare(d) { shareData = d; openModal("share"); }

  // ---------- PnL-Kalender: realisierter PnL je Verkaufstag (lokale Zeitzone) ----------
  // Quelle: abgeschlossene Trades (st.closed, at = Zeitpunkt des Komplettverkaufs, pnl schon nach Fees).
  // Offene Positionen zählen nicht. Tageswerte werden nur neu gerechnet, wenn sich die History ändert.
  const ymd = (y, mo, d) => y * 10000 + (mo + 1) * 100 + d;            // mo 0-basiert
  const dayKey = (t) => { const d = new Date(t); return ymd(d.getFullYear(), d.getMonth(), d.getDate()); };
  const dayPct = (e) => (e.solIn > 0 ? (e.pnl / e.solIn) * 100 : 0);
  function calSig(closed) {
    const a = closed[0], z = closed[closed.length - 1];
    return closed.length + "|" + (a ? a.at + ":" + a.pnl : "") + "|" + (z ? z.at : "");
  }
  function calDays(closed) {
    const sig = calSig(closed);
    if (calCache.sig === sig) return calCache.days;
    const days = new Map();
    let demo = 0;
    for (const c of closed) {
      if (!(c && c.at > 0)) continue;
      if (c.demo) demo++;
      const k = dayKey(c.at), p = Number(c.pnl) || 0;
      let e = days.get(k);
      if (!e) days.set(k, (e = { pnl: 0, n: 0, wins: 0, solIn: 0, list: [] }));
      e.pnl += p; e.n++; if (p > 0) e.wins++; e.solIn += Number(c.solIn) || 0; e.list.push(c);
    }
    calCache = { sig, days, demo };
    return days;
  }
  // Monatssumme (max. 31 Map-Zugriffe → billig)
  function calMonth(days, y, mo) {
    const r = { y, mo, nDays: new Date(y, mo + 1, 0).getDate(), lead: (new Date(y, mo, 1).getDay() + 6) % 7, cells: [],
      tot: 0, n: 0, wins: 0, solIn: 0, best: null, worst: null };
    for (let d = 1; d <= r.nDays; d++) {
      const e = days.get(ymd(y, mo, d)) || null;
      r.cells.push(e);
      if (!e) continue;
      r.tot += e.pnl; r.n += e.n; r.wins += e.wins; r.solIn += e.solIn;
      if (!r.best || e.pnl > r.best.e.pnl) r.best = { d, e };
      if (!r.worst || e.pnl < r.worst.e.pnl) r.worst = { d, e };
    }
    if (r.best && !(r.best.e.pnl > 0)) r.best = null;                     // bester Tag nur, wenn im Plus
    if (r.worst && !(r.worst.e.pnl < 0)) r.worst = null;                  // schlechtester Tag nur, wenn im Minus
    r.pct = r.solIn > 0 ? (r.tot / r.solIn) * 100 : null;
    r.wr = r.n ? Math.round((r.wins / r.n) * 100) : null;
    return r;
  }
  const calTxt = (v, pct) => {
    const a = Math.abs(v), s0 = v >= 0 ? "+" : "−";
    return pct ? s0 + a.toFixed(a < 10 ? 1 : 0) + "%" : s0 + a.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : 2);
  };
  function openCal() {
    const n = new Date();
    calY = n.getFullYear(); calM = n.getMonth(); calSel = null;
    openModal("calendar");
  }
  function openCoin(c) {
    if (c.demo) { toast("Demo trade – no coin page", "warn"); return; }
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(c.mint || "")) return;
    window.open((TERM ? "https://trade.padre.gg/trade/solana/" : "https://axiom.trade/token/") + c.mint, "_blank", "noopener");
  }
  function shareFromMonth(r) {
    const label = new Date(r.y, r.mo, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
    return { month: true, key: "m" + r.y + "-" + r.mo + "|" + calCache.sig, sym: label, fileTag: `pnl-${r.y}-${String(r.mo + 1).padStart(2, "0")}`,
      pnl: r.tot, pct: r.pct || 0, trades: r.n, wr: r.wr, best: r.best, worst: r.worst, lead: r.lead, y: r.y, mo: r.mo,
      cells: r.cells.map((e) => (e ? { pnl: e.pnl, pct: dayPct(e), n: e.n } : null)), at: Date.now() };
  }

  // Hintergründe der Teilen-Karte: alle selbst gezeichnet (keine Fremdbilder) + eigenes Bild aus chrome.storage (Schlüssel shareImg)
  const SHARE_BGS = [["pulse", "Mesh"], ["holo", "Holo"], ["rays", "Rays"], ["orbit", "Orbit"], ["dots", "Dots"], ["flow", "Flow"], ["nebula", "Nebula"], ["neon", "Neon"], ["aurora", "Aurora"], ["minimal", "Minimal"], ["custom", "📷 Custom image"]];
  let shareImg = null, shareImgSrc = "";
  function loadShareImg(src, cb) {
    if (!src) { shareImg = null; shareImgSrc = ""; if (cb) cb(); return; }
    if (src === shareImgSrc && shareImg) { if (cb) cb(); return; }
    const im = new Image();
    im.onload = () => { shareImg = im; shareImgSrc = src; if (cb) cb(); };
    im.onerror = () => { shareImg = null; shareImgSrc = ""; if (cb) cb(); };
    im.src = src;
  }
  // Bild wie CSS "cover" in ein Rechteck zeichnen
  function drawCover(c, im, x, y, w, h) {
    const s = Math.max(w / im.width, h / im.height), iw = im.width * s, ih = im.height * s;
    c.drawImage(im, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  }
  // fester Zufall (Sterne/Kerzen sehen bei jedem Neuzeichnen gleich aus)
  const seeded = (seed) => { let s = (seed >>> 0) || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); };
  const hashStr = (t) => { let x = 7; for (const ch of String(t)) x = (Math.imul(x, 31) + ch.charCodeAt(0)) >>> 0; return x; };

  function paintShareBg(c, W, H, kind, AC, COL, win, rnd) {
    const glow = (x, y, r, col, a) => {
      c.save(); c.globalAlpha = a;
      const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col); g.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = g; c.fillRect(0, 0, W, H); c.restore();
    };
    const lin = (a, b) => { const g = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, a); g.addColorStop(1, b); c.fillStyle = g; c.fillRect(0, 0, W, H); };
    const stars = (n, maxR) => {
      c.save(); c.fillStyle = "#ffffff";
      for (let i = 0; i < n; i++) { c.globalAlpha = 0.15 + rnd() * 0.75; c.beginPath(); c.arc(rnd() * W, rnd() * H, rnd() * maxR + 0.3, 0, Math.PI * 2); c.fill(); }
      c.restore();
    };
    // feine Körnung (moderner Look)
    const grain = (a) => {
      c.save(); c.fillStyle = "#ffffff";
      for (let i = 0; i < 7000; i++) { c.globalAlpha = rnd() * a; c.fillRect(rnd() * W, rnd() * H, 1, 1); }
      c.restore();
    };
    if (kind === "custom" && shareImg) {
      c.fillStyle = "#000"; c.fillRect(0, 0, W, H);
      drawCover(c, shareImg, 0, 0, W, H);
      const dim = Math.max(0, Math.min(90, Number(cfg.shareDim) || 0)) / 100;
      c.fillStyle = `rgba(0,0,0,${dim})`; c.fillRect(0, 0, W, H);
      return;
    }
    if (kind === "custom") kind = "nebula";
    if (kind === "nebula") {
      lin("#04020a", "#0d0620");
      glow(900, 180, 480, AC, 0.45); glow(1080, 560, 420, "#ec4899", 0.22); glow(700, 620, 380, COL, 0.18); glow(260, 80, 300, "#3b82f6", 0.12);
      stars(260, 1.4);
      c.save(); c.shadowColor = "#fff"; c.shadowBlur = 18; c.fillStyle = "#fff";
      for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(640 + rnd() * 520, 60 + rnd() * 540, 1.8 + rnd() * 1.6, 0, Math.PI * 2); c.fill(); }
      c.restore();
    } else if (kind === "neon") {
      const sky = c.createLinearGradient(0, 0, 0, 440); sky.addColorStop(0, "#07020f"); sky.addColorStop(1, "#2a0b3d");
      c.fillStyle = sky; c.fillRect(0, 0, W, 440);
      stars(90, 1.1);
      // Sonne mit Streifen
      c.save(); c.beginPath(); c.arc(920, 440, 190, Math.PI, 0); c.closePath(); c.clip();
      const sun = c.createLinearGradient(0, 250, 0, 440); sun.addColorStop(0, COL); sun.addColorStop(1, AC);
      c.fillStyle = sun; c.shadowColor = AC; c.shadowBlur = 60; c.fillRect(700, 240, 440, 210);
      c.fillStyle = "#1c0829"; for (let i = 0; i < 6; i++) c.fillRect(700, 352 + i * 15, 440, 3 + i * 1.6);
      c.restore();
      glow(920, 430, 380, AC, 0.35);
      // Boden mit Perspektiv-Raster
      const fl = c.createLinearGradient(0, 440, 0, H); fl.addColorStop(0, "#14051f"); fl.addColorStop(1, "#05020a");
      c.fillStyle = fl; c.fillRect(0, 440, W, H - 440);
      c.save(); c.strokeStyle = AC; c.lineWidth = 2; c.shadowColor = AC; c.shadowBlur = 12; c.globalAlpha = 0.8;
      for (let i = -14; i <= 14; i++) { c.beginPath(); c.moveTo(920 + i * 22, 440); c.lineTo(920 + i * 160, H); c.stroke(); }
      for (let k = 0; k < 9; k++) { const y = 440 + Math.pow(k / 8, 2.1) * (H - 440); c.globalAlpha = 0.3 + k * 0.07; c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
      c.restore();
      c.save(); c.strokeStyle = COL; c.lineWidth = 3; c.shadowColor = COL; c.shadowBlur = 20; c.beginPath(); c.moveTo(0, 440); c.lineTo(W, 440); c.stroke(); c.restore();
    } else if (kind === "holo") {
      // schillernder Flüssig-Blob (weichgezeichneter Conic-Verlauf)
      lin("#05030b", "#0c0716");
      const blob = (cx, cy, r, wob, ph) => {
        c.beginPath();
        for (let k = 0; k <= 64; k++) {
          const t = (k / 64) * Math.PI * 2, rr = r + Math.sin(t * 3 + ph) * wob + Math.cos(t * 5 - ph) * wob * 0.5;
          k ? c.lineTo(cx + Math.cos(t) * rr, cy + Math.sin(t) * rr) : c.moveTo(cx + Math.cos(t) * rr, cy + Math.sin(t) * rr);
        }
        c.closePath();
      };
      const ph = rnd() * 6;
      c.save(); c.filter = "blur(60px)";
      const cg = c.createConicGradient(ph, 960, 330);
      [AC, "#22d3ee", "#ec4899", COL, "#6366f1", AC].forEach((col, i, a) => cg.addColorStop(i / (a.length - 1), col));
      c.fillStyle = cg; blob(960, 330, 240, 40, ph); c.fill();
      c.globalAlpha = 0.7; c.fillStyle = COL; blob(1120, 560, 120, 25, ph + 1); c.fill();
      c.fillStyle = "#22d3ee"; c.globalAlpha = 0.45; blob(760, 120, 90, 20, ph + 2); c.fill();
      c.restore();
      // Glanzkante
      c.save(); c.filter = "blur(2px)"; c.globalAlpha = 0.35; c.strokeStyle = "#fff"; c.lineWidth = 2;
      blob(960, 330, 200, 30, ph); c.stroke(); c.restore();
      grain(0.1);
    } else if (kind === "rays") {
      // weiche Lichtstrahlen von oben rechts + schwebende Glas-Ringe
      lin("#030208", "#0b0716");
      glow(W, 0, 560, AC, 0.4);
      c.save(); c.globalCompositeOperation = "lighter"; c.filter = "blur(18px)";
      const cols = [AC, COL, "#22d3ee", AC, "#ec4899", COL, AC];
      for (let i = 0; i < 7; i++) {
        const ox = W + 60, oy = -60, a = 1.95 + i * 0.11 + rnd() * 0.04, w = 0.025 + rnd() * 0.035, L = 1100;
        const g = c.createLinearGradient(ox, oy, ox + Math.cos(a) * L, oy + Math.sin(a) * L);
        g.addColorStop(0, cols[i]); g.addColorStop(1, "rgba(0,0,0,0)");
        c.globalAlpha = 0.45 + rnd() * 0.25; c.fillStyle = g;
        c.beginPath(); c.moveTo(ox, oy); c.lineTo(ox + Math.cos(a - w) * L, oy + Math.sin(a - w) * L); c.lineTo(ox + Math.cos(a + w) * L, oy + Math.sin(a + w) * L); c.closePath(); c.fill();
      }
      c.restore();
      // Glas-Ringe (Torus-Optik)
      [[960, 400, 120, 0.9], [1110, 220, 60, 0.6]].forEach(([x, y, r, a]) => {
        c.save(); c.globalAlpha = a; c.lineWidth = r * 0.28;
        const rg = c.createLinearGradient(x - r, y - r, x + r, y + r);
        rg.addColorStop(0, "rgba(255,255,255,.55)"); rg.addColorStop(0.5, "rgba(255,255,255,.06)"); rg.addColorStop(1, COL);
        c.strokeStyle = rg; c.shadowColor = AC; c.shadowBlur = 30;
        c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke();
        c.lineWidth = 1.5; c.shadowBlur = 0; c.strokeStyle = "rgba(255,255,255,.35)";
        c.beginPath(); c.arc(x, y, r + r * 0.14, Math.PI * 1.05, Math.PI * 1.6); c.stroke();
        c.restore();
      });
      grain(0.07);
    } else if (kind === "orbit") {
      // Planet mit Ring
      lin("#030209", "#0a0716");
      stars(160, 1.2);
      const cx = 930, cy = 350, R = 160, rx = 270, ry = 58, rot = -0.32;
      const ring = (s, e) => {
        c.save(); c.lineWidth = 14; c.globalAlpha = 0.75;
        const rg = c.createLinearGradient(cx - rx, cy, cx + rx, cy); rg.addColorStop(0, "rgba(255,255,255,.05)"); rg.addColorStop(0.5, COL); rg.addColorStop(1, AC);
        c.strokeStyle = rg; c.shadowColor = AC; c.shadowBlur = 20;
        c.beginPath(); c.ellipse(cx, cy, rx, ry, rot, s, e); c.stroke();
        c.lineWidth = 3; c.globalAlpha = 0.5; c.beginPath(); c.ellipse(cx, cy, rx + 26, ry + 8, rot, s, e); c.stroke();
        c.restore();
      };
      ring(Math.PI, Math.PI * 2);
      glow(cx, cy, R * 1.8, AC, 0.45);
      c.save();
      const pl = c.createRadialGradient(cx - R * 0.45, cy - R * 0.5, R * 0.1, cx, cy, R);
      pl.addColorStop(0, "#ffffff"); pl.addColorStop(0.18, COL); pl.addColorStop(0.6, AC); pl.addColorStop(1, "#0a0614");
      c.fillStyle = pl; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();
      // Wolkenbänder
      c.clip(); c.globalAlpha = 0.05; c.fillStyle = "#fff"; c.filter = "blur(3px)";
      for (let i = 0; i < 6; i++) c.fillRect(cx - R, cy - R + 40 + i * 48 + rnd() * 10, R * 2, 6 + rnd() * 8);
      c.restore();
      ring(0, Math.PI);
      grain(0.06);
    } else if (kind === "dots") {
      // Halbton-Punktwelle
      lin("#050409", "#0d0a18");
      glow(980, 340, 480, AC, 0.25);
      const sp = 18;
      for (let x = 420; x <= W; x += sp) {
        for (let y = sp / 2; y <= H; y += sp) {
          const d = Math.hypot(x - 960, y - 340);
          const v = (Math.sin(x / 110 + y / 150) + Math.cos(d / 70)) * 0.5 + 0.5;
          const r = Math.max(0, v * 6.5 - 0.6) * Math.min(1, (x - 420) / 260);
          if (r < 0.4) continue;
          c.globalAlpha = 0.25 + v * 0.7; c.fillStyle = v > 0.6 ? COL : AC;
          c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
        }
      }
      c.globalAlpha = 1;
      grain(0.05);
    } else if (kind === "flow") {
      // seidige Wellen-Linien (modern, abstrakt)
      lin("#04030a", "#0b0818");
      glow(1000, 340, 560, AC, 0.32); glow(1150, win ? 160 : 540, 380, COL, 0.22);
      for (let i = 0; i < 38; i++) {
        const g = c.createLinearGradient(380, 0, W, 0);
        g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(0.45, AC); g.addColorStop(1, COL);
        c.save(); c.strokeStyle = g; c.lineWidth = i % 6 === 0 ? 2 : 1.1; c.globalAlpha = 0.18 + (i % 6 === 0 ? 0.5 : rnd() * 0.3);
        if (i % 6 === 0) { c.shadowColor = AC; c.shadowBlur = 14; }
        c.beginPath();
        for (let x = 380; x <= W + 20; x += 8) {
          const y = 340 + Math.sin(x / 170 + i * 0.11) * (70 + i * 3) + Math.cos(x / 95 - i * 0.21) * 18 + (i - 19) * 6;
          x === 380 ? c.moveTo(x, y) : c.lineTo(x, y);
        }
        c.stroke(); c.restore();
      }
      grain(0.07);
    } else if (kind === "aurora") {
      lin("#020617", "#0b0a1f");
      stars(120, 1.1);
      const bands = [[AC, 200, 0.55], [COL, 300, 0.4], ["#22d3ee", 380, 0.28], ["#ec4899", 250, 0.22]];
      bands.forEach(([col, y0, a], i) => {
        c.save(); c.globalAlpha = a; c.shadowColor = col; c.shadowBlur = 80;
        const g = c.createLinearGradient(0, y0 - 140, 0, y0 + 160); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(0.5, col); g.addColorStop(1, "rgba(0,0,0,0)");
        c.fillStyle = g; c.beginPath(); c.moveTo(300, y0 + 160);
        for (let x = 300; x <= W + 20; x += 30) c.lineTo(x, y0 + Math.sin(x / (140 + i * 30) + i * 1.7) * 70 - (x - 300) * 0.12);
        for (let x = W + 20; x >= 300; x -= 30) c.lineTo(x, y0 + 120 + Math.sin(x / (170 + i * 20) + i) * 50 - (x - 300) * 0.12);
        c.closePath(); c.fill(); c.restore();
      });
    } else if (kind === "minimal") {
      lin("#0a0812", "#171127");
      glow(W, 0, 700, AC, 0.18);
      c.save(); c.globalAlpha = 0.05; c.fillStyle = "#fff"; c.font = "900 520px Inter, 'Segoe UI', Arial, sans-serif"; c.textAlign = "right"; c.textBaseline = "alphabetic";
      c.fillText(win ? "↑" : "↓", W - 40, H - 40); c.restore();
    } else {
      // "pulse" = Mesh (Standard, auch für alte Werte wie "chart"): Farbverlauf-Blobs + Glas-Karten + leuchtende Kugel
      lin("#06040c", "#0e0a1a");
      glow(1000, 120, 540, AC, 0.55); glow(1150, 580, 460, COL, 0.3); glow(720, 660, 380, "#3b82f6", 0.2); glow(1190, 300, 300, "#ec4899", 0.18);
      // Ringe
      c.save(); c.strokeStyle = "#ffffff"; c.lineWidth = 1;
      [[230, 0.12], [310, 0.07], [400, 0.04]].forEach(([r, a]) => { c.globalAlpha = a; c.beginPath(); c.arc(960, 340, r, 0, Math.PI * 2); c.stroke(); });
      c.restore();
      // Glas-Karten (schräg, halbtransparent)
      const glass = (x, y, w, h, rot, a) => {
        c.save(); c.translate(x, y); c.rotate(rot);
        const g = c.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
        g.addColorStop(0, `rgba(255,255,255,${0.13 * a})`); g.addColorStop(1, `rgba(255,255,255,${0.02 * a})`);
        c.fillStyle = g; c.strokeStyle = `rgba(255,255,255,${0.22 * a})`; c.lineWidth = 1.5;
        c.shadowColor = "rgba(0,0,0,.45)"; c.shadowBlur = 40;
        c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, 34); c.fill(); c.shadowBlur = 0; c.stroke();
        c.restore();
      };
      glass(1080, 300, 260, 340, 0.22, 0.7);
      glass(930, 360, 320, 400, -0.14, 1);
      // leuchtende Kugel
      const bx = 1060, by = 170, br = 70;
      c.save(); c.shadowColor = AC; c.shadowBlur = 60;
      const sg = c.createRadialGradient(bx - br * 0.4, by - br * 0.45, br * 0.1, bx, by, br);
      sg.addColorStop(0, "#ffffff"); sg.addColorStop(0.35, COL); sg.addColorStop(1, AC);
      c.fillStyle = sg; c.beginPath(); c.arc(bx, by, br, 0, Math.PI * 2); c.fill(); c.restore();
      grain(0.08);
    }
  }

  // Logo für die Teilen-Karte: als data:-URL laden (eine chrome-extension://-URL würde den Canvas "verschmutzen"
  // und Speichern/Kopieren blockieren)
  let kairosLogo = null;
  try {
    const logoUrl = KX.url("icons/logo.svg");
    if (logoUrl) fetch(logoUrl).then((r) => r.text()).then((svg) => {
      const im = new Image();
      im.onload = () => { kairosLogo = im; };
      im.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    }).catch(() => {});
  } catch (e) { /* ohne Logo weiter */ }

  function drawShare(cv, d) {
    const W = 1200, H = 675;
    cv.width = W; cv.height = H;
    const c = cv.getContext("2d");
    const cs = host ? getComputedStyle(host) : null;
    const v = (n, f) => ((cs && cs.getPropertyValue(n).trim()) || f);
    const AC = v("--p-ac", "#8b5cf6"), UP = v("--p-buy", "#34d399"), DN = v("--p-sell", "#f87171");
    const win = d.pnl >= 0, COL = win ? UP : DN;
    const F = "Inter, 'Segoe UI', Arial, sans-serif";
    const solTxt = (n, signed) => (signed ? (n >= 0 ? "+" : "−") : "") + (Math.abs(n) >= 100 ? Math.abs(n).toFixed(1) : Math.abs(n) >= 1 ? Math.abs(n).toFixed(2) : Math.abs(n).toFixed(3)) + " SOL";
    const pctTxt = (n) => (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(Math.abs(n) < 100 ? 1 : 0) + "%";
    const showSol = cfg.shareSol !== false;

    // 1) Hintergrund
    paintShareBg(c, W, H, cfg.shareBg || "pulse", AC, COL, win, seeded(hashStr(d.sym) + (cfg.shareBg || "").length));
    // 2) Links abdunkeln, damit der Text immer lesbar ist
    const sh = c.createLinearGradient(0, 0, 760, 0);
    sh.addColorStop(0, "rgba(0,0,0,.62)"); sh.addColorStop(0.65, "rgba(0,0,0,.28)"); sh.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = sh; c.fillRect(0, 0, W, H);
    // 3) feiner Rahmen
    c.save(); c.strokeStyle = "rgba(255,255,255,.10)"; c.lineWidth = 2; c.beginPath(); c.roundRect(14, 14, W - 28, H - 28, 26); c.stroke(); c.restore();
    c.textBaseline = "middle"; c.textAlign = "left";
    if (d.month) { drawShareMonth(c, d, W, H, F, AC, UP, DN, COL, showSol, solTxt, pctTxt); return; }

    // Logo + "PAPER TRADE"
    drawBrand(c, AC, F, "PAPER TRADE");
    // Datum rechts oben (in einer kleinen Glas-Pille)
    let when = ""; try { when = new Date(d.at || Date.now()).toLocaleString("en-US", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch (e) {}
    c.font = `600 19px ${F}`;
    const ww = c.measureText(when).width + 32;
    c.fillStyle = "rgba(0,0,0,.4)"; c.beginPath(); c.roundRect(W - 56 - ww, 64, ww, 38, 19); c.fill();
    c.fillStyle = "rgba(255,255,255,.8)"; c.fillText(when, W - 56 - ww + 16, 84);
    drawShareBody(c, d, W, H, F, COL, win, showSol, solTxt, pctTxt, AC);
  }
  // Monats-Karte: Monat, Gesamt-PnL, Winrate, bester/schlechtester Tag + Mini-Kalender rechts
  function drawShareMonth(c, d, W, H, F, AC, UP, DN, COL, showSol, solTxt, pctTxt) {
    // rechte Seite zusätzlich abdunkeln (Mini-Kalender)
    const sr = c.createLinearGradient(W, 0, 560, 0);
    sr.addColorStop(0, "rgba(0,0,0,.45)"); sr.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = sr; c.fillRect(0, 0, W, H);
    drawBrand(c, AC, F, "PAPER · MONTH");

    // Monat
    c.save(); c.shadowColor = "rgba(0,0,0,.6)"; c.shadowBlur = 12;
    c.fillStyle = "#ffffff"; c.font = `900 54px ${F}`;
    c.fillText(d.sym, 60, 182, 560);
    c.restore();

    // Große Pille: Monats-PnL
    const big = showSol ? solTxt(d.pnl, true) : pctTxt(d.pct);
    c.font = `900 72px ${F}`;
    const bw = Math.min(540, c.measureText(big).width + 64);
    c.save(); c.shadowColor = COL; c.shadowBlur = 40;
    const pg = c.createLinearGradient(60, 226, 60 + bw, 330); pg.addColorStop(0, COL); pg.addColorStop(1, hexMix(COL));
    c.fillStyle = pg; c.beginPath(); c.roundRect(60, 226, bw, 104, 22); c.fill(); c.restore();
    c.save(); c.globalAlpha = 0.18; c.fillStyle = "#fff"; c.beginPath(); c.roundRect(64, 230, bw - 8, 44, 18); c.fill(); c.restore();
    c.fillStyle = "#0a0712"; c.fillText(big, 92, 280, bw - 64);

    // Kennzahlen
    const md = (x) => new Date(d.y, d.mo, x.d).toLocaleString("en-US", { month: "short", day: "numeric" });
    const dayVal = (x) => (showSol ? solTxt(x.e.pnl, true) : pctTxt(dayPct(x.e)));
    const rows = [
      ["Win rate", d.wr == null ? "–" : d.wr + "%", "#ffffff"],
      ["Trades", String(d.trades), "#ffffff"],
      ["Best day", d.best ? dayVal(d.best) + "  · " + md(d.best) : "–", d.best ? UP : "#ffffff"],
      ["Worst day", d.worst ? dayVal(d.worst) + "  · " + md(d.worst) : "–", d.worst ? DN : "#ffffff"]
    ];
    if (showSol && d.pct) rows.splice(1, 0, ["Return", pctTxt(d.pct), COL]);
    const py = 356, ph = 20 + rows.length * 42;
    c.save(); c.fillStyle = "rgba(10,7,20,.55)"; c.strokeStyle = "rgba(255,255,255,.12)"; c.lineWidth = 1.5;
    c.beginPath(); c.roundRect(60, py, 520, ph, 18); c.fill(); c.stroke(); c.restore();
    c.save(); c.fillStyle = AC; c.beginPath(); c.roundRect(60, py + 16, 4, ph - 32, 2); c.fill(); c.restore();
    rows.forEach(([k, val, col], i) => {
      const y = py + 31 + i * 42;
      c.font = `500 22px ${F}`; c.fillStyle = "rgba(255,255,255,.62)"; c.fillText(k, 88, y);
      c.font = `800 24px ${F}`; c.fillStyle = col; c.fillText(val, 250, y, 310);
    });

    // Mini-Kalender rechts
    const px = 640, pw = 500, pad = 18, gap = 6, cw = (pw - pad * 2 - gap * 6) / 7, chh = 50, top = 150;
    const nRows = Math.ceil((d.lead + d.cells.length) / 7);
    const phc = pad * 2 + 26 + nRows * chh + (nRows - 1) * gap;
    c.save(); c.fillStyle = "rgba(10,7,20,.6)"; c.strokeStyle = "rgba(255,255,255,.12)"; c.lineWidth = 1.5;
    c.beginPath(); c.roundRect(px, top, pw, phc, 18); c.fill(); c.stroke(); c.restore();
    c.textAlign = "center"; c.font = `700 14px ${F}`; c.fillStyle = "rgba(255,255,255,.55)";
    ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].forEach((t, i) => c.fillText(t, px + pad + i * (cw + gap) + cw / 2, top + pad + 8));
    const vals = d.cells.map((e) => (e ? (showSol ? e.pnl : e.pct) : 0));
    const maxAbs = Math.max(0, ...vals.map(Math.abs));
    d.cells.forEach((e, i) => {
      const slot = d.lead + i, col = slot % 7, row = Math.floor(slot / 7);
      const x = px + pad + col * (cw + gap), y = top + pad + 26 + row * (chh + gap);
      c.save();
      if (e && vals[i] !== 0) {
        c.globalAlpha = 0.22 + 0.68 * (maxAbs > 0 ? Math.abs(vals[i]) / maxAbs : 0);
        c.fillStyle = vals[i] > 0 ? UP : DN;
      } else c.fillStyle = "rgba(255,255,255,.06)";
      c.beginPath(); c.roundRect(x, y, cw, chh, 9); c.fill();
      c.restore();
      c.textAlign = "left"; c.font = `600 12px ${F}`; c.fillStyle = "rgba(255,255,255,.6)"; c.fillText(String(i + 1), x + 6, y + 11);
      if (e) {
        c.textAlign = "center"; c.font = `800 15px ${F}`; c.fillStyle = "#ffffff";
        c.fillText(calTxt(vals[i], !showSol), x + cw / 2, y + 31, cw - 6);
      }
    });
    c.textAlign = "left";

    // Fuß: Name + Hinweis
    const nm = (cfg.shareName || "").trim();
    if (nm) {
      const t = nm.startsWith("@") ? nm : "@" + nm;
      c.font = `800 24px ${F}`;
      const nw = c.measureText(t).width + 32;
      c.fillStyle = "rgba(0,0,0,.45)"; c.beginPath(); c.roundRect(48, H - 62, nw, 40, 20); c.fill();
      c.fillStyle = "#ffffff"; c.fillText(t, 64, H - 41);
    }
    c.textAlign = "right"; c.font = `500 17px ${F}`; c.fillStyle = "rgba(255,255,255,.6)";
    c.fillText("Paper trading · no real trades · Kairos", W - 60, H - 41); c.textAlign = "left";
  }
  // Kairos-Logo (icons/logo.svg; falls noch nicht geladen: einfaches gezeichnetes K) + "KAIROS" + Etikett
  function drawBrand(c, AC, F, tag) {
    if (kairosLogo) { c.save(); c.shadowColor = AC; c.shadowBlur = 22; c.drawImage(kairosLogo, 58, 56, 52, 52); c.restore(); }
    else {
    c.save(); c.translate(60, 58); const ls = 2;
    const lg = c.createLinearGradient(0, 0, 48, 48); lg.addColorStop(0, "#a78bfa"); lg.addColorStop(0.55, AC); lg.addColorStop(1, "#1e0b3d");
    c.shadowColor = AC; c.shadowBlur = 22; c.fillStyle = lg; c.beginPath(); c.roundRect(1, 1, 46, 46, 12); c.fill(); c.shadowBlur = 0;
    c.strokeStyle = "#fff"; c.lineCap = "round"; c.lineWidth = 2.7 * ls;
    c.beginPath(); c.moveTo(7.2 * ls, 5.5 * ls); c.lineTo(7.2 * ls, 18.5 * ls); c.moveTo(8.6 * ls, 12.3 * ls); c.lineTo(15.6 * ls, 6.6 * ls); c.stroke();
    c.globalAlpha = 0.6; c.beginPath(); c.moveTo(10.6 * ls, 12.2 * ls); c.lineTo(16.6 * ls, 18.5 * ls); c.stroke(); c.globalAlpha = 1;
    c.fillStyle = "#fff"; c.shadowColor = "#fff"; c.shadowBlur = 10; c.beginPath(); c.arc(17.3 * ls, 5.4 * ls, 2.3 * ls, 0, Math.PI * 2); c.fill();
    c.restore();
    }
    c.fillStyle = "#ffffff"; c.font = `800 38px ${F}`; c.fillText("KAIROS", 122, 84);
    const tw = c.measureText("KAIROS").width;
    c.font = `700 16px ${F}`;
    const tagW = c.measureText(tag).width + 24;
    c.fillStyle = "rgba(0,0,0,.35)"; c.strokeStyle = AC; c.lineWidth = 1.5;
    c.beginPath(); c.roundRect(122 + tw + 16, 68, tagW, 32, 16); c.fill(); c.stroke();
    c.fillStyle = "#ffffff"; c.fillText(tag, 122 + tw + 28, 85);
  }
  // Rest der Trade-Karte (Ticker, Pille, Kennzahlen, Fuß)
  function drawShareBody(c, d, W, H, F, COL, win, showSol, solTxt, pctTxt, AC) {
    // Ticker + % (oder WIN/LOSS, wenn die Pille schon % zeigt)
    c.save(); c.shadowColor = "rgba(0,0,0,.6)"; c.shadowBlur = 12;
    c.fillStyle = "#ffffff"; c.font = `900 66px ${F}`;
    let sym = "$" + String(d.sym || "?").toUpperCase(); if (sym.length > 14) sym = sym.slice(0, 13) + "…";
    c.fillText(sym, 60, 188);
    const sw = c.measureText(sym).width;
    const top = showSol ? pctTxt(d.pct) : win ? "WIN" : "LOSS";
    c.font = `900 54px ${F}`; c.fillStyle = COL; c.shadowColor = COL; c.shadowBlur = 22;
    c.fillText(top, 60 + sw + 26, 190);
    const pw = c.measureText(top).width;
    c.restore();
    if (d.open) { c.font = `700 18px ${F}`; c.fillStyle = "rgba(255,255,255,.75)"; c.fillText("● OPEN", 60 + sw + 26 + pw + 18, 194); }

    // Große Pille: PnL in SOL (oder % wenn SOL aus) – mit Verlauf und Glow
    const big = showSol ? solTxt(d.pnl, true) : pctTxt(d.pct);
    c.font = `900 84px ${F}`;
    const bw = Math.min(600, c.measureText(big).width + 64);
    c.save(); c.shadowColor = COL; c.shadowBlur = 46;
    const pg = c.createLinearGradient(60, 240, 60 + bw, 360); pg.addColorStop(0, COL); pg.addColorStop(1, hexMix(COL));
    c.fillStyle = pg; c.beginPath(); c.roundRect(60, 240, bw, 120, 22); c.fill(); c.restore();
    c.save(); c.globalAlpha = 0.18; c.fillStyle = "#fff"; c.beginPath(); c.roundRect(64, 244, bw - 8, 50, 18); c.fill(); c.restore();
    c.fillStyle = "#0a0712"; c.fillText(big, 92, 302, bw - 64);

    // Glas-Panel mit Kennzahlen
    const mult = d.invested > 0 ? ((d.out || 0) + (d.value || 0)) / d.invested : null;
    const rows = [];
    if (showSol) rows.push(["Invested", solTxt(d.invested || 0), "#ffffff"]);
    if (showSol) rows.push(d.open ? ["Position", solTxt((d.value || 0) + (d.out || 0)), "#ffffff"] : ["Sold", solTxt(d.out || 0), "#ffffff"]);
    if (d.entryMc) rows.push(["Marketcap", fmtMc(d.entryMc) + "  →  " + fmtMc(d.exitMc), "#ffffff"]);
    if (mult != null && isFinite(mult)) rows.push(["Multiplier", mult.toFixed(mult >= 10 ? 1 : 2) + "x", COL]);
    if (rows.length) {
      const py = 388, ph = 24 + rows.length * 46;
      c.save(); c.fillStyle = "rgba(10,7,20,.55)"; c.strokeStyle = "rgba(255,255,255,.12)"; c.lineWidth = 1.5;
      c.beginPath(); c.roundRect(60, py, 540, ph, 18); c.fill(); c.stroke(); c.restore();
      c.save(); c.fillStyle = AC; c.beginPath(); c.roundRect(60, py + 18, 4, ph - 36, 2); c.fill(); c.restore();
      rows.forEach(([k, val, col], i) => {
        const y = py + 35 + i * 46;
        c.font = `500 24px ${F}`; c.fillStyle = "rgba(255,255,255,.62)"; c.fillText(k, 88, y);
        c.font = `800 27px ${F}`; c.fillStyle = col; c.fillText(val, 290, y);
      });
    }

    // Fuß: Name + Hinweis
    const nm = (cfg.shareName || "").trim();
    if (nm) {
      const t = nm.startsWith("@") ? nm : "@" + nm;
      c.font = `800 24px ${F}`;
      const nw = c.measureText(t).width + 32;
      c.fillStyle = "rgba(0,0,0,.45)"; c.beginPath(); c.roundRect(48, H - 62, nw, 40, 20); c.fill();
      c.fillStyle = "#ffffff"; c.fillText(t, 64, H - 41);
    }
    c.textAlign = "right"; c.font = `500 17px ${F}`; c.fillStyle = "rgba(255,255,255,.6)";
    c.fillText("Paper trading · no real trades · Kairos", W - 60, H - 41); c.textAlign = "left";
  }
  // zweite Verlaufsfarbe der Pille: etwas dunkler (funktioniert für #rrggbb, sonst gleiche Farbe)
  function hexMix(col) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(col).trim());
    if (!m) return col;
    const n = parseInt(m[1], 16), f = (x) => Math.round(x * 0.72);
    return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }

  function openModal(name) { modal = name; histPage = 0; renderModal(true); }
  function closeModal() { modal = null; R.modalHost.textContent = ""; R.modalKey = ""; }

  function renderModal(force) {
    if (!modal || !S) return;
    const st = S.state;
    const closed = st.closed || [];
    const wins = closed.filter((c) => c.pnl > 0).length;
    const equityOpen = Object.entries(st.positions).reduce((a, [m, p]) => a + (M[m] ? M[m].value : Q[m] ? p.tokens * Q[m].priceSol : 0), 0);
    // Trading Settings: nur bei Preset/Seite/An-Aus neu aufbauen (Eingabefelder behalten beim Tippen den Fokus)
    const sig = modal === "calendar" ? `calendar|${calSig(closed)}|${calY}|${calM}|${calSel}|${cfg.paperCalUnit}|${dayKey(Date.now())}`
      : modal === "share" ? "share|" + (shareData && shareData.key) : modal === "trading" ? `trading|${profIdx()}|${tsSide}|${curFx().on}` : modal + "|" + (modal === "history" ? JSON.stringify([closed.length, closed[0] && closed[0].at, Object.keys(st.positions), histTab, histPage, Object.values(st.positions).map((p) => Math.round(p.tokens))]) + Math.round(equityOpen * 100) : Math.round(st.balance * 1000) + "|" + st.deposited);
    if (!force && R.modalKey === sig) return;
    R.modalKey = sig;
    const keepDep = R.depIn ? R.depIn.value : "";
    R.modalHost.textContent = "";
    let box;
    const close = h("button", { class: "ib", on: { click: closeModal } }, "✕");
    const wrap = (title, ...kids) => h("div", { class: "modal", on: { mousedown: (e) => { if (e.target.classList.contains("modal")) closeModal(); } } },
      h("div", { class: "mc" }, h("h3", {}, title, close), ...kids));

    if (modal === "share") {
      // Teilen-Karte: Vorschau + Name + Kopieren/Speichern
      if (!shareData) { closeModal(); return; }
      const cv = h("canvas", { class: "shc" });
      const redraw = () => drawShare(cv, shareData);
      const name = h("input", { type: "text", placeholder: "Your name (e.g. @artur)", value: cfg.shareName || "" });
      name.maxLength = 24;
      name.addEventListener("input", () => { cfg.shareName = name.value; redraw(); });
      name.addEventListener("change", () => save({ shareName: cfg.shareName }));
      const solCb = h("input", { type: "checkbox" }); solCb.checked = cfg.shareSol !== false;
      solCb.addEventListener("change", () => { cfg.shareSol = solCb.checked; save({ shareSol: cfg.shareSol }); redraw(); });
      const fname = () => shareData.month ? `kairos-${shareData.fileTag}.png` : `kairos-${(shareData.sym || "trade").replace(/[^\w-]/g, "")}-${Math.round(shareData.pct)}pct.png`;
      const copyBtn = h("button", { class: "btn", on: { click: () => {
        try {
          const blob = new Promise((res) => cv.toBlob(res, "image/png"));
          navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])
            .then(() => toast("Image copied – paste it e.g. into X/Discord with Ctrl+V", "good"))
            .catch(() => toast("Copying not allowed – use “Save”", "warn"));
        } catch (e) { toast("Copying not possible – use “Save”", "warn"); }
      } } }, "Copy image");
      const dlBtn = h("button", { class: "btn sec", on: { click: () => {
        const a = document.createElement("a"); a.href = cv.toDataURL("image/png"); a.download = fname(); a.click();
      } } }, "Save");
      // Hintergrund-Auswahl + eigenes Bild (wird verkleinert als JPEG in chrome.storage.local gespeichert)
      const file = h("input", { type: "file", accept: "image/*", style: "display:none" });
      const pickImg = () => file.click();
      file.addEventListener("change", () => {
        const f = file.files && file.files[0]; file.value = "";
        if (!f) return;
        if (!/^image\//.test(f.type)) { toast("Please choose an image file", "warn"); return; }
        const rd = new FileReader();
        rd.onload = () => {
          const im = new Image();
          im.onload = () => {
            const t = document.createElement("canvas"); t.width = 1200; t.height = 675;
            drawCover(t.getContext("2d"), im, 0, 0, 1200, 675);
            const url = t.toDataURL("image/jpeg", 0.86);
            KX.set({ shareImg: url });
            cfg.shareBg = "custom"; save({ shareBg: "custom" });
            loadShareImg(url, () => { bgRow(); redraw(); });
            toast("Custom image saved", "good");
          };
          im.onerror = () => toast("Image could not be read", "warn");
          im.src = rd.result;
        };
        rd.readAsDataURL(f);
      });
      const bgBox = h("div", { class: "shg" });
      const dimRow = h("div", { class: "shr" });
      const bgRow = () => {
        bgBox.textContent = "";
        for (const [k, label] of SHARE_BGS) {
          bgBox.append(h("button", { class: (cfg.shareBg || "pulse") === k ? "on" : "", on: { click: () => {
            if (k === "custom" && !shareImg) { pickImg(); return; }
            cfg.shareBg = k; save({ shareBg: k }); bgRow(); redraw();
          } } }, label));
        }
        dimRow.textContent = "";
        dimRow.hidden = cfg.shareBg !== "custom" || !shareImg;
        if (!dimRow.hidden) {
          const val = h("b", {}, (cfg.shareDim || 0) + "%");
          const sl = h("input", { type: "range", min: "0", max: "80", step: "5", value: String(cfg.shareDim || 0) });
          sl.addEventListener("input", () => { cfg.shareDim = parseFloat(sl.value); val.textContent = cfg.shareDim + "%"; redraw(); });
          sl.addEventListener("change", () => save({ shareDim: cfg.shareDim }));
          dimRow.append(h("span", {}, "Darken"), sl, val,
            h("button", { class: "btn sec", on: { click: pickImg } }, "Other image"),
            h("button", { class: "btn sec", title: "Delete custom image", on: { click: () => {
              KX.remove("shareImg");
              loadShareImg("", () => {}); cfg.shareBg = "pulse"; save({ shareBg: "pulse" }); bgRow(); redraw();
            } } }, "✕"));
        }
      };
      bgRow();
      box = wrap("Share PnL", cv,
        h("div", { class: "shl" }, "Background"), bgBox, dimRow, file,
        h("div", { class: "shr" }, name, h("label", { class: "row", title: "Show SOL amounts on the card (off = % only)" }, solCb, h("span", {}, "SOL"))),
        h("div", { class: "shr" }, copyBtn, dlBtn));
      box.firstChild.classList.add("wide");
      R.modalHost.append(box);
      redraw();
      // gespeichertes eigenes Bild nachladen (liegt extra, nicht in cfg)
      KX.get("shareImg").then((o) => loadShareImg(o && o.shareImg, () => { bgRow(); redraw(); }));
      return;
    }
    if (modal === "trading") {
      // Aufbau wie Axiom "Trading Settings": PRESET 1–3, Buy/Sell Settings, Slippage / Priority / Bribe
      const fx = curFx(), side = tsSide;
      const presets = h("div", { class: "ts-pre" }, ...[0, 1, 2].map((i) =>
        h("button", { class: i === profIdx() ? "on" : "", on: { click: () => setProfile(i) } }, "PRESET " + (i + 1))));
      const sw = h("button", { class: "ts-sw" + (fx.on ? " on" : ""), title: fx.on ? "Ausschalten = ganz ohne Fees" : "Turn on = with slippage & fees", on: { click: () => setFx((f) => { f.on = !f.on; }) } }, h("i", {}));
      const mode = h("div", { class: "ts-mode" },
        h("div", {}, h("b", {}, "Slippage & Fees berechnen"),
          h("small", {}, fx.on ? "On: priority + bribe per trade, price impact from liquidity. If it exceeds the slippage, the trade fails."
            : "Off: no fees at all – PnL from market cap only.")), sw);
      const sides = h("div", { class: "ts-side" },
        h("button", { class: "b" + (side === "buy" ? " on" : ""), on: { click: () => { tsSide = "buy"; renderModal(true); } } }, "Buy Settings"),
        h("button", { class: "s" + (side === "sell" ? " on" : ""), on: { click: () => { tsSide = "sell"; renderModal(true); } } }, "Sell Settings"));
      const field = (k, label, icon, step, unit) => {
        const i = h("input", { type: "number", step, min: "0", value: String(fx[side][k]) });
        i.addEventListener("change", () => {
          const v = parseFloat(i.value);
          if (!(v >= 0)) { i.value = String(curFx()[side][k]); return; }
          setFx((f) => { f[side][k] = v; });
        });
        i.addEventListener("keydown", (e) => { if (e.key === "Enter") i.blur(); });
        return h("label", { class: "ts-f" }, h("div", { class: "ts-v" }, i, unit ? h("span", {}, unit) : null), h("small", {}, icon + " " + label));
      };
      box = wrap("Trading Settings", presets, mode, sides,
        h("div", { class: "ts-row" + (fx.on ? "" : " off") }, field("slip", "SLIPPAGE", "⇅", "1", "%"), field("prio", "PRIORITY", "⛽", "0.0001"), field("tip", "BRIBE", "◈", "0.0001")),
        h("div", { class: "info" }, `Applies to preset ${profIdx() + 1}, buy and sell separately – also for TP/SL and limit buy. Takes effect from the next buy or sell.`));
      box.firstChild.classList.add("hx");
    } else if (modal === "wallet") {
      R.depIn = h("input", { class: "wx-in", type: "number", step: "any", min: "0", placeholder: "Amount", value: keepDep });
      const add = (n) => () => { R.depIn.value = String((parseFloat(R.depIn.value) || 0) + n); R.depIn.focus(); };
      let sure = false;
      const reset = h("button", { class: "hx-clear" }, "Reset balance");
      reset.addEventListener("click", async () => {
        if (!sure) { sure = true; reset.textContent = "Sure? Click again"; setTimeout(() => { sure = false; reset.textContent = "Reset balance"; }, 3000); return; }
        await send({ type: "paperReset" }); toast("Account reset", "good"); R.depIn = null; tick();
      });
      const deposit = async () => {
        const a = parseFloat(R.depIn.value);
        const r = await send({ type: "paperDeposit", amount: a });
        toast(r && r.ok ? `+${a} SOL deposited` : "Invalid amount", r && r.ok ? "good" : "warn");
        R.depIn.value = ""; tick();
      };
      R.depIn.addEventListener("keydown", (e) => { if (e.key === "Enter") deposit(); });
      // Ergebnis seit Einzahlung (Equity − Eingezahlt) – Wert mit +/− → ohne Logo
      const equity = st.balance + equityOpen, diff = equity - st.deposited;
      const diffPct = st.deposited > 0 ? (diff / st.deposited) * 100 : null;
      const hero = h("div", { class: "hx-hero " + (diff > 0.0005 ? "up" : diff < -0.0005 ? "dn" : "") },
        h("small", {}, "Total (equity)"),
        h("div", { class: "hx-big" }, solIcon(), fmt(equity)),
        h("div", { class: "wx-sub" },
          h("span", { class: diff > 0.0005 ? "g" : diff < -0.0005 ? "r" : "" }, sgn(diff) + " SOL"),
          diffPct != null ? h("span", { class: "hx-pct " + (diff > 0.0005 ? "g" : diff < -0.0005 ? "r" : "") }, (diffPct >= 0 ? "+" : "−") + Math.abs(diffPct).toFixed(Math.abs(diffPct) < 10 ? 1 : 0) + "%") : null,
          h("small", {}, "since deposit")));
      const stats = h("div", { class: "hx-stats" },
        h("div", {}, h("small", {}, "Cash"), h("b", {}, solIcon(), fmt(st.balance))),
        h("div", {}, h("small", {}, "In positions"), h("b", {}, solIcon(), fmt(equityOpen))),
        h("div", {}, h("small", {}, "Deposited"), h("b", {}, solIcon(), fmt(st.deposited))));
      const dep = h("div", { class: "wx-dep" },
        h("small", {}, "Deposit paper SOL"),
        h("div", { class: "wx-field" }, solIcon(), R.depIn, h("span", { class: "wx-unit" }, "SOL")),
        h("div", { class: "wx-chips" }, ...[1, 3, 5, 10].map((n) => h("button", { on: { click: add(n) } }, "+" + n))),
        h("button", { class: "wx-go", on: { click: deposit } }, "Deposit"));
      const histLink = h("button", { class: "wx-link", on: { click: () => openModal("history") } },
        h("span", {}, "Trade History"), h("small", {}, `${closed.length} Trade${closed.length === 1 ? "" : "s"}`), h("span", { class: "wx-ar" }, "›"));
      const calLink = h("button", { class: "wx-link", on: { click: openCal } },
        h("span", {}, "PnL Calendar"), h("small", {}, "per day"), h("span", { class: "wx-ar" }, "›"));
      box = wrap("Wallet", hero, stats, dep, histLink, calLink, reset);
      box.firstChild.classList.add("hx");
    } else if (modal === "calendar") {
      // PnL-Kalender: Monatsansicht Mo–So, Tageswerte aus dem Cache (calDays)
      const days = calDays(closed);
      const usePct = cfg.paperCalUnit === "%";
      const r = calMonth(days, calY, calM), now = new Date(), todayK = dayKey(Date.now());
      const atNow = calY > now.getFullYear() || (calY === now.getFullYear() && calM >= now.getMonth());
      const cls = (n) => (n > 0 ? "g" : n < 0 ? "r" : "");
      const step = (k) => { const t = new Date(calY, calM + k, 1); calY = t.getFullYear(); calM = t.getMonth(); calSel = null; renderModal(true); };
      const unitBtn = (u) => h("button", { class: (usePct ? "%" : "SOL") === u ? "on" : "", on: { click: () => { cfg.paperCalUnit = u; save({ paperCalUnit: u }); renderModal(true); } } }, u);
      const nav = h("div", { class: "cal-nav" },
        h("button", { title: "Previous month", on: { click: () => step(-1) } }, "‹"),
        h("b", {}, new Date(calY, calM, 1).toLocaleString("en-US", { month: "long", year: "numeric" })),
        h("button", { title: "Next month", disabled: atNow, on: { click: () => { if (!atNow) step(1); } } }, "›"),
        h("div", { class: "cal-u", title: "Daily value in SOL or %" }, unitBtn("SOL"), unitBtn("%")));
      const hero = h("div", { class: "hx-hero " + (r.tot > 0 ? "up" : r.tot < 0 ? "dn" : "") },
        h("small", {}, "Month PnL (realized)"),
        h("div", { class: "hx-big " + cls(r.tot) }, (r.n ? sgn(r.tot) : "0") + " SOL",
          r.pct != null ? h("span", { class: "hx-pct " + cls(r.tot), style: "margin-left:8px;font-size:11px;vertical-align:middle" }, sgnPct(r.pct)) : null));
      const md = (x) => new Date(calY, calM, x.d).toLocaleString("en-US", { month: "short", day: "numeric" });
      const stats = h("div", { class: "cal-st" },
        h("div", {}, h("small", {}, "Trades"), h("b", {}, String(r.n)), h("i", {}, "")),
        h("div", {}, h("small", {}, "Win rate"), h("b", {}, r.wr == null ? "–" : r.wr + "%"), h("i", {}, r.n ? `${r.wins} W · ${r.n - r.wins} L` : "")),
        h("div", {}, h("small", {}, "Best day"), h("b", { class: r.best ? "g" : "" }, r.best ? sgn(r.best.e.pnl) : "–"), h("i", {}, r.best ? md(r.best) : "")),
        h("div", {}, h("small", {}, "Worst day"), h("b", { class: r.worst ? "r" : "" }, r.worst ? sgn(r.worst.e.pnl) : "–"), h("i", {}, r.worst ? md(r.worst) : "")));

      // Raster: Wochentage, Leerfelder vor dem 1., dann die Tage
      const val = (e) => (usePct ? dayPct(e) : e.pnl);
      let maxAbs = 0;
      for (const e of r.cells) if (e) maxAbs = Math.max(maxAbs, Math.abs(val(e)));
      const grid = h("div", { class: "cal-g" }, ...["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((t) => h("div", { class: "cal-wd" }, t)));
      for (let i = 0; i < r.lead; i++) grid.append(h("div", { class: "cal-d x" }));
      r.cells.forEach((e, i) => {
        const k = ymd(calY, calM, i + 1);
        const c0 = "cal-d" + (k === todayK ? " t" : "") + (k === calSel ? " s" : "");
        if (!e) { grid.append(h("div", { class: c0 + (k > todayK ? " f" : " e") }, h("span", { class: "n" }, String(i + 1)))); return; }
        const v = val(e), mix = Math.round(14 + 52 * (maxAbs > 0 ? Math.abs(v) / maxAbs : 0));
        const col = v > 0 ? "var(--p-buy,#34d399)" : v < 0 ? "var(--p-sell,#f87171)" : null;
        const style = col ? `background:color-mix(in srgb,${col} ${mix}%,var(--p-bg2,#120e1f));border-color:color-mix(in srgb,${col} ${Math.min(90, mix + 20)}%,var(--p-ln,#231c3a))` : null;
        grid.append(h("button", { class: c0, style, title: `${sgn(e.pnl)} SOL · ${sgnPct(dayPct(e))} · ${e.wins}/${e.n} wins`,
          on: { click: () => { calSel = calSel === k ? null : k; renderModal(true); } } },
          h("span", { class: "n" }, String(i + 1)), h("b", {}, calTxt(v, usePct)), h("small", {}, e.n + (e.n === 1 ? " trade" : " trades"))));
      });

      // Klick auf einen Tag: Trades dieses Tages (Klick auf einen Coin → Coin-Seite auf Axiom)
      let dayBox = null;
      const sel = calSel && Math.floor(calSel / 100) === calY * 100 + calM + 1 ? days.get(calSel) : null;
      if (sel) {
        const tm = (t) => { try { return new Date(t).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } };
        const pill = (p) => (p == null || !isFinite(p) ? null : h("span", { class: "hx-pct " + cls(p) }, sgnPct(p)));
        const list = h("div", { class: "hx-list" });
        for (const c of sel.list) list.append(h("div", { class: "hx-row cal-row", title: c.demo ? "Demo trade" : "Open coin page on Axiom", on: { click: () => openCoin(c) } },
          h("div", { class: "hx-av" }, (cleanSym(c.symbol) || "?").slice(0, 1).toUpperCase()),
          h("div", { class: "hx-mid" },
            h("div", { class: "hx-t" }, h("b", {}, cleanSym(c.symbol) || short(c.mint || "????????")), c.demo ? h("span", { class: "hx-ca" }, "demo") : null),
            h("small", {}, tm(c.at) + " · MC " + fmtMc(c.entryMc) + " → " + fmtMc(c.avgSellMc))),
          h("div", { class: "hx-r" }, h("b", { class: cls(c.pnl) }, sgn(c.pnl) + " SOL"), pill(c.pct))));
        dayBox = h("div", { class: "cal-day" },
          h("div", { class: "cal-dh" }, h("b", {}, new Date(calY, calM, calSel % 100).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric" })),
            h("span", {}, `${sel.n} trade${sel.n === 1 ? "" : "s"} · `, h("b", { class: cls(sel.pnl) }, sgn(sel.pnl) + " SOL"))),
          list);
      }
      const shareBtn = h("button", { class: "btn", on: { click: () => {
        if (!r.n) { toast("No closed trades in this month", "warn"); return; }
        openShare(shareFromMonth(r));
      } } }, "⤴  Share month");
      const demo = calCache.demo > 0 ? h("div", { class: "cal-demo" }, `Contains ${calCache.demo} demo trades (debug) – turn off “Calendar demo trades” in the Kairos popup to remove them`) : null;
      box = wrap("PnL Calendar", nav, hero, stats, grid, dayBox, demo, shareBtn);
      box.firstChild.classList.add("hx", "cal");
    } else if (modal === "history") {
      const total = closed.reduce((a, c) => a + c.pnl, 0);
      const rows = Object.entries(st.positions);
      const losses = closed.length - wins;
      const wr = closed.length ? Math.round((wins / closed.length) * 100) : null;
      const cls = (n) => (n > 0 ? "g" : n < 0 ? "r" : "");
      const copyCa = (m) => (e) => { e.stopPropagation(); navigator.clipboard && navigator.clipboard.writeText(m).then(() => toast("CA copied", "good")).catch(() => {}); };
      const when = (t) => { try { return new Date(t).toLocaleString("en-US", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } };
      const pctPill = (p) => (p == null || !isFinite(p) ? null : h("span", { class: "hx-pct " + cls(p) }, (p >= 0 ? "+" : "−") + Math.abs(p).toFixed(Math.abs(p) < 10 ? 1 : 0) + "%"));
      const avatar = (sym) => h("div", { class: "hx-av" }, (cleanSym(sym) || "?").slice(0, 1).toUpperCase());

      // Große PnL-Karte (grün/rot getönt) + drei Kennzahlen
      const hero = h("div", { class: "hx-hero " + (total > 0 ? "up" : total < 0 ? "dn" : "") },
        h("small", {}, "Total PnL"),
        h("div", { class: "hx-big " + cls(total) }, sgn(total) + " SOL"),
        h("small", {}, closed.length ? `from ${closed.length} closed trade${closed.length === 1 ? "" : "s"} · ${wins} winners · ${losses} losers` : "No closed trades yet"));
      const stats = h("div", { class: "hx-stats" },
        h("div", {}, h("small", {}, "Win Rate"), h("b", {}, wr == null ? "–" : wr + "%"),
          h("div", { class: "hx-bar" }, h("i", { style: `width:${wr || 0}%` }))),
        h("div", {}, h("small", {}, "Trades"), h("b", {}, String(closed.length))),
        h("div", {}, h("small", {}, "Active"), h("b", {}, String(rows.length))));

      // Umschalter Aktiv | Vergangen (mit Anzahl)
      const tab = (key, label, n) => h("button", { class: histTab === key ? "on" : "", on: { click: () => { histTab = key; histPage = 0; renderModal(true); } } },
        label, h("span", { class: "hx-n" }, String(n)));
      const tabs = h("div", { class: "hx-seg" }, tab("active", "Active", rows.length), tab("past", "Past", closed.length));

      const list = h("div", { class: "hx-list" });
      const empty = (icon, text) => h("div", { class: "hx-empty" }, h("div", { class: "hx-ei" }, icon), h("span", {}, text));
      let pager = null;
      if (histTab === "active") {
        if (!rows.length) list.append(empty("◌", "No open trades"));
        for (const [m, p] of rows) {
          const mk = M[m], pnl = mk ? mk.pnl : null;
          list.append(h("div", { class: "hx-row" },
            avatar(p.symbol),
            h("div", { class: "hx-mid" },
              h("div", { class: "hx-t" }, h("b", {}, cleanSym(p.symbol) || "?"), h("button", { class: "hx-ca", title: "Copy CA", on: { click: copyCa(m) } }, short(m))),
              h("small", {}, "Stake " + fmt(p.costSol) + " SOL")),
            h("div", { class: "hx-r" }, h("b", { class: cls(pnl) }, pnl == null ? "–" : sgn(pnl) + " SOL"), pctPill(mk ? mk.pct : null)),
            h("button", { class: "hx-sh", title: "Share PnL card", on: { click: () => { if (mk) openShare(shareFromOpen(m, p, mk)); else toast("No price for this coin yet", "warn"); } } }, "⤴"),
            h("button", { class: "hx-del", title: "Discard position (without selling)", on: { click: async () => { await send({ type: "paperDelete", mint: m }); tick(); } } }, "✕")));
        }
      } else {
        const pages = Math.max(1, Math.ceil(closed.length / 5));
        histPage = Math.min(histPage, pages - 1);
        if (!closed.length) list.append(empty("◷", "No completed trades yet"));
        closed.slice(histPage * 5, histPage * 5 + 5).forEach((c) => list.append(h("div", { class: "hx-row" },
          avatar(c.symbol),
          h("div", { class: "hx-mid" },
            h("div", { class: "hx-t" }, h("b", {}, cleanSym(c.symbol) || "?"), h("button", { class: "hx-ca", title: "Copy CA", on: { click: copyCa(c.mint) } }, short(c.mint))),
            h("small", {}, when(c.at) + (c.solIn > 0 ? " · stake " + fmt(c.solIn) + " SOL" : ""))),
          h("div", { class: "hx-r" }, h("b", { class: cls(c.pnl) }, sgn(c.pnl) + " SOL"), pctPill(c.pct)),
          h("button", { class: "hx-sh", title: "Share PnL card", on: { click: () => openShare(shareFromClosed(c)) } }, "⤴"))));
        if (pages > 1) pager = h("div", { class: "hx-pg" },
          h("button", { disabled: histPage === 0, on: { click: () => { if (histPage > 0) { histPage--; renderModal(true); } } } }, "‹"),
          h("span", {}, `${histPage + 1} / ${pages}`),
          h("button", { disabled: histPage >= pages - 1, on: { click: () => { if (histPage < pages - 1) { histPage++; renderModal(true); } } } }, "›"));
      }
      // Löschen mit Sicherheitsabfrage (zweiter Klick innerhalb von 3 s)
      let sureClr = false;
      const clr = h("button", { class: "hx-clear" }, "Clear history");
      clr.addEventListener("click", async () => {
        if (!sureClr) { sureClr = true; clr.textContent = "Sure? Click again"; setTimeout(() => { sureClr = false; clr.textContent = "Clear history"; }, 3000); return; }
        await send({ type: "paperClearHistory" }); toast("History cleared", "good"); tick();
      });
      box = wrap("Trade History", hero, stats, tabs, list, pager, clr);
      box.firstChild.classList.add("hx");
    } else {
      const slider = (label, key, min, max, step, suffix) => {
        const val = h("b", {}, cfg[key] + suffix);
        const i = h("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(cfg[key]) });
        i.addEventListener("input", () => { cfg[key] = parseFloat(i.value); val.textContent = cfg[key] + suffix; });
        i.addEventListener("change", () => { save({ [key]: cfg[key] }); layout(); });
        return h("div", { class: "set" }, h("span", {}, label), h("span", { class: "row" }, i, val));
      };
      const check = (label, key) => {
        const i = h("input", { type: "checkbox" }); i.checked = !!cfg[key];
        i.addEventListener("change", () => { cfg[key] = i.checked; save({ [key]: i.checked }); render(); });
        return h("div", { class: "set" }, h("span", {}, label), i);
      };
      box = wrap("Settings",
        slider("Execution delay", "paperDelay", 0, 5, 1, "s"),
        slider("Widget size", "paperWidget", 60, 120, 5, "%"),
        check("Live PnL card", "paperLivePnl"),
        check("PnL Tracker (Balance + PNL)", "paperTracker"),
        check("Trade sounds", "paperSound"),
        check("Show PnL card after trade ends", "shareAuto"),
        check("Avg lines on the Axiom chart", "paperChartLines"),
        slider("Volume", "paperVol", 0, 100, 5, "%"),
        h("button", { class: "btn sec", on: { click: () => { cfg.paperSize = null; save({ paperSize: null }); layout(); drawChart(); } } }, "Reset panel size"),
        h("div", { class: "info" }, "Fee, price impact, starting balance and color theme are in the Kairos popup (extension icon). Panel size: drag the edges/corners."));
    }
    R.modalHost.append(box);
  }

  // ---------- Rendern ----------
  // Aktueller Kurs des offenen Coins: Seitenkurs vom 1-Sekunden-Takt (LIVE), sonst der letzte Tick (Q)
  let LIVE = null;
  const curQuote = () => (LIVE && LIVE.mint === mint && Date.now() - LIVE.at < 3500 ? LIVE : (mint && Q[mint]) || null);

  // gleiche Rechnung wie markOne() im Hintergrund (pnl.js): value = Einsatz × MC/Einstiegs-MC, PnL = value − Einsatz
  function localMark(pos, q) {
    if (!pos || !q || !(pos.costSol > 0)) return null;
    // PnL über den ganzen Trade: verkauft + Restwert − gekauft (gleiche Funktion wie die Engine)
    const t = globalThis.PulsarPnl && globalThis.PulsarPnl.trade(pos.solIn, pos.solOut, pos.costSol, pos.entryMc, Number(q.mcapUsd), Math.max(0, (pos.fees || 0) - (pos.feesIn || 0)));   // nur alte Fees extra, neue stecken in solIn/solOut
    if (!t) return null;
    return { value: t.value, remaining: t.value, stake: pos.costSol, pnl: t.pnl, pct: t.pct, pricePct: t.pricePct, mc: q.mcapUsd, entryMc: pos.entryMc };
  }
  // "+0.30 SOL" / "−0.30 SOL" (USD-Umschalter wird beachtet) und "(+10.0 %)"
  const pnlAmt = (n) => (cfg.paperUnit === "USD" ? money(n, true) : (n >= 0 ? "+" : "−") + (Math.abs(n) >= 0.01 || n === 0 ? Math.abs(n).toFixed(2) : fmtSig(Math.abs(n))) + " SOL");
  const pnlPct = (n) => `(${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(Math.abs(n) < 10 ? 1 : 0)}%)`;   // kompakt für die Leiste

  // Statistikleiste + PNL CHANGE-Karte (wird zusätzlich jede Sekunde aus dem Seitenkurs aufgerufen)
  function renderLive() {
    if (!R.bar || !S || !mint) return;
    const pos = S.state.positions[mint] || null, q = curQuote();
    const mk = localMark(pos, q);
    // Keine offene Position → letzter geschlossener Trade auf diesem Coin bleibt stehen (bis zum nächsten Kauf)
    const done = !pos ? (S.state.closed || []).find((c) => c.mint === mint) || null : null;
    // Summenleiste: gekauft | verkauft | Restwert | PnL (%)
    setAmt(R.stB, pos ? pos.solIn : done ? done.solIn : 0);
    setAmt(R.stS, pos ? pos.solOut : done ? done.solOut : 0);
    if (mk || !pos) setAmt(R.stR, mk ? mk.remaining : 0); else setAmt(R.stR, null, "Price …");
    R.pnl.hidden = !cfg.paperLivePnl;
    const pv = mk ? { pnl: mk.pnl, pct: mk.pct } : done ? { pnl: done.pnl, pct: done.pct } : null;
    R.pnlV.className = pv ? (pv.pnl > 0 ? "g" : pv.pnl < 0 ? "r" : "") : "";
    R.pnlV.textContent = pv ? `${pnlAmt(pv.pnl)} ${pnlPct(pv.pct)}` : pos ? "Price …" : (cfg.paperUnit === "USD" ? "+$0" : "+0 SOL") + " (+0 %)";
    R.pnl.title = done ? "Result of the closed trade (sold − bought)" : "Live PnL: sold + remaining value − bought (fees included)";
    R.share.hidden = !pv;
    R.share.className = "shb" + (pv ? (pv.pnl > 0 ? " g" : pv.pnl < 0 ? " r" : "") : "");
    if (pv) R.share.textContent = `⤴  Share PnL  ${pnlPct(pv.pct)}`;
    // Position rechts in der Sell-Kopfzeile: Ticker • Restwert
    const qq = q || (PQ && PQ.mint === mint ? PQ : null);
    const sym = cleanSym(PQ && PQ.mint === mint && PQ.symbol) || cleanSym(Q[mint] && Q[mint].symbol) || cleanSym(pos && pos.symbol) || cleanSym(done && done.symbol) || short(mint);
    R.posInfo.textContent = `${sym} • ${pos ? (mk ? money(mk.remaining) : "Price …") : done ? "closed" : "no position"}`;
    R.posInfo.title = pos ? `Stake ${money(pos.costSol)}` : "";
    // Kontrollzeile: Einstieg MC → jetzt MC (bzw. Kurs-Status / Ergebnis des geschlossenen Trades)
    R.pnlF.textContent = !(qq && qq.mcapUsd) ? (tickedFor === mint ? "Price not readable – reload the page" : "Loading price …")
      : pos ? `Entry MC ${fmtMc(pos.entryMc)} → now MC ${fmtMc(q && q.mcapUsd)}`
      : done ? `Trade closed · entry MC ${fmtMc(done.entryMc)}${done.avgSellMc ? " → avg sell MC " + fmtMc(done.avgSellMc) : ""}`
      : `MC ${fmtMc(qq.mcapUsd)}`;
    // Fees (Prio + Bribe + Slippage) – stecken im PnL, nicht im angezeigten MC
    const feesPaid = pos ? pos.fees : done ? done.fees : 0;
    if (feesPaid > 0 && qq && qq.mcapUsd) R.pnlF.textContent += ` · Fees paid: ${fmtSig(feesPaid)} SOL`;
    R.pnlF.title = "Entry market cap at the real price (fees only reduce tokens / proceeds and show in the PnL)";
    // Warnungen: nur wenn es welche gibt
    R.pnlS.textContent = "";
    if (tickErr) R.pnlS.append(h("div", {}, "⚠ Not up to date: " + tickErr));
    if (pos && !(pos.entryMc >= (pos.site === "terminal" ? 1e-9 : MIN_MC))) R.pnlS.append(h("div", {}, "⚠ Entry MC misread (old version) – discard the position in Trade History with 🗑 and buy again"));
    R.pnlS.hidden = !R.pnlS.childNodes.length;
    R.init.disabled = !pos;
    renderImpact(pos, mk ? mk.value : null);
    renderTracker();
  }

  // ---------- PnL-Tracker: Balance (Cash) + PNL aller Trades (geschlossen + offen live) seit dem letzten ↺ ----------
  const trkOn = () => !!(cfg.enabled && cfg.paper && cfg.paperTracker && S);
  function trackerTotal() {
    if (!S) return 0;
    const st = S.state;
    let t = (st.closed || []).reduce((a, c) => a + (Number(c.pnl) || 0), 0);
    for (const [m, p] of Object.entries(st.positions)) {
      const mk = m === mint ? localMark(p, curQuote()) : null;   // offener Coin: sekündlicher Seitenkurs
      t += Number(mk ? mk.pnl : M[m] ? M[m].pnl : 0) || 0;
    }
    return t;
  }
  function setTrk(el, text, cls) {
    if (el.dataset.v === text + cls) return;
    el.dataset.v = text + cls; el.className = cls; el.textContent = "";
    el.append(solIcon(), text);
  }
  function renderTracker() {
    if (!R.trk) return;
    R.trk.hidden = !trkOn();
    if (R.trk.hidden) return;
    const p = cfg.paperTrkPos;
    if (p && p.l != null) { R.trk.style.left = clamp(p.l, 0, innerWidth - 60) + "px"; R.trk.style.top = clamp(p.t, 0, innerHeight - 30) + "px"; R.trk.style.bottom = "auto"; }
    else { R.trk.style.left = "16px"; R.trk.style.bottom = "16px"; R.trk.style.top = "auto"; }
    const bal = Number(S.state.balance) || 0;
    setTrk(R.trkBal, Math.abs(bal) >= 1000 ? bal.toFixed(1) : bal.toFixed(3), "");
    const pnl = trackerTotal() - (Number(cfg.paperTrkBase) || 0);
    const z = Math.abs(pnl) < 0.005;
    setTrk(R.trkPnl, z ? "0.00" : (pnl > 0 ? "+" : "−") + Math.abs(pnl).toFixed(2), z ? "" : pnl > 0 ? "g" : "r");
  }

  function render() {
    const show = cfg.enabled && cfg.paper && !!mint;
    if (!show) {
      if (R.w) R.w.style.display = "none"; if (modal) closeModal(); clearChartLines();
      // Tracker auch ohne Coin-Seite (z. B. Pulse) zeigen
      if (trkOn()) { if (!host) ensureToast(); if (!host.isConnected) document.documentElement.append(host); }
      renderTracker();
      return;
    }
    if (!host) build();
    if (!host.isConnected) document.documentElement.append(host);   // falls die Seite den Knoten entfernt hat
    R.w.style.display = "";
    layout();
    if (!S) { R.bal.textContent = "…"; return; }
    const st = S.state;

    if (R.bal.dataset.v !== String(st.balance)) { R.bal.dataset.v = String(st.balance); R.bal.textContent = ""; R.bal.append(solIcon(), fmt(st.balance)); }
    R.bal.title = `Wallet & Trades · Cash ${fmt(st.balance)} SOL`;
    const fxOn = curFx().on;
    R.profs.forEach((b, i) => {
      const on = i === profIdx();
      b.classList.toggle("on", on);
      b.title = on ? `Preset ${i + 1} (active, Shift+${i + 1}) · ${fxOn ? "with slippage & fees" : "no fees"} · click for Trading Settings`
        : `Switch to preset ${i + 1} (Shift+${i + 1})`;
    });
    fillPresets(R.buyPre, "buy");
    fillPresets(R.sellPre, "sell");
    syncChips();

    renderLive();
    drawChart();
    pushChartLines(true);

    // TP/SL vorbefüllen, wenn sich die gespeicherte Order (oder ohne Order: das Preset) geändert hat
    const o = st.orders[mint];
    const dt = o ? null : profiles()[profIdx()].tpsl;
    const oSig = JSON.stringify([o || null, dt]);
    if (R.ordMint !== mint || R.ordSig !== oSig) {
      R.ordMint = mint; R.ordSig = oSig;
      R.tp.value = o && o.tp ? o.tp.pct : dt && dt.tp > 0 ? dt.tp : ""; R.tps.value = o && o.tp ? o.tp.sell : dt ? dt.tps : "100";
      R.sl.value = o && o.sl ? o.sl.pct : dt && dt.sl > 0 ? dt.sl : ""; R.sls.value = o && o.sl ? o.sl.sell : dt ? dt.sls : "100";
    }

    // Limit-Orders (dieser Coin)
    R.lims.textContent = "";
    for (const l of st.limits.filter((x) => x.mint === mint)) {
      R.lims.append(h("div", { class: "ol" }, h("span", {}, `${l.sol} SOL @ MC ≤ ${fmtMc(l.targetMc)}`), h("button", { on: { click: async () => { await send({ type: "paperDelLimit", id: l.id }); tick(); } } }, "✕")));
    }

    // Andere Positionen
    const others = Object.entries(st.positions).filter(([m]) => m !== mint);
    const sig = JSON.stringify(others.map(([m]) => [m, M[m] ? Math.round(M[m].pnl * 1000) : 0]));
    if (R.othSig !== sig) {
      R.othSig = sig; R.others.textContent = "";
      if (others.length) R.others.append(h("div", { class: "lb" }, "Other positions"));
      for (const [m, p] of others) {
        const d = M[m] ? M[m].pnl : null;
        R.others.append(h("div", { class: "ol" }, h("span", {}, p.symbol || short(m)), h("span", { class: d == null ? "" : d >= 0 ? "g" : "r" }, d == null ? "–" : sgn(d)),
          h("button", { on: { click: () => act(() => sellOne(m, 100)) } }, "All")));
      }
    }
    renderModal(false);
  }

  // ---------- Takt ----------
  let ticking = false, tickAgain = false, tickErr = "", tickFails = 0;
  async function tick() {
    if (!cfg.enabled || !cfg.paper) return;
    if (ticking) { tickAgain = true; return; }   // z. B. direkt nach einem Kauf: danach sofort nochmal
    ticking = true; tickAgain = false;
    try {
      const m0 = mint;
      const r = await send({ type: "paperTick", mints: m0 ? [m0] : [], pageQuote: await pageQuoteFor(m0) });
      if (!r || !r.ok) {
        // Erweiterung neu geladen, ohne die Seite neu zu laden → Verbindung weg; sonst nach 2 Fehlschlägen melden
        if (!KX.alive()) return;   // Toast kommt aus KX, keine weiteren Aufrufe
        tickFails++;
        if (tickFails >= 2) { tickErr = (r && r.error) || "no response from background"; if (S) render(); }
        return;
      }
      tickFails = 0; tickErr = "";
      if (m0 && m0 === mint) tickedFor = m0;
      S = r; Q = r.quotes || {}; M = r.marks || {};
      // Trade gerade komplett geschlossen (Sell 100 %, TP/SL …) → PnL-Karte automatisch zeigen
      const c0 = (r.state && r.state.closed || [])[0];
      if (lastClosedAt == null) lastClosedAt = c0 ? c0.at : 0;   // beim ersten Tick alte Trades nicht aufpoppen lassen
      else if (c0 && c0.at > lastClosedAt) {
        lastClosedAt = c0.at;
        if (!c0.demo && cfg.shareAuto !== false && document.visibilityState === "visible" && host && R.w && R.w.style.display !== "none") openShare(shareFromClosed(c0));
      }
      for (const [m, q] of Object.entries(Q)) pushSample(m, q.mcapUsd);
      for (const ev of r.events || []) { beep(ev.good ? "win" : "loss"); ensureToast(); toast(ev.text, ev.good ? "good" : "warn"); }
      render();
    } finally {
      ticking = false;
      if (tickAgain) setTimeout(tick, 0);
    }
  }
  function ensureToast() { if (!host) { build(); R.w.style.display = "none"; } }

  // ---------- Live-Takt (1 s): REMAINING + PnL aus dem aktuellen Seitenkurs ----------
  // Liest nur die Marketcap (Header bzw. Tab-Titel) – ohne Holder-Tabelle, damit es billig bleibt.
  async function livePrice() {
    const m = mint;
    const mc = pageMc();
    if (!m || m !== mint || !mc || !(mc.usd > 0)) return null;
    const su = await solUsd();                       // nur für priceSol (Anzeige); der PnL braucht ihn nicht
    if (m !== mint) return null;
    const prev = Q[m] || {};
    return { mint: m, mcapUsd: mc.usd, priceSol: su > 0 ? mc.usd / su / 1e9 : null, liqSol: prev.liqSol || 0, at: Date.now() };
  }
  let liveBusy = false;
  KX.every(async () => {
    if (liveBusy || !cfg.enabled || !cfg.paper || !mint || !S || !R.w || document.hidden) return;
    liveBusy = true;
    try {
      const lp = await livePrice();
      if (!lp) return;
      LIVE = lp;
      pushSample(lp.mint, lp.mcapUsd);
      renderLive();
      if (R.chartBody && !R.chartBody.hidden) drawChart();
      pushChartLines();
    } catch (e) { /* nächste Sekunde */ } finally { liveBusy = false; }
  }, 1000);

  // alle 2 s aktualisieren (Live-PnL); im Hintergrund-Tab nur, wenn TP/SL/Limits laufen
  KX.every(async () => {
    if (!cfg.enabled || !cfg.paper) { if (R.w) R.w.style.display = "none"; renderTracker(); return; }
    await resolveCurrent();
    if (!mint && R.w) R.w.style.display = "none";
    if (document.hidden && !(S && (Object.keys(S.state.orders).length || S.state.limits.length))) return;
    tick();
  }, 2000);
  // schnelle Erst-Erkennung beim Seitenwechsel
  let lastHref = location.href;
  KX.every(async () => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    if (!licOk || !cfg.enabled || !cfg.paper) return;
    mint = null; mintAt = 0; render();
    await resolveCurrent(); tick();
  }, 500);

  // Paper-Trading ist ab v1.9.4 Teil der Free-Version (keine Lizenzprüfung mehr)
  let licOk = false;
  KX.get(DEF).then(async (v) => {
    licOk = true;
    cfg = { ...DEF, ...v };
    if (cfg.paper) { await resolveCurrent(); tick(); }
  });
  KX.onChanged((ch) => {
    if (!licOk) return;
    let again = false;
    for (const k of Object.keys(ch)) if (k in DEF) { cfg[k] = ch[k].newValue === undefined ? DEF[k] : ch[k].newValue; again = true; }
    if ("theme" in ch) applyTheme();
    if (again) { if (cfg.paper) { resolveCurrent().then(tick); } render(); layout(); }
  });
})();
