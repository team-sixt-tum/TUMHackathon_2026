import { perfOff } from '../../perfFlags';
import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { ParkedCarBatch } from '../../vehicles/ParkedCarBatch';
import { canvasTexture, hash, Ring } from '../munich/geometry';
import {
  animateWater,
  AnimatedWater,
  buildCompactPlazaFountain,
  castReceive,
  createClassicalColumn,
  createInscriptionTexture,
  createMaterials,
  createStatueOnPedestal,
  createWidePlaqueTex,
  findSafeSpot,
  Materials,
  MunichLandmarksOptions,
  MunichLandmarksResult,
} from '../munich/munichLandmarks';

/**
 * Brandenburger Tor: OSM footprint centre & orientation. Local +Z points WEST (back down
 * Straße des 17. Juni, where the Item Drive comes from), local +X runs south along the colonnade.
 * The centre passage is 5.65 m wide between the column faces.
 */
export const BRANDENBURGER_TOR = { x: -0.1, z: 0.3, yaw: -1.4312, depth: 12, archWidth: 5.5, archHeight: 12.6 };

/**
 * OSM ids replaced by bespoke geometry: the Brandenburger Tor with all its building:parts and the
 * Torhäuser, and the Reichstag dome (rebuilt as Foster's walk-in glass cupola).
 */
export const BERLIN_REPLACED_BUILDING_IDS = new Set<number>([
  518071791, 51017869, 206159289, 375247938, 518071762, 518071779, 206001643, 206004656, 206159287, 206159288,
  206159290, 206159292, 206159293, 496376284, 496376285, 1162406970, 1162406971, 1222287190, 1222287191, 1222287219,
  1222287220, 1222295515, 1222295516, 1222295517, 1222295518,
  // Reichstag dome
  120824761,
]);

const REICHSTAG = { x: -108.6, z: -257.0, roofY: 25, westX: -160.6 };
const MEMORIAL = { minX: 16, maxX: 128, minZ: 192, maxZ: 326 };
const EHRENMAL = { x: -428, z: -6 };
const FERNSEHTURM = { x: 2148, z: -503 };
const SIEGESSAEULE = { x: -1870, z: 197 };

/* ================================================================ materials */

function createBerlinMaterials(base: Materials) {
  const sandstone = new THREE.MeshStandardMaterial({ color: '#dccba4', roughness: 0.86, metalness: 0.02 });
  const sandstoneLight = new THREE.MeshStandardMaterial({ color: '#e8dbb9', roughness: 0.8, metalness: 0.02 });
  const sandstoneDark = new THREE.MeshStandardMaterial({ color: '#c2b08a', roughness: 0.9, metalness: 0.02 });
  // Schadow's Quadriga: hammered copper with a pale verdigris patina
  const quadrigaCopper = new THREE.MeshStandardMaterial({ color: '#5f9c86', roughness: 0.42, metalness: 0.45 });
  const quadrigaDark = new THREE.MeshStandardMaterial({ color: '#467d6a', roughness: 0.48, metalness: 0.45 });
  const glass = new THREE.MeshStandardMaterial({
    color: '#cfe6ee',
    roughness: 0.05,
    metalness: 0.55,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const steel = new THREE.MeshStandardMaterial({ color: '#d7dde0', roughness: 0.3, metalness: 0.8 });
  const mirror = new THREE.MeshStandardMaterial({ color: '#e8eef2', roughness: 0.06, metalness: 1.0 });
  const concrete = new THREE.MeshStandardMaterial({ color: '#7f807c', roughness: 0.93, metalness: 0.0 });
  const tankGreen = new THREE.MeshStandardMaterial({ color: '#4c5a3a', roughness: 0.7, metalness: 0.25 });
  const granitePink = new THREE.MeshStandardMaterial({ color: '#8d6f68', roughness: 0.6, metalness: 0.05 });
  return {
    ...base,
    sandstone,
    sandstoneLight,
    sandstoneDark,
    quadrigaCopper,
    quadrigaDark,
    glass,
    steel,
    mirror,
    concrete,
    tankGreen,
    granitePink,
  };
}

type BerlinMaterials = ReturnType<typeof createBerlinMaterials>;

/* ================================================================ shared pieces */

/** Fluted Doric column (base torus, 20 flutes, echinus and square abacus); base at y = 0 */
function createDoricColumn(height: number, radius: number, shaftMat: THREE.Material, capMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const baseH = 0.42;
  const capH = 0.95;
  const shaftH = height - baseH - capH;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(radius * 2.45, 0.22, radius * 2.45), capMat);
  plinth.position.y = 0.11;
  g.add(plinth);
  const torus = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.12, radius * 1.2, baseH - 0.22, 20), capMat);
  torus.position.y = 0.22 + (baseH - 0.22) / 2;
  g.add(torus);

  const shaftGeo = new THREE.CylinderGeometry(radius * 0.86, radius, shaftH, 40, 1, true);
  const pos = shaftGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const a = Math.atan2(z, x);
    // 20 shallow concave flutes
    const k = 1 - 0.045 * Math.max(0, Math.cos(a * 20));
    pos.setX(i, x * k);
    pos.setZ(i, z * k);
  }
  shaftGeo.computeVertexNormals();
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  shaft.position.y = baseH + shaftH / 2;
  g.add(shaft);

  const necking = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.9, radius * 0.86, 0.16, 20), capMat);
  necking.position.y = baseH + shaftH + 0.08;
  g.add(necking);
  const echinus = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.24, radius * 0.9, capH * 0.5, 20), capMat);
  echinus.position.y = baseH + shaftH + 0.16 + capH * 0.25;
  g.add(echinus);
  const abacus = new THREE.Mesh(new THREE.BoxGeometry(radius * 2.6, capH * 0.34, radius * 2.6), capMat);
  abacus.position.y = height - capH * 0.17;
  g.add(abacus);
  return g;
}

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

