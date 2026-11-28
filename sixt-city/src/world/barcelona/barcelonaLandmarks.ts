import { perfOff } from '../../perfFlags';
import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { ParkedCarBatch } from '../../vehicles/ParkedCarBatch';
import { canvasTexture, hash } from '../munich/geometry';
import {
  animateWater,
  AnimatedWater,
  castReceive,
  createArchivolt,
  createArchSpandrel,
  createClassicalColumn,
  createMaterials,
  createStatueOnPedestal,
  findSafeSpot,
  Materials,
  MunichLandmarksOptions,
  MunichLandmarksResult,
} from '../munich/munichLandmarks';
import { EIXAMPLE_FACADES } from './eixampleFacades';

/**
 * Arc de Triomf (Josep Vilaseca, 1888): OSM footprint centre & orientation. Local +Z points
 * NORTH-WEST, back up Passeig de Sant Joan where the Item Drive comes from; local +X runs across
 * the arch (towards the north-east). The single opening is 10.5 m wide.
 */
export const ARC_DE_TRIOMF = { x: 0, z: 0.2, yaw: -2.349, depth: 12, archWidth: 9.6, archHeight: 17 };

/** OSM ids replaced by bespoke geometry: the Arc de Triomf (outline + part) and the Cascada ensemble */
export const BARCELONA_REPLACED_BUILDING_IDS = new Set<number>([377875377, 818382565, 135115868, 135115884]);

const CASCADA = { x: 491.6, z: 100 };
const SAGRADA_FAMILIA = { x: -522, z: -1395 };
const TORRE_GLORIES = { x: 755, z: -1377 };

/** Senyera: four red bars on gold (nine stripes) */
export function drawSenyera(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = i % 2 ? '#da121a' : '#fcdd09';
    ctx.fillRect(0, (i * h) / 9, w, h / 9 + 1);
  }
}

/* ================================================================ materials & textures */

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

/** 2 x 2 m of red brickwork (Flemish courses), optionally with the Mudéjar lozenge relief */
function createBrickTexture(lozenge: boolean): THREE.CanvasTexture {
  const tex = canvasTexture(512, (ctx, s) => {
    ctx.fillStyle = '#d8c0a0';
    ctx.fillRect(0, 0, s, s);
    const course = s / 26;
    const brick = s / 7;
    const reds = ['#a9563b', '#b4613f', '#9d4c34', '#ad5a3c', '#b8684a', '#a35139'];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let r = 0; r < 26; r++) {
      const off = r % 2 ? brick / 2 : 0;
      for (let c = -1; c < 8; c++) {
        ctx.fillStyle = reds[Math.floor(rnd() * reds.length)];
        ctx.fillRect(c * brick + off + 1.5, r * course + 1.5, brick - 3, course - 3);
      }
    }
    if (lozenge) {
      // raised diagonal brick lattice (rhombus net every 0.5 m) in darker headers
      ctx.strokeStyle = 'rgba(92, 40, 26, 0.75)';
      ctx.lineWidth = course * 0.9;
      const step = s / 4;
      for (let k = -4; k <= 8; k++) {
        ctx.beginPath();
        ctx.moveTo(k * step, 0);
        ctx.lineTo(k * step + s, s);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(k * step, s);
        ctx.lineTo(k * step + s, 0);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(240, 214, 160, 0.55)';
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          ctx.beginPath();
          ctx.arc((i + 0.5) * step, (j + 0.5) * step, course * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  });
  tex.repeat.set(0.5, 0.5);
  return tex;
}

/** green & ochre glazed ceramic band (azulejos), repeats every metre */
function createTileTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(128, (ctx, s) => {
    ctx.fillStyle = '#efe4c4';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#1f7a5a';
    ctx.beginPath();
    ctx.moveTo(s / 2, 6);
    ctx.lineTo(s - 6, s / 2);
    ctx.lineTo(s / 2, s - 6);
    ctx.lineTo(6, s / 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#e2b13c';
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a5f9e';
    for (const [x, y] of [[0, 0], [s, 0], [0, s], [s, s]]) {
      ctx.beginPath();
      ctx.arc(x, y, s * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  return tex;
}

/** trencadís: broken glazed tiles set in white mortar (Gaudí / Jujol) */
function createTrencadisTexture(): THREE.CanvasTexture {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#f3efe6';
    ctx.fillRect(0, 0, s, s);
    const cols = ['#2f78c4', '#f2c230', '#e0543a', '#3fa35b', '#f4f1e8', '#7bc4d8', '#d9862b', '#8e4fa8', '#1d4f91', '#f7e07a'];
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 230; i++) {
      const cx = rnd() * s;
      const cy = rnd() * s;
      const r = 7 + rnd() * 11;
      const n = 4 + Math.floor(rnd() * 3);
      ctx.fillStyle = cols[Math.floor(rnd() * cols.length)];
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + rnd() * 0.6;
        const rr = r * (0.6 + rnd() * 0.5);
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
    }
  });
}

/** wrought-iron balcony railing: rails, bars and the modernista whiplash curls (alpha) */
function createRailingTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 128);
  ctx.strokeStyle = '#1f2423';
  ctx.fillStyle = '#1f2423';
  ctx.fillRect(0, 0, 256, 10);
  ctx.fillRect(0, 116, 256, 12);
  ctx.lineWidth = 5;
  for (let x = 8; x < 256; x += 21) {
    ctx.beginPath();
    ctx.moveTo(x, 10);
    ctx.lineTo(x, 116);
    ctx.stroke();
  }
  ctx.lineWidth = 4;
  for (let x = 18; x < 256; x += 42) {
    ctx.beginPath();
    ctx.arc(x, 40, 10, 0, Math.PI * 1.6);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + 21, 84, 10, Math.PI, Math.PI * 2.6);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function createBarcelonaMaterials(base: Materials) {
  const std = (color: string, roughness = 0.85, metalness = 0.02) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const brick = new THREE.MeshStandardMaterial({ map: createBrickTexture(false), roughness: 0.9 });
  const brickLozenge = new THREE.MeshStandardMaterial({ map: createBrickTexture(true), roughness: 0.9 });
  const tileTex = createTileTexture();
  const tile = new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.32, metalness: 0.08 });
  const trencadisTex = createTrencadisTexture();
  const trencadis = new THREE.MeshStandardMaterial({ map: trencadisTex, roughness: 0.3, metalness: 0.05 });
  const railing = new THREE.MeshStandardMaterial({
    map: createRailingTexture(),
    transparent: false,
    alphaTest: 0.5,
    roughness: 0.55,
    metalness: 0.6,
    side: THREE.DoubleSide,
  });
  return {
    ...base,
    brick,
    brickLozenge,
    brickDark: std('#7e3b28', 0.9),
    stone: std('#e2d3b1', 0.82),
    stoneLight: std('#efe4ca', 0.78),
    stoneDark: std('#c6b28a', 0.88),
    tile,
    tileTex,
    trencadis,
    trencadisTex,
    railing,
    iron: std('#232826', 0.5, 0.6),
    slab: std('#cdbfa6', 0.85),
    glass: new THREE.MeshStandardMaterial({ color: '#9fb9c2', roughness: 0.1, metalness: 0.6 }),
    frame: std('#f1ebdd', 0.6),
    rock: std('#8f8371', 0.95),
    rockDark: std('#6f6556', 0.95),
    stoneCrown: std('#e8d9b4', 0.6, 0.1),
    gilded: new THREE.MeshStandardMaterial({ color: '#e2b548', roughness: 0.28, metalness: 0.85 }),
    metroRed: new THREE.MeshStandardMaterial({ color: '#d5102c', roughness: 0.35, emissive: '#6a0010', emissiveIntensity: 0.25 }),
  };
}

