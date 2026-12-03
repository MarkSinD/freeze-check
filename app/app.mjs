// Puts the server, the runner and the run state together (docs/app/local-api.md).
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createServer, HEADERS } from "./server.mjs";
import { loadCatalog } from "./catalog.mjs";
import { RunState } from "./state.mjs";
import { pickImpl, scanArgs, childEnv, runProcess, realUname, jobWrap, JOB_FAILED } from "./runner.mjs";
import { parse } from "./ui/js/parse.mjs";
import { parseControl } from "./ui/js/control.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

// What other participants saw: the snapshot named in data/current.json, checked against its manifest.
export function observations(dataDir) {
  try {
    const cur = JSON.parse(readFileSync(join(dataDir, "current.json"), "utf8"));
    if (!/^[A-Za-z0-9._-]+$/.test(String(cur.snapshot))) return { available: false, reason: "missing" };
    const dir = join(dataDir, "snapshots", cur.snapshot);
    const man = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    const data = readFileSync(join(dir, "observations.json"));
    if (createHash("sha256").update(data).digest("hex") !== man.files["observations.json"]) return { available: false, reason: "hash" };
    const obs = JSON.parse(data.toString("utf8"));
    if (obs.schema !== 3 || man.schema !== 3) return { available: false, reason: "schema" };
    return { available: true, ...obs };
  } catch {
    return { available: false, reason: "missing" };
  }
}