/** Doric frieze (~32 x 1.35 m): 12 triglyphs and metopes with small relief figures */
function createDoricFriezeTexture(): THREE.CanvasTexture {
  return wideTexture(1536, 64, (ctx, w, h) => {
    ctx.fillStyle = '#e2d3ae';
    ctx.fillRect(0, 0, w, h);
    const n = 12;
    const u = w / n;
    for (let i = 0; i < n; i++) {
      const x0 = i * u;
      // triglyph with its three vertical glyphs
      ctx.fillStyle = '#cdbb92';
      ctx.fillRect(x0, 3, u * 0.33, h - 6);
      ctx.fillStyle = '#9f8c66';
      for (const gx of [0.06, 0.15, 0.24]) ctx.fillRect(x0 + u * gx, 6, u * 0.035, h - 12);
      // metope relief (a stylised centaur fighting a lapith)
      ctx.fillStyle = 'rgba(150, 128, 92, 0.6)';
      const mx = x0 + u * 0.67;
      ctx.beginPath();
      ctx.ellipse(mx + u * 0.05, h * 0.62, u * 0.12, h * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(mx - u * 0.1, h * 0.26, h * 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(mx - u * 0.12, h * 0.3, u * 0.04, h * 0.5);
      ctx.fillRect(mx + u * 0.12, h * 0.35, u * 0.03, h * 0.45);
    }
    ctx.fillStyle = '#b9a67e';
    ctx.fillRect(0, 0, w, 3);
    ctx.fillRect(0, h - 3, w, 3);
  });
}

/** Attic relief "Zug der Friedensgöttin" (~30 x 3.4 m) in pale sandstone tones */
function createAtticReliefTexture(): THREE.CanvasTexture {
  return wideTexture(1536, 172, (ctx, w, h) => {
    ctx.fillStyle = '#dccba4';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#bba982';
    ctx.lineWidth = 8;
    ctx.strokeRect(w * 0.18, 14, w * 0.64, h - 28);
    ctx.fillStyle = '#d2bf96';
    ctx.fillRect(w * 0.18 + 8, 22, w * 0.64 - 16, h - 44);
    // procession of figures towards the goddess of peace in her chariot (centre)
    ctx.fillStyle = 'rgba(148, 126, 88, 0.72)';
    const n = 18;
    for (let i = 0; i < n; i++) {
      const x = w * 0.2 + (i + 0.5) * ((w * 0.6) / n);
      if (Math.abs(x - w / 2) < 70) continue;
      const y = h - 30;
      ctx.beginPath();
      ctx.arc(x, y - 92, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 15, y);
      ctx.lineTo(x - 8, y - 80);
      ctx.lineTo(x + 8, y - 80);
      ctx.lineTo(x + 16, y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.beginPath();
    ctx.ellipse(w / 2, h - 70, 60, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(w / 2 - 36, h - 40, 18, 0, Math.PI * 2);
    ctx.arc(w / 2 + 36, h - 40, 18, 0, Math.PI * 2);
    ctx.fill();
    // plain sandstone side fields with festoons
    ctx.strokeStyle = 'rgba(150, 128, 92, 0.6)';
    ctx.lineWidth = 6;
    for (const fx of [w * 0.06, w * 0.12, w * 0.88, w * 0.94]) {
      ctx.beginPath();
      ctx.arc(fx, h * 0.35, 26, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
  });
}

/** Prancing horse (copper), facing local -Z, hooves at y = 0, ~2.6 m long */
function createQuadrigaHorse(mat: THREE.Material, dark: THREE.Material, rear: number, seed: number): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), mat);
  body.scale.set(0.5, 0.58, 1.25);
  body.position.set(0, 2.05 + rear * 0.15, 0);
  body.rotation.x = -0.18 * rear;
  g.add(body);
  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 10), mat);
  chest.position.set(0, 2.25 + rear * 0.3, -0.95);
  g.add(chest);
  // arched neck and head
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 1.25, 10), mat);
  neck.position.set(0, 2.85 + rear * 0.35, -1.3);
  neck.rotation.x = -0.6;
  g.add(neck);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.38, 0.85), mat);
  head.position.set(0, 3.35 + rear * 0.35, -1.75);
  head.rotation.x = 0.75;
  g.add(head);
  const mane = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 0.35), dark);
  mane.position.set(0, 3.05 + rear * 0.35, -1.12);
  mane.rotation.x = -0.6;
  g.add(mane);
  for (const ex of [-0.1, 0.1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.22, 5), mat);
    ear.position.set(ex, 3.68 + rear * 0.35, -1.5);
    g.add(ear);
  }
  // legs: hind legs planted, front legs lifted in the prancing step
  const legGeo = new THREE.CylinderGeometry(0.09, 0.12, 1.55, 7);
  for (const [lx, lz, front] of [[-0.24, 0.75, 0], [0.24, 0.75, 0], [-0.24, -0.75, 1], [0.24, -0.75, 1]] as const) {
    const leg = new THREE.Mesh(legGeo, mat);
    if (front) {
      const lift = lx < 0 ? 0.9 : 0.35 + 0.25 * seed;
      leg.position.set(lx, 1.55 + lift * 0.25, lz - 0.28 * lift);
      leg.rotation.x = -lift * 0.9;
    } else {
      leg.position.set(lx, 0.78, lz);
      leg.rotation.x = 0.12;
    }
    g.add(leg);
  }
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.1, 6), dark);
  tail.position.set(0, 1.85, 1.35);
  tail.rotation.x = 2.5;
  g.add(tail);
  return g;
}

/** Victoria in her chariot with the staff (oak wreath, Iron Cross and Prussian eagle) */
function createVictoria(mat: THREE.Material, dark: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const fig = createStatueOnPedestal(0.01, 3.1, mat, mat);
  g.add(fig);
  // spread wings
  for (const sx of [-1, 1]) {
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.quadraticCurveTo(0.9, 0.6, 1.5, 1.9);
    wingShape.quadraticCurveTo(0.8, 1.3, 0.2, 1.0);
    wingShape.closePath();
    const wing = new THREE.Mesh(new THREE.ExtrudeGeometry(wingShape, { depth: 0.06, bevelEnabled: false }), dark);
    wing.position.set(sx * 0.2, 2.1, 0.25);
    wing.scale.x = sx;
    wing.rotation.y = sx * 0.35;
    g.add(wing);
  }
  // staff raised in her right hand
  const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 4.2, 6), dark);
  staff.position.set(0.55, 3.1, -0.15);
  g.add(staff);
  const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.07, 6, 16), mat);
  wreath.position.set(0.55, 4.55, -0.15);
  g.add(wreath);
  const crossA = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.13, 0.05), dark);
  crossA.position.set(0.55, 4.55, -0.15);
  g.add(crossA);
  const crossB = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.5, 0.05), dark);
  crossB.position.set(0.55, 4.55, -0.15);
  g.add(crossB);
  const eagleBody = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), mat);
  eagleBody.position.set(0.55, 5.08, -0.15);
  g.add(eagleBody);
  const eagleWings = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.32, 0.04), mat);
  eagleWings.position.set(0.55, 5.18, -0.15);
  g.add(eagleWings);
  return g;
}

/* ================================================================ 1. Brandenburger Tor */