type BcnMaterials = ReturnType<typeof createBarcelonaMaterials>;

/** Box whose UVs are in metres (for the tiling brick / tile textures that cover 2 m per repeat) */
function uvBox(w: number, h: number, d: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // face order +x, -x, +y, -y, +z, -z (4 vertices each)
  const dims: Array<[number, number]> = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * dims[f][0], uv.getY(i) * dims[f][1]);
    }
  }
  return g;
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

/* ================================================================ 1. Arc de Triomf */

/** Sculpted stone relief band with a procession of figures and the inscription */
function createFriezeTexture(text: string, seed: number): THREE.CanvasTexture {
  return wideTexture(2048, 320, (ctx, w, h) => {
    ctx.fillStyle = '#e3d3ae';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#b7a37c';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    // enthroned figure of the city in the middle, the nations approaching from both sides
    ctx.fillStyle = 'rgba(140, 116, 80, 0.75)';
    ctx.beginPath();
    ctx.arc(w / 2, 82, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(w / 2 - 40, 108, 80, 110);
    ctx.fillRect(w / 2 - 70, 190, 140, 28);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 14; i++) {
        const x = w / 2 + side * (130 + i * 62 + rnd() * 10);
        const hh = 110 + rnd() * 40;
        ctx.fillStyle = `rgba(${130 + rnd() * 20}, ${108 + rnd() * 16}, 78, 0.72)`;
        ctx.beginPath();
        ctx.arc(x, 218 - hh - 14, 15, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x - 20, 218);
        ctx.lineTo(x - 11, 218 - hh);
        ctx.lineTo(x + 11, 218 - hh);
        ctx.lineTo(x + 22, 218);
        ctx.closePath();
        ctx.fill();
        // offerings / standards held towards the centre
        ctx.fillRect(x - side * 18, 218 - hh - 30, 5, 60);
      }
    }
    ctx.fillStyle = '#7a6544';
    ctx.font = '700 64px "Times New Roman", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h - 50);
  });
}

