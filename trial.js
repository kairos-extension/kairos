// Kairos PRO-Testphase (läuft im Service Worker, nach license.js geladen).
// - Startet beim ersten Laden von axiom.trade (Nachricht "trialTouch" aus content.js), nicht bei der Installation.
// - Startzeit steht in chrome.storage.local "kairosTrial" = { start } und wird danach nie neu gesetzt.
// - Erzeugt, zeigt oder speichert NIE einen Lizenzschlüssel; "kairosLicense" wird hier nicht angefasst.
// - Uhr zurückgestellt (jetzt < Start) → Testphase gilt als abgelaufen.
// - Debug: "kairosTrialDebug" = true → Dauer nur 2 Minuten (Standard: aus).
const TRIAL_HOURS = 24;
const TRIAL_KEY = "kairosTrial";
const TRIAL_DEBUG_KEY = "kairosTrialDebug";
const TRIAL_DEBUG_MS = 2 * 60 * 1000;

async function trialStatus() {
  const v = await chrome.storage.local.get({ [TRIAL_KEY]: null, [TRIAL_DEBUG_KEY]: false });
  const t = v[TRIAL_KEY];
  const ms = v[TRIAL_DEBUG_KEY] === true ? TRIAL_DEBUG_MS : TRIAL_HOURS * 3600 * 1000;
  if (!t || !(Number(t.start) > 0)) return { started: false, active: false, ended: false, msLeft: ms, hours: TRIAL_HOURS, debug: v[TRIAL_DEBUG_KEY] === true };
  const now = Date.now(), start = Number(t.start), end = start + ms;
  const active = now >= start && now < end;          // Uhr zurückgestellt → nicht aktiv
  return { started: true, active, ended: !active, start, end, msLeft: active ? end - now : 0, notified: !!t.notified, hours: TRIAL_HOURS, debug: v[TRIAL_DEBUG_KEY] === true };
}

// Erstes Laden von axiom.trade: Startzeit einmalig setzen
async function trialTouch() {
  const v = await chrome.storage.local.get({ [TRIAL_KEY]: null });
  const t = v[TRIAL_KEY];
  if (!t || !(Number(t.start) > 0)) await chrome.storage.local.set({ [TRIAL_KEY]: { start: Date.now() } });
  return proStatus();
}

// Ablauf-Meldung wurde auf Axiom gezeigt (Startzeit bleibt unverändert)
async function trialNotified() {
  const v = await chrome.storage.local.get({ [TRIAL_KEY]: null });
  const t = v[TRIAL_KEY];
  if (t && Number(t.start) > 0 && !t.notified) await chrome.storage.local.set({ [TRIAL_KEY]: { start: t.start, notified: true } });
  return { ok: true };
}

// PRO aktiv = gültige Lizenz (hat immer Vorrang) ODER laufende Testphase
async function proStatus() {
  const lic = await licenseCheck();
  const trial = await trialStatus();
  return { ok: true, active: !!lic.active || trial.active, licensed: !!lic.active, deviceId: lic.deviceId, trial };
}
