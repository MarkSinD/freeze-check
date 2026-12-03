#!/usr/bin/env node
// freeze-check app: a page on this computer that runs the freeze-check script and colours a square
// for every point as soon as it is checked. Start: npm start (or npx freeze-check).
import { mkdirSync, readFileSync, writeFileSync, unlinkSync, renameSync, openSync, writeSync, closeSync, statSync } from "node:fs";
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

The results stay in the freeze-check/results folder in your home folder.
To keep them (and the lock of the running app) elsewhere, set FREEZE_CHECK_HOME to a folder.`;

const key = randomBytes(32).toString("hex");
const instance = randomBytes(4).toString("hex");
let lockPath = null;
// Removes the lock only if it is ours.
function cleanup() {
  if (!lockPath) return;
  try { if (JSON.parse(readFileSync(lockPath, "utf8")).instance === instance) unlinkSync(lockPath); } catch { /* gone */ }
}
function fail(msg, code = 1) { console.error(msg); cleanup(); process.exit(code); }

const major = Number(process.versions.node.split(".")[0]);
if (major < 22) fail(`Нужен Node 22 или новее, у вас ${process.versions.node}`);

// ---- arguments ----
// The --test-* options exist for this repository's own tests. A released app refuses them unless
// FREEZE_CHECK_TEST=1 is set, so that nobody is talked into starting it with a bench or another UI.
const testMode = process.env.FREEZE_CHECK_TEST === "1";
const args = process.argv.slice(2);
const opt = { open: true, port: null, impl: undefined, bench: null, replay: null, delay: 20, ui: null };
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = args[i + 1];
  if (a === "--help" || a === "-h") { console.log(HELP); process.exit(0); }
  else if (a === "--no-open") opt.open = false;
  else if (a === "--port" && /^\d+$/.test(v || "")) { opt.port = Number(v); i++; }
  else if (a === "--impl" && (v === "sh" || v === "ps")) { opt.impl = v; i++; }
  else if (testMode && a === "--test-bench" && v) { opt.bench = resolve(v); i++; }
  else if (testMode && a === "--test-replay" && v) { opt.replay = resolve(v); i++; }
  else if (testMode && a === "--test-delay" && /^\d+$/.test(v || "")) { opt.delay = Number(v); i++; }
  else if (testMode && a === "--test-ui" && v) { opt.ui = resolve(v); i++; }
  else { console.error(HELP); process.exit(1); }
}

// ---- folders and the lock ----
const home = process.env.FREEZE_CHECK_HOME || homedir();
const base = join(home, "freeze-check");
const resultsDir = join(base, "results");
mkdirSync(resultsDir, { recursive: true });
lockPath = join(base, "app.lock");
const takeover = lockPath + ".takeover";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Asks the app named in a lock who it is: a short answer within 1.5 s, or null.
function healthOf(port) {
  return new Promise((res) => {
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; clearTimeout(timer); res(v); } };
    const req = http.get({ host: "127.0.0.1", port, path: "/health", headers: { Host: `127.0.0.1:${port}` } }, (r) => {
      let b = "";
      r.on("data", (c) => { b += c; if (b.length > 1024) { req.destroy(); finish(null); } });
      r.on("end", () => { try { finish(JSON.parse(b)); } catch { finish(null); } });
      r.on("error", () => finish(null));
    });
    const timer = setTimeout(() => { req.destroy(); finish(null); }, 1500);
    req.on("error", () => finish(null));
  });
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
function readLock() {
  try { return { lock: JSON.parse(readFileSync(lockPath, "utf8")), age: Date.now() - statSync(lockPath).mtimeMs }; } catch { return { lock: null, age: 0 }; }
}

// One app per home folder. The lock is created with an exclusive open before the port is taken, so
// two apps started at the same moment cannot both pass. A lock left by a dead app is replaced by
// whoever holds the short "takeover" file; nobody else may delete a lock.
async function acquire() {
  for (let i = 0; i < 100; i++) {
    try {
      const fd = openSync(lockPath, "wx");
      writeSync(fd, JSON.stringify({ pid: process.pid, instance, port: null }));
      closeSync(fd);
      return;
    } catch (e) { if (e.code !== "EEXIST") throw e; }
    const { lock, age } = readLock();
    const port = lock && Number.isInteger(lock.port) && lock.port > 0 && lock.port < 65536 ? lock.port : null;
    if (port) {
      const h = await healthOf(port);
      if (h && h.app === "freeze-check" && h.instance === lock.instance) {
        console.error("freeze-check уже запущен. Вернитесь к ссылке в первом терминале.");
        process.exit(3);
      }
    }
    // The owner is still starting (no port yet), or the file is being written: wait for it.
    const starting = lock ? (!port && Number.isInteger(lock.pid) && pidAlive(lock.pid) && age < 15000) : age < 2000;
    if (starting) { await sleep(200); continue; }
    // The lock is stale. Only the holder of the takeover file removes it.
    let fd = null;
    try { fd = openSync(takeover, "wx"); } catch (e) {
      try { if (Date.now() - statSync(takeover).mtimeMs > 5000) unlinkSync(takeover); } catch { /* gone */ }
      await sleep(100);
      continue;
    }
    try {
      const again = readLock().lock;
      if (JSON.stringify(again) === JSON.stringify(lock)) { try { unlinkSync(lockPath); } catch { /* gone */ } }
    } finally { closeSync(fd); try { unlinkSync(takeover); } catch { /* gone */ } }
  }
  console.error("Не удалось начать: файл блокировки занят другим запуском. Попробуйте ещё раз.");
  process.exit(1);
}
await acquire();

// ---- the app ----
let test = null;
if (opt.bench) test = { bench: JSON.parse(readFileSync(opt.bench, "utf8")) };
if (opt.replay) test = { replay: opt.replay, delay: opt.delay };
let quitting = false;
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

const tmp = `${lockPath}.${instance}.part`;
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

// Ctrl+C: first end the scan's own processes and wait for them, only then free the lock and leave.
async function shutdown() {
  if (quitting) return;
  quitting = true;
  await app.quit();
  cleanup();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
