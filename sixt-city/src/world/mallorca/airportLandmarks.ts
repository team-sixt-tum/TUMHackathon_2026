import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { hash } from '../munich/geometry';
import { refreshTextureOnFontReady } from '../munich/viceCityProps';

const SIXT_ORANGE = '#ff5f00';
const MARES = '#d8b77e'; // Mallorcan marès sandstone

function textTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  font?: string
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const paint = () => {
    ctx.clearRect(0, 0, w, h);
    draw(ctx, w, h);
  };
  paint();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (font) refreshTextureOnFontReady(font, paint, t);
  return t;
}

/* ================================================================ control tower */

/**
 * Son Sant Joan control tower: white fluted concrete shaft, a balcony ring, the faceted green-tinted
 * glass cab with its overhanging roof, antenna mast and radar dome.
 */
export function buildControlTower(x: number, z: number, physics: PhysicsWorld, collide: boolean): THREE.Group {
  const g = new THREE.Group();
  g.name = 'ControlTower';
  g.position.set(x, 0, z);
  const concrete = new THREE.MeshStandardMaterial({ color: '#eceae4', roughness: 0.75 });
  const dark = new THREE.MeshStandardMaterial({ color: '#30353c', roughness: 0.5, metalness: 0.5 });
  const glass = new THREE.MeshStandardMaterial({
    color: '#1d4a4f',
    roughness: 0.06,
    metalness: 0.9,
    emissive: '#0d2a2c',
    emissiveIntensity: 0.35,
  });
  const H = 41;
  // flared base podium
  const base = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 7.2, 4.2, 16), concrete);
  base.position.y = 2.1;
  g.add(base);
  // fluted shaft: a cylinder with 12 shallow ribs
  const shaftGeo = new THREE.CylinderGeometry(3.1, 3.7, H - 4, 48, 1);
  const sp = shaftGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < sp.count; i++) {
    const px = sp.getX(i);
    const pz = sp.getZ(i);
    const a = Math.atan2(pz, px);
    const k = 1 + 0.045 * Math.max(0, Math.cos(a * 12));
    sp.setX(i, px * k);
    sp.setZ(i, pz * k);
  }
  shaftGeo.computeVertexNormals();
  const shaft = new THREE.Mesh(shaftGeo, concrete);
  shaft.position.y = 4 + (H - 4) / 2;
  g.add(shaft);
  // orange obstruction bands near the top
  for (const y of [H - 7, H - 4.5]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(3.25, 3.25, 0.9, 32), new THREE.MeshStandardMaterial({ color: '#e8541c', roughness: 0.6 }));
    band.position.y = y;
    g.add(band);
  }
  // balcony + cab
  const balcony = new THREE.Mesh(new THREE.CylinderGeometry(7.4, 6.6, 1.0, 10), concrete);
  balcony.position.y = H + 0.5;
  g.add(balcony);
  const cabGeo = new THREE.CylinderGeometry(7.2, 6.2, 4.8, 10, 1, true);
  const cab = new THREE.Mesh(cabGeo, glass);
  cab.position.y = H + 3.4;
  g.add(cab);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 10;
    const mull = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.8, 0.22), dark);
    mull.position.set(Math.cos(a) * 6.75, H + 3.4, Math.sin(a) * 6.75);
    g.add(mull);
  }
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(8.1, 7.5, 0.9, 10), concrete);
  roof.position.y = H + 6.25;
  g.add(roof);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.6, 1.8, 10), concrete);
  cap.position.y = H + 7.6;
  g.add(cap);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 9, 6), dark);
  mast.position.set(1.2, H + 12.8, 0);
  g.add(mast);
  const radar = new THREE.Mesh(new THREE.SphereGeometry(1.5, 14, 10), new THREE.MeshStandardMaterial({ color: '#f5f5f2', roughness: 0.4 }));
  radar.position.set(-1.6, H + 9.6, 0.4);
  g.add(radar);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff3020', toneMapped: false }));
  beacon.position.set(1.2, H + 17.4, 0);
  g.add(beacon);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  if (collide) physics.addStaticCylinder(x, 6, z, 6, 7.0);
  return g;
}

/* ================================================================ terminal dressing */

export interface FacadeSpot {
  /** centre of the wall segment at the ground */
  x: number;
  z: number;
  /** outward normal */
  nx: number;
  nz: number;
  /** usable wall length */
  len: number;
  /** wall height */
  h: number;
}

