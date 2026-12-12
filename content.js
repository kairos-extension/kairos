(() => {
  if (window.__pulsarExt2) return;
  window.__pulsarExt2 = true;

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

  const DEFAULTS = {
    enabled: true, debug: false, showChip: true,
    showFees: true, showHolders: true, showCrown: true,
    feeNew: 0.1, feeFinal: 1, feeMigrated: 8,
    holdersMin: 30,
    crownYellow: 3, crownGreen: 10,          // Dev-Migrationsquote in %
    quick: true, quickMod: "shift",          // Schnellzugriff: Zusatztaste shift | alt | ctrlshift | none
    keyCopy: "C", keyDex: "D", keyRug: "R", keyX: "X", keyLiq: "L", keyBuy: "B",
    sellRef: 5,                              // Referenz-Verkauf (SOL) für den Liquiditäts-Check
    paper: false, paperAmount: 0.5,          // Papertrading (muss aktiv eingeschaltet werden)
    qbColor: "#8b5cf6",                      // Farbe des Paper-Quick-Buy-Knopfs
    qbSize: "s",                            // Paper-Quick-Buy-Knopf auf Pulse-Karten: s | m | l | ultra (Kasten)
    selCard: "", selFee: "", selHolders: "", // optionale CSS-Selektoren (Notfall-Override)
    alertsOn: false, alertSound: true, alertRules: [],  // Alerts (PRO): bis zu 5 Regeln aus dem Popup
    bundleOn: false, bundleYellow: 10, bundleRed: 25    // Bundle-/Sniper-Badge (PRO), Schwellen in %
  };
  let cfg = { ...DEFAULTS };

  const CATS = [
    { id: "new", re: /^new pairs$/i },
    { id: "final", re: /^final stretch$/i },
    { id: "migrated", re: /^migrated$/i }
  ];
  const AGE_RE = /^\d+\s?(?:s|m|h|d|w|mo|y)$/i;
  const RATIO_RE = /^(\d{1,7})\s?\/\s?(\d{1,7})$/;
  const INT_RE = /^(?:\d{1,3}(?:,\d{3})+|\d+)\s?[kK]?$/;
  const FEE_TOKEN = /^(\d[\d,]*(\.\d+)?\s?[kKmM]?|0[.,]0[₀-₉]+\d+)$/;
  const SUB = { "₀": 0, "₁": 1, "₂": 2, "₃": 3, "₄": 4, "₅": 5, "₆": 6, "₇": 7, "₈": 8, "₉": 9 };
  // Terminal (trade.padre.gg): eigener Pfad über site-terminal.js. Auf Axiom ist TERM false → alles wie bisher.
  const KT = globalThis.KairosTerm || { on: false };
  const TERM = !!KT.on;
  const COLORS = { green: "#2ee59d", red: "#ff5d6c", yellow: "#fbbf24" };
  const STATE_CLASSES = ["cr-red", "cr-green", "cr-yellow"];

  // ---------- Zahlen ----------
  // Axiom schreibt sehr kleine Zahlen als 0.0₃5 (= 0.0005)
  function parseSmall(t) {
    const m = t.match(/^0[.,]0([₀-₉]+)(\d+)$/);
    if (!m) return null;
    let zeros = 0;
    for (const ch of m[1]) zeros = zeros * 10 + SUB[ch];
    return parseFloat("0." + "0".repeat(Math.max(0, zeros - 1)) + m[2]);
  }
  function parseNum(s) {
    if (s == null) return null;
    s = String(s).replace(/\u00a0/g, " ").trim();
    const small = parseSmall(s);
    if (small != null) return small;
    const m = s.match(/^[^\d\-]*(-?[\d.,]+)\s*([kKmMbB])?\s*$/);
    if (!m) return null;
    let num = m[1];
    if (num.includes(",") && num.includes(".")) num = num.replace(/,/g, "");
    else if (num.includes(",")) num = /,\d{1,2}$/.test(num) ? num.replace(",", ".") : num.replace(/,/g, "");
    const v = parseFloat(num);
    if (isNaN(v)) return null;
    return v * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || "").toLowerCase()] || 1);
  }
  const isFeeLabel = (t) => t === "F" || /^F\s*[^\w\s]?\s*\d/.test(t);

  // Textblätter einer Karte. Aufeinanderfolgende Textknoten im selben Element werden
  // zusammengefügt (React schreibt "0/1" oft als "0", "/", "1").
  function leafTexts(root) {
    const out = [];
    const push = (c) => {
      const t = c.raw.replace(/\u00a0/g, " ").trim();
      if (t) out.push({ t, el: c.el });
    };
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n, cur = null;
    while ((n = w.nextNode())) {
      const el = n.parentElement;
      if (!el) continue;
      if (cur && cur.el === el) cur.raw += n.nodeValue;
      else { if (cur) push(cur); cur = { raw: n.nodeValue, el }; }
    }
    if (cur) push(cur);
    return out;
  }

  // ---------- Seite abtasten ----------
  function survey() {
    const headers = {};
    const labels = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const raw = n.nodeValue;
      if (!raw || raw.length > 40) continue;
      const t = raw.replace(/\u00a0/g, " ").trim();
      if (!t) continue;
      const el = n.parentElement;
      if (!el) continue;
      if (t.length >= 5 && t.length <= 14) {
        for (const c of CATS) {
          if (!c.re.test(t)) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && (!headers[c.id] || r.top < headers[c.id].top)) headers[c.id] = { left: r.left, top: r.top };
        }
      }
      if (isFeeLabel(t)) labels.push(el);
    }
    return { headers, labels };
  }

  function findCards(labels) {
    if (cfg.selCard) return [...document.querySelectorAll(cfg.selCard)].filter((e) => e.getBoundingClientRect().width > 0);
    const cards = new Set();
    for (const lab of labels) {
      let el = lab, best = null;
      while (el.parentElement && el.parentElement !== document.body) {
        const p = el.parentElement;
        const r = p.getBoundingClientRect();
        if (r.height > 300 || r.width > 1500) break;
        let cnt = 0;
        for (const l of labels) if (p.contains(l)) cnt++;
        if (cnt > 1) break;
        el = p; best = p;
      }
      if (best && best.getBoundingClientRect().width > 0) cards.add(best);
    }
    return [...cards];
  }

  function categoryFor(card, order) {
    if (!order.length) return null;
    const r = card.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    let cat = order[0][0];
    for (const [id, h] of order) if (h.left <= cx) cat = id;
    return cat;
  }

  // ---------- Werte aus einer Karte ----------
  function readFee(card, L) {
    if (cfg.selFee) {
      const el = card.querySelector(cfg.selFee);
      const v = el ? parseNum(el.textContent) : null;
      return v == null ? null : { value: v, el };
    }
    for (let i = 0; i < L.length; i++) {
      const t = L[i].t;
      if (t === "F") {
        for (let j = i + 1; j < Math.min(i + 4, L.length); j++) {
          if (FEE_TOKEN.test(L[j].t)) {
            const v = parseNum(L[j].t);
            if (v != null) return { value: v, el: L[j].el };
          }
        }
        return null;
      }
      const m = t.match(/^F\s*[^\w\s]?\s*(\S+)$/);
      if (m && FEE_TOKEN.test(m[1])) {
        const v = parseNum(m[1]);
        if (v != null) return { value: v, el: L[i].el };
      }
    }
    return null;
  }

  // Holder: erste ganze Zahl nach dem Alter ("5m") und vor dem "x/y"-Wert
  function readHolders(card, L) {
    if (cfg.selHolders) {
      const el = card.querySelector(cfg.selHolders);
      const v = el ? parseNum(el.textContent) : null;
      return v == null ? null : { value: v, el };
    }
    const ai = L.findIndex((x) => AGE_RE.test(x.t));
    if (ai < 0) return null;
    for (let j = ai + 1; j < Math.min(ai + 14, L.length); j++) {
      const t = L[j].t;
      if (RATIO_RE.test(t)) return null;
      if (INT_RE.test(t)) {
        const v = parseNum(t);
        if (v != null) return { value: v, el: L[j].el };
      }
    }
    return null;
  }

  // Dev-Migration: "x/y" neben dem Kronen-Symbol (x migriert von y erstellten Coins)
  function readCrown(L) {
    for (const { t, el } of L) {
      const m = t.match(RATIO_RE);
      if (!m) continue;
      const migrated = parseInt(m[1], 10), created = parseInt(m[2], 10);
      if (!created) return null;
      return { migrated, created, pct: (migrated / created) * 100, el };
    }
    return null;
  }

  // ---------- Einfärben ----------
  function setState(el, state) {
    if (!el) return;
    const want = state ? "cr-" + state : null;
    for (const c of STATE_CLASSES) if (c !== want && el.classList.contains(c)) el.classList.remove(c);
    if (want && !el.classList.contains(want)) el.classList.add(want);
  }

  // Das Symbol direkt vor dem Wert (z. B. die Krone) finden
  function iconBefore(el) {
    let node = el;
    for (let d = 0; d < 2 && node; d++) {
      const prev = node.previousElementSibling;
      if (prev) {
        if (prev.tagName.toLowerCase() === "svg") return prev;
        return prev.querySelector ? prev.querySelector("svg") : null;
      }
      node = node.parentElement;
    }
    return null;
  }

  function tintIcon(svg, state) {
    if (!svg) return;
    const color = state ? COLORS[state] : null;
    for (const n of [svg, ...svg.querySelectorAll("*")]) {
      for (const prop of ["fill", "stroke"]) {
        const flag = "data-cr-" + prop;
        if (color) {
          if (!n.hasAttribute(flag)) {
            const v = getComputedStyle(n)[prop];
            if (!v || v === "none" || v === "rgba(0, 0, 0, 0)") continue;
            n.setAttribute(flag, "1");
          }
          if (n.style.getPropertyValue(prop) !== color) n.style.setProperty(prop, color, "important");
        } else if (n.hasAttribute(flag)) {
          n.style.removeProperty(prop);
          n.removeAttribute(flag);
        }
      }
    }
  }

  function mark(el, cls, on) {
    if (!el) return;
    if (on) el.classList.add(cls); else el.classList.remove(cls);
  }

  function clearAll() {
    const all = [...STATE_CLASSES, "cr-dbg-card", "cr-dbg-fee", "cr-dbg-hold", "cr-dbg-crown", "kr-alert"];
    document.querySelectorAll("." + all.join(",.")).forEach((e) => e.classList.remove(...all));
    document.querySelectorAll(".kr-qb").forEach((b) => b.remove());
    if (!cfg.enabled || !cfg.bundleOn) document.querySelectorAll(".kr-bundle,#kr-bundle-page").forEach((b) => b.remove());
    if (!cfg.enabled || !cfg.paper) { const qb = document.getElementById("kr-qbar"); if (qb) qb.remove(); }
    document.querySelectorAll("[data-cr-fill],[data-cr-stroke]").forEach((n) => {
      n.style.removeProperty("fill"); n.style.removeProperty("stroke");
      n.removeAttribute("data-cr-fill"); n.removeAttribute("data-cr-stroke");
    });
    ["cr-debug", "cr-chip"].forEach((id) => { const d = document.getElementById(id); if (d) d.remove(); });
  }

  function putText(id, text, state) {
    let d = document.getElementById(id);
    if (!d) { d = document.createElement("div"); d.id = id; document.documentElement.appendChild(d); }
    if (d.textContent !== text) d.textContent = text;
    if (state !== undefined && d.dataset.state !== state) d.dataset.state = state;
  }

  function updateOverlays(info, error) {
    // Status-Zeile ("Kairos aktiv · …") gibt es nicht mehr – nur noch Debug-Overlay und Konsole
    { const c = document.getElementById("cr-chip"); if (c) c.remove(); }
    if (error) console.warn("[Kairos] Error:", error);
    if (cfg.debug) {
      putText("cr-debug",
        "Kairos – Debug\n" +
        `Columns: ${info.cols || "none found"}\n` +
        `Cards: ${info.cards}\n` +
        `Fees read: ${info.fees}\n` +
        `Holders read: ${info.holders}/${info.holdersTried}\n` +
        `Crowns read: ${info.crowns}`);
    } else {
      const d = document.getElementById("cr-debug"); if (d) d.remove();
    }
  }

  // ---------- Hauptlauf ----------
  function scan() {
    scheduled = false;
    if (!cfg.enabled) { clearAll(); return; }
    if (TERM) { scanTerm(); return; }
    const info = { cards: 0, fees: 0, holders: 0, holdersTried: 0, crowns: 0, cols: "" };
    let error = "";
    try {
      const { headers, labels } = survey();
      const order = Object.entries(headers).sort((a, b) => a[1].left - b[1].left);
      const cards = findCards(labels);
      const feeTh = { new: cfg.feeNew, final: cfg.feeFinal, migrated: cfg.feeMigrated };
      info.cards = cards.length;
      lastCards = cards;
      info.cols = order.map(([id]) => id).join(", ");
      const rules = activeRules();

      for (const card of cards) {
        try {
          const L = leafTexts(card);
          const cat = categoryFor(card, order);
          mark(card, "cr-dbg-card", cfg.debug);

          // Global Fees
          let feeEl = null;
          if (cfg.showFees && cat) {
            const fee = readFee(card, L);
            if (fee) {
              info.fees++;
              feeEl = fee.el;
              setState(fee.el, fee.value >= feeTh[cat] ? "green" : "red");
            }
          }
          mark(feeEl, "cr-dbg-fee", cfg.debug);

          // Holder (nur Final Stretch + Migrated; bei New Pairs egal)
          let holdEl = null;
          if (cfg.showHolders && cat && cat !== "new") {
            info.holdersTried++;
            const h = readHolders(card, L);
            if (h) {
              info.holders++;
              holdEl = h.el;
              setState(h.el, h.value >= cfg.holdersMin ? "green" : "red");
            }
          }
          mark(holdEl, "cr-dbg-hold", cfg.debug);

          // Dev-Krone (alle Spalten): Zahl und Krone einfärben
          let crownEl = null;
          if (cfg.showCrown) {
            const c = readCrown(L);
            if (c) {
              info.crowns++;
              crownEl = c.el;
              const state = c.pct >= cfg.crownGreen ? "green" : c.pct >= cfg.crownYellow ? "yellow" : "red";
              setState(c.el, state);
              tintIcon(iconBefore(c.el), state);
              const tip = `Dev: ${c.migrated} of ${c.created} coins migrated (${c.pct.toFixed(1)}%)`;
              if (c.el.title !== tip) c.el.title = tip;
            }
          }
          mark(crownEl, "cr-dbg-crown", cfg.debug);

          // Alerts (PRO): lila Rahmen + Benachrichtigung
          checkAlerts(card, L, cat, rules);

          // Bundle-/Sniper-Badge (PRO): nur Final Stretch + Migrated
          syncBundleCard(card, L, cat);
        } catch (e) {
          error = e.message || String(e);
          console.warn("[Kairos]", e);
        }
      }
      syncQuickBuy(cards);
      syncBundlePage().catch(() => {});
      bundlePump().catch(() => { bundleBusy = false; });
    } catch (e) {
      error = e.message || String(e);
      console.warn("[Kairos]", e);
    }
    updateOverlays(info, error);
  }

  // ---------- Terminal: Trenches-Karten ----------
  // Spalte und CA direkt aus [data-trenches-item]; Werte über aria-label-Gruppen. Gleiche Regeln wie auf Pulse.
  // Listen sind virtualisiert (Karten-Elemente werden wiederverwendet) → jede Zahl bei jedem Lauf neu setzen.
  const TERM_HOLD_RE = /^\d[\d.,]*\s?[kK]?$/;
  let lastScanAt = 0;
  function scanTerm() {
    lastScanAt = Date.now();
    const info = { cards: 0, fees: 0, holders: 0, holdersTried: 0, crowns: 0, cols: "Terminal" };
    let error = "";
    try {
      const cards = KT.cards();
      const feeTh = { new: cfg.feeNew, final: cfg.feeFinal, migrated: cfg.feeMigrated };
      const rules = activeRules();
      lastCards = cards;
      info.cards = cards.length;
      for (const card of cards) {
        try {
          const it = KT.item(card);
          if (!it || !it.cat) continue;
          const cat = it.cat;
          mark(card, "cr-dbg-card", cfg.debug);

          const fee = KT.groupNum(card, "Total fees", FEE_TOKEN);
          if (fee && cfg.showFees) { info.fees++; setState(fee.el, fee.value >= feeTh[cat] ? "green" : "red"); }
          mark(fee && fee.el, "cr-dbg-fee", cfg.debug && cfg.showFees);

          const h = KT.groupNum(card, "Total holders", TERM_HOLD_RE);
          if (h && cfg.showHolders && cat !== "new") {
            info.holdersTried++; info.holders++;
            setState(h.el, h.value >= cfg.holdersMin ? "green" : "red");
          } else if (h) setState(h.el, null);   // New Pairs: nichts färben (auch nach Wiederverwendung der Karte)
          mark(h && h.el, "cr-dbg-hold", cfg.debug && cfg.showHolders && cat !== "new");

          const c = KT.crown(card);
          if (c && cfg.showCrown) {
            info.crowns++;
            const state = c.pct >= cfg.crownGreen ? "green" : c.pct >= cfg.crownYellow ? "yellow" : "red";
            if (!c.el.classList.contains("kr-crown")) c.el.classList.add("kr-crown");   // CSS: Spans erben die Farbe
            setState(c.el, state);
            tintIcon(iconBefore(c.el), state);
            const tip = `Dev: ${c.migrated} of ${c.created} coins migrated (${c.pct.toFixed(1)}%)`;
            if (c.el.title !== tip) c.el.title = tip;
          }
          mark(c && c.el, "cr-dbg-crown", cfg.debug && cfg.showCrown);

          if (rules.length) {
            const v = { fee: fee ? fee.value : null, holders: h ? h.value : null, crown: c ? c.pct : null, mc: readMc(leafTexts(card)) };
            alertHits(card, cat, v, rules, () => it.mint, () => KT.cardTicker(card));
          } else mark(card, "kr-alert", false);
        } catch (e) {
          error = e.message || String(e);
          console.warn("[Kairos]", e);
        }
      }
      syncQuickBuy(cards);
      syncBundlePage().catch(() => {});
      bundlePump().catch(() => { bundleBusy = false; });
    } catch (e) {
      error = e.message || String(e);
      console.warn("[Kairos]", e);
    }
    updateOverlays(info, error);
  }


  // ---------- Schnellzugriff (Maus über Karte + Tastenkürzel) ----------
  const B58_RE = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])/g;
  const LABEL_RE = /^([1-9A-HJ-NP-Za-km-z]{2,6})(?:\.{2,3}|…)([1-9A-HJ-NP-Za-km-z]{2,8})$/;
  let lastCards = [];
  let hoverCard = null;
  let toastTimer = null;
  let busy = false;

  function toast(text, kind) {
    let t = document.getElementById("cr-toast");
    if (!t) { t = document.createElement("div"); t.id = "cr-toast"; document.documentElement.appendChild(t); }
    t.textContent = text;
    t.dataset.kind = kind || "ok";
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 4500);
  }

  // Alle Adress-ähnlichen Strings aus Links, Attributen und Texten der Karte
  function candidatesOf(card, L) {
    const set = new Set();
    const grab = (str) => {
      if (!str || str.length > 800) return;
      for (const m of String(str).matchAll(B58_RE)) set.add(m[0]);
    };
    const up = card.closest && card.closest("a[href]");
    if (up) grab(up.getAttribute("href"));
    for (const el of [card, ...card.querySelectorAll("*")]) {
      for (const a of el.attributes || []) grab(a.value);
    }
    for (const { t } of L) grab(t);
    return [...set];
  }

  // Sicher den Mint finden: Er muss zur gekürzten Adresse in der Karte ("GUT7...pump") passen
  // oder über DexScreener bestätigt werden. Im Zweifel lieber nichts als eine falsche Adresse.
  async function getMint(card) {
    if (TERM) { const it = KT.item(card); return it ? it.mint : null; }   // Terminal: CA steht im Attribut der Karte
    const L = leafTexts(card);
    let label = null;
    for (const { t } of L) {
      const m = t.match(LABEL_RE);
      if (m) { label = { pre: m[1], suf: m[2] }; break; }
    }
    const cands = candidatesOf(card, L);
    const matches = (a) => !!label && a.startsWith(label.pre) && a.endsWith(label.suf);

    const direct = cands.filter(matches);
    if (direct.length === 1) return direct[0];

    if (!label && cands.length !== 1) return null;
    for (const a of cands.slice(0, 5)) {
      let r = null;
      try { r = await KX.send({ type: "resolveMint", addr: a }); } catch (e) { r = null; }
      const mint = r && r.mint;
      if (mint && (label ? matches(mint) : true)) return mint;
    }
    return null;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text; ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
      } catch (e2) { return false; }
    }
  }

  // Kurs direkt aus der Pulse-Karte: "MC" + "$5.83K" (React teilt "$" und Zahl oft in eigene Knoten) und Ticker.
  // Gleiches Format wie readPageQuote im Panel; der Hintergrund rechnet nur mit der Marketcap.
  function readMc(L) {
    for (let i = 0; i < L.length; i++) {
      if (!/^MC$/i.test(L[i].t)) continue;
      let s = "";
      for (let j = i + 1; j < Math.min(i + 4, L.length); j++) {
        s += L[j].t;
        if (/\d/.test(s)) { const v = parseNum(s.replace(/^\$\s*/, "")); if (v != null) return v; break; }
      }
    }
    return null;
  }
  function readTicker(L) {
    const SKIP = /^(F|NB|TX|V|MC|DS|SOL)$/;
    const tk = L.find(({ t }) => /^[A-Z0-9][A-Z0-9._$-]{0,14}$/.test(t) && /[A-Z]/.test(t) && !SKIP.test(t));
    return tk ? tk.t : "";
  }
  function cardQuote(card, mint) {
    if (TERM) {   // Terminal: MC aus [aria-label="Market cap"] dieser Karte; auch MCs unter $1.000 sind echt
      const mc = KT.cardMc(card);
      return mc > 0 ? { mint, symbol: KT.cardTicker(card), mcapUsd: mc, priceSol: null, liqSol: 0, site: "terminal" } : null;
    }
    const L = leafTexts(card);
    const mc = readMc(L);
    if (!(mc >= 1000)) return null;
    return { mint, symbol: (TERM && KT.cardTicker(card)) || readTicker(L), mcapUsd: mc, priceSol: null, liqSol: 0 };
  }

  // ---------- Alerts (PRO) ----------
  // Regel: { on, col: all|new|final|migrated, fee, holders, crown (0|3|10), mcMin, mcMax (in Tausend $) }
  const ALERT_MS = 2 * 3600 * 1000;        // jeder Coin pro Regel nur einmal in 2 Stunden
  const alertSent = new Map();              // "regel|karte" -> { at, ok }
  const num0 = (x) => { const f = parseFloat(x); return isFinite(f) && f > 0 ? f : 0; };
  function activeRules() {
    if (!pro || !cfg.alertsOn || !Array.isArray(cfg.alertRules)) return [];
    return cfg.alertRules.slice(0, 5).map((r, i) => ({ ...r, i }))
      .filter((r) => r && r.on && (num0(r.fee) || num0(r.holders) || num0(r.crown) || num0(r.mcMin) || num0(r.mcMax)));
  }
  function ruleMatch(r, cat, v) {
    if (r.col && r.col !== "all" && r.col !== cat) return false;
    if (num0(r.fee) && !(v.fee >= num0(r.fee))) return false;
    if (num0(r.holders) && !(v.holders >= num0(r.holders))) return false;
    if (num0(r.crown) && !(v.crown >= num0(r.crown))) return false;
    if (num0(r.mcMin) && !(v.mc >= num0(r.mcMin) * 1000)) return false;
    if (num0(r.mcMax) && !(v.mc != null && v.mc <= num0(r.mcMax) * 1000)) return false;
    return true;
  }
  function checkAlerts(card, L, cat, rules) {
    if (!rules.length) { mark(card, "kr-alert", false); return; }
    const f = readFee(card, L), h = readHolders(card, L), c = readCrown(L);
    const v = { fee: f ? f.value : null, holders: h ? h.value : null, crown: c ? c.pct : null, mc: readMc(L) };
    // Schlüssel der Karte: gekürzte Adresse ("GUT7...pump"), sonst Ticker
    const keyOf = () => {
      let lk = "";
      for (const { t } of L) if (LABEL_RE.test(t)) { lk = t; break; }
      return lk || readTicker(L) + "@" + (cat || "");
    };
    alertHits(card, cat, v, rules, keyOf, () => readTicker(L));
  }
  // Gemeinsamer Teil (Axiom + Terminal): Regeln prüfen, Rahmen setzen, je Regel+Karte nur einmal melden
  function alertHits(card, cat, v, rules, keyOf, symOf) {
    const hits = rules.filter((r) => ruleMatch(r, cat, v));
    mark(card, "kr-alert", hits.length > 0);
    if (!hits.length) return;
    const lk = keyOf();
    const now = Date.now();
    for (const r of hits) {
      const k = r.i + "|" + lk, s = alertSent.get(k);
      if (s && now - s.at < (s.ok ? ALERT_MS : 60000)) continue;
      alertSent.set(k, { at: now, ok: true });
      fireAlert(card, symOf(), cat, v, r).then((ok) => { if (!ok) alertSent.set(k, { at: Date.now(), ok: false }); });
    }
    if (alertSent.size > 2000) for (const [k, s] of alertSent) if (now - s.at > ALERT_MS) alertSent.delete(k);
  }
  async function fireAlert(card, symbol, cat, v, r) {
    const mint = await getMint(card);
    if (!mint) return false;
    let res = null;
    try {
      const msg = { type: "alertHit", rule: r.i, mint, symbol, cat: cat || "", ...v };
      if (TERM) msg.site = "terminal";   // Klick auf die Benachrichtigung öffnet dann Terminal statt Axiom
      res = await KX.send(msg);
    } catch (e) { return false; }
    if (res && res.fresh && cfg.alertSound) beep();
    return !!(res && res.ok);
  }
  // ---------- Bundle- & Sniper-Badge (PRO) ----------
  // Analyse läuft im Hintergrund (RPC-Modul). Hier: nur sichtbare Karten (IntersectionObserver), immer nur 1 Coin gleichzeitig.
  // Badge ohne Textknoten (Text per CSS ::after aus data-l), damit die Fee/Holder/Krone-Erkennung ungestört bleibt.
  const BUNDLE_MS = 10 * 60 * 1000, BUNDLE_RETRY = 2 * 60 * 1000;
  const bundleByKey = new Map();          // Kartenschlüssel -> { at, mint?, res?, err? }
  const bundleByMint = new Map();         // mint -> { at, res }
  const cardInfo = new WeakMap();         // Karte -> { key, cat }
  const visCards = new Set();
  const watched = new WeakSet();
  let bundleBusy = false;
  const bundleIO = typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => {
    for (const e of es) { if (e.isIntersecting) visCards.add(e.target); else visCards.delete(e.target); }
    bundlePump();
  }) : null;
  KX.onStop(() => { if (bundleIO) bundleIO.disconnect(); });
  const bundleActive = () => pro && cfg.enabled && cfg.bundleOn;
  const onCoinPage = () => (TERM ? !!KT.coinPair() : /\/(token|meme)\/[1-9A-HJ-NP-Za-km-z]{32,44}/.test(location.pathname));
  function cardKey(L, cat) {
    for (const { t } of L) if (LABEL_RE.test(t)) return t;
    const tk = readTicker(L);
    return tk ? tk + "@" + (cat || "") : "";
  }
  function bundleState(pct) {
    const y = Number(cfg.bundleYellow) || 10, r = Number(cfg.bundleRed) || 25;
    return pct > r ? "red" : pct >= y ? "yellow" : "green";
  }
  function bundleTip(res) {
    const f = (v) => v.toFixed(1);
    const lines = [`Bundle: ${f(res.bundlePct)} % of supply (top-${res.wallets} holders without curve/pool)`];
    lines.push(`Groups with the same funder: ${res.groups}`);
    if (res.biggest) lines.push(`Biggest group: ${res.biggest.count} wallets, ${f(res.biggest.pct)} % (funder ${res.biggest.funder.slice(0, 4)}…${res.biggest.funder.slice(-4)})`);
    lines.push(`Funders found: ${res.fundersKnown}/${res.wallets}`);
    lines.push(res.sniper ? `Sniper: ${f(res.sniper.pct)} % (${res.sniper.count} of ${res.sniper.of} holders in the first 2 slots, ${f(res.sniper.supplyPct)} % supply)`
      : "Sniper: cannot be determined reliably");
    return lines.join("\n");
  }
  function paintBadge(b, entry) {
    let l, st, tip;
    if (entry && entry.res && entry.res.ok) {
      l = "B " + Math.round(entry.res.bundlePct) + "%";
      st = bundleState(entry.res.bundlePct); tip = bundleTip(entry.res);
    } else if (entry && entry.err) {
      l = "B ?"; st = "wait";
      tip = TERM ? "On-chain bundle check failed: " + entry.err + "\n(Terminal's \"Bundles H.\" tile not found or \"-\")\nRetry in 2 min."
        : "Bundle check failed: " + entry.err;
    }
    else { l = "B …"; st = "wait"; tip = "Bundle check running…"; }
    if (b.dataset.l !== l) b.dataset.l = l;
    if (b.dataset.st !== st) b.dataset.st = st;
    if (b.title !== tip) b.title = tip;
  }
  function syncBundleCard(card, L, cat) {
    const want = false;   // auf Pulse-Karten kein Badge mehr (Wunsch des Nutzers) – nur noch auf der Coin-Seite
    let b = card.querySelector(":scope > .kr-bundle");
    if (!want) { if (b) b.remove(); return; }
    const key = cardKey(L, cat);
    cardInfo.set(card, { key, cat });
    if (bundleIO && !watched.has(card)) { watched.add(card); bundleIO.observe(card); }
    const entry = key && bundleByKey.get(key);
    if (!entry) { if (b) b.remove(); return; }
    if (!b) {
      if (getComputedStyle(card).position === "static") card.style.position = "relative";
      b = document.createElement("span"); b.className = "kr-bundle";
      card.appendChild(b);
    }
    paintBadge(b, entry);
  }
  // Coin-Seite: Axioms eigene Kacheln "Bundlers" und "Snipers H." (Wert in % steht in derselben Kachel).
  // Gefundene Beschriftung wird gemerkt; nur wenn sie verschwindet, wird die Seite neu durchsucht.
  const statLabels = {};
  const STAT_PCT = /^<?\s?\d{1,3}(?:[.,]\d+)?\s?%$/;
  function axiomStat(name, re) {
    const valOf = (lab) => {
      let box = lab;
      for (let i = 0; i < 3 && box.parentElement; i++) {
        box = box.parentElement;
        const p = leafTexts(box).find((x) => STAT_PCT.test(x.t));
        if (p) return parseFloat(p.t.replace(/[<%\s]/g, "").replace(",", "."));
      }
      return null;
    };
    let lab = statLabels[name];
    if (lab && lab.isConnected && re.test(lab.textContent.trim())) {
      const v = valOf(lab);
      if (v != null) return v;
    }
    statLabels[name] = null;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      if (!re.test(n.nodeValue.trim())) continue;
      const el = n.parentElement;
      if (!el || el.closest("#cr-paper,#kr-bundle-page,#cr-debug") || !visible(el)) continue;
      const v = valOf(el);
      if (v != null && isFinite(v)) { statLabels[name] = el; return v; }
    }
    return null;
  }
  function axiomBundle() {
    if (TERM) {
      // Terminal: Kachel "Bundles H." in "Token Data & Security". Fehlt sie oder zeigt "-" → null → On-Chain-Fallback.
      const b = KT.bundlesTile();
      if (!b || b.value == null) return null;
      const s = KT.snipersTile();
      return { bundlers: b.value, snipers: s && s.value != null ? s.value : null, site: "Terminal" };
    }
    const bundlers = axiomStat("bundlers", /^bundl(?:ers?|es?)$/i);
    if (bundlers == null) return null;
    return { bundlers, snipers: axiomStat("snipers", /^snipers?(?:\s*h\.?)?$/i) };
  }
  function paintAxiom(b, ax) {
    const l = "B " + Math.round(ax.bundlers) + "%", st = bundleState(ax.bundlers);
    const tip = ax.site === "Terminal"
      ? `Bundles H.: ${ax.bundlers} % (value from Terminal)` + (ax.snipers != null ? `\nSnipers: ${ax.snipers} %` : "")
      : `Bundlers: ${ax.bundlers} % (Wert von Axiom)` + (ax.snipers != null ? `\nSnipers H.: ${ax.snipers} %` : "");
    if (b.dataset.l !== l) b.dataset.l = l;
    if (b.dataset.st !== st) b.dataset.st = st;
    if (b.title !== tip) b.title = tip;
  }
  async function syncBundlePage() {
    let b = document.getElementById("kr-bundle-page");
    if (!bundleActive() || !onCoinPage()) { if (b) b.remove(); return; }
    const ax = axiomBundle();
    if (ax) {
      if (!b) { b = document.createElement("div"); b.id = "kr-bundle-page"; document.documentElement.appendChild(b); }
      paintAxiom(b, ax);
      return;
    }
    const mint = await currentMint();
    if (!mint || !onCoinPage()) return;
    const entry = bundleByMint.get(mint) || (bundleBusy === mint ? {} : null);
    if (!entry) return;
    if (!b) { b = document.createElement("div"); b.id = "kr-bundle-page"; document.documentElement.appendChild(b); }
    paintBadge(b, entry);
  }
  const fresh = (e) => e && Date.now() - e.at < (e.res && e.res.ok ? BUNDLE_MS : BUNDLE_RETRY);
  async function runBundle(mint) {
    bundleBusy = mint;
    let res;
    try { res = await KX.send({ type: "bundleCheck", mint }); }
    catch (e) { res = { ok: false, error: "Extension not reachable" }; }
    bundleBusy = false;
    res = res || { ok: false, error: "no response" };
    const e = { at: Date.now(), res, err: res.ok ? null : String(res.error || "Error").slice(0, TERM ? 160 : 80) };
    if (TERM && !res.ok) console.warn(`[Kairos] Bundle check ${mint.slice(0, 6)}… failed: ${e.err}`);
    bundleByMint.set(mint, e);
    if (bundleByMint.size > 400) bundleByMint.delete(bundleByMint.keys().next().value);
    return e;
  }
  async function bundlePump() {
    if (bundleBusy || !bundleActive()) return;
    // 1. Coin-Seite (nur On-Chain, wenn Axioms "Bundlers"-Kachel fehlt)
    if (onCoinPage() && !axiomBundle()) {
      const mint = await currentMint();
      if (bundleBusy) return;
      if (mint && !fresh(bundleByMint.get(mint))) {
        bundleBusy = mint; syncBundlePage();
        await runBundle(mint);
        syncBundlePage();
        setTimeout(bundlePump, 300);
        return;
      }
    }
    // Pulse-Karten: kein Badge mehr (Wunsch des Nutzers) → keine Analyse und keine RPC-Abfragen für Karten
  }

  let audioCtx = null;
  function beep() {
    try {
      audioCtx = audioCtx || new AudioContext();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const t = audioCtx.currentTime;
      [[880, 0], [1320, 0.13]].forEach(([hz, d]) => {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = "sine"; o.frequency.value = hz;
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(0.15, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.12);
        o.connect(g).connect(audioCtx.destination);
        o.start(t + d); o.stop(t + d + 0.13);
      });
    } catch (e) { /* kein Ton möglich */ }
  }

  async function quickAction(kind, card) {
    if (busy) return;
    busy = true;
    try {
      const mint = await getMint(card);
      if (!mint) { toast("Contract not found unambiguously – nothing copied", "warn"); return; }
      const short = mint.slice(0, 4) + "…" + mint.slice(-4);
      if (kind === "copy") {
        toast((await copyText(mint)) ? "Contract copied · " + short : "Copy failed", "ok");
      } else if (kind === "dex") {
        window.open("https://dexscreener.com/solana/" + mint, "_blank", "noopener,noreferrer");
        toast("DexScreener · " + short);
      } else if (kind === "x") {
        window.open("https://x.com/search?q=" + encodeURIComponent(mint) + "&f=live", "_blank", "noopener,noreferrer");
        toast("X search · " + short);
      } else if (kind === "liq") {
        toast("Checking liquidity …");
        const r = await KX.send({ type: "liq", mint, sellSol: cfg.sellRef });
        if (!r || !r.ok) toast("No price found on DexScreener", "warn");
        else {
          const pct = r.impact == null ? null : r.impact * 100;
          toast(`Liq ${r.liqSol.toFixed(1)} SOL · ${cfg.sellRef} SOL sell ≈ −${pct == null ? "?" : pct.toFixed(1)}% price`, pct != null && pct > 20 ? "warn" : "ok");
        }
      } else if (kind === "buy") {
        if (!cfg.paper) { toast("Paper trading is off (enable it in the popup)", "warn"); return; }
        let pageQuote = cardQuote(card, mint);
        if (!pageQuote && TERM) {   // Terminal: MC fehlt auf der Karte → DexScreener/Curve als Ersatz
          const d = await KX.send({ type: "dexQuote", mint });
          if (d && d.ok && d.mcapUsd > 0) pageQuote = { mint, symbol: d.symbol || KT.cardTicker(card), mcapUsd: d.mcapUsd, priceSol: null, liqSol: 0, site: "terminal" };
        }
        if (!pageQuote) { toast("Paper buy: MC on the card not readable", "warn"); return; }
        const r = await KX.send({ type: "paperBuy", mint, sol: cfg.paperAmount, pageQuote });
        toast(r && r.ok ? `Paper buy ${cfg.paperAmount} SOL · ${r.symbol}` : "Paper buy failed: " + ((r && r.error) || "?"), r && r.ok ? "ok" : "warn");
        schedulePanel();
      } else if (kind === "rug") {
        window.open("https://rugcheck.xyz/tokens/" + mint, "_blank", "noopener,noreferrer");
        toast("RugCheck · " + short);
      }
    } finally { busy = false; }
  }

  function modOk(e) {
    switch (cfg.quickMod) {
      case "alt": return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      case "ctrlshift": return e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
      case "none": return !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
      default: return e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
    }
  }

  // Terminal: ist das ein Kairos-Kürzel (Zusatztaste + C/D/R/X/B/L)?
  function kairosKey(e) {
    const keys = [cfg.keyCopy, cfg.keyDex, cfg.keyRug, cfg.keyX, cfg.keyBuy, cfg.keyLiq].filter(Boolean);
    return keys.some((k) => e.code === "Key" + String(k).toUpperCase());
  }
  if (TERM) {
    for (const ev of ["keyup", "keypress"]) {
      window.addEventListener(ev, (e) => {
        if (!cfg.enabled || !cfg.quick || !KX.alive() || !modOk(e) || !kairosKey(e)) return;
        const t = (e.composedPath && e.composedPath()[0]) || e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      }, true);
    }
  }

  document.addEventListener("mouseover", (e) => {
    if (TERM) { const it = KT.item(e.target); hoverCard = it ? it.card : null; return; }   // Trenches + Seitenleiste
    hoverCard = lastCards.find((c) => c.contains(e.target)) || null;
  }, true);
  document.addEventListener("mouseleave", () => { hoverCard = null; }, true);

  window.addEventListener("keydown", (e) => {
    if (!cfg.enabled || !cfg.quick || !KX.alive()) return;
    // echtes Ziel auch innerhalb von Shadow-DOMs (z. B. Eingabefelder im Paper-Panel)
    const t = (e.composedPath && e.composedPath()[0]) || e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (!modOk(e)) return;
    // Terminal: Kairos-Kürzel nie an Terminal weiterreichen (Terminal hat eigene Tastenkürzel)
    if (TERM && kairosKey(e)) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }
    const cardOk = hoverCard && hoverCard.isConnected;
    // Shift+L: nur auf der Coin-Seite (nicht über einer Pulse-Karte)
    if (cfg.keyLiq && e.code === "Key" + String(cfg.keyLiq).toUpperCase()) {
      if (cardOk) return;
      e.preventDefault(); e.stopPropagation();
      topHolderImpact();
      return;
    }
    if (!cardOk) return;
    const map = [[cfg.keyCopy, "copy"], [cfg.keyDex, "dex"], [cfg.keyRug, "rug"], [cfg.keyX, "x"], [cfg.keyBuy, "buy"]];
    for (const [k, kind] of map) {
      if (k && e.code === "Key" + String(k).toUpperCase()) {
        e.preventDefault();
        e.stopPropagation();
        quickAction(kind, hoverCard);
        return;
      }
    }
  }, true);

  // ---------- Coin-Seite: aktueller Coin + Top-Holder-Verkauf ----------
  let curUrl = "", curMint = null;
  async function currentMint() {
    if (TERM) return KT.coinMint();   // Terminal: /trade/solana/<CA>, andere Chains → null
    const url = location.href;
    if (url === curUrl && curMint) return curMint;   // Fehlschläge nicht cachen, beim nächsten Versuch neu prüfen
    curUrl = url; curMint = null;
    const cands = [...location.pathname.split("/").filter(Boolean)];
    new URLSearchParams(location.search).forEach((v) => cands.push(v));
    const list = cands.filter((x) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x)).slice(0, 4);
    const linked = new Set();
    for (const a of document.querySelectorAll('a[href*="/token/"]')) {
      const m = (a.getAttribute("href") || "").match(/\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})/);
      if (m) linked.add(m[1]);
    }
    if (linked.size === 1) { const only = [...linked][0]; if (!list.includes(only)) list.push(only); }
    for (const c of list) {
      let r = null;
      try { r = await KX.send({ type: "resolveMint", addr: c }); } catch (e) { r = null; }
      if (r && r.mint && location.href === url) { curMint = r.mint; break; }
    }
    return curMint;
  }

  // Top-Holder aus der Holders-Tabelle (Spalte "Remaining" o. Ä. mit Prozentwert).
  // Bewusst ohne feste Klassen/Tags: Axiom baut die Tabelle aus <div>/<span> mit Tailwind-Klassen, die sich oft ändern.
  // Erkannt werden Prozentwerte auch dann, wenn React sie in mehrere Knoten zerlegt ("4.52" + "%" oder <span>4.52<span>%</span></span>).
  // Jede Zeile wird zusätzlich ON-CHAIN gegengeprüft (topHolderRpc): Pump Curve, Pools, Locks, Burn und Vaults
  // gehören einem Programm statt dem System Program und werden dadurch auch ohne sichtbares Label übersprungen.
  const POOL_RE = /pump\.?\s*(?:fun\s*)?(?:curve|amm)|bonding|\bcurve\b|liquidity|\blp\b|raydium|pump\s*swap|meteora|\borca\b|\bamm\b|\bpools?\b|\blocked\b|\block\b|streamflow|\bburn(?:ed|t)?\b|incinerator|\bdead\b|\bvaults?\b/i;
  const PCT_RE = /^<?\s?\d{1,3}(?:[.,]\d+)?\s?%$/;
  const HEAD_RE = /^(?:remaining|% ?owned|owned|% of supply|supply %|holding %?)$/i;
  function visible(el) { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
  const norm = (t) => (t || "").replace(/[\s ]+/g, " ").trim();

  // alle sichtbaren Elemente, deren GESAMTER Text ein Prozentwert ist (jeweils das äußerste solche Element)
  function percentCells() {
    const set = new Set();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const v = n.nodeValue;
      if (!v || v.length > 20 || !/[\d%]/.test(v)) continue;
      let el = n.parentElement, best = null;
      for (let d = 0; el && d < 3; d++, el = el.parentElement) {
        const t = norm(el.textContent);
        if (t.length > 12) break;
        if (PCT_RE.test(t)) best = el;
      }
      if (!best || best.closest("#cr-toast,#cr-chip,#cr-debug") || !visible(best)) continue;
      set.add(best);
    }
    // nur äußerste Elemente behalten
    return [...set].filter((el) => ![...set].some((o) => o !== el && o.contains(el)));
  }
  const sameAddr = (h, a) => !!a && (h.full.includes(a) || (!!h.abbr && a.startsWith(h.abbr.pre) && a.endsWith(h.abbr.suf)));

  function readTopHolder() {
    const PCT = /^\d{1,3}(?:[.,]\d+)?\s?%$/;
    const POOLFIELD = /^(pump\s*curve|bonding\s*curve|raydium.*|pumpswap.*|meteora.*|orca.*|locked|burn(ed)?|incinerator|vault|lp|.{0,24}\b(pool|amm)\b.{0,24})$/i;
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const leaves = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.children.length > 0) continue;
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!t || !vis(el)) continue;
      const r = el.getBoundingClientRect();
      leaves.push({ t, top: r.top, cy: (r.top + r.bottom) / 2, left: r.left, h: r.height });
    }
    const num = (t) => parseFloat(t.replace(",", "."));
    // SOL-Wert mit K/M/B-Suffix ("6.946", "1.2K" = 1200)
    const VAL = /^(\d[\d.,]*)\s?([KMB])?$/i;
    const solVal = (t) => {
      const m = t.match(VAL);
      if (!m) return null;
      let s = m[1];
      if (s.includes(",") && s.includes(".")) s = s.replace(/,/g, "");
      else if (/,\d{3}$/.test(s) && !m[2]) s = s.replace(/,/g, "");
      else s = s.replace(",", ".");
      const v = parseFloat(s) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || "").toLowerCase()] || 1);
      return isFinite(v) ? v : null;
    };
    const pcts = leaves.filter((l) => PCT.test(l.t) && num(l.t) > 0 && num(l.t) <= 100);
    const cols = [];
    for (const p of pcts) {
      let c = cols.find((x) => Math.abs(x.left - p.left) < 60);
      if (!c) cols.push((c = { left: p.left, items: [] }));
      c.items.push(p);
    }
    cols.sort((a, b) => b.items.length - a.items.length);
    if (!cols.length || cols[0].items.length < 2) return null;
    const rows = cols[0].items.sort((a, b) => a.top - b.top).map((p) => {
      const band = leaves.filter((l) => Math.abs(l.cy - p.cy) <= 12).sort((a, b) => a.left - b.left);
      // Name: zuerst die gekürzte Wallet-Adresse ("A3kAZ4…8es2"), dann ein Pool-/Curve-Feld,
      // erst zuletzt irgendein Text – sonst landet z. B. der Coin-Ticker ("BWA") als Name in der Meldung
      const nameLeaf = band.find((b) => LABEL_RE.test(b.t))
        || band.find((b) => POOLFIELD.test(b.t))
        || band.find((b) => /[A-Za-z]{3}|…/.test(b.t) && !PCT.test(b.t) && !/^[\d.,()$₀-₉ KMB•/-]+$/.test(b.t));
      const name = nameLeaf ? nameLeaf.t : "?";
      const isPool = band.some((b) => POOLFIELD.test(b.t));
      const isPumpCurve = band.some((b) => /^pump\s*curve$/i.test(b.t));
      // Zahl direkt links neben dem Prozent-Badge (Remaining-Spalte, Wert in SOL)
      const leftOf = band.filter((b) => b.left < p.left - 1 && !PCT.test(b.t) && VAL.test(b.t));
      const valueSol = leftOf.length ? solVal(leftOf[leftOf.length - 1].t) : null;
      return { pct: num(p.t), name, isPool, isPumpCurve, valueSol };
    });
    const real = rows.filter((r) => !r.isPool);
    console.log("[Kairos] Holder rows:", rows.map((r) => `${r.name} ${r.pct}%${r.valueSol != null ? " ≈" + r.valueSol + " SOL" : ""}${r.isPool ? " (pool/curve, skipped)" : ""}`).join(" ; "));
    if (!real.length) return null;
    const top = real.reduce((m, r) => (r.pct > m.pct ? r : m), real[0]);
    const pools = rows.filter((r) => r.isPool && r.valueSol > 0);
    const pool = pools.length ? pools.reduce((m, r) => (r.valueSol > m.valueSol ? r : m), pools[0]) : null;
    return {
      pct: top.pct, label: top.name, rows: rows.length, skipped: rows.length - real.length,
      valueSol: top.valueSol,
      poolSol: pool ? pool.valueSol : null,
      poolPct: pool ? pool.pct : null,
      poolIsPumpCurve: pool ? pool.isPumpCurve : false,
      poolName: pool ? pool.name : null,
    };
  }

  // Liquidität, wie Axiom sie auf der Coin-Seite anzeigt ("Liquidity $12.3K") – nur als Ersatz
  function readPageLiqUsd() {
    for (const el of document.querySelectorAll("span,div,p,dt,th")) {
      if (el.children.length > 1 || !/^liquidity$/i.test(norm(el.textContent)) || !visible(el)) continue;
      for (const box of [el.nextElementSibling, el.parentElement, el.parentElement && el.parentElement.parentElement]) {
        if (!box) continue;
        const t = norm(box.textContent);
        if (t.length > 60) continue;
        const m = t.match(/\$\s?([\d.,]+)\s?([KMB])?/i);
        if (m) { const v = parseNum(m[1] + (m[2] || "")); if (v > 0) return v; }
      }
    }
    return null;
  }

  // Terminal: Holders-Tabelle mit absolut positionierten Zeilen (style.top), Remaining in USD.
  // Preisfall = 1 − 1/(1 + Verkaufswert/Liquidität)² mit Werten in derselben Währung:
  // Liquidität = Remaining der Pool-Zeile (Pump-Curve: virtuelle Reserven), sonst Liquidity $ aus token-stats ÷ 2 (eine Seite).
  async function topHolderImpactTerm() {
    toast("Checking top holder …");
    const mint = KT.coinMint();
    if (!mint) { toast("Open a Solana coin page (/trade/solana/…) and the Holders tab", "warn"); return; }
    let rows = [];
    try { rows = KT.holderRows(); } catch (e) { console.warn("[Kairos] Holder table", e); }
    console.log("[Kairos] Holder rows (Terminal):", rows.map((r) => `${r.name} ${r.pct}%${r.value != null ? " ≈" + (r.usd ? "$" : "") + r.value + (r.usd ? "" : " SOL") : ""}${r.isPool ? " (pool/curve, skipped: " + r.poolLabel + ")" : ""}`).join(" ; "));
    const real = rows.filter((r) => !r.isPool);
    if (!real.length) { toast("Top holder not readable – open the Holders tab and press Shift+L again", "warn"); return; }
    const top = real.reduce((m, r) => (r.pct > m.pct ? r : m), real[0]);
    const pools = rows.filter((r) => r.isPool && r.value > 0);
    const pool = pools.length ? pools.reduce((m, r) => (r.value > m.value ? r : m), pools[0]) : null;
    let su = 0;
    try { const r = await KX.send({ type: "solUsd" }); su = r && r.ok && r.solUsd > 0 ? r.solUsd : 0; } catch (e) { su = 0; }
    const toUsd = (v, usd) => (usd ? v : su > 0 ? v * su : null);
    const fmtSol = (v) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(3));
    const valUsd = top.value > 0 ? toUsd(top.value, top.usd) : null;
    const valTxt = top.value > 0 ? (!top.usd ? `≈ ${fmtSol(top.value)} SOL` : su > 0 ? `≈ ${fmtSol(top.value / su)} SOL` : `≈ $${top.value.toFixed(0)}`) : "";

    let Q = null, how = "";
    if (pool) {
      Q = toUsd(pool.value, pool.usd);
      const bc = KT.bondingCurve();
      const isCurve = /pump/i.test(pool.poolLabel + " " + pool.name) && bc && bc.value < 100;
      if (Q > 0 && isCurve && pool.pct > 0) {
        const T = pool.pct * 10;                  // Mio. Tokens bei 1 Mrd. Supply
        Q = Q * (T + 279.9) / T;                  // virtuelle Reserve der Pump-Curve
        how = `pool "${pool.name}" ${pool.pct}% (pump curve, virtual, T=${T.toFixed(1)}M)`;
      } else how = `pool "${pool.name}" ${pool.pct}%`;
    }
    if (!(Q > 0)) {
      const lq = KT.liquidity();
      if (lq) { Q = lq.value / 2; how = `token-stats Liquidity ${lq.text} ÷ 2`; }
    }
    if (valUsd > 0 && Q > 0) {
      const x = valUsd / Q;
      const drop = (1 - 1 / ((1 + x) * (1 + x))) * 100;
      console.log(`[Kairos] Shift+L Terminal: ${top.name} ${top.pct}% value=$${valUsd.toFixed(2)} · Q=$${Q.toFixed(2)} from ${how} · x=${x.toFixed(4)} → price −${drop.toFixed(1)}% (SOL=${su} USD)`);
      toast(`Top holder ${top.name} holds ${top.pct} % (${valTxt}) → on sell price ≈ −${drop.toFixed(1)} %`, drop > 30 ? "warn" : "ok");
      return;
    }
    const why = !(valUsd > 0) ? "value of the top holder row not found" : "pool row and liquidity not found";
    console.log(`[Kairos] Shift+L Terminal local not possible (${why}) – Fallback DexScreener`);
    let r = null;
    const lq = KT.liquidity();
    try { r = await KX.send({ type: "holderImpact", mint, pct: top.pct, pageLiqUsd: lq ? lq.value : null }); } catch (e) { r = null; }
    if (!r || !r.ok || r.drop == null) {
      toast(`Top holder ${top.name} holds ${top.pct} % → price impact not determinable: ${why}, and no external price available.`, "warn");
      return;
    }
    const drop = r.drop * 100;
    const solTxt = r.valueSol > 0 ? `≈ ${fmtSol(r.valueSol)} SOL` : valTxt || "value unknown";
    toast(`Top holder ${top.name} holds ${top.pct} % (${solTxt}) → on sell price ≈ −${drop.toFixed(1)} %`, drop > 30 ? "warn" : "ok");
  }

  async function topHolderImpact() {
    if (TERM) return topHolderImpactTerm();
    toast("Checking top holder …");
    const mint = await currentMint();
    if (!mint) { toast("Coin on this page not recognized – open the coin page", "warn"); return; }
    let h = null, src = "table";
    try { h = readTopHolder(); } catch (e) { h = null; console.warn("[Kairos] Holder table", e); }
    if (!h) {
      // Fallback: On-Chain (Token-Account-Owner mit Programm ≠ System Program gelten nicht als Wallet)
      let rr = null;
      try { rr = await KX.send({ type: "topHolderRpc", mint }); } catch (e) { rr = null; }
      if (!rr || !rr.ok) {
        console.log("[Kairos] Shift+L on-chain fallback failed:", rr && rr.error);
        toast("Top holder not readable – open the Holders tab and press Shift+L again", "warn");
        return;
      }
      h = { pct: Math.round(rr.pct * 1000) / 1000, label: rr.owner.slice(0, 6) + "…" + rr.owner.slice(-4), skipped: 0 };
      src = "On-Chain";
    }
    console.log(`[Kairos] Shift+L picked: ${h.label} · ${h.pct}% (source: ${src}${h.skipped ? ", " + h.skipped + " pool/curve skipped" : ""})`);
    const fmtSol = (v) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(3));

    // 1) Lokal aus der Holder-Tabelle (ohne externen Kurs)
    if (h.valueSol > 0 && h.poolSol > 0) {
      let Q = h.poolSol, T = null;
      if (h.poolIsPumpCurve && h.poolPct > 0) {
        T = h.poolPct * 10;                       // Mio. Tokens bei 1 Mrd. Supply
        Q = h.poolSol * (T + 279.9) / T;          // virtuelle SOL-Reserve der Pump-Curve
      }
      const x = h.valueSol / Q;
      const drop = (1 - 1 / ((1 + x) * (1 + x))) * 100;
      console.log(`[Kairos] Shift+L local: valueSol=${h.valueSol} · Pool "${h.poolName}" poolSol=${h.poolSol} poolPct=${h.poolPct}% pumpCurve=${h.poolIsPumpCurve}${T != null ? " T=" + T.toFixed(1) + "M" : ""} → Q=${Q.toFixed(3)} SOL · x=${x.toFixed(4)} → price −${drop.toFixed(1)}%`);
      toast(`Top holder ${h.label} holds ${h.pct} % (≈ ${fmtSol(h.valueSol)} SOL) → on sell price ≈ −${drop.toFixed(1)} %`, drop > 30 ? "warn" : "ok");
      return;
    }
    const localWhy = !(h.valueSol > 0) ? "SOL value of the top holder row not found" : "pool row not found";
    console.log(`[Kairos] Shift+L local not possible (${localWhy}): valueSol=${h.valueSol} poolSol=${h.poolSol} – Fallback DexScreener`);

    // 2) Fallback: bisheriger DexScreener-Weg
    let r = null;
    try { r = await KX.send({ type: "holderImpact", mint, pct: h.pct, pageLiqUsd: readPageLiqUsd() }); } catch (e) { r = null; }
    if (!r || !r.ok) {
      console.log("[Kairos] Shift+L no price:", r && r.error);
      toast(`Top holder ${h.label} holds ${h.pct} % → price impact not determinable: ${localWhy}, and no external price available.`, "warn");
      return;
    }
    if (r.drop == null) {
      console.log("[Kairos] Shift+L no liquidity, value ≈", r.valueSol, "SOL");
      toast(`Top holder ${h.label} holds ${h.pct} % → price impact not determinable: ${localWhy}, and no liquidity known.`, "warn");
      return;
    }
    const drop = r.drop * 100;
    toast(`Top holder ${h.label} holds ${h.pct} % (≈ ${fmtSol(r.valueSol)} SOL) → on sell price ≈ −${drop.toFixed(1)} %`, drop > 30 ? "warn" : "ok");
    console.log(`[Kairos] Shift+L result: ${h.label} ${h.pct}% ≈ ${r.valueSol.toFixed(2)} SOL → price −${drop.toFixed(1)}% (${r.liqText}, source: ${src})`);
  }

  // Papertrading liegt in paper.js (Panel nur auf Coin-Seiten)
  function schedulePanel() {}

  // ---------- Paper-Quick-Buy auf Pulse-Karten ----------
  // Eigener lila Knopf (NICHT Axioms echter Quick-Buy). Beschriftung nur per CSS (data-l → ::after),
  // damit keine Textknoten in der Karte landen und Fee/Holder/Krone-Erkennung ungestört bleibt.
  // Terminal: /trenches und die Trenches-Seitenleiste der Solana-Coin-Seite
  const onPulse = () => (TERM ? /^\/trenches(?:[/?#]|$)/i.test(location.pathname) || !!KT.coinPair() : /\/pulse/i.test(location.pathname));
  const qbOn = () => cfg.enabled && cfg.paper && onPulse();
  const fmtAmt = (v) => String(+Number(v || 0).toFixed(4));

  function syncQuickBuy(cards) {
    syncQBar();
    if (!qbOn()) { document.querySelectorAll(".kr-qb").forEach((b) => b.remove()); return; }
    const label = "⚡ " + fmtAmt(cfg.paperAmount);
    for (const card of cards) {
      let b = card.querySelector(":scope > .kr-qb");
      if (!b) {
        if (getComputedStyle(card).position === "static") card.style.position = "relative";
        b = document.createElement("button");
        b.type = "button"; b.className = "kr-qb"; b.title = "Paper buy (practice, no real trade)";
        const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
        for (const ev of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "auxclick"]) b.addEventListener(ev, stop);
        b.addEventListener("click", (e) => {
          stop(e);
          // Terminal: Karte vom Knopf aus suchen (Listen sind virtualisiert, Karten-Elemente werden wiederverwendet)
          const it = TERM ? KT.item(b) : null;
          quickAction("buy", it ? it.card : card);
        });
        card.appendChild(b);
      }
      if (TERM) { const it = KT.item(card); const ca = it ? it.mint : ""; if (b.dataset.krCa !== ca) b.dataset.krCa = ca; }
      if (b.dataset.l !== label) b.dataset.l = label;
      let sz = QB_SIZES.includes(cfg.qbSize) ? cfg.qbSize : "s";
      if (TERM) sz = placeTermQb(card, b, sz);   // Terminal: Ultra-Rahmen nur, wenn er neben die V/MC/F-Spalte passt
      if (b.dataset.sz !== sz) b.dataset.sz = sz;
    }
  }
  // Terminal: Paper-Knopf links neben Terminals eigenem Quick-Buy [data-trenches-quick-buy] (nie darüber, nie anklicken).
  // S/M/L: kompakter Knopf, Abstand je Karte gemessen (--kr-qb-r / --kr-qb-b).
  // Ultra: Rahmen wie auf Axiom im rechten Kartenteil, endet links vor Terminals Spalte mit V/MC/F und "0 SOL"
  // (--kr-qb-ur = Abstand rechts, --kr-qb-w = Breite). Passt er nicht (z. B. schmale Seitenleiste) → kompakter Knopf L.
  // Rückgabe: tatsächlich gezeigte Größe.
  const TQ_MIN_W = 150, TQ_LEFT_GAP = 96;   // Mindestbreite des Rahmens; links Platz für Bild + Name lassen
  function setVar(b, k, v) { if (b.style.getPropertyValue(k) !== v) b.style.setProperty(k, v); }
  function placeTermQb(card, b, sz) {
    if (b.dataset.site !== "t") b.dataset.site = "t";
    const cr = card.getBoundingClientRect();
    const q = card.querySelector("[data-trenches-quick-buy]");
    const qr = q ? q.getBoundingClientRect() : null;
    if (qr && qr.width > 0 && cr.width > 0) {
      setVar(b, "--kr-qb-r", Math.max(0, Math.round(cr.right - qr.left + 6)) + "px");
      setVar(b, "--kr-qb-b", Math.max(2, Math.round(cr.bottom - qr.bottom)) + "px");
    }
    if (sz !== "ultra" || !(cr.width > 0)) return sz;
    // linke Kante der rechten Spalte: V/MC (Eltern-Element der MC-Gruppe), Fees, Terminals Knopf
    const els = [q];
    const mc = card.querySelector('[aria-label="Market cap"]');
    if (mc) els.push(mc, mc.parentElement);
    els.push(card.querySelector('[aria-label="Total fees"]'));
    let colLeft = Infinity;
    for (const el of els) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.left > cr.left && r.left < colLeft) colLeft = r.left;
    }
    if (!isFinite(colLeft)) return "l";
    const right = Math.round(cr.right - colLeft + 8);
    const w = Math.round(Math.min(cr.width * 0.4, colLeft - 8 - (cr.left + TQ_LEFT_GAP)));
    if (w < TQ_MIN_W) return "l";
    setVar(b, "--kr-qb-ur", right + "px");
    setVar(b, "--kr-qb-w", w + "px");
    return "ultra";
  }

  // Betrags-Feld unten links (nur im Pulse, nur mit aktivem Papertrading)
  const QB_SIZES = ["s", "m", "l", "ultra"];
  const QB_COLORS = [["#8b5cf6", "Purple"], ["#3b82f6", "Blue"], ["#22d3ee", "Cyan"], ["#10b981", "Green"], ["#f59e0b", "Orange"],
    ["#ec4899", "Pink"], ["#ef4444", "Red"], ["#e5e7eb", "White"], ["#6b7280", "Gray"]];
  const qbHex = () => (/^#[0-9a-f]{6}$/i.test(cfg.qbColor || "") ? cfg.qbColor : "#8b5cf6");
  // Knopf-Farbe als CSS-Variablen; Schrift dunkel bei hellen Farben
  function applyQbColor() {
    const hx = qbHex(), n = parseInt(hx.slice(1), 16);
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    const st = document.documentElement.style;
    if (st.getPropertyValue("--kr-qb-c") !== hx) st.setProperty("--kr-qb-c", hx);
    const tx = lum > 0.62 ? "#111111" : "#ffffff";
    if (st.getPropertyValue("--kr-qb-t") !== tx) st.setProperty("--kr-qb-t", tx);
  }
  function syncQBar() {
    let bar = document.getElementById("kr-qbar");
    if (!qbOn()) { if (bar) bar.remove(); return; }
    applyQbColor();
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "kr-qbar";
      bar.innerHTML = '<span class="kr-qbar-l">⚡ PAPER</span><input type="number" step="any" min="0" inputmode="decimal"><span class="kr-qbar-u">SOL</span>' +
        '<span class="kr-qbar-sz" title="Size of the quick-buy button on the cards">' +
        QB_SIZES.map((s) => `<button type="button" data-sz="${s}">${s === "ultra" ? "Ultra" : s.toUpperCase()}</button>`).join("") + "</span>" +
        '<button type="button" class="kr-qbar-dot" title="Color of the quick-buy button"></button>' +
        '<div class="kr-qbar-pal" hidden>' +
        QB_COLORS.map(([c, n]) => `<button type="button" data-c="${c}" title="${n}" style="background:${c}"></button>`).join("") +
        '<label title="Custom color">🎨<input type="color"></label></div>';
      const pal = bar.querySelector(".kr-qbar-pal"), pick = pal.querySelector("input[type=color]");
      bar.querySelector(".kr-qbar-dot").addEventListener("click", (e) => { e.stopPropagation(); pal.hidden = !pal.hidden; pick.value = qbHex(); });
      for (const sw of pal.querySelectorAll("button[data-c]")) {
        sw.addEventListener("click", (e) => { e.stopPropagation(); KX.set({ qbColor: sw.dataset.c }); pal.hidden = true; });
      }
      pick.addEventListener("input", () => { cfg.qbColor = pick.value; applyQbColor(); });           // Live-Vorschau
      pick.addEventListener("change", () => KX.set({ qbColor: pick.value }));
      document.addEventListener("mousedown", (e) => { if (!bar.contains(e.target)) pal.hidden = true; }, true);
      for (const btn of bar.querySelectorAll(".kr-qbar-sz button")) {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (cfg.qbSize !== btn.dataset.sz) KX.set({ qbSize: btn.dataset.sz });
        });
      }
      const inp = bar.querySelector("input");
      const commit = () => {
        const v = parseFloat(String(inp.value).replace(",", "."));
        if (v > 0 && v !== cfg.paperAmount) KX.set({ paperAmount: v });
        else inp.value = fmtAmt(cfg.paperAmount);
      };
      inp.addEventListener("change", commit);
      inp.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { commit(); inp.blur(); } });
      for (const ev of ["keyup", "keypress"]) inp.addEventListener(ev, (e) => e.stopPropagation());
      document.documentElement.appendChild(bar);
    }
    const inp = bar.querySelector("input");
    if (document.activeElement !== inp && inp.value !== fmtAmt(cfg.paperAmount)) inp.value = fmtAmt(cfg.paperAmount);
    const cur = QB_SIZES.includes(cfg.qbSize) ? cfg.qbSize : "s";
    for (const btn of bar.querySelectorAll(".kr-qbar-sz button")) btn.classList.toggle("on", btn.dataset.sz === cur);
    for (const sw of bar.querySelectorAll(".kr-qbar-pal button[data-c]")) sw.classList.toggle("on", sw.dataset.c.toLowerCase() === qbHex().toLowerCase());
  }

  // ---------- Steuerung ----------
  let scheduled = false;
  function schedule() {
    if (scheduled || KX.dead) return;
    scheduled = true;
    // Terminal: virtualisierte Listen ändern sich ständig (Alter-Ticker, neue Karten) → höchstens alle 1,5 s ein Lauf
    setTimeout(scan, TERM ? Math.max(700, 1500 - (Date.now() - lastScanAt)) : 400);
  }

  const observer = new MutationObserver((muts) => {
    for (const m of muts) {
      const node = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (node && node.closest && node.closest("#cr-debug,#cr-chip,#cr-toast,#cr-paper,#kr-qbar,.kr-qb,.kr-bundle,#kr-bundle-page,#kr-candles,#kr-trial")) continue;
      schedule();
      return;
    }
  });
  KX.onStop(() => observer.disconnect());

  // PRO = gültige Lizenz oder laufende 24-h-Testphase (trial.js). "trialTouch" startet die Testphase beim
  // ersten Laden von axiom.trade (nur einmal, danach liefert es nur den Status).
  const proStatus = () => KX.send({ type: "trialTouch" }).then((r) => (r && r.ok ? r : null));
  // Free: Paper-Trading + Farbthemen. PRO: alle Pulse-Werkzeuge (Holder, Krone, Fees, Shortcuts/Shift+L, Alerts, Bundle).
  // Einstellungen bleiben gespeichert, sie werden ohne PRO nur zur Laufzeit abgeschaltet.
  let pro = false;
  const tier = () => { if (!pro) { cfg.showFees = false; cfg.showHolders = false; cfg.showCrown = false; cfg.quick = false; cfg.alertsOn = false; cfg.bundleOn = false; } };
  const SHOP = "https://kairos.kairostools.workers.dev/";   // gleiche Kaufseite wie "Get PRO" im Popup

  // Einmalige Meldung nach Ablauf der Testphase (mit Kauf-Knopf inkl. Geräte-Code)
  function trialEndedToast(deviceId) {
    if (document.getElementById("kr-trial")) return;
    const box = document.createElement("div");
    box.id = "kr-trial";
    const txt = document.createElement("span");
    txt.textContent = "Your Kairos PRO trial ended. Get PRO for lifetime access.";
    const buy = document.createElement("button");
    buy.textContent = "Get PRO";
    buy.addEventListener("click", () => { window.open(SHOP + "?code=" + encodeURIComponent(deviceId || "") + "#buy", "_blank", "noopener"); box.remove(); });
    const x = document.createElement("button");
    x.className = "x"; x.textContent = "×"; x.title = "Close";
    x.addEventListener("click", () => box.remove());
    box.append(txt, buy, x);
    document.documentElement.appendChild(box);
  }

  let started = false;
  proStatus().then((st) => {
    pro = !!(st && st.active);
    const tr = st && st.trial;
    if (st && !st.licensed && tr) {
      // Testphase läuft → zum Ablauf einmal neu laden, damit alles sauber auf Free umschaltet
      if (tr.active && tr.msLeft > 0) setTimeout(() => location.reload(), Math.min(tr.msLeft + 1500, 2147483000));
      if (tr.ended && !tr.notified) {
        trialEndedToast(st.deviceId);
        KX.send({ type: "trialNotified" });
      }
    }
    started = true;
    KX.get(DEFAULTS).then((v) => {
      cfg = { ...DEFAULTS, ...v };
      tier();
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      schedule();
      schedulePanel();
    });
  });

  KX.onChanged((changes) => {
    if ("kairosLicense" in changes) {
      const nv = changes.kairosLicense.newValue, ov = changes.kairosLicense.oldValue;
      if (!!(nv && nv.valid) !== !!(ov && ov.valid)) { location.reload(); return; }
    }
    if ("kairosTrialDebug" in changes) { location.reload(); return; }   // Test-Dauer umgestellt → Status neu
    if (!started) return;
    for (const k of Object.keys(changes)) if (k in DEFAULTS) cfg[k] = changes[k].newValue;
    tier();
    if (Object.keys(changes).some((k) => k in DEFAULTS)) { clearAll(); schedule(); }
    schedulePanel();
  });

  window.addEventListener("resize", schedule);
  window.addEventListener("scroll", schedule, true);
})();
