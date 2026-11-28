import { inPoly, insetRing, Ring, ringArea, ringCentroid } from './geometry';
import { Box, MunichBuilding, MunichData, MunichPoly } from './types';

export function inBox(x: number, z: number, b: Box, pad = 0): boolean {
  return x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad;
}

export function expandBox(b: Box, d: number): Box {
  return { minX: b.minX - d, maxX: b.maxX + d, minZ: b.minZ - d, maxZ: b.maxZ + d };
}

function ringBox(r: Ring): Box {
  const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < r.length; i += 2) {
    b.minX = Math.min(b.minX, r[i]);
    b.maxX = Math.max(b.maxX, r[i]);
    b.minZ = Math.min(b.minZ, r[i + 1]);
    b.maxZ = Math.max(b.maxZ, r[i + 1]);
  }
  return b;
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}

/** Keeps the parts of a polyline whose segments touch the box (may split it into several runs) */
export function clipPolyline(p: Ring, box: Box): Ring[] {
  const out: Ring[] = [];
  let cur: Ring | null = null;
  for (let i = 0; i < p.length - 2; i += 2) {
    const seg: Box = {
      minX: Math.min(p[i], p[i + 2]),
      maxX: Math.max(p[i], p[i + 2]),
      minZ: Math.min(p[i + 1], p[i + 3]),
      maxZ: Math.max(p[i + 1], p[i + 3]),
    };
    if (boxesOverlap(seg, box)) {
      if (!cur) {
        cur = [p[i], p[i + 1]];
        out.push(cur);
      }
      cur.push(p[i + 2], p[i + 3]);
    } else {
      cur = null;
    }
  }
  return out;
}

/** Restrict the whole data set to what can be seen from the playable area */
export function cropToView(data: MunichData, view: Box): MunichData {
  const polyIn = (g: MunichPoly) => boxesOverlap(ringBox(g.o), view);
  const roads = data.roads.flatMap((r) => clipPolyline(r.p, view).map((p) => ({ ...r, p })));
  const rails = data.rails.flatMap((r) => clipPolyline(r, view));
  const trees: number[] = [];
  for (let i = 0; i < data.trees.length; i += 2) {
    if (inBox(data.trees[i], data.trees[i + 1], view)) trees.push(data.trees[i], data.trees[i + 1]);
  }
  const buildings = data.buildings.filter((b) => {
    const [cx, cz] = ringCentroid(b.o);
    return inBox(cx, cz, view);
  });
  return {
    meta: data.meta,
    buildings,
    roads,
    rails,
    trees,
    areas: data.areas.filter(polyIn),
    green: data.green.filter(polyIn),
    water: data.water.filter(polyIn),
  };
}

/** Extra render outline for an outline whose detail parts do not cover it completely */
export interface RepairedBuilding extends MunichBuilding {
  /** render this (slightly inset) ring instead of `o` */
  ro?: Ring;
}

/**
 * Fixes OSM detail modelling so every building has walls down to the ground and a roof:
 *  - building:parts that start in the air (min_height) without anything below them are grounded
 *  - outlines replaced by their parts are still rendered (slightly inset, as high as the lowest
 *    ground part) so gaps between parts never show holes
 */
export function repairBuildings(buildings: MunichBuilding[]): RepairedBuilding[] {
  const boxes = buildings.map((b) => ringBox(b.o));
  const centroids = buildings.map((b) => ringCentroid(b.o));

  const supportedAt = (idx: number): boolean => {
    const b = buildings[idx];
    const [cx, cz] = centroids[idx];
    const base = b.mh ?? 0;
    for (let j = 0; j < buildings.length; j++) {
      if (j === idx) continue;
      const o = buildings[j];
      const bx = boxes[j];
      if (cx < bx.minX || cx > bx.maxX || cz < bx.minZ || cz > bx.maxZ) continue;
      if ((o.mh ?? 0) >= base - 0.5 || o.h < base - 1.5 || o.k === 'roof') continue;
      if (inPoly(cx, cz, o.o)) return true;
    }
    return false;
  };

  const out: RepairedBuilding[] = buildings.map((b) => ({ ...b }));
  out.forEach((b, idx) => {
    if (b.mh && b.mh > 0.5 && b.k !== 'roof' && !supportedAt(idx)) b.mh = 0;
  });

  out.forEach((b, idx) => {
    if (!b.x) return;
    // lowest grounded part inside this outline
    const bx = boxes[idx];
    let low = Infinity;
    out.forEach((p, j) => {
      if (!p.p || (p.mh ?? 0) > 0.5) return;
      const [px, pz] = centroids[j];
      if (px < bx.minX || px > bx.maxX || pz < bx.minZ || pz > bx.maxZ) return;
      if (inPoly(px, pz, b.o)) low = Math.min(low, p.h);
    });
    const sign = Math.sign(ringArea(b.o)) || 1;
    const inset = insetRing(b.o, 0.25, sign > 0 ? 1 : -1);
    if (!inset) return; // keep it replaced
    b.ro = inset;
    b.h = Math.max(3, (Number.isFinite(low) ? low : b.h) - 0.4);
    b.rs = 'flat';
    delete b.x;
  });
  return out;
}