/** Band of provincial coats of arms on brick (stone shields with red & gold heraldry) */
function createShieldBandTexture(): THREE.CanvasTexture {
  return wideTexture(1024, 96, (ctx, w, h) => {
    ctx.fillStyle = '#a9563b';
    ctx.fillRect(0, 0, w, h);
    const n = 12;
    for (let i = 0; i < n; i++) {
      const cx = (i + 0.5) * (w / n);
      ctx.fillStyle = '#e6d6b2';
      ctx.beginPath();
      ctx.moveTo(cx - 28, 12);
      ctx.lineTo(cx + 28, 12);
      ctx.lineTo(cx + 28, 52);
      ctx.quadraticCurveTo(cx, 92, cx - 28, 52);
      ctx.closePath();
      ctx.fill();
      if (i % 2 === 0) {
        // Barcelona: St George's cross and the four bars
        ctx.fillStyle = '#c8202a';
        ctx.fillRect(cx - 24, 28, 22, 6);
        ctx.fillRect(cx - 16, 16, 6, 34);
        for (let k = 0; k < 4; k++) ctx.fillRect(cx + 4 + k * 6, 16, 3, 40);
        ctx.fillStyle = '#e3b73e';
        for (let k = 0; k < 4; k++) ctx.fillRect(cx + 7 + k * 6, 16, 3, 40);
      } else {
        ctx.fillStyle = '#c8202a';
        ctx.fillRect(cx - 24, 16, 48, 18);
        ctx.fillStyle = '#e3b73e';
        ctx.beginPath();
        ctx.arc(cx, 48, 12, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

/** Stone royal crown (circlet, fleurons, arches and orb) */
function createCrown(m: BcnMaterials, r: number): THREE.Group {
  const g = new THREE.Group();
  mesh(new THREE.CylinderGeometry(r, r * 0.92, r * 0.55, 16), m.stoneCrown, 0, r * 0.27, 0, g);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const f = mesh(new THREE.ConeGeometry(r * 0.17, r * 0.5, 4), m.stoneCrown, Math.cos(a) * r * 0.95, r * 0.8, Math.sin(a) * r * 0.95, g);
    f.rotation.y = a;
  }
  for (let i = 0; i < 4; i++) {
    const arch = mesh(new THREE.TorusGeometry(r * 0.82, r * 0.07, 6, 16, Math.PI), m.stoneCrown, 0, r * 0.55, 0, g);
    arch.rotation.y = (i / 4) * Math.PI;
  }
  mesh(new THREE.SphereGeometry(r * 0.2, 10, 8), m.gilded, 0, r * 1.5, 0, g);
  const cross = mesh(new THREE.BoxGeometry(r * 0.08, r * 0.4, r * 0.08), m.gilded, 0, r * 1.8, 0, g);
  cross.castShadow = false;
  return g;
}

function buildArcDeTriomf(m: BcnMaterials, physics: PhysicsWorld): THREE.Group {
  const A = ARC_DE_TRIOMF;
  const g = new THREE.Group();
  g.name = 'ArcDeTriomf';
  g.position.set(A.x, 0, A.z);
  g.rotation.y = A.yaw;

  const W = 27;
  const D = 12;
  const R = 5.25; // half opening
  const spring = 12.5;
  const bodyH = 23;
  const pierW = W / 2 - R;
  const pierX = R + pierW / 2;

  // body: piers and the brick spandrels around the single round arch (world-metre UVs)
  const body = createArchSpandrel(W, bodyH, R, spring, D, m.brick);
  g.add(body);
  // stone socle on the piers
  for (const sx of [-1, 1]) {
    mesh(uvBox(pierW + 0.5, 1.4, D + 0.5), m.stoneDark, sx * pierX, 0.7, 0, g);
    // impost string course
    mesh(uvBox(pierW + 0.4, 0.55, D + 0.4), m.stone, sx * pierX, spring - 0.25, 0, g);
    mesh(uvBox(pierW + 0.3, 0.3, D + 0.3), m.stone, sx * pierX, 5.6, 0, g);
  }
  // stone and glazed-tile archivolts
  const av = createArchivolt(R, 0.85, D + 0.3, m.stone);
  av.position.y = spring;
  g.add(av);
  const av2 = createArchivolt(R + 0.85, 0.35, D + 0.15, m.tile);
  av2.position.y = spring;
  g.add(av2);
  // coffered stone soffit and stone reveals lining the opening (hides the stretched brick of the intrados)
  const soffit = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.03, R - 0.03, D + 0.02, 28, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2), m.stone);
  soffit.material = new THREE.MeshStandardMaterial({ color: '#dccaa5', roughness: 0.85, side: THREE.DoubleSide });
  soffit.position.y = spring;
  g.add(soffit);
  for (let i = 1; i < 6; i++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(R - 0.08, 0.12, 6, 24, Math.PI), m.stoneDark);
    rib.position.set(0, spring, -D / 2 + (i * D) / 6);
    g.add(rib);
  }
  for (const sx of [-1, 1]) mesh(uvBox(0.06, spring, D + 0.02), m.stone, sx * (R - 0.03), spring / 2, 0, g);
  // brick voussoir rhythm: thin dark radial ribs on both faces
  for (let i = 1; i < 18; i++) {
    const a = (i / 18) * Math.PI;
    for (const sz of [-1, 1]) {
      const rib = mesh(new THREE.BoxGeometry(0.12, 0.9, 0.08), m.stoneDark, Math.cos(a) * (R + 0.42), spring + Math.sin(a) * (R + 0.42), sz * (D / 2 + 0.16), g);
      rib.rotation.z = a - Math.PI / 2;
    }
  }

  // pier faces (front +Z, back -Z): pilaster strips, lozenge panels, horseshoe blind arches, tile bands
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const fz = sz * (D / 2);
      for (const px of [-pierW / 2 + 0.55, pierW / 2 - 0.55]) {
        mesh(uvBox(0.9, bodyH - 1.4, 0.35), m.brick, sx * pierX + px, 1.4 + (bodyH - 1.4) / 2, fz + sz * 0.17, g);
      }
      // recessed lozenge panel (lower) and upper panel
      mesh(uvBox(pierW - 2.4, 3.6, 0.12), m.brickLozenge, sx * pierX, 3.6, fz + sz * 0.06, g);
      mesh(uvBox(pierW - 2.4, 4.6, 0.12), m.brickLozenge, sx * pierX, 16.2, fz + sz * 0.06, g);
      // blind horseshoe arch with tile infill above the Fame statue
      const blind = mesh(new THREE.TorusGeometry(1.35, 0.18, 6, 18, Math.PI * 1.25), m.stone, sx * pierX, 10.4, fz + sz * 0.12, g);
      blind.rotation.z = -Math.PI * 0.125;
      mesh(new THREE.CircleGeometry(1.25, 18), m.tile, sx * pierX, 10.4, fz + sz * 0.07, g).rotation.y = sz > 0 ? 0 : Math.PI;
      // stone bracket and the winged Fame (12 figures around the piers)
      mesh(uvBox(1.6, 0.4, 0.9), m.stone, sx * pierX, 6.9, fz + sz * 0.45, g);
      const fame = createStatueOnPedestal(0.5, 2.6, m.stoneLight, m.stoneLight);
      fame.position.set(sx * pierX, 7.1, fz + sz * 0.5);
      fame.rotation.y = sz > 0 ? 0 : Math.PI;
      g.add(fame);
      for (const wx of [-1, 1]) {
        const wing = mesh(new THREE.BoxGeometry(0.1, 1.4, 0.55), m.stoneLight, sx * pierX + wx * 0.45, 9.6, fz + sz * 0.3, g);
        wing.rotation.z = wx * 0.35;
      }
    }
    // side faces (±X): two Fames on brackets and the allegorical frieze
    const ex = sx * (W / 2);
    for (const pz of [-2.6, 2.6]) {
      mesh(uvBox(0.9, 0.4, 1.6), m.stone, ex + sx * 0.45, 6.9, pz, g);
      const fame = createStatueOnPedestal(0.5, 2.6, m.stoneLight, m.stoneLight);
      fame.position.set(ex + sx * 0.5, 7.1, pz);
      fame.rotation.y = sx * Math.PI * 0.5;
      g.add(fame);
    }
    const sideFrieze = new THREE.Mesh(
      new THREE.PlaneGeometry(D - 1.2, 2.2),
      new THREE.MeshStandardMaterial({ map: createFriezeTexture(sx > 0 ? 'AGRICULTURA · INDÚSTRIA' : 'COMERÇ · ARTS', 31 + sx * 7), roughness: 0.85 })
    );
    sideFrieze.position.set(ex + sx * 0.05, 15.2, 0);
    sideFrieze.rotation.y = sx * Math.PI * 0.5;
    g.add(sideFrieze);
  }

  // Reynés' frieze "Barcelona rep les nacions" (front, towards Sant Joan) and Llimona's "La Recompensa" (back)
  for (const sz of [1, -1]) {
    const frieze = new THREE.Mesh(
      new THREE.BoxGeometry(17.5, 2.9, 0.35),
      [
        m.stone,
        m.stone,
        m.stone,
        m.stone,
        new THREE.MeshStandardMaterial({ map: createFriezeTexture(sz > 0 ? 'BARCELONA REP LES NACIONS' : 'RECOMPENSA', sz > 0 ? 3 : 19), roughness: 0.85 }),
        m.stone,
      ]
    );
    frieze.position.set(0, 19.9, sz * (D / 2 + 0.18));
    frieze.rotation.y = sz > 0 ? 0 : Math.PI;
    g.add(frieze);
    // shields of the provinces below the cornice
    const shields = new THREE.Mesh(new THREE.PlaneGeometry(W - 2.2, 1.25), new THREE.MeshStandardMaterial({ map: createShieldBandTexture(), roughness: 0.8 }));
    shields.position.set(0, 22.2, sz * (D / 2 + 0.02));
    shields.rotation.y = sz > 0 ? 0 : Math.PI;
    g.add(shields);
  }
  // glazed tile band, cornice with brick dentils, crenellated parapet
  mesh(uvBox(W + 0.25, 0.45, D + 0.25), m.tile, 0, bodyH - 2.15, 0, g);
  mesh(uvBox(W + 0.9, 0.5, D + 0.9), m.stone, 0, bodyH + 0.25, 0, g);
  for (let i = 0; i < 44; i++) {
    const x = -W / 2 + 0.3 + i * ((W - 0.6) / 43);
    for (const sz of [-1, 1]) mesh(new THREE.BoxGeometry(0.22, 0.3, 0.3), m.brickDark, x, bodyH - 0.15, sz * (D / 2 + 0.15), g);
  }
  mesh(uvBox(W + 0.4, 0.9, D + 0.4), m.brick, 0, bodyH + 0.95, 0, g);
  for (let i = 0; i < 13; i++) {
    const x = -W / 2 + 1.6 + i * ((W - 3.2) / 12);
    for (const sz of [-1, 1]) mesh(uvBox(0.8, 1.0, 0.45), m.brick, x, bodyH + 1.9, sz * (D / 2 - 0.05), g);
  }
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 5; i++) mesh(uvBox(0.45, 1.0, 0.8), m.brick, sx * (W / 2 - 0.05), bodyH + 1.9, -D / 2 + 1.8 + i * ((D - 3.6) / 4), g);
  }
  // central crest: stepped brick attic with the Barcelona arms and a crown
  mesh(uvBox(7.5, 2.2, D - 3), m.brick, 0, bodyH + 2.5, 0, g);
  mesh(uvBox(7.9, 0.35, D - 2.6), m.stone, 0, bodyH + 3.7, 0, g);
  for (const sz of [-1, 1]) {
    const shield = mesh(new THREE.CircleGeometry(0.9, 20), m.tile, 0, bodyH + 2.6, sz * ((D - 3) / 2 + 0.02), g);
    shield.rotation.y = sz > 0 ? 0 : Math.PI;
  }
  const crest = createCrown(m, 1.1);
  crest.position.set(0, bodyH + 3.9, 0);
  g.add(crest);

  // four octagonal corner turrets rising above the cornice, each carrying a stone crown
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const tx = sx * (W / 2 - 0.9);
      const tz = sz * (D / 2 - 0.9);
      const tg = new THREE.Group();
      tg.position.set(tx, 0, tz);
      const shaft = mesh(new THREE.CylinderGeometry(1.25, 1.35, bodyH + 3.2, 8), m.brick, 0, (bodyH + 3.2) / 2, 0, tg);
      shaft.rotation.y = Math.PI / 8;
      for (const y of [1.4, spring, bodyH - 1.9, bodyH + 3.2]) mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.4, 8), m.stone, 0, y, 0, tg).rotation.y = Math.PI / 8;
      mesh(new THREE.CylinderGeometry(1.42, 1.42, 0.5, 8), m.tile, 0, bodyH + 2.4, 0, tg).rotation.y = Math.PI / 8;
      // pinnacle drum
      mesh(new THREE.CylinderGeometry(0.95, 1.2, 1.4, 8), m.stone, 0, bodyH + 4.1, 0, tg);
      const crown = createCrown(m, 1.0);
      crown.position.y = bodyH + 4.8;
      tg.add(crown);
      g.add(tg);
    }
  }

  // lanterns hanging under the soffit are skipped; a pair of bronze lamp posts in front of the piers
  castReceive(g);

  // physics: only the two piers (the car drives through the opening)
  const rx = Math.cos(A.yaw);
  const rz = -Math.sin(A.yaw);
  for (const sx of [-1, 1]) {
    physics.addStaticBox(A.x + rx * sx * pierX, 12, A.z + rz * sx * pierX, pierW / 2 + 0.45, 12, D / 2 + 0.5, 0.5, 0.05, A.yaw);
  }
  return g;
}