/**
 * Forecourt dressing on the terminal's land-side facade: the illuminated "AEROPORT DE PALMA"
 * lettering on the roof fascia, a cantilevered white departures canopy with its SALIDAS /
 * DEPARTURES fascia, and orange SIXT way-finding totems.
 */
export function buildTerminalDressing(f: FacadeSpot): THREE.Group {
  const g = new THREE.Group();
  g.name = 'TerminalDressing';
  const yaw = Math.atan2(f.nx, f.nz);
  g.position.set(f.x, 0, f.z);
  g.rotation.y = yaw; // local +Z = outward, local +X along the facade

  // 1. roof lettering
  const signLen = Math.min(78, f.len * 0.72);
  const signTex = textTexture(
    2048,
    160,
    (ctx, w, h) => {
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 112px Inter, "Helvetica Neue", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('AEROPORT DE PALMA DE MALLORCA', w / 2, h / 2 + 6);
    },
    '800 112px Inter'
  );
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(signLen, signLen * (160 / 2048)),
    new THREE.MeshBasicMaterial({ map: signTex, transparent: true, toneMapped: false, color: new THREE.Color('#dfe9f2'), depthWrite: false })
  );
  sign.position.set(0, f.h - 2.4, 0.35);
  g.add(sign);
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(f.len * 0.98, 2.2, 0.6), new THREE.MeshStandardMaterial({ color: '#f5f5f3', roughness: 0.5 }));
  fascia.position.set(0, f.h - 0.6, 0.1);
  g.add(fascia);

  // 2. cantilevered departures canopy (columns stand against the facade, clear of the kerb lanes)
  const depth = 11;
  const canopyLen = f.len * 0.92;
  const canopyMat = new THREE.MeshStandardMaterial({ color: '#fbfbf9', roughness: 0.45 });
  const slab = new THREE.Mesh(new THREE.BoxGeometry(canopyLen, 0.55, depth), canopyMat);
  slab.position.set(0, 8.6, depth / 2);
  slab.castShadow = true;
  slab.receiveShadow = true;
  g.add(slab);
  const under = new THREE.Mesh(new THREE.PlaneGeometry(canopyLen, depth), new THREE.MeshStandardMaterial({ color: '#d8dde2', roughness: 0.6 }));
  under.rotation.x = Math.PI / 2;
  under.position.set(0, 8.31, depth / 2);
  g.add(under);
  const fasciaTex = textTexture(
    2048,
    96,
    (ctx, w, h) => {
      ctx.fillStyle = '#1c2a44';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffd23f';
      ctx.font = '800 58px Inter, Arial, sans-serif';
      ctx.textBaseline = 'middle';
      const items = ['✈  SORTIDES', 'SALIDAS', 'DEPARTURES', 'ABFLUG', '🚗  SIXT RENT A CAR  →'];
      const step = w / items.length;
      items.forEach((t, i) => {
        ctx.fillStyle = t.includes('SIXT') ? SIXT_ORANGE : '#ffd23f';
        ctx.textAlign = 'center';
        ctx.fillText(t, step * (i + 0.5), h / 2 + 2);
      });
    },
    '800 58px Inter'
  );
  const fasciaBand = new THREE.Mesh(
    new THREE.PlaneGeometry(canopyLen, 0.9),
    new THREE.MeshBasicMaterial({ map: fasciaTex, toneMapped: false, color: new THREE.Color('#e8e8e8') })
  );
  fasciaBand.position.set(0, 8.6, depth + 0.29);
  g.add(fasciaBand);
  // tapered columns + diagonal ties against the facade
  const colGeo = new THREE.CylinderGeometry(0.28, 0.4, 8.4, 10);
  colGeo.translate(0, 4.2, 0);
  const tieGeo = new THREE.CylinderGeometry(0.06, 0.06, Math.hypot(depth - 1, 3.2), 6);
  const colMat = new THREE.MeshStandardMaterial({ color: '#e6e8ea', roughness: 0.4, metalness: 0.5 });
  for (let s = -canopyLen / 2 + 4; s <= canopyLen / 2 - 4; s += 12) {
    const col = new THREE.Mesh(colGeo, colMat);
    col.position.set(s, 0, 0.9);
    col.castShadow = true;
    g.add(col);
    const tie = new THREE.Mesh(tieGeo, colMat);
    tie.position.set(s, 8.6 + 1.6, depth / 2 + 0.4);
    tie.rotation.x = -Math.atan2(3.2, depth - 1);
    g.add(tie);
  }
  return g;
}

