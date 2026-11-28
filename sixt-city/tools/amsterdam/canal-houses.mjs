// Finds the narrow canal houses and the canal bridges in public/data/amsterdam.json and writes
// src/world/amsterdam/amsterdamGen.ts (facade edge + wall top for the bespoke white gables, bridge
// centre lines for the humpback decks). Run after `node tools/munich/build-map.mjs amsterdam`.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'public/data/amsterdam.json'), 'utf8'));
// keep in sync with AMSTERDAM_CONFIG.play
const PLAY = { minX: -560, maxX: 420, minZ: -620, maxZ: 520 };
const inPlay = (x, z, m = 0) => x > PLAY.minX - m && x < PLAY.maxX + m && z > PLAY.minZ - m && z < PLAY.maxZ + m;
// Stadhouderskade / Singelgracht line: everything north of it is the 17th century canal ring
const NORTH = { x: 0.6391, z: -0.7726 };

function area(a) {
  let s = 0;
  for (let i = 0, n = a.length; i < n; i += 2) {
    const j = (i + 2) % n;
    s += a[i] * a[j + 1] - a[j] * a[i + 1];
  }
  return s / 2;
}
function perimeter(a) {
  let s = 0;
  for (let i = 0, n = a.length; i < n; i += 2) {
    const j = (i + 2) % n;
    s += Math.hypot(a[j] - a[i], a[j + 1] - a[i + 1]);
  }
  return s;
}
function inPoly(x, z, a) {
  let c = false;
  for (let i = 0, n = a.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = a[i], zi = a[i + 1], xj = a[j], zj = a[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
function hash(id) {
  let h = (id * 2654435761) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
const segDist = (x, z, ax, az, bx, bz) => {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
  return Math.hypot(ax + dx * t - x, az + dz * t - z);
};

// spatial grids
const CELL = 25;
const grid = new Map();
const put = (g, x, z, v) => {
  const k = Math.floor(x / CELL) * 100003 + Math.floor(z / CELL);
  let l = g.get(k);
  if (!l) g.set(k, (l = []));
  l.push(v);
};
const near = (g, x, z) => {
  const out = [];
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const l = g.get((cx + i) * 100003 + cz + j);
    if (l) out.push(...l);
  }
  return out;
};
const roadGrid = new Map();
for (const r of data.roads) {
  if (r.c > 3) continue;
  for (let i = 0; i + 3 < r.p.length; i += 2) put(roadGrid, (r.p[i] + r.p[i + 2]) / 2, (r.p[i + 1] + r.p[i + 3]) / 2, { r, i });
}
const roadDist = (x, z) => {
  let best = Infinity;
  for (const { r, i } of near(roadGrid, x, z)) {
    const d = segDist(x, z, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]) - r.w / 2;
    if (d < best) best = d;
  }
  return best;
};
const waterGrid = new Map();
for (const w of data.water) {
  for (const ring of [w.o, ...(w.hs || [])]) {
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length;
      put(waterGrid, (ring[i] + ring[j]) / 2, (ring[i + 1] + ring[j + 1]) / 2, [ring[i], ring[i + 1], ring[j], ring[j + 1]]);
    }
  }
}
const waterDist = (x, z) => {
  let best = Infinity;
  for (const s of near(waterGrid, x, z)) best = Math.min(best, segDist(x, z, s[0], s[1], s[2], s[3]));
  return best;
};
const bGrid = new Map();
for (const b of data.buildings) {
  if (b.p || b.x) continue;
  let cx = 0, cz = 0;
  for (let i = 0; i < b.o.length; i += 2) { cx += b.o[i]; cz += b.o[i + 1]; }
  put(bGrid, cx / (b.o.length / 2), cz / (b.o.length / 2), b);
}
const insideOther = (x, z, self) => near(bGrid, x, z).some((b) => b !== self && inPoly(x, z, b.o));

const houses = [];
for (const b of data.buildings) {
  if (b.p || b.x || b.mh || b.t || b.n || b.k) continue;
  const ring = b.o;
  const a = Math.abs(area(ring));
  if (a < 22 || a > 480 || b.h < 9 || b.h > 26) continue;
  let cx = 0, cz = 0;
  for (let i = 0; i < ring.length; i += 2) { cx += ring[i]; cz += ring[i + 1]; }
  cx /= ring.length / 2;
  cz /= ring.length / 2;
  if (!inPlay(cx, cz, -8)) continue;
  const canalRing = cx * NORTH.x + cz * NORTH.z > 92;
  if (!canalRing && waterDist(cx, cz) > 34) continue;
  const sA = Math.sign(area(ring)) || 1;
  let best = null;
  for (let i = 0, n = ring.length; i < n; i += 2) {
    const j = (i + 2) % n;
    const ex = ring[j] - ring[i], ez = ring[j + 1] - ring[i + 1];
    const len = Math.hypot(ex, ez);
    if (len < 3.4 || len > 12.5) continue;
    // outward normal (ring winding sA)
    const nx = (sA > 0 ? ez : -ez) / len;
    const nz = (sA > 0 ? -ex : ex) / len;
    const mx = (ring[i] + ring[j]) / 2, mz = (ring[i + 1] + ring[j + 1]) / 2;
    if (!inPoly(mx - nx * 0.6, mz - nz * 0.6, ring)) continue;
    if (insideOther(mx + nx * 1.5, mz + nz * 1.5, b)) continue;
    const d = roadDist(mx + nx * 0.5, mz + nz * 0.5);
    if (d > 12) continue;
    if (!best || d < best.d) best = { d, mx, mz, nx, nz, len };
  }
  if (!best) continue;
  // the builder's pitched roof: wall top = height - roof height
  const inR = (2 * a) / (perimeter(ring) || 1);
  const rh = Math.min(b.rh ?? 3.4, b.h * 0.4, inR * 0.55);
  const top = rh < 0.6 ? b.h : b.h - rh;
  const style = Math.floor(hash(b.i + 31) * 4);
  houses.push(b.i, +best.mx.toFixed(2), +best.mz.toFixed(2), +best.nx.toFixed(3), +best.nz.toFixed(3), +best.len.toFixed(2), +top.toFixed(2), style);
}

const bridges = [];
for (const r of data.roads) {
  if (!r.b || r.c > 3) continue;
  let len = 0;
  for (let i = 2; i < r.p.length; i += 2) len += Math.hypot(r.p[i] - r.p[i - 2], r.p[i + 1] - r.p[i - 1]);
  if (len < 6 || len > 70) continue;
  const mx = (r.p[0] + r.p[r.p.length - 2]) / 2, mz = (r.p[1] + r.p[r.p.length - 1]) / 2;
  if (!inPlay(mx, mz, -5)) continue;
  bridges.push({ p: r.p.map((v) => +v.toFixed(1)), w: r.w, c: r.c, n: r.n ?? '' });
}

const out = `// generated by tools/amsterdam/canal-houses.mjs from public/data/amsterdam.json - do not edit
/* eslint-disable */

/** stride of CANAL_HOUSES: OSM id, facade centre x, z, outward normal x, z, facade width, wall top, gable style */
export const CANAL_HOUSE_STRIDE = 8;
export const CANAL_HOUSES: number[] = ${JSON.stringify(houses)};

/** canal bridges: centre line, carriageway width, road class, street name */
export const CANAL_BRIDGES: Array<{ p: number[]; w: number; c: number; n: string }> = ${JSON.stringify(bridges)};
`;
fs.writeFileSync(path.join(root, 'src/world/amsterdam/amsterdamGen.ts'), out);
console.log('canal houses', houses.length / 8, 'bridges', bridges.length, 'KB', (out.length / 1024).toFixed(0));
