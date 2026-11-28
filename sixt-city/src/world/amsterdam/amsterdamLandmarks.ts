import { perfOff } from '../../perfFlags';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { ParkedCarBatch } from '../../vehicles/ParkedCarBatch';
import { canvasTexture, hash, Ring } from '../munich/geometry';
import {
  animateWater,
  AnimatedWater,
  castReceive,
  createMaterials,
  findSafeSpot,
  Materials,
  MunichLandmarksOptions,
  MunichLandmarksResult,
} from '../munich/munichLandmarks';
import { CANAL_BRIDGES, CANAL_HOUSES, CANAL_HOUSE_STRIDE } from './amsterdamGen';

/**
 * Rijksmuseum: centre of the building and its orientation. Local +Z points north-east (out of the
 * passage onto the forecourt and Stadhouderskade, where the Item Drive comes from), local +X runs
 * north-west along the main front. The cycle passage runs along local Z through the middle.
 */
const RIJKS = { x: 0, z: 0, yaw: 2.4505 };
const PASSAGE_HALF = 4.25;
const PASSAGE_SPRING = 6.4;

/** finish gate: the passage mouth in the tower block on the Stadhouderskade front */
export const RIJKSMUSEUM_PASSAGE = {
  x: RIJKS.x + Math.sin(RIJKS.yaw) * 33.3,
  z: RIJKS.z + Math.cos(RIJKS.yaw) * 33.3,
  yaw: RIJKS.yaw,
  depth: 14.7,
  archWidth: PASSAGE_HALF * 2,
  archHeight: PASSAGE_SPRING + PASSAGE_HALF,
};

/** OSM ids replaced by the bespoke Rijksmuseum (outline and its building:parts) */
export const AMSTERDAM_REPLACED_BUILDING_IDS = new Set<number>([
  431070185, 749429987, 749429992, 749429994, 749430000, 749805756, 749805757, 749805759, 749805760, 749805761, 431070791,
  431070942, 749429989, 749429991, 749429993, 749429995, 749429996, 749429997, 749805762, 749429988, 749429990, 749429998,
  749429999, 749430001, 749805758, 749805763, 749805764,
]);

/** "I SIXT AMS" letters on Museumplein, behind the Rijksmuseum (local Z = -64) */
const LETTERS = { x: Math.sin(RIJKS.yaw) * -64, z: Math.cos(RIJKS.yaw) * -64, yaw: RIJKS.yaw + Math.PI };
/** front gable of the Concertgebouw (Museumplein side), where the gilded lyre stands */
const CONCERTGEBOUW = { x: -392.6, z: 393.2, y: 20.4, yaw: Math.atan2(-0.41, -0.91) };
const WESTERTOREN = { x: -84, z: -1612 };
const ADAM_TOREN = { x: 1148, z: -2689 };

/* ================================================================ materials */

function createAmsterdamMaterials(base: Materials) {
  const brick = new THREE.MeshStandardMaterial({ color: '#9a4430', roughness: 0.9, metalness: 0.0 });
  const brickDark = new THREE.MeshStandardMaterial({ color: '#6e3426', roughness: 0.92, metalness: 0.0 });
  const quayBrick = new THREE.MeshStandardMaterial({ color: '#5c3a30', roughness: 0.95, metalness: 0.0 });
  const stone = new THREE.MeshStandardMaterial({ color: '#e7ddc8', roughness: 0.82, metalness: 0.02 });
  const stoneDark = new THREE.MeshStandardMaterial({ color: '#b9ad95', roughness: 0.88, metalness: 0.02 });
  const slate = new THREE.MeshStandardMaterial({ color: '#3c424c', roughness: 0.62, metalness: 0.18, side: THREE.DoubleSide });
  const lead = new THREE.MeshStandardMaterial({ color: '#5d6670', roughness: 0.5, metalness: 0.45 });
  const goldLeaf = new THREE.MeshStandardMaterial({ color: '#e9bd4c', roughness: 0.25, metalness: 0.9, emissive: '#3a2600', emissiveIntensity: 0.25 });
  const windowGlass = new THREE.MeshStandardMaterial({ color: '#28323c', roughness: 0.12, metalness: 0.7 });
  const warmGlass = new THREE.MeshStandardMaterial({ color: '#f4dfae', emissive: '#d8a560', emissiveIntensity: 0.55, roughness: 0.3 });
  const asphalt = new THREE.MeshStandardMaterial({ color: '#3d3e41', roughness: 0.92, metalness: 0.0 });
  const ironGreen = new THREE.MeshStandardMaterial({ color: '#1f3a2f', roughness: 0.5, metalness: 0.55 });
  const gableWhite = new THREE.MeshStandardMaterial({ color: '#f3efe6', roughness: 0.7, metalness: 0.0 });
  return {
    ...base,
    brick,
    brickDark,
    quayBrick,
    stone,
    stoneDark,
    slate,
    lead,
    goldLeaf,
    windowGlass,
    warmGlass,
    asphalt,
    ironGreen,
    gableWhite,
  };
}

type AmsterdamMaterials = ReturnType<typeof createAmsterdamMaterials>;

/* ================================================================ shared pieces */

/**
 * One 6 m bay of Cuypers' facade, `heightM` tall: granite plinth, red brick with pale stone string
 * courses, tall arched windows on the main floor and mullioned windows above, a tile frieze under
 * the cornice. Canvas top = top of the wall.
 */
const bayCanvas = new Map<string, HTMLCanvasElement>();
function rijksBayCanvas(heightM: number, plain: boolean): HTMLCanvasElement {
  const key = `${heightM}|${plain}`;
  const hit = bayCanvas.get(key);
  if (hit) return hit;
  const PX = 24; // pixels per metre
  const c = document.createElement('canvas');
  c.width = 6 * PX;
  c.height = Math.round(heightM * PX);
  const ctx = c.getContext('2d')!;
  const W = c.width;
  const H = c.height;
  const Y = (m: number) => H - m * PX; // metres above ground -> canvas y
  ctx.fillStyle = '#9a4430';
  ctx.fillRect(0, 0, W, H);
  // brick courses with slight tone changes
  for (let y = 0; y < H; y += 3) {
    for (let x = (y / 3) % 2 ? -4 : 0; x < W; x += 8) {
      const t = hash(x * 13 + y * 7 + heightM) - 0.5;
      ctx.fillStyle = `rgb(${154 + t * 26}, ${68 + t * 16}, ${48 + t * 12})`;
      ctx.fillRect(x, y, 7, 2);
    }
  }
  ctx.fillStyle = 'rgba(70, 40, 32, 0.25)';
  for (let y = 2; y < H; y += 3) ctx.fillRect(0, y, W, 1);
  const band = (m0: number, m1: number, col = '#e3d8c1') => {
    ctx.fillStyle = col;
    ctx.fillRect(0, Y(m1), W, (m1 - m0) * PX);
  };
  // granite plinth with basement windows
  band(0, 1.3, '#8c8680');
  band(1.3, 1.55, '#d7ccb6');
  const win = (cx: number, m0: number, m1: number, w: number, arch: boolean, mullion: boolean) => {
    const x0 = cx - (w * PX) / 2;
    const x1 = cx + (w * PX) / 2;
    const y0 = Y(m1);
    const y1 = Y(m0);
    // stone surround
    ctx.fillStyle = '#e6dcc6';
    ctx.beginPath();
    if (arch) {
      ctx.moveTo(x0 - 5, y1 + 4);
      ctx.lineTo(x0 - 5, y0 + (x1 - x0) / 2);
      ctx.arc(cx, y0 + (x1 - x0) / 2, (x1 - x0) / 2 + 5, Math.PI, 0);
      ctx.lineTo(x1 + 5, y1 + 4);
    } else {
      ctx.rect(x0 - 4, y0 - 5, x1 - x0 + 8, y1 - y0 + 9);
    }
    ctx.fill();
    // glass
    ctx.fillStyle = '#26303a';
    ctx.beginPath();
    if (arch) {
      ctx.moveTo(x0, y1);
      ctx.lineTo(x0, y0 + (x1 - x0) / 2);
      ctx.arc(cx, y0 + (x1 - x0) / 2, (x1 - x0) / 2, Math.PI, 0);
      ctx.lineTo(x1, y1);
    } else {
      ctx.rect(x0, y0, x1 - x0, y1 - y0);
    }
    ctx.fill();
    // sky reflection
    ctx.fillStyle = 'rgba(160, 190, 215, 0.22)';
    ctx.fillRect(x0 + 2, y0 + (arch ? (x1 - x0) / 2 : 2), (x1 - x0) * 0.4, (y1 - y0) * 0.5);
    // glazing bars
    ctx.fillStyle = '#e8e1d2';
    ctx.fillRect(cx - 1.5, y0 + 2, 3, y1 - y0 - 2);
    if (mullion) ctx.fillRect(x0, y0 + (y1 - y0) * 0.38, x1 - x0, 3);
  };
  if (!plain) {
    if (heightM >= 9) {
      win(W * 0.5, 0.35, 1.15, 1.6, false, false);
      band(3.2, 3.6);
      win(W * 0.3, 4.2, 9.4, 1.7, true, false);
      win(W * 0.7, 4.2, 9.4, 1.7, true, false);
      band(9.9, 10.4);
    } else {
      win(W * 0.5, 2.2, Math.max(3.4, heightM - 1.6), 1.8, true, false);
    }
    if (heightM >= 17) {
      win(W * 0.3, 11.2, 16.4, 1.6, false, true);
      win(W * 0.7, 11.2, 16.4, 1.6, false, true);
      band(16.9, 17.3);
    }
    for (let m = 18.4; m + 6 < heightM - 1.4; m += 7) {
      win(W * 0.5, m, m + 5.2, 1.5, true, false);
      band(m + 5.8, m + 6.2);
    }
  } else {
    band(3.2, 3.6);
    if (heightM >= 11) band(9.9, 10.4);
    if (heightM >= 18) band(16.9, 17.3);
  }
  // tile tableau frieze and cornice
  if (heightM >= 9) {
    const f0 = heightM - 1.6;
    ctx.fillStyle = '#c99b46';
    ctx.fillRect(0, Y(heightM - 0.5), W, 1.1 * PX);
    ctx.fillStyle = '#2f5a79';
    for (let x = 6; x < W; x += 24) ctx.fillRect(x, Y(f0 + 0.95), 12, 0.7 * PX);
  }
  band(heightM - 0.5, heightM, '#ddd2bb');
  bayCanvas.set(key, c);
  return c;
}

