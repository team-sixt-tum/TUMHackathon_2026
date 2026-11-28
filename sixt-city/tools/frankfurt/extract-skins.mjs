// Generates src/world/frankfurt/frankfurtData.ts from public/data/frankfurt.json:
// footprints of the skyscrapers (glass / stone curtain-wall skins + aviation lights) and of the
// half-timbered Römerberg Ostzeile / Neue Altstadt houses (timber-frame skins), plus the
// red-sandstone and plaster colour overrides of the Altstadt.
// usage: node tools/frankfurt/extract-skins.mjs   (after node tools/munich/build-map.mjs frankfurt)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'public/data/frankfurt.json'), 'utf8'));
const raw = JSON.parse(fs.readFileSync(path.join(here, 'raw/frankfurt.json'), 'utf8'));
const tags = new Map(raw.elements.filter((e) => e.tags).map((e) => [e.id, e.tags]));

const r1 = (v) => Math.round(v * 10) / 10;
const area = (a) => {
  let s = 0;
  for (let i = 0; i < a.length; i += 2) {
    const j = (i + 2) % a.length;
    s += a[i] * a[j + 1] - a[j] * a[i + 1];
  }
  return s / 2;
};
const perimeter = (a) => {
  let s = 0;
  for (let i = 0; i < a.length; i += 2) {
    const j = (i + 2) % a.length;
    s += Math.hypot(a[j] - a[i], a[j + 1] - a[i + 1]);
  }
  return s;
};
const centroid = (a) => {
  let x = 0, z = 0;
  for (let i = 0; i < a.length; i += 2) { x += a[i]; z += a[i + 1]; }
  return [x / (a.length / 2), z / (a.length / 2)];
};
const inside = (b, x0, x1, z0, z1) => {
  const [x, z] = centroid(b.o);
  return x > x0 && x < x1 && z > z0 && z < z1;
};

// Bespoke replacements (never skinned): Römer houses, Dom tower parts, Eschenheimer Turm
const REPLACED = new Set([72449456, 72449466, 174469545, 174469544, 174469543, 174503727, 505859760, 505859761, 505920703, 53671623]);
// rendered area (playable box + backdrop ring)
const VIEW = { x0: -1090, x1: 810, z0: -440, z1: 1300 };

