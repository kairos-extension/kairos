// Kairos Hintergrund-Dienst: DexScreener-Abfragen, pump.fun-Bonding-Curve (On-Chain), Top-Holder und Papertrading-Engine.
// Nur LESENDE RPC-Aufrufe – keine Transaktionen, keine Wallets, keine Keys.
importScripts("pnl.js", "license.js", "trial.js", "rpc.js");   // PulsarPnl: Live-PnL-Rechnung; KairosRpc: gemeinsames RPC-Modul
const DS = "https://api.dexscreener.com";
const SOL_MINT = "So11111111111111111111111111111111111111112";
const SYS_PROGRAM = "11111111111111111111111111111111";
const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const DEF = {
  paperFee: 0.001, paperImpact: false, paperSlippage: 30, paperPrio: 0, paperTip: 0,
  paperDelay: 0, paperStart: 10, rpcUrl: "",
  paperProfile: 0, paperProfiles: null   // Presets P1–P3, je mit fx = { on, buy:{slip,prio,tip}, sell:{slip,prio,tip} }
};

const mintCache = new Map();
const sol = { price: 0, at: 0 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isAddr = (a) => typeof a === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);

// ---------- RPC (alles über rpc.js: Cache, max. 3 parallel, 429-Retry, eigener RPC nur PRO) ----------
const rpc = (url, method, params, opt) => KairosRpc.callAt(url, method, params, opt);
const rpcUrls = () => KairosRpc.urls();
const rpcAny = (method, params, opt) => KairosRpc.call(method, params, opt);

// ---------- Base58 / PDA (für die Bonding-Curve-Adresse eines pump.fun-Coins) ----------
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58dec(s) {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error("base58"); n = n * 58n + BigInt(i); }
  const out = [];
  while (n > 0n) { out.push(Number(n & 255n)); n >>= 8n; }
  for (const c of s) { if (c === "1") out.push(0); else break; }
  return Uint8Array.from(out.reverse());
}
function b58enc(u8) {
  let n = 0n;
  for (const b of u8) n = (n << 8n) + BigInt(b);
  let s = "";
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const b of u8) { if (b === 0) s = "1" + s; else break; }
  return s;
}
// Ed25519: liegt der 32-Byte-Wert auf der Kurve? (PDAs dürfen das nicht)
const FP = 2n ** 255n - 19n;
const fmod = (a) => { a %= FP; return a < 0n ? a + FP : a; };
function fpow(b, e) { let r = 1n; b = fmod(b); while (e > 0n) { if (e & 1n) r = (r * b) % FP; b = (b * b) % FP; e >>= 1n; } return r; }
const ED_D = fmod(-121665n * fpow(121666n, FP - 2n));
function onCurve(bytes) {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes[i]);
  y = fmod(y & ((1n << 255n) - 1n));
  const y2 = (y * y) % FP;
  const u = fmod(y2 - 1n), v = fmod(ED_D * y2 + 1n);
  const w = (u * fpow(v, FP - 2n)) % FP;          // x² = u / v
  return w === 0n || fpow(w, (FP - 1n) / 2n) === 1n;  // Euler-Kriterium: Quadrat → Punkt existiert
}
async function findPda(seeds, programId) {
  const prog = b58dec(programId), tail = new TextEncoder().encode("ProgramDerivedAddress");
  for (let bump = 255; bump >= 0; bump--) {
    const parts = [...seeds, Uint8Array.of(bump), prog, tail];
    const buf = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
    let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
    if (!onCurve(hash)) return b58enc(hash);
  }
  return null;
}
const pdaCache = new Map();
async function curvePda(mint) {
  if (pdaCache.has(mint)) return pdaCache.get(mint);
  let pda = null;
  try {
    const m = b58dec(mint);
    if (m.length === 32) pda = await findPda([new TextEncoder().encode("bonding-curve"), m], PUMP_PROGRAM);
  } catch (e) { pda = null; }
  pdaCache.set(mint, pda);
  return pda;
}

// ---------- pump.fun-Bonding-Curve lesen (virtuelle Reserven) ----------
// Layout: 8 Byte Diskriminator, virtual_token_reserves u64, virtual_sol_reserves u64,
// real_token_reserves u64, real_sol_reserves u64, token_total_supply u64, complete bool
const curveCache = new Map();   // mint -> { at, data|null }
async function curveInfo(mints) {
  const res = {}, need = [];
  const now = Date.now();
  for (const m of mints) {
    const c = curveCache.get(m);
    if (c && (!c.data || c.data.complete) && now - c.at < 600000) { if (c.data) res[m] = c.data; continue; }
    if (c && c.data && now - c.at < 1500) { res[m] = c.data; continue; }
    need.push(m);
  }
  if (!need.length) return res;
  const pdas = await Promise.all(need.map(curvePda));
  const list = need.map((m, i) => ({ m, pda: pdas[i] })).filter((x) => x.pda);
  if (!list.length) return res;
  try {
    const keys = [];
    for (const x of list) keys.push(x.pda, x.m);
    const r = await rpcAny("getMultipleAccounts", [keys, { encoding: "jsonParsed" }]);
    list.forEach((x, i) => {
      const acc = r.value[2 * i], mi = r.value[2 * i + 1];
      let data = null;
      const info = mi && mi.data && mi.data.parsed && mi.data.parsed.info;
      if (acc && acc.owner === PUMP_PROGRAM && Array.isArray(acc.data) && info) {
        const bytes = Uint8Array.from(atob(acc.data[0]), (ch) => ch.charCodeAt(0));
        if (bytes.length >= 49) {
          const dv = new DataView(bytes.buffer);
          data = {
            pda: x.pda,
            vTok: Number(dv.getBigUint64(8, true)), vSol: Number(dv.getBigUint64(16, true)),
            realTok: Number(dv.getBigUint64(24, true)), realSol: Number(dv.getBigUint64(32, true)),
            complete: bytes[48] === 1, dec: Number(info.decimals), supply: Number(info.supply)
          };
          if (!(data.vTok > 0 && data.vSol > 0 && data.supply > 0)) data = null;
        }
      }
      curveCache.set(x.m, { at: Date.now(), data });
      if (data) res[x.m] = data;
    });
  } catch (e) { /* RPC nicht erreichbar → ohne Curve-Daten weiter */ }
  return res;
}

// ---------- Adresse prüfen (Token-Mint, Pair oder Bonding Curve -> Mint) ----------
async function resolveMint(addr) {
  if (!isAddr(addr)) return null;
  if (mintCache.has(addr)) return mintCache.get(addr);
  let result = null;
  try {
    let r = await fetch(`${DS}/latest/dex/tokens/${encodeURIComponent(addr)}`);
    if (r.ok) {
      const d = await r.json();
      if ((d.pairs || []).some((p) => p.baseToken && p.baseToken.address === addr)) result = addr;
    }
    if (!result) {
      r = await fetch(`${DS}/latest/dex/pairs/solana/${encodeURIComponent(addr)}`);
      if (r.ok) {
        const d = await r.json();
        const p = (d.pairs && d.pairs[0]) || d.pair;
        if (p && p.baseToken && p.baseToken.address) result = p.baseToken.address;
      }
    }
  } catch (e) { /* offline o. Ä. */ }
  // Ersatz On-Chain: frische pump.fun-Coins kennt DexScreener oft noch nicht
  if (!result) {
    try {
      const a = await rpcAny("getAccountInfo", [addr, { encoding: "jsonParsed" }]);
      const v = a && a.value;
      if (v && v.data && v.data.parsed && v.data.parsed.type === "mint") result = addr;
      else if (v && v.owner === PUMP_PROGRAM) {
        // Bonding-Curve-Konto: der Mint ist das Token-Konto, das diese Curve besitzt
        for (const programId of TOKEN_PROGRAMS) {
          const t = await rpcAny("getTokenAccountsByOwner", [addr, { programId }, { encoding: "jsonParsed" }]);
          const mint = t && t.value && t.value[0] && t.value[0].account.data.parsed.info.mint;
          if (mint && (await curvePda(mint)) === addr) { result = mint; break; }
        }
      }
    } catch (e) { /* ignorieren */ }
  }
  if (result) mintCache.set(addr, result);
  return result;
}