const facadeMats = new Map<string, THREE.MeshStandardMaterial>();
/** facade material for a wall `lengthM` wide and `heightM` tall (UV 0..1 over the face) */
function facadeMat(lengthM: number, heightM: number, plain = false): THREE.MeshStandardMaterial {
  const bays = Math.max(1, Math.round(lengthM / 6));
  const key = `${bays}|${heightM}|${plain}`;
  let m = facadeMats.get(key);
  if (m) return m;
  const tex = new THREE.CanvasTexture(rijksBayCanvas(heightM, plain));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.repeat.set(bays, 1);
  m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.86, metalness: 0.02 });
  facadeMats.set(key, m);
  return m;
}

/** brick box with the bay facade on its four walls */
function facadeBox(w: number, h: number, d: number, top: THREE.Material, plain = false): THREE.Mesh {
  const mx = facadeMat(d, h, plain);
  const mz = facadeMat(w, h, plain);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [mx, mx, top, top, mz, mz]);
  mesh.position.y = h / 2;
  return mesh;
}

/** hipped roof over a w x d rectangle, eaves at y = 0 */
function hippedRoof(w: number, d: number, h: number, mat: THREE.Material): THREE.Mesh {
  const along = w >= d;
  const L = along ? w : d;
  const S = along ? d : w;
  const r = Math.max(0, (L - S) / 2);
  const v: number[] = [];
  const P = (a: number, y: number, b: number) => (along ? [a, y, b] : [b, y, a]);
  const A = P(-L / 2, 0, -S / 2);
  const B = P(L / 2, 0, -S / 2);
  const C = P(L / 2, 0, S / 2);
  const D = P(-L / 2, 0, S / 2);
  const R1 = P(-r, h, 0);
  const R2 = P(r, h, 0);
  const tri = (a: number[], b: number[], c: number[]) => v.push(...a, ...b, ...c);
  tri(D, C, R2);
  tri(D, R2, R1);
  tri(B, A, R1);
  tri(B, R1, R2);
  tri(A, D, R1);
  tri(C, B, R2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

/** square spire (4-sided, faces aligned to the walls), base at y = 0 */
function spire(side: number, h: number, mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.ConeGeometry(side / Math.SQRT2, h, 4, 1);
  geo.rotateY(Math.PI / 4);
  geo.translate(0, h / 2, 0);
  return new THREE.Mesh(geo, mat);
}

/** gilded finial: ball, spike and a little weather vane */
function finial(m: AmsterdamMaterials, scale: number): THREE.Group {
  const g = new THREE.Group();
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * scale, 0.09 * scale, 3.2 * scale, 6), m.goldLeaf);
  rod.position.y = 1.6 * scale;
  g.add(rod);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.42 * scale, 12, 10), m.goldLeaf);
  ball.position.y = 1.1 * scale;
  g.add(ball);
  const vane = new THREE.Mesh(new THREE.BoxGeometry(1.4 * scale, 0.5 * scale, 0.04 * scale), m.goldLeaf);
  vane.position.set(0.5 * scale, 2.8 * scale, 0);
  g.add(vane);
  return g;
}

/**
 * Block of width `w` (local X), height `h` and depth `d` (local Z) with the round-arched passage
 * (half width PASSAGE_HALF, springing at PASSAGE_SPRING) running through it along Z.
 */
function archBlock(w: number, h: number, d: number, face: THREE.Material, inner: THREE.Material): THREE.Mesh {
  const s = new THREE.Shape();
  const r = PASSAGE_HALF;
  s.moveTo(-w / 2, 0);
  s.lineTo(-r, 0);
  s.lineTo(-r, PASSAGE_SPRING);
  s.absarc(0, PASSAGE_SPRING, r, Math.PI, 0, true);
  s.lineTo(r, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(w / 2, h);
  s.lineTo(-w / 2, h);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 18 });
  geo.translate(0, 0, -d / 2);
  return new THREE.Mesh(geo, [face, inner]);
}

/** facade texture for the extruded caps (UV = metres) */
const capMats = new Map<string, THREE.MeshStandardMaterial>();
function capMat(heightM: number): THREE.MeshStandardMaterial {
  const key = String(heightM);
  let m = capMats.get(key);
  if (m) return m;
  const tex = new THREE.CanvasTexture(rijksBayCanvas(heightM, true));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(1 / 6, 1 / heightM);
  tex.anisotropy = 8;
  m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.86, metalness: 0.02 });
  capMats.set(key, m);
  return m;
}

/* ================================================================ 1. Rijksmuseum */

