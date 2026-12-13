// Kairos (PRO): Käufer über großen grünen Kerzen – Coin-Seite.
// - Liest die Trades-Liste von Axiom (Amount, MC, Trader, Age) und merkt sich jeden Trade mit Zeitpunkt (nur lesen, nichts anklicken).
// - chart-lines.js (Seitenkontext) meldet Kerzen mit (Close − Open) / Open ≥ Schwelle ("bigCandles").
// - Hier: Käufe je Wallet im Zeitraum der Kerze summieren, Top-Käufer als Label zurück an den Chart ("candleLabels")
//   und eine kleine Liste am Chart mit vollen Adressen (Klick = Solscan, Shift+Klick = kopieren).
// Ältere Kerzen (vor Beginn der Aufzeichnung bzw. nicht mehr in der Liste) bekommen "keine Daten" – kein RPC-Nachladen.
(() => {
  if (window.__kairosCandles) return;
  window.__kairosCandles = true;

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

  const DEF = { enabled: true, candleOn: false, candleTh: 25, candleTop: 3, candleBox: true, theme: "purple", debug: false };
  let cfg = { ...DEF }, pro = false;
  const B58 = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])/g;
  const AGE = /^(\d+)\s?(s|m|h|d)$/i;
  const UNIT = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
  const SUB = { "₀": 0, "₁": 1, "₂": 2, "₃": 3, "₄": 4, "₅": 5, "₆": 6, "₇": 7, "₈": 8, "₉": 9 };

  // Terminal (trade.padre.gg): aus. Die Trades-Liste dort hat andere Spalten ("Amount" = Token-Menge, Maker nur gekürzt) –
  // ohne eigenen, sicheren Leser würden falsche Käufer angezeigt.
  const pageKey = () => location.hostname === "trade.padre.gg" ? "" : (location.pathname.match(/\/(?:token|meme)\/([1-9A-HJ-NP-Za-km-z]{32,44})/) || [])[1] || "";
  const th = () => Math.min(100, Math.max(10, Number(cfg.candleTh) || 25));
  const topN = () => Math.min(5, Math.max(1, Math.round(Number(cfg.candleTop) || 3)));
  const active = () => pro && cfg.enabled && cfg.candleOn && !!pageKey();
  const accent = () => { try { return PulsarThemes.get(cfg.theme).ac2; } catch (e) { return "#a78bfa"; } };

  // ---------- Zahlen ----------
  function parseAmt(t) {
    let s = String(t || "").replace(/[\s,$◎]/g, "").replace(/SOL$/i, "");
    s = s.replace(/^0\.0([₀₁₂₃₄₅₆₇₈₉]+)(\d+)$/, (_, z, d) => "0." + "0".repeat([...z].reduce((a, c) => a * 10 + SUB[c], 0)) + d);
    const m = s.match(/^(\d*\.?\d+)([KMB])?$/i);
    if (!m) return null;
    return parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || "").toLowerCase()] || 1);
  }
  const fmt = (v, unit) => {
    const n = v >= 1000 ? (v / 1000).toFixed(1) + "K" : v >= 100 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(3);
    return unit === "$" ? "$" + n : n + " SOL";
  };
  const short = (w) => (w.full ? w.full.slice(0, 4) + "…" : w.name);
  const initial = (w) => String(w.full || w.name || "?").charAt(0) || "?";
  // Anfangsbuchstabe als Kreis-Zeichen (Ⓐ ⓐ ①) – für das Text-Label im Chart
  function circled(ch) {
    const c = ch.charCodeAt(0);
    if (c >= 65 && c <= 90) return String.fromCharCode(0x24B6 + c - 65);
    if (c >= 97 && c <= 122) return String.fromCharCode(0x24D0 + c - 97);
    if (c >= 49 && c <= 57) return String.fromCharCode(0x2460 + c - 49);
    return ch;
  }

  // ---------- Text-Blätter (wie content.js) ----------
  function leaves(root) {
    const out = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n, cur = null;
    const push = (c) => { const t = c.raw.replace(/ /g, " ").trim(); if (t) out.push({ t, el: c.el }); };
    while ((n = w.nextNode())) {
      const el = n.parentElement;
      if (!el) continue;
      if (cur && cur.el === el) cur.raw += n.nodeValue;
      else { if (cur) push(cur); cur = { raw: n.nodeValue, el }; }
    }
    if (cur) push(cur);
    return out;
  }
  const rectOf = (el) => el.getBoundingClientRect();
  const vis = (el) => { const r = rectOf(el); return r.width > 0 && r.height > 0; };

  // ---------- Trades-Liste finden ----------
  // Kopfzeile: "Amount", "MC", "Trader", "Age" auf gleicher Höhe. Panel = Vorfahr der Kopfzeile mit vielen Age-Zellen.
  // Anker ist der Kopf "Age" (Trader/MC sind in schmaler Ansicht evtl. nicht da → optional).
  let panel = null, head = null, findAt = 0, findWhy = "not searched yet";
  function findPanel() {
    if (panel && panel.isConnected && head && head.age.isConnected && vis(head.age)) return panel;
    panel = null; head = null;
    if (Date.now() - findAt < 4000) return null;   // ganze Seite nur alle 4 s durchsuchen
    findAt = Date.now();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n, ages = 0, noAmount = 0, fewRows = 0;
    while ((n = w.nextNode())) {
      if (!/^age\s*[↓↑▼▲]?$/i.test(n.nodeValue.trim())) continue;
      const aEl = n.parentElement;
      if (!aEl || !vis(aEl) || aEl.closest("#kr-candles,#cr-paper")) continue;
      ages++;
      const ty = rectOf(aEl).top;
      let box = aEl, sawAmount = false;
      for (let i = 0; i < 20 && box.parentElement && box.parentElement !== document.body; i++) {
        box = box.parentElement;
        const L = leaves(box);
        const same = (re) => L.find((x) => re.test(x.t) && Math.abs(rectOf(x.el).top - ty) < 10 && vis(x.el));
        const amount = same(/^(amount|amnt|amt)\.?$/i);   // Axiom zeigt seit Dez 2026 "Amnt" statt "Amount"
        if (!amount) continue;
        sawAmount = true;
        if (L.filter((x) => AGE.test(x.t)).length < 3) continue;
        const mc = same(/^mc$/i), trader = same(/^trader$/i);
        panel = box;
        head = { trader: trader ? trader.el : null, amount: amount.el, age: aEl, mc: mc ? mc.el : null, y: ty };
        findWhy = "ok" + (trader ? "" : " (no Trader column)");
        return panel;
      }
      if (sawAmount) fewRows++; else noAmount++;
    }
    findWhy = !ages ? "no visible 'Age' header" : noAmount ? "'Age' without 'Amount/Amnt' on the same line" : "no rows with an age (5s/2m)";
    return null;
  }

  // ---------- Trades aufzeichnen ----------
  const store = new Map();   // pageKey -> { from, list: [{ at, res, side, amt, unit, name, full, key }] }
  function candidates(rowEl) {
    const set = [];
    const add = (s) => { if (!s || s.length > 600) return; for (const m of String(s).matchAll(B58)) if (!set.includes(m[0])) set.push(m[0]); };
    for (const el of [rowEl, ...rowEl.querySelectorAll("*")]) for (const a of el.attributes || []) add(a.value);
    return set;
  }
  function fullAddr(rowEl, name) {
    const pk = pageKey();
    const c = candidates(rowEl).filter((a) => a !== pk);
    if (!c.length) return null;
    const nm = String(name || "").replace(/[….]+$/, "");
    return c.find((a) => nm.length >= 3 && a.startsWith(nm)) || (c.length === 1 ? c[0] : c.find((a) => /wallet|account|maker|trader/i.test(a)) || c[0]);
  }
  function sideOf(el) {
    const m = getComputedStyle(el).color.match(/(\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return "";
    const r = +m[1], g = +m[2];
    return g > r + 30 ? "buy" : r > g + 30 ? "sell" : "";
  }
  function readTrades() {
    const p = findPanel();
    if (!p || !head) return;
    const cx = (el) => { const r = rectOf(el); return r.left + r.width / 2; };
    const cols = { amount: cx(head.amount), age: cx(head.age) };
    if (head.trader) cols.trader = cx(head.trader);
    if (head.mc) cols.mc = cx(head.mc);
    const colOf = (el) => { const x = cx(el); let best = "", bd = Infinity; for (const [k, v] of Object.entries(cols)) { const d = Math.abs(x - v); if (d < bd) { bd = d; best = k; } } return best; };
    // Zeilen über gleiche Höhe der Texte (Zeilen können sehr breit sein)
    // nur Texte im Spaltenbereich der Kopfzeile (Panel kann groß sein)
    const xs = Object.values(cols), xMin = Math.min(...xs) - 120, xMax = Math.max(...xs) + 120;
    const L = leaves(p).filter((x) => { if (!vis(x.el)) return false; const r = rectOf(x.el), c = r.left + r.width / 2; return r.top > head.y + 6 && c >= xMin && c <= xMax; });
    L.sort((a, b) => rectOf(a.el).top - rectOf(b.el).top);
    const rows = [];
    for (const x of L) {
      const y = rectOf(x.el).top;
      const r = rows[rows.length - 1];
      if (r && Math.abs(r.y - y) < 8) r.items.push(x); else rows.push({ y, items: [x] });
    }
    const pk = pageKey();
    const st = store.get(pk) || { fromS: Date.now(), fromM: Date.now(), list: [], started: false };
    store.set(pk, st);
    const now = Date.now();
    let oldS = Infinity, oldM = Infinity;
    for (const r of rows) {
      const by = {};
      for (const it of r.items) { const c = colOf(it.el); (by[c] = by[c] || []).push(it); }
      const ageIt = (by.age || []).find((x) => AGE.test(x.t));
      const amtIt = (by.amount || []).find((x) => parseAmt(x.t) != null);
      const nameIt = (by.trader || []).find((x) => x.t.length <= 24) || (head.trader ? null : { t: "?" });
      if (!ageIt || !amtIt || !nameIt) continue;
      const side = sideOf(amtIt.el);
      if (!side) continue;
      const am = ageIt.t.match(AGE), unitMs = UNIT[am[2].toLowerCase()];
      const res = unitMs, at = now - (+am[1] + 0.5) * unitMs;
      // Zeilen-Element: Vorfahr des Betrags, der auch das Alter enthält
      let rowEl = amtIt.el;
      while (rowEl.parentElement && rowEl !== p && !rowEl.contains(ageIt.el)) rowEl = rowEl.parentElement;
      const full = fullAddr(rowEl, nameIt.t);
      const mcIt = (by.mc || [])[0];
      const unit = /SOL|◎/i.test(amtIt.t) ? "SOL" : "$";
      const key = (full || nameIt.t) + "|" + amtIt.t + "|" + (mcIt ? mcIt.t : "") + "|" + side;
      if (res <= 1000) oldS = Math.min(oldS, at);
      if (res <= 60000) oldM = Math.min(oldM, at);
      const ex = st.list.find((e) => e.key === key && Math.abs(e.at - at) <= Math.max(res, e.res) + 2000);
      if (ex) { if (res < ex.res) { ex.res = res; ex.at = at; } continue; }
      st.list.push({ at, res, side, amt: parseAmt(amtIt.t), unit, name: nameIt.t, full, key });
    }
    // Abdeckung: ab Beginn der Aufzeichnung, beim ersten Lesen auch die schon sichtbaren (sekundengenauen) Zeilen
    if (!st.started && rows.length) {
      st.started = true;
      if (oldS < st.fromS) st.fromS = oldS;
      if (oldM < st.fromM) st.fromM = Math.min(oldM, st.fromS);
    }
    if (st.list.length > 6000) st.list.splice(0, st.list.length - 6000);
  }

  // ---------- Große Kerzen auswerten ----------
  let big = null;          // { pk, sym, dur, list }
  let lastLabelSig = "";
  function analyze() {
    if (!big || big.pk !== pageKey()) return [];
    const st = store.get(big.pk) || { fromS: Date.now(), fromM: Date.now(), list: [] };
    const dur = big.dur * 1000;
    const startCov = dur >= 60000 ? Math.min(st.fromM, st.fromS) : st.fromS;   // Minuten-Alter nur für Kerzen ≥ 1 min
    // Toleranz: "Age" ist auf ganze Sekunden gerundet und wird nur 1× pro Sekunde gelesen → ±1,5 s bei kurzen Kerzen
    const tol = dur <= 5000 ? 1500 : dur <= 60000 ? 2000 : 0;
    const out = big.list.map((c) => {
      const from = c.t * 1000, to = from + dur;
      const covered = from >= startCov - 1000;
      const per = new Map();
      for (const x of st.list) {
        if (x.side !== "buy" || x.res > Math.max(dur, 1000)) continue;
        if (x.at < from - tol || x.at >= to + tol) continue;
        const k = x.full || x.name;
        const w = per.get(k) || { full: x.full, name: x.name, amt: 0, unit: x.unit };
        w.amt += x.amt || 0;
        per.set(k, w);
      }
      const buyers = [...per.values()].sort((a, b) => b.amt - a.amt);
      return { c, covered, buyers, total: buyers.reduce((a, w) => a + w.amt, 0), unit: buyers[0] ? buyers[0].unit : "$" };
    });
    // Wallets in mehreren großen Kerzen
    const cnt = new Map();
    for (const r of out) for (const w of r.buyers) { const k = w.full || w.name; cnt.set(k, (cnt.get(k) || 0) + 1); }
    for (const r of out) for (const w of r.buyers) w.times = cnt.get(w.full || w.name) || 1;
    return out;
  }
  function pctOf(c) { return Math.round(((c.c - c.o) / c.o) * 100); }
  function pushLabels(res) {
    const color = accent();
    const labels = res.map((r) => {
      let text;
      if (!r.covered) text = `+${pctOf(r.c)}% · no data`;
      else if (!r.buyers.length) text = `+${pctOf(r.c)}% · no buys recorded`;
      else text = r.buyers.slice(0, topN()).map((w) => `${circled(initial(w))} ${fmt(w.amt, w.unit)}${w.times > 1 ? " ×" + w.times : ""}`).join("   ") + `   Σ ${fmt(r.total, r.unit)}`;
      const top = r.covered ? r.buyers.find((w) => w.full) : null;
      return { t: r.c.t, price: r.c.h * 1.06, text, color, copy: top ? top.full : "" };
    });
    const sig = JSON.stringify(labels);
    if (sig === lastLabelSig) return;
    lastLabelSig = sig;
    window.postMessage({ __pulsarChart: "candleLabels", labels }, location.origin);
  }

  // ---------- Liste am Chart (volle Adressen, Klick = Solscan, Shift+Klick = kopieren) ----------
  let boxMin = false;
  function chartFrame() {
    const fr = [...document.querySelectorAll("iframe")].filter(vis);
    return fr.find((f) => /tradingview|charting/i.test((f.id || "") + (f.name || "") + (f.getAttribute("src") || "")))
      || fr.sort((a, b) => rectOf(b).width * rectOf(b).height - rectOf(a).width * rectOf(a).height)[0] || null;
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function renderBox(res) {
    let box = document.getElementById("kr-candles");
    if (!active() || cfg.candleBox === false || (!res.length && !cfg.debug)) { if (box) box.remove(); return; }
    if (!box) {
      box = el("div"); box.id = "kr-candles";
      document.documentElement.appendChild(box);
    }
    box.style.setProperty("--kc", accent());
    const fr = chartFrame();
    if (fr) { const r = rectOf(fr); box.style.left = Math.round(r.left + 60) + "px"; box.style.top = Math.round(r.top + 34) + "px"; }
    const hd = el("div", "kc-hd");
    hd.append(el("b", null, `Big candles ≥ ${th()} %`));
    const tg = el("button", "kc-tg", boxMin ? "▸" : "▾");
    tg.type = "button"; tg.title = boxMin ? "Expand" : "Collapse";
    tg.addEventListener("click", () => { boxMin = !boxMin; lastBoxSig = ""; renderBox(lastRes); });
    const x = el("button", "kc-tg", "×");
    x.type = "button"; x.title = "Hide list (Popup → \"List on chart\" shows it again)";
    x.addEventListener("click", () => { cfg.candleBox = false; KX.set({ candleBox: false }); renderBox(lastRes); });
    const btns = el("span"); btns.append(tg, x);
    hd.append(btns);
    const body = el("div", "kc-body");
    if (!boxMin) {
      for (const r of [...res].reverse().slice(0, 6)) {
        const d = new Date(r.c.t * 1000);
        const row = el("div", "kc-row");
        row.append(el("div", "kc-t", `${d.toLocaleTimeString()} · +${pctOf(r.c)} %` + (r.covered && r.buyers.length ? ` · Σ ${fmt(r.total, r.unit)}` : "")));
        const chips = el("div", "kc-chips");
        if (!r.covered) chips.append(el("span", "kc-na", "no data (before recording started)"));
        else if (!r.buyers.length) chips.append(el("span", "kc-na", "no buys recorded"));
        for (const w of r.covered ? r.buyers.slice(0, topN()) : []) {
          const c = el("span", "kc-chip" + (w.times > 1 ? " multi" : ""));
          c.append(el("i", "kc-av", initial(w)), el("span", null, `${fmt(w.amt, w.unit)}${w.times > 1 ? " ×" + w.times : ""}`));
          c.title = w.full ? `${w.full}\nClick: copy · Shift+click: Solscan` + (w.times > 1 ? `\nbought in ${w.times} big candles` : "") : `${w.name} – full address not found`;
          if (w.full) c.addEventListener("click", (e) => {
            e.preventDefault(); e.stopPropagation();
            if (e.shiftKey) window.open("https://solscan.io/account/" + w.full, "_blank", "noopener");
            else { copyAddr(w.full); c.dataset.ok = "1"; setTimeout(() => delete c.dataset.ok, 900); }
          });
          chips.append(c);
        }
        row.append(chips);
        body.append(row);
      }
    }
    if (cfg.debug) body.append(el("div", "kc-dbg", diagText()));
    box.replaceChildren(hd, body);
  }
  function diagText() {
    const st = store.get(pageKey());
    const L = st ? st.list : [];
    const last = L[L.length - 1];
    const T = (ms) => new Date(ms).toLocaleTimeString();
    return [
      `Debug · trades list: ${panel ? "found" : "NOT found"} (${findWhy})`,
      `recorded ${L.length} · buys ${L.filter((x) => x.side === "buy").length} · sells ${L.filter((x) => x.side === "sell").length} · full address ${L.filter((x) => x.full).length}`,
      `last trade: ${last ? T(last.at) + " " + last.side + " " + last.name + " " + last.amt : "–"}`,
      `big candles: ${big ? big.list.length : 0}${big && big.list.length ? " · last " + T(big.list[big.list.length - 1].t * 1000) + " (" + big.dur + " s)" : ""} · now ${T(Date.now())}`
    ].join("\n");
  }

  // ---------- Steuerung ----------
  let lastRes = [], lastBoxSig = "", lastCfgSig = "";
  function tick() {
    const on = active();
    const cfgMsg = { __pulsarChart: "candleCfg", on, th: th() };
    const cs = JSON.stringify(cfgMsg);
    if (on || cs !== lastCfgSig) { window.postMessage(cfgMsg, location.origin); lastCfgSig = cs; }
    if (!on) { renderBox([]); lastRes = []; lastLabelSig = ""; return; }
    try { readTrades(); } catch (e) { /* nächster Versuch */ }
    lastRes = analyze();
    pushLabels(lastRes);
    const sig = JSON.stringify([lastRes.map((r) => [r.c.t, r.covered, r.total, r.buyers.slice(0, topN()).map((w) => [w.full || w.name, w.amt, w.times])]), boxMin, cfg.theme]);
    if (sig !== lastBoxSig || cfg.debug) { lastBoxSig = sig; renderBox(lastRes); }
    else { const box = document.getElementById("kr-candles"), fr = chartFrame(); if (box && fr) { const r = rectOf(fr); box.style.left = Math.round(r.left + 60) + "px"; box.style.top = Math.round(r.top + 34) + "px"; } }
  }
  // Klick auf ein Label im Chart (chart-lines.js meldet die Adresse) → kopieren + kurze Meldung
  function copyAddr(addr) {
    const toast = (ok) => {
      const t = el("div", null, ok ? `Wallet copied: ${addr.slice(0, 4)}…${addr.slice(-4)}` : "Copy failed");
      t.style.cssText = `position:fixed;z-index:2147483647;left:50%;top:70px;transform:translateX(-50%);padding:6px 12px;border-radius:8px;background:#14101f;border:1px solid ${accent()};color:${ok ? "#2ee59d" : "#f87171"};font:600 12px system-ui,sans-serif;pointer-events:none`;
      document.documentElement.appendChild(t);
      setTimeout(() => t.remove(), 1400);
    };
    const fallback = () => {
      const ta = el("textarea"); ta.value = addr; ta.style.cssText = "position:fixed;left:-9999px;top:0";
      document.documentElement.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      ta.remove(); toast(ok);
    };
    try { navigator.clipboard.writeText(addr).then(() => toast(true), fallback); } catch (e) { fallback(); }
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.__pulsarChart !== "candleCopy") return;
    const a = String(e.data.addr || "");
    if (active() && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) copyAddr(a);
  });

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.__pulsarChart !== "bigCandles") return;
    const d = e.data;
    if (!Array.isArray(d.list) || !(+d.dur > 0)) return;
    big = { pk: pageKey(), sym: String(d.sym || ""), dur: +d.dur,
      list: d.list.slice(-40).map((c) => ({ t: +c.t, o: +c.o, h: +c.h, l: +c.l, c: +c.c })).filter((c) => c.t > 0 && c.o > 0 && c.h > 0) };
    lastBoxSig = "";
  });

  // Debug (Popup → Debug mode): alle 5 s eine Zeile in der Konsole der Axiom-Seite
  let dbgAt = 0;
  function debugLine() {
    if (!cfg.debug || !active() || Date.now() - dbgAt < 5000) return;
    dbgAt = Date.now();
    const st = store.get(pageKey());
    const L = st ? st.list : [];
    const buys = L.filter((x) => x.side === "buy");
    const last = L[L.length - 1];
    const fmtT = (ms) => new Date(ms).toLocaleTimeString();
    console.log("[Kairos] Candle buyers:",
      `trades list ${panel ? "found" : "NOT found"} (${findWhy})`,
      `| recorded ${L.length} (buys ${buys.length}, full address ${L.filter((x) => x.full).length})`,
      `| last trade ${last ? fmtT(last.at) + " " + last.side + " " + last.name + " " + last.amt : "–"}`,
      `| big candles ${big ? big.list.length : 0}${big && big.list.length ? ", last " + fmtT(big.list[big.list.length - 1].t * 1000) + " (" + big.dur + " s)" : ""}`,
      `| now ${fmtT(Date.now())}`);
  }

  let lastPk = "";
  KX.every(() => {
    const pk = pageKey();
    if (pk !== lastPk) { lastPk = pk; panel = null; head = null; big = null; lastLabelSig = ""; lastBoxSig = ""; }
    tick();
    try { debugLine(); } catch (e) { /* egal */ }
  }, 1000);

  // Lizenz + Einstellungen
  try {
    // PRO = Lizenz oder laufende Testphase (trial.js); nach Ablauf lädt content.js die Seite neu
    const askPro = () => KX.send({ type: "proStatus" }).then((r) => { pro = !!(r && r.ok && r.active); });
    askPro();
    KX.get(DEF).then((v) => { cfg = { ...DEF, ...v }; });
    KX.onChanged((ch, area) => {
      if (area !== "local") return;
      for (const k of Object.keys(DEF)) if (k in ch) cfg[k] = ch[k].newValue;
      if ("kairosLicense" in ch || "kairosTrial" in ch || "kairosTrialDebug" in ch) askPro();
      lastBoxSig = ""; lastLabelSig = "";
    });
  } catch (e) { /* außerhalb der Erweiterung */ }
})();
