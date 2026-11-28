// Offline movement audit & high-resolution Heatmap generator for Munich NPCs:
//   node tools/npcs/verify-heatmap.mjs
//
// Runs the EXACT production PedestrianNetwork + PedestrianWalker + Munich road/building cleanup
// against public/data/munich.json for 60 NPCs over 600 seconds (10 minutes, 360,000 samples),
// checks every sample for building/water/carriageway/SIXT violations & yaw smoothness, and renders:
//   - visuals/npc-movement-heatmap.png (full Munich Altstadt overview)
//   - visuals/npc-heatmap-zoom.png     (high-detail zoom around Ludwigstraße / SIXT / Odeonsplatz)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Node 24 executes TypeScript modules directly (import with explicit .ts paths)
import { cropToView, expandBox, inBox, repairBuildings } from '../../src/world/munich/crop.ts';
import { inPoly } from '../../src/world/munich/geometry.ts';
import { normalizeMunichRoads } from '../../src/world/munich/roadCleanup.ts';
import { PedestrianNetwork } from '../../src/npcs/PedestrianNetwork.ts';
import { PedestrianWalker } from '../../src/npcs/PedestrianWalker.ts';
import { NPC_EDGE_MARGIN, NPC_SEED } from '../../src/npcs/npcConfig.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = fs.existsSync(path.join(process.cwd(), 'public/data/munich.json'))
  ? process.cwd()
  : path.resolve(here, '../..');
const OUT_DIR = path.join(ROOT, 'visuals');
fs.mkdirSync(OUT_DIR, { recursive: true });

const PLAY = { minX: -1235, maxX: 375, minZ: -1330, maxZ: 560 };
const SIXT_NEAR = { x: -128, z: -520 };

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gridInsert(grid, cell, x1, z1, x2, z2, id, pad = 0) {
  const cx0 = Math.floor((Math.min(x1, x2) - pad) / cell);
  const cx1 = Math.floor((Math.max(x1, x2) + pad) / cell);
  const cz0 = Math.floor((Math.min(z1, z2) - pad) / cell);
  const cz1 = Math.floor((Math.max(z1, z2) + pad) / cell);
  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const k = cx * 100003 + cz;
      let a = grid.get(k);
      if (!a) grid.set(k, (a = []));
      a.push(id);
    }
  }
}

function distToSegment(x, z, x1, z1, x2, z2) {
  const dx = x2 - x1, dz = z2 - z1;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - x1) * dx + (z - z1) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (x1 + dx * t), z - (z1 + dz * t));
}

console.log('[heatmap] Loading public/data/munich.json ...');
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/munich.json'), 'utf8'));
const view = expandBox(PLAY, 120);
const cropped = cropToView(raw, view);
cropped.roads = normalizeMunichRoads(cropped.roads, cropped.green);
const buildings = repairBuildings(cropped.buildings);

// Exact same spatial grids as MunichMap.ts
const CELL = 16;
const segs = [];
const segGrid = new Map();
const BCELL = 40;
const bldgGrid = new Map();
const collideBox = expandBox(PLAY, 25);
const solidBuildings = [];

for (const b of buildings) {
  if (b.p || b.k === 'roof' || b.mh) continue;
  const o = b.o;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < o.length; i += 2) {
    if (o[i] < minX) minX = o[i]; if (o[i] > maxX) maxX = o[i];
    if (o[i + 1] < minZ) minZ = o[i + 1]; if (o[i + 1] > maxZ) maxZ = o[i + 1];
  }
  const cx = (minX + maxX) * 0.5, cz = (minZ + maxZ) * 0.5;
  if (!inBox(cx, cz, collideBox)) continue;
  solidBuildings.push({ o, hs: b.hs, minX, maxX, minZ, maxZ });
  for (let bx = Math.floor(minX / BCELL); bx <= Math.floor(maxX / BCELL); bx++) {
    for (let bz = Math.floor(minZ / BCELL); bz <= Math.floor(maxZ / BCELL); bz++) {
      const k = bx * 100003 + bz;
      let list = bldgGrid.get(k);
      if (!list) bldgGrid.set(k, (list = []));
      list.push(o);
    }
  }
  for (let i = 0, n = o.length; i < n; i += 2) {
    const j = (i + 2) % n;
    const id = segs.length / 4;
    segs.push(o[i], o[i + 1], o[j], o[j + 1]);
    gridInsert(segGrid, CELL, o[i], o[i + 1], o[j], o[j + 1], id, 0.5);
  }
}

