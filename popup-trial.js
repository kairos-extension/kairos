// Kairos Popup: PRO-Testphase. Läuft NACH popup-license.js (das unverändert bleibt) und passt nur die Anzeige an:
// - Testphase läuft (ohne Lizenz): Status "PRO trial: 17 h left", PRO-Karten entsperrt, Key-Feld bleibt leer.
// - Testphase vorbei: "Trial ended – get PRO to keep all features", Get-PRO-Knopf hervorgehoben.
// - Gültige Lizenz hat Vorrang: dann ändert diese Datei nichts.
// Zeigt, erzeugt oder speichert nie einen Lizenzschlüssel.
(() => {
  const $ = (id) => document.getElementById(id);
  const send = (m) => new Promise((res) => {
    chrome.runtime.sendMessage(m, (r) => res(chrome.runtime.lastError ? null : r || null));
  });
  let st = null;

  const left = (ms) => {
    const min = Math.max(1, Math.ceil(ms / 60000));
    return min < 60 ? min + " min" : Math.floor(ms / 3600000) + " h";
  };

  function want() {
    if (!st || st.licensed || !st.trial) return null;            // Lizenz → popup-license.js zeigt alles richtig
    const t = st.trial;
    if (t.active) return { state: "PRO trial: " + left(t.end - Date.now()) + " left", cls: "st on", locked: false, msg: "", hot: false };
    if (t.ended) return { state: "Free", cls: "st off", locked: true, msg: "Trial ended – get PRO to keep all features", hot: true };
    return { state: "Free", cls: "st off", locked: true, msg: `${t.hours || 24}-hour PRO trial starts when you first open axiom.trade`, hot: false };
  }

  let busy = false;
  function apply() {
    const w = want();
    const msg = $("trialMsg"), pro = $("getPro");
    if (!w) { msg.style.display = "none"; pro.classList.remove("hot"); return; }
    busy = true;
    if ($("licState").textContent !== w.state) $("licState").textContent = w.state;
    if ($("licState").className !== w.cls) $("licState").className = w.cls;
    if ($("settings").classList.contains("locked") !== w.locked) $("settings").classList.toggle("locked", w.locked);
    $("proHint").style.display = "block";
    $("licForm").style.display = "";                             // Key-Feld bleibt sichtbar und leer
    $("licInfo").style.display = "none";
    msg.textContent = w.msg; msg.style.display = w.msg ? "block" : "none";
    pro.classList.toggle("hot", w.hot);
    busy = false;
  }

  async function refresh() { st = await send({ type: "proStatus" }); apply(); }

  // popup-license.js setzt Status/Sperre asynchron (auch nach "Activate") → danach wieder anpassen
  const mo = new MutationObserver(() => { if (!busy) apply(); });
  mo.observe($("licState"), { childList: true, characterData: true, subtree: true, attributes: true });
  mo.observe($("settings"), { attributes: true, attributeFilter: ["class"] });

  // Debug-Schalter: Testdauer 2 Minuten (Standard aus)
  const dbg = $("trialDebug");
  if (dbg) {
    chrome.storage.local.get({ kairosTrialDebug: false }).then((v) => { dbg.checked = v.kairosTrialDebug === true; });
    dbg.addEventListener("change", () => chrome.storage.local.set({ kairosTrialDebug: dbg.checked }));
  }

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === "local" && (ch.kairosLicense || ch.kairosTrial || ch.kairosTrialDebug)) refresh();
  });
  refresh();
  setInterval(refresh, 30000);
})();
