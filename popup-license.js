// Kairos Popup: Lizenz. PRO-Einstellungen (Klasse "pro") sind gesperrt, bis ein gültiger Schlüssel für dieses Gerät aktiv ist.
(() => {
  const $ = (id) => document.getElementById(id);
  const send = (m) => new Promise((res) => {
    chrome.runtime.sendMessage(m, (r) => res(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : (r || {})));
  });

  function show(r) {
    const on = !!r.active;
    $("licState").textContent = on ? "Active ✓" : "Not activated";
    $("licState").className = "st " + (on ? "on" : "off");
    $("licDevice").textContent = r.deviceId || "…";
    $("licForm").style.display = on ? "none" : "";
    $("licInfo").style.display = on ? "" : "none";
    $("licErr").textContent = r.error || "";
    $("settings").classList.toggle("locked", !on);
    $("proHint").style.display = on ? "none" : "block";
  }

  $("licCopy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("licDevice").textContent); $("licCopy").textContent = "Copied ✓"; }
    catch (e) { $("licCopy").textContent = "Select & copy"; }
    setTimeout(() => ($("licCopy").textContent = "Copy"), 1200);
  });
  // Get PRO: Geräte-Code kopieren und Kaufseite öffnen (Code wird dort vorausgefüllt)
  const SHOP = "https://kairos.kairostools.workers.dev/";
  $("getPro").addEventListener("click", async () => {
    const code = $("licDevice").textContent.trim();
    try { await navigator.clipboard.writeText(code); } catch (e) { /* egal */ }
    chrome.tabs.create({ url: SHOP + "?code=" + encodeURIComponent(code) + "#buy" });
  });
  $("licBtn").addEventListener("click", async () => {
    $("licBtn").disabled = true; $("licErr").textContent = "";
    show(await send({ type: "licenseActivate", key: $("licKey").value }));
    $("licBtn").disabled = false;
  });
  $("licKey").addEventListener("keydown", (e) => { if (e.key === "Enter") $("licBtn").click(); });
  $("licOff").addEventListener("click", async () => {
    if (!confirm("Remove the license key from this browser?")) return;
    show(await send({ type: "licenseDeactivate" }));
  });

  send({ type: "licenseStatus" }).then(show);
})();
