import { hash, inPoly, Ring, ringCentroid } from './geometry';
import { RepairedBuilding } from './crop';
import { Box, MunichRoad } from './types';

export interface EdgeApron {
  slab: Ring;
  kerb: Ring;
  box: Box;
}

export interface EdgePlazaPortal {
  x: number;
  z: number;
  /** rotation.y so local +Z points INTO the playable city (facing oncoming traffic) */
  yaw: number;
  width: number;
  height: number;
  isGrand: boolean;
}

export interface EdgePlaza {
  id: number;
  kind: 'rondell' | 'pocket';
  /** World center at the edge line */
  x: number;
  z: number;
  /** Unit vector pointing INTO PLAY (towards approaching cars) */
  inX: number;
  inZ: number;
  /** Unit vector along the edge */
  tanX: number;
  tanZ: number;
  spanWidth: number;
  /** Smoothly flared turnaround asphalt disc (optional, for wide rondell plazas) */
  asphaltFlare: Ring | null;
  /** Concave curved sunlit stone promenade polygon behind the turnaround arc */
  promenadeSlab: Ring;
  /** Curved granite curb ribbon tracing the turnaround arc */
  promenadeKerb: Ring;
  /** Bounding box for clipping straight lane markings before the turnaround */
  excludeBox: Box;
  /** Optional central circular turnaround island (rondell) */
  rondell: {
    x: number;
    z: number;
    radius: number;
    hasFountain: boolean;
    /** a bespoke landmark fountain (munichLandmarks) stands on this island: only the curb is built here */
    bespokeFountain?: boolean;
  } | null;
  /** Granite bollards along the curved promenade curb (physically stop cars cleanly) */
  bollards: Array<{ x: number; z: number }>;
  /** Clipped limestone planter boxes along the promenade */
  planters: Array<{ x: number; z: number; yaw: number }>;
  /** Sidewalk café umbrellas tucked into wide plaza wings */
  umbrellas: Array<{ x: number; z: number; colorIdx: number }>;
  /** Warm globe plaza lanterns framing the forecourt */
  lamps: Array<{ x: number; z: number }>;
  /** Architectural arched portal / Palais loggia centered on the closing building facade */
  portal: EdgePlazaPortal | null;
}

export interface EdgeBuildingsResult {
  buildings: RepairedBuilding[];
  aprons: EdgeApron[];
  plazas: EdgePlaza[];
  boxes: Box[];
}

interface ExistingEntry {
  b: RepairedBuilding;
  box: Box;
  cx: number;
  cz: number;
  collidable: boolean;
}

interface EdgeSpec {
  id: number;
  axis: 'x' | 'z';
  edge: number;
  outSign: -1 | 1;
  minS: number;
  maxS: number;
}

interface RoadCrossing {
  s: number;
  w: number;
  c: number;
  name: string;
}

interface RoadCluster {
  centerS: number;
  sMin: number;
  sMax: number;
  roadWidth: number;
  isMajor: boolean;
  name: string;
}

/** Synthesised building IDs start far above real OpenStreetMap IDs */
const EDGE_BUILDING_ID_BASE = 9_100_000_000;

/** Warm sunlit Munich wall palette (matching MunichMap.ts) */
const BLEND_WALLS = [
  '#f4efe8',
  '#eee4d6',
  '#f6f3ee',
  '#e7dcc8',
  '#e3dfd8',
  '#f2e8dc',
  '#ebe6de',
  '#f0e6d8',
  '#e8e2d8',
  '#f5ede4',
  '#e5ded4',
  '#f3e5dc',
  '#eae3d6',
  '#e6d8c6',
];

/** Warm Munich terracotta / slate pitched roof palette */
const BLEND_ROOFS = ['#9e5242', '#924b3e', '#84463b', '#a85a46', '#726570', '#69666e', '#985548'];

/** Leopoldstraße / Ludwigstraße northern vista & grand Palais palette */
const LEOPOLD_WALLS = ['#f2ece2', '#ede1ce', '#f4eee6', '#e6dac4', '#eae4da'];
const LEOPOLD_ROOFS = ['#a14a34', '#9a4732', '#ab543c', '#8f4432'];

