import { perfOff } from '../../perfFlags';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { ParkedCarBatch } from '../../vehicles/ParkedCarBatch';
import { canvasTexture, hash } from '../munich/geometry';
import {
  animateWater,
  AnimatedWater,
  castReceive,
  createArchivolt,
  createMaterials,
  createStatueOnPedestal,
  findSafeSpot,
  Materials,
  MunichLandmarksOptions,
  MunichLandmarksResult,
} from '../munich/munichLandmarks';

/**
 * Arco di Costantino: OSM footprint centre & orientation. Local +Z points NORTH (towards the
 * Colosseum and Via dei Fori Imperiali, where the Item Drive comes from), local +X runs west along
 * the facade. The centre passage is 6.5 m wide and 11.5 m high.
 */
export const ARCO_DI_COSTANTINO = { x: -0.3, z: -0.25, yaw: 2.9157, depth: 7.4, archWidth: 6.5, archHeight: 11.5 };

/** Colosseum: centre, semi-axes of the outer wall and the direction of the major axis (world x/z) */
const COLOSSEO = { x: 142.6, z: -63.8, a: 94, b: 78, angle: 0.455 };
const TRAJAN_COLUMN = { x: -530.1, z: -672.3 };
/** Vittoriano: front faces Piazza Venezia (north-north-west) */
const VITTORIANO = { statue: { x: -637, z: -557.5 }, front: { x: -0.27, z: -0.963 } };
const ST_PETER = { x: -3092, z: -1378 };

/** OSM outline and parts of the Vittoriano */
export const VITTORIANO_IDS = [
  12948810, 124808520, 1425082347, 1425082348, 1425082353, 1446568933, 1446568934, 1446568935, 1446568936, 1446568937,
  1446568938, 1446568939, 1446568943, 1446568944, 1446568945, 1446568946, 1446568947, 1446568948, 1446568949,
  1446803468, 1446803469, 1446803470, 1446803471, 1446803480, 136030272, 136030279, 136030286, 136030293, 136030300,
  136030307, 136030314, 136030321, 136030328, 136030342, 136698156, 136698163, 136698170, 136698177, 136698184,
  136698191, 136698198, 136698205, 136698212, 136698219, 136698233, 138451509, 138451516, 138451523, 138451530,
  138451537, 138451544, 138466937, 138466944, 138466951, 138466958, 138466965, 138466972, 138466979, 138466986, 138466993, 138467007, 138467014, 138467021, 138467028, 138467035, 138467042,
  138467049, 138467056, 138467063, 138467070, 1425082377, 1425082378, 1425082379, 1425082380, 1425082381, 1425082382,
  1425082383, 1425082384, 1425082385, 1425082386, 1425082387, 1425082388, 1425082389, 1425082390, 1425082391, 1425082392,
  1446694343, 1446694344, 1446694345, 1446694346, 1446694347, 1446694348, 1446694349, 1446694350,
];
/**
 * OSM ids replaced by bespoke geometry: the Colosseum (outline and all parts), the Arco di
 * Costantino, Trajan's Column, the whole Vittoriano, and the
 * wrongly extruded ruins between the arch and the Colosseum (Meta Sudans, Colossus base).
 */
export const ROME_REPLACED_BUILDING_IDS = new Set<number>([
  // Colosseo
  12843726, 12843775, 12843782, 12843789, 12843796, 12843803, 12843810, 12843817, 23602194, 137667838, 137667845,
  137667852,
  // Arco di Costantino
  23590989,
  // Colonna di Traiano with its parts
  23632105, 251621053, 251621054, 251621055, 251621056, 251621058, 23632140, 23632147, 23632210,
  // Vittoriano (rebuilt in full)
  ...VITTORIANO_IDS,
  // Meta Sudans foundations and the base of Nero's colossus (extruded as 4-14 m blocks in OSM)
  1006264613, 1006264614, 1006264615, 1006264616, 1006264617, 1006264618, 1006264619, 1006264620, 1006264621,
  709011412, 833493473,
]);

/** Italian tricolore (vertical green, white, red) on a 256 x 160 canvas */
export function drawItalianFlag(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#009246';
  ctx.fillRect(0, 0, w / 3, h);
  ctx.fillStyle = '#f4f5f0';
  ctx.fillRect(w / 3, 0, w / 3, h);
  ctx.fillStyle = '#ce2b37';
  ctx.fillRect((2 * w) / 3, 0, w / 3 + 1, h);
}

/* ================================================================ materials */

function createRomeMaterials(base: Materials) {
  const std = (color: string, roughness = 0.85, metalness = 0.02) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  return {
    ...base,
    travertine: std('#dccfb2', 0.9),
    travertineLight: std('#e8dfca', 0.86),
    travertineDark: std('#b9aa8b', 0.92),
    travertineShade: std('#8f826a', 0.95),
    romanBrick: std('#9a6c56', 0.95),
    romanBrickDark: std('#7c5f50', 0.97),
    tufa: std('#b6a585', 0.95),
    arenaSand: std('#c9b48c', 0.98),
    arenaWood: std('#8a6646', 0.85),
    hypogeum: std('#7a5a44', 0.96),
    arcMarble: std('#e9e3d4', 0.7),
    arcMarbleShade: std('#cfc6b2', 0.78),
    porphyry: std('#7b3b3b', 0.5, 0.05),
    giallo: std('#d8b46a', 0.55, 0.05),
    graniteGrey: std('#8e8c89', 0.6, 0.05),
    cipollino: std('#c5c9bd', 0.6, 0.04),
    botticino: std('#f3f0e8', 0.6, 0.03),
    botticinoShade: std('#dcd7cc', 0.7, 0.03),
    gildedBronze: new THREE.MeshStandardMaterial({ color: '#c9a04a', roughness: 0.3, metalness: 0.85 }),
    gildedBronzeDark: new THREE.MeshStandardMaterial({ color: '#9c7a33', roughness: 0.38, metalness: 0.82 }),
    castIron: std('#3a3f3e', 0.55, 0.6),
    pineBark: std('#6e4b35', 0.95),
    pineNeedles: std('#3f5b2b', 0.88),
    pineNeedlesLight: std('#53703a', 0.86),
  };
}

type RomeMaterials = ReturnType<typeof createRomeMaterials>;

/* ================================================================ shared pieces */

function wideTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Fluted Corinthian column: Attic base, 24 flutes, acanthus bell capital with volutes; base at y = 0 */
function createCorinthianColumn(height: number, radius: number, shaftMat: THREE.Material, capMat: THREE.Material, flutes = 24): THREE.Group {
  const g = new THREE.Group();
  const baseH = radius * 1.05;
  const capH = radius * 2.3;
  const shaftH = height - baseH - capH;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(radius * 2.7, baseH * 0.38, radius * 2.7), capMat);
  plinth.position.y = baseH * 0.19;
  g.add(plinth);
  const torusLo = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.2, radius * 1.3, baseH * 0.32, 18), capMat);
  torusLo.position.y = baseH * 0.38 + baseH * 0.16;
  g.add(torusLo);
  const torusHi = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.06, radius * 1.16, baseH * 0.3, 18), capMat);
  torusHi.position.y = baseH * 0.85;
  g.add(torusHi);

  const shaftGeo = new THREE.CylinderGeometry(radius * 0.86, radius, shaftH, flutes * 2, 1, true);
  if (flutes > 0) {
    const pos = shaftGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const a = Math.atan2(z, x);
      const k = 1 - 0.05 * Math.max(0, Math.cos(a * flutes));
      pos.setX(i, x * k);
      pos.setZ(i, z * k);
    }
    shaftGeo.computeVertexNormals();
  }
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  shaft.position.y = baseH + shaftH / 2;
  g.add(shaft);

  const y0 = baseH + shaftH;
  const astragal = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.88, radius * 0.07, 5, 18), capMat);
  astragal.rotation.x = Math.PI / 2;
  astragal.position.y = y0 + radius * 0.05;
  g.add(astragal);
  const bell = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.25, radius * 0.88, capH * 0.78, 16), capMat);
  bell.position.y = y0 + capH * 0.39;
  g.add(bell);
  // two rows of acanthus leaves curling outwards
  const leafGeo = new THREE.SphereGeometry(radius * 0.34, 6, 5);
  leafGeo.scale(0.75, 1.25, 0.5);
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 8; i++) {
      const a = ((i + row * 0.5) / 8) * Math.PI * 2;
      const r = radius * (0.95 + row * 0.18);
      const leaf = new THREE.Mesh(leafGeo, capMat);
      leaf.position.set(Math.cos(a) * r, y0 + capH * (0.2 + row * 0.27), Math.sin(a) * r);
      leaf.rotation.y = -a + Math.PI / 2;
      leaf.rotation.x = -0.35;
      g.add(leaf);
    }
  }
  // corner volutes and the concave abacus
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const vol = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.22, radius * 0.08, 5, 10), capMat);
    vol.position.set(Math.cos(a) * radius * 1.32, y0 + capH * 0.8, Math.sin(a) * radius * 1.32);
    vol.rotation.y = -a + Math.PI / 2;
    g.add(vol);
  }
  const abacus = new THREE.Mesh(new THREE.BoxGeometry(radius * 2.9, capH * 0.16, radius * 2.9), capMat);
  abacus.position.y = height - capH * 0.08;
  g.add(abacus);
  return g;
}

/** Galloping / prancing horse facing local -Z, hooves at y = 0, ~2.8 m long */
function createHorse(mat: THREE.Material, dark: THREE.Material, rear: number, seed: number): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), mat);
  body.scale.set(0.52, 0.6, 1.3);
  body.position.set(0, 2.1 + rear * 0.18, 0);
  body.rotation.x = -0.2 * rear;
  g.add(body);
  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.58, 12, 10), mat);
  chest.position.set(0, 2.32 + rear * 0.32, -0.98);
  g.add(chest);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.44, 1.3, 10), mat);
  neck.position.set(0, 2.95 + rear * 0.38, -1.35);
  neck.rotation.x = -0.6;
  g.add(neck);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.4, 0.9), mat);
  head.position.set(0, 3.45 + rear * 0.38, -1.82);
  head.rotation.x = 0.75;
  g.add(head);
  const mane = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.95, 0.36), dark);
  mane.position.set(0, 3.15 + rear * 0.38, -1.16);
  mane.rotation.x = -0.6;
  g.add(mane);
  const legGeo = new THREE.CylinderGeometry(0.09, 0.13, 1.6, 7);
  for (const [lx, lz, front] of [[-0.25, 0.78, 0], [0.25, 0.78, 0], [-0.25, -0.78, 1], [0.25, -0.78, 1]] as const) {
    const leg = new THREE.Mesh(legGeo, mat);
    if (front) {
      const lift = lx < 0 ? 0.95 : 0.4 + 0.3 * seed;
      leg.position.set(lx, 1.6 + lift * 0.28, lz - 0.3 * lift);
      leg.rotation.x = -lift * 0.95;
    } else {
      leg.position.set(lx, 0.8, lz);
      leg.rotation.x = 0.14;
    }
    g.add(leg);
  }
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.15, 1.15, 6), dark);
  tail.position.set(0, 1.9, 1.4);
  tail.rotation.x = 2.5;
  g.add(tail);
  return g;
}

