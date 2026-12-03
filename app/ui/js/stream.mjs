// Reads one line of freeze-check --stream output (docs/app/stream-protocol.md).
// Returns null for ordinary text, an event object for a service line, {type: "bad"} for a broken one.
// Works in the browser and in Node: no imports.

const KV = (s) => Object.fromEntries(s.split(" ").filter(Boolean).map((p) => {
  const i = p.indexOf("=");
  return i < 0 ? [p, ""] : [p.slice(0, i), p.slice(i + 1)];
}));

export function parseLine(raw) {
  const line = String(raw).replace(/^﻿/, "").replace(/\r$/, "");
  if (!line.startsWith("@fc ")) return null;
  const rest = line.slice(4);
  const sp = rest.indexOf(" ");
  const word = sp < 0 ? rest : rest.slice(0, sp);
  const tail = sp < 0 ? "" : rest.slice(sp + 1);
  const bad = { type: "bad", line };
  switch (word) {
    case "start": return /^\d+$/.test(tail) ? { type: "start", version: Number(tail) } : bad;
    case "info": { const v = KV(tail); return "country" in v && "route" in v ? { type: "info", country: v.country, route: v.route } : bad; }
    case "warn": return /^[a-z-]+$/.test(tail) ? { type: "warn", code: tail } : bad;
    case "plan": {
      const v = KV(tail);
      if (!/^(quick|full)$/.test(v.mode || "") || !/^\d+$/.test(v.total || "")) return bad;
      return { type: "plan", mode: v.mode, total: Number(v.total), retry: v.retry || "" };
    }
    case "row":
    case "retry": {
      const fields = tail.split("\t");
      return fields.length === 17 ? { type: word, fields } : bad;
    }
    case "retry-start": return /^\d+$/.test(tail) ? { type: "retry-start", count: Number(tail) } : bad;
    case "retry-skip": return /^(off|skipped)$/.test(tail) ? { type: "retry-skip", reason: tail } : bad;
    case "saved": return tail ? { type: "saved", path: tail } : bad;
    case "end": {
      const m = /^(\S+) code=(\d+)$/.exec(tail);
      return m ? { type: "end", outcome: m[1], code: Number(m[2]) } : bad;
    }
    default: return bad;
  }
}