function buildBrandenburgerTor(m: BerlinMaterials, physics: PhysicsWorld): THREE.Group {
  const T = BRANDENBURGER_TOR;
  const g = new THREE.Group();
  g.name = 'BrandenburgerTor';
  g.position.set(T.x, 0, T.z);
  g.rotation.y = T.yaw;

  const colH = 13.2;
  const colR = 0.86;
  const rowZ = 4.65; // front (west, +Z) and back (east, -Z) column rows
  const colXs = [-14.8, -9.25, -3.7, 3.7, 9.25, 14.8];
  const W = 31.6;
  const stylobateH = 0.55;

  // stylobate under the walls only (the five passages stay flush with the street)
  for (const cx of colXs) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.3, stylobateH, rowZ * 2 + 2.3), m.sandstoneDark);
    base.position.set(cx, stylobateH / 2, 0);
    g.add(base);
  }

  // 12 fluted Doric columns
  for (const sz of [-1, 1]) {
    for (const cx of colXs) {
      const col = createDoricColumn(colH, colR, m.sandstone, m.sandstoneLight);
      col.position.set(cx, stylobateH, sz * rowZ);
      g.add(col);
    }
  }

  // transverse walls between the column pairs (they form the five passages), with niches
  const wallH = colH - 0.4;
  for (const cx of colXs) {
    const outer = Math.abs(cx) > 14;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(outer ? 1.9 : 1.55, wallH, rowZ * 2 - 0.6), m.sandstone);
    wall.position.set(cx, stylobateH + wallH / 2, 0);
    g.add(wall);
    // statue niches on both faces of every inner wall (Mars & Minerva on the centre walls)
    for (const side of outer ? [Math.sign(cx)] : [-1, 1]) {
      const niche = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.2, 1.7), m.sandstoneDark);
      niche.position.set(cx + side * ((outer ? 0.95 : 0.78) + 0.04), stylobateH + 3.6, 0);
      g.add(niche);
      if (Math.abs(cx) < 4) {
        const statue = createStatueOnPedestal(0.4, 2.9, m.sandstoneLight, m.sandstoneLight);
        statue.position.set(cx + side * 1.15, stylobateH + 1.5, 0);
        statue.scale.setScalar(0.85);
        statue.rotation.y = side * Math.PI * 0.5;
        g.add(statue);
      }
      // relief panel above the niche
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.5, 3.6), m.sandstoneLight);
      panel.position.set(cx + side * ((outer ? 0.95 : 0.78) + 0.03), stylobateH + 8.9, 0);
      g.add(panel);
    }
  }

  // entablature: architrave, triglyph frieze, cornice
  const eY = stylobateH + colH;
  const architrave = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 1.25, rowZ * 2 + 2.0), m.sandstoneLight);
  architrave.position.y = eY + 0.625;
  g.add(architrave);
  const friezeTex = createDoricFriezeTexture();
  const friezeMat = new THREE.MeshStandardMaterial({ map: friezeTex, roughness: 0.85 });
  const frieze = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 1.35, rowZ * 2 + 1.9), [
    m.sandstone,
    m.sandstone,
    m.sandstone,
    m.sandstone,
    friezeMat,
    friezeMat,
  ]);
  frieze.position.y = eY + 1.25 + 0.675;
  g.add(frieze);
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(W + 1.6, 0.55, rowZ * 2 + 3.0), m.sandstoneLight);
  cornice.position.y = eY + 2.6 + 0.275;
  g.add(cornice);
  const corniceLip = new THREE.Mesh(new THREE.BoxGeometry(W + 1.9, 0.18, rowZ * 2 + 3.3), m.sandstoneDark);
  corniceLip.position.y = eY + 3.24;
  g.add(corniceLip);

  // stepped attic with the relief of the peace procession on both long faces
  const aY = eY + 3.33;
  const atticH = 3.4;
  const relief = createAtticReliefTexture();
  const reliefMat = new THREE.MeshStandardMaterial({ map: relief, roughness: 0.86 });
  const attic = new THREE.Mesh(new THREE.BoxGeometry(W - 1.2, atticH, rowZ * 2 - 0.2), [
    m.sandstone,
    m.sandstone,
    m.sandstone,
    m.sandstone,
    reliefMat,
    reliefMat,
  ]);
  attic.position.y = aY + atticH / 2;
  g.add(attic);
  const atticCap = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.4, rowZ * 2 + 0.4), m.sandstoneLight);
  atticCap.position.y = aY + atticH + 0.2;
  g.add(atticCap);
  // stepped side blocks of the attic
  for (const sx of [-1, 1]) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.2, rowZ * 2 - 1), m.sandstone);
    step.position.set(sx * (W / 2 - 3.2), aY + atticH + 0.4 + 0.6, 0);
    g.add(step);
  }

  // Quadriga pedestal (two stepped tiers) and Schadow's Quadriga driving EAST into the city (local -Z)
  const pY = aY + atticH + 0.4;
  const ped1 = new THREE.Mesh(new THREE.BoxGeometry(12.5, 1.2, 7.6), m.sandstone);
  ped1.position.y = pY + 0.6;
  g.add(ped1);
  const ped2 = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.9, 6.2), m.sandstoneLight);
  ped2.position.y = pY + 1.2 + 0.45;
  g.add(ped2);
  const qY = pY + 2.1;
  const quad = new THREE.Group();
  quad.position.set(0, qY, 0);
  // horses abreast, the outer two turned slightly outwards
  [-2.55, -0.85, 0.85, 2.55].forEach((hx, i) => {
    const horse = createQuadrigaHorse(m.quadrigaCopper, m.quadrigaDark, i === 0 || i === 3 ? 0.6 : 1, (i * 0.37) % 1);
    horse.position.set(hx, 0, -0.9);
    horse.rotation.y = hx * 0.05;
    quad.add(horse);
  });
  const chariot = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.3, 1.5), m.quadrigaCopper);
  chariot.position.set(0, 1.25, 1.55);
  quad.add(chariot);
  const chariotFront = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 1.3, 12, 1, true, -Math.PI / 2, Math.PI), m.quadrigaDark);
  chariotFront.rotation.y = Math.PI;
  chariotFront.position.set(0, 1.25, 0.95);
  quad.add(chariotFront);
  for (const wx of [-1.12, 1.12]) {
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.09, 6, 18), m.quadrigaDark);
    wheel.rotation.y = Math.PI / 2;
    wheel.position.set(wx, 0.75, 1.7);
    quad.add(wheel);
  }
  const victoria = createVictoria(m.quadrigaCopper, m.quadrigaDark);
  victoria.position.set(0, 1.0, 1.55);
  victoria.rotation.y = Math.PI;
  quad.add(victoria);
  g.add(quad);

  // Torhäuser: the two lower guard houses at the north and south ends, reaching east to Pariser Platz.
  // Each shows a Doric temple front (six columns, pediment) towards Platz des 18. März.
  for (const sx of [-1, 1]) {
    const th = new THREE.Group();
    th.position.set(sx * 24.6, 0, -6.5);
    const bw = 15.2; // along the colonnade (local X)
    const bd = 24; // east-west (local Z)
    const hh = 8.4;
    const porch = 3.2;
    // cella: rusticated base, plain wall, blind windows
    const body = new THREE.Mesh(new THREE.BoxGeometry(bw - 0.8, hh, bd - porch), m.sandstone);
    body.position.set(0, hh / 2, -porch / 2);
    th.add(body);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(bw - 0.4, 1.1, bd - porch + 0.4), m.sandstoneDark);
    plinth.position.set(0, 0.55, -porch / 2);
    th.add(plinth);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.6, 1.3), m.sandstoneDark);
        win.position.set(side * ((bw - 0.8) / 2 + 0.03), 4.6, -porch / 2 - (bd - porch) / 2 + 3 + i * ((bd - porch - 6) / 3));
        th.add(win);
      }
    }
    // west portico: six fluted Doric columns
    for (let i = 0; i < 6; i++) {
      const cx = -bw / 2 + 1.1 + i * ((bw - 2.2) / 5);
      const c = createDoricColumn(hh - 0.1, 0.5, m.sandstone, m.sandstoneLight);
      c.position.set(cx, 0, bd / 2 - 0.8);
      th.add(c);
    }
    const porchFloor = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.35, porch + 0.4), m.sandstoneDark);
    porchFloor.position.set(0, 0.175, bd / 2 - porch / 2);
    th.add(porchFloor);
    const ent = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.4, 1.2, bd + 0.4), m.sandstoneLight);
    ent.position.y = hh + 0.6;
    th.add(ent);
    const triglyphs = new THREE.Mesh(new THREE.PlaneGeometry(bw + 0.3, 0.9), new THREE.MeshStandardMaterial({ map: createDoricFriezeTexture(), roughness: 0.85 }));
    triglyphs.position.set(0, hh + 0.6, bd / 2 + 0.21);
    th.add(triglyphs);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.9, 0.38, bd + 0.9), m.sandstoneDark);
    cap.position.y = hh + 1.39;
    th.add(cap);
    // pediments on the west and east fronts, low hipped roof between them
    const tri = new THREE.Shape();
    tri.moveTo(-bw / 2 - 0.45, 0);
    tri.lineTo(bw / 2 + 0.45, 0);
    tri.lineTo(0, 2.1);
    tri.closePath();
    const pedGeo = new THREE.ExtrudeGeometry(tri, { depth: bd + 0.9, bevelEnabled: false });
    pedGeo.translate(0, 0, -(bd + 0.9) / 2);
    const roof = new THREE.Mesh(pedGeo, m.sandstoneLight);
    roof.position.y = hh + 1.58;
    th.add(roof);
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, bd + 1.0), m.sandstoneDark);
    ridge.position.y = hh + 1.58 + 2.1;
    th.add(ridge);
    // acroterion urns on the pediment corners
    for (const ux of [-bw / 2, 0, bw / 2]) {
      const urn = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.2, 0.8, 10), m.sandstoneLight);
      urn.position.set(ux, hh + 1.58 + (ux === 0 ? 2.5 : 0.4), bd / 2 + 0.2);
      th.add(urn);
    }
    g.add(th);
  }

  castReceive(g);

  // physics: the six walls (passages stay open) and the two Torhäuser
  const rx = Math.cos(T.yaw);
  const rz = -Math.sin(T.yaw);
  const fx = Math.sin(T.yaw);
  const fz = Math.cos(T.yaw);
  for (const cx of colXs) {
    const half = Math.abs(cx) > 14 ? 1.15 : 0.98;
    physics.addStaticBox(T.x + rx * cx, 6, T.z + rz * cx, half, 6, rowZ + 0.95, 0.5, 0.05, T.yaw);
  }
  for (const sx of [-1, 1]) {
    const lx = sx * 24.6;
    const lz = -6.5;
    physics.addStaticBox(T.x + rx * lx + fx * lz, 4.5, T.z + rz * lx + fz * lz, 7.7, 4.5, 12.5, 0.5, 0.05, T.yaw);
  }
  return g;
}