/** Winged Victory standing in a chariot (local -Z forward) */
function createWingedVictory(mat: THREE.Material, dark: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.add(createStatueOnPedestal(0.01, 3.2, mat, mat));
  for (const sx of [-1, 1]) {
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.quadraticCurveTo(1.0, 0.7, 1.6, 2.1);
    wingShape.quadraticCurveTo(0.8, 1.4, 0.2, 1.0);
    wingShape.closePath();
    const wing = new THREE.Mesh(new THREE.ExtrudeGeometry(wingShape, { depth: 0.07, bevelEnabled: false }), dark);
    wing.position.set(sx * 0.2, 2.1, 0.25);
    wing.scale.x = sx;
    wing.rotation.y = sx * 0.4;
    g.add(wing);
  }
  const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.08, 6, 16), mat);
  wreath.position.set(0.45, 3.9, -0.3);
  g.add(wreath);
  return g;
}

/** Quadriga (four horses abreast, chariot, winged Victory), driving towards local -Z */
function createQuadriga(mat: THREE.Material, dark: THREE.Material): THREE.Group {
  const quad = new THREE.Group();
  [-2.6, -0.87, 0.87, 2.6].forEach((hx, i) => {
    const horse = createHorse(mat, dark, i === 0 || i === 3 ? 0.65 : 1, (i * 0.37) % 1);
    horse.position.set(hx, 0, -0.9);
    horse.rotation.y = hx * 0.06;
    quad.add(horse);
  });
  const chariot = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.35, 1.5), mat);
  chariot.position.set(0, 1.25, 1.6);
  quad.add(chariot);
  const front = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 1.35, 12, 1, true, -Math.PI / 2, Math.PI), dark);
  front.rotation.y = Math.PI;
  front.position.set(0, 1.25, 1.0);
  quad.add(front);
  for (const wx of [-1.18, 1.18]) {
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.1, 6, 18), dark);
    wheel.rotation.y = Math.PI / 2;
    wheel.position.set(wx, 0.78, 1.75);
    quad.add(wheel);
  }
  const vic = createWingedVictory(mat, dark);
  vic.position.set(0, 1.0, 1.6);
  vic.rotation.y = Math.PI;
  quad.add(vic);
  return quad;
}

/** merges a list of (geometry, matrix) into one mesh */
function mergedMesh(parts: Array<{ geo: THREE.BufferGeometry; m: THREE.Matrix4 }>, mat: THREE.Material): THREE.Mesh | null {
  if (!parts.length) return null;
  const geos = parts.map(({ geo, m }) => {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    return g;
  });
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) return null;
  return new THREE.Mesh(merged, mat);
}

/** wall panel (width x height x depth, centred on x/z, base at y = 0) with arched openings at the given centres */
function arcadePanelGeometry(width: number, height: number, depth: number, arches: Array<{ x: number; half: number; spring: number }>): THREE.BufferGeometry {
  const hw = width / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  for (const a of [...arches].sort((p, q) => p.x - q.x)) {
    shape.lineTo(a.x - a.half, 0);
    shape.lineTo(a.x - a.half, a.spring);
    shape.absarc(a.x, a.spring, a.half, Math.PI, 0, true);
    shape.lineTo(a.x + a.half, 0);
  }
  shape.lineTo(hw, 0);
  shape.lineTo(hw, height);
  shape.lineTo(-hw, height);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 12 });
  geo.translate(0, 0, -depth / 2);
  return geo;
}

/* ================================================================ 1. Arco di Costantino */

function createArcInscriptionTexture(): THREE.CanvasTexture {
  return wideTexture(1024, 432, (ctx, w, h) => {
    ctx.fillStyle = '#e3dccb';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#b8ad95';
    ctx.lineWidth = 16;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#4a4134';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = [
      'IMP · CAES · FL · CONSTANTINO · MAXIMO',
      'P · F · AVGUSTO · S · P · Q · R',
      'QVOD · INSTINCTV · DIVINITATIS · MENTIS',
      'MAGNITVDINE · CVM · EXERCITV · SVO',
      'TAM · DE · TYRANNO · QVAM · DE · OMNI · EIVS',
      'FACTIONE · VNO · TEMPORE · IVSTIS',
      'REMPVBLICAM · VLTVS · EST · ARMIS',
      'ARCVM · TRIVMPHIS · INSIGNEM · DICAVIT',
    ];
    ctx.font = '700 40px Georgia, "Times New Roman", serif';
    const gap = (h - 70) / lines.length;
    lines.forEach((l, i) => ctx.fillText(l, w / 2, 48 + gap * (i + 0.5), w - 60));
  });
}

/** relief panel: a row of togate figures / riders in pale marble tones */
function createReliefTexture(seed: number, figures: number, bg = '#d9d1bf'): THREE.CanvasTexture {
  return wideTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#b4aa94';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    ctx.fillStyle = 'rgba(128, 114, 90, 0.75)';
    for (let i = 0; i < figures; i++) {
      const x = 30 + ((i + 0.5) / figures) * (w - 60) + (hash(seed * 31 + i) - 0.5) * 14;
      const s = 0.8 + hash(seed * 7 + i) * 0.35;
      const y = h - 26;
      ctx.beginPath();
      ctx.arc(x, y - 150 * s, 13 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 20 * s, y);
      ctx.lineTo(x - 10 * s, y - 132 * s);
      ctx.lineTo(x + 12 * s, y - 132 * s);
      ctx.lineTo(x + 22 * s, y);
      ctx.closePath();
      ctx.fill();
      if (hash(seed + i * 3) > 0.6) {
        // a horse beside the figure
        ctx.beginPath();
        ctx.ellipse(x + 30 * s, y - 60 * s, 34 * s, 18 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(x + 55 * s, y - 95 * s, 9 * s, 38 * s);
      }
    }
  });
}