/* ---------------------------------------------------------------- skyscrapers */
const STYLE_BY_ID = {
  // Main Tower: round blue glass tower + the dark granite-clad block
  183071928: 'glassBlue', 183071934: 'glassBlue', 183071941: 'stoneDark',
  // OpernTurm: pale limestone grid
  117615942: 'stone',
  // Japan Center: brown granite
  11527497: 'stoneBrown',
  // Eurotower: ribbon windows (the ECB's former seat)
  74730506: 'ribbon',
  // Silberturm
  1333665177: 'silver', 1333665178: 'silver', 1333665179: 'silver',
};
const styleFor = (b, t) => {
  if (STYLE_BY_ID[b.i]) return STYLE_BY_ID[b.i];
  const m = b.m || t['building:material'] || '';
  const c = (b.c || '').toLowerCase();
  if (m === 'mirror') return 'mirror';
  if (m === 'metal' || c === 'silver') return 'silver';
  if (m === 'limestone' || c === '#fafae7' || c === 'beige') return 'stone';
  if (c === 'brown' || c === 'maroon') return 'stoneBrown';
  if (c === 'gray' || c === 'lightgray' || c === 'grey') return 'glassGreen';
  if (m === 'glass') return 'glassBlue';
  const h = ((b.i * 2654435761) >>> 0) % 4;
  return ['glassBlue', 'glassTeal', 'ribbon', 'glassBlue'][h];
};
const towers = [];
const lights = [];
for (const b of data.buildings) {
  if (b.x || REPLACED.has(b.i) || b.k === 'roof' || b.t === 'c' || b.t === 'm' || b.t === 'g') continue;
  if (b.h < 55 || !inside(b, VIEW.x0, VIEW.x1, VIEW.z0, VIEW.z1)) continue;
  const a = Math.abs(area(b.o));
  if (a < 40) continue; // antenna masts and crown pieces stay plain
  const t = tags.get(b.i) || {};
  const base = b.mh || 0;
  towers.push({ i: b.i, s: styleFor(b, t), b: r1(base), t: r1(Math.max(base + 0.4, b.h)), o: b.o.map(r1) });
  if (b.h >= 80) {
    // two aviation lights on the farthest pair of roof corners
    let best = 0, p = 0, q = 0;
    const n = b.o.length / 2;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(b.o[2 * i] - b.o[2 * j], b.o[2 * i + 1] - b.o[2 * j + 1]);
      if (d > best) { best = d; p = i; q = j; }
    }
    for (const k of [p, q]) lights.push([r1(b.o[2 * k]), r1(b.h + 0.6), r1(b.o[2 * k + 1])]);
  }
}
// keep only the topmost lights of stacked parts (no lights hidden inside a taller neighbour)
const topLights = lights.filter(([x, y, z]) => !towers.some((tw) => tw.t > y + 2 && tw.b < y && pointIn(x, z, tw.o)));
function pointIn(x, z, a) {
  // nudge the corner slightly towards the footprint's centre, then test inside
  const [cx, cz] = centroid(a);
  const px = x + (cx - x) * 0.04;
  const pz = z + (cz - z) * 0.04;
  let c = false;
  for (let i = 0, j = a.length - 2; i < a.length; j = i, i += 2) {
    const xi = a[i], zi = a[i + 1], xj = a[j], zj = a[j + 1];
    if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

/* ---------------------------------------------------------------- half-timbered houses */
// variant: 0 white + dark oak, 1 oxblood-red frame, 2 ochre plaster, 3 rose plaster, 4 white + black (Goldene Waage)
const TIMBER = {
  // Römerberg Ostzeile (Samstagsberg)
  174538676: 0, 174638386: 2, 174538677: 1, 174538670: 3, 174538672: 0, 174538675: 1,
  // Schwarzer Stern, Rindsfuss
  174502575: 0, 174502571: 2,
  // Neue Altstadt (Dom-Römer quarter)
  147177306: 4, 147177317: 1, 374806488: 1, 374806489: 0, 374806491: 3, 374806492: 2, 374806493: 0,
  374806490: 3, 374806496: 2, 374806498: 0, 740598397: 1, 374806504: 3, 374806506: 0, 147177321: 4,
  374806487: 2, 147177314: 0, 374806499: 1,
};
const TIMBER_RH = 6.5;
const timber = [];
for (const b of data.buildings) {
  if (!(b.i in TIMBER) || b.x) continue;
  const ring = b.ro ?? b.o;
  const h = Math.max(0.4, b.h);
  const a = Math.abs(area(ring));
  const inR = (2 * a) / (perimeter(ring) || 1);
  let rh = Math.min(TIMBER_RH, h * 0.4, inR * 0.55);
  const top = rh < 0.6 || h < 4.5 ? h : h - rh;
  timber.push({ i: b.i, v: TIMBER[b.i], t: r1(top), o: b.o.map(r1) });
}

/* ---------------------------------------------------------------- colour overrides */
const overrides = {};
for (const tw of towers) {
  const c = { glassBlue: '#4f7391', glassTeal: '#4f8088', glassGreen: '#7f9a97', mirror: '#9fb4c4', silver: '#b8c0c6', stone: '#e3ddcc', stoneDark: '#3d3a3a', stoneBrown: '#7a5444', ribbon: '#8d9aa3' }[tw.s];
  overrides[tw.i] = { c, rc: '#3b4146', rs: 'flat' };
}
for (const tb of timber) overrides[tb.i] = { rh: TIMBER_RH, rc: ['#4b5157', '#8f4532', '#4b5157', '#565a5f', '#3f4448'][tb.v] };
// Paulskirche and Kaiserdom: red Main sandstone, dark slate roofs
for (const b of data.buildings) {
  if (REPLACED.has(b.i)) continue;
  if (inside(b, 44, 94, 614, 668) || (inside(b, 355, 442, 660, 732) && b.i !== 173228207)) {
    overrides[b.i] = { c: '#a4523f', rc: '#4d5458', ...(overrides[b.i] || {}) };
  }
}
// plastered Altstadt houses around Römerberg and the Hühnermarkt
const PLASTER = ['#efe3c8', '#e9cfb4', '#f2ead8', '#dcc7a2', '#e7d6c8', '#d9b9a0'];
for (const b of data.buildings) {
  if (b.p || b.x || REPLACED.has(b.i) || overrides[b.i] || b.t) continue;
  if (!(inside(b, 160, 360, 650, 790) || inside(b, 150, 240, 640, 700))) continue;
  if (b.h > 24 || Math.abs(area(b.o)) > 400) continue;
  const k = ((b.i * 2654435761) >>> 0) % PLASTER.length;
  overrides[b.i] = { c: PLASTER[k], rc: k % 2 ? '#4b5157' : '#93503a', rh: 5 };
}
// Alte Oper (light Pfälzer sandstone, slate roofs), Hauptwache (baroque guardhouse), Katharinenkirche
overrides[384153099] = { c: '#dccfb0', rc: '#56656a' };
overrides[27769650] = { c: '#e0c79c', rc: '#4b5157' };
// Alte Nikolaikirche on Römerberg: red sandstone church, slender bell tower with a slate spire
overrides[27769415] = { c: '#a4503d', rc: '#4d5458' };
overrides[174637354] = { c: '#a4503d', rc: '#3f464d', rs: 'pyramidal', rh: 14 };

const out = `// Generated by tools/frankfurt/extract-skins.mjs from the OSM map data (© OpenStreetMap contributors, ODbL). Do not edit.
import type { BuildingOverride } from '../munich/cityConfig';

export type TowerStyle = 'glassBlue' | 'glassTeal' | 'glassGreen' | 'mirror' | 'silver' | 'stone' | 'stoneDark' | 'stoneBrown' | 'ribbon';

/** Skyscraper walls re-clad with curtain-wall skins: OSM id, style, base / top height, footprint */
export const FRANKFURT_TOWERS: Array<{ i: number; s: TowerStyle; b: number; t: number; o: number[] }> = ${JSON.stringify(towers)};

/** Red aviation lights on the tower roofs [x, y, z] */
export const FRANKFURT_TOWER_LIGHTS: Array<[number, number, number]> = ${JSON.stringify(topLights)};

/** Half-timbered houses: OSM id, frame variant, eave height, footprint (skin from the first floor up) */
export const FRANKFURT_TIMBER_HOUSES: Array<{ i: number; v: number; t: number; o: number[] }> = ${JSON.stringify(timber)};

export const FRANKFURT_BUILDING_OVERRIDES: Record<number, BuildingOverride> = ${JSON.stringify(overrides)};
`;
fs.mkdirSync(path.join(root, 'src/world/frankfurt'), { recursive: true });
fs.writeFileSync(path.join(root, 'src/world/frankfurt/frankfurtData.ts'), out);
console.log('towers', towers.length, 'lights', topLights.length, 'timber', timber.length, 'overrides', Object.keys(overrides).length, '| kB', (out.length / 1024).toFixed(0));