/* ================================================================ 2. La Cascada (Fontserè & Gaudí, 1881) */

function createHorse(mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const body = mesh(new THREE.SphereGeometry(0.5, 12, 8), mat, 0, 1.35, 0, g);
  body.scale.set(0.75, 0.8, 1.6);
  const neck = mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.9, 8), mat, 0, 1.85, -0.75, g);
  neck.rotation.x = -0.75;
  const head = mesh(new THREE.BoxGeometry(0.26, 0.28, 0.6), mat, 0, 2.2, -1.1, g);
  head.rotation.x = 0.5;
  for (const [lx, lz, rot] of [[-0.22, -0.55, -0.6], [0.22, -0.55, -0.9], [-0.22, 0.6, 0.1], [0.22, 0.6, 0.15]] as const) {
    const leg = mesh(new THREE.CylinderGeometry(0.08, 0.06, 1.05, 6), mat, lx, 0.62, lz, g);
    leg.rotation.x = rot * (lz < 0 ? 1 : 0.3);
  }
  const tail = mesh(new THREE.CylinderGeometry(0.05, 0.12, 0.7, 6), mat, 0, 1.25, 0.85, g);
  tail.rotation.x = 0.6;
  return g;
}

function createGriffin(m: BcnMaterials): THREE.Group {
  const g = new THREE.Group();
  mesh(new THREE.BoxGeometry(1.6, 0.6, 2.4), m.stone, 0, 0.3, 0, g);
  // seated lion body, raised eagle chest and head (facing local -Z)
  const body = mesh(new THREE.SphereGeometry(0.55, 12, 8), m.bronze, 0, 1.15, 0.35, g);
  body.scale.set(0.85, 0.85, 1.5);
  const chest = mesh(new THREE.CylinderGeometry(0.34, 0.48, 1.3, 10), m.bronze, 0, 1.75, -0.35, g);
  chest.rotation.x = -0.35;
  mesh(new THREE.SphereGeometry(0.32, 10, 8), m.bronze, 0, 2.55, -0.65, g);
  const beak = mesh(new THREE.ConeGeometry(0.12, 0.5, 6), m.bronze, 0, 2.45, -1.05, g);
  beak.rotation.x = -Math.PI / 2 - 0.4;
  for (const sx of [-1, 1]) {
    const wing = mesh(new THREE.BoxGeometry(0.08, 1.5, 0.9), m.bronze, sx * 0.55, 2.3, 0.25, g);
    wing.rotation.set(0.5, 0, sx * 0.45);
    const leg = mesh(new THREE.CylinderGeometry(0.1, 0.08, 0.9, 6), m.bronze, sx * 0.25, 1.0, -0.7, g);
    leg.rotation.x = 0.15;
  }
  const tail = mesh(new THREE.CylinderGeometry(0.05, 0.08, 1.2, 6), m.bronze, 0, 1.0, 1.3, g);
  tail.rotation.x = 1.0;
  return g;
}