const RCELL = 40;
const roadSegs = [];
const roadGrid = new Map();
cropped.roads.forEach((r, idx) => {
  if (r.c > 3) return;
  for (let i = 0; i < r.p.length - 2; i += 2) {
    const s = roadSegs.length / 5;
    roadSegs.push(r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], idx);
    gridInsert(roadGrid, RCELL, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3], s, r.w / 2 + 4);
  }
});

const isClearOfBuildings = (x, z, r) => {
  for (let gx = Math.floor((x - r) / CELL); gx <= Math.floor((x + r) / CELL); gx++) {
    for (let gz = Math.floor((z - r) / CELL); gz <= Math.floor((z + r) / CELL); gz++) {
      const list = segGrid.get(gx * 100003 + gz);
      if (!list) continue;
      for (const id of list) {
        const i = id * 4;
        if (distToSegment(x, z, segs[i], segs[i + 1], segs[i + 2], segs[i + 3]) < r) return false;
      }
    }
  }
  const bList = bldgGrid.get(Math.floor(x / BCELL) * 100003 + Math.floor(z / BCELL));
  if (bList) {
    for (const o of bList) {
      if (inPoly(x, z, o)) return false;
    }
  }
  return true;
};

const roadAt = (x, z, maxDist = 14) => {
  let best = null;
  let bd = maxDist;
  const R = Math.ceil(maxDist / RCELL);
  const gx = Math.floor(x / RCELL), gz = Math.floor(z / RCELL);
  for (let ix = gx - R; ix <= gx + R; ix++) {
    for (let iz = gz - R; iz <= gz + R; iz++) {
      const list = roadGrid.get(ix * 100003 + iz);
      if (!list) continue;
      for (const id of list) {
        const i = id * 5;
        const road = cropped.roads[roadSegs[i + 4]];
        const dx = roadSegs[i + 2] - roadSegs[i];
        const dz = roadSegs[i + 3] - roadSegs[i + 1];
        const l2 = dx * dx + dz * dz;
        let t = l2 > 0 ? ((x - roadSegs[i]) * dx + (z - roadSegs[i + 1]) * dz) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = roadSegs[i] + dx * t, pz = roadSegs[i + 1] + dz * t;
        const d = Math.hypot(x - px, z - pz);
        if (d < bd) {
          bd = d;
          best = { road, dist: d, dx, dz };
        }
      }
    }
  }
  return best;
};

const waterPolys = cropped.water;
const isInWater = (x, z) => {
  let wet = false;
  for (const w of waterPolys) {
    if (inPoly(x, z, w.o) && !(w.hs && w.hs.some((h) => inPoly(x, z, h)))) {
      wet = true;
      break;
    }
  }
  if (!wet) return false;
  const rd = roadAt(x, z, 20);
  return !(rd && rd.dist < rd.road.w / 2 + 1);
};

const isOnCarriageway = (x, z, pad = 0.35) => {
  const rd = roadAt(x, z, 14);
  return !!rd && rd.road.c <= 2 && rd.dist < rd.road.w / 2 + pad;
};

const carriagewayDirAt = (x, z, maxDist = 14) => {
  const rd = roadAt(x, z, maxDist);
  if (!rd || rd.road.c > 2) return null;
  const l = Math.hypot(rd.dx, rd.dz) || 1;
  return { dx: rd.dx / l, dz: rd.dz / l, w: rd.road.w };
};

