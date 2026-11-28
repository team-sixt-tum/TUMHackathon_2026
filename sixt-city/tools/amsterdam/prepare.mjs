// Amsterdam pre-processing of the raw Overpass download (run before build-map.mjs amsterdam):
// Stadhouderskade between Leidseplein and the Rijksmuseum is mapped as two one-way carriageways
// 4-9 m apart (they overlap in the game). They are merged into one two-way boulevard, like
// Berlin's Straße des 17. Juni, so the SIXT station and the Item Drive stand on one wide road.
// usage: node tools/amsterdam/prepare.mjs  (raw/amsterdam.json -> raw/amsterdam-merged.json)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(fs.readFileSync(path.join(here, 'raw/amsterdam.json'), 'utf8'));
// same projection as tools/munich/build-map.mjs (CITIES.amsterdam)
const LAT0 = 52.359996;
const LON0 = 4.885239;
const MX = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const MZ = 111132;
const toXZ = (g) => [(g.lon - LON0) * MX, -(g.lat - LAT0) * MZ];
const geo = ([x, z]) => ({ lat: -z / MZ + LAT0, lon: x / MX + LON0 });
const gkey = (g) => g.lat.toFixed(7) + ',' + g.lon.toFixed(7);

const NAME = 'Stadhouderskade';
const X0 = -330; // merged from here (west end, before the Leidseplein tram junction) ...
const X1 = 80; // ... to here (east of the Rijksmuseum forecourt)
const WIDTH = 15;

const inRange = (w) => {
  const a = toXZ(w.geometry[0]);
  const b = toXZ(w.geometry[w.geometry.length - 1]);
  return Math.min(a[0], b[0]) < X1 + 60 && Math.max(a[0], b[0]) > X0 - 40 && Math.max(a[1], b[1]) < 40 && Math.min(a[1], b[1]) > -420;
};
const ways = raw.elements.filter(
  (e) => e.type === 'way' && e.geometry && e.tags?.name === NAME && e.tags.highway && e.tags.oneway === 'yes' && inRange(e)
);
const dirOf = (w) => toXZ(w.geometry[w.geometry.length - 1])[0] - toXZ(w.geometry[0])[0];
// the longest chain of pieces (end to start) per direction
const chain = (list) => {
  const byStart = new Map(list.map((w) => [gkey(w.geometry[0]), w]));
  const ends = new Set(list.map((w) => gkey(w.geometry[w.geometry.length - 1])));
  const starts = list.filter((w) => !ends.has(gkey(w.geometry[0])));
  let best = { pts: [], ways: [] };
  for (const s of starts) {
    const pts = [];
    const used = [];
    let cur = s;
    while (cur && !used.includes(cur)) {
      used.push(cur);
      for (const g of cur.geometry) if (!pts.length || gkey(pts[pts.length - 1]) !== gkey(g)) pts.push(g);
      cur = byStart.get(gkey(cur.geometry[cur.geometry.length - 1]));
    }
    if (pts.length > best.pts.length) best = { pts, ways: used };
  }
  return best;
};
const eastC = chain(ways.filter((w) => dirOf(w) > 0));
const westC = chain(ways.filter((w) => dirOf(w) < 0));
const eastG = eastC.pts;
const westG = westC.pts;
const east = eastG.map(toXZ);
const west = westG.map(toXZ);
const nearestOn = (p, line) => {
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i];
    const [bx, bz] = line[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / l2)) : 0;
    const q = [ax + dx * t, az + dz * t];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  return { q: best, d: bd };
};
const mids = [];
for (const [g, p, other] of [...eastG.map((g, i) => [g, east[i], west]), ...westG.map((g, i) => [g, west[i], east])]) {
  if (p[0] <= X0 || p[0] >= X1) continue;
  const { q, d } = nearestOn(p, other);
  if (d > 14) continue;
  mids.push({ m: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], keys: [gkey(g)] });
}
// boulevard end points on the centre line at X0 / X1
const endAt = (x) => {
  let k = 0;
  for (let i = 0; i < east.length; i++) if (Math.abs(east[i][0] - x) < Math.abs(east[k][0] - x)) k = i;
  const e = east[k];
  const w = nearestOn(e, west).q;
  return [(e[0] + w[0]) / 2, (e[1] + w[1]) / 2];
};
const A = endAt(X0);
const B = endAt(X1);
mids.sort((a, b) => a.m[0] - b.m[0]);
const centre = [{ m: A, keys: [] }];
const tail = { m: B, keys: [] };
// vertices beyond the boulevard's end points snap onto them
for (let i = mids.length - 1; i >= 0; i--) {
  if (mids[i].m[0] < A[0] + 2) centre[0].keys.push(...mids.splice(i, 1)[0].keys);
  else if (mids[i].m[0] > B[0] - 2) tail.keys.push(...mids.splice(i, 1)[0].keys);
}
for (const mid of mids) {
  const last = centre[centre.length - 1];
  if (Math.hypot(last.m[0] - mid.m[0], last.m[1] - mid.m[1]) < 4) last.keys.push(...mid.keys);
  else centre.push({ m: mid.m.slice(), keys: mid.keys.slice() });
}
centre[0].m = A;
if (Math.hypot(centre[centre.length - 1].m[0] - B[0], centre[centre.length - 1].m[1] - B[1]) < 4) {
  centre[centre.length - 1].m = B;
  centre[centre.length - 1].keys.push(...tail.keys);
} else centre.push(tail);

