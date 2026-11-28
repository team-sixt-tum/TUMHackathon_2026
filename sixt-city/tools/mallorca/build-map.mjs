// Converts raw Overpass JSON (tools/mallorca/raw/*.json) into a compact game map
// (public/data/mallorca.json): Palma de Mallorca Airport (Son Sant Joan) landside, the terminal,
// its aprons, taxiways, runways and aircraft stands. Same format as public/data/munich.json plus
// an `aero` block and car-park `lots`.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(fs.readFileSync(path.join(here, 'raw/mallorca.json'), 'utf8'));
const rels = JSON.parse(fs.readFileSync(path.join(here, 'raw/rels.json'), 'utf8'));

// Area covered by the raw download; the origin sits in front of the terminal (car park P-General).
const BBOX = { s: 39.536, w: 2.712, n: 39.558, e: 2.752 };
const LAT0 = 39.547;
const LON0 = 2.729;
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
/** Big-box airport / industrial buildings: flat roofs */
const FLATROOF = new Set(['transportation', 'airport', 'terminal', 'hangar', 'industrial', 'commercial', 'retail', 'warehouse', 'office', 'parking', 'public', 'train_station', 'government', 'military', 'construction', 'hotel', 'fire_station']);

/** Real-world heights for the airport landmarks (OSM leaves them untagged) */
const HEIGHT = {
  200590950: { h: 24, c: '#f3f1ec', rc: '#d9dcdf', t: 'a' }, // main terminal hall
  200584925: { h: 16, c: '#f1efe9', rc: '#d6d9dc', t: 'a' }, // Module B
  200590969: { h: 15, c: '#f1efe9', rc: '#d6d9dc', t: 'a' }, // Module D
  200584938: { h: 15, c: '#f1efe9', rc: '#d6d9dc', t: 'a' }, // Module C
  872241470: { h: 18, c: '#f1efe9', rc: '#d6d9dc', t: 'a' }, // terminal north wing
  24415999: { h: 21, c: '#e9e4da', rc: '#bdbab4', t: 'p' }, // Pàrquing General (7 decks)
};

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
  const flatRoof = FLATROOF.has(kind) || t.aeroway === 'terminal' || t.aeroway === 'hangar';
  if (h == null) {
    if (levels != null) h = Math.max(3, levels * 3.3) + (rh ?? (rs && rs !== 'flat' ? 3 : 1.2));
    else if (SMALL.has(kind) || kind === 'roof') h = kind === 'roof' ? 4.2 : 3.2;
    else if (a < 30) h = 4;
    else if (kind === 'hangar' || t.aeroway === 'hangar') h = 16 + Math.floor(rnd * 3) * 2;
    else if (flatRoof) h = 9 + Math.floor(rnd * 4) * 2.5;
    // Mallorcan villas and fincas: two storeys, mostly flat terraces
    else h = isPart ? 8 : 6.8 + Math.floor(rnd * 3) * 2.6;
  }
  let mh = num(t.min_height) ?? 0;
  const ml = num(t['building:min_level']);
  if (!mh && ml) mh = ml * 3.3;
  if (kind === 'roof' && !mh) mh = Math.max(0, h - 0.5);
  if (mh >= h) mh = Math.max(0, h - 0.5);
  if (!rs) {
    if (kind === 'roof' || SMALL.has(kind) || flatRoof || h < 6) rs = 'flat';
    // ~45 % of the houses get a terracotta hip roof, the rest flat Mediterranean roof terraces
    else rs = rnd < 0.45 ? 'hipped' : 'flat';
  }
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
  if (t.name && (t.aeroway || t.amenity || t.tourism || t.historic || /SIXT|Pàrquing|AENA|bombers/i.test(t.name))) b.n = t.name;
  if (kind === 'hangar' || t.aeroway === 'hangar') b.t = 'h';
  if (t.aeroway === 'tower' || t.man_made === 'tower') b.t = 'm';
  const fix = HEIGHT[id];
  if (fix) {
    b.h = fix.h; b.c = fix.c; b.rc = fix.rc; b.t = fix.t; b.rs = 'flat';
    delete b.rh; delete b.mh;
  }
  return b;
}

const out = {
  meta: {
    lat0: LAT0, lon0: LON0, halfW: r1(HALF_W), halfH: r1(HALF_H),
    minX: r1(MIN_X), maxX: r1(MAX_X), minZ: r1(MIN_Z), maxZ: r1(MAX_Z),
    attribution: '© OpenStreetMap contributors (ODbL)',
  },
  buildings: [], roads: [], areas: [], green: [], water: [], rails: [], trees: [],
  lots: [],
  aero: { aprons: [], taxiways: [], runways: [], stands: [], bridges: [] },
};

