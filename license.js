// Kairos Lizenzprüfung – komplett offline, kein Server.
// Jedes Gerät hat einen zufälligen Geräte-Code (z. B. KX7F-29QA). Ein Lizenzschlüssel ist eine
// ECDSA-Signatur (P-256) über diesen Code. Signieren kann nur, wer den privaten Schlüssel hat
// (liegt ausschließlich beim Verkäufer). Hier steht nur der ÖFFENTLICHE Prüfschlüssel – der ist
// ungefährlich und darf öffentlich sein. Es werden keinerlei Daten verschickt.

// Öffentlicher Prüfschlüssel (aus kairos-keygen.html → „Öffentlicher Schlüssel“ kopieren und hier einfügen)
const KAIROS_PUBKEY = { kty: "EC", crv: "P-256", x: "alJazFcmJQEJLqRUEfURg89FNepeN_1ZHbMpmOPWNeU", y: "U5bmyRpvac8SeqKCq6rJf5gRhnFrc89QAb382b8CCHc" };

const LIC_KEY = "kairosLicense";
const DEV_KEY = "kairosDevice";
const LIC_PREFIX = "KRS-";
const B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // ohne 0/O/1/I

async function getDeviceId() {
  const v = await chrome.storage.local.get(DEV_KEY);
  if (v[DEV_KEY]) return v[DEV_KEY];
  const b = crypto.getRandomValues(new Uint8Array(8));
  let s = "";
  for (const x of b) s += B32[x % 32];
  const id = s.slice(0, 4) + "-" + s.slice(4);
  await chrome.storage.local.set({ [DEV_KEY]: id });
  return id;
}

function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

let pubKeyPromise = null;
function getPubKey() {
  if (!KAIROS_PUBKEY) return Promise.resolve(null);
  if (!pubKeyPromise) {
    pubKeyPromise = crypto.subtle.importKey("jwk", { ...KAIROS_PUBKEY, ext: true },
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  }
  return pubKeyPromise;
}

async function verifyKey(key, deviceId) {
  const k = String(key || "").trim().replace(/\s+/g, "");
  if (!k.startsWith(LIC_PREFIX)) return false;
  const pub = await getPubKey();
  if (!pub) return false;
  let sig;
  try { sig = b64urlToBytes(k.slice(LIC_PREFIX.length)); } catch (e) { return false; }
  if (sig.length !== 64) return false;
  const data = new TextEncoder().encode("KAIROS|v1|" + deviceId);
  try { return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, sig, data); }
  catch (e) { return false; }
}

async function licenseCheck() {
  const deviceId = await getDeviceId();
  const v = await chrome.storage.local.get(LIC_KEY);
  const l = v[LIC_KEY];
  const active = !!(l && l.key && await verifyKey(l.key, deviceId));
  if (l && l.valid !== active) await chrome.storage.local.set({ [LIC_KEY]: { ...l, valid: active } });
  return { ok: true, active, deviceId, error: l && !active ? "Key does not match this device." : "" };
}

async function licenseActivate(rawKey) {
  const deviceId = await getDeviceId();
  const key = String(rawKey || "").trim().replace(/\s+/g, "");
  if (!key) return { ok: false, active: false, deviceId, error: "Please paste your license key." };
  if (!KAIROS_PUBKEY) return { ok: false, active: false, deviceId, error: "License check not configured yet." };
  if (!(await verifyKey(key, deviceId))) {
    return { ok: false, active: false, deviceId, error: "Invalid key for this device. Make sure the seller used your device code " + deviceId + "." };
  }
  await chrome.storage.local.set({ [LIC_KEY]: { key, valid: true, at: Date.now() } });
  return { ok: true, active: true, deviceId, error: "" };
}

async function licenseDeactivate() {
  await chrome.storage.local.remove(LIC_KEY);
  return { ok: true, active: false, deviceId: await getDeviceId(), error: "" };
}
