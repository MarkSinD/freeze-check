#!/usr/bin/env node
// freeze-check app: a page on this computer that runs the freeze-check script and colours a square
// for every point as soon as it is checked. Start: npm start (or npx freeze-check).
import { mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import http from "node:http";
import { createApp } from "./app.mjs";

const HELP = `freeze-check app: checks which hosting networks your connection can download from.

Usage: npm start [-- options]      or      npx freeze-check [options]

  --no-open        do not open the browser, only print the address
  --port N         use this port (0 = any free one); without it: 3000, or a free one if 3000 is busy
  --impl sh|ps     on Windows: force Git Bash (sh) or PowerShell (ps)
  --help           this text

The results stay in the freeze-check/results folder in your home folder.`;

function fail(msg, code = 1) { console.error(msg); process.exit(code); }

const major = Number(process.versions.node.split(".")[0]);
if (major < 22) fail(`Нужен Node 22 или новее, у вас ${process.versions.node}`);

// ---- arguments ----
const args = process.argv.slice(2);
const opt = { open: true, port: null, impl: undefined, bench: null, replay: null, delay: 20, ui: null };
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = args[i + 1];
  if (a === "--help" || a === "-h") { console.log(HELP); process.exit(0); }
  else if (a === "--no-open") opt.open = false;
  else if (a === "--port" && /^\d+$/.test(v || "")) { opt.port = Number(v); i++; }
  else if (a === "--impl" && (v === "sh" || v === "ps")) { opt.impl = v; i++; }
  else if (a === "--test-bench" && v) { opt.bench = resolve(v); i++; }
  else if (a === "--test-replay" && v) { opt.replay = resolve(v); i++; }
  else if (a === "--test-delay" && /^\d+$/.test(v || "")) { opt.delay = Number(v); i++; }
  else if (a === "--test-ui" && v) { opt.ui = resolve(v); i++; }
  else { console.error(HELP); process.exit(1); }
}

// ---- folders and the lock ----
const home = process.env.FREEZE_CHECK_HOME || homedir();
const base = join(home, "freeze-check");
const resultsDir = join(base, "results");
mkdirSync(resultsDir, { recursive: true });
const lockPath = join(base, "app.lock");

function healthOf(port) {
  return new Promise((res) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/health", headers: { Host: `127.0.0.1:${port}` }, timeout: 1000 }, (r) => {
      let b = ""; r.on("data", (c) => { b += c; }); r.on("end", () => { try { res(JSON.parse(b)); } catch { res(null); } });
    });
    req.on("error", () => res(null)); req.on("timeout", () => { req.destroy(); res(null); });
  });
}

if (existsSync(lockPath)) {
  let lock = null;
  try { lock = JSON.parse(readFileSync(lockPath, "utf8")); } catch { lock = null; }
  if (lock && lock.port) {
    const h = await healthOf(lock.port);
    if (h && h.app === "freeze-check" && h.instance === lock.instance) {
      fail("freeze-check уже запущен. Вернитесь к ссылке в первом терминале.", 3);
    }
  }
}

// ---- the app ----
const key = randomBytes(32).toString("hex");
const instance = randomBytes(4).toString("hex");
let test = null;
if (opt.bench) test = { bench: JSON.parse(readFileSync(opt.bench, "utf8")) };
if (opt.replay) test = { replay: opt.replay, delay: opt.delay };
let quitting = false;
function cleanup() { try { if (JSON.parse(readFileSync(lockPath, "utf8")).instance === instance) unlinkSync(lockPath); } catch { /* gone */ } }
const app = createApp({ key, instance, resultsDir, impl: opt.impl, test, uiDir: opt.ui || undefined, onQuit: () => { cleanup(); process.exit(0); } });

function listen(port) {
  return new Promise((res, rej) => {
    const onErr = (e) => { app.server.off("listening", onOk); rej(e); };
    const onOk = () => { app.server.off("error", onErr); res(app.server.address().port); };
    app.server.once("error", onErr);
    app.server.once("listening", onOk);
    app.server.listen(port, "127.0.0.1");
  });
}

let port;
try {
  if (opt.port !== null) port = await listen(opt.port);
  else {
    try { port = await listen(3000); } catch (e) { if (e.code !== "EADDRINUSE") throw e; port = await listen(0); }
  }
} catch (e) {
  if (e.code === "EADDRINUSE") fail(`Порт ${opt.port} занят`);
  fail(`Не удалось запустить сервер: ${e.message}`);
}

const tmp = lockPath + ".part";
writeFileSync(tmp, JSON.stringify({ pid: process.pid, port, instance }));
renameSync(tmp, lockPath);
const url = `http://127.0.0.1:${port}/#k=${key}`;
console.log(`Откройте: ${url}`);

if (opt.open) {
  const [cmd, cargs] = process.platform === "win32" ? ["cmd", ["/c", "start", '""', url.replace(/&/g, "^&")]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    const p = spawn(cmd, cargs, { stdio: "ignore", detached: true, windowsHide: true });
    p.on("error", () => console.log("Не удалось открыть браузер. Откройте ссылку выше вручную."));
    p.unref();
  } catch { console.log("Не удалось открыть браузер. Откройте ссылку выше вручную."); }
}

function shutdown() {
  if (quitting) return;
  quitting = true;
  app.quit();
  cleanup();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
