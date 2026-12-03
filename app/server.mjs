// The local HTTP server: only 127.0.0.1, a key per run, Host and Origin checked on every request
// (docs/app/local-api.md, sections 2-4). Only built-in modules.
import http from "node:http";
import { readdirSync, readFileSync, lstatSync } from "node:fs";
import { join, extname, relative, sep } from "node:path";
import { timingSafeEqual } from "node:crypto";

export const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8" };
const MAX_BODY = 4096;

// Every file under uiDir with a known extension, as "path/with/slashes" -> absolute path.
export function staticList(uiDir) {
  const out = new Map();
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = lstatSync(p);          // lstat: a link is never followed, so nothing outside uiDir is served
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) walk(p);
      else if (st.isFile() && TYPES[extname(name)]) out.set(relative(uiDir, p).split(sep).join("/"), p);
    }
  };
  walk(uiDir);
  return out;
}

function send(res, status, body, type = "application/json; charset=utf-8") {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { ...HEADERS, "Content-Type": type, "Content-Length": Buffer.byteLength(data) });
  res.end(data);
}

function sameKey(a, b) {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

// opts: { key, uiDir, routes }  routes: { "GET /api/state": { key: true, fn(req, res, body, url) } }
// A route handler either returns { status, json } / { status, text, type } or writes to res itself
// and returns null.
export function createServer(opts) {
  const files = staticList(opts.uiDir);
  const server = http.createServer((req, res) => {
    const port = server.address().port;
    const origin = `http://127.0.0.1:${port}`;
    if (req.headers.host !== `127.0.0.1:${port}`) return send(res, 403, { error: "host" });
    if ("origin" in req.headers && req.headers.origin !== origin) return send(res, 403, { error: "origin" });
    let url;
    try { url = new URL(req.url, origin); } catch { return send(res, 404, { error: "not-found" }); }
    const path = url.pathname;
    // static files
    if (!path.startsWith("/api/") && path !== "/health") {
      if (req.method !== "GET") return send(res, 405, { error: "method" });
      const name = path === "/" ? "index.html" : path.slice(1);
      const file = files.get(name);
      if (!file || req.url.includes("%") || req.url.includes("\\") || req.url.includes("..")) return send(res, 404, { error: "not-found" });
      return send(res, 200, readFileSync(file), TYPES[extname(file)]);
    }
    const route = Object.keys(opts.routes).find((k) => k.split(" ")[1] === path);
    if (!route) return send(res, 404, { error: "not-found" });
    const r = opts.routes[`${req.method} ${path}`];
    if (!r) return send(res, 405, { error: "method" });
    if (r.key && !sameKey(req.headers["x-fc-key"], opts.key)) return send(res, 401, { error: "key" });
    const chunks = [];
    let size = 0, tooBig = false;
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) tooBig = true; else chunks.push(c); });
    req.on("end", async () => {
      if (tooBig) return send(res, 413, { error: "too-large" });
      let body = null;
      if (req.method === "POST") {
        const text = Buffer.concat(chunks).toString("utf8");
        if (text) { try { body = JSON.parse(text); } catch { return send(res, 400, { error: "bad-request" }); } }
      }
      try {
        const out = await r.fn(req, res, body, url);
        if (!out) return;
        if ("json" in out) send(res, out.status, out.json);
        else send(res, out.status, out.text, out.type);
      } catch (e) {
        send(res, 500, { error: "internal" });
      }
    });
  });
  return server;
}
