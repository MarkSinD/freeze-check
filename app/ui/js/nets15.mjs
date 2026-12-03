// The 15 networks from the article, in the article's order. One list for the app and the tests.
export const NETS15 = ["AS16276", "AS63023", "AS36352", "AS14061", "AS9009", "AS20473", "AS62240", "AS42708",
  "AS20860", "AS24940", "AS12876", "AS53667", "AS62563", "AS42831", "AS199741"];

// Display order: the 15 networks first in that order, then the others by first appearance; points by id.
// points: [{ id, asn, owner, quick }]; mode "quick" keeps only points with quick: true.
export function displayOrder(points, mode) {
  const groups = new Map();
  for (const p of points) {
    if (mode === "quick" && !p.quick) continue;
    if (!groups.has(p.asn)) groups.set(p.asn, { asn: p.asn, owner: p.owner, in15: NETS15.includes(p.asn), ids: [] });
    groups.get(p.asn).ids.push(p.id);
  }
  const all = [...groups.values()];
  const first = NETS15.map((a) => groups.get(a)).filter(Boolean);
  const rest = all.filter((g) => !g.in15);
  for (const g of all) g.ids.sort((a, b) => a - b);
  return first.concat(rest);
}
