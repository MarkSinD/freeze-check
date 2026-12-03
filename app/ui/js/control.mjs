// The control journal (control/points-status.tsv): what a point did when checked from abroad.
// Works in the browser and in Node: no imports.

export function parseControl(text) {
  const map = new Map();
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line || line.startsWith("#") || line.startsWith("url\t")) continue;
    const [url, date, status] = line.split("\t");
    if (!url || !/^\d{4}-\d\d-\d\d$/.test(date || "")) continue;
    if (!map.has(url)) map.set(url, []);
    map.get(url).push({ date, status });
  }
  for (const list of map.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return map;
}

const DAY = 86400000;
const days = (a, b) => (Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY;

// date: "YYYY-MM-DD" or null. Returns { state: "unknown" | "ok" | "failed", from, to }.
export function statusAt(control, url, date) {
  const list = control && control.get(url);
  if (!date || !list) return { state: "unknown" };
  let i = -1;
  for (let k = 0; k < list.length; k++) if (list[k].date <= date) i = k;
  if (i < 0) return { state: "unknown" };
  if (days(list[i].date, date) > 45) return { state: "unknown" };
  if (list[i].status === "ok") return { state: "ok" };
  let first = i;
  while (first > 0 && list[first - 1].status !== "ok") first--;
  let to = "н. в.";
  for (let k = i + 1; k < list.length; k++) if (list[k].status === "ok") { to = list[k].date; break; }
  return { state: "failed", from: list[first].date, to };
}
