// Requests to this computer's freeze-check server. Every request carries the run key.

// Splits a text stream into JSON objects, one per line; carries a cut line over to the next piece.
export function ndjsonSplitter(onObject) {
  let rest = "";
  const flush = (line) => { if (line.trim()) onObject(JSON.parse(line)); };
  return {
    push(text) {
      rest += text;
      let i;
      while ((i = rest.indexOf("\n")) >= 0) { flush(rest.slice(0, i)); rest = rest.slice(i + 1); }
    },
    end() { flush(rest); rest = ""; },
  };
}

export function makeApi(key) {
  const headers = { "X-FC-Key": key };
  async function get(path) {
    const r = await fetch(path, { headers });
    if (!r.ok) throw Object.assign(new Error(`${path}: ${r.status}`), { status: r.status });
    return r;
  }
  async function post(path, body) {
    const r = await fetch(path, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, json: j };
  }
  return {
    catalog: async () => (await get("/api/catalog")).json(),
    state: async () => (await get("/api/state")).json(),
    observations: async () => (await get("/api/observations")).json(),
    run: (body) => post("/api/run", body),
    stop: () => post("/api/stop"),
    result: async () => (await get("/api/result")).text(),
    async events(since, onEvent) {
      const r = await get(`/api/events?since=${since}`);
      const reader = r.body.getReader();
      const dec = new TextDecoder("utf-8");
      const split = ndjsonSplitter(onEvent);
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        split.push(dec.decode(value, { stream: true }));
      }
      split.push(dec.decode());
      split.end();
    },
  };
}
