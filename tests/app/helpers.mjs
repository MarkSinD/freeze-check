// Helpers for the server tests: an app in this process, raw requests with any Host header.
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../../app/app.mjs";

export const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export const KEY = "a".repeat(64);

export async function startApp(stream = "stream-full.txt", delay = 0) {
  const dir = mkdtempSync(join(tmpdir(), "fc-app-"));
  const app = createApp({ key: KEY, instance: "test0001", resultsDir: join(dir, "results"),
    test: { replay: here(`../fixtures/${stream}`), delay } });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const port = app.server.address().port;
  return { app, port, dir, close: () => new Promise((r) => app.server.close(r)) };
}

// opts: { method, path, headers, body, key: true|false|string, host, origin }
export function request(port, opts) {
  const headers = { Host: opts.host || `127.0.0.1:${port}`, ...(opts.headers || {}) };
  if (opts.key === true) headers["X-FC-Key"] = KEY;
  else if (typeof opts.key === "string") headers["X-FC-Key"] = opts.key;
  if (opts.origin !== undefined) headers.Origin = opts.origin;
  const body = opts.body === undefined ? null : (typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body));
  if (body !== null) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = Buffer.byteLength(body); }
  return new Promise((res, rej) => {
    const req = http.request({ host: "127.0.0.1", port, method: opts.method || "GET", path: opts.path, headers }, (r) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null; try { json = JSON.parse(text); } catch { json = null; }
        res({ status: r.statusCode, headers: r.headers, text, json });
      });
    });
    req.on("error", rej);
    if (body !== null) req.write(body);
    req.end();
  });
}

export async function waitDone(port, ms = 15000) {
  const t0 = Date.now();
  for (;;) {
    const s = await request(port, { path: "/api/state", key: true });
    if (s.json.run && s.json.run.phase === "done") return s.json;
    if (Date.now() - t0 > ms) throw new Error("run did not finish");
    await new Promise((r) => setTimeout(r, 100));
  }
}

export const RUN = { mode: "full", link: "home", anyCountry: false };