/* ================================================================ 2. Reichstag: glass dome & west portico */

function buildReichstag(m: BerlinMaterials, physics: PhysicsWorld, animated: Set<THREE.Object3D>): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Reichstag';

  // --- Foster's walk-in glass cupola
  const dome = new THREE.Group();
  dome.position.set(REICHSTAG.x, REICHSTAG.roofY, REICHSTAG.z);
  const R = 19.5;
  const H = 23.5;
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.6, R + 0.9, 1.6, 48), m.steel);
  drum.position.y = 0.8;
  dome.add(drum);
  // glass skin: a raised half-ellipsoid
  const prof: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const a = t * (Math.PI / 2) * 0.93;
    prof.push(new THREE.Vector2(Math.cos(a) * R, 1.6 + Math.sin(a) * (H - 1.6)));
  }
  const skin = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), m.glass);
  skin.renderOrder = 2;
  dome.add(skin);
  // 24 steel ribs and 17 horizontal rings
  const ribCurvePts = prof.map((p) => new THREE.Vector3(p.x, p.y, 0));
  const ribGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribCurvePts), 24, 0.16, 5, false);
  for (let i = 0; i < 24; i++) {
    const rib = new THREE.Mesh(ribGeo, m.steel);
    rib.rotation.y = (i / 24) * Math.PI * 2;
    dome.add(rib);
  }
  for (let i = 1; i <= 16; i++) {
    const p = prof[i];
    const ring = new THREE.Mesh(new THREE.TorusGeometry(p.x, 0.08, 4, 48), m.steel);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = p.y;
    dome.add(ring);
  }
  // open oculus at the top
  const oculus = new THREE.Mesh(new THREE.TorusGeometry(prof[16].x, 0.35, 6, 32), m.steel);
  oculus.rotation.x = Math.PI / 2;
  oculus.position.y = prof[16].y;
  dome.add(oculus);
  // mirrored light cone (narrow at the plenary hall, wide under the oculus)
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 1.2, H - 4, 30, 1, true), m.mirror);
  cone.position.y = (H - 4) / 2 + 1.4;
  dome.add(cone);
  // the two counter-rotating visitor ramps
  for (const phase of [0, Math.PI]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 90; i++) {
      const t = i / 90;
      const a = phase + t * Math.PI * 3.1;
      const y = 2.2 + t * (H - 5.5);
      const rr = Math.sqrt(Math.max(1, 1 - ((y - 1.6) / (H - 1.6)) ** 2)) * (R - 1.6);
      pts.push(new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr));
    }
    const ramp = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 160, 0.55, 4, false), m.steel);
    ramp.scale.y = 0.35;
    ramp.position.y = 0;
    dome.add(ramp);
  }
  g.add(dome);

  // --- West portico "DEM DEUTSCHEN VOLKE"
  const portico = new THREE.Group();
  const px = REICHSTAG.westX;
  const pz = REICHSTAG.z;
  portico.position.set(px, 0, pz);
  const colH = 17.5;
  const depth = 7.5;
  const zs = [-13.2, -7.9, -2.65, 2.65, 7.9, 13.2];
  const podiumH = 3.2;
  const podium = new THREE.Mesh(new THREE.BoxGeometry(depth + 1.2, podiumH, 32), m.sandstoneDark);
  podium.position.set(-(depth + 1.2) / 2, podiumH / 2, 0);
  portico.add(podium);
  // broad open staircase up to the portico
  for (let i = 0; i < 8; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.0, podiumH * ((i + 1) / 8), 22), m.granite);
    step.position.set(-(depth + 1.2) - 7.5 + i + 0.5, (podiumH * ((i + 1) / 8)) / 2, 0);
    portico.add(step);
  }
  for (const cz of zs) {
    const col = createClassicalColumn(colH, 0.95, m.sandstone, m.sandstoneLight);
    col.position.set(-depth + 0.6, podiumH, cz);
    portico.add(col);
  }
  for (const cz of [-13.2, 13.2]) {
    const anta = new THREE.Mesh(new THREE.BoxGeometry(2.2, colH, 2.4), m.sandstone);
    anta.position.set(-1.1, podiumH + colH / 2, cz + Math.sign(cz) * 1.6);
    portico.add(anta);
  }
  const eY = podiumH + colH;
  const architrave = new THREE.Mesh(new THREE.BoxGeometry(depth + 1.0, 1.3, 32), m.sandstoneLight);
  architrave.position.set(-(depth + 1.0) / 2 + 0.4, eY + 0.65, 0);
  portico.add(architrave);
  const inscription = createWidePlaqueTex('DEM DEUTSCHEN VOLKE', '#d8c7a0', '#5e4f36', '#c2b08a');
  const insMat = new THREE.MeshStandardMaterial({ map: inscription, roughness: 0.85 });
  const frieze = new THREE.Mesh(new THREE.BoxGeometry(depth + 0.9, 2.0, 31.6), m.sandstone);
  frieze.position.set(-(depth + 0.9) / 2 + 0.4, eY + 1.3 + 1.0, 0);
  portico.add(frieze);
  const insPlane = new THREE.Mesh(new THREE.PlaneGeometry(15.2, 1.9), insMat);
  insPlane.rotation.y = -Math.PI / 2;
  insPlane.position.set(-depth - 0.12, eY + 2.3, 0);
  portico.add(insPlane);
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(depth + 1.8, 0.6, 33), m.sandstoneLight);
  cornice.position.set(-(depth + 1.8) / 2 + 0.5, eY + 3.6, 0);
  portico.add(cornice);
  // triangular pediment with tympanum
  const tri = new THREE.Shape();
  tri.moveTo(-16.4, 0);
  tri.lineTo(16.4, 0);
  tri.lineTo(0, 5.6);
  tri.closePath();
  const pediment = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: depth + 1.2, bevelEnabled: false }), m.sandstone);
  pediment.rotation.y = Math.PI / 2;
  pediment.position.set(-(depth + 1.2) + 0.4, eY + 3.9, 0);
  portico.add(pediment);
  g.add(portico);

  // German flags on the four corner towers and the big one in front of the west front
  const flagTex = canvasTexture(
    128,
    (ctx, s) => {
      ctx.fillStyle = '#111111';
      ctx.fillRect(0, 0, s, s / 3);
      ctx.fillStyle = '#dd0000';
      ctx.fillRect(0, s / 3, s, s / 3);
      ctx.fillStyle = '#ffce00';
      ctx.fillRect(0, (2 * s) / 3, s, s / 3);
    },
    false
  );
  const flagMat = new THREE.MeshStandardMaterial({ map: flagTex, roughness: 0.8, side: THREE.DoubleSide });
  const poleMat = new THREE.MeshStandardMaterial({ color: '#e6e8ea', roughness: 0.35, metalness: 0.6 });
  const addFlag = (x: number, y: number, z: number, pole: number, w: number, h: number) => {
    const f = new THREE.Group();
    f.position.set(x, y, z);
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, pole, 6), poleMat);
    p.position.y = pole / 2;
    f.add(p);
    const geo = new THREE.PlaneGeometry(w, h, 1, 1);
    geo.translate(w / 2, 0, 0);
    const flag = new THREE.Mesh(geo, flagMat);
    flag.position.set(0.08, pole - h / 2 - 0.2, 0);
    flag.rotation.y = 0.4;
    f.add(flag);
    g.add(f);
  };
  for (const [tx, tz] of [[-143.8, -201.6], [-142.9, -314.9], [-72.8, -314.6], [-73.4, -200.9]] as const) {
    addFlag(tx, 42, tz, 7, 3.6, 2.2);
  }
  addFlag(-214, 0, -257, 22, 9, 5.4);
  physics.addStaticCylinder(-214, 3, -257, 3, 0.2);

  castReceive(g);
  skin.castShadow = false;
  // the glass stays its own (transparent) mesh: never merged with the steel
  animated.add(skin);

  // physics: portico podium + stairs + columns
  physics.addStaticBox(px - (depth + 1.2) / 2, podiumH / 2, pz, (depth + 1.2) / 2, podiumH / 2, 16, 0.7, 0.05);
  physics.addStaticBox(px - (depth + 1.2) - 3.75, podiumH / 4, pz, 3.75, podiumH / 4, 11, 0.7, 0.05);
  return g;
}