// ---------- Kurse ----------
async function getSolUsd() {
  if (sol.price && Date.now() - sol.at < 60000) return sol.price;
  try {
    const r = await fetch(`${DS}/latest/dex/tokens/${SOL_MINT}`);
    if (r.ok) {
      const d = await r.json();
      const ps = (d.pairs || [])
        .filter((p) => p.baseToken && p.baseToken.address === SOL_MINT && Number(p.priceUsd) > 0)
        .sort((a, b) => ((b.liquidity && b.liquidity.usd) || 0) - ((a.liquidity && a.liquidity.usd) || 0));
      if (ps[0]) { sol.price = Number(ps[0].priceUsd); sol.at = Date.now(); }
    }
  } catch (e) { /* ignorieren */ }
  return sol.price || 0;
}

// Preis in SOL, Liquidität (SOL-Reserve) und Marketcap je Mint.
// Coins auf der Bonding Curve: exakt aus den virtuellen Reserven (live, On-Chain) – DexScreener hat dort keine Liquidität.
// Sonst: DexScreener, bestes Pair = höchste Liquidität.
// Seitenkurs aus dem Panel prüfen ({ mint, symbol, priceSol, liqSol, mcapUsd }) – nur Zahlen/kurzer Text übernehmen
function cleanPageQuote(p) {
  if (!p || typeof p !== "object" || !isAddr(p.mint)) return null;
  const priceSol = Number(p.priceSol), liqSol = Number(p.liqSol), mcapUsd = Number(p.mcapUsd);
  // Der PnL braucht nur die Marketcap. Ohne SOL/USD-Kurs (priceSol) trotzdem gültig – sonst fiele die Engine
  // auf DexScreener/Curve zurück (andere Quelle → falscher PnL).
  // unter 1.000 $ ist das keine Marketcap, sondern ein anderer Dollar-Betrag der Seite → nie damit rechnen
  // Terminal (site "terminal"): MC kommt aus einem eindeutig beschrifteten Feld, dort sind auch Werte unter $1.000 echt
  const term = p.site === "terminal";
  if (!((term ? mcapUsd > 0 : mcapUsd >= 1000) && isFinite(mcapUsd))) return null;
  const symbol = typeof p.symbol === "string" ? p.symbol.slice(0, 20) : "";
  return { ...(term ? { site: "terminal" } : {}), mint: p.mint, symbol, priceSol: priceSol > 0 && isFinite(priceSol) ? priceSol : null, liqSol: liqSol > 0 && isFinite(liqSol) ? liqSol : 0, mcapUsd };
}

async function quotes(mints, pageQuote) {
  const pq = cleanPageQuote(pageQuote);
  const out = {};
  const uniq = [...new Set(mints.filter(isAddr))];
  const pairs = {};
  for (let i = 0; i < uniq.length; i += 30) {
    const chunk = uniq.slice(i, i + 30);
    try {
      const r = await fetch(`${DS}/latest/dex/tokens/${chunk.join(",")}`);
      if (!r.ok) continue;
      const all = (await r.json()).pairs || [];
      for (const m of chunk) {
        const cands = all
          .filter((p) => p.chainId === "solana" && p.baseToken && p.baseToken.address === m && Number(p.priceUsd) > 0)
          .sort((a, b) => ((b.liquidity && b.liquidity.usd) || 0) - ((a.liquidity && a.liquidity.usd) || 0));
        pairs[m] = cands.map((p) => p.pairAddress).filter(Boolean);
        const p = cands[0];
        if (!p) continue;
        let priceSol, liqSol;
        if (p.quoteToken && p.quoteToken.address === SOL_MINT) {
          priceSol = Number(p.priceNative);
          liqSol = Number(p.liquidity && p.liquidity.quote) || 0;
          if (!liqSol && p.liquidity && p.liquidity.usd) {
            const su = await getSolUsd();
            if (su) liqSol = p.liquidity.usd / 2 / su;
          }
        } else {
          const su = await getSolUsd();
          if (!su) continue;
          priceSol = Number(p.priceUsd) / su;
          liqSol = ((p.liquidity && p.liquidity.usd) || 0) / 2 / su;
        }
        if (!(priceSol > 0)) continue;
        out[m] = {
          mint: m, symbol: p.baseToken.symbol, name: p.baseToken.name,
          priceSol, liqSol, mcapUsd: p.marketCap != null ? p.marketCap : (p.fdv != null ? p.fdv : null), src: "dex"
        };
      }
    } catch (e) { /* nächster Block */ }
  }
  const curves = await curveInfo(uniq);
  const su = await getSolUsd();
  for (const m of uniq) {
    const c = curves[m];
    if (c && !c.complete) {
      const scale = 10 ** c.dec;
      const priceSol = (c.vSol / 1e9) / (c.vTok / scale);
      const supply = c.supply / scale;
      const base = out[m] || { mint: m, symbol: "", name: "" };
      out[m] = {
        ...base, priceSol,
        liqSol: c.vSol / 1e9,            // virtuelle SOL-Reserve = konstantes Produkt der Curve
        realSol: c.realSol / 1e9, supply, curve: c.pda,
        mcapUsd: su ? priceSol * supply * su : (base.mcapUsd != null ? base.mcapUsd : null), src: "curve"
      };
    }
    if (out[m]) out[m].liqFrom = out[m].src;
    // Kurs von der Axiom-Seite für den offenen Coin: hat Vorrang, damit Einstieg (Klick) und Bewertung (Tick)
    // aus derselben Quelle kommen – sonst entsteht PnL nur durch DexScreener-vs-Axiom-Unterschiede.
    // Liquidität: von der Seite, sonst von DexScreener/Curve.
    if (pq && pq.mint === m) {
      const base = out[m] || null;
      const liqFromPage = pq.liqSol > 0;
      out[m] = {
        mint: m, symbol: pq.symbol || (base && base.symbol) || "", name: (base && base.name) || pq.symbol,
        priceSol: pq.priceSol > 0 ? pq.priceSol : (su ? pq.mcapUsd / su / 1e9 : null), liqSol: liqFromPage ? pq.liqSol : (base ? base.liqSol : 0),
        realSol: base ? base.realSol : undefined,
        mcapUsd: pq.mcapUsd != null ? pq.mcapUsd : (base ? base.mcapUsd : null), supply: 1e9, src: "page", ...(pq.site ? { site: pq.site } : {}),
        liqFrom: liqFromPage ? "page" : (base ? base.src : null)
      };
    }
    if (out[m]) {
      out[m].pairs = pairs[m] || [];
      if (out[m].supply == null && out[m].mcapUsd != null && su) out[m].supply = out[m].mcapUsd / su / out[m].priceSol;
    }
  }
  return out;
}

// ---------- Preis-Einfluss (konstantes Produkt) ----------
// Verkauf im Wert y bei SOL-Reserve Q, x = y/Q:
//  - Erlös-Verlust (Slippage):   1 - 1/(1+x)
//  - Preis nach dem Verkauf:     1 - 1/(1+x)^2
// Bei der Bonding Curve ist Q die virtuelle SOL-Reserve – damit ist das exakt die pump.fun-Formel.
function sellImpact(ySol, liqSol) {
  if (!(liqSol > 0)) return null;
  const x = ySol / liqSol;
  return x / (1 + x);
}
function priceDrop(ySol, liqSol) {
  if (!(liqSol > 0)) return null;
  const x = ySol / liqSol;
  return 1 - 1 / ((1 + x) * (1 + x));
}