/** Constantinian frieze band (long, narrow) */
function createFriezeTexture(): THREE.CanvasTexture {
  return wideTexture(1024, 64, (ctx, w, h) => {
    ctx.fillStyle = '#d6cdb9';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(122, 108, 86, 0.72)';
    for (let i = 0; i < 46; i++) {
      const x = 10 + i * ((w - 20) / 46);
      ctx.beginPath();
      ctx.arc(x, h * 0.26, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(x - 5, h * 0.36, 10, h * 0.5);
    }
    ctx.fillStyle = '#b3a993';
    ctx.fillRect(0, 0, w, 3);
    ctx.fillRect(0, h - 3, w, 3);
  });
}

function createTondoTexture(seed: number): THREE.CanvasTexture {
  return canvasTexture(
    256,
    (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.fillStyle = '#7e5a4c';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.49, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ddd4c0';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.43, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(124, 110, 88, 0.8)';
      for (let i = 0; i < 4; i++) {
        const x = s * (0.28 + i * 0.15);
        ctx.beginPath();
        ctx.arc(x, s * 0.36, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(x - 11, s * 0.42, 22, s * 0.3);
      }
      if (seed % 2) {
        ctx.beginPath();
        ctx.ellipse(s * 0.5, s * 0.62, 40, 20, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    false
  );
}

function buildArcoDiCostantino(m: RomeMaterials, physics: PhysicsWorld): THREE.Group {
  const A = ARCO_DI_COSTANTINO;
  const g = new THREE.Group();
  g.name = 'ArcoDiCostantino';
  g.position.set(A.x, 0, A.z);
  g.rotation.y = A.yaw;

  const W = 25.9;
  const D = 7.4;
  const bodyH = 15.4;
  const centre = { x: 0, half: 3.25, spring: 8.25 };
  const sides = [-8.05, 8.05].map((x) => ({ x, half: 1.7, spring: 5.7 }));

  // the arched body (three passages)
  const body = new THREE.Mesh(arcadePanelGeometry(W, bodyH, D, [centre, ...sides]), m.arcMarble);
  g.add(body);
  // coffered vault soffits of the three passages
  const soffit = new THREE.MeshStandardMaterial({ color: '#cbc2ad', roughness: 0.85, side: THREE.DoubleSide });
  for (const a of [centre, ...sides]) {
    const vault = new THREE.Mesh(new THREE.CylinderGeometry(a.half - 0.02, a.half - 0.02, D - 0.05, 20, 1, true, -Math.PI / 2, Math.PI), soffit);
    vault.rotation.x = -Math.PI / 2;
    vault.position.set(a.x, a.spring, 0);
    g.add(vault);
  }
  // archivolts on both faces
  for (const sz of [-1, 1]) {
    for (const a of [centre, ...sides]) {
      const av = createArchivolt(a.half, a.half > 2 ? 0.55 : 0.35, 0.25, m.arcMarbleShade);
      av.position.set(a.x, a.spring, sz * (D / 2 + 0.1));
      g.add(av);
      // impost mouldings
      for (const ix of [-1, 1]) {
        const imp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 0.3), m.arcMarbleShade);
        imp.position.set(a.x + ix * (a.half + 0.2), a.spring - 0.18, sz * (D / 2 + 0.12));
        g.add(imp);
      }
    }
    // winged Victories in the spandrels of the centre arch
    for (const vx of [-1, 1]) {
      const vic = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.5), new THREE.MeshStandardMaterial({ map: createReliefTexture(7 + vx, 1, '#e2dbc9'), roughness: 0.8 }));
      vic.position.set(vx * 4.6, 10.4, sz * (D / 2 + 0.03));
      vic.rotation.y = sz < 0 ? Math.PI : 0;
      vic.rotation.z = vx * -0.35;
      g.add(vic);
    }
  }

  // plinth course under the piers (the passages stay flush with the street)
  for (const [x0, x1] of [[-12.95, -9.75], [-6.35, -3.25], [3.25, 6.35], [9.75, 12.95]]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 0.3, 0.5, D + 0.4), m.arcMarbleShade);
    p.position.set((x0 + x1) / 2, 0.25, 0);
    g.add(p);
  }

  // four free-standing Corinthian columns of giallo antico on each face, on relief pedestals
  const colXs = [-11.15, -4.8, 4.8, 11.15];
  const pedH = 3.6;
  const colH = 9.0;
  const colZ = D / 2 + 0.85;
  const pedTex = createReliefTexture(3, 3, '#dcd3c0');
  const pedMat = new THREE.MeshStandardMaterial({ map: pedTex, roughness: 0.8 });
  const friezeMat = new THREE.MeshStandardMaterial({ map: createFriezeTexture(), roughness: 0.82 });
  for (const sz of [-1, 1]) {
    for (const cx of colXs) {
      const ped = new THREE.Mesh(new THREE.BoxGeometry(1.9, pedH, 1.9), [m.arcMarble, m.arcMarble, m.arcMarbleShade, m.arcMarble, pedMat, pedMat]);
      ped.position.set(cx, pedH / 2, sz * colZ);
      g.add(ped);
      const col = createCorinthianColumn(colH, 0.43, m.giallo, m.arcMarble, 20);
      col.position.set(cx, pedH, sz * colZ);
      g.add(col);
      // entablature broken forward over each column
      const ress = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.0, 2.0), m.arcMarble);
      ress.position.set(cx, pedH + colH + 1.0, sz * (D / 2 + 0.75));
      g.add(ress);
      const ressCap = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.45, 2.3), m.arcMarbleShade);
      ressCap.position.set(cx, pedH + colH + 2.2, sz * (D / 2 + 0.85));
      g.add(ressCap);
      // statue of a Dacian prisoner on the attic plinth above the column
      const dPlinth = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, 1.6), m.arcMarble);
      dPlinth.position.set(cx, bodyH + 0.5, sz * (D / 2 + 0.7));
      g.add(dPlinth);
      const dacian = createStatueOnPedestal(0.01, 3.0, m.cipollino, m.cipollino);
      dacian.position.set(cx, bodyH + 1.0, sz * (D / 2 + 0.7));
      dacian.rotation.y = sz > 0 ? 0 : Math.PI;
      g.add(dacian);
    }
    // Constantinian frieze over the side arches
    for (const fx of [-8.05, 8.05]) {
      const fr = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 0.9), friezeMat);
      fr.position.set(fx, 8.05, sz * (D / 2 + 0.03));
      fr.rotation.y = sz < 0 ? Math.PI : 0;
      g.add(fr);
      // Hadrianic tondi (two above each side arch)
      for (const tx of [-1.15, 1.15]) {
        const t = new THREE.Mesh(
          new THREE.CircleGeometry(1.1, 28),
          new THREE.MeshStandardMaterial({ map: createTondoTexture(Math.round(fx + tx * 2)), transparent: true, alphaTest: 0.5, roughness: 0.8 })
        );
        t.position.set(fx + tx, 10.3, sz * (D / 2 + 0.04));
        t.rotation.y = sz < 0 ? Math.PI : 0;
        g.add(t);
      }
    }
  }

  // main entablature and cornice
  const ent = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, 1.0, D + 0.3), m.arcMarbleShade);
  ent.position.y = pedH + colH + 1.3;
  g.add(ent);
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(W + 0.8, 0.5, D + 0.9), m.arcMarble);
  cornice.position.y = bodyH - 0.25;
  g.add(cornice);

  // attic with the dedication inscription and the Aurelian reliefs
  const atticH = 5.2;
  const attic = new THREE.Mesh(new THREE.BoxGeometry(W - 0.4, atticH, D - 0.3), m.arcMarble);
  attic.position.y = bodyH + atticH / 2;
  g.add(attic);
  const insMat = new THREE.MeshStandardMaterial({ map: createArcInscriptionTexture(), roughness: 0.82 });
  for (const sz of [-1, 1]) {
    const ins = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 3.6), insMat);
    ins.position.set(0, bodyH + 2.6, sz * ((D - 0.3) / 2 + 0.03));
    ins.rotation.y = sz < 0 ? Math.PI : 0;
    g.add(ins);
    for (const rx of [-7.95, -4.8, 4.8, 7.95]) {
      if (Math.abs(rx) < 5) continue;
      for (const k of [-1, 1]) {
        const rel = new THREE.Mesh(
          new THREE.PlaneGeometry(2.6, 3.2),
          new THREE.MeshStandardMaterial({ map: createReliefTexture(Math.round(rx * 3 + k * 5 + sz * 11), 4), roughness: 0.82 })
        );
        rel.position.set(rx + k * 1.55, bodyH + 2.6, sz * ((D - 0.3) / 2 + 0.03));
        rel.rotation.y = sz < 0 ? Math.PI : 0;
        g.add(rel);
      }
    }
  }
  const atticCap = new THREE.Mesh(new THREE.BoxGeometry(W - 0.1, 0.45, D), m.arcMarbleShade);
  atticCap.position.y = bodyH + atticH + 0.22;
  g.add(atticCap);
  const atticTop = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.3, D - 0.6), m.arcMarble);
  atticTop.position.y = bodyH + atticH + 0.6;
  g.add(atticTop);

  castReceive(g);

  // physics only on the four piers (the centre passage stays open, the side arches too)
  const rx = Math.cos(A.yaw);
  const rz = -Math.sin(A.yaw);
  for (const [x0, x1] of [[-12.95, -9.75], [-6.35, -3.25], [3.25, 6.35], [9.75, 12.95]]) {
    const cx = (x0 + x1) / 2;
    physics.addStaticBox(A.x + rx * cx, 6, A.z + rz * cx, (x1 - x0) / 2, 6, D / 2 + 1.8, 0.5, 0.05, A.yaw);
  }
  return g;
}

/* ================================================================ 2. Colosseum */

/**
 * The Flavian amphitheatre: 80 bays of travertine arcades in three orders (Tuscan, Ionic,
 * Corinthian) and the attic with Corinthian pilasters. The full-height outer ring survives on the
 * north side only; to the south it is gone (broken pier stubs) and the lower second ring shows,
 * with the brick buttresses of Stern and Valadier closing the cut ends.
 */
