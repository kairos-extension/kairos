// Kairos: Lese-Hilfen für Terminal (trade.padre.gg). Wird vor content.js/paper.js geladen (gleiche isolierte Welt).
// Nur LESEN: keine Klicks, nie [data-trenches-quick-buy]. Keine gehashten CSS-Klassen – nur data-*, aria-label, role, href, style.top und Texte.
// Nur Solana: Karten "SOLANA:<CA>-<SPALTE>" und Coin-Seiten /trade/solana/<CA>. Auf Axiom ist alles hier aus (on = false).
(() => {
  if (globalThis.KairosTerm) return;
  const on = location.hostname === "trade.padre.gg";
  const B58 = "[1-9A-HJ-NP-Za-km-z]{32,44}";
  const COIN_RE = new RegExp(`^/trade/solana/(${B58})(?:[/?#]|$)`);
  const ITEM_RE = new RegExp(`^SOLANA:(${B58})-([A-Z_]+)$`);
  const CATS = { NEW: "new", ALMOST_BONDED: "final", RECENTLY_BONDED: "migrated" };
  const SUB = { "₀": 0, "₁": 1, "₂": 2, "₃": 3, "₄": 4, "₅": 5, "₆": 6, "₇": 7, "₈": 8, "₉": 9 };
  const norm = (t) => String(t || "").replace(/[\s ]+/g, " ").trim();

  // Zahl aus Terminal-Text: "$17.8K", "1B", "4.13", "1,471", "95%", "$ 615.25" und Index-Ziffern "$0.0₄178" (= 0.0000178, 4 Nullen)
  function num(t) {
    let s = norm(t).replace(/^\$\s*/, "").replace(/\s*%$/, "");
    const sm = s.match(/^0[.,]0([₀-₉]+)(\d+)$/);
    if (sm) {
      const z = [...sm[1]].reduce((a, c) => a * 10 + SUB[c], 0);
      const v = parseFloat("0." + "0".repeat(z) + sm[2]);
      return isFinite(v) ? v : null;
    }
    const m = s.match(/^(\d[\d.,]*)\s?([KMB])?$/i);
    if (!m) return null;
    let n = m[1];
    if (n.includes(",") && n.includes(".")) n = n.replace(/,/g, "");
    else if (/^\d{1,3}(,\d{3})+$/.test(n)) n = n.replace(/,/g, "");
    else n = n.replace(",", ".");
    const v = parseFloat(n) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || "").toLowerCase()] || 1);
    return isFinite(v) ? v : null;
  }

  // Textblätter (zusammenhängende Textknoten je Element, wie leafTexts in content.js)
  function leaves(root) {
    const out = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n, cur = null;
    const push = (c) => { const t = norm(c.raw); if (t) out.push({ t, el: c.el }); };
    while ((n = w.nextNode())) {
      const el = n.parentElement;
      if (!el) continue;
      if (cur && cur.el === el) cur.raw += n.nodeValue;
      else { if (cur) push(cur); cur = { raw: n.nodeValue, el }; }
    }
    if (cur) push(cur);
    return out;
  }

  // ACHTUNG: In der URL /trade/solana/<ADRESSE> steht die Pair-/Pool-Adresse, NICHT die CA (Token-Mint).
  // Die CA steht in [data-testid="token-info"]: Kopier-Knopf id="button-copy-address-context-<CA>",
  // Solscan-Link /token/<CA>, pump.fun-Link /coin/<CA>. Nur innerhalb von token-info suchen (die Trenches-
  // Seitenleiste hat eigene Kopier-Knöpfe mit anderen CAs).
  const coinPair = () => {
    if (!on) return null;
    const m = location.pathname.match(COIN_RE);
    return m ? m[1] : null;
  };
  const ADDR_RE = new RegExp(`^${B58}$`);
  function tokenInfoMint() {
    const box = document.querySelector('[data-testid="token-info"]');
    if (!box) return null;
    const b = box.querySelector('[id^="button-copy-address-context-"]');
    const fromBtn = b ? b.id.slice("button-copy-address-context-".length) : "";
    const a = box.querySelector('a[href^="https://solscan.io/token/"]');
    const fromLink = a ? ((a.getAttribute("href") || "").match(new RegExp(`/token/(${B58})`)) || [])[1] || "" : "";
    if (ADDR_RE.test(fromBtn) && (!fromLink || fromLink === fromBtn)) return fromBtn;
    return ADDR_RE.test(fromLink) ? fromLink : null;
  }
  // CA des Coins auf der Coin-Seite (gleiche Schreibweise wie in [data-trenches-item]), sonst null.
  // Je URL gemerkt. Nach einem Seitenwechsel steht kurz noch die token-info des alten Coins da → bis 3 s abwarten.
  let cm = { path: "", mint: null, prev: null, since: 0 };
  function coinMint() {
    const pair = coinPair();
    if (!pair) return null;
    const path = location.pathname;
    if (path !== cm.path) cm = { path, mint: null, prev: cm.mint || cm.prev, since: Date.now() };
    if (cm.mint) return cm.mint;
    const t = tokenInfoMint();
    if (!t || (t === cm.prev && Date.now() - cm.since < 3000)) return null;
    cm.mint = t;
    return t;
  }

  // Trenches-Karte: Wurzel [data-trenches-item="SOLANA:<CA>-<SPALTE>"] (auch in der Seitenleiste der Coin-Seite)
  const CARD_SEL = '[data-trenches-item^="SOLANA:"]';
  function item(el) {
    const card = el && el.closest ? el.closest(CARD_SEL) : null;
    if (!card) return null;
    const m = (card.getAttribute("data-trenches-item") || "").match(ITEM_RE);
    return m ? { card, mint: m[1], cat: CATS[m[2]] || null } : null;
  }
  const cards = () => (on ? [...document.querySelectorAll(CARD_SEL)] : []);

  // Letzte passende Zahl in einer Gruppe [role=group][aria-label="…"] der Karte ("F" + Icon + "0.478")
  function groupNum(card, label, re) {
    const g = card.querySelector(`[aria-label="${label}"]`);
    if (!g) return null;
    const L = leaves(g);
    for (let i = L.length - 1; i >= 0; i--) {
      if (!re.test(L[i].t)) continue;
      const v = num(L[i].t);
      if (v != null) return { value: v, el: L[i].el };
    }
    return null;
  }
  // Dev-Krone: Element mit [data-rate-pcnt], Text "1,471 / 196,939" (migriert / erstellt)
  // Ohne Quote (z. B. "0 / 1") fehlt [data-rate-pcnt] → Ersatz: Element aus genau drei span[data-slot="text"] "x", "/", "y"
  function crownEl(card) {
    const el = card.querySelector("[data-rate-pcnt]");
    if (el) return el;
    for (const box of card.querySelectorAll('[data-row-nav-ignore="true"] div')) {
      const k = box.children;
      if (k.length === 3 && [...k].every((x) => x.matches('span[data-slot="text"]')) && norm(k[1].textContent) === "/") return box;
    }
    return null;
  }
  function crown(card) {
    const el = crownEl(card);
    if (!el) return null;
    const m = norm(el.textContent).replace(/,/g, "").match(/^(\d+)\s?\/\s?(\d+)$/);
    if (!m) return null;
    const migrated = parseInt(m[1], 10), created = parseInt(m[2], 10);
    if (!created) return null;
    return { migrated, created, pct: (migrated / created) * 100, el };
  }
  // Marketcap der Karte aus [aria-label="Market cap"]: Text nach "MC" ("$803", "$2.6K", "$59K", "$1.2M", "$1.0B"),
  // auch wenn "$" und Zahl in eigenen Spans/Textknoten stehen. Terminal zeigt auch MCs unter $1.000 → jeder Wert > 0 gilt.
  function cardMc(card) {
    const g = card.querySelector('[aria-label="Market cap"]');
    if (!g) return null;
    const s = leaves(g).map((x) => x.t).join("").replace(/^MC/i, "").replace(/\s+/g, "");
    const m = s.match(/^\$?(\d[\d.,]*[KMB]?)/i);
    const v = m ? num(m[1]) : null;
    return v > 0 ? v : null;
  }
  // Ticker der Karte: erster großer span[data-slot="text"] (Schrift ≥ 15 px)
  function cardTicker(card) {
    for (const s of card.querySelectorAll('span[data-slot="text"]')) {
      const fs = parseFloat(s.style.fontSize || "0") || parseFloat(getComputedStyle(s).fontSize || "0");
      const t = norm(s.textContent);
      if (fs >= 15 && t && t.length <= 16 && !/^\$/.test(t) && !/^[\d.,%]+$/.test(t)) return t;
    }
    return "";
  }

  // ---------- Coin-Seite: [data-testid="token-stats"] / [data-testid="token-info"] ----------
  // Zelle über data-flip-key (fdv, liquidity, price, supply, bondingCurve …), sonst über den Label-Text
  function stat(key, labelRe) {
    const box = document.querySelector('[data-testid="token-stats"]');
    if (!box) return null;
    let cell = box.querySelector(`[data-flip-key="${key}"]`);
    if (!cell) cell = [...box.querySelectorAll("[data-flip-key]")].find((c) => { const L = leaves(c); return L.length && labelRe.test(L[0].t); }) || null;
    if (!cell) return null;
    const L = leaves(cell);
    for (const x of L) {
      if (labelRe.test(x.t)) continue;
      const v = num(x.t);
      if (v != null) return { value: v, usd: /\$/.test(x.t), text: x.t, el: x.el };
    }
    return null;
  }
  const MC_RE = /^market\s*cap$/i, LIQ_RE = /^liquidity$/i, PRICE_RE = /^price$/i, SUPPLY_RE = /^supply$/i, BC_RE = /^b\.?\s*curve$/i;
  const marketCap = () => {
    const mc = stat("fdv", MC_RE);
    if (mc && mc.usd && mc.value > 0) return { ...mc, src: "token-stats" };
    // Ersatz: Preis × Supply (Preis mit Index-Ziffern)
    const p = stat("price", PRICE_RE), s = stat("supply", SUPPLY_RE);
    if (p && p.usd && s && p.value > 0 && s.value > 0) return { value: p.value * s.value, usd: true, text: `${p.text} × ${s.text}`, el: p.el, src: "token-stats price×supply" };
    return null;
  };
  const liquidity = () => { const l = stat("liquidity", LIQ_RE); return l && l.usd && l.value > 0 ? l : null; };
  const bondingCurve = () => stat("bondingCurve", BC_RE);
  function ticker() {
    const box = document.querySelector('[data-testid="token-info"]');
    if (!box) return "";
    const h = box.querySelector('h1[data-slot="text"],h2[data-slot="text"],h1,h2');
    const t = norm(h ? h.textContent : "");
    return t && t.length <= 20 ? t : "";
  }

  // ---------- "Token Data & Security": Kacheln wie "Bundles H." / "Snipers H." ----------
  // Kachel = Eltern-Element des Labels (<div> … <span>25.3%</span> … <span data-slot="text">Bundles H.</span></div>).
  // Nur die Kachel selbst lesen (nicht höher), sonst würde der Wert einer Nachbar-Kachel genommen.
  // Rückgabe: { value } | { value: null, dash: true } (Kachel da, aber "-") | null (keine Kachel). Label wird gemerkt.
  const tileLbl = {};
  const TILE_PCT = /^<?\s?\d{1,3}(?:[.,]\d+)?\s?%$/;
  function tilePct(name, labelRe) {
    let lab = tileLbl[name];
    if (!(lab && lab.isConnected && labelRe.test(norm(lab.textContent)))) {
      lab = null;
      if (Date.now() - (tileLbl[name + "@miss"] || 0) < 3000) return null;   // nicht gefunden → höchstens alle 3 s neu suchen
      tileLbl[name + "@miss"] = 0;
      for (const s of document.querySelectorAll('span[data-slot="text"]')) {
        if (s.children.length || !labelRe.test(norm(s.textContent))) continue;
        lab = s; break;
      }
      tileLbl[name] = lab;
      if (!lab) tileLbl[name + "@miss"] = Date.now();
    }
    if (!lab || !lab.parentElement) return null;
    const L = leaves(lab.parentElement).filter((x) => x.el !== lab && !labelRe.test(x.t));
    const p = L.find((x) => TILE_PCT.test(x.t));
    if (p) {
      const v = parseFloat(p.t.replace(/[<%\s]/g, "").replace(",", "."));
      if (isFinite(v)) return { value: v, text: p.t };
    }
    return { value: null, dash: true, text: L.map((x) => x.t).join(" ") || "-" };
  }
  const bundlesTile = () => tilePct("bundles", /^bundles?\s*h\.?$/i);
  const snipersTile = () => tilePct("snipers", /^snipers?(?:\s*h\.?)?$/i);

  // ---------- Holders-Tabelle (Shift+L) ----------
  // Zeilen sind virtualisiert und absolut positioniert (style.top, 48 px). Reihenfolge über style.top, nicht über das DOM.
  // Pool/Vault/Curve nur über GANZE Feldtexte: Name-Feld (z. B. "PUMPFUN POOL") und aria-labels (z. B. "PumpFun liquidity pool").
  const POOL_NAME = /^(?:[A-Z0-9 .\-]{0,24}\s)?(?:POOL|VAULT|CURVE|AMM|LP|LOCKED|BURN(?:ED)?|INCINERATOR)$|^(pump\s*curve|bonding\s*curve|liquidity\s*pool|launch\s*lab\s*vault|pump\s*amm\s*pool|locked|burn(ed)?|incinerator|vault)$/i;
  const POOL_ARIA = /\b(?:pool|vault|curve|locked|burn(?:ed)?|incinerator)\b/i;
  const PCT = /^\d{1,3}(?:[.,]\d+)?\s?%$/;
  function rowOf(a) {
    let el = a;
    for (let i = 0; i < 14 && el && el !== document.body; i++, el = el.parentElement) {
      if (el.style && el.style.position === "absolute" && el.style.top !== "") return el;
    }
    return null;
  }
  function holderRows() {
    const rows = new Map();
    for (const a of document.querySelectorAll('a[aria-label="Open in Solscan"][href^="https://solscan.io/account/"]')) {
      const row = rowOf(a);
      if (!row || rows.has(row)) continue;
      const r = row.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) continue;
      const addr = ((a.getAttribute("href") || "").match(new RegExp(`/account/(${B58})`)) || [])[1] || "";
      // Angezeigter Name: Geschwister von [data-edit-name] ("ETEw…9gZ", "aloh", "PUMPFUN POOL")
      let name = "";
      const ed = row.querySelector("[data-edit-name]");
      if (ed && ed.parentElement) {
        const n = [...ed.parentElement.children].find((x) => x !== ed && norm(x.textContent));
        if (n) name = norm(n.textContent);
      }
      if (!name && addr) name = addr.slice(0, 4) + "…" + addr.slice(-4);
      const arias = [...row.querySelectorAll("[aria-label]")].map((x) => x.getAttribute("aria-label") || "")
        .filter((x) => !/^(open in solscan|edit name)$/i.test(x));
      const poolAria = arias.find((x) => POOL_ARIA.test(x)) || "";
      const isPool = POOL_NAME.test(name) || !!poolAria;
      // Remaining: "$ 615.25" (oder SOL-Wert) direkt vor dem Prozent-Badge "4.0%"
      const L = leaves(row);
      let pct = null, value = null, usd = true;
      for (let i = 1; i < L.length; i++) {
        if (!PCT.test(L[i].t)) continue;
        const prev = L[i - 1].t;
        const v = num(prev.replace(/^[◎≡]\s*/, ""));
        if (v == null) continue;
        pct = parseFloat(L[i].t.replace(",", "."));
        value = v; usd = /\$/.test(prev);
        break;
      }
      if (pct == null) continue;
      rows.set(row, { top: parseFloat(row.style.top) || 0, name, addr, pct, value, usd, isPool, poolLabel: poolAria || (isPool ? name : "") });
    }
    return [...rows.values()].sort((x, y) => x.top - y.top);
  }

  globalThis.KairosTerm = { on, num, leaves, coinMint, coinPair, item, cardMc, cards, groupNum, crown, cardTicker, stat, marketCap, liquidity, bondingCurve, ticker, holderRows, bundlesTile, snipersTile };
})();
