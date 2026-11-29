// Barcelona post-process (run after `node tools/munich/build-map.mjs barcelona`):
//  - Eixample blocks get ochre / cream / sand facade colours and flat roof terraces (terrats),
//    building:parts inherit the colour of the block outline they stand in
//  - writes src/world/barcelona/eixampleFacades.ts: the street facades of the Eixample blocks
//    around the playable box (iron balconies), chamfered corners (xamfrans) flagged
// usage: node tools/barcelona/eixample.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const file = path.join(root, 'public/data/barcelona.json');
const d = JSON.parse(fs.readFileSync(file, 'utf8'));

// playable box of barcelonaConfig.ts plus a margin
const BOX = { minX: -590, maxX: 730, minZ: -550, maxZ: 470 };
const PALETTE = [
  '#e9d5a9', '#dfc391', '#efe3c6', '#dbbb8b', '#e7cfa1', '#f2e7d0', '#d2ad78', '#e5c99c',
  '#dcc6a2', '#ead9b8', '#d9b48a', '#e2bf94', '#d8a98d', '#eddcc0',
];

function hash(id) {
  let h = (id * 2654435761) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
function centroid(a) {
  let x = 0, z = 0;
  for (let i = 0; i < a.length; i += 2) { x += a[i]; z += a[i + 1]; }
  return [x / (a.length / 2), z / (a.length / 2)];
}
function area(a) {
  let s = 0;
  for (let i = 0, n = a.length; i < n; i += 2) { const j = (i + 2) % n; s += a[i] * a[j + 1] - a[j] * a[i + 1]; }
  return s / 2;
}
function inPoly(x, z, a) {
  let c = false;
  for (let i = 0, n = a.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = a[i], zi = a[i + 1], xj = a[j], zj = a[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

/** the Cerdà grid: north of Ronda de Sant Pere / Trafalgar and north-west of Passeig de Pujades */
function isEixample(x, z) {
  const northOfRonda = (x + 61) * -0.577 + (z + 6) * -0.817 > 0;
  const fortPienc = x + z < 470 && z < -60 && x > 60;
  return northOfRonda || fortPienc;
}

const outlines = d.buildings.filter((b) => !b.p);
const parts = d.buildings.filter((b) => b.p);
let coloured = 0;
const colourOf = new Map();
for (const b of outlines) {
  const [cx, cz] = centroid(b.o);
  if (!isEixample(cx, cz) || b.n || b.t || b.k === 'roof' || b.m === 'glass') continue;
  if (Math.abs(area(b.o)) > 9000) continue;
  if (!b.c) b.c = PALETTE[Math.floor(hash(b.i) * PALETTE.length)];
  if (!b.rs || b.rs === 'gabled' || b.rs === 'hipped') b.rs = 'flat';
  colourOf.set(b, b.c);
  coloured++;
}
// parts take the colour of their block outline (bbox prefilter)
const obb = outlines.filter((b) => colourOf.has(b)).map((b) => {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < b.o.length; i += 2) { x0 = Math.min(x0, b.o[i]); x1 = Math.max(x1, b.o[i]); z0 = Math.min(z0, b.o[i + 1]); z1 = Math.max(z1, b.o[i + 1]); }
  return { b, x0, x1, z0, z1 };
});
let partsColoured = 0;
for (const p of parts) {
  if (p.c && !p.mh) continue;
  const [cx, cz] = centroid(p.o);
  if (!isEixample(cx, cz) || p.t) continue;
  const host = obb.find((o) => cx >= o.x0 && cx <= o.x1 && cz >= o.z0 && cz <= o.z1 && inPoly(cx, cz, o.b.o));
  if (!host) continue;
  if (!p.c) p.c = host.b.c;
  if (!p.rs) p.rs = 'flat';
  partsColoured++;
}
fs.writeFileSync(file, JSON.stringify(d));

// ---- street facades for the iron balconies
const drive = d.roads.filter((r) => r.c <= 3);
const grid = new Map();
const CELL = 40;
drive.forEach((r, ri) => {
  for (let i = 0; i < r.p.length - 2; i += 2) {
    const x0 = Math.min(r.p[i], r.p[i + 2]), x1 = Math.max(r.p[i], r.p[i + 2]);
    const z0 = Math.min(r.p[i + 1], r.p[i + 3]), z1 = Math.max(r.p[i + 1], r.p[i + 3]);
    for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++)
      for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) {
        const k = gx + ',' + gz;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push([ri, i]);
      }
  }
});
/** distance from (x, z) to the nearest carriageway edge */
function kerbDist(x, z) {
  let best = Infinity;
  const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
  for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
    for (const [ri, i] of grid.get(gx + ox + ',' + (gz + oz)) || []) {
      const r = drive[ri];
      const ax = r.p[i], az = r.p[i + 1], dx = r.p[i + 2] - ax, dz = r.p[i + 3] - az;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
      best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z) - r.w / 2);
    }
  }
  return best;
}

