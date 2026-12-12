// Kairos: Avg. Buy / Avg. Sell + B/S-Marker im TradingView-Chart der Coin-Seite.
// Läuft im SEITENKONTEXT (per <script> aus paper.js injiziert), weil nur dort das Chart-Objekt erreichbar ist.
// Zeichnet ausschließlich eigene, gesperrte Hilfslinien (nicht speicherbar). Klickt nichts, handelt nichts.
// Daten kommen per window.postMessage aus paper.js; der Status geht auf demselben Weg zurück.
(() => {
  if (window.__pulsarChartLines) return;
  window.__pulsarChartLines = true;

  const C_BUY = "#2dd4bf", C_SELL = "#f87171";
  const post = (o) => { try { window.postMessage({ __pulsarChart: "status", ...o }, location.origin); } catch (e) { /* egal */ } };
  let api = null, how = "", data = null, drawn = [], drawnSig = "", drawnChart = null, lastStatus = "", busy = false, verifyAt = 0;

  const isApi = (o) => { try { return !!o && typeof o.activeChart === "function"; } catch (e) { return false; } };

  // alle erreichbaren (same-origin) Fenster: Seite + iframes (2 Ebenen)
  function windows(win, depth, out) {
    out.push(win);
    if (depth >= 2) return out;
    let frames = [];
    try { frames = win.document.querySelectorAll("iframe"); } catch (e) { return out; }
    for (const f of frames) { try { if (f.contentWindow && f.contentWindow.document) windows(f.contentWindow, depth + 1, out); } catch (e) { /* fremde Herkunft */ } }
    return out;
  }

  // Lebt das gemerkte Chart-Fenster noch? (Axiom baut den Chart bei Coin-/Intervallwechsel neu → altes iframe ist weg)
  let apiWin = null;
  function apiAlive() {
    if (!api || !apiWin) return false;
    try {
      if (apiWin !== window && !(apiWin.frameElement && apiWin.frameElement.isConnected)) return false;
      api.activeChart();
      return true;
    } catch (e) { return false; }
  }
  function findApi() {
    if (apiAlive()) return api;
    api = null; apiWin = null;
    for (const w of windows(window, 0, [])) {
      try {
        const where = w === window ? "window" : "iframe";
        // TradingView Charting Library: das iframe-Fenster trägt "tradingViewApi"
        if (isApi(w.tradingViewApi)) { how = `${where}.tradingViewApi`; apiWin = w; return (api = w.tradingViewApi); }
        for (const k of ["tvWidget", "widget", "tradingViewWidget", "tvChart", "chartWidget"]) {
          if (isApi(w[k])) { how = `${where}.${k}`; apiWin = w; return (api = w[k]); }
        }
      } catch (e) { /* weiter */ }
    }
    return null;
  }

  // Was ist im DOM? (für die ehrliche Fehlermeldung)
  function domReport() {
    const ifr = [...document.querySelectorAll("iframe")].slice(0, 8).map((f) => {
      let same = false; try { same = !!(f.contentWindow && f.contentWindow.document); } catch (e) { same = false; }
      let src = f.getAttribute("src") || "(ohne src)";
      try { if (/^https?:/.test(src)) { const u = new URL(src); src = u.host + u.pathname.slice(0, 40); } else src = src.slice(0, 50); } catch (e) { /* lassen */ }
      return { id: f.id || "", src, sameOrigin: same };
    });
    return { iframes: ifr, canvases: document.querySelectorAll("canvas").length };
  }

  function status(o) {
    const sig = JSON.stringify([o.ok, o.how, o.axis, o.reason]);
    if (sig === lastStatus) return;
    lastStatus = sig;
    post(o.ok ? o : { ...o, dom: domReport() });
  }

  // Einheit der Preisachse: Marketcap USD / Marketcap SOL / Preis USD / Preis SOL.
  // Kalibrierung: welcher Kandidat liegt (logarithmisch) am nächsten an der Mitte des sichtbaren Bereichs?
  // Einheit aus dem Kurs-Feed (Chart-Schlusskurs ÷ Header-MC) – zuverlässiger als der sichtbare Bereich (Zoom)
  let unitFix = null;   // { mint, unit, f, at }
  function axisOf(chart, d) {
    if (unitFix && unitFix.mint === d.mint && Date.now() - unitFix.at < 60000) return { unit: unitFix.unit, f: unitFix.f };
    return axisGuess(chart, d);
  }
  function unitCands(su) {
    const c = [["Marketcap USD", 1]];
    if (su > 0) c.push(["Marketcap SOL", 1 / su], ["Price SOL", 1 / (1e9 * su)]);
    c.push(["Price USD", 1 / 1e9]);
    return c;
  }
  function axisGuess(chart, d) {
    const su = d.solUsd > 0 ? d.solUsd : 0;
    const cands = [["Marketcap USD", 1]];
    if (su) cands.push(["Marketcap SOL", 1 / su], ["Price SOL", 1 / (1e9 * su)]);
    cands.push(["Price USD", 1 / 1e9]);
    let range = null;
    try { range = chart.getPanes()[0].getMainSourcePriceScale().getVisiblePriceRange(); } catch (e) { range = null; }
    if (!range || !(d.curMc > 0)) return { unit: "Marketcap USD (unverified)", f: 1 };
    const hi = Math.max(range.from, range.to), lo = Math.min(range.from, range.to);
    if (!(hi > 0)) return { unit: "Marketcap USD (unverified)", f: 1 };
    const mid = Math.log(Math.sqrt(Math.max(lo, hi / 100) * hi));
    let best = cands[0], bd = Infinity;
    for (const c of cands) { const dd = Math.abs(Math.log(d.curMc * c[1]) - mid); if (dd < bd) { bd = dd; best = c; } }
    return { unit: best[0], f: best[1] };
  }

  const done = (r) => Promise.resolve(r).catch(() => null);
  async function clear() {
    const chart = drawnChart;
    for (const x of drawn) {
      try {
        if (x && typeof x.remove === "function") x.remove();
        else if (x != null && chart) chart.removeEntity(x);
      } catch (e) { /* schon weg */ }
    }
    drawn = []; drawnSig = ""; drawnChart = null;
  }

  async function hline(chart, price, text, color) {
    const opts = {
      shape: "horizontal_line", lock: true, disableSelection: true, disableSave: true, disableUndo: true, zOrder: "top", text,
      overrides: { linecolor: color, linestyle: 2, linewidth: 1, showLabel: true, text, textcolor: color, horzLabelsAlign: "right", vertLabelsAlign: "bottom", fontsize: 11, showPrice: true, bold: true }
    };
    if (typeof chart.createShape === "function") {
      const id = await done(chart.createShape({ time: Math.floor(Date.now() / 1000), price }, opts));
      if (id != null) { drawn.push(id); return "createShape"; }
    }
    if (typeof chart.createOrderLine === "function") {   // nur Trading Platform
      const l = await done(chart.createOrderLine());
      if (l) {
        l.setPrice(price).setText(text).setQuantity("").setLineStyle(2).setLineColor(color).setBodyTextColor(color).setBodyBorderColor(color);
        if (l.setEditable) l.setEditable(false);
        drawn.push(l); return "createOrderLine";
      }
    }
    return null;
  }

  async function marker(chart, t, price) {
    const buy = t.side === "buy", color = buy ? C_BUY : C_SELL, time = Math.floor(t.at / 1000);
    if (typeof chart.createExecutionShape === "function") {   // nur Trading Platform
      try {
        const e = await done(chart.createExecutionShape());
        if (e) { e.setTime(time).setPrice(price).setDirection(buy ? "buy" : "sell").setText(buy ? "B" : "S").setArrowColor(color).setTextColor(color).setArrowHeight(10); drawn.push(e); return; }
      } catch (er) { /* weiter mit createShape */ }
    }
    if (typeof chart.createShape === "function") {
      const id = await done(chart.createShape({ time, price }, {
        shape: buy ? "arrow_up" : "arrow_down", text: buy ? "B" : "S", lock: true, disableSelection: true, disableSave: true, disableUndo: true, zOrder: "top",
        overrides: { color, arrowColor: color, textColor: color, fontsize: 11, bold: true }
      }));
      if (id != null) drawn.push(id);
    }
  }

  // eigene Linien noch da? (z. B. nach Symbol- oder Intervallwechsel neu aufgebauter Chart)
  function stillThere(chart) {
    if (!drawn.length || typeof chart.getAllShapes !== "function") return true;
    const ids = drawn.filter((x) => typeof x === "string" || typeof x === "number");
    if (!ids.length) return true;
    try { const all = new Set(chart.getAllShapes().map((s) => s.id)); return ids.every((id) => all.has(id)); } catch (e) { return true; }
  }

  async function draw() {
    if (busy || !data) return;
    busy = true;
    try {
      const a = findApi();
      if (!a) { status({ ok: false, reason: "no TradingView API object found in page context" }); return; }
      let chart;
      try { chart = a.activeChart(); } catch (e) { status({ ok: false, reason: "activeChart() failed: " + e.message }); return; }
      if (!chart) { status({ ok: false, reason: "Chart not ready yet" }); return; }
      if (typeof chart.createShape !== "function" && typeof chart.createOrderLine !== "function") { status({ ok: false, reason: "Chart-API ohne createShape/createOrderLine" }); return; }
      const d = data;
      const ax = axisOf(chart, d);
      let sym = ""; try { sym = chart.symbol(); } catch (e) { sym = ""; }
      const r = (v) => (v > 0 ? Number(v.toPrecision(5)) : null);
      const sig = JSON.stringify([d.mint, r(d.avgBuy), r(d.avgSell), (d.marks || []).map((m) => m.at), ax.unit, sym]);
      const now = Date.now();
      if (sig === drawnSig && chart === drawnChart) {
        if (now - verifyAt < 3000) return;
        verifyAt = now;
        if (stillThere(chart)) return;
      }
      verifyAt = now;
      await clear();
      drawnChart = chart; drawnSig = sig;
      if (!d.mint) { status({ ok: true, how, axis: ax.unit, n: 0 }); return; }
      let method = null;
      if (d.avgBuy > 0) method = (await hline(chart, d.avgBuy * ax.f, "Avg. Buy", C_BUY)) || method;
      if (d.avgSell > 0) method = (await hline(chart, d.avgSell * ax.f, "Avg. Sell", C_SELL)) || method;
      for (const m of d.marks || []) if (m.mc > 0) await marker(chart, m, m.mc * ax.f);
      if ((d.avgBuy > 0 || d.avgSell > 0) && !method) { status({ ok: false, reason: "createShape returned no line" }); return; }
      status({ ok: true, how: how + (method ? " · " + method : ""), axis: ax.unit, n: drawn.length });
    } catch (e) {
      status({ ok: false, reason: "Error: " + ((e && e.message) || e) });
    } finally { busy = false; }
  }

  // ---------- Genauer Live-Kurs für den Paper-PnL ----------
  // Der Header zeigt die Marketcap gerundet ("$7.2K") → der PnL würde nur in groben Stufen springen.
  // Darum: Schlusskurs der letzten Kerze aus dem Chart lesen (exportData), Ersatz: Legende "C" im Chart-iframe.
  // Umrechnung in Marketcap USD über dieselbe Achsen-Erkennung wie die Linien. Nur lesen, nichts anklicken.
  let feed = null, pxBusy = false;
  const SUB = "₀₁₂₃₄₅₆₇₈₉";
  function parseNum(t) {
    t = String(t || "").replace(/[\s,$]/g, "").replace(/[−–]/g, "-");
    t = t.replace(/0\.0([₀-₉]+)(\d+)/, (_, z, d) => "0." + "0".repeat([...z].reduce((a, c) => a * 10 + SUB.indexOf(c), 0)) + d);
    const m = t.match(/^(-?\d*\.?\d+)([KMB])?$/i);
    if (!m) return NaN;
    return parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || "").toLowerCase()] || 1);
  }
  const withTimeout = (p, ms) => Promise.race([Promise.resolve(p).catch(() => null), new Promise((r) => setTimeout(() => r(null), ms))]);
  // Nur akzeptieren, wenn Open/High/Low/Close eindeutig sind und L ≤ C ≤ H gilt (sonst z. B. Volumen erwischt)
  const fieldName = (f) => String((f && (f.plotTitle || f.plotId || f.title || f.name)) || "").toLowerCase();
  let lastDiag = "";
  function diag(s) { if (s !== lastDiag) { lastDiag = s; try { window.postMessage({ __pulsarChart: "diag", text: s }, location.origin); } catch (e) { /* egal */ } } }
  async function closeFromExport(chart) {
    if (typeof chart.exportData !== "function") return null;
    const now = Math.floor(Date.now() / 1000);
    for (const back of [180, 86400]) {
      const ex = await withTimeout(chart.exportData({ includeTime: true, includeSeries: true, includedStudies: [], from: now - back }), 800);
      if (!ex || !Array.isArray(ex.data) || !ex.data.length || !Array.isArray(ex.schema)) continue;
      const idx = (n) => ex.schema.findIndex((f) => f && f.sourceType !== "study" && fieldName(f) === n);
      const io = idx("open"), ih = idx("high"), il = idx("low"), ic = idx("close");
      if ([io, ih, il, ic].some((i) => i < 0)) { diag("exportData ohne open/high/low/close: " + ex.schema.map(fieldName).join(",")); return null; }
      const row = ex.data[ex.data.length - 1];
      const o = +row[io], hi = +row[ih], lo = +row[il], c = +row[ic];
      if (!(c > 0 && lo > 0 && hi >= lo && c >= lo * 0.999 && c <= hi * 1.001 && o >= lo * 0.999 && o <= hi * 1.001)) { diag(`exportData-Zeile unplausibel O${o} H${hi} L${lo} C${c}`); return null; }
      return c;
    }
    return null;
  }
  function closeFromLegend() {
    for (const w of windows(window, 0, [])) {
      try {
        for (const t of w.document.querySelectorAll('[class*="valueTitle"]')) {
          if ((t.textContent || "").trim() !== "C") continue;
          // gleiche Legenden-Gruppe muss auch O/H/L haben
          const grp = t.parentElement && t.parentElement.parentElement;
          if (!grp) continue;
          const val = {};
          for (const tt of grp.querySelectorAll('[class*="valueTitle"]')) {
            const k = (tt.textContent || "").trim();
            if (/^[OHLC]$/.test(k)) val[k] = parseNum(tt.nextElementSibling && tt.nextElementSibling.textContent);
          }
          const { O, H, L, C } = val;
          if (C > 0 && L > 0 && H >= L && C >= L * 0.999 && C <= H * 1.001 && O > 0) return C;
        }
      } catch (e) { /* fremde Herkunft */ }
    }
    return null;
  }
  async function readPrice() {
    if (pxBusy || !feed || !feed.mint || !(feed.curMc > 0)) return;
    pxBusy = true;
    try {
      const a = findApi();
      if (!a) return;
      let chart; try { chart = a.activeChart(); } catch (e) { return; }
      if (!chart) return;
      let v = await closeFromExport(chart), src = "Chart exportData";
      if (!(v > 0)) { v = closeFromLegend(); src = "Chart-Legende"; }
      if (!(v > 0)) return;
      // Einheit: welche Umrechnung bringt den Chart-Wert auf die (gerundete) Header-MC? Nur bei ±20 % Treffer.
      let best = null, bd = Infinity;
      for (const [unit, f] of unitCands(feed.solUsd)) {
        const dd = Math.abs(Math.log(v / f / feed.curMc));
        if (dd < bd) { bd = dd; best = { unit, f }; }
      }
      if (!best || bd > 0.2) { diag(`Chart value ${v} matches header MC ${feed.curMc} in no unit – discarded`); return; }
      const mc = v / best.f;
      if (!(mc >= 1000)) { diag(`Chart value ${v} → MC ${mc} below $1,000 – not a market cap, discarded`); return; }
      unitFix = { mint: feed.mint, unit: best.unit, f: best.f, at: Date.now() };
      window.postMessage({ __pulsarChart: "price", mint: feed.mint, mc, src: `${src}, ${best.unit}`, at: Date.now() }, location.origin);
    } catch (e) { /* nächster Versuch */ } finally { pxBusy = false; }
  }
  setInterval(readPrice, 400);

  // ---------- Große grüne Kerzen (PRO): Kerzen lesen + Käufer-Label darüber ----------
  // Gleiche Anbindung wie oben (findApi, exportData, createShape). candles.js (Erweiterung) schickt Schwelle + Label-Texte,
  // hier werden nur Kerzen gelesen und eigene, gesperrte Text-Shapes gezeichnet. Nichts wird angeklickt.
  let candleCfg = null, candleBusy = false, candleSig = "", candleLabels = [];
  let cDrawn = [], cDrawnChart = null, cDrawnSig = "", cVerifyAt = 0;
  function resSec(r) {
    const s = String(r || "").toUpperCase();
    let m;
    if ((m = s.match(/^(\d+)S$/))) return +m[1];
    if ((m = s.match(/^(\d+)$/))) return +m[1] * 60;
    if ((m = s.match(/^(\d*)H$/))) return (+m[1] || 1) * 3600;
    if ((m = s.match(/^(\d*)D$/))) return (+m[1] || 1) * 86400;
    if ((m = s.match(/^(\d*)W$/))) return (+m[1] || 1) * 604800;
    return 0;
  }
  function idsThere(chart, arr) {
    if (!arr.length || typeof chart.getAllShapes !== "function") return true;
    try { const all = new Set(chart.getAllShapes().map((s) => s.id)); return arr.every((id) => all.has(id)); } catch (e) { return true; }
  }
  function clearCandles() {
    for (const id of cDrawn) { try { if (cDrawnChart) cDrawnChart.removeEntity(id); } catch (e) { /* schon weg */ } }
    cDrawn = []; cDrawnChart = null; cDrawnSig = ""; cAddr.clear();
  }
  // Klick auf ein Label → Wallet des Top-Käufers kopieren (candles.js kopiert, hier nur melden)
  const cAddr = new Map();   // Shape-ID → volle Adresse
  let cSubApi = null, cCopyAt = 0;
  function labelClicked(id) {
    const addr = cAddr.get(id);
    if (!addr || Date.now() - cCopyAt < 400) return;
    cCopyAt = Date.now();
    window.postMessage({ __pulsarChart: "candleCopy", addr }, location.origin);
    try { cDrawnChart.selection().clear(); } catch (e) { /* egal */ }
  }
  function subscribeClicks(a) {
    if (!a || cSubApi === a || typeof a.subscribe !== "function") return;
    cSubApi = a;
    try { a.subscribe("drawing_event", (id, type) => { if (type === "click") labelClicked(id); }); } catch (e) { /* ältere Version */ }
    try {
      a.subscribe("onSelectedLineToolChanged", () => {
        try { for (const id of cDrawnChart.selection().allSources()) labelClicked(id); } catch (e) { /* egal */ }
      });
    } catch (e) { /* ältere Version */ }
  }
  // "#a78bfa" → "rgba(167,139,250,a)" (für halb durchsichtigen Rand)
  function rgba(hex, a) {
    let h = String(hex).replace("#", "");
    if (h.length === 3) h = h.replace(/./g, "$&$&");
    const n = parseInt(h.slice(0, 6), 16);
    return isNaN(n) ? hex : `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
  }
  async function drawCandleLabels(chart) {
    const labs = candleCfg && candleCfg.on ? candleLabels : [];
    const sig = JSON.stringify(labs.map((l) => [l.t, l.price, l.text, l.color, l.copy]));
    if (sig === cDrawnSig && chart === cDrawnChart) {
      if (Date.now() - cVerifyAt < 3000) return;
      cVerifyAt = Date.now();
      if (idsThere(chart, cDrawn)) return;
    }
    cVerifyAt = Date.now();
    clearCandles();
    cDrawnChart = chart; cDrawnSig = sig;
    if (typeof chart.createShape !== "function") return;
    for (const l of labs) {
      const id = await done(chart.createShape({ time: l.t, price: l.price }, {
        // mit Wallet: anwählbar (für Klick = kopieren), aber gesperrt (nicht verschiebbar)
        shape: "text", text: l.text, lock: true, disableSelection: !l.copy, disableSave: true, disableUndo: true, zOrder: "top",
        // Pille: dunkler Hintergrund + Rand in Themenfarbe (nur bei Labels mit Käufern)
        overrides: l.copy
          ? { color: l.color, fontsize: 12, bold: true, fillBackground: true, backgroundColor: "rgba(16,12,28,0.4)", drawBorder: true, borderColor: rgba(l.color, 0.45) }
          : { color: l.color, fontsize: 11, bold: true }
      }));
      if (id != null) { cDrawn.push(id); if (l.copy) cAddr.set(id, l.copy); }
    }
  }
  async function scanCandles() {
    if (candleBusy || !candleCfg || !candleCfg.on) return;
    candleBusy = true;
    try {
      const a = findApi();
      if (!a) return;
      subscribeClicks(a);
      let chart; try { chart = a.activeChart(); } catch (e) { return; }
      if (!chart || typeof chart.exportData !== "function") return;
      let res = ""; try { res = chart.resolution(); } catch (e) { res = ""; }
      const dur = resSec(res);
      if (!dur) return;
      const now = Math.floor(Date.now() / 1000);
      const ex = await withTimeout(chart.exportData({ includeTime: true, includeSeries: true, includedStudies: [], from: now - dur * 300 }), 1500);
      if (!ex || !Array.isArray(ex.data) || !Array.isArray(ex.schema)) return;
      const idx = (n) => ex.schema.findIndex((f) => f && f.sourceType !== "study" && fieldName(f) === n);
      let it = ex.schema.findIndex((f) => f && (f.type === "time" || fieldName(f) === "time"));
      if (it < 0) it = 0;
      const io = idx("open"), ih = idx("high"), il = idx("low"), ic = idx("close");
      if ([io, ih, il, ic].some((i) => i < 0)) return;
      const th = candleCfg.th / 100;
      const list = [];
      for (const row of ex.data) {
        let t = +row[it];
        if (t > 1e11) t = Math.floor(t / 1000);   // falls Millisekunden
        const o = +row[io], h = +row[ih], l = +row[il], c = +row[ic];
        if (!(t > 0 && o > 0 && c > 0 && h >= l)) continue;
        if ((c - o) / o >= th) list.push({ t, o, h, l, c });
      }
      let sym = ""; try { sym = chart.symbol(); } catch (e) { sym = ""; }
      const sig = JSON.stringify([sym, dur, candleCfg.th, list.map((x) => [x.t, Number(x.c.toPrecision(4)), Number(x.h.toPrecision(4))])]);
      if (sig !== candleSig) {
        candleSig = sig;
        window.postMessage({ __pulsarChart: "bigCandles", sym, dur, list: list.slice(-40) }, location.origin);
      }
      await drawCandleLabels(chart);
    } catch (e) { /* nächster Versuch */ } finally { candleBusy = false; }
  }
  setInterval(scanCandles, 1500);

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data) return;
    const d = e.data;
    if (d.__pulsarChart === "candleCfg") {
      const on = !!d.on, th = Math.min(100, Math.max(10, +d.th || 25));
      if (!on && candleCfg && candleCfg.on) { candleLabels = []; clearCandles(); candleSig = ""; }
      if (on && candleCfg && candleCfg.th !== th) candleSig = "";
      candleCfg = { on, th };
      return;
    }
    if (d.__pulsarChart === "candleLabels") {
      candleLabels = (Array.isArray(d.labels) ? d.labels : []).slice(0, 40).map((l) => ({
        t: +l.t || 0, price: +l.price || 0, text: String(l.text || "").slice(0, 160),
        color: /^#[0-9a-f]{3,8}$/i.test(String(l.color)) ? l.color : "#a78bfa",
        copy: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(l.copy || "")) ? l.copy : ""
      })).filter((l) => l.t > 0 && l.price > 0);
      return;
    }
  });

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.__pulsarChart !== "lines") return;
    const d = e.data;
    if (typeof d.feedMint === "string" && +d.headerMc >= 1000) feed = { mint: d.feedMint, curMc: +d.headerMc, solUsd: +d.solUsd || 0 };
    else if (typeof d.feedMint === "string") feed = null;            // ohne frische Header-MC kein Abgleich → kein Chart-Kurs
    else if (d.feedMint === null) feed = null;
    if (d.feedOnly) return;
    data = {
      mint: typeof d.mint === "string" ? d.mint : null, solUsd: +d.solUsd || 0, curMc: +d.curMc || 0,
      avgBuy: +d.avgBuy || 0, avgSell: +d.avgSell || 0,
      marks: Array.isArray(d.marks) ? d.marks.slice(-30).map((m) => ({ side: m.side === "sell" ? "sell" : "buy", at: +m.at || 0, mc: +m.mc || 0 })) : []
    };
    draw();
  });
  // Chart lädt oft später als die Seite → weiter versuchen (zeichnet nur bei Änderungen neu)
  setInterval(draw, 2000);
})();