// airport roads are almost all untagged `service` ways: the main loops become drivable streets
const DRIVE = {
  motorway: 2, motorway_link: 2, trunk: 2, trunk_link: 2, primary: 2, primary_link: 2,
  secondary: 2, secondary_link: 2, tertiary: 2, tertiary_link: 2, unclassified: 2,
  residential: 1, living_street: 1, service: 1, pedestrian: 3,
};
const WALK = { footway: 4, path: 4, cycleway: 4, bridleway: 4, track: 4 };
const relWayIds = new Set();
for (const r of rels.elements) for (const m of r.members || []) if (m.type === 'way' && r.tags?.aeroway !== 'aerodrome') relWayIds.add(m.ref);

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
  if (t.aeroway) {
    const pts = flat(g);
    if (pts.length < 4 || !inView(pts)) continue;
    if (t.aeroway === 'apron' && isClosed(g)) out.aero.aprons.push({ o: closeRing(pts) });
    else if (t.aeroway === 'taxiway') out.aero.taxiways.push({ p: pts, w: r1(num(t.width) ?? 18) });
    else if (t.aeroway === 'runway' && !isClosed(g)) {
      out.aero.runways.push({ p: pts, w: r1(num(t.width) ?? 45), d: t.runway === 'displaced_threshold' ? 1 : 0, ref: t.ref || '' });
    } else if (t.aeroway === 'parking_position') out.aero.stands.push({ p: pts, ref: t.ref || '' });
    else if (t.aeroway === 'jet_bridge') out.aero.bridges.push(pts);
    continue;
  }
  if (t.amenity === 'parking' && isClosed(g)) {
    if (t.parking === 'multi-storey' || t.parking === 'underground' || (num(t.layer) ?? 0) !== 0) continue;
    const ring = closeRing(flat(g));
    if (ring.length >= 6 && inView(ring) && Math.abs(area(ring)) > 60) {
      const lot = { o: ring };
      if (t.name) lot.n = t.name;
      out.lots.push(lot);
    }
    continue;
  }
  if (t.highway) {
    const hw = t.highway;
    const layer = num(t.layer) ?? 0;
    if (t.tunnel && t.tunnel !== 'no') continue;
    if (t.covered === 'yes' && hw !== 'service') continue;
    // flat world: no flyovers, no underpasses, nothing indoors (the departures kerb is tagged
    // level=2 without a layer: it is the terminal's front road and stays)
    // Main-road flyovers (layer 1) are flattened into at-grade roads so the network stays connected.
    const mainRoad = DRIVE[hw] === 2;
    if (layer < 0 || (layer > 0 && !(mainRoad && layer === 1)) || t.indoor === 'yes' || (num(t.level) ?? 0) < 0) continue;
    if (t.level != null && DRIVE[hw] == null) continue;
    if (t.area === 'yes' && isClosed(g)) {
      if (hw === 'pedestrian' || hw === 'footway') {
        const ring = closeRing(flat(g));
        if (ring.length >= 6 && inView(ring)) out.areas.push({ o: ring });
      }
      continue;
    }
    let cls = DRIVE[hw] ?? WALK[hw];
    if (cls == null) continue;
    // car-park aisles and driveways: the lots are drawn as asphalt polygons instead
    if (hw === 'service' && (t.service === 'parking_aisle' || t.service === 'driveway' || t.service === 'drive-through' || t.access === 'private' && t.service)) cls = 0;
    const pts = flat(g);
    if (pts.length < 4 || !inView(pts)) continue;
    const lanes = num(t.lanes);
    let w;
    if (cls === 2) w = Math.max(hw.endsWith('_link') ? 4.5 : 7, (lanes || 2) * 3.3 + 0.6);
    else if (cls === 1) w = t.oneway === 'yes' ? Math.max(4.5, (lanes || 1) * 3.4 + 0.4) : Math.max(6, (lanes || 2) * 3);
    else if (cls === 0) w = t.service === 'parking_aisle' ? 5 : 3.8;
    else if (cls === 3) w = 7;
    else w = hw === 'path' ? 1.8 : 2.4;
    if (num(t.width) && cls !== 4) w = Math.min(22, Math.max(w, num(t.width)));
    const r = { p: pts, w: r1(w), c: cls };
    if (t.name) r.n = t.name;
    else if (t.ref) r.n = t.ref;
    if (t.oneway === 'yes') r.o = 1;
    if (lanes) r.l = lanes;
    if (cls === 4 && (t.surface === 'asphalt' || t.surface === 'paving_stones' || hw === 'cycleway')) r.s = 1;
    out.roads.push(r);
    continue;
  }
  if (relWayIds.has(e.id) && !t.leisure && !t.landuse && !t.natural) continue;
  if (!isClosed(g)) continue;
  const ring = closeRing(flat(g));
  if (ring.length < 6 || !inView(ring)) continue;
  if (t.natural === 'water' || t.waterway === 'riverbank') {
    if (t.tunnel || t.covered === 'yes' || t.intermittent === 'yes') continue;
    out.water.push({ o: ring });
  } else if (t.leisure || t.landuse || t.natural) {
    // k: 1 lawn, 2 wood / pine grove, 3 pitch, 4 dry scrub & fields (Mediterranean garrigue)
    const k = t.natural === 'wood' || t.landuse === 'forest' ? 2
      : t.leisure === 'pitch' || t.leisure === 'playground' ? 3
      : t.natural === 'scrub' || t.natural === 'grassland' || t.landuse === 'farmland' || t.landuse === 'meadow' || t.landuse === 'orchard' ? 4
      : 1;
    out.green.push({ o: ring, k });
  }
}