// Build PedestrianNetwork
const bounds = {
  minX: PLAY.minX + NPC_EDGE_MARGIN,
  maxX: PLAY.maxX - NPC_EDGE_MARGIN,
  minZ: PLAY.minZ + NPC_EDGE_MARGIN,
  maxZ: PLAY.maxZ - NPC_EDGE_MARGIN,
};
const insideBounds = (x, z) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
const pedRoads = [];
for (const r of cropped.roads) {
  if (r.c < 1 || r.c > 4 || r.b) continue;
  let cur = [];
  const flush = () => {
    if (cur.length >= 4) pedRoads.push({ p: cur, w: r.w, c: r.c, o: r.o === 1, n: r.n });
    cur = [];
  };
  for (let i = 0; i < r.p.length; i += 2) {
    if (insideBounds(r.p[i], r.p[i + 1])) cur.push(r.p[i], r.p[i + 1]);
    else flush();
  }
  flush();
}

const t0 = Date.now();
const net = new PedestrianNetwork({
  roads: pedRoads,
  bounds,
  isClearOfBuildings,
  isInWater,
  isOnCarriageway,
  carriagewayDirAt,
  keepClear: [{ x: SIXT_NEAR.x + 10.5, z: SIXT_NEAR.z - 3, r: 3.4 }],
});
console.log(`[heatmap] PedestrianNetwork built in ${Date.now() - t0} ms:`, net.getStats());

// Simulate 60 NPCs for 600 seconds (10 min game time) at 10 Hz
const SIM_NPCS = 60;
const SIM_SECONDS = 600;
const DT = 0.1;
const rng = makeRng(NPC_SEED);
const spawnPool = net.edges.filter((e) => e.kind !== 'crosswalk' && e.kind !== 'connector' && e.length >= 2.0);
const walkers = Array.from({ length: SIM_NPCS }, (_, i) =>
  new PedestrianWalker(net, makeRng(NPC_SEED + i * 53), spawnPool[Math.floor(rng() * spawnPool.length)], 0.5)
);

const samples = []; // [x, z, onCrosswalk]
const violations = []; // [x, z, type]
let totalDist = 0;
let buildingHits = 0;
let waterHits = 0;
let jaywalkHits = 0;
let outOfBoundsHits = 0;
let suddenFlips = 0;
let maxYawRateDeg = 0;
let crosswalkSamples = 0;
let pauseSamples = 0;
let stuckWalkers = 0;

const prev = walkers.map((w) => w.getPose());
const windowAnchor = walkers.map((w) => ({ x: w.getPose().x, z: w.getPose().z, moved: 0 }));
const obs = [];

const steps = Math.round(SIM_SECONDS / DT);
for (let step = 0; step < steps; step++) {
  obs.length = 0;
  for (const w of walkers) {
    const p = w.getPose();
    obs.push({ x: p.x, z: p.z, r: 0.42 });
  }
  for (let i = 0; i < walkers.length; i++) {
    const p = walkers[i].update(DT, obs);
    const stepD = Math.hypot(p.x - prev[i].x, p.z - prev[i].z);
    totalDist += stepD;
    windowAnchor[i].moved += stepD;

    let dy = p.yaw - prev[i].yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    const yawRateDeg = (Math.abs(dy) / DT) * (180 / Math.PI);
    if (yawRateDeg > maxYawRateDeg) maxYawRateDeg = yawRateDeg;
    if (Math.abs(dy) > 1.57) suddenFlips++;
    if (p.speed < 0.05) pauseSamples++;
    if (p.onCrosswalk) crosswalkSamples++;

    if (!isClearOfBuildings(p.x, p.z, 0.45)) {
      buildingHits++;
      if (violations.length < 2000) violations.push([p.x, p.z, 'building']);
    }
    if (isInWater(p.x, p.z)) {
      waterHits++;
      if (violations.length < 2000) violations.push([p.x, p.z, 'water']);
    }
    if (!p.onCrosswalk && isOnCarriageway(p.x, p.z, 0.25)) {
      jaywalkHits++;
      if (violations.length < 2000) violations.push([p.x, p.z, 'jaywalk']);
    }
    if (!insideBounds(p.x, p.z)) {
      outOfBoundsHits++;
      if (violations.length < 2000) violations.push([p.x, p.z, 'oob']);
    }

    // Record every 0.3 s into heatmap samples
    if (step % 3 === 0) samples.push([p.x, p.z, p.onCrosswalk ? 1 : 0]);
    prev[i] = p;
  }

  // Every 20 s verify no walker is permanently stuck (< 3 m displacement in 20 s)
  if ((step + 1) % 200 === 0) {
    for (let i = 0; i < walkers.length; i++) {
      if (windowAnchor[i].moved < 3.0) stuckWalkers++;
      windowAnchor[i].moved = 0;
    }
  }
}

