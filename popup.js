const DEFAULTS = {
  enabled: true, debug: false, showChip: true, showFees: true, showHolders: true, showCrown: true,
  feeNew: 0.1, feeFinal: 1, feeMigrated: 8, holdersMin: 30, crownYellow: 3, crownGreen: 10,
  quick: true, quickMod: "shift", keyCopy: "C", keyDex: "D", keyRug: "R", keyX: "X", keyLiq: "L", keyBuy: "B",
  paper: false, paperAmount: 0.5, paperStart: 10, paperFee: 0.001, paperImpact: false,
  rpcUrl: "", theme: "purple", alertsOn: false, alertSound: true,
  bundleOn: false, bundleYellow: 10, bundleRed: 25,
  candleOn: false, candleTh: 25, candleTop: 3, candleBox: true,
  selCard: "", selFee: "", selHolders: ""
};

const savedEl = document.getElementById("saved");
let savedTimer;
function flashSaved() {
  savedEl.classList.add("show");
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => savedEl.classList.remove("show"), 1200);
}

const dot = (c) => `<span class="dot" style="background:var(--${c})"></span>`;

function renderHints(cfg) {
  const two = (id, v) => {
    document.getElementById("h-" + id).innerHTML = `${dot("red")}below ${v}${dot("green")}from ${v}`;
  };
  two("feeNew", cfg.feeNew);
  two("feeFinal", cfg.feeFinal);
  two("feeMigrated", cfg.feeMigrated);
  two("holdersMin", cfg.holdersMin);
  document.getElementById("h-crownYellow").innerHTML = `${dot("red")}below ${cfg.crownYellow}%${dot("yellow")}from ${cfg.crownYellow}%`;
  document.getElementById("h-crownGreen").innerHTML = `${dot("yellow")}below ${cfg.crownGreen}%${dot("green")}from ${cfg.crownGreen}%`;
}

// Eigener RPC (PRO): Host-Berechtigung nur für genau diese Domain, per optional_host_permissions.
// Die URL wird nie geloggt und nur in chrome.storage.local gespeichert.
const PUBLIC_RPC = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"];
function rpcOrigin(u) {
  try { const x = new URL(u); return x.protocol === "https:" && x.hostname ? x.origin : ""; } catch (e) { return ""; }
}
function setupRpc(saved) {
  const inp = document.getElementById("rpcUrl"), btn = document.getElementById("rpcSave"), st = document.getElementById("rpcState");
  if (!inp || !btn) return;
  inp.value = saved || "";
  const state = (t, ok) => { st.textContent = t; st.style.color = ok ? "var(--green)" : ok === false ? "var(--red)" : ""; };
  const check = async (u) => {
    const o = rpcOrigin(u);
    if (!u) return state("Public RPCs");
    if (!o) return state("Invalid (https:// only)", false);
    if (PUBLIC_RPC.includes(o)) return state("Active ✓", true);
    const has = await chrome.permissions.contains({ origins: [o + "/*"] }).catch(() => false);
    state(has ? "Active ✓" : "No access – press the button", has);
  };
  check(inp.value.trim());
  btn.addEventListener("click", async () => {
    const u = inp.value.trim();
    const o = rpcOrigin(u);
    const { rpcUrl: old } = await chrome.storage.local.get({ rpcUrl: "" });
    const oldO = rpcOrigin(old);
    if (u && !o) return state("Invalid (https:// only)", false);
    if (o && !PUBLIC_RPC.includes(o)) {
      // muss direkt im Klick passieren (User-Geste)
      const ok = await chrome.permissions.request({ origins: [o + "/*"] }).catch(() => false);
      if (!ok) return state("Access denied – not saved", false);
    }
    await chrome.storage.local.set({ rpcUrl: u });
    // alte Berechtigung wieder abgeben, wenn die Domain gewechselt hat
    if (oldO && oldO !== o && !PUBLIC_RPC.includes(oldO)) chrome.permissions.remove({ origins: [oldO + "/*"] }).catch(() => {});
    flashSaved();
    check(u);
  });
}