// cfg: { key, instance, resultsDir, impl?, test?: { bench } | { replay, delay }, uiDir?, root?, onQuit? }
export function createApp(cfg) {
  const root = cfg.root || ROOT;
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  let targetsPath = join(root, "targets.tsv");
  if (cfg.test && cfg.test.bench) targetsPath = cfg.test.bench.scenario;
  if (cfg.test && cfg.test.replay) targetsPath = join(dirname(cfg.test.replay), "replay-targets.tsv");
  const catalog = loadCatalog(targetsPath);
  const controlText = existsSync(join(root, "control", "points-status.tsv")) ? readFileSync(join(root, "control", "points-status.tsv"), "utf8") : "";
  const control = [...parseControl(controlText)].flatMap(([url, list]) => list.map((o) => ({ url, date: o.date, status: o.status })));
  let pick = null;
  const implName = () => {
    if (cfg.test && cfg.test.replay) return "sh";
    if (!pick) pick = pickImpl({ platform: process.platform, env: process.env, exists: existsSync, uname: realUname, root }, cfg.impl);
    return pick.impl;
  };
  const state = new RunState(catalog);
  let current = null, lastFile = null;

  function start(body) {
    const id = randomBytes(4).toString("hex");
    mkdirSync(cfg.resultsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const outPath = join(cfg.resultsDir, `scan-${stamp}-${randomBytes(2).toString("hex")}.tsv`);
    let cmd, args, env;
    if (cfg.test && cfg.test.replay) {
      cmd = process.execPath;
      args = [join(root, "tests", "scenario", "replay.mjs"), cfg.test.replay, "--out", outPath, "--delay", String(cfg.test.delay ?? 20)];
      env = childEnv(process.env, null);
    } else {
      implName();
      cmd = pick.cmd;
      args = pick.args.concat(scanArgs({ ...body, outPath }, pick.impl));
      env = childEnv(process.env, cfg.test && cfg.test.bench ? { bench: cfg.test.bench } : null);
    }
    state.startRun({ id, ...body });
    lastFile = null;
    const finish = (res) => {
      let rows = [];
      if (res.hasFile) {
        lastFile = outPath;
        const p = parse(readFileSync(outPath, "utf8"));
        if (p.ok) rows = p.rows;
      }
      state.finish(res, rows);
      current = null;
    };
    // On Windows the scan runs inside a job object, so Stop, Quit and Ctrl+C end every process it
    // started. If the job cannot be set up (a locked-down PowerShell), run without it and say so.
    const useJob = process.platform === "win32" && !(cfg.test && cfg.test.replay) && cfg.job !== false;
    const launch = (job) => {
      const s = job ? jobWrap({ cmd, args }, env, root) : { cmd, args, env };
      return runProcess({ ...s, outPath, onEvent: (e) => state.apply(e) });
    };
    let stopAsked = false;
    const first = launch(useJob);
    current = { stop: () => { stopAsked = true; first.stop(); }, done: null };
    current.done = first.done.then((res) => {
      if (useJob && res.code === JOB_FAILED && res.events === 0 && !stopAsked) {
        state.apply({ type: "warn", code: "no-job" });
        const second = launch(false);
        current.stop = () => second.stop();
        return second.done.then(finish);
      }
      return finish(res);
    });
    return id;
  }

  const ok = (json, status = 200) => ({ status, json });
  const routes = {
    "GET /health": { key: false, fn: () => ok({ app: "freeze-check", instance: cfg.instance }) },
    "GET /api/catalog": {
      key: true,
      fn: () => ok({
        v: 1, appVersion: pkg.version, impl: implName(), resultsDir: cfg.resultsDir.split("\\").join("/"),
        total: catalog.total, quick: catalog.quick, nets15: catalog.nets15,
        points: catalog.points.map(({ id, asn, owner, brand, country, url, scheme, in15, quick }) => ({ id, asn, owner, brand, country, url, scheme, in15, quick })),
        control,
      }),
    },
    "GET /api/state": { key: true, fn: () => ok(state.snapshot()) },
    "GET /api/observations": { key: true, fn: () => ok(observations(cfg.dataDir || join(root, "app", "data"))) },
    "POST /api/run": {
      key: true,
      fn: (req, res, body) => {
        const keys = body && typeof body === "object" ? Object.keys(body).sort().join(",") : "";
        if (keys !== "anyCountry,link,mode" || !["quick", "full"].includes(body.mode)
          || !["home", "mobile", "office"].includes(body.link) || typeof body.anyCountry !== "boolean") return ok({ error: "bad-request" }, 400);
        if (state.running) return ok({ error: "busy" }, 409);
        return ok({ run: start({ mode: body.mode, link: body.link, anyCountry: body.anyCountry }) }, 201);
      },
    },
    "POST /api/stop": {
      key: true,
      fn: () => {
        if (!current) return ok({ error: "idle" }, 409);
        if (state.run) state.run.phase = "stopping";
        current.stop();
        return ok({ stopping: true });
      },
    },
    "GET /api/result": {
      key: true,
      fn: () => (lastFile && existsSync(lastFile)
        ? { status: 200, text: readFileSync(lastFile), type: "text/tab-separated-values; charset=utf-8" }
        : ok({ error: "no-file" }, 404)),
    },
    "GET /api/events": {
      key: true,
      fn: (req, res, body, url) => {
        const since = url.searchParams.get("since");
        if (!/^\d+$/.test(since || "")) return ok({ error: "bad-request" }, 400);
        res.writeHead(200, { ...HEADERS, "Content-Type": "application/x-ndjson; charset=utf-8" });
        let closed = false;
        const write = (ev) => {
          if (closed) return;
          res.write(JSON.stringify(ev) + "\n");
          if (ev.type === "closed") { closed = true; unsub(); res.end(); }
        };
        const unsub = state.subscribe(write);
        for (const ev of state.eventsSince(Number(since))) write(ev);
        // res "close": the client went away. (req "close" fires as soon as the request body is read.)
        res.on("close", () => { closed = true; unsub(); });
        return null;
      },
    },
    "POST /api/quit": {
      key: true,
      fn: () => {
        setTimeout(async () => { await quit(); if (cfg.onQuit) cfg.onQuit(); }, 50);
        return ok({ bye: true });
      },
    },
  };
  const server = createServer({ key: cfg.key, uiDir: cfg.uiDir || join(root, "app", "ui"), routes });
  // Ends the scan's own processes and waits (at most 8 s) until they are gone; only then closes.
  async function quit() {
    const run = current;
    if (run) {
      run.stop();
      await Promise.race([run.done, new Promise((r) => setTimeout(r, 8000))]);
    }
    server.close();
  }
  return { server, state, catalog, quit };
}