function buildCascada(m: BcnMaterials, physics: PhysicsWorld, anim: AnimatedWater, animated: Set<THREE.Object3D>): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Cascada';
  g.position.set(CASCADA.x, 0, CASCADA.z);
  // facade faces +Z (south) over the basin

  // --- central triumphal arch with the niche of Venus
  const cw = 20;
  const cd = 22;
  const czC = -1; // centre z of the pavilion (front face at +10)
  const ch = 13;
  const front = createArchSpandrel(cw, ch, 3.6, 6.4, cd, m.stone);
  front.position.set(0, 0, czC);
  g.add(front);
  mesh(uvBox(7.4, 10, 0.4), m.rockDark, 0, 5, czC - cd / 2 + 4, g); // back wall of the niche
  // paired Corinthian columns on pedestals each side
  for (const sx of [-1, 1]) {
    for (const cx of [5.3, 8.4]) {
      mesh(uvBox(1.6, 2.2, 1.6), m.stoneDark, sx * cx, 1.1 + 6.6, czC + cd / 2 + 0.9, g);
      const col = createClassicalColumn(4.8, 0.45, m.stoneLight, m.stone);
      col.position.set(sx * cx, 8.8, czC + cd / 2 + 0.9);
      g.add(col);
    }
  }
  // entablature, attic and the gilded quadriga of Aurora
  mesh(uvBox(cw + 1.2, 1.4, 3.2), m.stoneLight, 0, ch + 0.7, czC + cd / 2 - 0.4, g);
  mesh(uvBox(cw + 0.6, 1.2, cd), m.stone, 0, ch + 0.6, czC, g);
  mesh(uvBox(cw - 4, 2.6, cd - 6), m.stone, 0, ch + 2.5, czC, g);
  mesh(uvBox(cw - 3.4, 0.4, cd - 5.4), m.stoneLight, 0, ch + 3.95, czC, g);
  const quad = new THREE.Group();
  quad.position.set(0, ch + 4.15, czC + 2);
  [-1.65, -0.55, 0.55, 1.65].forEach((hx, i) => {
    const horse = createHorse(m.gilded);
    horse.position.set(hx, 0, -0.4);
    horse.rotation.y = Math.PI + hx * 0.08;
    horse.rotation.x = i % 2 ? -0.08 : -0.18;
    quad.add(horse);
  });
  mesh(new THREE.BoxGeometry(1.7, 1.1, 1.3), m.gilded, 0, 1.0, -2.2, quad);
  const aurora = createStatueOnPedestal(0.3, 2.4, m.gilded, m.gilded);
  aurora.position.set(0, 0.6, -2.4);
  quad.add(aurora);
  g.add(quad);
  // statues on the attic corners and Venus on her shell in the niche
  for (const sx of [-1, 1]) {
    const st = createStatueOnPedestal(0.8, 2.2, m.stone, m.stoneLight);
    st.position.set(sx * (cw / 2 - 0.6), ch + 1.2, czC + cd / 2 - 1);
    g.add(st);
  }
  const shell = mesh(new THREE.SphereGeometry(1.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.marble, 0, 5.4, czC + cd / 2 - 2.6, g);
  shell.rotation.x = Math.PI / 2 + 0.25;
  const venus = createStatueOnPedestal(0.3, 2.3, m.marble, m.marble);
  venus.position.set(0, 4.6, czC + cd / 2 - 2.2);
  g.add(venus);

  // --- grotto: tumbled rockwork in front of the arch with the main fall
  for (let i = 0; i < 22; i++) {
    const a = hash(i * 13 + 5);
    const b = hash(i * 7 + 91);
    const r = 1.1 + a * 1.6;
    const rock = mesh(new THREE.DodecahedronGeometry(r, 0), i % 3 ? m.rock : m.rockDark, (a - 0.5) * 15, 0.6 + b * 4.8, 11 + b * 8.5, g);
    rock.rotation.set(a * 3, b * 5, a * b * 7);
    rock.scale.y = 0.7;
  }
  const veils: Array<[number, number, number, number, number]> = [
    // x, top y, z, width, drop
    [0, 6.2, 15.6, 7.2, 5.8],
    [-5.2, 3.6, 19.2, 3.2, 3.2],
    [5.2, 3.6, 19.2, 3.2, 3.2],
    [-2.2, 2.4, 20.8, 2.4, 2.0],
    [2.4, 2.4, 20.8, 2.4, 2.0],
  ];
  veils.forEach(([x, top, z, w, drop], i) => {
    const veil = mesh(new THREE.PlaneGeometry(w, drop, 1, 1), i % 2 ? m.waterfallInner : m.waterfallOuter, x, top - drop / 2, z, g);
    veil.rotation.x = -0.12;
    veil.castShadow = false;
    veil.receiveShadow = false;
    animated.add(veil);
    const foam = mesh(new THREE.CircleGeometry(w * 0.55, 16), m.waterFoam, x, top - drop + 0.06, z + 0.6, g);
    foam.rotation.x = -Math.PI / 2;
    foam.scale.y = 0.45;
    foam.castShadow = false;
    anim.rings.push({ mesh: foam, phase: i * 1.3 });
    animated.add(foam);
  });

  // --- the two curved wings with the double staircases up to the terrace
  for (const sx of [-1, 1]) {
    const wg = new THREE.Group();
    wg.position.set(sx * 34.6, 0, 46);
    // lower arcade block
    mesh(uvBox(12.6, 4.2, 42), m.stone, 0, 2.1, 0, wg);
    for (let i = 0; i < 7; i++) {
      const az = -18 + i * 6;
      const arch = mesh(new THREE.CircleGeometry(1.5, 16, 0, Math.PI), m.rockDark, -sx * 6.32, 1.6, az, wg);
      arch.rotation.y = -sx * Math.PI * 0.5;
      mesh(new THREE.PlaneGeometry(3, 1.6), m.rockDark, -sx * 6.32 - sx * 0.001, 0.8, az, wg).rotation.y = -sx * Math.PI * 0.5;
    }
    // flight of steps rising north to the upper terrace (y 4.2 -> 9.2)
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const top = 4.2 + ((i + 1) / steps) * 5;
      const z0 = 21 - (i * 42) / steps;
      mesh(uvBox(6.6, top - 4.2 + 0.01, 42 / steps), m.stoneLight, -sx * 1.8, 4.2 + (top - 4.2) / 2, z0 - 42 / steps / 2, wg);
    }
    // balustrades along the ramp and urns on the newels
    for (const bx of [-5.4, 1.8]) {
      const rail = mesh(new THREE.BoxGeometry(0.35, 0.25, 43), m.stone, -sx * bx, 6.8 + 0.9, 0, wg);
      rail.rotation.x = Math.atan2(5, 42);
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        const z = 21 - t * 42;
        mesh(new THREE.BoxGeometry(0.5, 1.2, 0.5), m.stone, -sx * bx, 4.2 + t * 5 + 0.6, z, wg);
        mesh(new THREE.CylinderGeometry(0.28, 0.18, 0.6, 8), m.stoneLight, -sx * bx, 4.2 + t * 5 + 1.5, z, wg);
      }
    }
    // terrace pavilion at the top of the stairs with a statue
    mesh(uvBox(12.6, 9.2, 8), m.stone, 0, 4.6, -24, wg);
    mesh(uvBox(13.2, 0.5, 8.6), m.stoneLight, 0, 9.45, -24, wg);
    const st = createStatueOnPedestal(1.2, 2.4, m.stone, m.stoneLight);
    st.position.set(0, 9.7, -24);
    wg.add(st);
    g.add(wg);
    physics.addStaticBox(CASCADA.x + sx * 34.6, 3, CASCADA.z + 46, 6.4, 3, 21.2);
    physics.addStaticBox(CASCADA.x + sx * 34.6, 4.6, CASCADA.z + 22, 6.4, 4.6, 4.1);
  }
  // terrace balustrade linking the wings behind the upper pool
  for (const sx of [-1, 1]) {
    mesh(uvBox(17, 9, 6), m.stone, sx * 19.5, 4.5, 15, g);
    // rusticated niches with statues on the terrace front
    for (let i = 0; i < 3; i++) {
      const nx0 = sx * (13.8 + i * 5.2);
      const niche = mesh(new THREE.CircleGeometry(1.25, 16, 0, Math.PI), m.rockDark, nx0, 5.2, 18.02, g);
      niche.castShadow = false;
      mesh(new THREE.PlaneGeometry(2.5, 3.6), m.rockDark, nx0, 3.4, 18.02, g);
      const st = createStatueOnPedestal(0.6, 2.0, m.stone, m.stoneLight);
      st.position.set(nx0, 1.4, 18.3);
      g.add(st);
      mesh(uvBox(4.6, 0.35, 0.4), m.stoneLight, nx0, 7.4, 18.1, g);
    }
    mesh(uvBox(17.4, 0.4, 6.4), m.stoneLight, sx * 19.5, 9.2, 15, g);
    for (let i = 0; i < 9; i++) mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.8, 6), m.stoneLight, sx * (11.5 + i * 2), 9.8, 17.8, g);
    mesh(new THREE.BoxGeometry(17, 0.22, 0.4), m.stoneLight, sx * 19.5, 10.3, 17.8, g);
    physics.addStaticBox(CASCADA.x + sx * 19.5, 4.5, CASCADA.z + 15, 8.5, 4.5, 3);
  }

  // griffins spouting into the basin
  for (const sx of [-1, 1]) {
    const gr = createGriffin(m);
    gr.position.set(sx * 12, 0, 64);
    gr.rotation.y = Math.PI + sx * 0.35;
    g.add(gr);
    const jet = mesh(new THREE.CylinderGeometry(0.06, 0.13, 2.2, 6), m.waterJet, sx * 11.85, 1.95, 66, g);
    jet.rotation.set(-1.1, 0, 0);
    jet.castShadow = false;
    anim.plumes.push({ mesh: jet, baseY: 1.95, baseScaleY: 1, phase: sx * 1.7, amp: 0.06 });
    animated.add(jet);
    physics.addStaticBox(CASCADA.x + sx * 12, 1, CASCADA.z + 64, 0.8, 1, 1.2);
  }

  castReceive(g);
  for (const o of animated) if (o instanceof THREE.Mesh && o.material !== m.waterFoam) o.castShadow = false;
  physics.addStaticBox(CASCADA.x, ch / 2 + 1, CASCADA.z + czC, cw / 2, ch / 2 + 1, cd / 2);
  physics.addStaticBox(CASCADA.x, 2.5, CASCADA.z + 15, 7.5, 2.5, 4.5);
  return g;
}

