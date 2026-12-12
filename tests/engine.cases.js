// Testfälle der Paper-Engine – laufen in Node (tests/engine.test.js) und im Browser (beliebige Seite, die pnl.js + background.js lädt).
// E = { execBuy, execSell, markOne, PulsarPnl, cleanPageQuote }, log = Ausgabe-Funktion. Rückgabe: Anzahl Fehler.
function runEngineCases(E, log) {
  const { execBuy, execSell, markOne, PulsarPnl, cleanPageQuote } = E;
  // Fees/Prio/Tip/Preis-Einfluss absichtlich EINGESCHALTET – sie dürfen derzeit nicht wirken
  const S = { paperFee: 0.5, paperImpact: true, paperSlippage: 30, paperPrio: 0.001, paperTip: 0.002 };
  const MINT = "So1aTestMint1111111111111111111111111111111";
  const q = (mc) => ({ [MINT]: { mint: MINT, symbol: "TEST", priceSol: mc / 150 / 1e9, liqSol: 20, mcapUsd: mc, src: "page" } });
  const fresh = () => ({ balance: 10, deposited: 10, positions: {}, closed: [], realized: 0, orders: {}, limits: [], trades: [] });
  const r10 = (n) => Number(Number(n).toFixed(10));

  let fails = 0;
  const s = (n, d = 2) => (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(d);
  function check(name, got, want) {
    const ok = typeof want === "number" ? Math.abs(got - want) < 1e-9 : got === want;
    if (!ok) fails++;
    log(`  ${ok ? "OK  " : "FAIL"} ${name}: ${got} (soll ${want})`);
  }
  const show = (mk) => `PnL ${s(mk.pnl)} SOL (${s(mk.pct, 1)} %) · Wert ${mk.value.toFixed(4)} SOL`;

  log("Einstellungen im Test: Fee 0.5 %, Prio 0.001, Tip 0.002, Preis-Einfluss AN – dürfen nicht wirken.\n");

  const st = fresh();
  const r = execBuy(st, q(7000), MINT, 3, S, false);
  const pos = st.positions[MINT];
  log(`Kauf 3 SOL bei MC 7000 → ok=${r.ok}, Einsatz ${pos.costSol}, Einstieg MC ${pos.entryMc}, Guthaben ${st.balance}`);
  check("Guthaben 10 − 3", st.balance, 7);
  check("Einstieg MC", pos.entryMc, 7000);

  let mk = markOne(pos, q(7000)[MINT], S);
  log(`\nMC unverändert 7000: ${show(mk)}`);
  check("PnL genau 0", mk.pnl, 0);
  check("PnL % genau 0", mk.pct, 0);

  mk = markOne(pos, q(7700)[MINT], S);
  log(`\nMC 7700: ${show(mk)}`);
  check("PnL SOL", r10(mk.pnl), 0.3);
  check("PnL %", r10(mk.pct), 10);

  mk = markOne(pos, q(6300)[MINT], S);
  log(`\nMC 6300: ${show(mk)}`);
  check("PnL SOL", r10(mk.pnl), -0.3);
  check("PnL %", r10(mk.pct), -10);

  const p = PulsarPnl.live(3, 7000, 7700);
  log(`\npnl.js direkt (wie im Panel): ${show(p)}`);
  check("Panel = Engine", p.pnl, markOne(pos, q(7700)[MINT], S).pnl);

  // Nachkauf: Position bleibt, Einsatz addiert, Einstieg gewichtet
  const st2 = fresh();
  execBuy(st2, q(7000), MINT, 3, S, false);
  const at1 = st2.positions[MINT].at;
  const rb = execBuy(st2, q(14000), MINT, 1, S, false);
  const p2 = st2.positions[MINT];
  const m2 = markOne(p2, q(14000)[MINT], S);
  log(`\nNachkauf 1 SOL bei MC 14000 → ok=${rb.ok}, Einsatz ${p2.costSol}, Einstieg MC ${p2.entryMc.toFixed(2)}; bei MC 14000: ${show(m2)}`);
  check("Position noch offen", !!p2, true);
  check("Einsatz 3 + 1", p2.costSol, 4);
  check("Startzeit der Position bleibt", p2.at, at1);
  check("Wert = 3×2 + 1×1", r10(m2.value), 7);
  check("Guthaben 10 − 4", st2.balance, 6);
  check("keine History-Einträge", st2.closed.length, 0);
  check("PnL direkt nach Nachkauf (MC 14000) = Summe der Einzelkäufe", r10(m2.pnl), 3);

  // Verkauf: Guthaben steigt genau um den Wert des verkauften Anteils
  const st3 = fresh();
  execBuy(st3, q(7000), MINT, 3, S, false);
  execSell(st3, q(7700), MINT, 50, S, false);
  log(`\nVerkauf 50 % bei MC 7700 → Guthaben ${st3.balance.toFixed(4)}, Rest-Einsatz ${st3.positions[MINT].costSol}`);
  check("Guthaben 7 + 1.65", r10(st3.balance), 8.65);
  check("Avg. Sell MC nach 1 Verkauf", r10(st3.positions[MINT].sellSol / st3.positions[MINT].sellTok), 7700);
  execSell(st3, q(15400), MINT, 100, S, false);
  const c3 = st3.closed[0];
  log(`Rest 100 % bei MC 15400 → Guthaben ${st3.balance.toFixed(4)}, History PnL ${s(c3.pnl)} SOL, Avg. Sell MC ${c3.avgSellMc.toFixed(2)}`);
  check("Guthaben 8.65 + 3.30", r10(st3.balance), 11.95);
  check("Position geschlossen", st3.positions[MINT], undefined);
  check("History: Einstiegs-MC", c3.entryMc, 7000);
  // Avg. Sell mengengewichtet (Σ Erlös / Σ Erlös/MC): 1.65 @ 7700 und 3.30 @ 15400 sind gleich viele Token → 11550
  check("History: Avg. Sell MC", r10(c3.avgSellMc), r10(4.95 / (1.65 / 7700 + 3.3 / 15400)));
  check("History: Startzeit gespeichert", c3.openedAt > 0, true);

  // Teilverkauf geht von der Position ab, nicht vom Profit: 3 SOL rein, Wert 4.5 (MC 10500), 50 % verkaufen
  const st4 = fresh();
  execBuy(st4, q(7000), MINT, 3, S, false);
  let m4 = markOne(st4.positions[MINT], q(10500)[MINT], S);
  log(`\n3 SOL bei MC 7000, jetzt MC 10500: ${show(m4)}`);
  check("Position 4.5 SOL", r10(m4.value), 4.5);
  check("PnL +1.5 SOL", r10(m4.pnl), 1.5);
  const rs = execSell(st4, q(10500), MINT, 50, S, false);
  m4 = markOne(st4.positions[MINT], q(10500)[MINT], S);
  log(`50 % verkauft → Erlös ${rs.proceeds.toFixed(4)} SOL, danach: ${show(m4)}`);
  check("Erlös = 50 % der Position", r10(rs.proceeds), 2.25);
  check("Restposition 2.25 SOL", r10(m4.value), 2.25);
  check("PnL bleibt +1.5 SOL", r10(m4.pnl), 1.5);
  check("PnL bleibt +50 %", r10(m4.pct), 50);
  check("Guthaben 7 + 2.25", r10(st4.balance), 9.25);
  execSell(st4, q(10500), MINT, 100, S, false);
  log(`Rest verkauft → History PnL ${s(st4.closed[0].pnl)} SOL (${s(st4.closed[0].pct, 1)} %)`);
  check("Geschlossen: PnL +1.5 SOL", r10(st4.closed[0].pnl), 1.5);
  check("Geschlossen: +50 %", r10(st4.closed[0].pct), 50);

  // Seitenkurs ohne SOL/USD-Kurs muss trotzdem gelten (nur Marketcap zählt)
  const cq = cleanPageQuote({ mint: MINT, symbol: "TEST", priceSol: null, liqSol: 0, mcapUsd: 29400 });
  log(`\nSeitenkurs ohne priceSol → ${cq ? "gültig, MC " + cq.mcapUsd : "verworfen"}`);
  check("Seitenkurs ohne priceSol gültig", !!cq && cq.mcapUsd, 29400);
  check("Seitenkurs ohne MC verworfen", cleanPageQuote({ mint: MINT, priceSol: 1e-7, mcapUsd: 0 }), null);
  // Fehler aus dem Screenshot: $63 bzw. $390 von der Seite statt Marketcap 21.4K → darf nie als MC gelten
  check("$63 ist keine Marketcap", cleanPageQuote({ mint: MINT, priceSol: 1e-7, mcapUsd: 63 }), null);
  check("$390 ist keine Marketcap", cleanPageQuote({ mint: MINT, priceSol: 1e-7, mcapUsd: 390 }), null);
  check("21.4K ist eine Marketcap", cleanPageQuote({ mint: MINT, mcapUsd: 21400 }).mcapUsd, 21400);

  // Preset mit "Mit Slippage & Fees": Prio 0.001 + Bribe 0.002 pro Trade, Liq 20 SOL, Slippage 50 %
  const fxS = (on, slip) => ({ ...S, paperProfile: 0, paperProfiles: [{ buy: [], sell: [], fx: { on, buy: { slip, prio: 0.001, tip: 0.002 }, sell: { slip, prio: 0.001, tip: 0.002 } } }] });
  const st5 = fresh();
  const rb5 = execBuy(st5, q(7000), MINT, 1, fxS(true, 50), false);
  const p5 = st5.positions[MINT];
  log(`\nMIT Fees: Kauf 1 SOL bei MC 7000, Liq 20 → Einstieg MC ${p5.entryMc.toFixed(2)}, Fees ${p5.fees}, Guthaben ${st5.balance.toFixed(4)}`);
  check("Preis-Einfluss Kauf 1/20", r10(rb5.impact), 0.05);
  check("Einstieg MC 7000 × 1.05", r10(p5.entryMc), 7350);
  check("Guthaben 10 − 1 − 0.003", r10(st5.balance), 8.997);
  const m5 = markOne(p5, q(7000)[MINT], fxS(true, 50));
  check("PnL direkt nach Kauf = Einfluss + Fees", r10(m5.pnl), r10(7000 / 7350 - 1 - 0.003));
  const rs5 = execSell(st5, q(7000), MINT, 100, fxS(true, 50), false);
  const v5 = 7000 / 7350, g5 = v5 / (1 + v5 / 20);
  log(`MIT Fees: alles verkauft bei MC 7000 → Erlös ${rs5.proceeds.toFixed(6)}, Guthaben ${st5.balance.toFixed(6)}, History PnL ${s(st5.closed[0].pnl, 4)}`);
  check("Erlös mit Preis-Einfluss", r10(rs5.proceeds), r10(g5));
  check("Guthaben + Erlös − Fees", r10(st5.balance), r10(8.997 + g5 - 0.003));
  check("History PnL = Guthaben-Differenz", r10(st5.closed[0].pnl), r10(st5.balance - 10));
  const st6 = fresh();
  const rb6 = execBuy(st6, q(7000), MINT, 1, fxS(true, 1), false);
  log(`MIT Fees, Slippage 1 %: Kauf 1 SOL (Einfluss 5 %) → ${rb6.ok ? "ausgeführt" : rb6.error}`);
  check("Über Slippage → abgelehnt", rb6.ok, false);
  check("Guthaben unverändert", st6.balance, 10);
  const st7 = fresh();
  execBuy(st7, q(7000), MINT, 1, fxS(false, 1), false);
  check("Fees AUS im Preset → keine Fees", st7.balance, 9);

  log(fails ? `\n${fails} Prüfung(en) FEHLGESCHLAGEN` : "\nAlle Prüfungen bestanden.");
  return fails;
}
if (typeof module !== "undefined") module.exports = { runEngineCases };