function buildColosseo(m: RomeMaterials, physics: PhysicsWorld): THREE.Group {
  const C = COLOSSEO;
  const g = new THREE.Group();
  g.name = 'Colosseo';
  g.position.set(C.x, 0, C.z);
  g.rotation.y = -C.angle;

  const N = 80;
  const ell = (a: number, b: number, phi: number) => new THREE.Vector2(a * Math.cos(phi), b * Math.sin(phi));
  // intact arc around the north side (local v < 0 is north, phi = -PI/2)
  const intact = (phi: number): number => {
    let d = Math.atan2(Math.sin(phi + Math.PI / 2), Math.cos(phi + Math.PI / 2));
    d = Math.abs(d);
    const edge = 1.32;
    const bay = (Math.PI * 2) / N;
    if (d < edge) return 4;
    if (d < edge + bay) return 3;
    if (d < edge + bay * 2) return 2;
    return 0;
  };

  const storeys = [
    { y: 0, h: 10.5, spring: 6.4, half: 2.1, colR: 0.62, order: 0 },
    { y: 10.5, h: 11.85, spring: 7.0, half: 2.05, colR: 0.55, order: 1 },
    { y: 22.35, h: 11.6, spring: 6.8, half: 2.05, colR: 0.52, order: 2 },
  ];
  const ATTIC = { y: 33.95, h: 14.55 };
  const wallD = 2.4;

  const parts = new Map<THREE.Material, Array<{ geo: THREE.BufferGeometry; m: THREE.Matrix4 }>>();
  const add = (mat: THREE.Material, geo: THREE.BufferGeometry, mtx: THREE.Matrix4) => {
    let list = parts.get(mat);
    if (!list) parts.set(mat, (list = []));
    list.push({ geo, m: mtx });
  };
  const W0 = 6.77;
  const storeyPanel = storeys.map((s) => arcadePanelGeometry(W0, s.h, wallD, [{ x: 0, half: s.half, spring: s.spring }]));
  const ring2Panel = arcadePanelGeometry(W0 * 0.93, 11.2, 2.0, [{ x: 0, half: 1.9, spring: 6.6 }]);
  const atticPanel = new THREE.BoxGeometry(W0, ATTIC.h, wallD);
  atticPanel.translate(0, ATTIC.h / 2, 0);
  const bandGeo = new THREE.BoxGeometry(W0, 1.05, wallD + 0.7);
  const corniceGeo = new THREE.BoxGeometry(W0, 0.9, wallD + 1.1);
  const halfColGeo = new THREE.CylinderGeometry(1, 1, 1, 12, 1, false, -Math.PI / 2, Math.PI);
  const capGeo = new THREE.BoxGeometry(1, 1, 1);
  const windowGeo = new THREE.PlaneGeometry(1.4, 2.2);
  const corbelGeo = new THREE.BoxGeometry(0.5, 0.6, 0.7);
  const floorGeo = new THREE.BoxGeometry(W0, 0.8, 1);
  const stubGeo = new THREE.BoxGeometry(2.4, 1, 2.6);
  const vaultGeo = new THREE.BoxGeometry(W0, 1.6, 1);

  const tmpQ = new THREE.Quaternion();
  const Y = new THREE.Vector3(0, 1, 0);
  /** matrix placing a panel centred at (p, y) with its local z along the outward normal (o) and x along the wall */
  const at = (px: number, pz: number, y: number, ox: number, oz: number, sx = 1, sy = 1, sz = 1) => {
    const rot = Math.atan2(ox, oz);
    tmpQ.setFromAxisAngle(Y, rot);
    return new THREE.Matrix4().compose(new THREE.Vector3(px, y, pz), tmpQ.clone(), new THREE.Vector3(sx, sy, sz));
  };

  const darkArch = new THREE.MeshStandardMaterial({ color: '#5a4c3d', roughness: 1 });
  const stoneMats = [m.travertine, m.travertineLight, m.travertineDark];

  for (let i = 0; i < N; i++) {
    const p0 = (i / N) * Math.PI * 2;
    const p1 = ((i + 1) / N) * Math.PI * 2;
    const pm = (p0 + p1) / 2;
    const level = intact(pm);
    const A0 = ell(C.a - wallD / 2, C.b - wallD / 2, p0);
    const A1 = ell(C.a - wallD / 2, C.b - wallD / 2, p1);
    const mid = A0.clone().add(A1).multiplyScalar(0.5);
    const chord = A1.clone().sub(A0);
    const len = chord.length();
    const tx = chord.x / len;
    const tz = chord.y / len;
    const sx = len / W0;
    // outward normal of the chord (local)
    const nx = tz;
    const nz = -tx;
    const outSign = nx * mid.x + nz * mid.y > 0 ? 1 : -1;
    const ox = nx * outSign;
    const oz = nz * outSign;
    const mat = stoneMats[Math.floor(hash(i * 13 + 1) * 3)];

    // --- outer ring
    if (level > 0) {
      for (let s = 0; s < Math.min(3, level); s++) {
        const st = storeys[s];
        add(mat, storeyPanel[s], at(mid.x, mid.y, st.y, ox, oz, sx));
        add(m.travertineLight, bandGeo, at(mid.x + ox * 0.2, mid.y + oz * 0.2, st.y + st.h - 0.52, ox, oz, sx));
        // engaged half-column on the bay boundary (Tuscan / Ionic / Corinthian)
        const colH = st.h - 1.05;
        const cx = A0.x + ox * (wallD / 2);
        const cz = A0.y + oz * (wallD / 2);
        tmpQ.setFromAxisAngle(Y, Math.atan2(ox, oz));
        add(m.travertineLight, halfColGeo, new THREE.Matrix4().compose(new THREE.Vector3(cx, st.y + colH / 2, cz), tmpQ.clone(), new THREE.Vector3(st.colR, colH, st.colR)));
        add(m.travertineLight, capGeo, new THREE.Matrix4().compose(new THREE.Vector3(cx + ox * 0.15, st.y + colH - 0.3, cz + oz * 0.15), tmpQ.clone(), new THREE.Vector3(st.colR * 2.6, 0.6, st.colR * 1.6)));
        // dark back of the arch (the ambulatory vaults)
        add(darkArch, vaultGeo, at(mid.x - ox * 4.2, mid.y - oz * 4.2, st.y + st.spring + st.half - 0.6, ox, oz, sx, 1, 5.6));
        add(m.travertineDark, floorGeo, at(mid.x - ox * 4.2, mid.y - oz * 4.2, st.y + st.h - 0.4, ox, oz, sx, 1, 6.2));
      }
      if (level >= 4) {
        add(mat, atticPanel, at(mid.x, mid.y, ATTIC.y, ox, oz, sx));
        // Corinthian pilaster on the boundary, a window in every other bay, velarium corbels
        const cx = A0.x + ox * (wallD / 2 + 0.15);
        const cz = A0.y + oz * (wallD / 2 + 0.15);
        add(m.travertineLight, capGeo, at(cx, cz, ATTIC.y + ATTIC.h / 2 - 0.4, ox, oz, 1.1, ATTIC.h - 1.6, 0.4));
        if (i % 2 === 0) add(darkArch, windowGeo, at(mid.x + ox * (wallD / 2 + 0.02), mid.y + oz * (wallD / 2 + 0.02), ATTIC.y + 6.5, ox, oz));
        for (const k of [-0.3, 0, 0.3]) add(m.travertineDark, corbelGeo, at(mid.x + tx * k * len + ox * (wallD / 2 + 0.3), mid.y + tz * k * len + oz * (wallD / 2 + 0.3), ATTIC.y + ATTIC.h - 3.2, ox, oz));
        add(m.travertineLight, corniceGeo, at(mid.x + ox * 0.2, mid.y + oz * 0.2, ATTIC.y + ATTIC.h - 0.45, ox, oz, sx));
        add(m.travertineDark, floorGeo, at(mid.x - ox * 4.2, mid.y - oz * 4.2, ATTIC.y + ATTIC.h - 1.0, ox, oz, sx, 1, 6.2));
      } else if (level === 3) {
        // broken top: a ragged stub of the attic
        const hh = 3 + hash(i) * 4;
        add(m.travertineDark, atticPanel, at(mid.x, mid.y, ATTIC.y, ox, oz, sx * 0.8, hh / ATTIC.h));
      }
    } else {
      // ruined outer ring: stumps of the ground floor piers
      const r = hash(i * 7 + 3);
      if (r > 0.25) {
        const h = 0.8 + r * 4.5;
        add(m.travertineDark, stubGeo, at(A0.x, A0.y, h / 2, ox, oz, 1, h, 1));
      }
    }

    // --- second ring (visible where the outer ring fell), 3 arcaded storeys with a ragged top
    const B0 = ell(C.a - 7.8, C.b - 7.8, p0);
    const B1 = ell(C.a - 7.8, C.b - 7.8, p1);
    const bm = B0.clone().add(B1).multiplyScalar(0.5);
    const bc = B1.clone().sub(B0);
    const bl = bc.length();
    const btx = bc.x / bl;
    const btz = bc.y / bl;
    const bsx = bl / (W0 * 0.93);
    const bo = (btz * bm.x - btx * bm.y > 0 ? 1 : -1);
    const box = btz * bo;
    const boz = -btx * bo;
    const nStore = level > 0 ? 3 : hash(i * 3 + 9) > 0.35 ? 3 : 2;
    for (let s = 0; s < nStore; s++) {
      add(level > 0 ? m.travertineDark : s === 0 ? m.travertine : m.tufa, ring2Panel, at(bm.x, bm.y, s * 11.2, box, boz, bsx));
    }
    if (level === 0) {
      // jagged brick top of the exposed second ring
      for (const [k, off] of [[0, -0.22], [1, 0.22]] as const) {
        const hh = 0.6 + hash(i * 5 + 2 + k * 31) * 3.2;
        add(m.romanBrickDark, stubGeo, at(bm.x + btx * off * bl, bm.y + btz * off * bl, nStore * 11.2 + hh / 2, box, boz, bl * 0.42 / 2.4, hh, 0.75));
      }
    }
  }

  // brick buttresses closing the cut ends of the outer ring (Stern to the east, Valadier to the west)
  const bayA = (Math.PI * 2) / N;
  for (const side of [-1, 1]) {
    const phi = -Math.PI / 2 + side * (1.32 + bayA * 2);
    const p = ell(C.a - 4, C.b - 4, phi);
    const t = new THREE.Vector2(-C.a * Math.sin(phi), C.b * Math.cos(phi)).normalize();
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(0, 24);
    shape.lineTo(3.2, 21);
    shape.lineTo(9, 6);
    shape.lineTo(11, 0);
    shape.closePath();
    const bg = new THREE.ExtrudeGeometry(shape, { depth: 7, bevelEnabled: false });
    bg.translate(0, 0, -3.5);
    const mesh = new THREE.Mesh(bg, m.romanBrick);
    mesh.position.set(p.x, 0, p.y);
    // the wedge leans against the cut end and slopes down into the fallen part
    mesh.rotation.y = Math.atan2(-t.y, t.x) + (side < 0 ? Math.PI : 0);
    g.add(mesh);
  }

  for (const [mat, list] of parts) {
    const mesh = mergedMesh(list, mat);
    if (mesh) g.add(mesh);
  }

  // --- the cavea: stepped tiers from the second ring down to the podium of the arena
  const caveaGeo = (() => {
    const segs = 96;
    const steps: Array<{ a: number; b: number; y: number }> = [];
    const n = 9;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      steps.push({ a: C.a - 9 - t * (C.a - 9 - 44), b: C.b - 9 - t * (C.b - 9 - 27), y: 30 - t * 26 });
    }
    const pos: number[] = [];
    const idx: number[] = [];
    // each tier: tread (horizontal) then riser (vertical) to the next one
    const ring = (a: number, b: number, y: number) => {
      const base = pos.length / 3;
      for (let s = 0; s <= segs; s++) {
        const phi = (s / segs) * Math.PI * 2;
        pos.push(a * Math.cos(phi), y, b * Math.sin(phi));
      }
      return base;
    };
    const strip = (r0: number, r1: number) => {
      for (let s = 0; s < segs; s++) idx.push(r0 + s, r1 + s, r0 + s + 1, r0 + s + 1, r1 + s, r1 + s + 1);
    };
    let prev = ring(steps[0].a, steps[0].b, steps[0].y);
    for (let k = 1; k < steps.length; k++) {
      const s = steps[k];
      const tread = ring(s.a + 1.2, s.b + 1.2, steps[k - 1].y);
      strip(prev, tread);
      const riser = ring(s.a, s.b, s.y);
      strip(tread, riser);
      prev = riser;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  })();
  const cavea = new THREE.Mesh(caveaGeo, new THREE.MeshStandardMaterial({ color: '#a8916f', roughness: 0.97, side: THREE.DoubleSide }));
  g.add(cavea);
  // podium wall around the arena
  const podium = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 4, 64, 1, true), new THREE.MeshStandardMaterial({ color: '#c2b18f', roughness: 0.95, side: THREE.DoubleSide }));
  podium.scale.set(44, 1, 27);
  podium.position.y = 2;
  g.add(podium);

  // arena: sand, the exposed hypogeum walls, and the rebuilt wooden floor at the east end
  const sand = new THREE.Mesh(new THREE.CircleGeometry(1, 48), m.arenaSand);
  sand.scale.set(43.5, 26.5, 1);
  sand.rotation.x = -Math.PI / 2;
  sand.position.y = 0.06;
  g.add(sand);
  const hyp: Array<{ geo: THREE.BufferGeometry; m: THREE.Matrix4 }> = [];
  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  for (let v = -21; v <= 21; v += 3) {
    const half = 41 * Math.sqrt(Math.max(0, 1 - (v / 25) ** 2));
    if (half < 4) continue;
    hyp.push({ geo: wallGeo, m: new THREE.Matrix4().compose(new THREE.Vector3(-half * 0.15 - 2, 0.9, v), new THREE.Quaternion(), new THREE.Vector3(half * 1.7 - 4, 1.8, 0.7)) });
  }
  for (let u = -36; u <= 4; u += 6) hyp.push({ geo: wallGeo, m: new THREE.Matrix4().compose(new THREE.Vector3(u, 0.9, 0), new THREE.Quaternion(), new THREE.Vector3(0.7, 1.8, 40 * Math.sqrt(Math.max(0, 1 - (u / 44) ** 2)))) });
  const hypMesh = mergedMesh(hyp, m.hypogeum);
  if (hypMesh) g.add(hypMesh);
  // rebuilt wooden arena floor over the eastern half of the hypogeum
  const deckClip = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.52, 40, 1, false, -Math.PI / 2, Math.PI), m.arenaWood);
  deckClip.scale.set(25, 1, 40);
  deckClip.rotation.y = Math.PI / 2;
  deckClip.position.set(0, 1.8, 0);
  g.add(deckClip);

  castReceive(g);
  cavea.castShadow = false;

  // physics: the outer ring where it stands, the second ring where it fell (44 boxes)
  const P = 44;
  for (let k = 0; k < P; k++) {
    const p0 = (k / P) * Math.PI * 2;
    const p1 = ((k + 1) / P) * Math.PI * 2;
    const lvl = intact((p0 + p1) / 2);
    const da = lvl > 0 ? 1.3 : 7.8;
    const a = ell(C.a - da, C.b - da, p0);
    const b = ell(C.a - da, C.b - da, p1);
    const mx = (a.x + b.x) / 2;
    const mz = (a.y + b.y) / 2;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const rot = Math.atan2(-(b.y - a.y), b.x - a.x) - C.angle;
    const wx = C.x + mx * Math.cos(C.angle) - mz * Math.sin(C.angle);
    const wz = C.z + mx * Math.sin(C.angle) + mz * Math.cos(C.angle);
    physics.addStaticBox(wx, 6, wz, len / 2 + 0.4, 6, 1.6, 0.5, 0.05, rot);
  }
  return g;
}