/* ================================================================ 3. Eixample facades: iron balconies & xamfrà miradors */

function buildEixampleFacades(m: BcnMaterials, play: { minX: number; maxX: number; minZ: number; maxZ: number }): THREE.Group {
  const g = new THREE.Group();
  g.name = 'EixampleBalconies';
  const slabs: THREE.Matrix4[] = [];
  const rails: THREE.Matrix4[] = [];
  const sides: THREE.Matrix4[] = [];
  const miradors: THREE.Matrix4[] = [];
  const mFrames: THREE.Matrix4[] = [];
  const cornices: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tmpP = new THREE.Vector3();
  const tmpS = new THREE.Vector3();
  const put = (list: THREE.Matrix4[], x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number) => {
    q.setFromAxisAngle(up, yaw);
    list.push(new THREE.Matrix4().compose(tmpP.set(x, y, z), q, tmpS.set(sx, sy, sz)));
  };
  const F = EIXAMPLE_FACADES;
  for (let i = 0; i < F.length; i += 7) {
    const x1 = F[i];
    const z1 = F[i + 1];
    const x2 = F[i + 2];
    const z2 = F[i + 3];
    const h = F[i + 4];
    const chamfer = F[i + 5] === 1;
    const style = F[i + 6];
    const mx = (x1 + x2) / 2;
    const mz = (z1 + z2) / 2;
    if (mx < play.minX - 40 || mx > play.maxX + 40 || mz < play.minZ - 40 || mz > play.maxZ + 40) continue;
    const len = Math.hypot(x2 - x1, z2 - z1);
    const ex = (x2 - x1) / len;
    const ez = (z2 - z1) / len;
    const nx = ez; // outward normal
    const nz = -ex;
    // local +Z of the instance faces outward: yaw = atan2(nx, nz)
    const yaw = Math.atan2(nx, nz);
    const floorH = 3.25;
    const y0 = 5.2; // ground floor + entresol
    const top = h - 2.4;
    if (top < y0 + 1) continue;
    // crowning cornice
    put(cornices, mx + nx * 0.25, h - 0.6, mz + nz * 0.25, yaw, len, 0.45, 0.5);
    if (chamfer && len > 9) {
      // glazed tribune (mirador) over two floors in the middle of the xamfrà
      put(miradors, mx + nx * 0.55, y0 + floorH, mz + nz * 0.55, yaw, Math.min(5.2, len * 0.4), floorH * 2 - 0.3, 1.1);
      put(mFrames, mx + nx * 0.55, y0 + floorH * 2, mz + nz * 0.55, yaw, Math.min(5.6, len * 0.4 + 0.4), 0.3, 1.35);
    }
    const bays = Math.max(1, Math.floor(len / 3.6));
    const bayW = len / bays;
    let floor = 0;
    for (let y = y0; y < top; y += floorH, floor++) {
      // principal floor (planta noble): one continuous balcony along the whole facade on styles 0/1
      if (floor === 0 && style < 2 && !chamfer) {
        const w = len - 1.2;
        put(slabs, mx + nx * 0.45, y - 0.06, mz + nz * 0.45, yaw, w, 1, 1);
        put(rails, mx + nx * 0.86, y + 0.45, mz + nz * 0.86, yaw, w, 1, 1);
        continue;
      }
      for (let b = 0; b < bays; b++) {
        const t = (b + 0.5) * bayW;
        const bx = x1 + ex * t;
        const bz = z1 + ez * t;
        if (chamfer && Math.abs(t - len / 2) < 3.2 && floor < 2) continue;
        const w = style === 3 ? 1.3 : 1.7;
        put(slabs, bx + nx * 0.45, y - 0.06, bz + nz * 0.45, yaw, w, 1, 1);
        put(rails, bx + nx * 0.86, y + 0.45, bz + nz * 0.86, yaw, w, 1, 1);
        for (const s of [-1, 1]) put(sides, bx + nx * 0.45 + ex * s * (w / 2 - 0.02), y + 0.45, bz + nz * 0.45 + ez * s * (w / 2 - 0.02), yaw, 1, 1, 1);
      }
    }
  }
  const make = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], shadow: boolean) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((mm, k) => im.setMatrixAt(k, mm));
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = shadow;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    g.add(im);
  };
  make(new THREE.BoxGeometry(1, 0.14, 0.9), m.slab, slabs, true);
  // railing: textured plane with unit width; UV repeat proportional to the scaled width via one tile per metre
  const railGeo = new THREE.PlaneGeometry(1, 0.95);
  make(railGeo, m.railing, rails, false);
  make(new THREE.PlaneGeometry(0.82, 0.95).rotateY(Math.PI / 2), m.railing, sides, false);
  make(new THREE.BoxGeometry(1, 1, 1), m.glass, miradors, true);
  make(new THREE.BoxGeometry(1, 1, 1), m.frame, mFrames, true);
  make(new THREE.BoxGeometry(1, 1, 1), m.stoneLight, cornices, false);
  return g;
}