/* ================================================================ 3. Denkmal für die ermordeten Juden Europas */

function buildHolocaustMemorial(m: BerlinMaterials, physics: PhysicsWorld, opts: MunichLandmarksOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'DenkmalErmordetenJuden';
  const pitchX = 1.9; // 0.95 m stelae + 0.95 m aisles (east-west)
  const pitchZ = 3.33; // 2.38 m long stelae + 0.95 m aisles (north-south)
  const nx = Math.floor((MEMORIAL.maxX - MEMORIAL.minX) / pitchX);
  const nz = Math.floor((MEMORIAL.maxZ - MEMORIAL.minZ) / pitchZ);
  const cx = (MEMORIAL.minX + MEMORIAL.maxX) / 2;
  const cz = (MEMORIAL.minZ + MEMORIAL.maxZ) / 2;
  const clearOfStreets = (x: number, z: number) => {
    if (!opts.isFree(x, z, 1.4)) return false;
    for (const [ox, oz] of [[0, 0], [2.6, 0], [-2.6, 0], [0, 3.2], [0, -3.2]] as const) {
      if (opts.onCarriageway(x + ox, z + oz)) return false;
    }
    return true;
  };
  const spots: Array<{ x: number; z: number; h: number }> = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = MEMORIAL.minX + (i + 0.5) * pitchX;
      const z = MEMORIAL.minZ + (j + 0.5) * pitchZ;
      if (!clearOfStreets(x, z)) continue;
      // the field rises in waves from ground-level slabs at the edges to 4.7 m in the middle
      const ex = Math.min(i, nx - 1 - i) / (nx / 2);
      const ez = Math.min(j, nz - 1 - j) / (nz / 2);
      const e = Math.min(1, Math.min(ex, ez) * 2.1);
      const wave = 0.75 + 0.25 * Math.sin(x * 0.16 + z * 0.07) * Math.cos(z * 0.11 - x * 0.05);
      const h = Math.max(0.2, 0.2 + 4.5 * e * e * (3 - 2 * e) * wave + (hash(i * 131 + j) - 0.5) * 0.35);
      spots.push({ x, z, h });
    }
  }
  const geo = new THREE.BoxGeometry(0.95, 1, 2.38);
  geo.translate(0, 0.5, 0);
  const inst = new THREE.InstancedMesh(geo, m.concrete, spots.length);
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const col = new THREE.Color();
  const verts: number[] = [];
  const idx: number[] = [];
  spots.forEach((s, k) => {
    // the stelae lean by up to 2 degrees
    q.setFromEuler(new THREE.Euler((hash(k * 7 + 1) - 0.5) * 0.035, 0, (hash(k * 11 + 3) - 0.5) * 0.035));
    mtx.compose(new THREE.Vector3(s.x, 0, s.z), q, new THREE.Vector3(1, s.h, 1));
    inst.setMatrixAt(k, mtx);
    col.setRGB(0.92 + hash(k * 5) * 0.12, 0.92 + hash(k * 5) * 0.12, 0.9 + hash(k * 5) * 0.12);
    inst.setColorAt(k, col);
    if (s.h > 0.45) {
      // one trimesh for every stele that can be hit (walls of the narrow aisles)
      const b = verts.length / 3;
      const hx = 0.475;
      const hz = 1.19;
      const top = Math.min(s.h, 3);
      for (const [vx, vz] of [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]] as const) {
        verts.push(s.x + vx, -0.5, s.z + vz, s.x + vx, top, s.z + vz);
      }
      for (let f = 0; f < 4; f++) {
        const a = b + f * 2;
        const c = b + ((f + 1) % 4) * 2;
        idx.push(a, c, c + 1, a, c + 1, a + 1);
      }
      idx.push(b + 1, b + 3, b + 5, b + 1, b + 5, b + 7);
    }
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.castShadow = true;
  inst.receiveShadow = true;
  inst.computeBoundingSphere();
  g.add(inst);
  if (idx.length) physics.addStaticTrimesh(new Float32Array(verts), new Uint32Array(idx));
  void cx;
  void cz;
  return g;
}