// parts by the (unrendered) outline they model, for the real wall height behind a facade
const partsOf = new Map();
{
  const xs = outlines.filter((b) => b.x && colourOf.has(b)).map((b) => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < b.o.length; i += 2) { x0 = Math.min(x0, b.o[i]); x1 = Math.max(x1, b.o[i]); z0 = Math.min(z0, b.o[i + 1]); z1 = Math.max(z1, b.o[i + 1]); }
    partsOf.set(b, []);
    return { b, x0, x1, z0, z1 };
  });
  for (const p of parts) {
    const [cx, cz] = centroid(p.o);
    for (const o of xs) if (cx >= o.x0 && cx <= o.x1 && cz >= o.z0 && cz <= o.z1 && inPoly(cx, cz, o.b.o)) { partsOf.get(o.b).push(p); break; }
  }
}
/** height of the wall rising unbroken from the ground at (x, z) inside a part-modelled outline (0 = none) */
function wallHeight(b, x, z) {
  const here = partsOf.get(b).filter((p) => inPoly(x, z, p.o)).sort((p, q) => (p.mh || 0) - (q.mh || 0));
  let top = 0;
  for (const p of here) {
    if ((p.mh || 0) > top + 0.5) break;
    top = Math.max(top, p.h);
  }
  return top;
}

const segs = [];
const r1 = (v) => Math.round(v * 10) / 10;
for (const b of outlines) {
  if (!colourOf.has(b) || b.h < 11 || b.mh) continue;
  const [cx, cz] = centroid(b.o);
  if (cx < BOX.minX || cx > BOX.maxX || cz < BOX.minZ || cz > BOX.maxZ) continue;
  const sA = Math.sign(area(b.o)) || 1;
  const n = b.o.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    const x1 = b.o[i], z1 = b.o[i + 1], x2 = b.o[j], z2 = b.o[j + 1];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 5) continue;
    // outward normal (ring orientation from the signed area; +z = south)
    const ex = (x2 - x1) / len, ez = (z2 - z1) / len;
    const nx = ez * sA, nz = -ex * sA;
    const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
    // facade must face a street: kerb within ~9 m in front of it, and nothing of the block itself there
    const k = kerbDist(mx + nx * 2, mz + nz * 2);
    if (k > 15) continue;
    if (inPoly(mx + nx * 1.5, mz + nz * 1.5, b.o)) continue;
    // xamfrà: the Eixample grid runs at 45 degrees here, so the chamfered corners are axis aligned
    const ang = Math.abs(Math.atan2(ez, ex)) % (Math.PI / 2);
    const chamfer = (ang < 0.2 || ang > Math.PI / 2 - 0.2) && len > 8 && len < 26 ? 1 : 0;
    const style = Math.floor(hash(b.i) * 4);
    // stored so that the outward normal is (ez, -ex) of the stored direction
    const push = (ax, az, bx, bz, h, ch) => {
      if (sA > 0) segs.push(r1(ax), r1(az), r1(bx), r1(bz), r1(h), ch, style);
      else segs.push(r1(bx), r1(bz), r1(ax), r1(az), r1(h), ch, style);
    };
    if (!b.x) { push(x1, z1, x2, z2, b.h, chamfer); continue; }
    // the outline is not rendered (modelled by its building:parts, b.h is only its tallest part):
    // follow the height of the part that actually stands behind each stretch of the facade
    const steps = Math.max(1, Math.round(len / 2));
    let runStart = 0, runH = -1;
    const flush = (end) => {
      const l = ((end - runStart) / steps) * len;
      if (runH >= 11 && l >= 4) {
        const t0 = runStart / steps, t1 = end / steps;
        push(x1 + (x2 - x1) * t0, z1 + (z2 - z1) * t0, x1 + (x2 - x1) * t1, z1 + (z2 - z1) * t1, runH, chamfer && l > 8 ? 1 : 0);
      }
    };
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.5) / steps;
      const h = wallHeight(b, x1 + (x2 - x1) * t - nx * 1.2, z1 + (z2 - z1) * t - nz * 1.2);
      if (h !== runH) { if (s) flush(s); runStart = s; runH = h; }
    }
    flush(steps);
  }
}
const ts = `// generated by tools/barcelona/eixample.mjs from OpenStreetMap data (© OpenStreetMap contributors, ODbL) – do not edit
/** Eixample street facades (outward normal = (dz, -dx) of x1,z1 -> x2,z2): x1, z1, x2, z2, height, xamfrà (chamfered corner) flag, style (0-3), repeated */
export const EIXAMPLE_FACADES: number[] = ${JSON.stringify(segs)};
`;
fs.writeFileSync(path.join(root, 'src/world/barcelona/eixampleFacades.ts'), ts);
console.log('eixample blocks coloured', coloured, 'parts', partsColoured, '| facades', segs.length / 7, 'chamfers', segs.filter((v, i) => i % 7 === 5 && v).length);