// ---------- Alerts (PRO): 5 Regeln + letzte 20 Treffer ----------
const RULE_DEF = { on: false, col: "all", fee: 0, holders: 0, crown: 0, mcMin: 0, mcMax: 0 };
const COLS = [["all", "All columns"], ["new", "New Pairs"], ["final", "Final Stretch"], ["migrated", "Migrated"]];
const CAT_NAME = { new: "New Pairs", final: "Final Stretch", migrated: "Migrated" };
function el(tag, props, kids) {
  const e = document.createElement(tag);
  Object.assign(e, props || {});
  for (const k of kids || []) e.append(k);
  return e;
}
async function setupAlerts() {
  const box = document.getElementById("alertRules"), list = document.getElementById("alertHits");
  if (!box || !list) return;
  const st = await chrome.storage.local.get({ alertRules: [] });
  const rules = Array.from({ length: 5 }, (_, i) => ({ ...RULE_DEF, ...((st.alertRules || [])[i] || {}) }));
  const save = () => chrome.storage.local.set({ alertRules: rules }).then(flashSaved);

  rules.forEach((r, i) => {
    const wrap = el("div", { className: "rule" + (r.on ? "" : " off") });
    const on = el("input", { type: "checkbox", checked: !!r.on, title: "Rule on/off" });
    const col = el("select", {}, COLS.map(([v, t]) => el("option", { value: v, textContent: t, selected: r.col === v })));
    const numIn = (k, step) => {
      const inp = el("input", { type: "number", min: "0", step, value: r[k] ? String(r[k]) : "", placeholder: "–" });
      inp.addEventListener("input", () => { const v = parseFloat(inp.value); r[k] = isFinite(v) && v > 0 ? v : 0; save(); });
      return inp;
    };
    const crown = el("select", {}, [[0, "any"], [3, "≥ 3 %"], [10, "≥ 10 %"]].map(([v, t]) => el("option", { value: String(v), textContent: t, selected: Number(r.crown) === v })));
    on.addEventListener("change", () => { r.on = on.checked; wrap.classList.toggle("off", !r.on); save(); });
    col.addEventListener("change", () => { r.col = col.value; save(); });
    crown.addEventListener("change", () => { r.crown = Number(crown.value); save(); });
    const lab = (t, inp) => el("label", {}, [t, inp]);
    wrap.append(
      el("div", { className: "rh" }, [el("b", { textContent: "Rule " + (i + 1) }), col, on]),
      el("div", { className: "rg" }, [
        lab("Fees min (SOL)", numIn("fee", "0.1")), lab("Holders min", numIn("holders", "1")), lab("Crown min", crown),
        lab("MC min (K$)", numIn("mcMin", "1")), lab("MC max (K$)", numIn("mcMax", "1")), el("span")
      ])
    );
    box.append(wrap);
  });

  const ago = (t) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? Math.round(s) + "s" : s < 3600 ? Math.round(s / 60) + "m" : Math.round(s / 3600) + "h"; };
  const fmtK = (v) => v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? (v / 1e3).toFixed(1) + "K" : String(Math.round(v));
  const render = (hits) => {
    list.replaceChildren();
    if (!hits.length) { list.append(el("li", { className: "empty", textContent: "No matches yet" })); return; }
    for (const h of hits) {
      const vals = [CAT_NAME[h.cat] || (h.site === "terminal" ? "Trenches" : "Pulse")];
      if (h.fee != null) vals.push("F " + h.fee.toFixed(2));
      if (h.holders != null) vals.push("H " + h.holders);
      if (h.crown != null) vals.push("♛ " + h.crown.toFixed(0) + "%");
      if (h.mc != null) vals.push("$" + fmtK(h.mc));
      const li = el("li", { title: "Open the coin page on " + (h.site === "terminal" ? "Terminal" : "Axiom") }, [
        el("span", { textContent: `${h.symbol || h.mint.slice(0, 6)} · R${h.rule} · ${vals.join(" · ")}` }),
        el("span", { textContent: ago(h.at) })
      ]);
      li.addEventListener("click", () => chrome.tabs.create({ url: (h.site === "terminal" ? "https://trade.padre.gg/trade/solana/" : "https://axiom.trade/token/") + h.mint }));
      list.append(li);
    }
  };
  render((await chrome.storage.local.get({ alertHits: [] })).alertHits || []);
  chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.alertHits) render(ch.alertHits.newValue || []); });
  document.getElementById("alertClear").addEventListener("click", () => chrome.storage.local.set({ alertHits: [] }));
}

(async () => {
  setupAlerts();
  // Farbthema: Auswahl füllen und sofort anwenden
  const themeSel = document.getElementById("theme");
  for (const t of PulsarThemes.list) {
    const o = document.createElement("option"); o.value = t.id; o.textContent = t.label; themeSel.append(o);
  }
  const cfg = await chrome.storage.local.get(DEFAULTS);
  PulsarThemes.apply(document.documentElement, cfg.theme);
  themeSel.addEventListener("change", () => PulsarThemes.apply(document.documentElement, themeSel.value));
  renderHints(cfg);

  setupRpc(cfg.rpcUrl);

  for (const [k, def] of Object.entries(DEFAULTS)) {
    const el = document.getElementById(k);
    if (!el || k === "rpcUrl") continue;   // rpcUrl: eigener Knopf mit Berechtigungsanfrage (setupRpc)
    if (typeof def === "boolean") el.checked = cfg[k];
    else el.value = cfg[k];

    const save = () => {
      let v;
      if (typeof def === "boolean") v = el.checked;
      else if (typeof def === "number") {
        v = parseFloat(el.value);
        if (isNaN(v) || v < 0) return;
      } else if (k.startsWith("key")) {
        v = el.value.replace(/[^a-z]/gi, "").slice(-1).toUpperCase();
        el.value = v;
        if (!v) return;
      } else v = el.value.trim();
      cfg[k] = v;
      renderHints(cfg);
      chrome.storage.local.set({ [k]: v }).then(flashSaved);
    };
    el.addEventListener(typeof def === "number" || el.type === "text" ? "input" : "change", save);
  }

  // Debug: Beispiel-Trades für den PnL-Kalender (Standard aus). An = einfügen, Aus = wieder löschen.
  const calDemo = document.getElementById("calDemo");
  if (calDemo) {
    chrome.storage.local.get({ kairosCalDemo: false }).then((v) => { calDemo.checked = v.kairosCalDemo === true; });
    calDemo.addEventListener("change", () => {
      const on = calDemo.checked;
      calDemo.disabled = true;
      chrome.runtime.sendMessage({ type: "paperCalDemo", on }, (r) => {
        calDemo.disabled = false;
        if (chrome.runtime.lastError || !r || !r.ok) { calDemo.checked = !on; return; }
        flashSaved();
      });
    });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === "local" && ch.kairosCalDemo) calDemo.checked = ch.kairosCalDemo.newValue === true;
    });
  }
})();