/* ================================================================ 3. Vittoriano */

function createVittorianoInscription(text: string): THREE.CanvasTexture {
  return wideTexture(1024, 128, (ctx, w, h) => {
    ctx.fillStyle = '#eeeae0';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#b08a3a';
    ctx.font = '700 72px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 4, w - 40);
  });
}

/**
 * Altare della Patria / Vittoriano (Sacconi, 1885-1935) in white Botticino marble: the broad stairs
 * from Piazza Venezia, the Altar of the Fatherland with Dea Roma on gold, the equestrian statue of
 * Vittorio Emanuele II, the curved portico of 16 Corinthian columns crowned by statues of the
 * regions, and the two propylaea with the gilded quadrigas of Unity and Liberty.
 * Local frame: origin at the statue, -Z towards Piazza Venezia.
 */
function buildVittoriano(m: RomeMaterials, physics: PhysicsWorld): THREE.Group {
  const V = VITTORIANO;
  const yaw = Math.atan2(-V.front.x, -V.front.z);
  const g = new THREE.Group();
  g.name = 'Vittoriano';
  g.position.set(V.statue.x, 0, V.statue.z);
  g.rotation.y = yaw;
  const W = m.botticino;
  const S = m.botticinoShade;
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material = W) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    b.position.set(x, y + h / 2, z);
    g.add(b);
    return b;
  };
  const steps = (x: number, w: number, z0: number, z1: number, y0: number, y1: number, n: number) => {
    // stair flight rising from z0 (low) to z1 (high)
    for (let i = 0; i < n; i++) {
      const t = (i + 1) / n;
      const zA = z0 + (z1 - z0) * (i / n);
      const depth = Math.abs(z1 - zA);
      box(w, y0 + (y1 - y0) * t - y0, depth, x, y0, (zA + z1) / 2 + (z1 > z0 ? 0 : 0), i % 2 ? W : S);
    }
  };

  // --- level 0: the great base with the forward wings and the two fountains
  box(124, 12, 105, 0, 0, 22.5);
  for (const sx of [-1, 1]) {
    box(36, 12, 26, sx * 44, 0, -43);
    // rusticated band and cornice
    box(37, 0.8, 27, sx * 44, 11.2, -43, S);
    // Adriatic / Tyrrhenian fountain basins at the front corners
    const basin = new THREE.Mesh(new THREE.BoxGeometry(22, 1.0, 8), S);
    basin.position.set(sx * 44, 0.5, -60);
    g.add(basin);
    const water = new THREE.Mesh(new THREE.BoxGeometry(21, 0.1, 7), m.waterSurface);
    water.position.set(sx * 44, 0.95, -60);
    g.add(water);
    const group = createStatueOnPedestal(2.0, 4.2, W, W);
    group.position.set(sx * 44, 0, -57.5);
    group.rotation.y = Math.PI;
    g.add(group);
    // winged victories on columns at the front corners of the terrace
    const col = createCorinthianColumn(9, 0.55, W, S, 20);
    col.position.set(sx * 27, 12, -32);
    g.add(col);
    const vic = createWingedVictory(m.gildedBronze, m.gildedBronzeDark);
    vic.position.set(sx * 27, 21, -32);
    vic.rotation.y = Math.PI;
    g.add(vic);
  }
  box(126, 0.8, 107, 0, 11.6, 22.5, S);
  // main staircase from the piazza up to the Altar terrace
  steps(0, 40, -66, -30, 0, 12, 12);

  // --- the Altare della Patria: wall with Dea Roma in a gilded niche, the tomb of the Unknown Soldier
  box(54, 9, 8, 0, 12, -22);
  const gold = new THREE.MeshStandardMaterial({ color: '#d9a93e', roughness: 0.35, metalness: 0.75 });
  const niche = new THREE.Mesh(new THREE.PlaneGeometry(6, 7.4), gold);
  niche.position.set(0, 16.4, -26.06);
  niche.rotation.y = Math.PI;
  g.add(niche);
  const dea = createStatueOnPedestal(1.4, 4.6, W, W);
  dea.position.set(0, 12, -27);
  dea.rotation.y = Math.PI;
  g.add(dea);
  // relief friezes of the Italian cities either side of the niche
  const relMat = new THREE.MeshStandardMaterial({ map: createReliefTexture(77, 7, '#ebe6da'), roughness: 0.8 });
  for (const sx of [-1, 1]) {
    const rel = new THREE.Mesh(new THREE.PlaneGeometry(18, 4), relMat);
    rel.position.set(sx * 15, 16.8, -26.06);
    rel.rotation.y = Math.PI;
    g.add(rel);
  }
  box(56, 0.7, 9, 0, 21, -22, S);
  // side flights up to the statue terrace
  for (const sx of [-1, 1]) steps(sx * 33, 10, -30, -20, 12, 20, 8);

  // --- level 1: the statue terrace
  box(116, 8, 92, 0, 12, 28);
  box(118, 0.6, 94, 0, 19.6, 28, S);
  // pedestal of the equestrian statue with its relief band
  box(16, 9, 10, 0, 20, 0, S);
  const pedRel = new THREE.MeshStandardMaterial({ map: createReliefTexture(91, 6, '#e4dfd2'), roughness: 0.8 });
  for (const sz of [-1, 1]) {
    const pr = new THREE.Mesh(new THREE.PlaneGeometry(14, 3.2), pedRel);
    pr.position.set(0, 25, sz * 5.04);
    if (sz < 0) pr.rotation.y = Math.PI;
    g.add(pr);
  }
  box(17, 2, 11, 0, 29, 0);
  // equestrian statue of Vittorio Emanuele II (12 m gilded bronze)
  const eq = new THREE.Group();
  eq.position.set(0, 31, 0);
  const horse = createHorse(m.gildedBronze, m.gildedBronzeDark, 0.15, 0.5);
  horse.scale.setScalar(2.8);
  eq.add(horse);
  const rider = createStatueOnPedestal(0.01, 3.4, m.gildedBronze, m.gildedBronze);
  rider.position.set(0, 5.7, 0.3);
  rider.scale.setScalar(1.6);
  eq.add(rider);
  g.add(eq);

  // --- level 2: the high terrace under the portico, with the central flight
  box(112, 15, 46, 0, 20, 52);
  box(114, 0.7, 48, 0, 34.4, 52, S);
  steps(0, 34, 10, 29, 20, 35, 14);
  for (const sx of [-1, 1]) box(10, 15, 22, sx * 22, 20, 18, S);

  // --- the portico: 16 Corinthian columns on a shallow concave curve, back wall, entablature, statues
  const R = 260;
  const zc = (x: number) => 45 - (x * x) / (2 * R);
  const colXs = Array.from({ length: 16 }, (_, i) => -31.5 + i * 4.2);
  for (const x of colXs) {
    const col = createCorinthianColumn(17, 0.95, W, S, 24);
    col.position.set(x, 35, zc(x));
    g.add(col);
  }
  box(70, 21, 3, 0, 35, 54, S);
  for (let i = 0; i < 15; i++) {
    const x = -29.4 + i * 4.2;
    const win = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 5), new THREE.MeshStandardMaterial({ color: '#6d6a63', roughness: 0.9 }));
    win.position.set(x, 41, 52.45);
    win.rotation.y = Math.PI;
    g.add(win);
  }
  // coffered portico ceiling and the curved entablature (built from short straight pieces)
  for (let i = 0; i < 15; i++) {
    const xa = colXs[i];
    const xb = colXs[i + 1];
    const za = zc(xa);
    const zb = zc(xb);
    const len = Math.hypot(xb - xa, zb - za);
    const rot = -Math.atan2(zb - za, xb - xa);
    const piece = new THREE.Mesh(new THREE.BoxGeometry(len + 0.3, 3.4, 3.2), W);
    piece.position.set((xa + xb) / 2, 52 + 1.7, (za + zb) / 2);
    piece.rotation.y = rot;
    g.add(piece);
    const ceil = new THREE.Mesh(new THREE.BoxGeometry(len + 0.3, 1.0, 9), S);
    ceil.position.set((xa + xb) / 2, 52.4, (za + zb) / 2 + 4.6);
    ceil.rotation.y = rot;
    g.add(ceil);
    const attic = new THREE.Mesh(new THREE.BoxGeometry(len + 0.3, 3.6, 2.6), S);
    attic.position.set((xa + xb) / 2, 55.4 + 1.8, (za + zb) / 2 + 0.3);
    attic.rotation.y = rot;
    g.add(attic);
  }
  // the 16 statues of the Italian regions above the columns
  for (const x of colXs) {
    const st = createStatueOnPedestal(0.6, 3.6, W, W);
    st.position.set(x, 59, zc(x) - 0.2);
    st.rotation.y = Math.PI;
    g.add(st);
  }

  // --- the propylaea with the quadrigas (Unità on the west, Libertà on the east)
  const ins = ['PATRIAE · VNITATI', 'CIVIVM · LIBERTATI'];
  [-1, 1].forEach((sx, k) => {
    const px = sx * 45;
    const pz = 49;
    box(17, 22, 20, px, 35, pz + 2, S);
    for (let i = 0; i < 4; i++) {
      const col = createCorinthianColumn(17, 0.95, W, S, 24);
      col.position.set(px - 6 + i * 4, 35, pz - 9.5);
      g.add(col);
    }
    box(18, 3.4, 22, px, 52, pz + 1);
    const insMat = new THREE.MeshStandardMaterial({ map: createVittorianoInscription(ins[k]), roughness: 0.7 });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(16, 2.2), insMat);
    plate.position.set(px, 53.7, pz - 10.06);
    plate.rotation.y = Math.PI;
    g.add(plate);
    box(18.6, 1.0, 22.6, px, 55.4, pz + 1, S);
    box(15, 6, 18, px, 56.4, pz + 1);
    const quad = createQuadriga(m.gildedBronze, m.gildedBronzeDark);
    quad.position.set(px, 62.4, pz);
    quad.scale.setScalar(1.5);
    g.add(quad);
  });

  // --- braziers of the eternal flame and tricolore flags on the piazza edge
  const flagTex = canvasTexture(128, (ctx, s) => drawItalianFlag(ctx, s, s), false);
  const flagMat = new THREE.MeshStandardMaterial({ map: flagTex, roughness: 0.8, side: THREE.DoubleSide });
  const poleMat = new THREE.MeshStandardMaterial({ color: '#d9dcdc', roughness: 0.35, metalness: 0.6 });
  const flame = new THREE.MeshBasicMaterial({ color: '#ffb347', toneMapped: false });
  for (const sx of [-1, 1]) {
    const brazier = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.4, 1.2, 12), m.gildedBronzeDark);
    brazier.position.set(sx * 9, 12.6, -29);
    g.add(brazier);
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.4, 8), flame);
    f.position.set(sx * 9, 13.9, -29);
    g.add(f);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 18, 8), poleMat);
    pole.position.set(sx * 24, 9, -68);
    g.add(pole);
    const fg = new THREE.PlaneGeometry(6, 4);
    fg.translate(3, 0, 0);
    const flag = new THREE.Mesh(fg, flagMat);
    flag.position.set(sx * 24, 15.6, -68);
    flag.rotation.y = Math.PI / 2 + 0.4;
    g.add(flag);
  }
  castReceive(g);

  // physics: the base, the forward wings and the lower half of the stairs (local -> world)
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const add = (lx: number, lz: number, hx: number, hy: number, hz: number) =>
    physics.addStaticBox(V.statue.x + lx * c + lz * sn, hy, V.statue.z - lx * sn + lz * c, hx, hy, hz, 0.6, 0.05, yaw);
  add(0, 22.5, 62, 6, 52.5);
  for (const sx of [-1, 1]) add(sx * 44, -43, 18, 6, 13);
  add(0, -48, 20, 3, 18);
  for (const sx of [-1, 1]) add(sx * 44, -60, 11, 0.6, 4);
  for (const sx of [-1, 1]) physics.addStaticCylinder(V.statue.x + sx * 24 * c - 68 * sn, 2, V.statue.z - sx * 24 * sn - 68 * c, 2, 0.2);
  return g;
}

