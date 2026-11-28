// New York post-processing for tools/munich/build-map.mjs (called for `newyork` only):
// flat Manhattan roofs, brownstone / brick / cast-iron / limestone facade colours by height,
// and the rooftop water towers + street fire escapes written to src/world/newyork/nycRooftops.ts.
import fs from 'fs';
import path from 'path';

function hash(id) {
  let h = (id * 2654435761) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
function area(a) {
  let s = 0;
  for (let i = 0, n = a.length; i < n; i += 2) {
    const j = (i + 2) % n;
    s += a[i] * a[j + 1] - a[j] * a[i + 1];
  }
  return s / 2;
}
function centroid(a) {
  let x = 0, z = 0;
  for (let i = 0; i < a.length; i += 2) { x += a[i]; z += a[i + 1]; }
  return [x / (a.length / 2), z / (a.length / 2)];
}
function inPoly(x, z, a) {
  let c = false;
  for (let i = 0, n = a.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = a[i], zi = a[i + 1], xj = a[j], zj = a[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

const BROWNSTONE = ['#6f4a3a', '#7a5241', '#82573f', '#6a4636', '#8b5e47'];
const BRICK = ['#8e4b3b', '#9a5641', '#a0624a', '#7f4536', '#93503c', '#a86b4f'];
const CAST_IRON = ['#d9d3c4', '#cfc7b4', '#e2dccd', '#c4bba6', '#d6cdb6', '#bfb9ad'];
const LIMESTONE = ['#cbc3b2', '#bdb5a5', '#d4ccba', '#a9a59d', '#b8b2a7'];
const MODERN = ['#8e9aa3', '#9ea8ae', '#7d8890', '#b0b5b8'];

/**
 * @param out map data (buildings, roads in game metres)
 * @param play playable box { minX, maxX, minZ, maxZ } (props only there, plus a margin)
 * @param root repo root of the app (sixt-city/)
 */
export function styleNewYork(out, play, root) {
  const inPlay = (x, z, m = 0) => x > play.minX - m && x < play.maxX + m && z > play.minZ - m && z < play.maxZ + m;
  // Fifth Avenue: one wide one-way avenue all the way down to Washington Square (OSM tags the last
  // blocks below 8th Street as residential); ~15 m between the kerbs like the real avenue
  for (const r of out.roads) {
    if (r.n !== '5th Avenue' || r.c > 2) continue;
    r.n = 'Fifth Avenue';
    r.c = 2;
    r.w = Math.max(r.w, r.p.some((v, i) => i % 2 === 1 && v < -130) ? 15 : 12);
  }
  // backdrop beyond the playable box: drop tiny sheds, cap the towers (Manhattan is tall and dense;
  // keeps draw calls / triangles near Munich's)
  const before = out.buildings.length;
  out.buildings = out.buildings.filter((b) => {
    const [cx, cz] = centroid(b.o);
    if (inPlay(cx, cz, 40)) return true;
    if (b.n) return true;
    if (Math.abs(area(b.o)) < 90 && b.h < 25) return false;
    if (b.p && b.mh && b.mh > 40) return false;
    b.h = Math.min(b.h, 72);
    if (b.mh) b.mh = Math.min(b.mh, b.h - 1);
    return true;
  });
  console.log(`newyork: backdrop trimmed ${before - out.buildings.length} buildings`);
  let coloured = 0;
  for (const b of out.buildings) {
    // Manhattan: flat roofs unless OSM says otherwise
    if (!b.rs) b.rs = 'flat';
    if (b.c || b.t) continue;
    const r = hash(b.i);
    const h = b.h;
    let pal;
    if (b.m === 'brick') pal = h < 20 ? BRICK : BRICK;
    else if (b.m === 'glass') pal = MODERN;
    else if (h < 17) pal = r < 0.55 ? BROWNSTONE : BRICK;
    else if (h < 34) pal = r < 0.45 ? CAST_IRON : r < 0.8 ? BRICK : LIMESTONE;
    else if (h < 70) pal = r < 0.55 ? LIMESTONE : r < 0.8 ? CAST_IRON : MODERN;
    else pal = r < 0.5 ? MODERN : LIMESTONE;
    b.c = pal[Math.floor(hash(b.i + 31) * pal.length)];
    if (pal === BRICK || pal === BROWNSTONE) b.m = 'brick';
    coloured++;
  }

  // road segments for the "facing a street" test
  const segs = [];
  for (const r of out.roads) {
    if (r.c > 2) continue;
    for (let i = 0; i < r.p.length - 2; i += 2) segs.push([r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], r.w]);
  }
  const cell = 40;
  const grid = new Map();
  segs.forEach((s, k) => {
    const x0 = Math.floor(Math.min(s[0], s[2]) / cell), x1 = Math.floor(Math.max(s[0], s[2]) / cell);
    const z0 = Math.floor(Math.min(s[1], s[3]) / cell), z1 = Math.floor(Math.max(s[1], s[3]) / cell);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const key = x + ',' + z;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(k);
    }
  });
  const roadDist = (x, z) => {
    let best = Infinity;
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const k of grid.get(cx + dx + ',' + (cz + dz)) || []) {
        const [ax, az, bx, bz, w] = segs[k];
        const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2)) : 0;
        const d = Math.hypot(ax + ex * t - x, az + ez * t - z) - w / 2;
        if (d < best) best = d;
      }
    }
    return best;
  };

  const fire = [];
  const towers = [];
  const solid = out.buildings.filter((b) => !b.p && !b.x);
  for (const b of solid) {
    const [cx, cz] = centroid(b.o);
    if (!inPlay(cx, cz, 60)) continue;
    const a = Math.abs(area(b.o));
    const r = hash(b.i + 101);
    // water tanks on 6-20 storey roofs
    if (b.h > 20 && b.h < 75 && a > 250 && a < 4000 && r < 0.3 && b.rs === 'flat' && inPoly(cx, cz, b.o)) {
      // keep the tank off the street edge: move a bit towards the inner side
      let ox = 0, oz = 0;
      for (let i = 0; i < b.o.length; i += 2) {
        ox += b.o[i] - cx; oz += b.o[i + 1] - cz;
      }
      const s = a > 1500 ? 1.25 : 1;
      if (inPoly(cx, cz, b.o)) towers.push(+cx.toFixed(1), +cz.toFixed(1), +b.h.toFixed(1), s);
    }
    // fire escapes on 4-8 storey walk-ups (brick / brownstone / cast iron), on the street facade
    if (b.h < 13 || b.h > 32 || b.mh || hash(b.i + 7) > 0.55) continue;
    const ccw = area(b.o) > 0;
    let best = null;
    for (let i = 0, n = b.o.length; i < n; i += 2) {
      const j = (i + 2) % n;
      const ax = b.o[i], az = b.o[i + 1], bx = b.o[j], bz = b.o[j + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 6) continue;
      // outward normal (x right, z down: ring orientation decides the sign)
      let nx = (bz - az) / len, nz = -(bx - ax) / len;
      if (ccw) { nx = -nx; nz = -nz; }
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      const d = roadDist(mx + nx * 2, mz + nz * 2);
      if (d > 9) continue;
      // the outward side must not be inside the building
      if (inPoly(mx + nx * 0.5, mz + nz * 0.5, b.o)) { nx = -nx; nz = -nz; }
      if (inPoly(mx + nx * 0.5, mz + nz * 0.5, b.o)) continue;
      if (!best || len > best.len) best = { mx, mz, nx, nz, len };
    }
    if (!best) continue;
    const floors = Math.max(2, Math.min(7, Math.floor((b.h - 5) / 3.15)));
    const w = Math.min(5.5, Math.max(3, best.len * 0.45));
    fire.push(+best.mx.toFixed(1), +best.mz.toFixed(1), +best.nx.toFixed(3), +best.nz.toFixed(3), +w.toFixed(1), floors);
  }
  // cap the counts (draw calls are merged, but keep the vertex count sane)
  const FMAX = 260 * 6;
  const TMAX = 90 * 4;
  // nearest to the heart of the map (lower Fifth Avenue / the Village) first
  const byCentre = (arr, k) => {
    const rows = [];
    for (let i = 0; i < arr.length; i += k) rows.push(arr.slice(i, i + k));
    rows.sort((a, b) => Math.hypot(a[0] - 120, a[1] + 300) - Math.hypot(b[0] - 120, b[1] + 300));
    return rows.flat();
  };
  const fireOut = byCentre(fire, 6).slice(0, FMAX);
  const towersOut = byCentre(towers, 4).slice(0, TMAX);
  const file = path.join(root, 'src/world/newyork/nycRooftops.ts');
  const fmt = (arr, k) => {
    const lines = [];
    for (let i = 0; i < arr.length; i += k) lines.push('  ' + arr.slice(i, i + k).join(', ') + ',');
    return lines.join('\n');
  };
  fs.writeFileSync(
    file,
    `// generated by tools/newyork/style.mjs (node tools/munich/build-map.mjs newyork)\n` +
      `/** fire escapes: x, z (facade midpoint), nx, nz (outward normal), width, floors */\n` +
      `export const NYC_FIRE_ESCAPES: number[] = [\n${fmt(fireOut, 6)}\n];\n` +
      `/** rooftop water tanks: x, z, roof height, scale */\n` +
      `export const NYC_WATER_TOWERS: number[] = [\n${fmt(towersOut, 4)}\n];\n`
  );
  console.log(`newyork: ${coloured} facades coloured, ${fireOut.length / 6} fire escapes, ${towersOut.length / 4} water towers`);
}
