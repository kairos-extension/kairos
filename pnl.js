// Kairos Live-PnL – eine Rechnung für Panel (paper.js), Engine (background.js) und Node-Test.
// Grundlage ist NUR die Marketcap: Wert = Einsatz × (aktuelle MC / Einstiegs-MC). Keine Fees, kein Preis-Einfluss.
(function (g) {
  // Weiterer Kauf von x SOL bei Marketcap mc: Einsatz addieren, Einstiegs-MC über SOL gewichtet zusammenführen.
  // Gewichtet wird harmonisch (Einsatz / Σ x_i/mc_i). Nur so ist Einsatz × MC/Einstieg exakt
  // die Summe der Einzelkäufe (Σ x_i × MC/mc_i). Bei nur einem Kauf ist das schlicht dessen MC.
  function addBuy(stake, entryMc, x, mc) {
    stake = stake > 0 ? stake : 0;
    if (!(x > 0) || !(mc > 0)) return { stake, entryMc };
    if (!(stake > 0) || !(entryMc > 0)) return { stake: x, entryMc: mc };
    const s = stake + x;
    return { stake: s, entryMc: s / (stake / entryMc + x / mc) };
  }
  // Live-Wert und PnL: value = Einsatz × (curMc / entryMc); PnL = value − Einsatz; PnL % = (curMc / entryMc − 1) × 100
  function live(stake, entryMc, curMc) {
    if (!(stake > 0) || !(entryMc > 0) || !(curMc > 0)) return null;
    const r = curMc / entryMc;
    const value = stake * r;
    return { value, pnl: value - stake, pct: (r - 1) * 100 };
  }
  // PnL über den ganzen Trade (wie Axiom): verkauft + Restwert − gekauft, in % vom insgesamt Gekauften.
  // Beispiel: 3 SOL rein, Wert 4.5 → 50 % verkauft (2.25 raus, 2.25 bleiben) → PnL bleibt +1.5 SOL (+50 %).
  // pricePct = reine Kursänderung seit Einstieg (Info).
  // fees = Prio + Bribe aller Käufe/Verkäufe (nur wenn im Preset "Mit Slippage & Fees" an ist, sonst 0).
  function trade(solIn, solOut, stake, entryMc, curMc, fees) {
    const lv = live(stake, entryMc, curMc);
    if (!lv || !(solIn > 0)) return null;
    const pnl = (solOut || 0) + lv.value - solIn - (fees > 0 ? fees : 0);
    return { value: lv.value, pnl, pct: (pnl / solIn) * 100, pricePct: lv.pct };
  }
  g.PulsarPnl = { addBuy, live, trade };
})(typeof globalThis !== "undefined" ? globalThis : this);