/* ================================================================ 4. Trajan's Column */

function createHelixReliefTexture(): THREE.CanvasTexture {
  const t = canvasTexture(
    512,
    (ctx, s) => {
      ctx.fillStyle = '#ddd3bd';
      ctx.fillRect(0, 0, s, s);
      // one turn of the spiral band per texture tile: the band edge climbs from y = 0 at x = 0 to y = s at x = s
      ctx.strokeStyle = '#a99b7f';
      ctx.lineWidth = 14;
      for (const off of [-s, 0, s]) {
        ctx.beginPath();
        ctx.moveTo(0, s - off);
        ctx.lineTo(s, -off);
        ctx.stroke();
      }
      // figures (soldiers, boats, forts) between the band edges
      ctx.fillStyle = 'rgba(126, 112, 88, 0.7)';
      for (let i = 0; i < 60; i++) {
        const x = (i / 60) * s;
        const yEdge = s - x;
        const y = (yEdge - s * 0.5 + s * 2) % s;
        const hh = 70 + hash(i * 11) * 50;
        ctx.fillRect(x, y - hh / 2, 5, hh * 0.7);
        ctx.beginPath();
        ctx.arc(x + 2.5, y - hh / 2 - 6, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    true
  );
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 23);
  return t;
}

function buildTrajanColumn(m: RomeMaterials, physics: PhysicsWorld): THREE.Group {
  const T = TRAJAN_COLUMN;
  const g = new THREE.Group();
  g.name = 'ColonnaTraiana';
  g.position.set(T.x, 0, T.z);
  const pedTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#ddd3bd';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = 'rgba(126, 112, 88, 0.65)';
      // heaped Dacian arms (shields, helmets) on the pedestal
      for (let i = 0; i < 40; i++) {
        ctx.beginPath();
        ctx.ellipse(hash(i) * s, s * 0.25 + hash(i + 99) * s * 0.7, 10 + hash(i * 3) * 14, 7 + hash(i * 5) * 9, hash(i * 7) * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#e6dfcd';
      ctx.fillRect(s * 0.25, s * 0.1, s * 0.5, s * 0.28);
      ctx.fillStyle = '#5a4e3c';
      ctx.font = '700 15px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('SENATVS · POPVLVSQVE', s / 2, s * 0.18);
      ctx.fillText('ROMANVS · IMP · CAESARI', s / 2, s * 0.25);
      ctx.fillText('DIVI · NERVAE · F · TRAIANO', s / 2, s * 0.32);
    },
    false
  );
  const pedMat = new THREE.MeshStandardMaterial({ map: pedTex, roughness: 0.85 });
  const ped = new THREE.Mesh(new THREE.BoxGeometry(5.6, 5.3, 5.6), pedMat);
  ped.position.y = 2.65;
  g.add(ped);
  const pedCap = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.5, 6.1), m.marble);
  pedCap.position.y = 5.55;
  g.add(pedCap);
  const laurel = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.38, 8, 28), m.marble);
  laurel.rotation.x = Math.PI / 2;
  laurel.position.y = 6.1;
  g.add(laurel);
  const shaftH = 26.6;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.85, shaftH, 36, 1, true), new THREE.MeshStandardMaterial({ map: createHelixReliefTexture(), roughness: 0.82 }));
  shaft.position.y = 6.4 + shaftH / 2;
  g.add(shaft);
  const y1 = 6.4 + shaftH;
  const echinus = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 1.65, 0.8, 24), m.marble);
  echinus.position.y = y1 + 0.4;
  g.add(echinus);
  const abacus = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.6, 4.3), m.marble);
  abacus.position.y = y1 + 1.1;
  g.add(abacus);
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 1.4, 16), m.marble);
  drum.position.y = y1 + 2.1;
  g.add(drum);
  // bronze St Peter (since 1587)
  const peter = createStatueOnPedestal(0.2, 4.0, m.bronze, m.bronze);
  peter.position.y = y1 + 2.8;
  g.add(peter);
  castReceive(g);
  physics.addStaticBox(T.x, 3, T.z, 2.9, 3, 2.9, 0.5, 0.05);
  return g;
}

/* ================================================================ 5. Fora: column stumps & standing temple columns */

/** frame along Via dei Fori Imperiali: s along the road (towards the Colosseum), t to the north-east */
const FORA = { ox: -470, oz: -523, dx: 0.8, dz: 0.6 };
const foraPoint = (s: number, t: number) => ({ x: FORA.ox + FORA.dx * s + FORA.dz * t, z: FORA.oz + FORA.dz * s - FORA.dx * t });

function buildFora(m: RomeMaterials, opts: MunichLandmarksOptions, keepClear: Array<{ x: number; z: number; r: number }>): THREE.Group {
  const g = new THREE.Group();
  g.name = 'ForiImperiali';
  const roadYaw = Math.atan2(-FORA.dz, FORA.dx);
  const ok = (x: number, z: number, r: number) => opts.isFree(x, z, r) && !opts.onCarriageway(x, z);

  const stumps: Record<string, Array<{ geo: THREE.BufferGeometry; m: THREE.Matrix4 }>> = { granite: [], cipollino: [], marble: [], base: [] };
  const stumpGeo = new THREE.CylinderGeometry(1, 1.05, 1, 14);
  const baseGeo = new THREE.BoxGeometry(1, 1, 1);
  const addStump = (x: number, z: number, r: number, h: number, kind: 'granite' | 'cipollino' | 'marble', k: number) => {
    stumps.base.push({ geo: baseGeo, m: new THREE.Matrix4().compose(new THREE.Vector3(x, 0.3, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), roadYaw), new THREE.Vector3(r * 2.7, 0.6, r * 2.7)) });
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler((hash(k) - 0.5) * 0.04, 0, (hash(k + 5) - 0.5) * 0.04));
    stumps[kind].push({ geo: stumpGeo, m: new THREE.Matrix4().compose(new THREE.Vector3(x, 0.6 + h / 2, z), tilt, new THREE.Vector3(r, h, r)) });
    opts.physics.addStaticCylinder(x, (0.6 + h) / 2, z, (0.6 + h) / 2, r * 1.3);
  };

  // rows of column stumps: Basilica Ulpia (grey granite), Forum of Caesar, Forum of Augustus, Templum Pacis
  const rows: Array<{ s0: number; s1: number; t: number[]; step: number; kind: 'granite' | 'cipollino' | 'marble'; r: number; hMin: number; hMax: number }> = [
    { s0: -120, s1: -45, t: [42, 52, 62], step: 6, kind: 'granite', r: 0.55, hMin: 1.2, hMax: 6.5 },
    { s0: 0, s1: 70, t: [-34, -58], step: 6.5, kind: 'cipollino', r: 0.5, hMin: 0.8, hMax: 5.5 },
    { s0: 95, s1: 150, t: [34, 46], step: 6, kind: 'marble', r: 0.5, hMin: 0.8, hMax: 4.5 },
    { s0: 260, s1: 330, t: [24], step: 5.5, kind: 'marble', r: 0.48, hMin: 2.5, hMax: 7.5 },
  ];
  let k = 0;
  for (const row of rows) {
    for (const t of row.t) {
      for (let s = row.s0; s <= row.s1; s += row.step) {
        k++;
        if (hash(k * 17 + 3) < 0.18) continue;
        const p = foraPoint(s, t);
        if (!ok(p.x, p.z, row.r * 2.2)) continue;
        addStump(p.x, p.z, row.r, row.hMin + hash(k * 7) * (row.hMax - row.hMin), row.kind, k);
      }
    }
  }
  const matFor: Record<string, THREE.Material> = { granite: m.graniteGrey, cipollino: m.cipollino, marble: m.marble, base: m.travertineLight };
  for (const [kind, list] of Object.entries(stumps)) {
    const mesh = mergedMesh(list, matFor[kind]);
    if (mesh) g.add(mesh);
  }

  // standing temple fronts: three columns with their entablature (Mars Ultor, Venus Genetrix, Colonnacce of Nerva)
  const temples = [
    { s: 128, t: 66, n: 3, h: 15, r: 0.85, mat: m.marble, frieze: false },
    { s: 40, t: -84, n: 3, h: 12.5, r: 0.7, mat: m.marble, frieze: false },
    { s: 214, t: 30, n: 2, h: 10.5, r: 0.6, mat: m.cipollino, frieze: true },
  ];
  for (const tp of temples) {
    let p = foraPoint(tp.s, tp.t);
    const safe = findSafeSpot(p.x, p.z, 3.5, opts.isFree, opts.onCarriageway);
    if (!safe) continue;
    p = { x: safe[0], z: safe[1] };
    const tg = new THREE.Group();
    tg.position.set(p.x, 0, p.z);
    tg.rotation.y = roadYaw;
    const gap = tp.r * 4.4;
    const podH = 2.2;
    const podium = new THREE.Mesh(new THREE.BoxGeometry(gap * tp.n + 2, podH, tp.r * 5), m.tufa);
    podium.position.y = podH / 2;
    tg.add(podium);
    for (let i = 0; i < tp.n; i++) {
      const col = createCorinthianColumn(tp.h, tp.r, tp.mat, tp.mat, 24);
      col.position.set((i - (tp.n - 1) / 2) * gap, podH, 0);
      tg.add(col);
    }
    const arch = new THREE.Mesh(new THREE.BoxGeometry(gap * (tp.n - 1) + tp.r * 3, 1.3, tp.r * 3), tp.mat);
    arch.position.y = podH + tp.h + 0.65;
    tg.add(arch);
    if (tp.frieze) {
      // attic with the relief of Minerva over the Colonnacce
      const att = new THREE.Mesh(new THREE.BoxGeometry(gap * (tp.n - 1) + tp.r * 3, 2.4, tp.r * 2.6), new THREE.MeshStandardMaterial({ map: createReliefTexture(41, 3), roughness: 0.85 }));
      att.position.y = podH + tp.h + 2.5;
      tg.add(att);
    } else {
      const cor = new THREE.Mesh(new THREE.BoxGeometry(gap * (tp.n - 1) + tp.r * 3.6, 0.7, tp.r * 3.6), tp.mat);
      cor.position.y = podH + tp.h + 1.65;
      tg.add(cor);
    }
    castReceive(tg);
    g.add(tg);
    const len = gap * tp.n + 2;
    opts.physics.addStaticBox(p.x, podH, p.z, len / 2, podH, tp.r * 2.5, 0.5, 0.05, roadYaw);
    keepClear.push({ x: p.x, z: p.z, r: len / 2 + 2 });
  }
  castReceive(g);
  return g;
}

