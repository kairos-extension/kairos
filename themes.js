// Kairos Farbthemen – gemeinsam für Popup und Papertrading-Panel (CSS-Variablen).
// Die Pulse-Färbung (Fees/Holder/Krone: Rot/Grün/Gelb) ist davon NICHT betroffen.
(function () {
  const dark = { buy: "#34d399", sell: "#f87171", buyInk: "#04140e", sellInk: "#1a0507", buyBg: "#0f2a22", sellBg: "#2e1218", onac: "#ffffff", shadow: "rgba(0,0,0,.6)" };
  const T = {
    purple: { label: "Purple (default)", ...dark, bg: "#0b0912", bg2: "#120e1f", ln: "#231c3a", ln2: "#35295a", btn: "#1b1430", inp: "#0b0912", tx: "#e9e4f7", mu: "#8d80b8", ac: "#8b5cf6", ac2: "#a78bfa", acb: "#6d28d9", ach: "#7c3aed", sel: "#2b1c55", grad: "#1a0f36", glow: "rgba(139,92,246,.45)" },
    blue:   { label: "Blue", ...dark, bg: "#070b14", bg2: "#0d1424", ln: "#1a2640", ln2: "#2a3d63", btn: "#121c33", inp: "#070b14", tx: "#e6edf9", mu: "#7f93b8", ac: "#3b82f6", ac2: "#93c5fd", acb: "#2563eb", ach: "#3b82f6", sel: "#16305e", grad: "#0c1a3a", glow: "rgba(59,130,246,.45)" },
    light:  { label: "White / light", bg: "#ffffff", bg2: "#f4f5f8", ln: "#e2e5ec", ln2: "#cfd4de", btn: "#eceff4", inp: "#ffffff", tx: "#1c2230", mu: "#6b7385", ac: "#6d5dfc", ac2: "#5b4bd6", acb: "#6d5dfc", ach: "#5b4bd6", sel: "#e3e0ff", grad: "#eef0f6", glow: "rgba(109,93,252,.25)",
              buy: "#059669", sell: "#dc2626", buyInk: "#ffffff", sellInk: "#ffffff", buyBg: "#e7f8f0", sellBg: "#fdecec", onac: "#ffffff", shadow: "rgba(15,20,35,.25)" },
    gray:   { label: "Gray", ...dark, bg: "#111214", bg2: "#1a1b1e", ln: "#2a2c30", ln2: "#3a3d42", btn: "#222428", inp: "#111214", tx: "#e6e7ea", mu: "#8b8f97", ac: "#9ca3af", ac2: "#d1d5db", acb: "#4b5563", ach: "#6b7280", sel: "#374151", grad: "#1f2024", glow: "rgba(156,163,175,.3)" },
    green:  { label: "Green", ...dark, bg: "#06100c", bg2: "#0b1913", ln: "#163326", ln2: "#22513c", btn: "#0f2219", inp: "#06100c", tx: "#e3f5ec", mu: "#7fa894", ac: "#10b981", ac2: "#6ee7b7", acb: "#047857", ach: "#059669", sel: "#0f3d2b", grad: "#0b2a1d", glow: "rgba(16,185,129,.4)" },
    orange: { label: "Red / orange", ...dark, bg: "#120806", bg2: "#1c0f0b", ln: "#3a1d14", ln2: "#5a2e1f", btn: "#2a150f", inp: "#120806", tx: "#f8ebe6", mu: "#b8907f", ac: "#f97316", ac2: "#fdba74", acb: "#c2410c", ach: "#ea580c", sel: "#5a2a14", grad: "#3a160b", glow: "rgba(249,115,22,.4)" }
  };
  function get(name) { return T[name] || T.purple; }
  // setzt --p-<key> auf dem Element (Shadow-Host oder :root des Popups)
  function apply(el, name) {
    const t = get(name);
    for (const [k, v] of Object.entries(t)) if (k !== "label") el.style.setProperty("--p-" + k, v);
    el.dataset.pulsarTheme = T[name] ? name : "purple";
  }
  globalThis.PulsarThemes = { list: Object.entries(T).map(([id, t]) => ({ id, label: t.label })), get, apply };
})();