function buildRijksmuseum(m: AmsterdamMaterials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Rijksmuseum';
  g.position.set(RIJKS.x, 0, RIJKS.z);
  g.rotation.y = RIJKS.yaw;
  const add = (o: THREE.Object3D, x: number, y: number, z: number) => {
    o.position.x = x;
    o.position.y += y;
    o.position.z = z;
    g.add(o);
    return o;
  };

  // --- central hall over the passage (arched through its whole length) and its roof
  const hallH = 22;
  const hall = archBlock(20, hallH, 56, capMat(hallH), m.stone);
  add(hall, 0, 0, -2);
  const hallRoof = new THREE.Mesh(
    (() => {
      const s = new THREE.Shape();
      s.moveTo(-10.6, 0);
      s.lineTo(10.6, 0);
      s.lineTo(0, 7.5);
      s.closePath();
      const geo = new THREE.ExtrudeGeometry(s, { depth: 56, bevelEnabled: false });
      geo.translate(0, 0, -28);
      return geo;
    })(),
    m.slate
  );
  add(hallRoof, 0, hallH, -2);
  // lantern ridge with gilded crestings
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 56), m.lead);
  add(ridge, 0, hallH + 7.6, -2);
  for (let z = -26; z <= 22; z += 8) add(finial(m, 0.55), 0, hallH + 7.7, z);

  // --- the north-east tower block (main entrance) with the passage mouth
  const gateH = 26;
  const gate = archBlock(21, gateH, 14.6, capMat(gateH), m.stone);
  add(gate, 0, 0, 33.6);
  add(hippedRoof(21.6, 15.2, 9, m.slate), 0, gateH, 33.6);
  add(finial(m, 1.3), 0, gateH + 9, 33.6);
  // --- south-west front (Museumplein) and the low porch
  const swH = 24;
  add(archBlock(29, swH, 5.6, capMat(swH), m.stone), 0, 0, -27.3);
  add(hippedRoof(29.4, 6.2, 5, m.slate), 0, swH, -27.3);
  const porchH = 11;
  add(archBlock(20, porchH, 10, capMat(porchH), m.stone), 0, 0, -35);
  const porchCap = new THREE.Mesh(new THREE.BoxGeometry(20.6, 0.6, 10.6), m.stone);
  add(porchCap, 0, porchH + 0.3, -35);
  for (let i = 0; i < 9; i++) {
    const urn = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.9, 8), m.stone);
    add(urn, -9.6 + i * 2.4, porchH + 1.05, -40.1);
  }

  // stone archivolts, keystones, the gilded crest and the windows above each passage mouth
  for (const [fz, fh] of [
    [33.6 + 7.3 + 0.05, gateH],
    [-35 - 5 - 0.05, porchH],
  ] as const) {
    const dir = fz > 0 ? 1 : -1;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(PASSAGE_HALF + 0.45, 0.45, 8, 24, Math.PI), m.stone);
    add(rim, 0, PASSAGE_SPRING, fz);
    for (const sx of [-1, 1]) {
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.9, PASSAGE_SPRING, 0.5), m.stone);
      add(jamb, sx * (PASSAGE_HALF + 0.45), PASSAGE_SPRING / 2, fz);
      // two smaller blind side arches (pedestrian doors) on the main front
      if (fh > 20) {
        const door = new THREE.Mesh(new THREE.BoxGeometry(2.6, 4.6, 0.2), m.windowGlass);
        add(door, sx * 7.4, 2.3, fz);
        const doorArch = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.2, 16, 1, false, 0, Math.PI), m.windowGlass);
        doorArch.rotation.x = Math.PI / 2;
        doorArch.rotation.z = Math.PI / 2;
        add(doorArch, sx * 7.4, 4.6, fz);
        const doorRim = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.22, 6, 16, Math.PI), m.stone);
        add(doorRim, sx * 7.4, 4.6, fz + dir * 0.05);
      }
    }
    const key = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.4, 0.7), m.stone);
    add(key, 0, PASSAGE_SPRING + PASSAGE_HALF + 0.3, fz);
    if (fh > 20) {
      // three tall arched windows of the Voorhal and a gilded tableau
      for (const wx of [-5.6, 0, 5.6]) {
        const w = new THREE.Mesh(new THREE.BoxGeometry(2.4, 6.4, 0.2), m.windowGlass);
        add(w, wx, 14.6, fz);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.2, 14, 1, false, 0, Math.PI), m.windowGlass);
        top.rotation.x = Math.PI / 2;
        top.rotation.z = Math.PI / 2;
        add(top, wx, 17.8, fz);
        const surround = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.2, 6, 14, Math.PI), m.stone);
        add(surround, wx, 17.8, fz + dir * 0.05);
        const sill = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.3, 0.5), m.stone);
        add(sill, wx, 11.3, fz);
      }
      for (const by of [11.0, 20.4, gateH - 0.4]) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(21.4, 0.55, 0.4), m.stone);
        add(band, 0, by, fz - dir * 0.1);
      }
      const tableau = new THREE.Mesh(
        new THREE.PlaneGeometry(13, 2.6),
        new THREE.MeshStandardMaterial({ map: createTableauTexture(), roughness: 0.4, metalness: 0.25 })
      );
      if (dir < 0) tableau.rotation.y = Math.PI;
      add(tableau, 0, 22.6, fz + dir * 0.06);
    }
  }

  // --- wings left and right of the hall
  for (const sx of [-1, 1]) {
    const wingH = 20;
    const wing = facadeBox(40, wingH, 58.5, m.slate);
    add(wing, sx * 30, 0, 4.75);
    add(hippedRoof(40.6, 59.1, 7, m.slate), sx * 30, wingH, 4.75);
    // glass roofs of the two covered courtyards (atria) sit inside the hipped roofs
    const atrium = new THREE.Mesh(new THREE.BoxGeometry(26, 0.4, 20), m.lead);
    add(atrium, sx * 30, wingH + 6.4, 1);
    // filler between hall, tower and south-west front
    const fill = facadeBox(4.5, 22, 6, m.slate);
    add(fill, sx * 12.25, 0, -27.25);

    // corner pavilions towards Stadhouderskade
    const pavH = 24;
    add(facadeBox(18.5, pavH, 20, m.slate), sx * 59.25, 0, 26);
    add(hippedRoof(19.1, 20.6, 12, m.slate), sx * 59.25, pavH, 26);
    add(finial(m, 1.0), sx * 59.25, pavH + 12, 26);
    // side wing towards Museumplein
    add(facadeBox(12, 20, 40.5, m.slate), sx * 56, 0, -4.25);
    add(hippedRoof(12.6, 41.1, 5.5, m.slate), sx * 56, 20, -4.25);
    // south-west corner towers and the two smaller towers flanking the Museumplein front
    for (const [tx, tz, tw, td, th, sh] of [
      [65.3, -27.3, 7.2, 8, 30, 13],
      [17.75, -26.6, 6.5, 7, 30, 13],
    ] as const) {
      add(facadeBox(tw, th, td, m.lead), sx * tx, 0, tz);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.8, 0.7, td + 0.8), m.stone);
      add(cap, sx * tx, th + 0.35, tz);
      add(spire(Math.min(tw, td), sh, m.slate), sx * tx, th + 0.7, tz);
      add(finial(m, 0.8), sx * tx, th + 0.7 + sh, tz);
    }

    // --- the two main towers flanking the entrance
    const tw = 10.8;
    const shaftH = 36;
    const tx = sx * 15.6;
    const tz = 34;
    add(facadeBox(tw, shaftH, 14, m.lead), tx, 0, tz);
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(tw + 1.0, 0.8, 15), m.stone);
    add(cornice, tx, shaftH + 0.4, tz);
    // belfry stage: open arches on every face
    const belfry = new THREE.Mesh(new THREE.BoxGeometry(tw - 1.2, 5.4, tw - 1.2), m.brick);
    add(belfry, tx, shaftH + 0.8 + 2.7, tz + 1.6);
    for (const [ox, oz, ry] of [
      [0, (tw - 1.2) / 2 + 0.02, 0],
      [0, -(tw - 1.2) / 2 - 0.02, 0],
      [(tw - 1.2) / 2 + 0.02, 0, Math.PI / 2],
      [-(tw - 1.2) / 2 - 0.02, 0, Math.PI / 2],
    ] as const) {
      for (const k of [-1, 1]) {
        const op = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3.4), m.windowGlass);
        op.rotation.y = ry + (oz < 0 || ox < 0 ? Math.PI : 0);
        const off = k * 2.1;
        add(op, tx + ox + (ry ? 0 : off), shaftH + 0.8 + 2.6, tz + 1.6 + oz + (ry ? off : 0));
      }
    }
    // corner pinnacles
    for (const [px, pz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      const pin = spire(1.1, 3.6, m.slate);
      add(pin, tx + px * (tw / 2 - 0.3), shaftH + 0.8, tz + 1.6 + pz * (tw / 2 - 0.3));
    }
    // tall slate spire with dormers, gilded finial and weather vane
    const spH = 16;
    add(spire(tw - 1.2, spH, m.slate), tx, shaftH + 6.2, tz + 1.6);
    for (const [ox, oz, ry] of [
      [0, 1, 0],
      [0, -1, Math.PI],
      [1, 0, Math.PI / 2],
      [-1, 0, -Math.PI / 2],
    ] as const) {
      const dormer = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.8, 1.2), m.lead);
      body.position.y = 0.9;
      dormer.add(body);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.2), m.windowGlass);
      face.position.set(0, 0.9, 0.61);
      dormer.add(face);
      const dRoof = spire(1.6, 1.3, m.slate);
      dRoof.position.y = 1.8;
      dormer.add(dRoof);
      dormer.rotation.y = ry;
      add(dormer, tx + ox * 2.9, shaftH + 6.2 + 3.2, tz + 1.6 + oz * 2.9);
    }
    add(finial(m, 1.6), tx, shaftH + 6.2 + spH, tz + 1.6);
    // clock faces on the front of each tower
    const clock = new THREE.Mesh(new THREE.CircleGeometry(1.5, 28), new THREE.MeshStandardMaterial({ map: createClockTexture(), roughness: 0.4 }));
    add(clock, tx, 29.5, tz + 7.06);
  }

  // passage interior: glass walls into the atria and lamps along the vault
  for (const sx of [-1, 1]) {
    for (let z = -22; z <= 18; z += 10) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 4.6), m.warmGlass);
      pane.rotation.y = -sx * Math.PI / 2;
      add(pane, sx * (PASSAGE_HALF - 0.04), 3.0, z);
    }
  }
  for (let z = -34; z <= 36; z += 7) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), m.warmGlass);
    add(lamp, 0, PASSAGE_SPRING + PASSAGE_HALF - 0.9, z);
  }
  // red cycle lane and footpaths through the passage
  const lane = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 80), new THREE.MeshStandardMaterial({ color: '#9d3d33', roughness: 0.85 }));
  lane.rotation.x = -Math.PI / 2;
  add(lane, 0, 0.035, 0.5);

  castReceive(g);

  // physics: everything except the passage (boxes on the walls only)
  const c = Math.cos(RIJKS.yaw);
  const s = Math.sin(RIJKS.yaw);
  const box = (x0: number, x1: number, z0: number, z1: number, h = 6) => {
    const lx = (x0 + x1) / 2;
    const lz = (z0 + z1) / 2;
    physics.addStaticBox(RIJKS.x + lx * c + lz * s, h, RIJKS.z - lx * s + lz * c, (x1 - x0) / 2, h, (z1 - z0) / 2, 0.5, 0.05, RIJKS.yaw);
  };
  for (const sx of [-1, 1]) {
    const span = (a: number, b: number): [number, number] => (sx > 0 ? [a, b] : [-b, -a]);
    box(...span(PASSAGE_HALF + 0.2, 10.5), -40, 41);
    box(...span(10.5, 21), -30.5, 41.3);
    box(...span(21, 50), -24.5, 34);
    box(...span(50, 69), -31.3, 36);
  }
  // Asian pavilion and the low annex on the south-west side (kept from OSM, collision here)
  box(27, 67.5, -48.2, -29.3, 4);
  return g;
}

function createTableauTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 205;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#c99b46';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#2f5a79';
  ctx.fillRect(10, 10, c.width - 20, c.height - 20);
  ctx.fillStyle = '#e9bd4c';
  ctx.font = '700 92px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('RIJKSMUSEUM', c.width / 2, c.height / 2 + 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function createClockTexture(): THREE.CanvasTexture {
  return canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#1f3c5c';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e9bd4c';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s / 2 - 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#e9bd4c';
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.fillRect(s / 2 + Math.cos(a) * s * 0.38 - 5, s / 2 + Math.sin(a) * s * 0.38 - 5, 10, 10);
      }
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(s / 2, s / 2);
      ctx.lineTo(s / 2 + s * 0.2, s / 2 - s * 0.12);
      ctx.moveTo(s / 2, s / 2);
      ctx.lineTo(s / 2 - s * 0.04, s / 2 - s * 0.32);
      ctx.stroke();
    },
    false
  );
}

/* ================================================================ 2. canals: quay walls */

const inBoxM = (x: number, z: number, m: number) => x > -560 - m && x < 420 + m && z > -620 - m && z < 520 + m;

function buildQuays(m: AmsterdamMaterials, opts: MunichLandmarksOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Grachten';
  const geos: THREE.BufferGeometry[] = [];
  const caps: THREE.BufferGeometry[] = [];
  for (const w of opts.waterPolys) {
    for (const ring of [w.o, ...(w.hs ?? [])]) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x1 = ring[i * 2];
        const z1 = ring[i * 2 + 1];
        const x2 = ring[j * 2];
        const z2 = ring[j * 2 + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.3) continue;
        const mx = (x1 + x2) / 2;
        const mz = (z1 + z2) / 2;
        if (!inBoxM(mx, mz, 60)) continue;
        // split long edges so bridges (carriageways over the water) stay open
        const k = Math.max(1, Math.ceil(len / 4));
        for (let t = 0; t < k; t++) {
          const ax = x1 + ((x2 - x1) * t) / k;
          const az = z1 + ((z2 - z1) * t) / k;
          const bx = x1 + ((x2 - x1) * (t + 1)) / k;
          const bz = z1 + ((z2 - z1) * (t + 1)) / k;
          const cx = (ax + bx) / 2;
          const cz = (az + bz) / 2;
          if (opts.onCarriageway(cx, cz)) continue;
          const l = Math.hypot(bx - ax, bz - az);
          const yaw = Math.atan2(bx - ax, bz - az);
          const wall = new THREE.BoxGeometry(0.42, 0.34, l + 0.12);
          wall.rotateY(yaw);
          wall.translate(cx, 0.17, cz);
          geos.push(wall);
          const cap = new THREE.BoxGeometry(0.56, 0.08, l + 0.12);
          cap.rotateY(yaw);
          cap.translate(cx, 0.38, cz);
          caps.push(cap);
        }
      }
    }
  }
  if (geos.length) {
    const wall = new THREE.Mesh(mergeGeometries(geos), m.quayBrick);
    const cap = new THREE.Mesh(mergeGeometries(caps), m.stoneDark);
    wall.receiveShadow = true;
    cap.receiveShadow = true;
    g.add(wall, cap);
  }
  for (const x of [...geos, ...caps]) x.dispose();
  return g;
}

/* ================================================================ 3. humpback bridges */

function buildBridges(m: AmsterdamMaterials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Bruggen';
  const deckGeos: THREE.BufferGeometry[] = [];
  const brickGeos: THREE.BufferGeometry[] = [];
  const capGeos: THREE.BufferGeometry[] = [];
  const archGeos: THREE.BufferGeometry[] = [];
  const lampPosts: Array<[number, number]> = [];
  for (const br of CANAL_BRIDGES) {
    if (br.n === 'Stadhouderskade') continue;
    const p = br.p;
    // resample along the centre line
    const cum = [0];
    for (let i = 2; i < p.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]));
    const L = cum[cum.length - 1];
    if (L < 6) continue;
    const at = (s: number) => {
      let i = 0;
      while (i < cum.length - 2 && cum[i + 1] < s) i++;
      const seg = cum[i + 1] - cum[i] || 1;
      const t = Math.max(0, Math.min(1, (s - cum[i]) / seg));
      const dx = (p[i * 2 + 2] - p[i * 2]) / seg;
      const dz = (p[i * 2 + 3] - p[i * 2 + 1]) / seg;
      return { x: p[i * 2] + (p[i * 2 + 2] - p[i * 2]) * t, z: p[i * 2 + 1] + (p[i * 2 + 3] - p[i * 2 + 1]) * t, dx, dz };
    };
    const H = L > 45 ? 0 : Math.min(0.75, L * 0.03);
    const y = (s: number) => H * Math.sin((Math.PI * s) / L) ** 2;
    const half = br.w / 2 + 1.4;
    const N = Math.max(6, Math.ceil(L / 1.5));
    const top: number[] = [];
    const idx: number[] = [];
    const side: Array<{ l: THREE.Vector3; r: THREE.Vector3 }> = [];
    for (let i = 0; i <= N; i++) {
      const s = (L * i) / N;
      const q = at(s);
      const nx = -q.dz;
      const nz = q.dx;
      const yy = y(s) + 0.04;
      side.push({ l: new THREE.Vector3(q.x + nx * half, yy, q.z + nz * half), r: new THREE.Vector3(q.x - nx * half, yy, q.z - nz * half) });
      top.push(q.x + nx * half, yy, q.z + nz * half, q.x - nx * half, yy, q.z - nz * half);
      if (i < N) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    if (H > 0.05) {
      const deck = new THREE.BufferGeometry();
      deck.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
      deck.setIndex(idx);
      deck.computeVertexNormals();
      // normals must point up
      const nrm = deck.attributes.normal as THREE.BufferAttribute;
      if (nrm.getY(0) < 0) {
        for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
        deck.setIndex(idx);
        deck.computeVertexNormals();
      }
      deckGeos.push(deck);
      physics.addStaticTrimesh(new Float32Array(top), new Uint32Array(idx));
    }
    // parapets: brick wall with a pale stone coping following the hump, open at both ends
    for (const key of ['l', 'r'] as const) {
      for (let i = 1; i < side.length - 1; i++) {
        const a = side[i][key];
        const b = side[i + 1 < side.length - 1 ? i + 1 : i][key];
        if (a === b) continue;
        const len = a.distanceTo(b);
        const mid = a.clone().add(b).multiplyScalar(0.5);
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        const pitch = Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z));
        const wall = new THREE.BoxGeometry(0.4, 0.8, len + 0.05);
        wall.rotateX(-pitch);
        wall.rotateY(yaw);
        wall.translate(mid.x, mid.y + 0.4, mid.z);
        brickGeos.push(wall);
        const cap = new THREE.BoxGeometry(0.52, 0.1, len + 0.05);
        cap.rotateX(-pitch);
        cap.rotateY(yaw);
        cap.translate(mid.x, mid.y + 0.85, mid.z);
        capGeos.push(cap);
        physics.addStaticBox(mid.x, mid.y + 0.5, mid.z, 0.2, 0.5, len / 2, 0.4, 0.05, yaw);
      }
      // white-lined arch on the outside of the deck (the bridge's eye, just above the water)
      const sgn = key === 'l' ? 1 : -1;
      const q0 = at(L * 0.18);
      const q1 = at(L * 0.82);
      const nx = -at(L / 2).dz * sgn;
      const nz = at(L / 2).dx * sgn;
      const span = Math.hypot(q1.x - q0.x, q1.z - q0.z);
      const arch = new THREE.TorusGeometry(span / 2, 0.09, 4, 20, Math.PI);
      arch.scale(1, Math.max(0.12, (H + 0.15) / (span / 2)), 1);
      const cx = (q0.x + q1.x) / 2 + nx * (half + 0.22);
      const cz = (q0.z + q1.z) / 2 + nz * (half + 0.22);
      arch.rotateY(Math.atan2(q1.z - q0.z, -(q1.x - q0.x)) + Math.PI);
      arch.translate(cx, 0.02, cz);
      archGeos.push(arch);
    }
    // a classic canal lantern at each end of the bridge
    for (const s of [1.2, L - 1.2]) {
      const q = at(s);
      lampPosts.push([q.x - q.dz * (half + 0.5), q.z + q.dx * (half + 0.5)]);
    }
  }
  if (deckGeos.length) {
    const deck = new THREE.Mesh(mergeGeometries(deckGeos), m.asphalt);
    deck.receiveShadow = true;
    g.add(deck);
  }
  if (brickGeos.length) {
    g.add(new THREE.Mesh(mergeGeometries(brickGeos), m.brickDark));
    g.add(new THREE.Mesh(mergeGeometries(capGeos), m.stone));
  }
  if (archGeos.length) g.add(new THREE.Mesh(mergeGeometries(archGeos), m.gableWhite));
  for (const [lx, lz] of lampPosts) {
    const lamp = new THREE.Group();
    lamp.position.set(lx, 0, lz);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.13, 3.4, 8), m.ironGreen);
    post.position.y = 1.7;
    lamp.add(post);
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.18, 0.62, 6), m.warmGlass);
    lantern.position.y = 3.72;
    lamp.add(lantern);
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.34, 6), m.ironGreen);
    hat.position.y = 4.2;
    lamp.add(hat);
    g.add(lamp);
    physics.addStaticCylinder(lx, 1.5, lz, 1.5, 0.14);
  }
  castReceive(g);
  for (const x of [...deckGeos, ...brickGeos, ...capGeos, ...archGeos]) x.dispose();
  return g;
}

