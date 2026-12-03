// Starts freeze-check.sh (or freeze-check.ps1 on Windows without Git Bash), reads its --stream
// lines and turns the run into events and exactly one outcome (docs/app/stream-protocol.md).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseLine } from "./ui/js/stream.mjs";

// Variables the scripts read. A normal run never inherits them: nobody can swap the targets,
// the services or the method through the environment. Test mode sets them on purpose.
export const SCRIPT_ENV = ["FREEZE_TARGETS", "FREEZE_IPINFO", "FREEZE_TRACE", "FREEZE_IPECHO", "FREEZE_COUNTRY",
  "FREEZE_NET", "FREEZE_SOURCE_ONLY", "FC_WORK", "FC_PROXY", "FC_NOREVOKE", "JOBS", "MAXT", "RETRY_JOBS", "RETRY_PAUSE"];
// Variables that would make bash, curl or node load somebody's code or settings, or write keys to a
// file. The measuring process does not need them. (A program of the same user can still do anything
// that user can: this only keeps a stray setting out of the scan.)
export const UNSAFE_ENV = ["BASH_ENV", "ENV", "CURL_HOME", "SSLKEYLOGFILE", "NODE_OPTIONS", "FC_JOB_SPEC", "FREEZE_CHECK_TEST"];

function gitBashPaths(env) {
  const out = [];
  if (env.ProgramFiles) out.push(join(env.ProgramFiles, "Git", "bin", "bash.exe"));
  if (env["ProgramFiles(x86)"]) out.push(join(env["ProgramFiles(x86)"], "Git", "bin", "bash.exe"));
  if (env.LocalAppData || env.LOCALAPPDATA) out.push(join(env.LocalAppData || env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe"));
  return out;
}

export function realUname(bash) {
  try {
    const r = spawnSync(bash, ["-c", "uname -s"], { encoding: "utf8", timeout: 10000, windowsHide: true });
    return r.status === 0 ? r.stdout.trim() : null;
  } catch { return null; }
}

// deps: { platform, env, exists(path), uname(bashPath), root }   forced: "sh" | "ps" | undefined
export function pickImpl(deps, forced) {
  const { platform, env, exists, uname, root } = deps;
  const sh = join(root, "freeze-check.sh");
  if (platform !== "win32") {
    if (forced === "ps") throw new Error("freeze-check.ps1 runs on Windows only");
    return { impl: "sh", cmd: "bash", args: [sh] };
  }
  if (forced !== "ps") {
    for (const b of gitBashPaths(env)) {
      if (!exists(b)) continue;
      const u = uname(b) || "";
      if (/^(MINGW|MSYS)/.test(u)) return { impl: "sh", cmd: b, args: [sh.replace(/\\/g, "/")] };
    }
    if (forced === "sh") throw new Error("Git Bash не найден");
  }
  const sys = env.SystemRoot || env.SYSTEMROOT || "C:\\Windows";
  return {
    impl: "ps", cmd: join(sys, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "freeze-check.ps1")],
  };
}

// run: { mode, link, anyCountry, outPath }
export function scanArgs(run, impl, platform = process.platform) {
  if (!["quick", "full"].includes(run.mode)) throw new Error(`bad mode ${run.mode}`);
  if (!["home", "mobile", "office"].includes(run.link)) throw new Error(`bad link ${run.link}`);
  const out = impl === "sh" && platform === "win32" ? run.outPath.replace(/\\/g, "/") : run.outPath;
  const a = ["scan", "--stream", "--no-ask", "--link", run.link, "--out", out];
  if (run.mode === "quick") a.push("--quick");
  if (run.anyCountry) a.push("--any-country");
  return a;
}

// test: null | { bench: { base, scenario } }
export function childEnv(env, test) {
  const out = { ...env };
  for (const k of Object.keys(out)) if (SCRIPT_ENV.includes(k.toUpperCase()) || UNSAFE_ENV.includes(k.toUpperCase())) delete out[k];
  if (test && test.bench) {
    const b = test.bench;
    Object.assign(out, {
      FREEZE_TARGETS: String(b.scenario).split("\\").join("/"),FREEZE_IPINFO: `${b.base}/ipinfo`, FREEZE_TRACE: `${b.base}/trace`,
      FREEZE_IPECHO: `${b.base}/whoami-ru`, RETRY_PAUSE: "0.2",
    });
  }
  return out;
}

// One argument of a Windows command line, quoted the way programs split it back.
export function quoteWinArg(a) {
  if (a !== "" && /^[A-Za-z0-9_\-.:\/\\=]+$/.test(a)) return a;
  return '"' + a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1") + '"';
}

// Windows: run the command through app/win-job.ps1, inside a job object that ends the whole
// process tree with the launcher. Git Bash starts curl in a way "taskkill /T" cannot follow.
// run: { cmd, args }  ->  { cmd, args, env }
export function jobWrap(run, env, root) {
  const sys = env.SystemRoot || env.SYSTEMROOT || "C:\\Windows";
  return {
    cmd: join(sys, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "app", "win-job.ps1")],
    env: { ...env, FC_JOB_SPEC: JSON.stringify({ file: run.cmd, arguments: run.args.map(quoteWinArg).join(" ") }) },
  };
}
export const JOB_FAILED = 97;   // exit code of win-job.ps1 when the job could not be set up