function ringBounds(r: Ring): Box {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < r.length; i += 2) {
    const x = r[i];
    const z = r[i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

function makeRectRing(minX: number, maxX: number, minZ: number, maxZ: number): Ring {
  return [minX, minZ, maxX, minZ, maxX, maxZ, minX, maxZ];
}

function edgeToWorld(spec: EdgeSpec, s: number, d: number): [number, number] {
  const c = spec.edge + spec.outSign * d;
  return spec.axis === 'x' ? [c, s] : [s, c];
}

function edgeRectToWorld(spec: EdgeSpec, s0: number, s1: number, d0: number, d1: number): { ring: Ring; box: Box } {
  const c0 = spec.edge + spec.outSign * d0;
  const c1 = spec.edge + spec.outSign * d1;
  const minC = Math.min(c0, c1);
  const maxC = Math.max(c0, c1);
  const minS = Math.min(s0, s1);
  const maxS = Math.max(s0, s1);
  if (spec.axis === 'x') {
    return {
      ring: makeRectRing(minC, maxC, minS, maxS),
      box: { minX: minC, maxX: maxC, minZ: minS, maxZ: maxS },
    };
  }
  return {
    ring: makeRectRing(minS, maxS, minC, maxC),
    box: { minX: minS, maxX: maxS, minZ: minC, maxZ: maxC },
  };
}

/** Build a smooth closed polygon in (s, d) edge coordinates converted to world XZ */
function edgePolyToWorld(spec: EdgeSpec, ptsSD: Array<[number, number]>): Ring {
  const ring: Ring = [];
  for (let i = 0; i < ptsSD.length; i++) {
    const [wx, wz] = edgeToWorld(spec, ptsSD[i][0], ptsSD[i][1]);
    ring.push(wx, wz);
  }
  return ring;
}

/** Build a smooth circular disc polygon in world XZ */
function makeCircleRing(cx: number, cz: number, radius: number, segs = 28): Ring {
  const ring: Ring = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    ring.push(cx + Math.cos(a) * radius, cz + Math.sin(a) * radius);
  }
  return ring;
}

/** Find and cluster all drivable road crossings (c = 1 or 2) along a given map edge */
function findRoadClusters(roads: MunichRoad[], spec: EdgeSpec, play: Box): RoadCluster[] {
  const minBound = spec.axis === 'x' ? play.minZ + 6 : play.minX + 6;
  const maxBound = spec.axis === 'x' ? play.maxZ - 6 : play.maxX - 6;
  const raw: RoadCrossing[] = [];

  for (const r of roads) {
    if (r.c !== 1 && r.c !== 2) continue;
    const p = r.p;
    for (let i = 0; i < p.length - 2; i += 2) {
      const a = spec.axis === 'x' ? p[i] : p[i + 1];
      const b = spec.axis === 'x' ? p[i + 2] : p[i + 3];
      const oa = spec.axis === 'x' ? p[i + 1] : p[i];
      const ob = spec.axis === 'x' ? p[i + 3] : p[i + 2];
      // Check crossing right at the edge line (or terminating just inside within 6m)
      if ((a - spec.edge) * (b - spec.edge) <= 0 && a !== b) {
        const t = (spec.edge - a) / (b - a);
        const s = oa + (ob - oa) * t;
        if (s >= minBound && s <= maxBound) {
          raw.push({ s, w: r.w, c: r.c, name: r.n ?? '' });
        }
      }
    }
  }

  raw.sort((a, b) => a.s - b.s);
  const clusters: RoadCluster[] = [];
  for (const x of raw) {
    const prev = clusters[clusters.length - 1];
    if (prev && x.s - prev.sMax <= 26) {
      prev.sMin = Math.min(prev.sMin, x.s - x.w * 0.5);
      prev.sMax = Math.max(prev.sMax, x.s + x.w * 0.5);
      prev.centerS = (prev.sMin + prev.sMax) * 0.5;
      prev.roadWidth = Math.max(prev.roadWidth, prev.sMax - prev.sMin);
      prev.isMajor = prev.isMajor || x.c === 2 || prev.roadWidth >= 11;
      if (!prev.name && x.name) prev.name = x.name;
    } else {
      const hw = x.w * 0.5;
      clusters.push({
        centerS: x.s,
        sMin: x.s - hw,
        sMax: x.s + hw,
        roadWidth: x.w,
        isMajor: x.c === 2 || x.w >= 11,
        name: x.name,
      });
    }
  }
  return clusters;
}

/**
 * Generates architecturally varied Munich perimeter blocks AND smooth road-end plazas along
 * every unblocked stretch of `play`'s four edges:
 *  - Major boulevards flare into concave "Cour d'Honneur" Palais forecourts with curved granite
 *    curbs, circular fountain/palm turnaround rondells, granite bollards, planters, café umbrellas,
 *    and grand arched Palais portals so drivers can loop smoothly around back into Munich.
 *  - Residential side streets terminate in cozy rounded "Sackgasse" pocket plazas with curved
 *    granite curbs, bollards, limestone planters, and arched Munich courtyard gateways (Torbogen).
 */
export function buildEdgeBuildings(
  existing: RepairedBuilding[],
  roads: MunichRoad[],
  play: Box,
  replacedIds: ReadonlySet<number>
): EdgeBuildingsResult {
  const CELL = 64;
  const grid = new Map<number, ExistingEntry[]>();
  const key = (gx: number, gz: number) => gx * 100003 + gz;

  for (const b of existing) {
    if (b.k === 'roof' || replacedIds.has(b.i)) continue;
    const ring = b.o;
    if (ring.length < 6) continue;
    const box = ringBounds(ring);
    const nearW = box.maxX >= play.minX - 150 && box.minX <= play.minX + 150;
    const nearE = box.maxX >= play.maxX - 150 && box.minX <= play.maxX + 150;
    const nearN = box.maxZ >= play.minZ - 150 && box.minZ <= play.minZ + 150;
    const nearS = box.maxZ >= play.maxZ - 150 && box.minZ <= play.maxZ + 150;
    if (!nearW && !nearE && !nearN && !nearS) continue;

    const [cx, cz] = ringCentroid(ring);
    const collidable = !b.p && !b.mh;
    const entry: ExistingEntry = { b, box, cx, cz, collidable };

    const gx0 = Math.floor(box.minX / CELL);
    const gx1 = Math.floor(box.maxX / CELL);
    const gz0 = Math.floor(box.minZ / CELL);
    const gz1 = Math.floor(box.maxZ / CELL);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const k = key(gx, gz);
        let list = grid.get(k);
        if (!list) grid.set(k, (list = []));
        list.push(entry);
      }
    }
  }

  const hitsExisting = (x: number, z: number, collidableOnly: boolean): boolean => {
    const list = grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (collidableOnly && !e.collidable) continue;
      const bx = e.box;
      if (x < bx.minX || x > bx.maxX || z < bx.minZ || z > bx.maxZ) continue;
      if (inPoly(x, z, e.b.o)) return true;
    }
    return false;
  };

  /** Sample nearby real Munich buildings to inherit local height, wall color & roof palette */
  const sampleNeighborhood = (cx: number, cz: number, seed: number) => {
    const gx = Math.floor(cx / CELL);
    const gz = Math.floor(cz / CELL);
    const heights: number[] = [];
    const wallCols: string[] = [];
    const roofCols: string[] = [];
    let flatCount = 0;
    let totalCount = 0;

    for (let ix = gx - 2; ix <= gx + 2; ix++) {
      for (let iz = gz - 2; iz <= gz + 2; iz++) {
        const list = grid.get(key(ix, iz));
        if (!list) continue;
        for (const e of list) {
          if (!e.collidable) continue;
          const dist = Math.hypot(e.cx - cx, e.cz - cz);
          if (dist > 115) continue;
          if (e.b.h >= 8 && e.b.h <= 28) heights.push(e.b.h);
          if (e.b.c) wallCols.push(e.b.c);
          if (e.b.rc) roofCols.push(e.b.rc);
          if (e.b.rs === 'flat') flatCount++;
          totalCount++;
        }
      }
    }

    heights.sort((a, b) => a - b);
    const medianH = heights.length ? heights[Math.floor(heights.length * 0.5)] : 16.8;
    const flatRate = totalCount >= 4 ? Math.min(0.32, Math.max(0.08, flatCount / totalCount)) : 0.14;
    const pickWall =
      wallCols.length > 0 && hash(seed + 13) < 0.35
        ? wallCols[Math.floor(hash(seed + 17) * wallCols.length)]
        : null;
    const pickRoof =
      roofCols.length > 0 && hash(seed + 19) < 0.3
        ? roofCols[Math.floor(hash(seed + 23) * roofCols.length)]
        : null;

    return { medianH, flatRate, pickWall, pickRoof };
  };

  /** Maximum outward depth `d` before hitting any existing backdrop building behind [s0, s1] */
  const maxClearBackD = (spec: EdgeSpec, s0: number, s1: number, startD: number, maxD: number): number => {
    const w = s1 - s0;
    const inset = Math.min(1.4, w * 0.2);
    const sMid = (s0 + s1) * 0.5;
    const sSamples = w > 8 ? [s0 + inset, (s0 + sMid) * 0.5, sMid, (sMid + s1) * 0.5, s1 - inset] : [sMid];
    for (let d = startD; d <= maxD; d += 1.3) {
      for (let k = 0; k < sSamples.length; k++) {
        const [wx, wz] = edgeToWorld(spec, sSamples[k], d);
        if (hitsExisting(wx, wz, false)) {
          return Math.max(startD - 0.5, d - 0.45);
        }
      }
    }
    return maxD;
  };

  const CORNER_EXT = 22;
  const edges: EdgeSpec[] = [
    { id: 0, axis: 'x', edge: play.minX, outSign: -1, minS: play.minZ - CORNER_EXT, maxS: play.maxZ + CORNER_EXT },
    { id: 1, axis: 'x', edge: play.maxX, outSign: 1, minS: play.minZ - CORNER_EXT, maxS: play.maxZ + CORNER_EXT },
    { id: 2, axis: 'z', edge: play.minZ, outSign: -1, minS: play.minX, maxS: play.maxX },
    { id: 3, axis: 'z', edge: play.maxZ, outSign: 1, minS: play.minX, maxS: play.maxX },
  ];

  const buildings: RepairedBuilding[] = [];
  const aprons: EdgeApron[] = [];
  const plazas: EdgePlaza[] = [];
  const boxes: Box[] = [];
  let nextIdx = 0;
  let nextPlazaId = 0;

  const STEP = 1.0;
  const BLOCK_PROBES = [-1.5, 0.0, 1.5, 3.0, 4.5, 6.2];

  interface ParcelPlan {
    s0: number;
    s1: number;
    cluster: RoadCluster | null;
  }

  for (const spec of edges) {
    const count = Math.ceil((spec.maxS - spec.minS) / STEP);
    const covered = new Uint8Array(count);

    for (let i = 0; i < count; i++) {
      const s = spec.minS + (i + 0.5) * STEP;
      for (let p = 0; p < BLOCK_PROBES.length; p++) {
        const [wx, wz] = edgeToWorld(spec, s, BLOCK_PROBES[p]);
        if (hitsExisting(wx, wz, true)) {
          covered[i] = 1;
          break;
        }
      }
    }

    const clusters = findRoadClusters(roads, spec, play);

    // Collect contiguous unblocked runs [s0, s1]
    const runs: Array<{ s0: number; s1: number; touchStart: boolean; touchEnd: boolean }> = [];
    let runStart = -1;
    for (let i = 0; i <= count; i++) {
      const open = i < count && covered[i] === 0;
      if (open && runStart < 0) runStart = i;
      if (!open && runStart >= 0) {
        runs.push({
          s0: spec.minS + runStart * STEP,
          s1: Math.min(spec.maxS, spec.minS + i * STEP),
          touchStart: runStart > 0,
          touchEnd: i < count,
        });
        runStart = -1;
      }
    }

    const isAltstadtSouth = spec.id === 3;
    const minW = isAltstadtSouth ? 12.5 : 14.5;
    const maxW = isAltstadtSouth ? 20.5 : 24.5;

    /** Subdivide a regular (non-road) stretch into varied Munich house parcels */
    const splitRegular = (a: number, b: number, out: ParcelPlan[]) => {
      const len = b - a;
      if (len < 0.8) return;
      if (len <= maxW) {
        out.push({ s0: a, s1: b, cluster: null });
        return;
      }
      let cur = a;
      let pIdx = 0;
      while (cur < b - 0.1) {
        const rem = b - cur;
        if (rem <= maxW) {
          out.push({ s0: cur, s1: b, cluster: null });
          break;
        }
        if (rem <= minW * 2) {
          const r = hash(spec.id * 9973 + Math.round(cur) * 31 + pIdx * 17);
          const split = cur + rem * (0.44 + r * 0.12);
          out.push({ s0: cur, s1: split, cluster: null });
          out.push({ s0: split, s1: b, cluster: null });
          break;
        }
        const r = hash(spec.id * 9973 + Math.round(cur) * 31 + pIdx * 17);
        const w = minW + r * (maxW - minW);
        out.push({ s0: cur, s1: cur + w, cluster: null });
        cur += w;
        pIdx++;
      }
    };

    for (const run of runs) {
      const spanStart = run.touchStart ? run.s0 - 0.55 : run.s0;
      const spanEnd = run.touchEnd ? run.s1 + 0.55 : run.s1;
      const totalLen = spanEnd - spanStart;
      if (totalLen < 0.8) continue;

      // Find all road clusters falling inside this open run
      const runClusters = clusters.filter((c) => c.centerS >= run.s0 - 2 && c.centerS <= run.s1 + 2);

      // Reserve a dedicated recessed focal parcel for each road cluster so the street opens
      // into a symmetrical architectural forecourt rather than hitting an arbitrary parcel seam.
      const reserved: Array<{ s0: number; s1: number; cluster: RoadCluster }> = [];
      for (const c of runClusters) {
        const desiredHalf = c.isMajor
          ? Math.max(13.5, Math.min(20, c.roadWidth * 0.72 + 5.5))
          : Math.max(7.5, Math.min(12.5, c.roadWidth * 0.65 + 4.0));
        let rs0 = Math.max(spanStart, c.centerS - desiredHalf);
        let rs1 = Math.min(spanEnd, c.centerS + desiredHalf);
        // Absorb tiny leftover slivers (< 5m) at the run ends into the plaza span
        if (rs0 - spanStart < 5.0) rs0 = spanStart;
        if (spanEnd - rs1 < 5.0) rs1 = spanEnd;
        const prev = reserved[reserved.length - 1];
        if (prev && rs0 < prev.s1 + 4.0) {
          // Two nearby streets share one unified grand plaza
          prev.s1 = Math.max(prev.s1, rs1);
          prev.cluster = {
            centerS: (prev.s0 + prev.s1) * 0.5,
            sMin: Math.min(prev.cluster.sMin, c.sMin),
            sMax: Math.max(prev.cluster.sMax, c.sMax),
            roadWidth: Math.max(prev.cluster.roadWidth, prev.s1 - prev.s0 - 6),
            isMajor: prev.cluster.isMajor || c.isMajor || prev.s1 - prev.s0 >= 24,
            name: prev.cluster.name || c.name,
          };
        } else {
          reserved.push({ s0: rs0, s1: rs1, cluster: c });
        }
      }

      const parcels: ParcelPlan[] = [];
      let cursor = spanStart;
      for (const rv of reserved) {
        if (rv.s0 > cursor + 0.5) splitRegular(cursor, rv.s0, parcels);
        parcels.push({ s0: rv.s0, s1: rv.s1, cluster: rv.cluster });
        cursor = rv.s1;
      }
      if (spanEnd > cursor + 0.5) splitRegular(cursor, spanEnd, parcels);

      let prevH = -1;
      let prevFront = -1;
      let prevWallIdx = -1;

      for (let pi = 0; pi < parcels.length; pi++) {
        const plan = parcels[pi];
        const rawS0 = plan.s0;
        const rawS1 = plan.s1;
        const cluster = plan.cluster;
        const isPlazaFocal = Boolean(cluster);

        // Overlap slightly with adjacent parcels so flanking wings cleanly seal recessed forecourts
        const s0 = pi > 0 ? rawS0 - 0.3 : rawS0;
        const s1 = pi < parcels.length - 1 ? rawS1 + 0.3 : rawS1;
        const sMid = (s0 + s1) * 0.5;
        const parcelW = s1 - s0;
        const bId = EDGE_BUILDING_ID_BASE + nextIdx++;
        const r1 = hash(bId * 13 + 7);
        const r2 = hash(bId * 29 + 19);
        const r3 = hash(bId * 53 + 37);
        const r4 = hash(bId * 71 + 43);

        // Determine front facade setback:
        //  - Road-end focal buildings step back into a graceful concave forecourt plaza
        //    (5.5–6.8m for grand boulevards, 3.2–4.2m for side streets) when backdrop room allows.
        //  - Regular parcels hug the outer rim of PLAY (0.25–1.8m) and act as framing wings!
        let frontD: number;
        if (isPlazaFocal && cluster) {
          const wantedRecess = cluster.isMajor ? 5.6 + r1 * 1.1 : 3.2 + r1 * 0.9;
          const availBack = maxClearBackD(spec, rawS0, rawS1, 6.5, 25);
          // Guarantee at least 8m of solid building depth behind the recessed front facade
          frontD = Math.max(1.2, Math.min(wantedRecess, availBack - 8.5));
          prevFront = frontD;
        } else {
          frontD = 0.25 + r1 * 1.45;
          if (prevFront >= 0 && Math.abs(frontD - prevFront) < 0.35) {
            frontD = prevFront > 1.0 ? 0.3 + r1 * 0.45 : 1.2 + r1 * 0.45;
          }
          prevFront = frontD;
        }

        const desiredDepth = isPlazaFocal ? 15.5 + r2 * 4.5 : 14.0 + r2 * 7.0;
        const rawBackD = maxClearBackD(spec, s0, s1, frontD + 6.5, frontD + desiredDepth);
        // Ensure flanking wings extend at least to d = 12m so they always close recessed plaza sides
        const backD = Math.max(frontD + 6.5, rawBackD);

        const { ring, box } = edgeRectToWorld(spec, s0, s1, frontD, backD);
        const [cx, cz] = edgeToWorld(spec, sMid, (frontD + backD) * 0.5);

        // Local architectural matching
        const nb = sampleNeighborhood(cx, cz, bId);
        const isLeopoldVista = spec.id === 2 && sMid >= 40 && sMid <= 220;
        const isParkEdge = spec.id === 1 && sMid >= -1020 && sMid <= -410;

        let targetH = isLeopoldVista
          ? 19.5 + (r3 - 0.5) * 3.5
          : isParkEdge
            ? 12.8 + r3 * 5.2
            : nb.medianH + (r3 - 0.5) * 5.2;
        // Grand boulevard focal Palais stands slightly prouder (~+1.5m) as an architectural anchor
        if (isPlazaFocal && cluster?.isMajor) targetH += 1.6;
        targetH = Math.max(11.4, Math.min(23.8, targetH));

        let h = Math.round(targetH / 1.7) * 1.7;
        if (prevH > 0 && Math.abs(h - prevH) < 1.3) {
          h = h + (prevH > targetH ? -1.8 : 1.8);
          h = Math.max(11.0, Math.min(23.8, h));
        }
        prevH = h;

        const isFlat = !isLeopoldVista && !isPlazaFocal && parcelW > 9 && r4 < nb.flatRate;
        const rs = isFlat ? 'flat' : 'pitched';
        const rh = isFlat ? 0 : Math.min(3.9, 2.5 + hash(bId * 97) * 1.4);

        let wallCol: string;
        if (isLeopoldVista || (isPlazaFocal && cluster?.isMajor)) {
          const wi = Math.floor(hash(bId * 41) * LEOPOLD_WALLS.length);
          wallCol = LEOPOLD_WALLS[wi];
        } else if (nb.pickWall) {
          wallCol = nb.pickWall;
        } else {
          let wi = Math.floor(hash(bId * 41) * BLEND_WALLS.length);
          if (wi === prevWallIdx) wi = (wi + 3) % BLEND_WALLS.length;
          prevWallIdx = wi;
          wallCol = BLEND_WALLS[wi];
        }

        let roofCol: string | undefined;
        if (isLeopoldVista || (isPlazaFocal && cluster?.isMajor)) {
          roofCol = LEOPOLD_ROOFS[Math.floor(hash(bId * 61) * LEOPOLD_ROOFS.length)];
        } else if (!isFlat) {
          roofCol = nb.pickRoof ?? BLEND_ROOFS[Math.floor(hash(bId * 61) * BLEND_ROOFS.length)];
        }

        buildings.push({
          i: bId,
          o: ring,
          h,
          rs,
          rh,
          c: wallCol,
          rc: roofCol,
        });
        boxes.push(box);

        // --- Build smooth curved Turnaround Plaza / Pocket Plaza in front of street-closing parcels!
        if (isPlazaFocal && cluster) {
          const plazaS0 = Math.max(spec.axis === 'x' ? play.minZ : play.minX, rawS0);
          const plazaS1 = Math.min(spec.axis === 'x' ? play.maxZ : play.maxX, rawS1);
          const spanW = plazaS1 - plazaS0;
          if (spanW >= 5.0) {
            const pCenterS = (plazaS0 + plazaS1) * 0.5;
            const halfSpan = spanW * 0.5;

            // Inward unit vector (pointing from edge into PLAY) and tangent along edge
            const inX = spec.axis === 'x' ? -spec.outSign : 0;
            const inZ = spec.axis === 'z' ? -spec.outSign : 0;
            const tanX = spec.axis === 'x' ? 0 : 1;
            const tanZ = spec.axis === 'x' ? 1 : 0;
            const facadeYaw = Math.atan2(inX, inZ);

            // Smooth cosine-bell / arched curb profile:
            // At left/right edges (u = ±1), curb starts slightly inside PLAY (`dSide`),
            // and sweeps smoothly outward toward the recessed Palais (`dApex = frontD - promenadeDepth`),
            // forming an organic curved cul-de-sac / semicircular turnaround bay!
            const promenadeMinDepth = cluster.isMajor ? 3.4 : 2.6;
            const dApex = frontD - promenadeMinDepth;
            const curveDepth = cluster.isMajor
              ? Math.min(7.5, Math.max(4.0, halfSpan * 0.42))
              : Math.min(4.2, Math.max(2.2, halfSpan * 0.36));
            const dSide = dApex - curveDepth;

            const ARC_SEGS = 16;
            const arcPts: Array<[number, number]> = [];
            const kerbOuter: Array<[number, number]> = [];
            const kerbInner: Array<[number, number]> = [];
            const kerbW = 0.48;

            for (let k = 0; k <= ARC_SEGS; k++) {
              const t = k / ARC_SEGS; // 0..1 from plazaS0 to plazaS1
              const u = t * 2 - 1; // -1..1
              const s = plazaS0 + t * spanW;
              // Smooth circular-arc / cos^1.3 arch curve bulging gently outward toward the Palais
              const arch = Math.pow(Math.max(0, 1 - u * u), 0.65);
              const d = dSide + arch * curveDepth;
              arcPts.push([s, d]);
              kerbOuter.push([s, d]);
              kerbInner.push([s, d - kerbW]);
            }

            // Concave stone promenade polygon: curved front curb -> back edge tucked under building facade
            const slabPts: Array<[number, number]> = [
              ...arcPts,
              [plazaS1 + 0.5, frontD + 0.6],
              [plazaS0 - 0.5, frontD + 0.6],
            ];
            const kerbPts: Array<[number, number]> = [...kerbOuter, ...kerbInner.slice().reverse()];

            const promenadeSlab = edgePolyToWorld(spec, slabPts);
            const promenadeKerb = edgePolyToWorld(spec, kerbPts);

            // Check whether a central circular Turnaround Rondell Island fits comfortably!
            // Requires a wide grand boulevard opening (span >= 23m) and clear driving lanes (>= 6.5m) all around.
            let rondell: EdgePlaza['rondell'] = null;
            let asphaltFlare: Ring | null = null;
            if (cluster.isMajor && spanW >= 23) {
              const islandR = Math.min(4.0, Math.max(3.0, spanW * 0.11));
              // Center the rondell inside the open turnaround bay so cars have a wide sweeping loop
              const rondellD = dApex - islandR - 7.4;
              const [rx, rz] = edgeToWorld(spec, pCenterS, rondellD);
              const clearR = islandR + 6.4;
              let spaceClear = true;
              for (let a = 0; a < 12; a++) {
                const ang = (a / 12) * Math.PI * 2;
                if (hitsExisting(rx + Math.cos(ang) * clearR, rz + Math.sin(ang) * clearR, true)) {
                  spaceClear = false;
                  break;
                }
              }
              if (spaceClear) {
                const isPrestige =
                  isLeopoldVista ||
                  cluster.name.includes('Prinzregenten') ||
                  cluster.name.includes('Maximilian') ||
                  cluster.name.includes('Sonnen') ||
                  cluster.name.includes('Bayer') ||
                  hash(bId * 101) > 0.45;
                rondell = { x: rx, z: rz, radius: islandR, hasFountain: isPrestige };
                // Smooth asphalt turnaround apron around the rondell so lanes flare seamlessly into the circle
                const flareR = Math.min(halfSpan - 0.6, islandR + 8.6);
                asphaltFlare = makeCircleRing(rx, rz, flareR, 28);
              }
            }

            // Place neat granite bollards along the curved promenade curb (~1.55m spacing so pedestrians
            // can walk onto the terrace while cars stop smoothly and never reach the building facade!)
            const bollards: Array<{ x: number; z: number }> = [];
            const planters: Array<{ x: number; z: number; yaw: number }> = [];
            const umbrellas: Array<{ x: number; z: number; colorIdx: number }> = [];
            const lamps: Array<{ x: number; z: number }> = [];

            // Sample arc length along the curb curve
            const arcWorld = arcPts.map(([s, d]) => edgeToWorld(spec, s, d + 0.65));
            const cumL = [0];
            for (let k = 1; k < arcWorld.length; k++) {
              cumL.push(
                cumL[k - 1] + Math.hypot(arcWorld[k][0] - arcWorld[k - 1][0], arcWorld[k][1] - arcWorld[k - 1][1])
              );
            }
            const totalArcL = cumL[cumL.length - 1];
            const sampleArc = (dist: number): { x: number; z: number; tx: number; tz: number } => {
              let k = 0;
              while (k < cumL.length - 2 && cumL[k + 1] < dist) k++;
              const segL = cumL[k + 1] - cumL[k] || 1;
              const f = Math.max(0, Math.min(1, (dist - cumL[k]) / segL));
              const x = arcWorld[k][0] + (arcWorld[k + 1][0] - arcWorld[k][0]) * f;
              const z = arcWorld[k][1] + (arcWorld[k + 1][1] - arcWorld[k][1]) * f;
              const tx = (arcWorld[k + 1][0] - arcWorld[k][0]) / segL;
              const tz = (arcWorld[k + 1][1] - arcWorld[k][1]) / segL;
              return { x, z, tx, tz };
            };

            const bollardStep = 1.55;
            const nBollards = Math.max(3, Math.floor((totalArcL - 1.2) / bollardStep));
            const bStart = (totalArcL - nBollards * bollardStep) * 0.5;
            for (let k = 0; k <= nBollards; k++) {
              const pt = sampleArc(bStart + k * bollardStep);
              if (!hitsExisting(pt.x, pt.z, true)) bollards.push({ x: pt.x, z: pt.z });
            }

            // Place limestone planter boxes & warm globe lanterns symmetrically on the promenade
            const planterOffsets =
              spanW >= 22 ? [-0.36, -0.18, 0.18, 0.36] : spanW >= 13 ? [-0.32, 0.32] : [-0.28, 0.28];
            for (const frac of planterOffsets) {
              const ps = pCenterS + frac * spanW;
              const u = frac * 2;
              const arch = Math.pow(Math.max(0, 1 - u * u), 0.65);
              const curbD = dSide + arch * curveDepth;
              const pD = Math.min(frontD - 1.2, curbD + 1.9);
              if (pD > curbD + 0.9 && frontD - pD > 0.8) {
                const [px, pz] = edgeToWorld(spec, ps, pD);
                if (!hitsExisting(px, pz, true)) planters.push({ x: px, z: pz, yaw: facadeYaw });
              }
            }

            // Cozy café umbrellas tucked in the wide wings of the promenade (never blocking the portal!)
            if (spanW >= 16) {
              const umbOffsets = spanW >= 26 ? [-0.38, -0.25, 0.25, 0.38] : [-0.32, 0.32];
              umbOffsets.forEach((frac, ui) => {
                const us = pCenterS + frac * spanW;
                const u = frac * 2;
                const arch = Math.pow(Math.max(0, 1 - u * u), 0.65);
                const curbD = dSide + arch * curveDepth;
                const uD = (curbD + frontD) * 0.52;
                if (frontD - curbD >= 2.8) {
                  const [ux, uz] = edgeToWorld(spec, us, uD);
                  if (!hitsExisting(ux, uz, true)) umbrellas.push({ x: ux, z: uz, colorIdx: (bId + ui) % 3 });
                }
              });
            }

            // Twin warm globe plaza lamps flanking the forecourt
            for (const side of [-1, 1]) {
              const ls = pCenterS + side * Math.min(halfSpan - 1.8, halfSpan * 0.72);
              const u = (ls - pCenterS) / halfSpan;
              const arch = Math.pow(Math.max(0, 1 - u * u), 0.65);
              const lD = dSide + arch * curveDepth + 1.15;
              const [lx, lz] = edgeToWorld(spec, ls, lD);
              if (!hitsExisting(lx, lz, true)) lamps.push({ x: lx, z: lz });
            }

            // Bespoke architectural arched stone portal / Palais loggia centered on the closing facade
            const [portalX, portalZ] = edgeToWorld(spec, pCenterS, frontD);
            const portalW = cluster.isMajor ? Math.min(11.5, spanW * 0.42) : Math.min(5.2, spanW * 0.46);
            const portalH = cluster.isMajor ? 6.4 : 4.6;

            const exMinD = rondell ? dApex - rondell.radius * 2 - 14 : dSide - 4.5;
            const exBox = edgeRectToWorld(spec, plazaS0 - 1.5, plazaS1 + 1.5, exMinD, frontD + 2.0).box;
            const [edgeCenterX, edgeCenterZ] = edgeToWorld(spec, pCenterS, 0);

            plazas.push({
              id: nextPlazaId++,
              kind: rondell ? 'rondell' : 'pocket',
              x: edgeCenterX,
              z: edgeCenterZ,
              inX,
              inZ,
              tanX,
              tanZ,
              spanWidth: spanW,
              asphaltFlare,
              promenadeSlab,
              promenadeKerb,
              excludeBox: exBox,
              rondell,
              bollards,
              planters,
              umbrellas,
              lamps,
              portal: {
                x: portalX,
                z: portalZ,
                yaw: facadeYaw,
                width: portalW,
                height: portalH,
                isGrand: cluster.isMajor,
              },
            });
          }
        }
      }
    }
  }

  return { buildings, aprons, plazas, boxes };
}