/* ================================================================ 4. canal-house gables */

/** gable outline (x across the facade, y up from the cornice), width 1 */
function gableShape(style: number): Array<[number, number]> {
  switch (style) {
    case 0: // step gable (trapgevel)
      return [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 0.18],
        [0.38, 0.18],
        [0.38, 0.38],
        [0.27, 0.38],
        [0.27, 0.58],
        [0.16, 0.58],
        [0.16, 0.8],
        [-0.16, 0.8],
        [-0.16, 0.58],
        [-0.27, 0.58],
        [-0.27, 0.38],
        [-0.38, 0.38],
        [-0.38, 0.18],
        [-0.5, 0.18],
      ];
    case 1: // neck gable (halsgevel) with scroll shoulders and a pediment
      return [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 0.1],
        [0.38, 0.16],
        [0.26, 0.3],
        [0.24, 0.62],
        [0.3, 0.62],
        [0, 0.86],
        [-0.3, 0.62],
        [-0.24, 0.62],
        [-0.26, 0.3],
        [-0.38, 0.16],
        [-0.5, 0.1],
      ];
    case 2: {
      // bell gable (klokgevel)
      const pts: Array<[number, number]> = [
        [-0.5, 0],
        [0.5, 0],
      ];
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const x = 0.5 - t * 0.28;
        const yy = 0.04 + Math.sin(t * Math.PI * 0.5) * 0.46;
        pts.push([x, yy]);
      }
      pts.push([0.2, 0.62], [0.12, 0.74], [0, 0.78], [-0.12, 0.74], [-0.2, 0.62]);
      for (let i = 10; i >= 0; i--) {
        const t = i / 10;
        pts.push([-(0.5 - t * 0.28), 0.04 + Math.sin(t * Math.PI * 0.5) * 0.46]);
      }
      return pts;
    }
    default: // spout gable (tuitgevel)
      return [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 0.08],
        [0.22, 0.5],
        [0.22, 0.66],
        [0, 0.8],
        [-0.22, 0.66],
        [-0.22, 0.5],
        [-0.5, 0.08],
      ];
  }
}

function buildCanalGables(m: AmsterdamMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Grachtenpanden';
  const brickMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, color: '#ffffff' });
  const styles = [0, 1, 2, 3];
  const count = [0, 0, 0, 0];
  for (let i = 0; i < CANAL_HOUSES.length; i += CANAL_HOUSE_STRIDE) count[CANAL_HOUSES[i + 7]]++;
  const panels: THREE.InstancedMesh[] = [];
  const trims: THREE.InstancedMesh[] = [];
  for (const st of styles) {
    const pts = gableShape(st);
    const s = new THREE.Shape();
    s.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
    s.closePath();
    // the attic window and the hoisting door
    const hole = new THREE.Path();
    hole.moveTo(-0.07, 0.16);
    hole.lineTo(0.07, 0.16);
    hole.lineTo(0.07, 0.42);
    hole.lineTo(-0.07, 0.42);
    hole.closePath();
    s.holes.push(hole);
    const panelGeo = new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: false });
    panelGeo.translate(0, 0, -0.3);
    // white sandstone trim: the same outline, slightly larger, as a thin frame behind the edges
    const trimShape = new THREE.Shape();
    const grow = (p: [number, number]): [number, number] => [p[0] * 1.06, p[1] * 1.04 + 0.012];
    const tp = pts.map(grow);
    trimShape.moveTo(tp[0][0], tp[0][1] - 0.012);
    for (let i = 1; i < tp.length; i++) trimShape.lineTo(tp[i][0], i < 2 ? tp[i][1] - 0.012 : tp[i][1]);
    trimShape.closePath();
    const trimGeo = new THREE.ExtrudeGeometry(trimShape, { depth: 0.22, bevelEnabled: false });
    trimGeo.translate(0, 0, -0.26);
    const panel = new THREE.InstancedMesh(panelGeo, brickMat, Math.max(1, count[st]));
    const trim = new THREE.InstancedMesh(trimGeo, m.gableWhite, Math.max(1, count[st]));
    panel.count = 0;
    trim.count = 0;
    panels.push(panel);
    trims.push(trim);
  }
  const winGeo = new THREE.PlaneGeometry(1, 1);
  const wins = new THREE.InstancedMesh(winGeo, m.windowGlass, CANAL_HOUSES.length / CANAL_HOUSE_STRIDE);
  wins.count = 0;
  const beamGeo = new THREE.BoxGeometry(0.12, 0.12, 0.9);
  const beams = new THREE.InstancedMesh(beamGeo, m.darkIron, CANAL_HOUSES.length / CANAL_HOUSE_STRIDE);
  beams.count = 0;
  const BRICKS = ['#5a2f26', '#6b3528', '#4a2a24', '#743d2c', '#5e3a30', '#3f2a26', '#7a4634', '#62302a'];
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const col = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < CANAL_HOUSES.length; i += CANAL_HOUSE_STRIDE) {
    const id = CANAL_HOUSES[i];
    const x = CANAL_HOUSES[i + 1];
    const z = CANAL_HOUSES[i + 2];
    const nx = CANAL_HOUSES[i + 3];
    const nz = CANAL_HOUSES[i + 4];
    const w = CANAL_HOUSES[i + 5];
    const top = CANAL_HOUSES[i + 6];
    const st = CANAL_HOUSES[i + 7];
    const gh = Math.min(7, Math.max(3.2, w * 0.95));
    // local +Z of the shape = facade normal
    q.setFromAxisAngle(up, Math.atan2(nx, nz));
    const pos = new THREE.Vector3(x + nx * 0.05, top - 0.02, z + nz * 0.05);
    mtx.compose(pos, q, new THREE.Vector3(w, gh / 0.8, 1));
    const k = (id * 2654435761) >>> 0;
    col.set(BRICKS[k % BRICKS.length]);
    const pi = panels[st].count++;
    panels[st].setMatrixAt(pi, mtx);
    panels[st].setColorAt(pi, col);
    trims[st].setMatrixAt(trims[st].count++, mtx);
    // attic window glass and the hoisting beam above it
    const wy = top + (0.29 * gh) / 0.8;
    mtx.compose(
      new THREE.Vector3(x + nx * 0.08, wy, z + nz * 0.08),
      q,
      new THREE.Vector3(w * 0.14, ((0.26 * gh) / 0.8) * 1.0, 1)
    );
    wins.setMatrixAt(wins.count++, mtx);
    mtx.compose(new THREE.Vector3(x + nx * 0.45, top + (0.5 * gh) / 0.8, z + nz * 0.45), q, new THREE.Vector3(1, 1, 1));
    beams.setMatrixAt(beams.count++, mtx);
  }
  for (const im of [...panels, ...trims, wins, beams]) {
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    g.add(im);
  }
  return g;
}