for (const r of rels.elements) {
  const t = r.tags || {};
  if (!r.members || t.aeroway === 'aerodrome') continue;
  const outers = rings(r.members, 'outer');
  const inners = rings(r.members, 'inner');
  if (!outers.length) continue;
  for (const o of outers) {
    if (!inView(o, 0)) continue;
    const hs = inners.filter((h) => { const c = centroid(h); return inPoly(c[0], c[1], o) || inPoly(h[0], h[1], o); });
    if (t.building || t['building:part']) {
      const b = building(r.id * 7 + out.buildings.length, t, o, hs);
      if (b) (b.p ? partsRaw : outlines).push(b);
    } else if (t.aeroway === 'apron') {
      out.aero.aprons.push(hs.length ? { o, hs } : { o });
    } else if (t.natural === 'water') {
      out.water.push(hs.length ? { o, hs } : { o });
    } else if (t.leisure) {
      out.green.push(hs.length ? { o, hs, k: 1 } : { o, k: 1 });
    } else if (t.highway === 'pedestrian') {
      out.areas.push(hs.length ? { o, hs } : { o });
    } else if (t.amenity === 'parking' && t.parking !== 'multi-storey') {
      out.lots.push({ o });
    }
  }
}

// Outlines modelled in detail by building:part are replaced by their parts.
const bb = (a) => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < a.length; i += 2) { x0 = Math.min(x0, a[i]); x1 = Math.max(x1, a[i]); z0 = Math.min(z0, a[i + 1]); z1 = Math.max(z1, a[i + 1]); } return [x0, z0, x1, z1]; };
const partInfo = partsRaw.map((p) => ({ p, c: centroid(p.o), a: Math.abs(area(p.o)) }));
let replaced = 0;
for (const o of outlines) {
  const [x0, z0, x1, z1] = bb(o.o);
  let cover = 0;
  const mine = [];
  for (const pi of partInfo) {
    if (pi.c[0] < x0 || pi.c[0] > x1 || pi.c[1] < z0 || pi.c[1] > z1) continue;
    if (inPoly(pi.c[0], pi.c[1], o.o)) { cover += pi.p.mh ? 0 : pi.a; mine.push(pi); }
  }
  const a = Math.abs(area(o.o));
  if (mine.length && cover > a * 0.55) {
    o.x = 1;
    replaced++;
    for (const pi of mine) { if (!pi.p.c && o.c) pi.p.c = o.c; if (!pi.p.rc && o.rc) pi.p.rc = o.rc; }
  }
}
// drop car-park canopies that sit on top of terminal / multi-storey outlines
out.buildings = outlines.concat(partsRaw);

fs.mkdirSync(path.join(here, '../../public/data'), { recursive: true });
const file = path.join(here, '../../public/data/mallorca.json');
fs.writeFileSync(file, JSON.stringify(out));
console.log('buildings', outlines.length, 'parts', partsRaw.length, 'replaced outlines', replaced);
console.log('roads', out.roads.length, 'areas', out.areas.length, 'green', out.green.length, 'water', out.water.length, 'trees', out.trees.length / 2, 'lots', out.lots.length);
console.log('aprons', out.aero.aprons.length, 'taxiways', out.aero.taxiways.length, 'runways', out.aero.runways.length, 'stands', out.aero.stands.length, 'bridges', out.aero.bridges.length);
console.log('size MB', (fs.statSync(file).size / 1e6).toFixed(2), '| extent', HALF_W * 2, HALF_H * 2);