/* ================================================================ 4. Sowjetisches Ehrenmal Tiergarten */

function buildSowjetischesEhrenmal(m: BerlinMaterials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'SowjetischesEhrenmal';
  g.position.set(EHRENMAL.x, 0, EHRENMAL.z);
  // curved granite stoa opening south towards Straße des 17. Juni
  const R = 20;
  const pillarH = 6.2;
  const terrace = new THREE.Mesh(new THREE.CylinderGeometry(R + 3, R + 3.4, 0.6, 40, 1, false, Math.PI * 0.5, Math.PI), m.granite);
  terrace.position.y = 0.3;
  terrace.scale.z = 0.62;
  g.add(terrace);
  const pillars: Array<[number, number]> = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI * (0.12 + (i / 7) * 0.76);
    pillars.push([Math.cos(a) * R, -Math.sin(a) * R * 0.55]);
  }
  for (const [px, pz] of pillars) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.8, pillarH, 1.8), m.granitePink);
    p.position.set(px, 0.6 + pillarH / 2, pz);
    p.rotation.y = Math.atan2(px, pz);
    g.add(p);
    physics.addStaticBox(EHRENMAL.x + px, 3.4, EHRENMAL.z + pz, 0.95, 3.4, 0.95, 0.5, 0.05);
  }
  // continuous architrave on top of the arc
  for (let i = 0; i < pillars.length - 1; i++) {
    const [ax, az] = pillars[i];
    const [bx, bz] = pillars[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(len + 1.8, 1.1, 2.1), m.granite);
    beam.position.set((ax + bx) / 2, 0.6 + pillarH + 0.55, (az + bz) / 2);
    beam.rotation.y = Math.atan2(bx - ax, bz - az) + Math.PI / 2;
    g.add(beam);
  }
  // central pylon with the bronze soldier
  const pylon = new THREE.Mesh(new THREE.BoxGeometry(4.2, 13, 3.4), m.granitePink);
  pylon.position.set(0, 0.6 + 6.5, -R * 0.55 - 0.4);
  g.add(pylon);
  const pylonCap = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.6, 4.0), m.granite);
  pylonCap.position.set(0, 0.6 + 13.3, -R * 0.55 - 0.4);
  g.add(pylonCap);
  const soldier = createStatueOnPedestal(0.3, 7.4, m.bronze, m.bronze);
  soldier.position.set(0, 0.6 + 13.6, -R * 0.55 - 0.4);
  soldier.scale.set(2.3, 1, 2.3);
  g.add(soldier);
  // greatcoat flaring out at the hem and the rifle over the shoulder
  const coat = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.05, 3.6, 10), m.bronze);
  coat.position.set(0, 0.6 + 13.9 + 1.8, -R * 0.55 - 0.4);
  g.add(coat);
  const rifle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.8, 6), m.darkIron);
  rifle.position.set(-0.75, 0.6 + 13.9 + 5.0, -R * 0.55 - 0.6);
  rifle.rotation.z = 0.35;
  g.add(rifle);
  physics.addStaticBox(EHRENMAL.x, 7, EHRENMAL.z - R * 0.55 - 0.4, 2.2, 7, 1.8, 0.5, 0.05);
  // inscription band on the pylon
  const plaque = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 3.6),
    new THREE.MeshStandardMaterial({ map: createInscriptionTexture(['ВЕЧНАЯ СЛАВА', 'ГЕРОЯМ', '1941 – 1945'], '#a58a80'), roughness: 0.6 })
  );
  plaque.position.set(0, 4.2, -R * 0.55 - 0.4 + 1.72);
  g.add(plaque);

  // two T-34 tanks on granite plinths flanking the forecourt
  for (const sx of [-1, 1]) {
    const tank = new THREE.Group();
    tank.position.set(sx * 17, 0, 14);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.6, 7.8), m.granite);
    plinth.position.y = 0.8;
    tank.add(plinth);
    const hull = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.1, 5.9), m.tankGreen);
    hull.position.y = 1.6 + 1.05;
    tank.add(hull);
    const glacis = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.18, 1.6), m.tankGreen);
    glacis.position.set(0, 1.6 + 1.25, 2.85);
    glacis.rotation.x = 0.85;
    tank.add(glacis);
    for (const tx of [-1.55, 1.55]) {
      const track = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.95, 6.1), m.darkIron);
      track.position.set(tx, 1.6 + 0.5, 0);
      tank.add(track);
      for (let w = 0; w < 5; w++) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.6, 10), m.tankGreen);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(tx, 1.6 + 0.45, -2.2 + w * 1.1);
        tank.add(wheel);
      }
    }
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.15, 0.75, 8), m.tankGreen);
    turret.position.set(0, 1.6 + 1.95, 0.6);
    tank.add(turret);
    const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 3.4, 8), m.tankGreen);
    gun.rotation.x = Math.PI / 2;
    gun.position.set(0, 1.6 + 1.98, 2.9);
    tank.add(gun);
    g.add(tank);
    physics.addStaticBox(EHRENMAL.x + sx * 17, 1.6, EHRENMAL.z + 14, 2.1, 1.6, 3.9, 0.5, 0.05);
  }
  castReceive(g);
  return g;
}

/* ================================================================ 5. Buddy Bears */

function createBuddyBear(theme: number): THREE.Group {
  const palettes = [
    ['#e3001b', '#ffffff', '#ffd200'],
    ['#1d5fbf', '#ffd200', '#ffffff'],
    ['#1f9d55', '#ffffff', '#e3001b'],
    ['#ff7a00', '#3a1f6b', '#ffffff'],
    ['#ff5fa8', '#2ef2ff', '#ffffff'],
    ['#ffd200', '#111111', '#e3001b'],
  ];
  const [a, b, c] = palettes[theme % palettes.length];
  const tex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = a;
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = b;
      for (let i = 0; i < 9; i++) {
        ctx.beginPath();
        ctx.arc(hash(theme * 31 + i) * s, hash(theme * 17 + i * 3) * s, 14 + hash(i * 7 + theme) * 26, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = c;
      ctx.lineWidth = 12;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(0, (i + 0.5) * (s / 4));
        ctx.bezierCurveTo(s * 0.3, (i + 0.1) * (s / 4), s * 0.7, (i + 0.9) * (s / 4), s, (i + 0.5) * (s / 4));
        ctx.stroke();
      }
    },
    true
  );
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.05 });
  const plain = new THREE.MeshStandardMaterial({ color: a, roughness: 0.45 });
  const g = new THREE.Group();
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 1.1), new THREE.MeshStandardMaterial({ color: '#dcdcd8', roughness: 0.8 }));
  plinth.position.y = 0.225;
  g.add(plinth);
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 12), mat);
  body.scale.set(1, 1.45, 0.72);
  body.position.y = 1.35;
  g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.4, 14, 12), mat);
  head.position.y = 2.38;
  g.add(head);
  const snout = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), plain);
  snout.scale.z = 1.3;
  snout.position.set(0, 2.3, 0.36);
  g.add(snout);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), plain);
    ear.position.set(sx * 0.27, 2.7, 0);
    g.add(ear);
    // arms raised in greeting (the Buddy Bear pose)
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.75, 4, 8), mat);
    arm.position.set(sx * 0.68, 2.05, 0);
    arm.rotation.z = -sx * 0.55;
    g.add(arm);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.45, 4, 8), mat);
    leg.position.set(sx * 0.26, 0.72, 0.02);
    g.add(leg);
  }
  castReceive(g);
  return g;
}