async function holderImpact(mint, pct, pageLiqUsd) {
  const q = (await quotes([mint]))[mint];
  if (!q) return { ok: false, error: "No price found (neither bonding curve nor DexScreener)" };
  const su = await getSolUsd();
  const supply = q.supply;
  const valueSol = supply ? (Number(pct) / 100) * supply * q.priceSol : (q.mcapUsd != null && su ? (Number(pct) / 100) * (q.mcapUsd / su) : null);
  if (valueSol == null) return { ok: true, symbol: q.symbol, valueSol: null, drop: null };
  let liq = q.liqSol > 0 ? q.liqSol : 0, liqText;
  if (q.src === "curve") liqText = `Bonding Curve ${q.realSol.toFixed(1)} SOL`;
  else if (liq > 0) liqText = `Liq ${liq.toFixed(1)} SOL`;
  else if (Number(pageLiqUsd) > 0 && su) { liq = Number(pageLiqUsd) / 2 / su; liqText = `Liq ${liq.toFixed(1)} SOL (Axiom)`; }
  // ohne Liquidität keine Preiswirkung schätzen (nie −100 % nur wegen fehlender Daten)
  if (!(liq > 0)) return { ok: true, symbol: q.symbol, valueSol, drop: null };
  return { ok: true, symbol: q.symbol, liqSol: liq, liqText, valueSol, drop: priceDrop(valueSol, liq) };
}

