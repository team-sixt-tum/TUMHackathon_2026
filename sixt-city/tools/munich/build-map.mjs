// Converts raw Overpass JSON (tools/<city>/raw/*.json) into a compact game map (public/data/<city>.json).
// usage: node tools/munich/build-map.mjs [munich|berlin|paris]
// usage: node tools/munich/build-map.mjs [munich|berlin|barcelona]
// usage: node tools/munich/build-map.mjs [munich|berlin|hamburg]
// usage: node tools/munich/build-map.mjs [munich|berlin|frankfurt]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const CITY = process.argv[2] || 'munich';
const CITIES = {
  // Area covered by the raw download. The origin stays at the centre of the original
  // 48.1285,11.563 - 48.1535,11.5985 box so game coordinates do not move when the box grows.
  munich: {
    dir: 'munich', raw: 'munich.json',
    bbox: { s: 48.1285, w: 11.5555, n: 48.158, e: 11.5985 },
    lat0: (48.1285 + 48.1535) / 2, lon0: (11.563 + 11.5985) / 2,
  },
  // Mitte / Tiergarten around the Brandenburger Tor (origin = the gate's centre)
  berlin: {
    dir: 'berlin', raw: 'berlin.json',
    bbox: { s: 52.507, w: 13.359, n: 52.525, e: 13.394 },
    lat0: 52.516275, lon0: 13.377704,
  },
  // Champs-Élysées / Place de l'Étoile (origin = the Arc de Triomphe)
  paris: {
    dir: 'paris', raw: 'paris.json',
    bbox: { s: 48.8643, w: 2.2852, n: 48.8802, e: 2.3158 },
    lat0: 48.873792, lon0: 2.295028,
  // Arc de Triomf / Passeig de Lluís Companys / Ciutadella / Eixample (origin = the arch's centre)
  barcelona: {
    dir: 'barcelona', raw: 'barcelona.json',
    bbox: { s: 41.3835, w: 2.1695, n: 41.398, e: 2.1925 },
    lat0: 41.391047, lon0: 2.180648,
    // the Eixample is mapped in many building:parts: keep them (and footways) only around the playable box
    detailBox: { minX: -620, maxX: 760, minZ: -580, maxZ: 500 },
  // Via dei Fori Imperiali between Piazza Venezia and the Colosseum (origin = Arco di Costantino)
  rome: {
    dir: 'rome', raw: 'rome.json',
    bbox: { s: 41.883, w: 12.474, n: 41.901, e: 12.502 },
    lat0: 41.88976, lon0: 12.49067,
  // Museumplein / canal ring around the Rijksmuseum (origin = the Rijksmuseum passage)
  amsterdam: {
    dir: 'amsterdam', raw: 'amsterdam-merged.json',
    bbox: { s: 52.3526, w: 4.8726, n: 52.3683, e: 4.8958 },
    lat0: 52.359996, lon0: 4.885239,
  // Lower Fifth Avenue / Greenwich Village (origin = Washington Square Arch)
  newyork: {
    dir: 'newyork', raw: 'newyork.json',
    bbox: { s: 40.7258, w: -74.0068, n: 40.7432, e: -73.9854 },
    lat0: 40.73116, lon0: -73.99707,
  // Altstadt around the Rathaus and the Binnenalster (origin = the Rathaus tower's centre)
  hamburg: {
    dir: 'hamburg', raw: 'hamburg.json',
    bbox: { s: 53.543, w: 9.976, n: 53.559, e: 10.008 },
    lat0: 53.5505243, lon0: 9.9925989,
  // Innenstadt / Bankenviertel down to the Main (origin = the Eschenheimer Turm)
  frankfurt: {
    dir: 'frankfurt', raw: 'frankfurt.json',
    bbox: { s: 50.101, w: 8.661, n: 50.1225, e: 8.697 },
    lat0: 50.116942, lon0: 8.679753,
  },
};
const cfg = CITIES[CITY];
if (!cfg) throw new Error(`unknown city ${CITY}`);
const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', cfg.dir);
const raw = JSON.parse(fs.readFileSync(path.join(here, 'raw', cfg.raw), 'utf8'));
const rels = JSON.parse(fs.readFileSync(process.env.RELS || path.join(here, 'raw/rels.json'), 'utf8'));

const BBOX = cfg.bbox;
const LAT0 = cfg.lat0;
const LON0 = cfg.lon0;
const MX = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const MZ = 111132;
const r1 = (v) => Math.round(v * 10) / 10;
const px = (lon) => r1((lon - LON0) * MX);
const pz = (lat) => r1(-(lat - LAT0) * MZ);
const MIN_X = px(BBOX.w), MAX_X = px(BBOX.e);
const MIN_Z = pz(BBOX.n), MAX_Z = pz(BBOX.s);
const HALF_W = Math.max(-MIN_X, MAX_X);
const HALF_H = Math.max(-MIN_Z, MAX_Z);

const unpx = (x) => x / MX + LON0;
const unpz = (z) => -z / MZ + LAT0;
const gkey = (g) => g.lat.toFixed(7) + ',' + g.lon.toFixed(7);

/**
 * Berlin: Straße des 17. Juni is mapped as two one-way carriageways a few metres apart. West of
 * `xSplit` they are merged into one wide two-way boulevard (like Munich's Ludwigstraße); east of
 * it both halves stay and split off the boulevard's end node. Nodes other ways share with the
 * removed carriageways are moved onto the new centre line, so the street network stays connected.
 * `ids` optionally restricts the merge to these OSM ways (e.g. leave junction fragments alone).
 */
function mergeDualCarriageway(elements, name, xSplit, box) {
  const inBox = (w) => !box || w.geometry.every((g) => { const x = (g.lon - LON0) * MX, z = -(g.lat - LAT0) * MZ; return x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ; });
  const ways = elements.filter((e) => e.type === 'way' && e.geometry && e.tags?.name === name && e.tags.highway && e.tags.oneway === 'yes' && inBox(e));
function mergeDualCarriageway(elements, name, xSplit, ids) {
  const ways = elements.filter((e) => e.type === 'way' && e.geometry && e.tags?.name === name && e.tags.highway && e.tags.oneway === 'yes' && (!ids || ids.has(e.id)));
  if (!ways.length) return;
  const toXZ = (g) => [(g.lon - LON0) * MX, -(g.lat - LAT0) * MZ];
  const dirOf = (w) => toXZ(w.geometry[w.geometry.length - 1])[0] - toXZ(w.geometry[0])[0];
  const chain = (list) => {
    const byStart = new Map(list.map((w) => [gkey(w.geometry[0]), w]));
    const ends = new Set(list.map((w) => gkey(w.geometry[w.geometry.length - 1])));
    let cur = list.find((w) => !ends.has(gkey(w.geometry[0])));
    const pts = [];
    const used = new Set();
    while (cur && !used.has(cur)) {
      used.add(cur);
      for (const g of cur.geometry) if (!pts.length || gkey(pts[pts.length - 1]) !== gkey(g)) pts.push(g);
      cur = byStart.get(gkey(cur.geometry[cur.geometry.length - 1]));
    }
    return pts;
  };
  const eastG = chain(ways.filter((w) => dirOf(w) > 0));
  const westG = chain(ways.filter((w) => dirOf(w) < 0));
  const east = eastG.map(toXZ);
  const west = westG.map(toXZ);
  const nearestOn = (p, line) => {
    let best = null, bd = Infinity;
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, az] = line[i], [bx, bz] = line[i + 1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / l2)) : 0;
      const q = [ax + dx * t, az + dz * t];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < bd) { bd = d; best = q; }
    }
    return { q: best, d: bd };
  };
  // centre points for every vertex west of the split (both halves)
  const mids = [];
  const remap = new Map();
  for (const [g, p, other] of [...eastG.map((g, i) => [g, east[i], west]), ...westG.map((g, i) => [g, west[i], east])]) {
    if (p[0] >= xSplit) continue;
    const { q, d } = nearestOn(p, other);
    if (d > 30) continue;
    const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    mids.push({ m, keys: [gkey(g)] });
  }
  // split node on the centre line at xSplit
  const eSplit = nearestOn([xSplit, east.find((p) => p[0] >= xSplit)?.[1] ?? 0], east).q;
  const wSplit = nearestOn(eSplit, west).q;
  const M = [(eSplit[0] + wSplit[0]) / 2, (eSplit[1] + wSplit[1]) / 2];
  mids.sort((a, b) => a.m[0] - b.m[0]);
  const centre = [];
  for (const mid of mids) {
    const last = centre[centre.length - 1];
    if (last && Math.hypot(last.m[0] - mid.m[0], last.m[1] - mid.m[1]) < 4) last.keys.push(...mid.keys);
    else centre.push({ m: mid.m.slice(), keys: mid.keys.slice() });
  }
  if (centre.length && Math.hypot(centre[centre.length - 1].m[0] - M[0], centre[centre.length - 1].m[1] - M[1]) < 4) centre[centre.length - 1].m = M;
  else centre.push({ m: M, keys: [] });
  const geo = ([x, z]) => ({ lat: unpz(z), lon: unpx(x) });
  for (const c of centre) for (const k of c.keys) remap.set(k, geo(c.m));
  const Mg = geo(M);
  const base = ways.find((w) => dirOf(w) > 0).tags;
  const tags = { ...base, lanes: '6', width: '22' };
  delete tags.oneway;
  delete tags['lanes:forward'];
  delete tags['turn:lanes'];
  const newWays = [{ type: 'way', id: 9e12 + 1, tags, geometry: centre.map((c) => geo(c.m)) }];
  // remaining halves east of the split, starting / ending at the boulevard's end node
  const eastRest = [Mg, ...eastG.filter((g, i) => east[i][0] >= xSplit && Math.hypot(east[i][0] - M[0], east[i][1] - M[1]) > 3)];
  const westRest = [...westG.filter((g, i) => west[i][0] >= xSplit && Math.hypot(west[i][0] - M[0], west[i][1] - M[1]) > 3), Mg];
  newWays.push({ type: 'way', id: 9e12 + 2, tags: { ...base }, geometry: eastRest });
  newWays.push({ type: 'way', id: 9e12 + 3, tags: { ...ways.find((w) => dirOf(w) < 0).tags }, geometry: westRest });
  // the remaining halves keep their original nodes, so only nodes west of the split move
  const removed = new Set(ways);
  for (let i = elements.length - 1; i >= 0; i--) if (removed.has(elements[i])) elements.splice(i, 1);
  let moved = 0;
  for (const e of elements) {
    if (e.type !== 'way' || !e.geometry || !e.tags?.highway) continue;
    e.geometry = e.geometry.map((g) => {
      if (!g) return g;
      const r = remap.get(gkey(g));
      if (r) moved++;
      return r ?? g;
    });
  }
  elements.push(...newWays);
  console.log(`merged ${name}: ${ways.length} one-way pieces -> boulevard of ${centre.length} nodes, ${moved} shared nodes moved`);
}

/**
 * Rome: Via dei Fori Imperiali is mapped as a patchwork of service ways (closed to private cars,
 * partly split into one-way halves). All its pieces are replaced by one wide two-way boulevard
 * along `centre` ([x, z] game metres); nodes other ways share with the removed pieces move onto
 * the new centre line so the street network stays connected.
 */
function replaceWithBoulevard(elements, name, centre, extraTags) {
  const ways = elements.filter((e) => e.type === 'way' && e.geometry && e.tags?.name === name && e.tags.highway);
  if (!ways.length) return;
  const toXZ = (g) => [(g.lon - LON0) * MX, -(g.lat - LAT0) * MZ];
  const geo = ([x, z]) => ({ lat: unpz(z), lon: unpx(x) });
  const nearestOn = (p) => {
    let best = null, bd = Infinity;
    for (let i = 0; i < centre.length - 1; i++) {
      const [ax, az] = centre[i], [bx, bz] = centre[i + 1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / l2)) : 0;
      const q = [ax + dx * t, az + dz * t];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  };
  const removed = new Set(ways);
  const keys = new Set();
  for (const w of ways) for (const g of w.geometry) if (g) keys.add(gkey(g));
  for (let i = elements.length - 1; i >= 0; i--) if (removed.has(elements[i])) elements.splice(i, 1);
  let moved = 0;
  for (const e of elements) {
    if (e.type !== 'way' || !e.geometry || !e.tags?.highway) continue;
    e.geometry = e.geometry.map((g) => {
      if (!g || !keys.has(gkey(g))) return g;
      moved++;
      return geo(nearestOn(toXZ(g)));
    });
  }
  elements.push({ type: 'way', id: 9e12 + 11, tags: { highway: 'secondary', name, ...extraTags }, geometry: centre.map(geo) });
  console.log(`replaced ${name}: ${ways.length} pieces -> boulevard of ${centre.length} nodes, ${moved} shared nodes moved`);
}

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

if (CITY === 'berlin') mergeDualCarriageway(raw.elements, 'Straße des 17. Juni', -150);
// Paris: Haussmann blocks carry grey zinc mansards when OSM has no roof colour
const PARIS_ZINC = ['#5f666c', '#6b7177', '#575e64', '#737a80', '#646a6e'];
const parisRoofs = (b) => {
  if (CITY !== 'paris' || b.rc || b.t || b.k === 'roof' || ['dome', 'onion', 'flat'].includes(b.rs)) return b;
  b.rc = PARIS_ZINC[Math.floor(hash(b.i + 31) * PARIS_ZINC.length)];
  return b;
};
// Barcelona: Passeig de Sant Joan between Plaça de Tetuan and the Arc de Triomf
if (CITY === 'barcelona') mergeDualCarriageway(raw.elements, 'Passeig de Sant Joan', -95, { minX: -345, maxX: -60, minZ: -350, maxZ: -50 });
if (CITY === 'rome') {
  // Piazza Venezia -> Colosseum, ending on the axis of the Arco di Costantino (the run curves
  // off it through the arch)
  replaceWithBoulevard(raw.elements, 'Via dei Fori Imperiali', [
    [-602, -636], [-586, -627], [-574, -613], [-562, -599], [-550, -583], [-526, -564],
    [-491, -538], [-412, -480], [-383, -458], [-361, -442], [-332, -417], [-301, -393], [-271, -369],
    [-243, -350], [-212, -329], [-181, -309], [-146, -280], [-118, -258], [-90, -236], [-58, -210],
    [-24, -186], [2, -176], [20, -168], [32, -156], [44, -136],
  ], { lanes: '6', width: '22' });
// Hamburg: Ballindamm's two carriageways along the Binnenalster become one boulevard up to the
// Glockengießerwall junction
if (CITY === 'hamburg') {
  mergeDualCarriageway(raw.elements, 'Ballindamm', 465, new Set([
    // south-west bound (Alster side) and north-east bound carriageways
    551284796, 551288836, 551288835, 487385465, 1358423845, 1358423846,
    24407070, 863852249, 551288838, 551288837, 189775477, 186714394, 186714395,
  ]));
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
    parisRoofs(b);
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
      if (b) parisRoofs(b);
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
  // Berlin
  [/^Brandenburger Tor$/, '#dccdaa', null], [/Reichstag/, '#cfc4ad', '#6d7476'], [/Hotel Adlon/, '#e6dcc6', '#5f6466'],
  [/Haus Liebermann|Haus Sommer/, '#e8dfcc', '#62686a'], [/Akademie der Künste/, '#d6d2c8', null],
];
if (cfg.detailBox) {
  const P = cfg.detailBox;
  const inside = (r) => { for (let i = 0; i < r.p.length; i += 2) if (r.p[i] >= P.minX && r.p[i] <= P.maxX && r.p[i + 1] >= P.minZ && r.p[i + 1] <= P.maxZ) return true; return false; };
  out.roads = out.roads.filter((r) => r.c !== 4 || inside(r));
  for (let i = partsRaw.length - 1; i >= 0; i--) {
    const [x, z] = centroid(partsRaw[i].o);
    if (x < P.minX || x > P.maxX || z < P.minZ || z > P.maxZ) partsRaw.splice(i, 1);
  }
}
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

if (CITY === 'newyork') (await import('../newyork/style.mjs')).styleNewYork(out, { minX: -480, maxX: 720, minZ: -980, maxZ: 280 }, path.join(here, '../..'));
fs.mkdirSync(path.join(here, '../../public/data'), { recursive: true });
const file = path.join(here, `../../public/data/${CITY}.json`);
fs.writeFileSync(file, JSON.stringify(out));
console.log('buildings', outlines.length, 'parts', partsRaw.length, 'replaced outlines', replaced);
console.log('roads', out.roads.length, 'areas', out.areas.length, 'green', out.green.length, 'water', out.water.length, 'rails', out.rails.length, 'trees', out.trees.length / 2);
console.log('named landmarks', out.buildings.filter((b) => b.n).length, '| size MB', (fs.statSync(file).size / 1e6).toFixed(2), '| extent', HALF_W * 2, HALF_H * 2);