/* ================================================================ 4. Street details: Metro, trencadís benches */

function buildStreetDetails(m: BcnMaterials, opts: MunichLandmarksOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'BarcelonaStreetDetails';
  const silver = new THREE.MeshStandardMaterial({ color: '#b7bec4', roughness: 0.38, metalness: 0.72 });

  // TMB Metro: white "M" on the red rhombus, on a slim post at the station entrances
  const mTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(s / 2, 2);
      ctx.lineTo(s - 2, s / 2);
      ctx.lineTo(s / 2, s - 2);
      ctx.lineTo(2, s / 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#d5102c';
      ctx.beginPath();
      ctx.moveTo(s / 2, 14);
      ctx.lineTo(s - 14, s / 2);
      ctx.lineTo(s / 2, s - 14);
      ctx.lineTo(14, s / 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 120px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('M', s / 2, s / 2 + 6);
    },
    false
  );
  const mMat = new THREE.MeshStandardMaterial({ map: mTex, transparent: true, alphaTest: 0.5, emissive: '#ff3040', emissiveMap: mTex, emissiveIntensity: 0.28, roughness: 0.35, side: THREE.DoubleSide });
  const rTex = canvasTexture(
    128,
    (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e2001a';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 76px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('R', s / 2, s / 2 + 4);
    },
    false
  );
  const rMat = new THREE.MeshStandardMaterial({ map: rTex, transparent: true, alphaTest: 0.5, roughness: 0.35, side: THREE.DoubleSide });
  const stations: Array<{ x: number; z: number; name: string; line: string; rodalies: boolean }> = [
    { x: -40, z: -78, name: 'Arc de Triomf', line: 'L1', rodalies: true },
    { x: -76, z: -36, name: 'Arc de Triomf', line: 'L1', rodalies: true },
    { x: -452, z: -410, name: 'Tetuan', line: 'L2', rodalies: false },
    { x: -132, z: -162, name: 'Arc de Triomf', line: 'L1', rodalies: true },
  ];
  for (const st of stations) {
    const pos = findSafeSpot(st.x, st.z, 0.75, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const [sx, sz] = pos;
    const sign = new THREE.Group();
    sign.position.set(sx, 0, sz);
    mesh(new THREE.CylinderGeometry(0.06, 0.075, 3.9, 10), silver, 0, 1.95, 0, sign);
    const diamond = mesh(new THREE.PlaneGeometry(1.05, 1.05), mMat, 0, 4.3, 0, sign);
    diamond.rotation.y = Math.PI / 4;
    const d2 = mesh(new THREE.PlaneGeometry(1.05, 1.05), mMat, 0, 4.3, 0, sign);
    d2.rotation.y = -Math.PI / 4;
    if (st.rodalies) {
      const r1 = mesh(new THREE.CircleGeometry(0.3, 20), rMat, 0, 3.45, 0, sign);
      r1.rotation.y = Math.PI / 4;
    }
    const plateTex = canvasTexture(
      256,
      (ctx, s) => {
        ctx.fillStyle = '#d5102c';
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 34px Inter, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${st.line} · ${st.name}`, s / 2, s / 2);
      },
      false
    );
    const plate = mesh(new THREE.BoxGeometry(1.4, 0.26, 0.06), new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 }), 0, 3.05, 0, sign);
    plate.rotation.y = Math.PI / 4;
    castReceive(sign);
    g.add(sign);
    opts.physics.addStaticCylinder(sx, 1.5, sz, 1.5, 0.16);
  }

  // serpentine trencadís benches and planters along the Lluís Companys promenade
  for (let t = 46, k = 0; t <= 300; t += 34, k++) {
    for (const side of [-1, 1]) {
      const tx = t * 0.7071 + side * 7.2 * 0.7071;
      const tz = t * 0.7071 - side * 7.2 * 0.7071;
      const pos = findSafeSpot(tx, tz, 1.6, opts.isFree, opts.onCarriageway);
      if (!pos) continue;
      const bench = new THREE.Group();
      bench.position.set(pos[0], 0, pos[1]);
      bench.rotation.y = -Math.PI / 4 + (k % 2 ? Math.PI : 0) + (side > 0 ? 0 : Math.PI);
      const seat = mesh(new THREE.TorusGeometry(1.7, 0.28, 8, 20, Math.PI * 0.75), m.trencadis, 0, 0.45, 0, bench);
      seat.rotation.x = -Math.PI / 2;
      seat.scale.z = 1.6;
      const back = mesh(new THREE.TorusGeometry(1.95, 0.12, 6, 20, Math.PI * 0.75), m.trencadis, 0, 0.85, 0, bench);
      back.rotation.x = -Math.PI / 2;
      back.scale.z = 4;
      for (const a of [0.15, Math.PI * 0.6]) mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.4, 8), m.trencadis, Math.cos(a) * 1.7, 0.2, -Math.sin(a) * 1.7, bench);
      castReceive(bench);
      g.add(bench);
      opts.physics.addStaticCylinder(pos[0], 0.5, pos[1], 0.5, 1.2);
    }
  }
  return g;
}

/* ================================================================ 5. Skyline: Sagrada Família & Torre Glòries */

function buildSkyline(): { group: THREE.Group; onCamera: (cam: THREE.Vector3) => void } {
  const group = new THREE.Group();
  group.name = 'BarcelonaSkyline';
  const haze = (c: string) => new THREE.MeshBasicMaterial({ color: c, fog: false, transparent: true, opacity: 0.92, depthWrite: false });

  // --- Sagrada Família: nave, 12 apostle bell towers on three facades, 4 evangelists, Mary & Jesus
  const sf = new THREE.Group();
  const stone = haze('#b9a587');
  const stoneDark = haze('#9c8a70');
  const stoneLight = haze('#cbb999');
  const nave = new THREE.Mesh(new THREE.BoxGeometry(45, 45, 90), stoneDark);
  nave.position.y = 22.5;
  sf.add(nave);
  const transept = new THREE.Mesh(new THREE.BoxGeometry(60, 40, 30), stoneDark);
  transept.position.set(0, 20, 0);
  sf.add(transept);
  const apse = new THREE.Mesh(new THREE.CylinderGeometry(22, 22, 40, 14, 1, false, 0, Math.PI), stoneDark);
  apse.position.set(0, 20, -45);
  apse.rotation.y = Math.PI / 2;
  sf.add(apse);
  const tipCols = ['#d24a3a', '#e2b33a', '#3f7fc4', '#f2efe4'];
  const spire = (x: number, z: number, h: number, r: number, mat: THREE.Material, tip: number) => {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.35, r, h, 10), mat);
    s.position.set(x, h / 2, z);
    sf.add(s);
    // perforated upper cone and the trencadís pinnacle (mitre / cross)
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r * 0.45, h * 0.16, 10), stoneLight);
    cone.position.set(x, h + h * 0.08, z);
    sf.add(cone);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(r * 0.32, 8, 6), haze(tipCols[tip % tipCols.length]));
    finial.position.set(x, h * 1.17, z);
    sf.add(finial);
  };
  // apostles: four per facade (Nativity +X, Passion -X, Glory +Z)
  [-9, -3, 3, 9].forEach((o, i) => {
    const hh = Math.abs(o) < 5 ? 98 : 88;
    spire(26, o * 1.2, hh, 4.2, stone, i);
    spire(-26, o * 1.2, hh, 4.2, stone, i + 1);
    spire(o * 1.5, 50, Math.abs(o) < 5 ? 100 : 90, 4.4, stone, i + 2);
  });
  // evangelists around the crossing, Mary over the apse (with its star) and Jesus with the cross
  for (const [x, z] of [[-13, -13], [13, -13], [-13, 13], [13, 13]]) spire(x, z, 118, 6.5, stoneLight, 3);
  spire(0, -30, 120, 7, stoneLight, 3);
  const star = new THREE.Mesh(new THREE.OctahedronGeometry(4.5, 0), new THREE.MeshBasicMaterial({ color: '#fff4c8', fog: false, toneMapped: false }));
  star.position.set(0, 142, -30);
  sf.add(star);
  spire(0, 0, 148, 9, stoneLight, 3);
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(3, 17, 3), haze('#f4f1ea'));
  crossV.position.y = 182;
  sf.add(crossV);
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(13, 3, 3), haze('#f4f1ea'));
  crossH.position.y = 183;
  sf.add(crossH);
  const crossH2 = crossH.clone();
  crossH2.rotation.y = Math.PI / 2;
  sf.add(crossH2);
  // tower cranes of the never-ending works
  const craneMat = haze('#d8b236');
  for (const [x, z, h] of [[30, -30, 150], [-34, 20, 130]] as const) {
    const mast = new THREE.Mesh(new THREE.BoxGeometry(2, h, 2), craneMat);
    mast.position.set(x, h / 2, z);
    sf.add(mast);
    const jib = new THREE.Mesh(new THREE.BoxGeometry(60, 1.6, 1.6), craneMat);
    jib.position.set(x - 14, h, z);
    sf.add(jib);
  }
  // nave axis NW-SE: local +Z (Glory facade) towards the south-east
  sf.rotation.y = Math.PI / 4;
  group.add(sf);

  // --- Torre Glòries (Jean Nouvel): the 144 m bullet in its blue & red glass skin
  const tg = new THREE.Group();
  const skin = new THREE.Mesh(new THREE.CylinderGeometry(19, 20, 110, 24), haze('#5f7fa8'));
  skin.position.y = 55;
  tg.add(skin);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(19.3, 20.3, 30, 24), haze('#a04a4c'));
  band.position.y = 22;
  tg.add(band);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(19, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), haze('#87a6c8'));
  dome.position.y = 110;
  dome.scale.y = 1.8;
  tg.add(dome);
  group.add(tg);

  for (const o of [sf, tg]) {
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
      place(sf, SAGRADA_FAMILIA.x, SAGRADA_FAMILIA.z, 2.2, cam);
      place(tg, TORRE_GLORIES.x, TORRE_GLORIES.z, 1.8, cam);
    },
  };
}

/* ================================================================ main entry */

export function buildBarcelonaLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult {
  const group = new THREE.Group();
  group.name = 'BarcelonaBespokeLandmarks';
  const m = createBarcelonaMaterials(createMaterials());
  const anim: AnimatedWater = {
    plumes: [],
    veils: [],
    rings: [],
    scrollTextures: [
      { tex: m.wfTexOuter, speedY: -1.45, speedX: 0.03 },
      { tex: m.wfTexInner, speedY: -1.1, speedX: -0.02 },
    ],
    particles: [],
  };
  const animated = new Set<THREE.Object3D>();

  group.add(buildArcDeTriomf(m, opts.physics));
  group.add(buildCascada(m, opts.physics, anim, animated));
  const play = { minX: -560, maxX: 700, minZ: -520, maxZ: 440 };
  const facades = buildEixampleFacades(m, play);
  group.add(facades);
  facades.traverse((o) => animated.add(o));
  group.add(buildStreetDetails(m, opts));

  const skyline = buildSkyline();
  group.add(skyline.group);
  animated.add(skyline.group);
  skyline.group.traverse((o) => animated.add(o));

  const landmarks = [
    { n: 'Arc de Triomf', x: ARC_DE_TRIOMF.x, z: ARC_DE_TRIOMF.z },
    { n: 'Passeig de Lluís Companys', x: 120, z: 118 },
    { n: 'Cascada del Parc de la Ciutadella', x: CASCADA.x, z: CASCADA.z + 30 },
    { n: 'Palau de Justícia', x: 158, z: 35 },
    { n: 'Castell dels Tres Dragons', x: 222, z: 330 },
    { n: 'Hivernacle', x: 274, z: 376 },
    { n: 'Parlament de Catalunya', x: 690, z: 327 },
    { n: "Parc de l'Estació del Nord", x: 330, z: -380 },
    { n: 'Plaça de Tetuan', x: -470, z: -460 },
  ];
  const keepClearZones: Array<{ x: number; z: number; r: number }> = [
    { x: ARC_DE_TRIOMF.x, z: ARC_DE_TRIOMF.z, r: 22 },
    { x: CASCADA.x, z: CASCADA.z + 20, r: 36 },
    { x: CASCADA.x - 34.6, z: CASCADA.z + 46, r: 14 },
    { x: CASCADA.x + 34.6, z: CASCADA.z + 46, r: 14 },
  ];
  // the run's straight approach across the junction into the arch
  for (let d = 20; d <= 130; d += 12) keepClearZones.push({ x: ARC_DE_TRIOMF.x - d * 0.7071, z: ARC_DE_TRIOMF.z - d * 0.7071, r: 6 });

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