/* ================================================================ MALLORCA letters */

/** Big colourful walk-around "MALLORCA" letters on a sandstone plinth: the island's photo spot */
export function buildMallorcaLetters(x: number, z: number, yaw: number, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'MallorcaLetters';
  g.position.set(x, 0, z);
  g.rotation.y = yaw;
  const word = 'MALLORCA';
  const colors = ['#ff5f00', '#00a6b4', '#ffcc1a', '#e8304a', '#2f6fdb', '#ff5f00', '#18a058', '#ffcc1a'];
  const H = 2.6;
  const plinthW = word.length * 1.95 + 1.6;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(plinthW, 0.5, 2.4), new THREE.MeshStandardMaterial({ color: MARES, roughness: 0.85 }));
  plinth.position.y = 0.25;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  g.add(plinth);
  const UX = 0.36;
  const UY = H / 5;
  for (let i = 0; i < word.length; i++) {
    // block letters from a simple stroke font on a 4 x 5 grid
    const mat = new THREE.MeshStandardMaterial({ color: colors[i], roughness: 0.35, metalness: 0.05 });
    const ls = new THREE.Group();
    for (const [x0, y0, x1, y1] of LETTER_STROKES[word[i]]) {
      const dx = (x1 - x0) * UX;
      const dy = (y1 - y0) * UY;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.42, Math.hypot(dx, dy) + 0.42, 0.55), mat);
      bar.position.set(((x0 + x1) / 2) * UX - 0.72, ((y0 + y1) / 2) * UY + 0.71, 0);
      bar.rotation.z = -Math.atan2(dx, dy);
      bar.castShadow = true;
      ls.add(bar);
    }
    ls.position.x = -plinthW / 2 + 1.25 + i * 1.95;
    g.add(ls);
  }
  // collision: letters and plinth as one block
  physics.addStaticBox(x, 1.5, z, plinthW / 2, 1.5, 1.2, 0.5, 0.05, yaw);
  return g;
}

/** Stroke "font": segments on a 0..4 (x) by 0..5 (y) grid */
const LETTER_STROKES: Record<string, Array<[number, number, number, number]>> = {
  M: [[0, 0, 0, 5], [4, 0, 4, 5], [0, 5, 2, 2.5], [2, 2.5, 4, 5]],
  A: [[0, 0, 2, 5], [2, 5, 4, 0], [1, 2, 3, 2]],
  L: [[0, 0, 0, 5], [0, 0, 3.6, 0]],
  O: [[0, 0, 0, 5], [4, 0, 4, 5], [0, 0, 4, 0], [0, 5, 4, 5]],
  R: [[0, 0, 0, 5], [0, 5, 3.6, 5], [3.6, 5, 3.6, 2.6], [0, 2.6, 3.6, 2.6], [1.4, 2.6, 4, 0]],
  C: [[0, 0, 0, 5], [0, 0, 4, 0], [0, 5, 4, 5]],
};

/* ================================================================ Porta de Mallorca */

export interface GateSpec {
  x: number;
  z: number;
  /** local +Z points back down the run (towards the arriving cars) */
  yaw: number;
  /** clear width of the arch opening */
  archWidth: number;
  archHeight: number;
  depth: number;
}

/**
 * "Porta de Mallorca": a marès sandstone triumphal gate spanning the airport exit road, with a
 * terracotta cornice, a tiled attic carrying "BENVINGUTS A MALLORCA", two flanking palms and
 * lanterns. The Item Drive's finish line sits in its arch (like the Siegestor in Munich).
 */
