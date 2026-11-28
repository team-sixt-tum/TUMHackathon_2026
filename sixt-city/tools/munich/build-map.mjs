// Converts raw Overpass JSON (tools/raw/*.json) into a compact game map (public/data/munich.json).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(fs.readFileSync(path.join(here, 'raw/munich.json'), 'utf8'));
const rels = JSON.parse(fs.readFileSync(path.join(here, 'raw/rels.json'), 'utf8'));

// Area covered by the raw download. The origin stays at the centre of the original
// 48.1285,11.563 - 48.1535,11.5985 box so game coordinates do not move when the box grows.
const BBOX = { s: 48.1285, w: 11.5555, n: 48.158, e: 11.5985 };
const LAT0 = (48.1285 + 48.1535) / 2;
const LON0 = (11.563 + 11.5985) / 2;
const MX = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const MZ = 111132;
const r1 = (v) => Math.round(v * 10) / 10;
const px = (lon) => r1((lon - LON0) * MX);
const pz = (lat) => r1(-(lat - LAT0) * MZ);
const MIN_X = px(BBOX.w), MAX_X = px(BBOX.e);
const MIN_Z = pz(BBOX.n), MAX_Z = pz(BBOX.s);
const HALF_W = Math.max(-MIN_X, MAX_X);
const HALF_H = Math.max(-MIN_Z, MAX_Z);

function flat(geom) {
  const out = [];
  let lx = null, lz = null;
  for (const g of geom) {
    if (!g) continue;
    const x = px(g.lon), z = pz(g.lat);
    if (x === lx && z === lz) continue;
    out.push(x, z);
    lx = x; lz = z;
  }
  return out;
}
function closeRing(a) {
  // drop duplicated closing vertex
  const n = a.length;
  if (n >= 4 && a[0] === a[n - 2] && a[1] === a[n - 1]) return a.slice(0, n - 2);
  return a;
}
const isClosed = (geom) => geom.length > 3 && geom[0].lat === geom[geom.length - 1].lat && geom[0].lon === geom[geom.length - 1].lon;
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
function inView(a, margin = 60) {
  for (let i = 0; i < a.length; i += 2) {
    if (a[i] > MIN_X - margin && a[i] < MAX_X + margin && a[i + 1] > MIN_Z - margin && a[i + 1] < MAX_Z + margin) return true;
  }
  return false;
}

// Stitch multipolygon member ways into closed rings.
function rings(members, role) {
  const segs = members.filter((m) => m.type === 'way' && m.geometry && (m.role === role || (role === 'outer' && !m.role))).map((m) => m.geometry.filter(Boolean));
  const out = [];
  const key = (g) => g.lat.toFixed(7) + ',' + g.lon.toFixed(7);
  const pool = segs.filter((s) => s.length > 1);
  while (pool.length) {
    let cur = pool.pop().slice();
    let guard = 0;
    while (key(cur[0]) !== key(cur[cur.length - 1]) && guard++ < 5000) {
      const end = key(cur[cur.length - 1]);
      let found = -1, rev = false;
      for (let i = 0; i < pool.length; i++) {
        if (key(pool[i][0]) === end) { found = i; break; }
        if (key(pool[i][pool[i].length - 1]) === end) { found = i; rev = true; break; }
      }
      if (found < 0) break;
      const s = pool.splice(found, 1)[0];
      if (rev) s.reverse();
      cur = cur.concat(s.slice(1));
    }
    if (cur.length > 3) out.push(closeRing(flat(cur)));
  }
  return out.filter((r) => r.length >= 6);
}