/* ================================================================ 5. bicycles, Amsterdammertjes, houseboats */

function createBikeGeometry(): { wheels: THREE.BufferGeometry; frame: THREE.BufferGeometry } {
  const wheelParts: THREE.BufferGeometry[] = [];
  for (const wz of [-0.53, 0.53]) {
    const t = new THREE.TorusGeometry(0.33, 0.028, 5, 18);
    t.rotateY(Math.PI / 2);
    t.translate(0, 0.35, wz);
    wheelParts.push(t);
  }
  const frameParts: THREE.BufferGeometry[] = [];
  const tube = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, r = 0.022) => {
    const a = new THREE.Vector3(ax, ay, az);
    const b = new THREE.Vector3(bx, by, bz);
    const len = a.distanceTo(b);
    const c = new THREE.CylinderGeometry(r, r, len, 5);
    const dir = b.clone().sub(a).normalize();
    c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    c.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    frameParts.push(c);
  };
  // classic Dutch "omafiets": low step-through frame, upright bars, rear carrier
  tube(0, 0.35, -0.53, 0, 0.45, 0.0);
  tube(0, 0.45, 0.0, 0, 0.92, 0.44, 0.026);
  tube(0, 0.45, 0.0, 0, 0.86, -0.2, 0.026);
  tube(0, 0.86, -0.2, 0, 0.35, -0.53);
  tube(0, 0.35, 0.53, 0, 0.98, 0.44);
  tube(0, 0.92, 0.44, 0, 1.08, 0.38);
  tube(-0.28, 1.08, 0.34, 0.28, 1.08, 0.34, 0.02);
  tube(0, 0.86, -0.2, 0, 0.98, -0.26);
  const saddle = new THREE.BoxGeometry(0.16, 0.06, 0.26);
  saddle.translate(0, 1.0, -0.28);
  frameParts.push(saddle);
  const carrier = new THREE.BoxGeometry(0.2, 0.03, 0.42);
  carrier.translate(0, 0.72, -0.5);
  frameParts.push(carrier);
  const mud = new THREE.TorusGeometry(0.36, 0.035, 3, 10, Math.PI * 0.6);
  mud.rotateY(Math.PI / 2);
  mud.rotateX(Math.PI * 0.2);
  mud.translate(0, 0.35, -0.53);
  frameParts.push(mud);
  return { wheels: mergeGeometries(wheelParts), frame: mergeGeometries(frameParts) };
}

interface QuaySpot {
  x: number;
  z: number;
  /** unit vector along the quay */
  ax: number;
  az: number;
  /** unit vector pointing from the quay into the water */
  wx: number;
  wz: number;
  len: number;
}

function inWaterPoly(x: number, z: number, polys: MunichLandmarksOptions['waterPolys']): boolean {
  const inPoly = (r: Ring) => {
    let c = false;
    for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
      const xi = r[i];
      const zi = r[i + 1];
      const xj = r[j];
      const zj = r[j + 1];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  return polys.some((w) => inPoly(w.o) && !(w.hs && w.hs.some(inPoly)));
}

/** long straight quay edges inside the playable area */
function quayEdges(opts: MunichLandmarksOptions): QuaySpot[] {
  const out: QuaySpot[] = [];
  for (const w of opts.waterPolys) {
    for (const ring of [w.o, ...(w.hs ?? [])]) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x1 = ring[i * 2];
        const z1 = ring[i * 2 + 1];
        const x2 = ring[j * 2];
        const z2 = ring[j * 2 + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 6) continue;
        const mx = (x1 + x2) / 2;
        const mz = (z1 + z2) / 2;
        if (!inBoxM(mx, mz, -12)) continue;
        const ax = (x2 - x1) / len;
        const az = (z2 - z1) / len;
        let wx = -az;
        let wz = ax;
        if (!inWaterPoly(mx + wx * 1.5, mz + wz * 1.5, opts.waterPolys)) {
          wx = -wx;
          wz = -wz;
        }
        if (!inWaterPoly(mx + wx * 1.5, mz + wz * 1.5, opts.waterPolys)) continue;
        out.push({ x: x1, z: z1, ax, az, wx, wz, len });
      }
    }
  }
  return out;
}

function buildBikesAndBollards(m: AmsterdamMaterials, opts: MunichLandmarksOptions, edges: QuaySpot[]): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Fietsen';
  const bike = createBikeGeometry();
  const MAX = 900;
  const wheels = new THREE.InstancedMesh(bike.wheels, m.darkIron, MAX);
  const frames = new THREE.InstancedMesh(bike.frame, new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.5 }), MAX);
  const bollardGeo = (() => {
    const post = new THREE.CylinderGeometry(0.075, 0.1, 0.85, 8);
    post.translate(0, 0.425, 0);
    const knob = new THREE.SphereGeometry(0.09, 8, 6);
    knob.translate(0, 0.88, 0);
    return mergeGeometries([post, knob]);
  })();
  const bollardMat = new THREE.MeshStandardMaterial({ color: '#6d2a20', roughness: 0.55, metalness: 0.35 });
  const bollards = new THREE.InstancedMesh(bollardGeo, bollardMat, 700);
  const crossTex = canvasTexture(
    64,
    (ctx, s) => {
      ctx.fillStyle = '#6d2a20';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#f2efe8';
      ctx.lineWidth = 5;
      for (const cy of [12, 32, 52]) {
        ctx.beginPath();
        ctx.moveTo(s / 2 - 7, cy - 7);
        ctx.lineTo(s / 2 + 7, cy + 7);
        ctx.moveTo(s / 2 + 7, cy - 7);
        ctx.lineTo(s / 2 - 7, cy + 7);
        ctx.stroke();
      }
    },
    false
  );
  bollardMat.map = crossTex;
  wheels.count = 0;
  frames.count = 0;
  bollards.count = 0;
  const FRAME_COLS = ['#151617', '#1b1d22', '#22324a', '#5b1f1f', '#2d4a35', '#c9c4b8', '#121212', '#6a4b2a', '#b23a48', '#1d1d1d'];
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const col = new THREE.Color();
  let seed = 1;
  for (const ed of edges) {
    // a cluster of bikes leaning on the quay every so often, Amsterdammertjes in between
    for (let s = 1.5; s < ed.len - 1.5; ) {
      seed++;
      const r = hash(seed * 17 + Math.round(ed.x * 3));
      const x = ed.x + ed.ax * s - ed.wx * 1.25;
      const z = ed.z + ed.az * s - ed.wz * 1.25;
      if (r < 0.55 && frames.count < MAX - 12) {
        const n = 3 + Math.floor(hash(seed * 5) * 8);
        for (let k = 0; k < n && s < ed.len - 1; k++, s += 0.72) {
          const bx = ed.x + ed.ax * s - ed.wx * 1.2;
          const bz = ed.z + ed.az * s - ed.wz * 1.2;
          if (!opts.isFree(bx, bz, 0.45) || opts.onCarriageway(bx, bz) || opts.onCarriageway(bx - ed.wx * 0.9, bz - ed.wz * 0.9)) continue;
          // front wheel towards the water, a little lean and jitter
          const yaw = Math.atan2(ed.wx, ed.wz) + (hash(seed * 31 + k) - 0.5) * 0.35;
          e.set(0, yaw, (hash(seed * 7 + k) - 0.5) * 0.16, 'YXZ');
          q.setFromEuler(e);
          mtx.compose(new THREE.Vector3(bx, 0, bz), q, new THREE.Vector3(1, 1, 1));
          wheels.setMatrixAt(wheels.count++, mtx);
          frames.setMatrixAt(frames.count, mtx);
          col.set(FRAME_COLS[Math.floor(hash(seed * 13 + k * 3) * FRAME_COLS.length)]);
          frames.setColorAt(frames.count++, col);
        }
        s += 2.5 + hash(seed * 3) * 6;
      } else {
        if (bollards.count < 690 && opts.isFree(x, z, 0.2) && !opts.onCarriageway(x, z)) {
          mtx.makeTranslation(x, 0, z);
          bollards.setMatrixAt(bollards.count++, mtx);
        }
        s += 1.6;
        if (r > 0.85) s += 4;
      }
    }
  }
  for (const im of [wheels, frames, bollards]) {
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    g.add(im);
  }
  return g;
}

