// Selbsttest Live-PnL (Marketcap-Rechnung) – ohne Chrome, ohne Netz.
// Aufruf:  node tests/engine.test.js      (Testfälle: tests/engine.cases.js)
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const dir = path.join(__dirname, "..");

// background.js samt importScripts("pnl.js") in einer Sandbox laden
const ctx = {
  chrome: { runtime: { onMessage: { addListener() {} } }, storage: { local: { get: async (d) => d, set: async () => {}, remove: async () => {} } } },
  fetch: () => { throw new Error("kein Netz im Test"); },
  console, setTimeout, TextEncoder, TextDecoder, Uint8Array, DataView, BigInt, atob: (s) => Buffer.from(s, "base64").toString("binary")
};
ctx.importScripts = (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(dir, f), "utf8"), ctx));
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(dir, "background.js"), "utf8"), ctx);
vm.runInContext("this.__E = { execBuy, execSell, markOne, PulsarPnl, cleanPageQuote };", ctx);

const { runEngineCases } = require("./engine.cases.js");
process.exit(runEngineCases(ctx.__E, console.log) ? 1 : 0);