function hash(id) {
  let h = (id * 2654435761) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
const num = (v) => {
  if (v == null) return null;
  const f = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(f) ? f : null;
};

const SMALL = new Set(['garage', 'garages', 'shed', 'kiosk', 'hut', 'carport', 'service', 'toilets', 'bicycle_parking', 'greenhouse']);

function building(id, t, outer, holes) {
  const isPart = !!t['building:part'] && t['building:part'] !== 'no' && !t.building;
  const kind = t.building || t['building:part'];
  if (kind === 'no') return null;
  if (t.location === 'underground' || (num(t.layer) ?? 0) < 0) return null;
  const a = Math.abs(area(outer));
  if (a < 4) return null;
  let h = num(t.height) ?? num(t['building:height']);
  const levels = num(t['building:levels']);
  let rs = t['roof:shape'] || '';
  let rh = num(t['roof:height']);
  const rl = num(t['roof:levels']);
  if (rh == null && rl) rh = rl * 2.6;
  const rnd = hash(id);
  if (h == null) {
    if (levels != null) h = Math.max(3, levels * 3.3) + (rh ?? (rs && rs !== 'flat' ? 3 : 1.5));
    else if (SMALL.has(kind) || kind === 'roof') h = kind === 'roof' ? 4.5 : 3.2;
    else if (a < 30) h = 4;
    else h = isPart ? 12 : 14 + Math.floor(rnd * 4) * 2.2;
  }
  let mh = num(t.min_height) ?? 0;
  const ml = num(t['building:min_level']);
  if (!mh && ml) mh = ml * 3.3;
  if (kind === 'roof' && !mh) mh = Math.max(0, h - 0.5);
  if (mh >= h) mh = Math.max(0, h - 0.5);
  if (!rs) rs = kind === 'roof' || SMALL.has(kind) || h < 7 ? 'flat' : '';
  const b = { i: id, o: outer, h: r1(h) };
  if (holes.length) b.hs = holes;
  if (mh) b.mh = r1(mh);
  if (rs) b.rs = rs;
  if (rh != null) b.rh = r1(rh);
  if (t['building:colour']) b.c = t['building:colour'];
  if (t['roof:colour']) b.rc = t['roof:colour'];
  if (t['building:material']) b.m = t['building:material'];
  if (isPart) b.p = 1;
  if (kind === 'roof') b.k = 'roof';
  const notable = t.tourism || t.historic || t.amenity === 'place_of_worship' || t.amenity === 'theatre' || t.amenity === 'townhall' || t.building === 'cathedral' || t.building === 'church' || t.wikipedia;
  if (t.name && notable) b.n = t.name;
  if (['church', 'cathedral', 'chapel', 'basilica', 'synagogue', 'mosque'].includes(kind) || t.amenity === 'place_of_worship') b.t = 'c';
  else if (['city_gate', 'monument', 'memorial', 'triumphal_arch', 'tower'].includes(t.historic) || ['gate', 'triumphal_arch', 'city_gate', 'monument', 'tower', 'ruins'].includes(kind) || t.man_made === 'tower') b.t = 'm';
  return b;
}

const out = {
  meta: {
    lat0: LAT0, lon0: LON0, halfW: r1(HALF_W), halfH: r1(HALF_H),
    minX: r1(MIN_X), maxX: r1(MAX_X), minZ: r1(MIN_Z), maxZ: r1(MAX_Z),
    attribution: '© OpenStreetMap contributors (ODbL)',
  },
  buildings: [], roads: [], areas: [], green: [], water: [], rails: [], trees: [],
};

const DRIVE = { secondary: 2, secondary_link: 2, tertiary: 2, tertiary_link: 2, primary: 2, primary_link: 2, residential: 1, unclassified: 1, living_street: 1, service: 0, pedestrian: 3 };
const WALK = { footway: 4, path: 4, cycleway: 4, bridleway: 4, track: 4 };
const relWayIds = new Set();
for (const r of rels.elements) for (const m of r.members || []) if (m.type === 'way') relWayIds.add(m.ref);

const partsRaw = [];
const outlines = [];

for (const e of raw.elements) {
  const t = e.tags || {};
  if (e.type === 'node') {
    if (t.natural === 'tree' && e.lat > BBOX.s && e.lat < BBOX.n && e.lon > BBOX.w && e.lon < BBOX.e) {
      out.trees.push(px(e.lon), pz(e.lat));
    }
    continue;
  }
  if (e.type !== 'way' || !e.geometry) continue;
  const g = e.geometry.filter(Boolean);
  if (g.length < 2) continue;

  if ((t.building && t.building !== 'no') || (t['building:part'] && t['building:part'] !== 'no')) {
    if (!isClosed(g)) continue;
    const ring = closeRing(flat(g));
    if (ring.length < 6 || !inView(ring, 0)) continue;
    const b = building(e.id, t, ring, []);
    if (!b) continue;
    (b.p ? partsRaw : outlines).push(b);
    continue;
  }
  if (t.highway) {
    const hw = t.highway;
    const layer = num(t.layer) ?? 0;
    if (t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage') continue;
    if (layer < 0 || t.indoor === 'yes' || t.level != null && num(t.level) !== 0 && hw !== 'pedestrian' && DRIVE[hw] == null) continue;
    if (t.area === 'yes' && isClosed(g)) {
      if (hw === 'pedestrian' || hw === 'footway' || hw === 'service') {
        const ring = closeRing(flat(g));
        if (ring.length >= 6 && inView(ring)) out.areas.push({ o: ring });
      }
      continue;
    }
    let cls = DRIVE[hw] ?? WALK[hw];
    if (cls == null) continue;
    if (cls === 4 && (t.footway === 'crossing' || t.bridge)) { /* keep */ }
    const pts = flat(g);
    if (pts.length < 4 || !inView(pts)) continue;
    const lanes = num(t.lanes);
    let w;
    if (cls === 2) w = Math.max(hw.endsWith('_link') ? 4.5 : 7, (lanes || 2) * 3.3 + 0.6);
    else if (cls === 1) w = hw === 'living_street' ? 5.5 : Math.max(6, (lanes || 2) * 3);
    else if (cls === 0) w = t.service === 'parking_aisle' ? 5 : 3.8;
    else if (cls === 3) w = 7;
    else w = hw === 'path' ? 1.8 : 2.4;
    if (num(t.width) && cls !== 4) w = Math.min(22, Math.max(w, num(t.width)));
    const r = { p: pts, w: r1(w), c: cls };
    if (t.name) r.n = t.name;
    if (t.oneway === 'yes') r.o = 1;
    if (lanes) r.l = lanes;
    if (t.bridge && t.bridge !== 'no') r.b = 1;
    if (cls === 4 && (t.surface === 'asphalt' || t.surface === 'paving_stones' || t.surface === 'sett' || hw === 'cycleway')) r.s = 1;
    out.roads.push(r);
    continue;
  }
  if (t.railway === 'tram') {
    if (t.tunnel && t.tunnel !== 'no') continue;
    const pts = flat(g);
    if (pts.length >= 4 && inView(pts)) out.rails.push(pts);
    continue;
  }
  if (relWayIds.has(e.id) && !t.leisure && !t.landuse && !t.natural) continue;
  if (!isClosed(g)) continue;
  const ring = closeRing(flat(g));
  if (ring.length < 6 || !inView(ring)) continue;
  if (t.natural === 'water' || t.waterway === 'riverbank') {
    if (t.tunnel || t.covered === 'yes') continue;
    out.water.push({ o: ring });
  } else if (t.leisure || t.landuse || t.natural) {
    const k = t.natural === 'wood' || t.landuse === 'forest' ? 2 : t.leisure === 'pitch' || t.leisure === 'playground' ? 3 : 1;
    out.green.push({ o: ring, k });
  }
}

for (const r of rels.elements) {
  const t = r.tags || {};
  if (!r.members) continue;
  const outers = rings(r.members, 'outer');
  const inners = rings(r.members, 'inner');
  if (!outers.length) continue;
  for (const o of outers) {
    if (!inView(o, 0)) continue;
    const hs = inners.filter((h) => { const c = centroid(h); return inPoly(c[0], c[1], o) || inPoly(h[0], h[1], o); });
    if (t.building || t['building:part']) {
      const b = building(r.id * 7 + out.buildings.length, t, o, hs);
      if (b) (b.p ? partsRaw : outlines).push(b);
    } else if (t.natural === 'water') {
      out.water.push(hs.length ? { o, hs } : { o });
    } else if (t.leisure) {
      out.green.push(hs.length ? { o, hs, k: 1 } : { o, k: 1 });
    } else if (t.highway === 'pedestrian') {
      out.areas.push(hs.length ? { o, hs } : { o });
    }
  }
}

// Outlines that are modelled in detail by building:part are replaced by their parts.
const bb = (a) => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < a.length; i += 2) { x0 = Math.min(x0, a[i]); x1 = Math.max(x1, a[i]); z0 = Math.min(z0, a[i + 1]); z1 = Math.max(z1, a[i + 1]); } return [x0, z0, x1, z1]; };
const OVERRIDE = [
  [/^Frauenkirche$/, '#a65a42', '#9a4a36'], [/Theatinerkirche/, '#e9c75a', '#7d8c84'], [/Neues Rathaus/, '#b8ac98', '#6f6a66'],
  [/Feldherrnhalle/, '#d9cfb8', null], [/Siegestor/, '#ded7c8', null], [/Maximilianeum/, '#e0cfa8', null], [/Altes Rathaus/, '#f0ebe0', '#8c4433'],
  [/Sankt Michael|St\. Michael/, '#f1ece2', null], [/St\. Peter|Alter Peter/, '#f0ead8', null], [/Residenz/, '#d9c9a0', null],
  [/Nationaltheater|Staatsoper/, '#e6dfd0', null], [/Propyläen|Glyptothek|Antikensammlung/, '#e4dccb', null], [/Ludwigskirche/, '#e8e2d2', null],
];
const partInfo = partsRaw.map((p) => ({ p, c: centroid(p.o), a: Math.abs(area(p.o)) }));
let replaced = 0;
const towers = [];
for (const o of outlines) {
  const [x0, z0, x1, z1] = bb(o.o);
  let cover = 0;
  const mine = [];
  for (const pi of partInfo) {
    if (pi.c[0] < x0 || pi.c[0] > x1 || pi.c[1] < z0 || pi.c[1] > z1) continue;
    if (inPoly(pi.c[0], pi.c[1], o.o)) { cover += pi.p.mh ? 0 : pi.a; mine.push(pi); }
  }
  const a = Math.abs(area(o.o));
  const ov = o.n && OVERRIDE.find((x) => x[0].test(o.n));
  if (o.n && /tor$/i.test(o.n) && o.t !== 'c') o.t = 'g';
  if (o.t) for (const pi of mine) if (!pi.p.t || o.t === 'g') pi.p.t = o.t;
  if (ov) {
    o.c = ov[1]; if (ov[2]) o.rc = ov[2];
    for (const pi of mine) { pi.p.c = ov[1]; if (ov[2] && !['dome', 'onion'].includes(pi.p.rs)) pi.p.rc = ov[2]; }
  }
  if (mine.length && cover > a * 0.55) {
    o.x = 1; // collision only, not rendered
    replaced++;
    // inherit colours / landmark name
    for (const pi of mine) { if (!pi.p.c && o.c) pi.p.c = o.c; if (!pi.p.rc && o.rc) pi.p.rc = o.rc; if (!pi.p.m && o.m) pi.p.m = o.m; }
  } else if (mine.length) {
    // partly modelled: the outline must not tower over its own parts
    let low = 1e9;
    for (const pi of mine) if (pi.p.h > 6) low = Math.min(low, pi.p.h);
    if (low < 1e9) o.h = Math.min(o.h, Math.max(10, low));
  } else if (o.t === 'c' && o.h > 42 && a > 500) {
    // a church tagged only with its spire height: lower the nave and add a tower at the west end
    let best = 0, ax = 1, az = 0;
    for (let i = 0, n = o.o.length; i < n; i += 2) {
      const j = (i + 2) % n, ex = o.o[j] - o.o[i], ez = o.o[j + 1] - o.o[i + 1], l = Math.hypot(ex, ez);
      if (l > best) { best = l; ax = ex / l; az = ez / l; }
    }
    if (ax > 0) { ax = -ax; az = -az; } // point west
    const c0 = centroid(o.o);
    let far = 0;
    for (let i = 0; i < o.o.length; i += 2) far = Math.max(far, (o.o[i] - c0[0]) * ax + (o.o[i + 1] - c0[1]) * az);
    const side = Math.min(11, Math.max(7, Math.sqrt(a) / 3.2)), hs = side / 2;
    const tx = c0[0] + ax * (far - hs - 1), tz = c0[1] + az * (far - hs - 1);
    const nx = -az, nz = ax;
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([u, v]) => [r1(tx + ax * u * hs + nx * v * hs), r1(tz + az * u * hs + nz * v * hs)]);
    const tower = { i: o.i + 5, o: ring, h: o.h, rs: 'pyramidal', rh: r1(o.h * 0.24), p: 1, t: 'c' };
    if (o.c) tower.c = o.c;
    tower.rc = '#5f9a84';
    towers.push(tower);
    o.h = r1(Math.min(30, o.h * 0.42));
  }
}
out.buildings = outlines.concat(partsRaw, towers);
console.log('church towers added', towers.length);

fs.mkdirSync(path.join(here, '../../public/data'), { recursive: true });
const file = path.join(here, '../../public/data/munich.json');
fs.writeFileSync(file, JSON.stringify(out));
console.log('buildings', outlines.length, 'parts', partsRaw.length, 'replaced outlines', replaced);
console.log('roads', out.roads.length, 'areas', out.areas.length, 'green', out.green.length, 'water', out.water.length, 'rails', out.rails.length, 'trees', out.trees.length / 2);
console.log('named landmarks', out.buildings.filter((b) => b.n).length, '| size MB', (fs.statSync(file).size / 1e6).toFixed(2), '| extent', HALF_W * 2, HALF_H * 2);