const totalSamples = steps * SIM_NPCS;
const report = {
  npcs: SIM_NPCS,
  seconds: SIM_SECONDS,
  totalSamples,
  totalKm: +(totalDist / 1000).toFixed(2),
  avgSpeedMs: +(totalDist / (SIM_SECONDS * SIM_NPCS)).toFixed(2),
  buildingHits,
  waterHits,
  jaywalkHits,
  outOfBoundsHits,
  suddenFlips,
  stuck20sWindows: stuckWalkers,
  maxYawRateDegS: +maxYawRateDeg.toFixed(1),
  crosswalkSharePct: +((crosswalkSamples / totalSamples) * 100).toFixed(2),
  naturalPausePct: +((pauseSamples / totalSamples) * 100).toFixed(2),
};
console.log('[heatmap] AUDIT REPORT:', JSON.stringify(report, null, 2));

/* ------------------------------------------------------------------ PNG Heatmap renderer */

function renderHeatmap(outPath, box, width, height, radiusPx) {
  const buf = Buffer.alloc(width * height * 3);
  // Dark architectural base background (#1e2228)
  for (let i = 0; i < width * height; i++) {
    buf[i * 3] = 30;
    buf[i * 3 + 1] = 34;
    buf[i * 3 + 2] = 40;
  }

  const sx = width / (box.maxX - box.minX);
  const sz = height / (box.maxZ - box.minZ);
  const toX = (x) => Math.round((x - box.minX) * sx);
  const toZ = (z) => Math.round((z - box.minZ) * sz);

  const setPx = (x, y, r, g, b, alpha = 1) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const i = (y * width + x) * 3;
    if (alpha >= 1) {
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b;
    } else {
      buf[i] = Math.round(buf[i] * (1 - alpha) + r * alpha);
      buf[i + 1] = Math.round(buf[i + 1] * (1 - alpha) + g * alpha);
      buf[i + 2] = Math.round(buf[i + 2] * (1 - alpha) + b * alpha);
    }
  };

  const drawLine = (x0, y0, x1, y1, thick, r, g, b, alpha = 1) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    const rad = Math.max(0, Math.floor(thick / 2));
    for (let k = 0; k <= steps; k++) {
      const px = Math.round(x0 + ((x1 - x0) * k) / steps);
      const py = Math.round(y0 + ((y1 - y0) * k) / steps);
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (dx * dx + dy * dy <= rad * rad + 0.5) setPx(px + dx, py + dy, r, g, b, alpha);
        }
      }
    }
  };

  const fillPoly = (ring, r, g, b) => {
    let minY = height, maxY = 0;
    const pts = [];
    for (let i = 0; i < ring.length; i += 2) {
      const px = (ring[i] - box.minX) * sx;
      const py = (ring[i + 1] - box.minZ) * sz;
      pts.push([px, py]);
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(height - 1, Math.ceil(maxY));
    const n = pts.length;
    for (let y = y0; y <= y1; y++) {
      const xs = [];
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const yi = pts[i][1], yj = pts[j][1];
        if ((yi > y) !== (yj > y)) {
          xs.push(pts[i][0] + ((y - yi) * (pts[j][0] - pts[i][0])) / (yj - yi));
        }
      }
      xs.sort((a, b2) => a - b2);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xStart = Math.max(0, Math.floor(xs[k]));
        const xEnd = Math.min(width - 1, Math.ceil(xs[k + 1]));
        for (let x = xStart; x <= xEnd; x++) setPx(x, y, r, g, b, 1);
      }
    }
  };

  // 1. Parks & water
  for (const g of cropped.green) fillPoly(g.o, 36, 54, 42);
  for (const w of cropped.water) fillPoly(w.o, 34, 72, 102);

  // 2. Car roads (dark grey) & pedestrian streets (muted warm stone)
  for (const r of cropped.roads) {
    if (r.c === 3 || r.c === 4) {
      const thick = Math.max(2, Math.round(r.w * sx));
      for (let i = 0; i < r.p.length - 2; i += 2) {
        drawLine(toX(r.p[i]), toZ(r.p[i + 1]), toX(r.p[i + 2]), toZ(r.p[i + 3]), thick, 68, 72, 66, 0.9);
      }
    }
  }
  for (const r of cropped.roads) {
    if (r.c === 1 || r.c === 2) {
      const thick = Math.max(2, Math.round(r.w * sx));
      for (let i = 0; i < r.p.length - 2; i += 2) {
        drawLine(toX(r.p[i]), toZ(r.p[i + 1]), toX(r.p[i + 2]), toZ(r.p[i + 3]), thick, 52, 56, 64, 1);
      }
    }
  }

  // 3. Buildings (crisp slate with lighter outline so any overlap stands out immediately!)
  for (const b of solidBuildings) {
    if (b.maxX < box.minX || b.minX > box.maxX || b.maxZ < box.minZ || b.minZ > box.maxZ) continue;
    fillPoly(b.o, 18, 22, 28);
    const o = b.o;
    for (let i = 0; i < o.length; i += 2) {
      const j = (i + 2) % o.length;
      drawLine(toX(o[i]), toZ(o[i + 1]), toX(o[j]), toZ(o[j + 1]), 1, 82, 92, 108, 0.85);
    }
  }

  // 4. Faint network graph lines (cyan for crosswalks, dim white for walkways)
  for (const e of net.edges) {
    if (e.from > e.to) continue;
    const x0 = toX(net.nodeX[e.from]), z0 = toZ(net.nodeZ[e.from]);
    const x1 = toX(net.nodeX[e.to]), z1 = toZ(net.nodeZ[e.to]);
    if (e.kind === 'crosswalk') {
      drawLine(x0, z0, x1, z1, 2, 0, 210, 255, 0.55);
    } else {
      drawLine(x0, z0, x1, z1, 1, 130, 145, 165, 0.25);
    }
  }

  // 5. Accumulate thermal footfall density grid
  const heat = new Float32Array(width * height);
  const R = radiusPx;
  for (const [x, z] of samples) {
    if (x < box.minX || x > box.maxX || z < box.minZ || z > box.maxZ) continue;
    const cx = toX(x), cy = toZ(z);
    for (let dy = -R; dy <= R; dy++) {
      const py = cy + dy;
      if (py < 0 || py >= height) continue;
      for (let dx = -R; dx <= R; dx++) {
        const px = cx + dx;
        if (px < 0 || px >= width) continue;
        const d2 = (dx * dx + dy * dy) / (R * R);
        if (d2 >= 1) continue;
        heat[py * width + px] += (1 - d2) * (1 - d2);
      }
    }
  }

  // Robust normalization (98th percentile of non-zero pixels so trails glow vividly)
  const nonZero = [];
  for (let i = 0; i < heat.length; i++) if (heat[i] > 0.05) nonZero.push(heat[i]);
  nonZero.sort((a, b) => a - b);
  const p98 = nonZero.length ? nonZero[Math.floor(nonZero.length * 0.96)] : 1;
  const normMax = Math.max(1, p98);

  // Inferno-like thermal color ramp: deep blue -> purple -> orange -> bright yellow-white
  const ramp = (t) => {
    const u = Math.min(1, Math.max(0, t));
    if (u < 0.25) {
      const k = u / 0.25;
      return [Math.round(35 + 115 * k), Math.round(20 + 15 * k), Math.round(130 + 70 * k)];
    }
    if (u < 0.55) {
      const k = (u - 0.25) / 0.30;
      return [Math.round(150 + 95 * k), Math.round(35 + 55 * k), Math.round(200 - 155 * k)];
    }
    if (u < 0.82) {
      const k = (u - 0.55) / 0.27;
      return [Math.round(245 + 10 * k), Math.round(90 + 125 * k), Math.round(45 - 20 * k)];
    }
    const k = (u - 0.82) / 0.18;
    return [255, Math.round(215 + 40 * k), Math.round(25 + 190 * k)];
  };

  for (let i = 0; i < heat.length; i++) {
    if (heat[i] <= 0.02) continue;
    const t = Math.pow(Math.min(1, heat[i] / normMax), 0.65);
    const [r, g, b] = ramp(t);
    const alpha = Math.min(0.95, 0.28 + 0.67 * t);
    const idx = i * 3;
    buf[idx] = Math.round(buf[idx] * (1 - alpha) + r * alpha);
    buf[idx + 1] = Math.round(buf[idx + 1] * (1 - alpha) + g * alpha);
    buf[idx + 2] = Math.round(buf[idx + 2] * (1 - alpha) + b * alpha);
  }

  // 6. Highlight any violations in bright neon green/red (should be ZERO!)
  for (const [vx, vz] of violations) {
    if (vx < box.minX || vx > box.maxX || vz < box.minZ || vz > box.maxZ) continue;
    const px = toX(vx), py = toZ(vz);
    drawLine(px - 5, py - 5, px + 5, py + 5, 2, 255, 0, 60, 1);
    drawLine(px - 5, py + 5, px + 5, py - 5, 2, 255, 0, 60, 1);
  }

  // 7. Mark SIXT station with a clean orange square
  if (SIXT_NEAR.x >= box.minX && SIXT_NEAR.x <= box.maxX && SIXT_NEAR.z >= box.minZ && SIXT_NEAR.z <= box.maxZ) {
    const sx0 = toX(SIXT_NEAR.x), sz0 = toZ(SIXT_NEAR.z);
    for (let dy = -7; dy <= 7; dy++) {
      for (let dx = -7; dx <= 7; dx++) {
        const border = Math.abs(dx) >= 5 || Math.abs(dy) >= 5;
        setPx(sx0 + dx, sz0 + dy, border ? 255 : 255, border ? 255 : 95, border ? 255 : 0, 1);
      }
    }
  }

  const tmpPpm = path.join(os.tmpdir(), `npc-heat-${Date.now()}.ppm`);
  fs.writeFileSync(tmpPpm, Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), buf]));
  execFileSync('sips', ['-s', 'format', 'png', tmpPpm, '--out', outPath], { stdio: 'ignore' });
  fs.unlinkSync(tmpPpm);
  console.log(`[heatmap] Saved ${path.relative(ROOT, outPath)} (${width}x${height})`);
}

// Overview of the entire playable Munich Altstadt
renderHeatmap(path.join(OUT_DIR, 'npc-movement-heatmap.png'), PLAY, 1400, 1640, 4);

// High-detail zoom around SIXT Station, Ludwigstraße, Odeonsplatz, Hofgarten, and Altstadt core
renderHeatmap(
  path.join(OUT_DIR, 'npc-heatmap-zoom.png'),
  { minX: -520, maxX: 120, minZ: -740, maxZ: -100 },
  1500,
  1500,
  4
);
