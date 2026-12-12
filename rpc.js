// Kairos RPC-Modul: gemeinsamer, NUR LESENDER Solana-RPC-Zugang für alle Funktionen (Hintergrund-Dienst).
// - Eigener RPC (PRO, Popup-Feld "rpcUrl") nur mit aktiver Lizenz UND erteilter optionaler Host-Berechtigung,
//   sonst die öffentlichen RPCs.
// - Cache (Map mit Zeitstempel), gleiche laufende Anfragen werden zusammengelegt.
// - Höchstens 3 Anfragen gleichzeitig, bei HTTP 429 kurz warten und erneut versuchen.
// - Die eigene URL wird NIE geloggt, nie in Fehlermeldungen oder Antworten übernommen und nur an den RPC selbst geschickt.
const KairosRpc = (() => {
  const PUBLIC = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"];
  const MAX_PARALLEL = 3;
  const RETRIES_429 = 3;
  const DEFAULT_TTL = 1000;      // ms – fängt Doppelanfragen ab, Aufrufer haben teils eigene Caches
  const CACHE_MAX = 500;

  const cache = new Map();       // key -> { at, val }
  const inflight = new Map();    // key -> Promise
  let active = 0;
  const waiting = [];
  let pref = "";                 // zuletzt funktionierender Endpunkt (nur im Speicher, nie geloggt)
  let tierAt = 0, tierOk = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- Gleichzeitigkeit (max. 3) ----------
  async function slot(fn) {
    if (active >= MAX_PARALLEL) await new Promise((r) => waiting.push(r));
    active++;
    try { return await fn(); }
    finally { active--; const next = waiting.shift(); if (next) next(); }
  }

  // ---------- eine Anfrage an einen Endpunkt, mit 429-Wiederholung ----------
  async function post(url, method, params) {
    for (let i = 0; ; i++) {
      const r = await slot(() => fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
      }));
      if (r.status === 429 && i < RETRIES_429) {
        const ra = Number(r.headers.get("retry-after"));
        await sleep(ra > 0 ? Math.min(ra * 1000, 4000) : 400 * 2 ** i);   // 0,4 / 0,8 / 1,6 s
        continue;
      }
      if (!r.ok) throw new Error("RPC HTTP " + r.status);              // ohne URL
      const d = await r.json();
      if (d.error) throw new Error(String(d.error.message || "RPC error"));
      return d.result;
    }
  }

  // ---------- Eigener RPC: nur PRO + Berechtigung ----------
  async function licensed() {
    if (Date.now() - tierAt < 60000) return tierOk;
    try {
      // PRO = Lizenz oder laufende Testphase (trial.js); ohne trial.js nur die Lizenz
      tierOk = typeof proStatus === "function" ? !!(await proStatus()).active
        : typeof licenseCheck === "function" && !!(await licenseCheck()).active;
    }
    catch (e) { tierOk = false; }
    tierAt = Date.now();
    return tierOk;
  }
  function originOf(u) {
    try { const x = new URL(u); return x.protocol === "https:" ? x.origin : ""; } catch (e) { return ""; }
  }
  async function customUrl() {
    const { rpcUrl } = await chrome.storage.local.get({ rpcUrl: "" });
    const u = String(rpcUrl || "").trim();
    const origin = originOf(u);
    if (!origin) return "";
    if (PUBLIC.includes(origin)) return u;                 // öffentlicher RPC, Berechtigung steht im Manifest
    if (!(await licensed())) return "";
    try {
      if (!(chrome.permissions && await chrome.permissions.contains({ origins: [origin + "/*"] }))) return "";
    } catch (e) { return ""; }
    return u;
  }

  // Liste der Endpunkte, eigener zuerst. Nur intern verwenden – nie loggen oder weitergeben.
  async function urls() {
    const c = await customUrl();
    const list = c ? [c, ...PUBLIC.filter((p) => p !== c)] : PUBLIC.slice();
    const pi = list.indexOf(pref);
    if (pi > 0) list.unshift(list.splice(pi, 1)[0]);
    return list;
  }

  function cacheGet(key, ttl) {
    const c = cache.get(key);
    return c && Date.now() - c.at < ttl ? c : null;
  }
  function cacheSet(key, val) {
    if (cache.size >= CACHE_MAX) {
      const now = Date.now();
      for (const [k, v] of cache) if (now - v.at > 60000) cache.delete(k);
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    }
    cache.set(key, { at: Date.now(), val });
  }

  // Mit Cache + Zusammenlegen gleicher Anfragen. key ohne URL.
  function cached(key, ttl, fn) {
    if (!(ttl > 0)) return fn();            // ttl 0 = nicht cachen (große Antworten, z. B. Signaturlisten)
    const hit = cacheGet(key, ttl);
    if (hit) return Promise.resolve(hit.val);
    if (inflight.has(key)) return inflight.get(key);
    const p = fn().then((v) => { cacheSet(key, v); return v; })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  // Aufruf über alle Endpunkte (eigener zuerst, dann öffentliche)
  function call(method, params, opt) {
    const ttl = opt && opt.ttl != null ? opt.ttl : DEFAULT_TTL;
    const key = method + "|" + JSON.stringify(params || []);
    return cached(key, ttl, async () => {
      const list = await urls();
      let last = null;
      for (let i = 0; i < list.length; i++) {
        try { const r = await post(list[i], method, params); pref = list[i]; return r; }
        catch (e) { last = e; }
      }
      throw last || new Error("RPC not reachable");
    });
  }

  // Aufruf an genau einen Endpunkt aus urls() (für zusammengehörige Abfragen vom selben Knoten)
  function callAt(url, method, params, opt) {
    const ttl = opt && opt.ttl != null ? opt.ttl : DEFAULT_TTL;
    const key = url + "|" + method + "|" + JSON.stringify(params || []);   // nur im Speicher
    return cached(key, ttl, () => post(url, method, params));
  }

  function clear() { cache.clear(); pref = ""; tierAt = 0; }

  // Einstellungen geändert → Cache und Lizenz-Merker leeren
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === "local" && (ch.rpcUrl || ch.kairosLicense || ch.kairosTrial || ch.kairosTrialDebug)) clear();
    });
  } catch (e) { /* Test-Umgebung ohne chrome.storage.onChanged */ }

  return { call, callAt, urls, clear };
})();