export function buildPortaMallorca(spec: GateSpec, physics: PhysicsWorld): { group: THREE.Group; keepClear: Array<{ x: number; z: number; r: number }> } {
  const g = new THREE.Group();
  g.name = 'PortaDeMallorca';
  g.position.set(spec.x, 0, spec.z);
  g.rotation.y = spec.yaw;
  const W = spec.archWidth;
  const pier = 6.2;
  const total = W + pier * 2;
  const H = 17.5;
  const D = spec.depth;
  const springY = spec.archHeight - W / 2;
  const stone = new THREE.MeshStandardMaterial({ color: MARES, roughness: 0.88 });
  const stoneDark = new THREE.MeshStandardMaterial({ color: '#b8955f', roughness: 0.9 });
  const terracotta = new THREE.MeshStandardMaterial({ color: '#b65a36', roughness: 0.8 });

  // body with the round arch cut out
  const shape = new THREE.Shape();
  shape.moveTo(-total / 2, 0);
  shape.lineTo(total / 2, 0);
  shape.lineTo(total / 2, H - 3.2);
  shape.lineTo(-total / 2, H - 3.2);
  shape.lineTo(-total / 2, 0);
  const hole = new THREE.Path();
  hole.moveTo(-W / 2, 0);
  hole.lineTo(-W / 2, springY);
  hole.absarc(0, springY, W / 2, Math.PI, 0, true);
  hole.lineTo(W / 2, 0);
  hole.lineTo(-W / 2, 0);
  shape.holes.push(hole);
  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: D, bevelEnabled: false, curveSegments: 24 });
  bodyGeo.translate(0, 0, -D / 2);
  const body = new THREE.Mesh(bodyGeo, stone);
  g.add(body);
  // rusticated plinth on both piers
  for (const sx of [-1, 1]) {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(pier + 0.5, 2.2, D + 0.5), stoneDark);
    plinth.position.set(sx * (W / 2 + pier / 2), 1.1, 0);
    g.add(plinth);
    // pilasters
    for (const px of [W / 2 + 0.7, W / 2 + pier - 0.7]) {
      for (const pz of [-1, 1]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.9, H - 6, 0.4), stone);
        pil.position.set(sx * px, 2.2 + (H - 6) / 2, pz * (D / 2 + 0.2));
        g.add(pil);
      }
    }
    // niche with a stone urn
    for (const pz of [-1, 1]) {
      const niche = new THREE.Mesh(new THREE.BoxGeometry(2.0, 3.6, 0.3), stoneDark);
      niche.position.set(sx * (W / 2 + pier / 2), 6.2, pz * (D / 2 + 0.05));
      g.add(niche);
    }
  }
  // keystone and archivolt
  const key = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.6, D + 0.4), stoneDark);
  key.position.set(0, springY + W / 2 + 0.4, 0);
  g.add(key);
  // cornice + attic + terracotta coping
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(total + 1.2, 0.8, D + 1.2), stoneDark);
  cornice.position.y = H - 3.2 + 0.4;
  g.add(cornice);
  const attic = new THREE.Mesh(new THREE.BoxGeometry(total - 1.6, 2.6, D - 0.6), stone);
  attic.position.y = H - 3.2 + 0.8 + 1.3;
  g.add(attic);
  const coping = new THREE.Mesh(new THREE.BoxGeometry(total - 1.0, 0.45, D - 0.1), terracotta);
  coping.position.y = H - 0.05;
  g.add(coping);
  // attic inscription on both faces
  const inscription = textTexture(
    1536,
    160,
    (ctx, w, h) => {
      ctx.fillStyle = '#c79f63';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#8f6c3a';
      ctx.lineWidth = 8;
      ctx.strokeRect(10, 10, w - 20, h - 20);
      ctx.fillStyle = '#5a3d1c';
      ctx.font = '700 92px "Times New Roman", Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('BENVINGUTS  A  MALLORCA', w / 2, h / 2 + 4);
    },
    '700 92px Georgia'
  );
  for (const side of [1, -1]) {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(total - 3, 2.0), new THREE.MeshStandardMaterial({ map: inscription, roughness: 0.8 }));
    plate.position.set(0, H - 3.2 + 0.8 + 1.3, side * ((D - 0.6) / 2 + 0.02));
    if (side < 0) plate.rotation.y = Math.PI;
    g.add(plate);
  }
  // crowning SIXT-orange pennant poles
  for (const sx of [-1, 1]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 5, 6), new THREE.MeshStandardMaterial({ color: '#d8d8d8', metalness: 0.7, roughness: 0.3 }));
    pole.position.set(sx * (total / 2 - 1.2), H + 2.5, 0);
    g.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.5), new THREE.MeshStandardMaterial({ color: sx > 0 ? SIXT_ORANGE : '#f3c400', side: THREE.DoubleSide, roughness: 0.7 }));
    flag.position.set(sx * (total / 2 - 1.2) + 1.25, H + 4.2, 0);
    flag.rotation.y = Math.PI / 2;
    g.add(flag);
  }
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  // collision: both piers (rotated with the gate)
  const keepClear: Array<{ x: number; z: number; r: number }> = [];
  for (const sx of [-1, 1]) {
    const lx = sx * (W / 2 + pier / 2);
    const wx = spec.x + Math.cos(spec.yaw) * lx;
    const wz = spec.z - Math.sin(spec.yaw) * lx;
    physics.addStaticBox(wx, H / 2, wz, pier / 2 + 0.25, H / 2, D / 2 + 0.25, 0.4, 0.05, spec.yaw);
    keepClear.push({ x: wx, z: wz, r: pier + 4 });
  }
  keepClear.push({ x: spec.x, z: spec.z, r: W / 2 + 3 });
  return { group: g, keepClear };
}

