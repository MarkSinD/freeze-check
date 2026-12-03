// The list of points the app may check: read from targets.tsv of the package (or a test list).
import { readFileSync } from "node:fs";
import { NETS15, displayOrder } from "./ui/js/nets15.mjs";

export { NETS15, displayOrder };

export function loadCatalog(targetsPath) {
  const lines = readFileSync(targetsPath, "utf8").split("\n").map((l) => l.replace(/\r$/, ""));
  const data = lines.filter((l) => l && !l.startsWith("#"));
  data.shift(); // column names
  const seenAsn = new Set();
  const points = [];
  for (const l of data) {
    const f = l.split("\t");
    if (f.length < 5) continue;
    const [asn, owner, brand, country, url] = f;
    const quick = !seenAsn.has(asn);
    seenAsn.add(asn);
    points.push({ id: points.length + 1, asn, owner, brand, country, url,
      scheme: /^http:\/\//i.test(url) ? "http" : "https", in15: NETS15.includes(asn), quick });
  }
  return {
    total: points.length, quick: points.filter((p) => p.quick).length, nets15: NETS15, points,
    byUrl: new Map(points.map((p) => [p.url, p])),
  };
}
