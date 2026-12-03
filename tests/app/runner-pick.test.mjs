// Choosing the script, its arguments and its environment. No real process is started here.
import test from "node:test";
import assert from "node:assert/strict";
import { pickImpl, scanArgs, childEnv } from "../../app/runner.mjs";

const winEnv = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LocalAppData: "C:\\Users\\u\\AppData\\Local", SystemRoot: "C:\\Windows" };
const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
const deps = (over) => ({ platform: "win32", env: winEnv, exists: () => false, uname: () => null, root: "C:\\app", ...over });

test("Linux uses bash", () => {
  const r = pickImpl({ platform: "linux", env: {}, exists: () => true, uname: () => "Linux", root: "/app" });
  assert.equal(r.impl, "sh"); assert.equal(r.cmd, "bash");
});
test("Windows with Git Bash", () => {
  const r = pickImpl(deps({ exists: (p) => p === gitBash, uname: () => "MINGW64_NT-10.0-26300" }));
  assert.equal(r.impl, "sh"); assert.equal(r.cmd, gitBash); assert.equal(r.args[0], "C:/app/freeze-check.sh");
});
test("a WSL bash is not Git Bash", () => {
  const r = pickImpl(deps({ exists: () => true, uname: () => "Linux" }));
  assert.equal(r.impl, "ps");
});
test("Windows without Git", () => {
  const r = pickImpl(deps());
  assert.equal(r.impl, "ps");
  assert.deepEqual(r.args.slice(0, 4), ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]);
});
test("forced ps", () => assert.equal(pickImpl(deps({ exists: (p) => p === gitBash, uname: () => "MINGW64" }), "ps").impl, "ps"));
test("forced sh without Git fails", () => assert.throws(() => pickImpl(deps(), "sh"), /Git Bash/));

test("quick scan arguments", () => {
  assert.deepEqual(scanArgs({ mode: "quick", link: "home", anyCountry: false, outPath: "/r/a.tsv" }, "sh", "linux"),
    ["scan", "--stream", "--no-ask", "--link", "home", "--out", "/r/a.tsv", "--quick"]);
});
test("any country and Windows path for bash", () => {
  const a = scanArgs({ mode: "full", link: "mobile", anyCountry: true, outPath: "C:\\r\\a.tsv" }, "sh", "win32");
  assert.deepEqual(a, ["scan", "--stream", "--no-ask", "--link", "mobile", "--out", "C:/r/a.tsv", "--any-country"]);
});
test("bad link", () => assert.throws(() => scanArgs({ mode: "full", link: "wifi", outPath: "x" }, "sh")));
test("bad mode", () => assert.throws(() => scanArgs({ mode: "turbo", link: "home", outPath: "x" }, "sh")));
test("script variables are dropped", () => {
  const e = childEnv({ FREEZE_TARGETS: "x", Freeze_IPINFO: "y", RETRY_PAUSE: "0", PATH: "p" }, null);
  assert.deepEqual(e, { PATH: "p" });
});
test("bench mode points everything at the bench", () => {
  const e = childEnv({ PATH: "p" }, { bench: { base: "http://127.0.0.1:9", scenario: "C:\\w\\scenario.tsv" } });
  assert.equal(e.FREEZE_TARGETS, "C:/w/scenario.tsv");
  assert.equal(e.FREEZE_IPECHO, "http://127.0.0.1:9/whoami-ru");
  assert.equal(e.FREEZE_IPINFO, "http://127.0.0.1:9/ipinfo");
});

test("a Windows command line is quoted so that spaces and quotes survive", async () => {
  const { quoteWinArg, jobWrap } = await import("../../app/runner.mjs");
  assert.equal(quoteWinArg("scan"), "scan");
  assert.equal(quoteWinArg("C:/a b/x.sh"), '"C:/a b/x.sh"');
  assert.equal(quoteWinArg('a"b'), '"a\\"b"');
  assert.equal(quoteWinArg("C:\\dir x\\"), '"C:\\dir x\\\\"');
  assert.equal(quoteWinArg(""), '""');
  const w = jobWrap({ cmd: "C:\\Git\\bin\\bash.exe", args: ["C:/my app/freeze-check.sh", "scan"] }, { SystemRoot: "C:\\Windows", PATH: "p" }, "C:\\my app");
  assert.match(w.cmd, /powershell\.exe$/);
  assert.deepEqual(JSON.parse(w.env.FC_JOB_SPEC), { file: "C:\\Git\\bin\\bash.exe", arguments: '"C:/my app/freeze-check.sh" scan' });
});
test("settings that load code or write keys do not reach the scan", async () => {
  const { childEnv } = await import("../../app/runner.mjs");
  const e = childEnv({ PATH: "p", BASH_ENV: "x", NODE_OPTIONS: "y", SSLKEYLOGFILE: "z", CURL_HOME: "c", FC_JOB_SPEC: "s" }, null);
  assert.deepEqual(Object.keys(e), ["PATH"]);
});