function createHouseboat(seed: number, m: AmsterdamMaterials): THREE.Group {
  const g = new THREE.Group();
  const L = 13 + hash(seed) * 5;
  const W = 4.2;
  const WALLS = ['#2f5d50', '#7a2f2f', '#2c4a6b', '#e6d8b8', '#3b3b3b', '#5f7d3c', '#d9a441'];
  const wall = new THREE.MeshStandardMaterial({ color: WALLS[Math.floor(hash(seed * 3) * WALLS.length)], roughness: 0.7 });
  const trim = new THREE.MeshStandardMaterial({ color: '#f1ede4', roughness: 0.6 });
  // steel hull (dark) just above the water line
  const hull = new THREE.Mesh(new THREE.BoxGeometry(W, 0.7, L), new THREE.MeshStandardMaterial({ color: '#23272a', roughness: 0.6, metalness: 0.3 }));
  hull.position.y = 0.25;
  g.add(hull);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(W + 0.1, 0.1, L + 0.1), new THREE.MeshStandardMaterial({ color: '#7a5b3d', roughness: 0.85 }));
  deck.position.y = 0.65;
  g.add(deck);
  const cabinL = L - 3;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 2.3, cabinL), wall);
  cabin.position.set(0, 0.7 + 1.15, -0.6);
  g.add(cabin);
  // window band on both long sides
  for (const sx of [-1, 1]) {
    for (let z = -cabinL / 2 + 1.2; z < cabinL / 2 - 0.8; z += 1.9) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.9), m.windowGlass);
      w.rotation.y = (sx * Math.PI) / 2;
      w.position.set(sx * ((W - 0.6) / 2 + 0.01), 2.0, -0.6 + z);
      g.add(w);
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.05, 1.35), trim);
      f.position.set(sx * ((W - 0.6) / 2 + 0.005), 2.0, -0.6 + z);
      g.add(f);
    }
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W - 0.3, 0.16, cabinL + 0.4), trim);
  roof.position.set(0, 3.08, -0.6);
  g.add(roof);
  // plant pots and a bench on the front deck, a bike on the roof now and then
  for (let i = 0; i < 4; i++) {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.35, 8), new THREE.MeshStandardMaterial({ color: '#b4653d', roughness: 0.8 }));
    pot.position.set(-1.4 + i * 0.95, 0.88, L / 2 - 0.6);
    g.add(pot);
    const leaves = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), new THREE.MeshStandardMaterial({ color: i % 2 ? '#4f8a3a' : '#c74a6a', roughness: 0.8 }));
    leaves.position.set(-1.4 + i * 0.95, 1.2, L / 2 - 0.6);
    g.add(leaves);
  }
  castReceive(g);
  g.userData.len = L;
  return g;
}

function buildHouseboats(m: AmsterdamMaterials, opts: MunichLandmarksOptions, edges: QuaySpot[]): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Woonboten';
  let n = 0;
  const placed: Array<[number, number]> = [];
  const sorted = edges.filter((e) => e.len >= 18).sort((a, b) => hash(Math.round(a.x * 7 + a.z)) - hash(Math.round(b.x * 7 + b.z)));
  for (const ed of sorted) {
    for (let s = 9; s < ed.len - 9 && n < 26; s += 22) {
      const seed = n * 7 + Math.round(ed.x);
      const boat = createHouseboat(seed, m);
      const L = boat.userData.len as number;
      const cx = ed.x + ed.ax * s + ed.wx * 3.1;
      const cz = ed.z + ed.az * s + ed.wz * 3.1;
      let ok = true;
      for (const [u, v] of [
        [L / 2 + 0.5, 2.6],
        [-L / 2 - 0.5, 2.6],
        [L / 2 + 0.5, -2.6],
        [-L / 2 - 0.5, -2.6],
        [0, 0],
        [0, 4.5],
      ] as const) {
        const px = cx + ed.ax * u + ed.wx * v;
        const pz = cz + ed.az * u + ed.wz * v;
        if (!inWaterPoly(px, pz, opts.waterPolys) || opts.onCarriageway(px, pz)) ok = false;
      }
      // the canal must stay wider than the boat (room for the tour boats)
      if (!inWaterPoly(cx + ed.wx * 9, cz + ed.wz * 9, opts.waterPolys)) ok = false;
      if (placed.some(([px, pz]) => Math.hypot(px - cx, pz - cz) < 20)) ok = false;
      if (!ok) continue;
      placed.push([cx, cz]);
      boat.position.set(cx, 0, cz);
      boat.rotation.y = Math.atan2(ed.ax, ed.az);
      g.add(boat);
      opts.physics.addStaticBox(cx, 1.5, cz, 2.1, 1.5, L / 2, 0.5, 0.05, boat.rotation.y);
      n++;
    }
  }
  return g;
}

/* ================================================================ 6. "I SIXT AMS" letters */

/** block letters on a 1.6 x 2.4 m cell: list of [x0, y0, x1, y1] bars or diagonal strokes */
function letterStrokes(ch: string): Array<{ a: [number, number]; b: [number, number] }> {
  const W = 1.6;
  const H = 2.4;
  const S = (ax: number, ay: number, bx: number, by: number) => ({ a: [ax, ay] as [number, number], b: [bx, by] as [number, number] });
  switch (ch) {
    case 'I':
      return [S(0.3, 0, 0.3, H)];
    case 'S':
      return [
        S(0.27, H - 0.27, W, H - 0.27),
        S(0.27, H - 0.27, 0.27, H / 2),
        S(0.27, H / 2, W - 0.27, H / 2),
        S(W - 0.27, H / 2, W - 0.27, 0.27),
        S(0, 0.27, W - 0.27, 0.27),
      ];
    case 'X':
      return [S(0.2, 0, W - 0.2, H), S(W - 0.2, 0, 0.2, H)];
    case 'T':
      return [S(0, H - 0.27, W, H - 0.27), S(W / 2, 0.27, W / 2, H - 0.27)];
    case 'A':
      return [S(0.2, 0, W / 2, H), S(W - 0.2, 0, W / 2, H), S(0.5, H * 0.38, W - 0.5, H * 0.38)];
    case 'M':
      return [S(0.27, 0, 0.27, H), S(W - 0.27, 0, W - 0.27, H), S(0.3, H, W / 2, H * 0.4), S(W - 0.3, H, W / 2, H * 0.4)];
    default:
      return [];
  }
}