// ---------- Token-Metadaten (Ticker/Name) On-Chain, nur lesend ----------
// Metaplex-Metadata-Konto (PDA "metadata" + Programm + Mint) bzw. Token-2022-Erweiterung "tokenMetadata"
const METAPLEX = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const metaCache = new Map();
async function tokenMeta(mint) {
  if (!isAddr(mint)) return { ok: false, error: "Invalid address" };
  if (metaCache.has(mint)) return metaCache.get(mint);
  try {
    const pda = await findPda([new TextEncoder().encode("metadata"), b58dec(METAPLEX), b58dec(mint)], METAPLEX);
    const r = await rpcAny("getMultipleAccounts", [[pda, mint], { encoding: "jsonParsed" }]);
    const [md, mi] = r.value || [];
    let name = "", symbol = "";
    const ext = mi && mi.data && mi.data.parsed && mi.data.parsed.info && mi.data.parsed.info.extensions;
    const tm = Array.isArray(ext) && ext.find((e) => e.extension === "tokenMetadata");
    if (tm && tm.state) { name = tm.state.name || ""; symbol = tm.state.symbol || ""; }
    if (!symbol && md && Array.isArray(md.data)) {
      const b = Uint8Array.from(atob(md.data[0]), (ch) => ch.charCodeAt(0));
      const dv = new DataView(b.buffer);
      const str = (o) => { const n = dv.getUint32(o, true); return { s: new TextDecoder().decode(b.slice(o + 4, o + 4 + n)).replace(/\0/g, "").trim(), next: o + 4 + n }; };
      if (b.length > 73) { const a = str(65); const c = str(a.next); name = a.s; symbol = c.s; }   // 1 key + 32 authority + 32 mint
    }
    const res = { ok: !!(symbol || name), symbol, name };
    if (res.ok) metaCache.set(mint, res);
    return res;
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}

// ---------- Top-Holder On-Chain ----------
// Bekannte Pool-Authorities / Burn-Adressen, die wie normale System-Konten aussehen
const SKIP_OWNERS = new Set([
  "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",   // Raydium AMM v4 Authority
  "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",   // Raydium CPMM Authority
  "1nc1nerator11111111111111111111111111111111"     // Incinerator (Burn)
]);

async function topHolderOnce(url, mint) {
  const supply = await rpc(url, "getTokenSupply", [mint]);
  const total = Number(supply && supply.value && supply.value.amount);
  if (!(total > 0)) throw new Error("Supply not readable");
  const big = await rpc(url, "getTokenLargestAccounts", [mint]);
  const accs = ((big && big.value) || []).filter((a) => Number(a.amount) > 0).slice(0, 20);
  if (!accs.length) throw new Error("No holders found");
  const tok = await rpc(url, "getMultipleAccounts", [accs.map((a) => a.address), { encoding: "jsonParsed" }]);
  const owners = (tok.value || []).map((v) => v && v.data && v.data.parsed && v.data.parsed.info && v.data.parsed.info.owner);
  const uniqOwners = [...new Set(owners.filter(Boolean))];
  const progOf = {};
  if (uniqOwners.length) {
    const own = await rpc(url, "getMultipleAccounts", [uniqOwners, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
    uniqOwners.forEach((o, i) => { progOf[o] = own.value[i] ? own.value[i].owner : null; });
  }
  const curve = await curvePda(mint);
  const special = [...SKIP_OWNERS];
  if (curve) special.push(curve);
  // gleiche Wallet mit mehreren Token-Konten zusammenzählen
  const wal = new Map(), non = new Map(), tokAccs = new Map();
  accs.forEach((a, i) => {
    const o = owners[i];
    if (!o) return;
    const amt = Number(a.amount);
    // Wallet = Owner gehört dem System Program (oder existiert nicht mehr). Pump Curve, Pools, Locks, Vaults = Programm-Konten.
    const isWallet = !SKIP_OWNERS.has(o) && o !== curve && (!progOf[o] || progOf[o] === SYS_PROGRAM);
    const map = isWallet ? wal : non;
    map.set(o, (map.get(o) || 0) + amt);
    if (!tokAccs.has(o)) tokAccs.set(o, []);
    tokAccs.get(o).push(a.address);
  });
  const toList = (m) => [...m.entries()].map(([owner, amt]) => ({ owner, pct: (amt / total) * 100, program: progOf[owner] || null, accs: tokAccs.get(owner) || [] })).sort((a, b) => b.pct - a.pct);
  const wallets = toList(wal), nonWallets = toList(non);
  if (!wallets.length) return { ok: false, error: "No regular holder in the top 20", wallets, nonWallets, special };
  return { ok: true, pct: wallets[0].pct, owner: wallets[0].owner, wallets, nonWallets, special };
}

async function topHolderRpc(mint) {
  const urls = await rpcUrls();
  let last = "";
  for (const url of urls) {
    try { return await topHolderOnce(url, mint); }
    catch (e) { last = String((e && e.message) || e); }
  }
  return { ok: false, error: last || "RPC not reachable" };
}

// ---------- Papertrading ----------
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

const settings = () => chrome.storage.local.get(DEF);

async function loadPaper() {
  const { paperState2 } = await chrome.storage.local.get({ paperState2: null });
  if (paperState2 && typeof paperState2 === "object") {
    // ältere/teilweise Zustände ergänzen, damit Panel und Engine nicht an fehlenden Feldern scheitern
    const st = paperState2;
    if (!(typeof st.balance === "number" && isFinite(st.balance))) st.balance = 0;
    if (!(typeof st.deposited === "number")) st.deposited = st.balance;
    st.positions = st.positions || {}; st.closed = st.closed || []; st.orders = st.orders || {};
    st.limits = st.limits || []; st.realized = st.realized || 0; st.trades = st.trades || [];
    for (const p of Object.values(st.positions)) ensureTotals(p);
    return st;
  }
  const s = await settings();
  return { balance: s.paperStart, deposited: s.paperStart, positions: {}, closed: [], realized: 0, orders: {}, limits: [], trades: [] };
}
const savePaper = (st) => chrome.storage.local.set({ paperState2: st });

// Trade-Markierung für den Chart: Marketcap zum tatsächlichen Ausführungspreis
function logTrade(st, mint, side, solAmt, quote, effPrice) {
  // ohne Preis-Einfluss ist Ausführungskurs = Kurs → Marker direkt auf der Marketcap (braucht keinen SOL/USD-Kurs)
  const mc = quote.mcapUsd > 0 ? (quote.priceSol > 0 && effPrice > 0 ? quote.mcapUsd * (effPrice / quote.priceSol) : quote.mcapUsd) : null;
  st.trades = st.trades || [];
  st.trades.push({ mint, side, sol: solAmt, mc, at: Date.now(), symbol: quote.symbol || "" });
  if (st.trades.length > 400) st.trades.splice(0, st.trades.length - 400);
  return mc;
}

// Live-PnL über die Marketcap (pnl.js). Slippage & Fees wirken NUR, wenn im aktiven Preset (P1–P3)
// "Mit Slippage & Fees" an ist (fx.on). Sonst: Guthaben −X beim Kauf, + Wert des verkauften Anteils beim Verkauf.
// Mit Fees: Prio + Bribe pro Trade (pos.fees), Preis-Einfluss aus der Liquidität (Kauf: Ø-Preis × (1 + X/Liq),
// Verkauf: Erlös = Wert / (1 + Wert/Liq)); liegt der Preis-Einfluss über der Slippage, schlägt der Trade fehl.
// pos.costSol = Einsatz der Restposition, pos.entryMc = gewichtete Einstiegs-Marketcap.
function feeCfg(s, side) {
  const P = s && s.paperProfiles;
  const i = s && s.paperProfile >= 0 && s.paperProfile <= 2 ? s.paperProfile | 0 : 0;
  const fx = Array.isArray(P) && P[i] && P[i].fx;
  if (!fx || !fx.on || !fx[side]) return null;
  const n = (v) => (Number(v) > 0 ? Number(v) : 0);
  return { slip: n(fx[side].slip), fee: n(fx[side].prio) + n(fx[side].tip) };
}
// Fees, die NICHT schon in solIn/solOut stecken (nur alte Positionen vor v1.9.2) – werden im PnL extra abgezogen
const extFees = (p) => Math.max(0, (p.fees || 0) - (p.feesIn || 0));
const pctTxt = (x) => (x * 100).toFixed(x < 0.1 ? 2 : 1) + " %";

function execBuy(st, q, mint, amount, s, force) {
  amount = Number(amount);
  if (!(amount > 0)) return { ok: false, error: "Invalid amount" };
  const fx = feeCfg(s, "buy"), fee = fx ? fx.fee : 0;
  if (amount > st.balance + 1e-9) return { ok: false, error: "Not enough balance" };
  const quote = q[mint];
  if (!quote) return { ok: false, error: "Price not readable – reload the page" };
  const mc = Number(quote.mcapUsd);
  if (!(mc > 0)) return { ok: false, error: "Market cap not readable – reload the page" };
  // Preis-Einfluss (nur mit Fees und bekannter Liquidität): kostet Tokens, verschiebt aber NICHT den Einstiegs-MC
  const impact = fx && quote.liqSol > 0 ? amount / quote.liqSol : 0;
  if (fx && impact * 100 > fx.slip) return { ok: false, error: `Slippage exceeded: price impact ${pctTxt(impact)} > ${fx.slip} %` };
  // v1.9.2: Einstieg immer zum echten MC. Tokens = (Betrag − Fees − Slippage) / echter Preis.
  const net = amount / (1 + impact) - fee;
  if (!(net > 0)) return { ok: false, error: "Amount must be larger than the fees (prio + bribe)" };
  const feeTot = amount - net;                                          // Prio + Bribe + Slippage-Kosten
  const tokens = quote.priceSol > 0 ? net / quote.priceSol : 0;         // nur Info
  const pos = st.positions[mint] || { symbol: quote.symbol, name: quote.name, tokens: 0, costSol: 0, entryMc: 0, solIn: 0, solOut: 0, tokensBought: 0, tokensSold: 0, fees: 0, feesIn: 0, paid: 0, sellSol: 0, sellTok: 0, at: Date.now() };
  ensureTotals(pos);
  pos.fees += feeTot;
  pos.feesIn += feeTot;                                                 // schon in solIn enthalten
  const nb = PulsarPnl.addBuy(pos.costSol, pos.entryMc, net, mc);
  pos.costSol = nb.stake;
  pos.entryMc = nb.entryMc;
  pos.tokens += tokens;
  pos.solIn += amount;
  pos.paid += amount;
  pos.tokensBought += tokens;
  if (quote.symbol && !/^(null|undefined)$/i.test(quote.symbol)) pos.symbol = quote.symbol;
  if (quote.site === "terminal") pos.site = "terminal";                 // Terminal: TP/SL auch bei MC < $1.000
  logTrade(st, mint, "buy", amount, quote, quote.priceSol);
  st.positions[mint] = pos;
  st.balance -= amount;
  return { ok: true, symbol: quote.symbol, tokens, execPrice: quote.priceSol, impact, fee: feeTot, fees: !!fx, liqKnown: quote.liqSol > 0, mc, execMc: mc, entryMc: pos.entryMc, balance: st.balance };
}

function execSell(st, q, mint, pct, s, force) {
  const pos = st.positions[mint];
  if (!pos || !(pos.costSol > 0)) return { ok: false, error: "No position" };
  const quote = q[mint];
  if (!quote) return { ok: false, error: "Price not readable – reload the page" };
  const share = Math.min(1, Math.max(0, Number(pct) / 100));
  if (!(share > 0)) return { ok: false, error: "Invalid share" };
  ensureTotals(pos);
  const lv = PulsarPnl.live(pos.costSol, pos.entryMc, Number(quote.mcapUsd));
  if (!lv) return { ok: false, error: "Market cap not readable – reload the page" };
  const fx = feeCfg(s, "sell"), fee = fx ? fx.fee : 0;
  const gross = lv.value * share;                       // Wert des verkauften Anteils zum echten Kurs
  // Preis-Einfluss (nur mit Fees und bekannter Liquidität): Erlös = Wert / (1 + Wert/Liq)
  const impact = fx && quote.liqSol > 0 ? (gross / quote.liqSol) / (1 + gross / quote.liqSol) : 0;
  if (fx && impact * 100 > fx.slip) return { ok: false, error: `Slippage exceeded: price impact ${pctTxt(impact)} > ${fx.slip} %` };
  // v1.9.2: Erlös = Tokens × echter Preis − Fees − Slippage; Verkaufs-MC bleibt der echte MC
  const feeTot = gross * impact + fee;
  const proceeds = gross - feeTot;
  if (!(proceeds > 0)) return { ok: false, error: "Proceeds smaller than the fees (prio + bribe)" };
  const costPart = pos.costSol * share;
  const paidPart = pos.paid * share;
  const pnl = proceeds - paidPart;
  const tokensSell = pos.tokens * share;
  pos.fees += feeTot;
  pos.feesIn += feeTot;                                 // schon in solOut (netto) enthalten
  st.balance += proceeds;
  st.realized += pnl;
  pos.tokens -= tokensSell;
  pos.costSol -= costPart;                              // Einstiegs-MC bleibt gleich
  pos.paid -= paidPart;
  pos.solOut += proceeds;
  pos.tokensSold += tokensSell;
  const mc = logTrade(st, mint, "sell", proceeds, quote, quote.priceSol);
  // Avg. Sell als echte Marketcap, mengengewichtet über den Brutto-Wert (Token ∝ SOL/MC)
  const sellMc = Number(quote.mcapUsd);
  if (gross > 0 && sellMc > 0) { pos.sellSol += gross; pos.sellTok += gross / sellMc; }
  const full = pos.costSol <= 1e-12 || share >= 0.9999;
  // Position bleibt nach Teilverkäufen bestehen; in die History erst beim Komplettverkauf, mit den Gesamtsummen
  if (full) {
    const tot = pos.solOut - pos.solIn - extFees(pos);
    st.closed.unshift({
      openedAt: pos.at || null, entryMc: pos.entryMc || null, avgSellMc: pos.sellTok > 0 ? pos.sellSol / pos.sellTok : null,
      mint, symbol: pos.symbol, pnl: tot, pct: pos.solIn > 0 ? (tot / pos.solIn) * 100 : 0,
      solIn: pos.solIn, solOut: pos.solOut, tokensBought: pos.tokensBought, tokensSold: pos.tokensSold, fees: pos.fees, feesIn: pos.feesIn,
      invested: pos.solIn, sold: pos.solOut, cost: pos.solIn, out: pos.solOut, at: Date.now(), full: true
    });
    const cap = 300 + st.closed.reduce((a, c) => a + (c.demo ? 1 : 0), 0);   // Kalender-Demo-Trades zählen nicht mit
    if (st.closed.length > cap) st.closed.length = cap;
    delete st.positions[mint]; delete st.orders[mint];
  }
  return { ok: true, symbol: pos.symbol, proceeds, pnl, pnlPct: lv.pct, loss: 0, impact, fee, fees: !!fx, mc, balance: st.balance, full };
}

// Ältere Positionen (investedTotal/soldTotal/feesTotal) auf solIn/solOut/tokensBought/tokensSold/fees umstellen
function ensureTotals(pos) {
  if (pos.solIn == null) pos.solIn = pos.investedTotal != null ? pos.investedTotal : (pos.invested != null ? pos.invested : pos.costSol || 0);
  if (pos.solOut == null) pos.solOut = pos.soldTotal || 0;
  if (pos.fees == null) pos.fees = pos.feesTotal || 0;
  // v1.9.2: feesIn = Fees, die schon in solIn/solOut stecken (alte Positionen: 0 → Fees werden extra abgezogen);
  // paid = noch offener Einsatz inkl. Fees (alte Positionen: Rest-Einsatz)
  if (!(pos.feesIn >= 0)) pos.feesIn = 0;
  if (!(pos.paid >= 0)) pos.paid = pos.costSol || 0;
  if (pos.tokensSold == null) pos.tokensSold = 0;                       // alte Teilverkäufe: Token-Menge unbekannt
  if (pos.tokensBought == null) pos.tokensBought = (pos.tokens || 0) + pos.tokensSold;
  if (pos.entryMc == null) pos.entryMc = pos.mcN > 0 ? pos.mcW / pos.mcN : 0;   // ältere Positionen: MC-Durchschnitt der Käufe
  if (!(pos.sellSol >= 0)) pos.sellSol = 0;                              // Avg. Sell (MC): Σ Erlös / Σ Erlös/MC
  if (!(pos.sellTok >= 0)) pos.sellTok = 0;
  if (!pos.at) pos.at = Date.now();
  delete pos.investedTotal; delete pos.soldTotal; delete pos.feesTotal; delete pos.invested;
  return pos;
}

// Anteil in %, der verkauft werden muss, damit SOLD den Betrag BOUGHT erreicht (Einsatz raus, Rest gratis)
function initPct(st, q, mint, s) {
  const pos = st.positions[mint], quote = q[mint];
  if (!pos || !quote) return null;
  ensureTotals(pos);
  const fx = feeCfg(s, "sell");
  const need = pos.solIn + extFees(pos) + (fx ? fx.fee : 0) - pos.solOut;   // mit Fees: Fees auch zurückholen
  if (!(need > 0)) return 0;
  const lv = PulsarPnl.live(pos.costSol, pos.entryMc, Number(quote.mcapUsd));
  if (!lv) return null;
  const pct = (need / lv.value) * 100;                                   // ohne Fees/Preis-Einfluss
  return !isFinite(pct) || pct >= 100 ? 100 : Math.max(0.01, pct);
}

// Live-Bewertung offener Positionen (pnl.js): Restwert = Rest-Einsatz × MC/Einstiegs-MC.
// PnL über den ganzen Trade (wie Axiom): verkauft + Restwert − gekauft. Ein Teilverkauf ändert ihn also nicht,
// er schichtet nur Restwert in "verkauft" um. Vor dem ersten Verkauf ist das genau Restwert − Einsatz.
function markOne(p, qq, s) {
  if (!qq || !(p.costSol > 0)) return null;
  ensureTotals(p);
  const t = PulsarPnl.trade(p.solIn, p.solOut, p.costSol, p.entryMc, Number(qq.mcapUsd), extFees(p));
  if (!t) return null;
  return {
    value: t.value, remaining: t.value, stake: p.costSol, bought: p.solIn, sold: p.solOut, fees: p.fees || 0,
    pnl: t.pnl, pct: t.pct, pricePct: t.pricePct, exit: null, exitPnl: null, mc: qq.mcapUsd, entryMc: p.entryMc
  };
}
function marks(st, q, s) {
  const out = {};
  for (const [m, p] of Object.entries(st.positions)) {
    const mk = markOne(p, q[m], s);
    if (mk) out[m] = mk;
  }
  return out;
}

function lite(q) {
  const o = {};
  for (const [m, v] of Object.entries(q)) o[m] = { symbol: v.symbol, priceSol: v.priceSol, liqSol: v.liqSol, realSol: v.realSol, mcapUsd: v.mcapUsd, src: v.src, liqFrom: v.liqFrom };
  return o;
}

async function withTrade(mints, fn, wantDelay, pageQuote) {
  const s = await settings();
  if (wantDelay && s.paperDelay > 0) await sleep(Math.min(5, s.paperDelay) * 1000);
  const st = await loadPaper();
  const q = await quotes(mints(st), pageQuote);
  const res = fn(st, q, s);
  if (res && res.ok) await savePaper(st);
  return res;
}

// noDelay: das Panel hat die Ausführungsverzögerung schon abgewartet und den Kurs danach frisch von der Seite gelesen
// Kauf per Klick: Einstiegs-MC muss frisch von der Axiom-Seite kommen (readPageQuote), nicht von DexScreener
const paperBuy = (mint, sol, pageQuote, noDelay) => {
  const pq = cleanPageQuote(pageQuote);
  if (!pq || pq.mint !== mint || !(pq.mcapUsd > 0)) return Promise.resolve({ ok: false, error: "Market cap on the page not readable – reload the page" });
  return serial(() => withTrade(() => [mint], (st, q, s) => execBuy(st, q, mint, sol, s, false), !noDelay, pageQuote));
};
const paperSell = (mint, pct, pageQuote, noDelay) => serial(() => withTrade(() => [mint], (st, q, s) => execSell(st, q, mint, pct, s, false), !noDelay, pageQuote));
const paperSellInit = (mint, pageQuote, noDelay) => serial(() => withTrade(() => [mint], (st, q, s) => {
  if (st.positions[mint] && !q[mint]) return { ok: false, error: "Price not readable – reload the page" };
  const pct = initPct(st, q, mint, s);
  if (pct == null) return { ok: false, error: "No position" };
  if (pct === 0) return { ok: false, error: "Stake is already back – the rest rides for free" };
  return { ...execSell(st, q, mint, pct, s, false), initPct: pct };
}, !noDelay, pageQuote));

const paperDeposit = (amt) => serial(async () => {
  const a = Number(amt);
  if (!(a > 0) || a > 1e6) return { ok: false, error: "Invalid amount" };
  const st = await loadPaper();
  st.balance += a; st.deposited += a;
  await savePaper(st);
  return { ok: true, balance: st.balance };
});
const paperReset = () => serial(async () => {
  await chrome.storage.local.remove("paperImpact");   // Zurücksetzen → Preis-Einfluss wieder Standard (aus)
  // Reset = leeres Konto mit Guthaben 0 (nicht mehr automatisch 10 SOL); Geld kommt per Deposit
  await savePaper({ balance: 0, deposited: 0, positions: {}, closed: [], realized: 0, orders: {}, limits: [], trades: [] });
  await chrome.storage.local.set({ kairosCalDemo: false });
  return { ok: true };
});
const paperClearHistory = () => serial(async () => {
  const st = await loadPaper(); st.closed = []; st.realized = 0; st.trades = [];
  await savePaper(st); await chrome.storage.local.set({ kairosCalDemo: false }); return { ok: true };
});

// Debug (Popup → "Calendar demo trades", Standard aus): Beispiel-Trades über ~6 Wochen für den PnL-Kalender.
// Markiert mit demo: true, ändern Guthaben/realized nicht und lassen sich jederzeit wieder entfernen.
const paperCalDemo = (on) => serial(async () => {
  const st = await loadPaper();
  st.closed = st.closed.filter((c) => !c.demo);
  let added = 0;
  if (on) {
    const syms = ["DEMO", "MOONY", "KITTY", "FROGZ", "BONKA", "WIFFY", "PUMPR", "ZAPP"];
    let seed = 20261117;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const now = Date.now(), out = [];
    for (let d = 0; d <= 42; d++) {
      if (rnd() < 0.3) continue;                                   // ein paar Tage ohne Trades
      const n = 1 + Math.floor(rnd() * 5);
      for (let i = 0; i < n; i++) {
        const at = now - d * 86400000 - Math.floor(rnd() * 10 * 3600000) - 60000;
        const solIn = [0.1, 0.25, 0.5, 1, 2][Math.floor(rnd() * 5)];
        const pct = rnd() < 0.55 ? 5 + rnd() * 175 : -(5 + rnd() * 70);
        const pnl = (solIn * pct) / 100, entryMc = Math.round(5000 + rnd() * 95000);
        out.push({
          demo: true, mint: "DEMO" + (out.length + 1), symbol: syms[Math.floor(rnd() * syms.length)],
          openedAt: at - 300000 - Math.floor(rnd() * 3600000), entryMc, avgSellMc: entryMc * (1 + pct / 100),
          pnl, pct, solIn, solOut: solIn + pnl, tokensBought: 0, tokensSold: 0, fees: 0, feesIn: 0,
          invested: solIn, sold: solIn + pnl, cost: solIn, out: solIn + pnl, at, full: true
        });
      }
    }
    added = out.length;
    st.closed = st.closed.concat(out).sort((a, b) => (b.at || 0) - (a.at || 0));
  }
  await savePaper(st);
  await chrome.storage.local.set({ kairosCalDemo: !!on });
  return { ok: true, added };
});
// Terminal (v2.0.2): v2.0.0/2.0.1 haben Panel-Käufe unter der Pair-Adresse aus der URL gespeichert.
// Einmalig auf die CA umschlüsseln (nur wenn unter der CA noch keine Position liegt).
const paperRekey = (from, to) => serial(async () => {
  if (!isAddr(from) || !isAddr(to) || from === to) return { ok: false, error: "Invalid address" };
  const st = await loadPaper();
  if (!st.positions[from] || st.positions[to]) return { ok: true, moved: false };
  st.positions[to] = st.positions[from]; delete st.positions[from];
  if (st.orders[from]) { st.orders[to] = st.orders[from]; delete st.orders[from]; }
  for (const t of st.trades || []) if (t.mint === from) t.mint = to;
  for (const l of st.limits || []) if (l.mint === from) l.mint = to;
  await savePaper(st);
  console.log(`[Kairos] Paper position moved ${from.slice(0, 6)}… → ${to.slice(0, 6)}…`);
  return { ok: true, moved: true };
});
const paperDelete = (mint) => serial(async () => {   // Position entfernen, ohne zu verkaufen
  const st = await loadPaper();
  delete st.positions[mint]; delete st.orders[mint];
  await savePaper(st); return { ok: true };
});
const paperSetOrders = (mint, orders) => serial(async () => {
  const st = await loadPaper();
  if (!st.positions[mint]) return { ok: false, error: "No position" };
  if (orders && (orders.tp || orders.sl)) st.orders[mint] = orders; else delete st.orders[mint];
  await savePaper(st); return { ok: true };
});
const paperAddLimit = (mint, symbol, targetMc, sol) => serial(async () => {
  const t = Number(targetMc), a = Number(sol);
  if (!(t > 0) || !(a > 0)) return { ok: false, error: "Invalid values" };
  const st = await loadPaper();
  if (st.limits.length >= 20) return { ok: false, error: "Maximal 20 Limit-Orders" };
  st.limits.push({ id: Date.now() + Math.random().toString(36).slice(2, 6), mint, symbol, targetMc: t, sol: a });
  await savePaper(st); return { ok: true };
});
const paperDelLimit = (id) => serial(async () => {
  const st = await loadPaper();
  st.limits = st.limits.filter((l) => l.id !== id);
  await savePaper(st); return { ok: true };
});

const tpslHits = {};   // mint → Anzahl aufeinanderfolgender Ticks mit erfüllter TP/SL-Bedingung
// Regelmäßige Abfrage: Kurse holen, TP/SL und Limit-Orders auslösen, Zustand + Live-Bewertung zurückgeben
const paperTick = (extra, pageQuote) => serial(async () => {
  const s = await settings();
  const st = await loadPaper();
  const mints = [...Object.keys(st.positions), ...st.limits.map((l) => l.mint), ...(extra || [])];
  const q = await quotes(mints, pageQuote);
  const events = [];
  let changed = false;

  // Limit-Käufe
  for (const lim of [...st.limits]) {
    const qq = q[lim.mint];
    if (!qq || qq.mcapUsd == null || qq.mcapUsd > lim.targetMc) continue;
    const r = execBuy(st, q, lim.mint, lim.sol, s, true);
    st.limits = st.limits.filter((l) => l.id !== lim.id);
    changed = true;
    events.push(r.ok ? { kind: "limit", text: `Limit-Buy ${lim.sol} SOL · ${r.symbol}`, good: true } : { kind: "warn", text: `Limit-Buy ${lim.symbol || ""} failed: ${r.error}` });
  }
  // Take Profit / Stop Loss
  for (const [mint, o] of Object.entries({ ...st.orders })) {
    const pos = st.positions[mint], qq = q[mint];
    const mk = pos ? markOne(pos, qq, s) : null;
    // alte Position mit fehlerhafter Einstiegs-MC (< 1.000 $, falsch gelesen) → nie automatisch verkaufen
    if (!mk || !(mk.bought > 0) || !(pos.entryMc >= (pos.site === "terminal" ? 1e-9 : 1000))) { delete tpslHits[mint]; continue; }
    const pnlPct = mk.pct;                               // gleiche PnL-Definition wie die Karte im Panel
    let hit = null;
    if (o.tp && pnlPct >= o.tp.pct) hit = { kind: "TP", sell: o.tp.sell };
    else if (o.sl && pnlPct <= -o.sl.pct) hit = { kind: "SL", sell: o.sl.sell };
    // erst auslösen, wenn zwei Ticks hintereinander die Bedingung erfüllen → ein einzelner falsch gelesener Kurs
    // wirft dich nicht aus der Position
    if (!hit) { delete tpslHits[mint]; continue; }
    tpslHits[mint] = (tpslHits[mint] || 0) + 1;
    if (tpslHits[mint] < 2) continue;
    delete tpslHits[mint];
    const r = execSell(st, q, mint, hit.sell, s, true);
    if (st.orders[mint]) delete st.orders[mint];   // Order gilt einmalig
    changed = true;
    events.push(r.ok ? { kind: hit.kind, text: `${hit.kind} triggered · ${r.symbol}: ${r.pnl >= 0 ? "+" : "−"}${Math.abs(r.pnl).toFixed(3)} SOL`, good: r.pnl >= 0 } : { kind: "warn", text: `${hit.kind} failed: ${r.error}` });
  }
  if (changed) await savePaper(st);
  return { ok: true, state: st, quotes: lite(q), marks: marks(st, q, s), events };
});

// ---------- Alerts (PRO) ----------
// content.js meldet passende Pulse-Karten. Hier: 2-h-Sperre je Regel+Contract (in storage, gilt für alle Tabs),
// Liste der letzten 20 Treffer und Desktop-Benachrichtigung. Klick öffnet die Coin-Seite auf Axiom (nur Anzeige).
const ALERT_MS = 2 * 3600 * 1000;
const ALERT_CAT = { new: "New Pairs", final: "Final Stretch", migrated: "Migrated" };
const coinUrl = (mint, site) => (site === "terminal" ? "https://trade.padre.gg/trade/solana/" : "https://axiom.trade/token/") + mint;
let alertChain = Promise.resolve();
function fmtK(v) {
  if (!(v > 0)) return "–";
  return v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? (v / 1e3).toFixed(1) + "K" : String(Math.round(v));
}
async function alertHit(m) {
  if (!m || !isAddr(m.mint)) return { ok: false, error: "Invalid address" };
  if (!(await proStatus()).active) return { ok: false, error: "PRO only" };
  const { alertsOn } = await chrome.storage.local.get({ alertsOn: false });
  if (!alertsOn) return { ok: false, error: "Alerts off" };
  const run = alertChain.then(async () => {
    const now = Date.now();
    const st = await chrome.storage.local.get({ alertSeen: {}, alertHits: [] });
    const seen = st.alertSeen || {};
    for (const k of Object.keys(seen)) if (now - seen[k] > ALERT_MS) delete seen[k];
    const rule = Math.max(0, Math.min(4, parseInt(m.rule, 10) || 0));
    const key = rule + "|" + m.mint;
    if (seen[key]) return { ok: true, fresh: false };
    seen[key] = now;
    const n = (x) => (typeof x === "number" && isFinite(x) ? x : null);
    const hit = {
      at: now, rule: rule + 1, mint: m.mint, symbol: String(m.symbol || "").slice(0, 16),
      cat: ALERT_CAT[m.cat] ? m.cat : "", fee: n(m.fee), holders: n(m.holders), crown: n(m.crown), mc: n(m.mc),
      site: m.site === "terminal" ? "terminal" : ""
    };
    const hits = [hit, ...(st.alertHits || [])].slice(0, 20);
    await chrome.storage.local.set({ alertSeen: seen, alertHits: hits });
    const parts = [ALERT_CAT[hit.cat] || (hit.site ? "Trenches" : "Pulse")];
    if (hit.fee != null) parts.push("Fees " + hit.fee.toFixed(2) + " SOL");
    if (hit.holders != null) parts.push("Holder " + hit.holders);
    if (hit.crown != null) parts.push("Crown " + hit.crown.toFixed(0) + " %");
    if (hit.mc != null) parts.push("MC $" + fmtK(hit.mc));
    try {
      chrome.notifications.create("kairos-alert|" + hit.mint + "|" + now + "|" + hit.site, {
        type: "basic", iconUrl: "icons/icon128.png", priority: 1,
        title: `Kairos Alert · ${hit.symbol || hit.mint.slice(0, 6)} (Rule ${hit.rule})`,
        message: parts.join(" · "),
        contextMessage: "Click to open the coin page on " + (hit.site ? "Terminal" : "Axiom")
      });
    } catch (e) { /* Benachrichtigungen nicht verfügbar */ }
    return { ok: true, fresh: true };
  });
  alertChain = run.catch(() => {});
  return run;
}
if (chrome.notifications && chrome.notifications.onClicked) {
  chrome.notifications.onClicked.addListener((id) => {
    if (!id.startsWith("kairos-alert|")) return;
    const [, mint, , site] = id.split("|");
    if (isAddr(mint)) chrome.tabs.create({ url: coinUrl(mint, site) });
    chrome.notifications.clear(id);
  });
}

// ---------- Bundle- & Sniper-Erkennung (PRO) ----------
// Nur lesende RPC-Aufrufe über rpc.js. Ablauf je Coin (immer nur 1 Coin gleichzeitig, bundleChain):
// 1. Top-20-Holder wie bei Shift+L (topHolderRpc: Pump Curve, Pools, Locks, Vaults, Burn ausgeschlossen)
// 2. je Wallet älteste Signatur (max. 2 Seiten à 1000) → erste Transaktion → Geldgeber (erste eingehende SOL-Überweisung), 24 h gecacht
// 3. Bundle % = Supply-Anteil der Wallets, die einen Geldgeber teilen (Gruppe ≥ 2; der Geldgeber zählt mit, wenn er selbst Holder ist)
// 4. Sniper % = Anteil der Holder, deren erster Kauf (älteste Signatur ihres Token-Kontos) in den ersten 2 Slots ab Launch lag.
//    Launch-Slot = älteste Signatur des Mints; nur wenn die in 2 Seiten erreichbar ist, sonst weggelassen.
// Öffentlich bekannte Börsen-Hot-Wallets finanzieren tausende fremde Wallets → nicht als Bundle werten.
const CEX_FUNDERS = new Set([
  "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9", "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",   // Binance
  "H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS", "2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm",   // Coinbase
  "5VCwKtCXgCJ6kit5FybXjvriW3xELsFDhYrPSqtJNmcD",   // OKX
  "AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2",   // Bybit
  "FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5"    // Kraken
]);
const FUNDER_TTL = 24 * 3600 * 1000;
const BUNDLE_TTL = 10 * 60 * 1000;
const bundleMem = new Map();    // mint -> { at, res }
const launchMem = new Map();    // mint -> Slot | null (null = nicht erreichbar)
let funderStore = null, funderSaveT = null;
let bundleChain = Promise.resolve();

async function funderLoad() {
  if (funderStore) return funderStore;
  const { bundleFunders } = await chrome.storage.local.get({ bundleFunders: {} });
  funderStore = bundleFunders || {};
  const now = Date.now();
  for (const k of Object.keys(funderStore)) if (!funderStore[k] || now - funderStore[k].at > FUNDER_TTL) delete funderStore[k];
  return funderStore;
}
function funderSave() {
  clearTimeout(funderSaveT);
  funderSaveT = setTimeout(() => {
    const e = Object.entries(funderStore).sort((a, b) => b[1].at - a[1].at).slice(0, 3000);
    funderStore = Object.fromEntries(e);
    chrome.storage.local.set({ bundleFunders: funderStore });
  }, 1500);
}
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}
// Älteste Signatur einer Adresse, rückwärts max. 2 Seiten. complete = wirklich die erste.
async function oldestSig(addr) {
  let before = null, last = null;
  for (let p = 0; p < 2; p++) {
    const opt = { limit: 1000 };
    if (before) opt.before = before;
    const page = await rpcAny("getSignaturesForAddress", [addr, opt], { ttl: 0 });   // groß → nicht im RPC-Cache halten
    if (!Array.isArray(page) || !page.length) return { sig: last, complete: !!last || p === 0 };
    last = page[page.length - 1];
    if (page.length < 1000) return { sig: last, complete: true };
    before = last.signature;
  }
  return { sig: last, complete: false };
}
function funderFromTx(tx, owner) {
  if (!tx || !tx.transaction || !tx.transaction.message) return null;
  const ins = [...(tx.transaction.message.instructions || [])];
  for (const g of (tx.meta && tx.meta.innerInstructions) || []) ins.push(...(g.instructions || []));
  for (const i of ins) {
    const p = i && i.parsed;
    if (!p || i.program !== "system" || !p.info) continue;
    const inf = p.info;
    if ((p.type === "transfer" || p.type === "transferWithSeed") && inf.destination === owner && inf.source && inf.source !== owner) return inf.source;
    if ((p.type === "createAccount" || p.type === "createAccountWithSeed") && inf.newAccount === owner && inf.source && inf.source !== owner) return inf.source;
  }
  // Ersatz: Saldo vorher 0, nachher > 0 und ein anderer hat bezahlt
  const keys = (tx.transaction.message.accountKeys || []).map((k) => (typeof k === "string" ? k : k && k.pubkey));
  const i = keys.indexOf(owner);
  if (i > 0 && tx.meta && tx.meta.preBalances && tx.meta.preBalances[i] === 0 && tx.meta.postBalances[i] > 0) return keys[0];
  return null;
}
async function funderOf(owner) {
  const store = await funderLoad();
  const c = store[owner];
  if (c && Date.now() - c.at < (c.f ? FUNDER_TTL : 30 * 60 * 1000)) return c.f;   // "nicht gefunden" nur 30 min merken
  let f = "";
  const o = await oldestSig(owner);
  if (o.complete && o.sig && !o.sig.err) {
    const tx = await rpcAny("getTransaction", [o.sig.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }], { ttl: 0 });
    f = funderFromTx(tx, owner) || "";
  }
  store[owner] = { f, at: Date.now() };   // "" = nicht ermittelbar (z. B. Wallet mit > 2000 Transaktionen)
  funderSave();
  return f;
}
async function launchSlot(mint) {
  if (launchMem.has(mint)) return launchMem.get(mint);
  const o = await oldestSig(mint);
  const s = o.complete && o.sig ? o.sig.slot : null;
  launchMem.set(mint, s);
  return s;
}
async function firstSlot(accs) {
  let min = null;
  for (const a of (accs || []).slice(0, 3)) {
    const o = await oldestSig(a);
    if (!o.complete || !o.sig) return null;      // unsicher → lieber nichts
    if (min == null || o.sig.slot < min) min = o.sig.slot;
  }
  return min;
}

function bundleAnalyze(mint) {
  if (!isAddr(mint)) return Promise.resolve({ ok: false, error: "Invalid address" });
  const hit = bundleMem.get(mint);
  if (hit && Date.now() - hit.at < BUNDLE_TTL) return Promise.resolve(hit.res);
  const run = bundleChain.then(async () => {
    const h2 = bundleMem.get(mint);
    if (h2 && Date.now() - h2.at < BUNDLE_TTL) return h2.res;
    if (!(await proStatus()).active) return bundleFail(mint, "pro", "PRO only");
    const th = await topHolderRpc(mint);
    const wallets = ((th && th.wallets) || []).slice(0, 20);
    if (!wallets.length) return bundleFail(mint, "top holders (RPC)", (th && th.error) || "No holders");

    // Geldgeber + Gruppen
    const funders = await pool(wallets, 3, (w) => funderOf(w.owner).catch(() => ""));
    const byOwner = new Map(wallets.map((w) => [w.owner, w]));
    const groups = new Map();
    wallets.forEach((w, i) => {
      const f = funders[i];
      if (!f || CEX_FUNDERS.has(f)) return;
      if (!groups.has(f)) groups.set(f, new Set(byOwner.has(f) ? [f] : []));
      groups.get(f).add(w.owner);
    });
    const bundles = [...groups.entries()].filter(([, s]) => s.size >= 2)
      .map(([f, s]) => ({ funder: f, count: s.size, pct: [...s].reduce((a, o) => a + byOwner.get(o).pct, 0) }))
      .sort((a, b) => b.pct - a.pct);
    const inB = new Set();
    for (const [f, s] of groups) if (s.size >= 2) s.forEach((o) => inB.add(o));
    const bundlePct = [...inB].reduce((a, o) => a + byOwner.get(o).pct, 0);

    // Sniper (nur wenn Launch-Slot sicher bekannt)
    let sniper = null;
    const ls = await launchSlot(mint).catch(() => null);
    if (ls != null) {
      const slots = await pool(wallets, 3, (w) => firstSlot(w.accs).catch(() => null));
      const known = wallets.filter((_, i) => slots[i] != null);
      if (known.length >= Math.min(5, wallets.length)) {
        const sn = wallets.filter((_, i) => slots[i] != null && slots[i] < ls + 2);
        sniper = { pct: (sn.length / known.length) * 100, count: sn.length, of: known.length, supplyPct: sn.reduce((a, w) => a + w.pct, 0) };
      }
    }

    const res = {
      ok: true, mint, bundlePct, groups: bundles.length, wallets: wallets.length,
      fundersKnown: funders.filter(Boolean).length,
      biggest: bundles[0] ? { count: bundles[0].count, pct: bundles[0].pct, funder: bundles[0].funder } : null,
      sniper, at: Date.now()
    };
    bundleMem.set(mint, { at: Date.now(), res });
    if (bundleMem.size > 300) bundleMem.delete(bundleMem.keys().next().value);
    return res;
  });
  bundleChain = run.catch(() => {});
  // Unerwartete Fehler (RPC-Ausnahmen o. Ä.) mit Grund loggen; content.js zeigt den Grund im Tooltip
  return run.catch((e) => bundleFail(mint, "analysis", String((e && e.message) || e)));
}
// Fehler der Bundle-Prüfung: in der Service-Worker-Konsole (chrome://extensions → Kairos → Service Worker) mit Schritt loggen
function bundleFail(mint, step, error) {
  console.warn(`[Kairos] bundleCheck ${String(mint).slice(0, 6)}… failed at ${step}: ${error}`);
  return { ok: false, error };
}

// ---------- Nachrichten ----------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;
  const reply = (p) => { p.then(sendResponse, (e) => sendResponse({ ok: false, error: String((e && e.message) || e) })); return true; };
  switch (msg.type) {
    case "licenseStatus": return reply(licenseCheck());
    case "proStatus": return reply(proStatus());           // Lizenz ODER Testphase (trial.js)
    case "trialTouch":                                     // nur von axiom.trade / Terminal (content.js), sonst nur Status
      return reply(_sender && _sender.tab && /^https:\/\/(([a-z0-9-]+\.)*axiom\.trade|trade\.padre\.gg)\//i.test(_sender.url || "") ? trialTouch() : proStatus());
    case "trialNotified": return reply(trialNotified());
    case "licenseActivate": return reply(licenseActivate(msg.key));
    case "licenseDeactivate": return reply(licenseDeactivate());
    case "resolveMint": return reply(resolveMint(msg.addr).then((mint) => ({ mint })));
    case "holderImpact": return reply(holderImpact(msg.mint, msg.pct, msg.pageLiqUsd));
    case "topHolderRpc": return reply(topHolderRpc(msg.mint));
    case "solUsd": return reply(getSolUsd().then((v) => ({ ok: v > 0, solUsd: v })));
    case "paperTick": return reply(paperTick(msg.mints, msg.pageQuote));
    case "tokenMeta": return reply(tokenMeta(msg.mint));
    case "alertHit": return reply(alertHit(msg));
    case "bundleCheck": return reply(bundleAnalyze(msg.mint));
    case "paperBuy": return reply(paperBuy(msg.mint, msg.sol, msg.pageQuote, msg.noDelay));
    case "paperSell": return reply(paperSell(msg.mint, msg.pct, msg.pageQuote, msg.noDelay));
    case "paperSellInit": return reply(paperSellInit(msg.mint, msg.pageQuote, msg.noDelay));
    case "paperDeposit": return reply(paperDeposit(msg.amount));
    case "paperReset": return reply(paperReset());
    case "paperClearHistory": return reply(paperClearHistory());
    case "paperCalDemo": return reply(paperCalDemo(!!msg.on));
    case "paperDelete": return reply(paperDelete(msg.mint));
    case "paperRekey": return reply(paperRekey(msg.from, msg.to));
    case "dexQuote":                                        // Terminal-Karte ohne lesbare MC: Kurs von DexScreener/Curve
      return reply(isAddr(msg.mint) ? quotes([msg.mint]).then((q) => { const x = q[msg.mint]; return x && x.mcapUsd > 0 ? { ok: true, mcapUsd: x.mcapUsd, symbol: x.symbol || "" } : { ok: false, error: "no price" }; }) : Promise.resolve({ ok: false, error: "Invalid address" }));
    case "paperSetOrders": return reply(paperSetOrders(msg.mint, msg.orders));
    case "paperAddLimit": return reply(paperAddLimit(msg.mint, msg.symbol, msg.targetMc, msg.sol));
    case "paperDelLimit": return reply(paperDelLimit(msg.id));
  }
});