/* ================================================================ roundabout */

/**
 * Roundabout on the airport exit road: asphalt ring with a marès-kerbed island, dry-stone wall,
 * an old olive tree, agaves and four lanterns. The finale drifts donuts round it.
 */
export function buildRoundabout(x: number, z: number, island: number, outer: number, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Roundabout';
  g.position.set(x, 0, z);
  const asphalt = new THREE.Mesh(
    new THREE.CircleGeometry(outer, 48),
    new THREE.MeshStandardMaterial({ color: '#3a3c41', roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false })
  );
  asphalt.rotation.x = -Math.PI / 2;
  asphalt.position.y = 0.014;
  asphalt.renderOrder = 6;
  asphalt.receiveShadow = true;
  g.add(asphalt);
  // white give-way ring + outer kerb
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(island + 1.6, island + 1.85, 48),
    new THREE.MeshStandardMaterial({ color: '#f2f2ee', roughness: 0.6, depthWrite: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;
  ring.renderOrder = 8;
  g.add(ring);
  const kerbMat = new THREE.MeshStandardMaterial({ color: MARES, roughness: 0.85 });
  const kerb = new THREE.Mesh(new THREE.CylinderGeometry(island, island + 0.15, 0.32, 40), kerbMat);
  kerb.position.y = 0.16;
  g.add(kerb);
  // dry-stone wall (pedra en sec) and red earth with dry grass
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(island - 0.25, island - 0.2, 0.75, 40, 1, true), new THREE.MeshStandardMaterial({ color: '#b59a72', roughness: 0.95, side: THREE.DoubleSide }));
  wall.position.y = 0.6;
  g.add(wall);
  const earth = new THREE.Mesh(new THREE.CircleGeometry(island - 0.25, 40), new THREE.MeshStandardMaterial({ color: '#9c7a4a', roughness: 1 }));
  earth.rotation.x = -Math.PI / 2;
  earth.position.y = 0.9;
  g.add(earth);
  // olive tree: twisted trunk + silvery crown blobs
  const bark = new THREE.MeshStandardMaterial({ color: '#6e5a48', roughness: 1 });
  const leaves = new THREE.MeshStandardMaterial({ color: '#8d9c72', roughness: 0.9 });
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.55, 2.6, 7), bark);
  trunk.position.set(0, 2.1, 0);
  trunk.rotation.z = 0.12;
  g.add(trunk);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(1.25 + hash(i * 3) * 0.5, 0), leaves);
    blob.position.set(Math.cos(a) * 1.2, 3.6 + hash(i * 7) * 0.7, Math.sin(a) * 1.2);
    blob.scale.y = 0.7;
    g.add(blob);
  }
  const top = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4, 0), leaves);
  top.position.y = 4.3;
  top.scale.y = 0.75;
  g.add(top);
  // agaves round the tree
  const agaveMat = new THREE.MeshStandardMaterial({ color: '#6f8f86', roughness: 0.8 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    const agave = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.9, 5), agaveMat);
    agave.position.set(Math.cos(a) * (island - 1.2), 1.3, Math.sin(a) * (island - 1.2));
    g.add(agave);
  }
  g.traverse((o) => {
    if (o instanceof THREE.Mesh && o !== asphalt && o !== ring) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  physics.addStaticCylinder(x, 0.6, z, 0.6, island);
  return g;
}

/* ================================================================ island horizon */

/**
 * Mallorca horizon (follows the camera): the Serra de Tramuntana ridge to the north, the Puig de
 * Randa hills to the east, the turquoise Badia de Palma to the south and Palma with La Seu
 * cathedral and Castell de Bellver on the western skyline.
 */
export function buildMallorcaHorizon(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'MallorcaHorizon';
  const R = 365;
  const seg = 200;
  const pos: number[] = [];
  const col: number[] = [];
  const cBase = new THREE.Color('#5b4a6e');
  const cRidge = new THREE.Color('#a8879a');
  const north = -Math.PI / 2;
  const angDiff = (a: number, b: number) => ((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  const hAt = (a: number) => {
    const dn = angDiff(a, north - 0.25);
    // Tramuntana: long high ridge over the northern half
    const tram = 34 * Math.exp(-(dn * dn) / 0.55) * (0.8 + 0.2 * Math.sin(a * 9.0) + 0.12 * Math.sin(a * 23.0));
    // Puig de Randa: a lone table mountain to the east
    const de = angDiff(a, 0.25);
    const randa = 13 * Math.exp(-(de * de) / 0.012);
    // the bay to the south: no hills
    const ds = angDiff(a, Math.PI / 2 + 0.35);
    const sea = Math.exp(-(ds * ds) / 0.5);
    const rolling = 5 + 3.5 * Math.abs(Math.sin(a * 5.0 + 0.4)) + 2 * Math.sin(a * 13.0) ** 2;
    return Math.max(tram, randa, rolling * (1 - sea * 0.95));
  };
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const x0 = Math.cos(a0) * R;
    const z0 = Math.sin(a0) * R;
    const x1 = Math.cos(a1) * R;
    const z1 = Math.sin(a1) * R;
    const h0 = hAt(a0);
    const h1 = hAt(a1);
    const y0 = -10;
    pos.push(x0, y0, z0, x1, y0, z1, x1, h1, z1, x0, y0, z0, x1, h1, z1, x0, h0, z0);
    const c0 = cBase.clone().lerp(cRidge, Math.min(1, h0 / 40));
    const c1 = cBase.clone().lerp(cRidge, Math.min(1, h1 / 40));
    for (const c of [cBase, cBase, c1, cBase, c1, c0]) col.push(c.r, c.g, c.b);
  }
  const hillGeo = new THREE.BufferGeometry();
  hillGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hillGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const hills = new THREE.Mesh(
    hillGeo,
    new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide, transparent: true, opacity: 0.7, depthWrite: false })
  );
  hills.frustumCulled = false;
  hills.renderOrder = -2;
  group.add(hills);

  // the bay: a turquoise band low on the southern horizon
  const seaGeo = new THREE.CylinderGeometry(R - 4, R - 4, 3.2, 64, 1, true, -1.4, 1.75);
  const sea = new THREE.Mesh(
    seaGeo,
    new THREE.MeshBasicMaterial({ color: '#3fb7c8', fog: false, side: THREE.DoubleSide, transparent: true, opacity: 0.62, depthWrite: false })
  );
  // cylinder theta 0 = +z (south), positive = east: from west-south-west to just east of south
  sea.position.y = 0.6;
  sea.frustumCulled = false;
  sea.renderOrder = -2;
  group.add(sea);

  // Palma skyline to the west with La Seu and Bellver castle
  const parts: THREE.BufferGeometry[] = [];
  const at = (a: number, r: number, y: number) => new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
  const block = (a: number, w: number, h: number, d = w * 0.6) => {
    const b = new THREE.BoxGeometry(w, h, d);
    b.rotateY(-a + Math.PI / 2);
    const p = at(a, R - 22, h / 2 - 4);
    b.translate(p.x, p.y, p.z);
    parts.push(b);
  };
  for (let i = 0; i < 46; i++) {
    const a = Math.PI * 0.9 + (i / 46) * 0.55 + (hash(i * 5) - 0.5) * 0.01;
    block(a, 5 + hash(i * 7) * 7, 6 + hash(i * 11) * 10);
  }
  // La Seu: long nave, buttresses and towers
  const seu = Math.PI * 1.02;
  block(seu, 30, 22, 9);
  for (let k = -3; k <= 3; k++) block(seu + k * 0.012, 1.6, 27, 11);
  block(seu - 0.05, 4.5, 34);
  block(seu + 0.045, 3.4, 28);
  // Castell de Bellver on its hill
  const bell = Math.PI * 1.18;
  block(bell, 12, 18, 12);
  block(bell + 0.02, 4, 24, 4);
  const skyline = new THREE.Mesh(
    mergeGeometries(parts.map((p) => p.toNonIndexed()), false)!,
    new THREE.MeshBasicMaterial({ color: '#6d5876', fog: false, transparent: true, opacity: 0.75, depthWrite: false })
  );
  skyline.frustumCulled = false;
  skyline.renderOrder = -1;
  group.add(skyline);
  return group;
}