const MAX_LINE = 8192;

// opts: { cmd, args, env, outPath, onEvent(event) } -> { stop(), done: Promise<{outcome, hasFile, code}> }
export function runProcess(opts) {
  const win = process.platform === "win32";
  const child = spawn(opts.cmd, opts.args, {
    env: opts.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: !win,
  });
  let stopped = false, end = null, saved = false, rest = "", events = 0;
  const dec = new TextDecoder("utf-8");
  const handle = (line) => {
    if (line.length > MAX_LINE) line = line.slice(0, MAX_LINE);
    const ev = parseLine(line);
    if (!ev) return;
    if (ev.type === "bad") { opts.onEvent({ type: "warn", code: "bad-line" }); return; }
    if (ev.type === "end") end = ev;
    if (ev.type === "saved") saved = true;
    events++;
    opts.onEvent(ev);
  };
  const outClosed = new Promise((res) => {
    child.stdout.on("data", (chunk) => {
      rest += dec.decode(chunk, { stream: true });
      let i;
      while ((i = rest.indexOf("\n")) >= 0) { handle(rest.slice(0, i)); rest = rest.slice(i + 1); }
      if (rest.length > MAX_LINE * 4) rest = rest.slice(-MAX_LINE);
    });
    child.stdout.on("end", () => { rest += dec.decode(); if (rest) handle(rest); rest = ""; res(); });
  });
  child.stderr.on("data", () => {});
  const exited = new Promise((res) => {
    child.on("error", () => res(-1));
    child.on("close", (code) => res(code === null ? -1 : code));
  });
  const done = Promise.all([outClosed, exited]).then(([, code]) => {
    let hasFile = false;
    try { hasFile = existsSync(opts.outPath) && statSync(opts.outPath).size > 0; } catch { hasFile = false; }
    let outcome = "error";
    if (stopped) outcome = "stopped";
    // "complete" needs all three: the script said so, it exited with 0, and the file is there
    else if (end && end.outcome === "complete" && code === 0 && hasFile) outcome = "complete";
    else if (end && end.outcome === "incomplete" && saved) outcome = "incomplete";
    else if (end && end.outcome === "refused-country") outcome = "refused-country";
    return { outcome, hasFile, code, events };
  });

  function stop() {
    if (stopped) return;
    stopped = true;
    if (!child.pid) return;
    if (win) {
      spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { windowsHide: true });
    } else {
      try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
      setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } }, 2000).unref();
    }
  }
  return { stop, done, pid: child.pid };
}