/* ================================================================ 6. Umbrella pines (Pinus pinea) */

function buildUmbrellaPines(m: RomeMaterials, opts: MunichLandmarksOptions, avoid: Array<{ x: number; z: number; r: number }>): { group: THREE.Group; spots: Array<[number, number]> } {
  const g = new THREE.Group();
  g.name = 'PiniDiRoma';
  // candidate stands: Via di San Gregorio, the Palatine slope, Colle Oppio, along the Fora and Piazza del Colosseo
  const cands: Array<[number, number]> = [];
  for (let z = 40; z <= 250; z += 14) for (const x of [-60, -12, -100]) cands.push([x + (hash(z + x) - 0.5) * 8, z]);
  for (let x = -260; x <= -60; x += 16) for (const z of [-60, -10, 40]) cands.push([x + (hash(x * 3 + z) - 0.5) * 10, z + (hash(x + z * 7) - 0.5) * 12]);
  for (let x = 200; x <= 370; x += 15) for (const z of [-230, -200, -170]) cands.push([x, z + (hash(x * 5 + z) - 0.5) * 10]);
  for (let s = -40; s <= 420; s += 22) for (const t of [-30, 30]) {
    const p = foraPoint(s, t + (hash(s * 3 + t) - 0.5) * 6);
    cands.push([p.x, p.z]);
  }
  for (let i = 0; i < 10; i++) cands.push([-130 + i * 13, -150 + (hash(i * 9) - 0.5) * 20]);

  const spots: Array<[number, number]> = [];
  const clear = (x: number, z: number) => {
    for (const a of avoid) if (Math.hypot(x - a.x, z - a.z) < a.r + 4) return false;
    for (const s of spots) if (Math.hypot(x - s[0], z - s[1]) < 9) return false;
    // keep well off the carriageways (the crown spreads 5 m)
    for (const [ox, oz] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]] as const) if (opts.onCarriageway(x + ox, z + oz)) return false;
    return opts.isFree(x, z, 2.2);
  };
  for (const [x, z] of cands) if (clear(x, z)) spots.push([x, z]);

  // three tree shapes: tall slightly leaning trunk, flat umbrella crown of overlapping cushions
  const variants = [0, 1, 2].map((v) => {
    const H = 13 + v * 2.2;
    const lean = 0.06 + v * 0.05;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      pts.push(new THREE.Vector3(Math.sin(t * 1.3) * lean * H * 0.9, t * H, Math.sin(t * 2 + v) * 0.4));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const trunk = new THREE.TubeGeometry(curve, 10, 0.32, 7, false);
    // taper
    const pos = trunk.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const c = curve.getPoint(Math.min(1, Math.max(0, y / H)));
      const k = 1 - (y / H) * 0.45;
      pos.setX(i, c.x + (pos.getX(i) - c.x) * k);
      pos.setZ(i, c.z + (pos.getZ(i) - c.z) * k);
    }
    trunk.computeVertexNormals();
    const top = curve.getPoint(1);
    const branches: THREE.BufferGeometry[] = [trunk];
    const crowns: THREE.BufferGeometry[] = [];
    const lumps = 7 + v;
    for (let i = 0; i < lumps; i++) {
      const a = (i / lumps) * Math.PI * 2 + v;
      const r = i === 0 ? 0 : 2.4 + hash(i * 13 + v) * 1.6;
      const cx = top.x + Math.cos(a) * r;
      const cz = top.z + Math.sin(a) * r;
      const cy = top.y + 0.6 + hash(i + v * 7) * 0.9 - r * 0.12;
      const s = new THREE.SphereGeometry(2.6 + hash(i * 3 + v) * 0.9, 9, 6);
      s.scale(1, 0.38, 1);
      s.translate(cx, cy, cz);
      crowns.push(s);
      if (i > 0 && i % 2 === 0) {
        const bc = new THREE.CatmullRomCurve3([top.clone().setY(top.y - 1.6), new THREE.Vector3((top.x + cx) / 2, cy - 0.9, (top.z + cz) / 2), new THREE.Vector3(cx, cy - 0.3, cz)]);
        branches.push(new THREE.TubeGeometry(bc, 4, 0.14, 5, false));
      }
    }
    const wood = mergeGeometries(branches.map((b) => b.toNonIndexed()).map((b) => { b.deleteAttribute('uv'); return b; }), false)!;
    const crown = mergeGeometries(crowns.map((c) => c.toNonIndexed()), false)!;
    return { wood, crown, H };
  });

  const byVariant: Array<Array<[number, number]>> = [[], [], []];
  spots.forEach((s, i) => byVariant[Math.floor(hash(i * 7 + 1) * 3)].push(s));
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const col = new THREE.Color();
  byVariant.forEach((list, v) => {
    if (!list.length) return;
    const wood = new THREE.InstancedMesh(variants[v].wood, m.pineBark, list.length);
    const crown = new THREE.InstancedMesh(variants[v].crown, m.pineNeedles, list.length);
    list.forEach(([x, z], i) => {
      const sc = 0.85 + hash(i * 11 + v) * 0.35;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash(i * 5 + v * 3) * Math.PI * 2);
      mtx.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(sc, sc, sc));
      wood.setMatrixAt(i, mtx);
      crown.setMatrixAt(i, mtx);
      col.set('#ffffff').multiplyScalar(0.85 + hash(i * 3 + v) * 0.3);
      crown.setColorAt(i, col);
      opts.physics.addStaticCylinder(x, 2, z, 2, 0.4);
    });
    for (const im of [wood, crown]) {
      im.castShadow = true;
      im.receiveShadow = true;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      g.add(im);
    }
  });
  return { group: g, spots };
}

/* ================================================================ 7. Roman street icons: Metro "M", nasoni */