function buildLetters(physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'ISixtAms';
  g.position.set(LETTERS.x, 0, LETTERS.z);
  g.rotation.y = LETTERS.yaw;
  const red = new THREE.MeshStandardMaterial({ color: '#e3001b', roughness: 0.35, metalness: 0.1 });
  const orange = new THREE.MeshStandardMaterial({ color: '#ff5f00', roughness: 0.32, metalness: 0.1, emissive: '#ff5f00', emissiveIntensity: 0.08 });
  const white = new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.4, metalness: 0.05 });
  const words: Array<{ t: string; mat: THREE.Material }> = [
    { t: 'I', mat: red },
    { t: 'SIXT', mat: orange },
    { t: 'AMS', mat: white },
  ];
  const T = 0.54;
  const D = 0.95;
  const cells: Array<{ ch: string; x: number; mat: THREE.Material }> = [];
  let x = 0;
  for (const w of words) {
    for (const ch of w.t) {
      cells.push({ ch, x, mat: w.mat });
      x += ch === 'I' ? 0.95 : 2.05;
    }
    x += 1.3;
  }
  const total = x - 1.3;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(total + 2, 0.3, D + 1.6), new THREE.MeshStandardMaterial({ color: '#8f8b83', roughness: 0.85 }));
  plinth.position.set(0, 0.15, 0);
  g.add(plinth);
  for (const c of cells) {
    const lg = new THREE.Group();
    for (const s of letterStrokes(c.ch)) {
      const dx = s.b[0] - s.a[0];
      const dy = s.b[1] - s.a[1];
      const len = Math.hypot(dx, dy);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(T, len + (dx && dy ? T * 0.4 : T), D), c.mat);
      bar.position.set((s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2, 0);
      bar.rotation.z = -Math.atan2(dx, dy);
      lg.add(bar);
    }
    lg.position.set(c.x - total / 2, 0.3 + T / 2, 0);
    // clip strokes to the plinth top
    lg.children.forEach((b) => (b.position.y = Math.max(b.position.y, 0)));
    g.add(lg);
  }
  castReceive(g);
  physics.addStaticBox(LETTERS.x, 1.4, LETTERS.z, total / 2 + 0.3, 1.4, D / 2 + 0.2, 0.5, 0.05, LETTERS.yaw);
  return g;
}

/* ================================================================ 7. Concertgebouw lyre */

function buildConcertgebouwLyre(m: AmsterdamMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'ConcertgebouwLier';
  g.position.set(CONCERTGEBOUW.x, 0, CONCERTGEBOUW.z);
  const lyre = new THREE.Group();
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.16, 6, 16, Math.PI * 0.8), m.goldLeaf);
    arm.position.set(sx * 0.6, 1.6, 0);
    arm.rotation.z = sx > 0 ? -0.2 : Math.PI * 0.2 + 0.2;
    lyre.add(arm);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.2, 0.2), m.goldLeaf);
  bar.position.y = 3.0;
  lyre.add(bar);
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.4, 0.4), m.goldLeaf);
  base.position.y = 0.3;
  lyre.add(base);
  for (let i = -2; i <= 2; i++) {
    const str = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.6, 4), m.goldLeaf);
    str.position.set(i * 0.25, 1.7, 0);
    lyre.add(str);
  }
  // on the ridge of the front gable, facing Museumplein
  lyre.rotation.y = CONCERTGEBOUW.yaw;
  lyre.position.y = CONCERTGEBOUW.y;
  g.add(lyre);
  castReceive(g);
  return g;
}

/* ================================================================ 8. skyline: Westertoren and A'DAM Toren */

function buildSkyline(): { group: THREE.Group; onCamera: (cam: THREE.Vector3) => void } {
  const group = new THREE.Group();
  group.name = 'AmsterdamSkyline';
  const haze = (c: string) => new THREE.MeshBasicMaterial({ color: c, fog: false, transparent: true, opacity: 0.9, depthWrite: false });

  // Westertoren (85 m): brick shaft, stone stages, the blue-gold imperial crown on top
  const wt = new THREE.Group();
  const brick = haze('#8f5a4e');
  const stone = haze('#c9c0b4');
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(9, 36, 9), brick);
  shaft.position.y = 18;
  wt.add(shaft);
  const st1 = new THREE.Mesh(new THREE.BoxGeometry(7.4, 14, 7.4), stone);
  st1.position.y = 43;
  wt.add(st1);
  const st2 = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 12, 8), stone);
  st2.position.y = 56;
  wt.add(st2);
  const st3 = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.6, 9, 8), haze('#6f7c86'));
  st3.position.y = 66.5;
  wt.add(st3);
  const crown = new THREE.Mesh(new THREE.SphereGeometry(2.6, 10, 8), haze('#2f5d9a'));
  crown.position.y = 74;
  wt.add(crown);
  const gold = new THREE.MeshBasicMaterial({ color: '#f2c24d', fog: false, toneMapped: false });
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.8, 9, 6), gold);
  tip.position.y = 80.5;
  wt.add(tip);
  group.add(wt);

  // A'DAM Toren (77 m) across the IJ
  const adam = new THREE.Group();
  const tower = new THREE.Mesh(new THREE.BoxGeometry(26, 70, 22), haze('#7c8a96'));
  tower.position.y = 35;
  adam.add(tower);
  const top = new THREE.Mesh(new THREE.BoxGeometry(30, 7, 24), haze('#3e4650'));
  top.position.y = 73.5;
  adam.add(top);
  group.add(adam);

  for (const o of [wt, adam]) {
    o.traverse((c) => {
      if (c instanceof THREE.Mesh) {
        c.frustumCulled = false;
        c.renderOrder = -1;
        c.castShadow = false;
        c.receiveShadow = false;
      }
    });
  }
  const HORIZON_R = 335;
  const place = (o: THREE.Object3D, tx: number, tz: number, exaggerate: number, cam: THREE.Vector3) => {
    const dx = tx - cam.x;
    const dz = tz - cam.z;
    const d = Math.hypot(dx, dz) || 1;
    const k = (HORIZON_R / d) * exaggerate;
    o.position.set(cam.x + (dx / d) * HORIZON_R, -8 * k, cam.z + (dz / d) * HORIZON_R);
    o.scale.setScalar(k);
  };
  return {
    group,
    onCamera: (cam) => {
      place(wt, WESTERTOREN.x, WESTERTOREN.z, 1.9, cam);
      place(adam, ADAM_TOREN.x, ADAM_TOREN.z, 1.6, cam);
    },
  };
}

/* ================================================================ main entry */

export function buildAmsterdamLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult {
  const group = new THREE.Group();
  group.name = 'AmsterdamBespokeLandmarks';
  const m = createAmsterdamMaterials(createMaterials());
  const anim: AnimatedWater = { plumes: [], veils: [], rings: [], scrollTextures: [], particles: [] };
  const animated = new Set<THREE.Object3D>();

  group.add(buildRijksmuseum(m, opts.physics));
  group.add(buildQuays(m, opts));
  group.add(buildBridges(m, opts.physics));
  const gables = buildCanalGables(m);
  group.add(gables);
  const edges = quayEdges(opts);
  const bikes = buildBikesAndBollards(m, opts, edges);
  group.add(bikes);
  group.add(buildHouseboats(m, opts, edges));
  const lettersPos = findSafeSpot(LETTERS.x, LETTERS.z, 1, opts.isFree, opts.onCarriageway);
  if (lettersPos) group.add(buildLetters(opts.physics));
  group.add(buildConcertgebouwLyre(m));

  const skyline = buildSkyline();
  group.add(skyline.group);
  animated.add(skyline.group);
  skyline.group.traverse((o) => animated.add(o));

  const landmarks = [
    { n: 'Rijksmuseum', x: RIJKSMUSEUM_PASSAGE.x, z: RIJKSMUSEUM_PASSAGE.z },
    { n: 'Rijksmuseum · Passage', x: RIJKS.x, z: RIJKS.z },
    { n: 'I SIXT AMS · Museumplein', x: LETTERS.x, z: LETTERS.z },
    { n: 'Museumplein', x: -190, z: 210 },
    { n: 'Leidseplein', x: -290, z: -372 },
    { n: 'Spiegelgracht', x: 146, z: -235 },
    { n: 'Singelgracht', x: -120, z: -215 },
  ];
  const keepClearZones: Array<{ x: number; z: number; r: number }> = [
    { x: LETTERS.x, z: LETTERS.z, r: 14 },
  ];
  // the Rijksmuseum itself and its passage mouths
  for (const lz of [-40, -20, 0, 20, 44, 54, 63, 72]) {
    keepClearZones.push({ x: RIJKS.x + Math.sin(RIJKS.yaw) * lz, z: RIJKS.z + Math.cos(RIJKS.yaw) * lz, r: 12 });
  }
  for (const br of CANAL_BRIDGES) {
    for (let i = 0; i < br.p.length; i += 2) keepClearZones.push({ x: br.p[i], z: br.p[i + 1], r: br.w / 2 + 2.5 });
  }

  for (const a of anim.plumes) animated.add(a.mesh);
  // instanced meshes stay as they are
  for (const o of [gables, bikes]) o.traverse((c) => animated.add(c));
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