/* ================================================================ 6. Berlin street icons */

function buildBerlinStreetIcons(m: BerlinMaterials, opts: MunichLandmarksOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'BerlinStreetIcons';
  const silver = new THREE.MeshStandardMaterial({ color: '#b7bec4', roughness: 0.38, metalness: 0.72 });

  const uTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#115d9e';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 10;
      ctx.strokeRect(10, 10, s - 20, s - 20);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 176px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('U', s / 2, s / 2 + 10);
    },
    false
  );
  const sTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.49, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#008d4f';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 170px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('S', s / 2, s / 2 + 10);
    },
    false
  );
  const uMat = new THREE.MeshStandardMaterial({ map: uTex, emissive: '#1e78d6', emissiveMap: uTex, emissiveIntensity: 0.3, roughness: 0.35 });
  const sMat = new THREE.MeshStandardMaterial({ map: sTex, transparent: true, alphaTest: 0.5, emissive: '#16b36a', emissiveMap: sTex, emissiveIntensity: 0.3, roughness: 0.35, side: THREE.DoubleSide });

  const stations: Array<{ x: number; z: number; name: string; s: boolean }> = [
    { x: 148, z: -46, name: 'Brandenburger Tor', s: true },
    { x: 150, z: 16, name: 'Brandenburger Tor', s: true },
    { x: -86, z: -146, name: 'Bundestag', s: false },
    { x: -40, z: 170, name: 'Brandenburger Tor', s: true },
  ];
  for (const st of stations) {
    const pos = findSafeSpot(st.x, st.z, 0.75, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const [sx, sz] = pos;
    const sign = new THREE.Group();
    sign.position.set(sx, 0, sz);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 4.1, 10), silver);
    pole.position.y = 2.05;
    sign.add(pole);
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.76, 0.76), uMat);
    cube.position.y = 4.35;
    sign.add(cube);
    if (st.s) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), sMat);
      disc.position.set(0, 5.25, 0);
      const disc2 = disc.clone();
      disc2.rotation.y = Math.PI / 2;
      sign.add(disc, disc2);
    }
    const plateTex = canvasTexture(
      256,
      (ctx, s) => {
        ctx.fillStyle = '#115d9e';
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 30px Inter, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(st.name, s / 2, s / 2);
      },
      false
    );
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.24, 0.08), new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 }));
    plate.position.y = 3.62;
    sign.add(plate);
    castReceive(sign);
    g.add(sign);
    opts.physics.addStaticCylinder(sx, 1.5, sz, 1.5, 0.16);
  }

  // BVG bus stops (green H on yellow)
  const hTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#f0d722';
      ctx.fillRect(0, 0, s, s);
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.42, 0, Math.PI * 2);
      ctx.strokeStyle = '#00854a';
      ctx.lineWidth = 22;
      ctx.stroke();
      ctx.fillStyle = '#00854a';
      ctx.font = '900 144px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('H', s / 2, s / 2 + 8);
    },
    false
  );
  const hMat = new THREE.MeshStandardMaterial({ map: hTex, roughness: 0.35 });
  const bvgYellow = new THREE.MeshStandardMaterial({ color: '#f0d722', roughness: 0.45 });
  for (const [bx, bz] of [[-430, 64], [-266, -176], [-500, -170], [300, -52], [250, 8], [-640, 88]] as const) {
    const pos = findSafeSpot(bx, bz, 0.65, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const [sx, sz] = pos;
    const stop = new THREE.Group();
    stop.position.set(sx, 0, sz);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 3.25, 8), silver);
    pole.position.y = 1.625;
    stop.add(pole);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 18), hMat);
    disc.rotation.x = Math.PI / 2;
    disc.position.y = 3.28;
    stop.add(disc);
    const timetable = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 0.08), bvgYellow);
    timetable.position.y = 1.65;
    stop.add(timetable);
    castReceive(stop);
    g.add(stop);
    opts.physics.addStaticCylinder(sx, 1.4, sz, 1.4, 0.14);
  }

  // Litfaßsäulen with Berlin posters
  const posterTex = canvasTexture(
    512,
    (ctx, s) => {
      ctx.fillStyle = '#f0ead8';
      ctx.fillRect(0, 0, s, s);
      const posters = [
        { x: 10, y: 16, w: 154, h: 225, bg: '#111111', fg: '#ffce00', t1: 'BERLINALE', t2: 'FILMFEST' },
        { x: 176, y: 16, w: 158, h: 225, bg: '#c93326', fg: '#fff7e8', t1: 'STAATSOPER', t2: 'UNTER DEN LINDEN' },
        { x: 346, y: 16, w: 154, h: 225, bg: '#1d4f91', fg: '#f4f0e4', t1: 'MUSEUMS', t2: 'INSEL' },
        { x: 10, y: 258, w: 236, h: 236, bg: '#e6a622', fg: '#19222b', t1: 'BERLINER', t2: 'PHILHARMONIKER' },
        { x: 262, y: 258, w: 238, h: 236, bg: '#262b34', fg: '#ff5f00', t1: 'SIXT', t2: 'BERLIN MITTE' },
      ];
      for (const p of posters) {
        ctx.fillStyle = p.bg;
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = p.fg;
        ctx.textAlign = 'center';
        ctx.font = '800 22px Inter, Arial, sans-serif';
        ctx.fillText(p.t1, p.x + p.w / 2, p.y + p.h * 0.45);
        ctx.font = '600 16px Inter, Arial, sans-serif';
        ctx.fillText(p.t2, p.x + p.w / 2, p.y + p.h * 0.62);
      }
    },
    true
  );
  const posterMat = new THREE.MeshStandardMaterial({ map: posterTex, roughness: 0.72 });
  for (const [px, pz] of [[108, -66], [262, -58], [400, 12], [-36, 124], [-600, 92], [-250, 52]] as const) {
    const pos = findSafeSpot(px, pz, 1.1, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const [sx, sz] = pos;
    const lit = new THREE.Group();
    lit.position.set(sx, 0, sz);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.72, 0.45, 16), m.darkIron);
    plinth.position.y = 0.225;
    lit.add(plinth);
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 2.55, 18), posterMat);
    drum.position.y = 1.72;
    lit.add(drum);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.74, 0.24, 18), m.darkIron);
    cap.position.y = 3.1;
    lit.add(cap);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.72, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.darkIron);
    dome.scale.y = 0.55;
    dome.position.y = 3.2;
    lit.add(dome);
    castReceive(lit);
    g.add(lit);
    opts.physics.addStaticCylinder(sx, 1.6, sz, 1.6, 0.75);
  }

  // Buddy Bears on Pariser Platz and Unter den Linden
  [[56, -64], [104, 52], [140, -62], [232, -54], [330, 6], [-30, -40]].forEach(([bx, bz], i) => {
    const pos = findSafeSpot(bx, bz, 1.0, opts.isFree, opts.onCarriageway);
    if (!pos) return;
    const bear = createBuddyBear(i);
    bear.position.set(pos[0], 0, pos[1]);
    bear.rotation.y = hash(i * 13 + 2) * Math.PI * 2;
    g.add(bear);
    opts.physics.addStaticBox(pos[0], 1.2, pos[1], 0.75, 1.2, 0.55, 0.5, 0.05, bear.rotation.y);
  });
  return g;
}