const remap = new Map();
for (const c of centre) for (const k of c.keys) remap.set(k, geo(c.m));
const Ag = geo(A);
const Bg = geo(B);
const baseE = eastC.ways[0].tags;
const baseW = westC.ways[0].tags;
const tags = { ...baseE, lanes: '4', width: String(WIDTH) };
delete tags.oneway;
delete tags['lanes:forward'];
delete tags['turn:lanes'];
const newWays = [{ type: 'way', id: 9e12 + 11, tags, geometry: centre.map((c) => geo(c.m)) }];
// the halves outside the merged stretch keep their nodes and start / end at the boulevard's ends
const part = (pts, g, west) => g.filter((_, i) => (west ? pts[i][0] < X0 - 3 : pts[i][0] > X1 + 3));
const eW = part(east, eastG, true);
const eE = part(east, eastG, false);
const wW = part(west, westG, true);
const wE = part(west, westG, false);
if (eW.length) newWays.push({ type: 'way', id: 9e12 + 12, tags: { ...baseE }, geometry: [...eW, Ag] });
if (eE.length) newWays.push({ type: 'way', id: 9e12 + 13, tags: { ...baseE }, geometry: [Bg, ...eE] });
if (wE.length) newWays.push({ type: 'way', id: 9e12 + 14, tags: { ...baseW }, geometry: [...wE, Bg] });
if (wW.length) newWays.push({ type: 'way', id: 9e12 + 15, tags: { ...baseW }, geometry: [Ag, ...wW] });
const removed = new Set([...eastC.ways, ...westC.ways]);
raw.elements = raw.elements.filter((e) => !removed.has(e));
let moved = 0;
for (const e of raw.elements) {
  if (e.type !== 'way' || !e.geometry || !e.tags?.highway) continue;
  e.geometry = e.geometry.map((g) => {
    if (!g) return g;
    const r = remap.get(gkey(g));
    if (r) moved++;
    return r ?? g;
  });
}
raw.elements.push(...newWays);
fs.writeFileSync(path.join(here, 'raw/amsterdam-merged.json'), JSON.stringify(raw));
console.log(
  `merged ${NAME}: ${removed.size} one-way pieces -> boulevard of ${centre.length} nodes ` +
    `(${A.map((v) => v.toFixed(0))} .. ${B.map((v) => v.toFixed(0))}), ${moved} shared nodes moved`
);
