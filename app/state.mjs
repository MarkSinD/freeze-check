// The state of the current run and its numbered events (docs/app/local-api.md, sections 6-7).
const COLS = ["verdict", "bytes", "asn", "owner", "brand", "country", "url", "stage", "http", "rc", "t_dns", "t_tcp",
  "t_tls", "t_first", "t_total", "ipv", "redirects", "tries"];

export class RunState {
  constructor(catalog) {
    this.catalog = catalog;
    this._seq = 0;
    this.events = [];
    this.subs = new Set();
    this.run = null;
  }

  get seq() { return this._seq; }

  _emit(type, fields = {}) {
    const ev = { seq: ++this._seq, run: this.run ? this.run.id : null, v: 1, type, ...fields };
    this.events.push(ev);
    for (const fn of this.subs) { try { fn(ev); } catch { /* a closed client */ } }
    return ev;
  }

  startRun({ id, mode, link, anyCountry }) {
    this.events = [];
    this.run = { id, mode, link, anyCountry, phase: "starting", outcome: null, hasFile: false, info: null,
      warns: [], total: 0, retryTotal: 0, points: {} };
    this._emit("started", { mode, link, anyCountry });
  }

  get running() { return !!this.run && this.run.phase !== "done"; }

  _point(fields) {
    const p = this.catalog.byUrl.get(fields[6]);
    if (!p) { this._warn("unknown-url"); return null; }
    if (!this.run.points[p.id]) this.run.points[p.id] = { first: null, retries: [], final: null };
    return p;
  }

  _warn(code) {
    if (!this.run.warns.includes(code)) this.run.warns.push(code);
    this._emit("warn", { code });
  }

  apply(ev) {
    if (!this.run) return;
    const r = this.run;
    switch (ev.type) {
      case "info": r.info = { country: ev.country, route: ev.route }; this._emit("info", { country: ev.country, route: ev.route }); break;
      case "warn": this._warn(ev.code); break;
      case "plan": r.total = ev.total; r.phase = "probing"; this._emit("plan", { mode: ev.mode, total: ev.total, retry: ev.retry }); break;
      case "row": { const p = this._point(ev.fields); if (p) { r.points[p.id].first = ev.fields; this._emit("row", { id: p.id, fields: ev.fields }); } break; }
      case "retry-start": r.retryTotal = ev.count; if (ev.count > 0) r.phase = "retrying"; this._emit("retry-start", { count: ev.count }); break;
      case "retry-skip": this._emit("retry-skip", { reason: ev.reason }); break;
      case "retry": { const p = this._point(ev.fields); if (p) { r.points[p.id].retries.push(ev.fields); this._emit("retry", { id: p.id, fields: ev.fields }); } break; }
      case "saved": r.phase = "saving"; this._emit("saved"); break;
      default: break; // start and end stay inside the runner
    }
  }

  // result: { outcome, hasFile, code }; finalRows: rows of the parsed result file (objects by column name)
  finish(result, finalRows = []) {
    if (!this.run) return;
    const r = this.run;
    r.outcome = result.outcome; r.hasFile = result.hasFile; r.phase = "done";
    this._emit("outcome", { outcome: result.outcome, hasFile: result.hasFile, code: result.code });
    for (const row of finalRows) {
      const p = this.catalog.byUrl.get(row.url);
      if (!p || row.dup) continue;
      const fields = COLS.map((c) => String(row[c] ?? ""));
      if (!r.points[p.id]) r.points[p.id] = { first: null, retries: [], final: null };
      r.points[p.id].final = fields;
      this._emit("final", { id: p.id, fields });
    }
    this._emit("closed");
  }

  snapshot() { return { v: 1, seq: this._seq, run: this.run }; }
  eventsSince(n) { return this.events.filter((e) => e.seq > n); }
  subscribe(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
}