/* ================================================================ 7. Skyline: Fernsehturm & Siegessäule */

/**
 * Distant landmarks outside the map: drawn on the horizon in their real bearing (re-placed every
 * frame around the camera, scaled to their real angular size, slightly exaggerated like the GTA skyline).
 */
function buildSkyline(): { group: THREE.Group; onCamera: (cam: THREE.Vector3) => void } {
  const group = new THREE.Group();
  group.name = 'BerlinSkyline';
  const haze = (c: string) =>
    new THREE.MeshBasicMaterial({ color: c, fog: false, transparent: true, opacity: 0.9, depthWrite: false });

  // Fernsehturm (368 m): concrete shaft, the steel sphere and the red-white antenna
  const tv = new THREE.Group();
  const shaftMat = haze('#9d97a6');
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 16, 200, 16), shaftMat);
  shaft.position.y = 100;
  tv.add(shaft);
  for (const a of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(8, 30, 34), shaftMat);
    leg.position.set(Math.cos(a) * 14, 15, Math.sin(a) * 14);
    leg.rotation.y = -a;
    tv.add(leg);
  }
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(16, 20, 14), haze('#c3c6d2'));
  sphere.position.y = 207;
  tv.add(sphere);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(16.4, 16.4, 3, 20), haze('#3e3a52'));
  ring.position.y = 207;
  tv.add(ring);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(3, 3.6, 30, 10), shaftMat);
  neck.position.y = 236;
  tv.add(neck);
  for (let i = 0; i < 8; i++) {
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 14.5, 8), haze(i % 2 ? '#f3eef0' : '#e0414c'));
    seg.position.y = 258 + i * 14.5;
    tv.add(seg);
  }
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.6, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff4a4a', fog: false, toneMapped: false }));
  beacon.position.y = 368;
  tv.add(beacon);
  group.add(tv);

  // Siegessäule (67 m) with the golden Victoria ("Goldelse")
  const sieg = new THREE.Group();
  const stone = haze('#b6a9b4');
  const base = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 7, 8), stone);
  base.position.y = 3.5;
  sieg.add(base);
  const hall = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.5, 7, 16), haze('#8f8494'));
  hall.position.y = 10.5;
  sieg.add(hall);
  const col = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.4, 40, 14), stone);
  col.position.y = 34;
  sieg.add(col);
  const gold = new THREE.MeshBasicMaterial({ color: '#f2c24d', fog: false, toneMapped: false });
  for (let i = 0; i < 3; i++) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.5, 2.4, 14), gold);
    band.position.y = 21 + i * 10;
    sieg.add(band);
  }
  const capital = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 2.8, 3, 12), stone);
  capital.position.y = 55.5;
  sieg.add(capital);
  const victoria = new THREE.Mesh(new THREE.ConeGeometry(1.6, 8.5, 8), gold);
  victoria.position.y = 61.5;
  sieg.add(victoria);
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(4, 2.2, 0.4), gold);
    wing.position.set(sx * 1.8, 64, 0);
    wing.rotation.z = sx * 0.5;
    sieg.add(wing);
  }
  group.add(sieg);

  for (const o of [tv, sieg]) {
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
      place(tv, FERNSEHTURM.x, FERNSEHTURM.z, 1.25, cam);
      place(sieg, SIEGESSAEULE.x, SIEGESSAEULE.z, 2.4, cam);
    },
  };
}

/* ================================================================ main entry */

export function buildBerlinLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult {
  const group = new THREE.Group();
  group.name = 'BerlinBespokeLandmarks';
  const m = createBerlinMaterials(createMaterials());
  const anim: AnimatedWater = { plumes: [], veils: [], rings: [], scrollTextures: [], particles: [] };
  const animated = new Set<THREE.Object3D>();

  group.add(buildBrandenburgerTor(m, opts.physics));
  group.add(buildReichstag(m, opts.physics, animated));
  group.add(buildHolocaustMemorial(m, opts.physics, opts));
  group.add(buildSowjetischesEhrenmal(m, opts.physics));

  // the two fountains of Pariser Platz (real OSM basins)
  const findWaterNear = (tx: number, tz: number, maxDist: number): Ring | null => {
    for (const w of opts.waterPolys) {
      let sx = 0;
      let sz = 0;
      const n = w.o.length / 2;
      for (let i = 0; i < w.o.length; i += 2) {
        sx += w.o[i];
        sz += w.o[i + 1];
      }
      if (Math.hypot(sx / n - tx, sz / n - tz) < maxDist) return w.o;
    }
    return null;
  };
  const fountains: Array<[number, number]> = [[83, 31], [75, -48]];
  fountains.forEach(([fx, fz], i) => {
    const ring = findWaterNear(fx, fz, 8);
    let cx = fx;
    let cz = fz;
    if (ring) {
      cx = 0;
      cz = 0;
      for (let k = 0; k < ring.length; k += 2) {
        cx += ring[k];
        cz += ring[k + 1];
      }
      cx /= ring.length / 2;
      cz /= ring.length / 2;
    }
    group.add(buildCompactPlazaFountain(cx, cz, 4.6, m, opts.physics, anim, 1.3 + i * 2.1));
  });

  group.add(buildBerlinStreetIcons(m, opts));

  const skyline = buildSkyline();
  group.add(skyline.group);
  animated.add(skyline.group);
  skyline.group.traverse((o) => animated.add(o));

  const landmarks = [
    { n: 'Brandenburger Tor', x: BRANDENBURGER_TOR.x, z: BRANDENBURGER_TOR.z },
    { n: 'Pariser Platz', x: 80, z: -8 },
    { n: 'Reichstagsgebäude · Deutscher Bundestag', x: -175, z: -257 },
    { n: 'Denkmal für die ermordeten Juden Europas', x: 72, z: 259 },
    { n: 'Sowjetisches Ehrenmal Tiergarten', x: EHRENMAL.x, z: EHRENMAL.z + 10 },
    { n: 'Platz des 18. März', x: -35, z: 6 },
  ];
  const keepClearZones: Array<{ x: number; z: number; r: number }> = [
    { x: BRANDENBURGER_TOR.x + 10, z: BRANDENBURGER_TOR.z, r: 30 },
    { x: -172, z: -257, r: 20 },
    { x: -214, z: -257, r: 4 },
    { x: EHRENMAL.x, z: EHRENMAL.z, r: 30 },
    { x: 83, z: 31, r: 7 },
    { x: 75, z: -48, r: 7 },
  ];
  for (let x = MEMORIAL.minX + 8; x < MEMORIAL.maxX; x += 14) {
    for (let z = MEMORIAL.minZ + 8; z < MEMORIAL.maxZ; z += 14) keepClearZones.push({ x, z, r: 10 });
  }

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