function buildRomeStreetIcons(m: RomeMaterials, opts: MunichLandmarksOptions, anim: AnimatedWater): THREE.Group {
  const g = new THREE.Group();
  g.name = 'RomeStreetIcons';
  const silver = new THREE.MeshStandardMaterial({ color: '#b7bec4', roughness: 0.38, metalness: 0.72 });
  const mTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#c8102e';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 10;
      ctx.strokeRect(12, 12, s - 24, s - 24);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 190px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('M', s / 2, s / 2 + 12);
    },
    false
  );
  const mMat = new THREE.MeshStandardMaterial({ map: mTex, emissive: '#ff2a3a', emissiveMap: mTex, emissiveIntensity: 0.35, roughness: 0.35 });
  const stations: Array<{ x: number; z: number; name: string; line: string }> = [
    { x: 95, z: -182, name: 'Colosseo', line: 'B' },
    { x: -14, z: -206, name: 'Colosseo · Fori Imperiali', line: 'C' },
    { x: -612, z: -668, name: 'Piazza Venezia', line: 'C' },
    { x: 210, z: -505, name: 'Cavour', line: 'B' },
  ];
  for (const st of stations) {
    const pos = findSafeSpot(st.x, st.z, 0.8, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const [sx, sz] = pos;
    const sign = new THREE.Group();
    sign.position.set(sx, 0, sz);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 3.9, 10), silver);
    pole.position.y = 1.95;
    sign.add(pole);
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.95, 0.22), mMat);
    cube.position.y = 4.35;
    sign.add(cube);
    const cube2 = cube.clone();
    cube2.rotation.y = Math.PI / 2;
    sign.add(cube2);
    const plateTex = canvasTexture(
      256,
      (ctx, s) => {
        ctx.fillStyle = '#1d2a44';
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = st.line === 'B' ? '#1d6fd6' : '#1fa34a';
        ctx.fillRect(0, 0, 54, s);
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 40px Inter, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(st.line, 27, s / 2);
        ctx.font = '700 24px Inter, Arial, sans-serif';
        ctx.fillText(st.name, 155, s / 2, 190);
      },
      false
    );
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.3, 0.08), new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 }));
    plate.position.y = 3.55;
    sign.add(plate);
    castReceive(sign);
    g.add(sign);
    opts.physics.addStaticCylinder(sx, 1.5, sz, 1.5, 0.16);
  }

  // nasoni: the cast-iron drinking fountains with their curved spout and a never-ending stream
  const stream = new THREE.MeshStandardMaterial({ color: '#dff6ff', emissive: '#7fd8ff', emissiveIntensity: 0.4, transparent: true, opacity: 0.75, roughness: 0.1 });
  const nasoni: Array<[number, number]> = [[-560, -620], [-430, -470], [-300, -420], [-170, -330], [-60, -190], [-40, 60], [150, -175], [-700, -600]];
  nasoni.forEach(([nx, nz], i) => {
    const pos = findSafeSpot(nx, nz, 0.5, opts.isFree, opts.onCarriageway);
    if (!pos) return;
    const n = new THREE.Group();
    n.position.set(pos[0], 0, pos[1]);
    n.rotation.y = hash(i * 7) * Math.PI * 2;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 1.15, 12), m.castIron);
    body.position.y = 0.575;
    n.add(body);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.21, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), m.castIron);
    cap.position.y = 1.15;
    n.add(cap);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.03, 5, 14), m.castIron);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.95;
    n.add(ring);
    const spoutCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.75, 0.18), new THREE.Vector3(0, 0.8, 0.36), new THREE.Vector3(0, 0.68, 0.46)]);
    n.add(new THREE.Mesh(new THREE.TubeGeometry(spoutCurve, 6, 0.035, 6, false), m.castIron));
    const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.62, 5), stream);
    jet.position.set(0, 0.36, 0.47);
    n.add(jet);
    anim.plumes.push({ mesh: jet, baseY: 0.36, baseScaleY: 1, phase: i * 0.7, amp: 0.03 });
    const grate = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.04, 0.45), m.darkIron);
    grate.position.set(0, 0.02, 0.45);
    n.add(grate);
    castReceive(n);
    g.add(n);
    opts.physics.addStaticCylinder(pos[0], 0.6, pos[1], 0.6, 0.25);
  });
  return g;
}

/* ================================================================ 8. Skyline: St Peter's dome */

/**
 * St Peter's Basilica outside the map, drawn on the horizon in its real bearing (re-placed every
 * frame around the camera, scaled to its real angular size, slightly exaggerated like the GTA skyline).
 */
function buildSkyline(): { group: THREE.Group; onCamera: (cam: THREE.Vector3) => void } {
  const group = new THREE.Group();
  group.name = 'RomeSkyline';
  const haze = (c: string) => new THREE.MeshBasicMaterial({ color: c, fog: false, transparent: true, opacity: 0.92, depthWrite: false });
  const sp = new THREE.Group();
  const stone = haze('#c9bfb4');
  const shade = haze('#a99f99');
  const domeMat = haze('#9aa4ad');
  const ribMat = haze('#d6d2cc');
  // nave and Maderno's facade (towards the camera from the east)
  const nave = new THREE.Mesh(new THREE.BoxGeometry(150, 46, 60), shade);
  nave.position.set(-40, 23, 0);
  sp.add(nave);
  const facade = new THREE.Mesh(new THREE.BoxGeometry(14, 50, 116), stone);
  facade.position.set(38, 25, 0);
  sp.add(facade);
  // transept block and the drum with paired columns
  const transept = new THREE.Mesh(new THREE.BoxGeometry(70, 50, 140), stone);
  transept.position.set(-60, 25, 0);
  sp.add(transept);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(27, 27, 22, 32), stone);
  base.position.set(-60, 61, 0);
  sp.add(base);
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(23, 23, 20, 32), shade);
  drum.position.set(-60, 82, 0);
  sp.add(drum);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const c = new THREE.Mesh(new THREE.BoxGeometry(3, 20, 3), stone);
    c.position.set(-60 + Math.cos(a) * 24, 82, Math.sin(a) * 24);
    sp.add(c);
  }
  // Michelangelo's raised dome with 16 ribs, the lantern and the cross
  const dome = new THREE.Mesh(new THREE.SphereGeometry(22, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
  dome.scale.y = 1.45;
  dome.position.set(-60, 92, 0);
  sp.add(dome);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 8; k++) {
      const t = (k / 8) * (Math.PI / 2) * 0.92;
      pts.push(new THREE.Vector3(Math.cos(t) * 22.4 * Math.cos(a), Math.sin(t) * 22.4 * 1.45, Math.cos(t) * 22.4 * Math.sin(a)));
    }
    const rib = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.8, 4, false), ribMat);
    rib.position.set(-60, 92, 0);
    sp.add(rib);
  }
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5, 14, 16), stone);
  lantern.position.set(-60, 92 + 31 + 7, 0);
  sp.add(lantern);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(4.4, 6, 16), domeMat);
  spire.position.set(-60, 92 + 31 + 17, 0);
  sp.add(spire);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1.6, 10, 8), haze('#d8b85a'));
  ball.position.set(-60, 92 + 31 + 21, 0);
  sp.add(ball);
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.8, 6, 0.8), haze('#d8b85a'));
  crossV.position.set(-60, 92 + 31 + 25, 0);
  sp.add(crossV);
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 3.6), haze('#d8b85a'));
  crossH.position.set(-60, 92 + 31 + 26, 0);
  sp.add(crossH);
  // the two minor domes
  for (const zz of [-36, 36]) {
    const md = new THREE.Mesh(new THREE.SphereGeometry(8, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
    md.scale.y = 1.4;
    md.position.set(-30, 52, zz);
    sp.add(md);
  }
  sp.traverse((c) => {
    if (c instanceof THREE.Mesh) {
      c.frustumCulled = false;
      c.renderOrder = -1;
      c.castShadow = false;
      c.receiveShadow = false;
    }
  });
  group.add(sp);

  const HORIZON_R = 335;
  return {
    group,
    onCamera: (cam) => {
      const dx = ST_PETER.x - cam.x;
      const dz = ST_PETER.z - cam.z;
      const d = Math.hypot(dx, dz) || 1;
      const k = (HORIZON_R / d) * 2.8;
      sp.position.set(cam.x + (dx / d) * HORIZON_R, -6 * k, cam.z + (dz / d) * HORIZON_R);
      sp.scale.setScalar(k);
      // the facade faces east, the dome stands west of it: keep the nave's axis east-west
      sp.rotation.y = 0;
    },
  };
}

/* ================================================================ main entry */

export function buildRomeLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult {
  const group = new THREE.Group();
  group.name = 'RomeBespokeLandmarks';
  const m = createRomeMaterials(createMaterials());
  const anim: AnimatedWater = { plumes: [], veils: [], rings: [], scrollTextures: [], particles: [] };
  const animated = new Set<THREE.Object3D>();

  const keepClearZones: Array<{ x: number; z: number; r: number }> = [
    { x: ARCO_DI_COSTANTINO.x, z: ARCO_DI_COSTANTINO.z, r: 22 },
    { x: COLOSSEO.x, z: COLOSSEO.z, r: 100 },
    { x: TRAJAN_COLUMN.x, z: TRAJAN_COLUMN.z, r: 6 },
    { x: VITTORIANO.statue.x, z: VITTORIANO.statue.z, r: 60 },
  ];

  // the Item Drive leaves Via dei Fori Imperiali in a curve across Piazza del Colosseo onto the arch
  // axis: keep the OSM trees, palms and lamps off it
  {
    const A = ARCO_DI_COSTANTINO;
    const along = (d: number) => ({ x: A.x + Math.sin(A.yaw) * d, z: A.z + Math.cos(A.yaw) * d });
    const b = { x: 34, z: -147 };
    const c1 = { x: 42, z: -133 };
    const c2 = along(30);
    const p3 = along(16);
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const u = 1 - t;
      keepClearZones.push({
        x: u * u * u * b.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
        z: u * u * u * b.z + 3 * u * u * t * c1.z + 3 * u * t * t * c2.z + t * t * t * p3.z,
        r: 9,
      });
    }
  }

  group.add(buildArcoDiCostantino(m, opts.physics));
  group.add(buildColosseo(m, opts.physics));
  group.add(buildVittoriano(m, opts.physics));
  group.add(buildTrajanColumn(m, opts.physics));
  group.add(buildFora(m, opts, keepClearZones));
  group.add(buildRomeStreetIcons(m, opts, anim));
  // pines stay clear of the landmarks and the arch approach across Piazza del Colosseo
  const pines = buildUmbrellaPines(m, opts, [
    ...keepClearZones,
    { x: 20, z: -80, r: 26 },
    { x: 30, z: -130, r: 20 },
  ]);
  group.add(pines.group);
  for (const [x, z] of pines.spots) keepClearZones.push({ x, z, r: 3 });

  const skyline = buildSkyline();
  group.add(skyline.group);
  animated.add(skyline.group);
  skyline.group.traverse((o) => animated.add(o));

  const landmarks = [
    { n: 'Arco di Costantino', x: ARCO_DI_COSTANTINO.x, z: ARCO_DI_COSTANTINO.z },
    { n: 'Colosseo · Anfiteatro Flavio', x: COLOSSEO.x - 60, z: COLOSSEO.z - 40 },
    { n: 'Vittoriano · Altare della Patria', x: -632, z: -600 },
    { n: 'Colonna Traiana', x: TRAJAN_COLUMN.x, z: TRAJAN_COLUMN.z },
    { n: 'Foro di Traiano', x: foraPoint(-80, 50).x, z: foraPoint(-80, 50).z },
    { n: 'Foro di Cesare', x: foraPoint(35, -50).x, z: foraPoint(35, -50).z },
    { n: "Foro di Augusto · Tempio di Marte Ultore", x: foraPoint(125, 50).x, z: foraPoint(125, 50).z },
    { n: 'Foro di Nerva', x: foraPoint(214, 26).x, z: foraPoint(214, 26).z },
    { n: 'Piazza Venezia', x: -730, z: -680 },
  ];

  for (const a of anim.plumes) animated.add(a.mesh);
  const noBake = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nobake');
  if (!noBake) {
    if (perfOff('lmcell')) for (const lm of [...group.children]) ParkedCarBatch.bakeStatic(lm, animated);
    else ParkedCarBatch.bakeStatic(group, animated, 200);
  }

  return {
    group,
    update: (t) => animateWater(anim, t),
    onCamera: skyline.onCamera,
    landmarks,
    keepClearZones,
    animated,
  };
}
