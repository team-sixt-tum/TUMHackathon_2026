import { perfOff } from '../../perfFlags';
import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { ParkedCarBatch } from '../../vehicles/ParkedCarBatch';
import { canvasTexture, inPoly, ringArea, ringCentroid } from '../munich/geometry';
import {
  animateWater,
  AnimatedWater,
  castReceive,
  createArchivolt,
  createArchSpandrel,
  createClassicalColumn,
  createMaterials,
  createStatueOnPedestal,
  createWidePlaqueTex,
  findSafeSpot,
  Materials,
  MunichLandmarksOptions,
  MunichLandmarksResult,
} from '../munich/munichLandmarks';
import { drawHamburgCastle } from './hamburgFlag';

/**
 * Hamburger Rathaus: the main portal under the 112 m tower is the finish gate. Map origin = the
 * tower's centre. Local +Z points out of the facade towards Rathausmarkt and the Binnenalster
 * (where the Item Drive comes from), local +X runs along the facade (south-east to north-west).
 * The portal passage is 5.6 m wide and leads into the columned Rathausdiele behind the tower.
 */
const RATHAUS_YAW = 2.2885;
const TOWER_Z = -0.5;
export const RATHAUS_PORTAL = {
  x: Math.sin(RATHAUS_YAW) * TOWER_Z,
  z: Math.cos(RATHAUS_YAW) * TOWER_Z,
  yaw: RATHAUS_YAW,
  depth: 14,
  archWidth: 5.6,
  archHeight: 7.4,
};

/**
 * OSM ids replaced by the bespoke Rathaus: the outline (its collision is rebuilt with the portal
 * left open), the tower with all its parts, the front wing and the Diele / Festsaal block behind
 * the tower. The courtyard wings, end pavilions and back wings stay OSM.
 */
export const HAMBURG_REPLACED_BUILDING_IDS = new Set<number>([
  142944431,
  255659996, 255659997, 255659998, 284404485, 284404486, 284404487, 284404488, 284404490, 284404492, 284404493,
  284404494,
  284404484, 284404495, 284404496,
]);

/** horizon landmarks (map metres) */
const MICHEL = { x: -932, z: 238 };
const ELBPHILHARMONIE = { x: -562, z: 1022 };
const HEINRICH_HERTZ_TURM = { x: -925, z: -1424 };
/** Binnenalster: fountain position (falls back to the lake's centroid) and steamer moorings */
const ALSTER_FOUNTAIN = { x: 213, z: -454 };
const STEAMERS: Array<{ x: number; z: number; yaw: number; name: string }> = [
  { x: 117, z: -226, yaw: -2.43, name: 'St. Georg' },
  { x: 123.5, z: -232.5, yaw: -2.43, name: 'Alsterschipper' },
];

/* ================================================================ materials */

function createHamburgMaterials(base: Materials) {
  // Rathaus: grey-beige Obernkirchen sandstone, patinated copper roofs
  const sandstone = new THREE.MeshStandardMaterial({ color: '#b9ad97', roughness: 0.88, metalness: 0.02 });
  const sandstoneLight = new THREE.MeshStandardMaterial({ color: '#cdc2ad', roughness: 0.82, metalness: 0.02 });
  const sandstoneDark = new THREE.MeshStandardMaterial({ color: '#968a76', roughness: 0.9, metalness: 0.02 });
  const copper = new THREE.MeshStandardMaterial({ color: '#5c9c86', roughness: 0.5, metalness: 0.35 });
  const copperDark = new THREE.MeshStandardMaterial({ color: '#46806c', roughness: 0.55, metalness: 0.35 });
  const hallFloor = new THREE.MeshStandardMaterial({
    map: canvasTexture(128, (ctx, s) => {
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
          ctx.fillStyle = (x + y) % 2 ? '#d9d2c4' : '#7a3f36';
          ctx.fillRect((x * s) / 4, (y * s) / 4, s / 4, s / 4);
        }
    }),
    roughness: 0.35,
    metalness: 0.05,
  });
  (hallFloor.map as THREE.Texture).repeat.set(3, 5);
  const lampGlow = new THREE.MeshStandardMaterial({ color: '#ffe2a8', emissive: '#ffcf7a', emissiveIntensity: 1.6, roughness: 0.4 });
  const hullWhite = new THREE.MeshStandardMaterial({ color: '#f4f4f0', roughness: 0.45, metalness: 0.05 });
  const hullRed = new THREE.MeshStandardMaterial({ color: '#c8102e', roughness: 0.5, metalness: 0.05 });
  const deckWood = new THREE.MeshStandardMaterial({ color: '#8a6440', roughness: 0.8 });
  const windowDark = new THREE.MeshStandardMaterial({ color: '#25343d', roughness: 0.15, metalness: 0.6 });
  return { ...base, sandstone, sandstoneLight, sandstoneDark, copper, copperDark, hallFloor, lampGlow, hullWhite, hullRed, deckWood, windowDark };
}
type HamburgMaterials = ReturnType<typeof createHamburgMaterials>;

/** Neo-Renaissance facade bay: tall arched windows over a rusticated ground floor, emperors' niches between */
function createRathausFacadeTexture(): THREE.CanvasTexture {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#b9ad97';
    ctx.fillRect(0, 0, s, s);
    // rusticated ground floor
    ctx.fillStyle = '#a69a84';
    ctx.fillRect(0, s * 0.72, s, s * 0.28);
    ctx.strokeStyle = '#8d816c';
    ctx.lineWidth = 2;
    for (let y = s * 0.74; y < s; y += 12) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(s, y);
      ctx.stroke();
    }
    // string courses
    ctx.fillStyle = '#d2c7b2';
    for (const y of [0.06, 0.38, 0.7]) ctx.fillRect(0, s * y, s, 6);
    for (let i = 0; i < 2; i++) {
      const cx = s * (0.25 + i * 0.5);
      // two storeys of arched windows
      for (const [top, h] of [[0.1, 0.24], [0.43, 0.22]] as const) {
        const w = s * 0.16;
        ctx.fillStyle = '#d6ccb8';
        ctx.fillRect(cx - w / 2 - 5, s * top - 2, w + 10, s * h + 8);
        ctx.fillStyle = '#2c3a42';
        ctx.beginPath();
        ctx.moveTo(cx - w / 2, s * (top + h));
        ctx.lineTo(cx - w / 2, s * top + w / 2);
        ctx.arc(cx, s * top + w / 2, w / 2, Math.PI, 0);
        ctx.lineTo(cx + w / 2, s * (top + h));
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#c9bea8';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(cx, s * top + 4);
        ctx.lineTo(cx, s * (top + h));
        ctx.moveTo(cx - w / 2, s * (top + h * 0.55));
        ctx.lineTo(cx + w / 2, s * (top + h * 0.55));
        ctx.stroke();
      }
      // ground floor window
      ctx.fillStyle = '#2c3a42';
      ctx.fillRect(cx - s * 0.06, s * 0.78, s * 0.12, s * 0.16);
      // statue niche between the bays
      const nx = cx + s * 0.25;
      ctx.fillStyle = '#9d917b';
      ctx.fillRect(nx - 9, s * 0.15, 18, s * 0.17);
      ctx.fillStyle = '#7f745f';
      ctx.beginPath();
      ctx.ellipse(nx, s * 0.2, 5, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(nx - 6, s * 0.22, 12, s * 0.09);
    }
  });
}

function facadeMat(tex: THREE.CanvasTexture, repeatX: number, repeatY = 1): THREE.MeshStandardMaterial {
  const t = tex.clone();
  t.needsUpdate = true;
  t.repeat.set(repeatX, repeatY);
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.86, metalness: 0.02 });
}

/** Box with the facade texture on the long faces (local +Z / -Z), plain stone on the rest */
function facadeBox(w: number, h: number, d: number, tex: THREE.CanvasTexture, plain: THREE.Material, bay = 13): THREE.Mesh {
  const front = facadeMat(tex, Math.max(1, Math.round(w / bay)), Math.max(1, Math.round(h / 24)));
  const side = facadeMat(tex, Math.max(1, Math.round(d / bay)), Math.max(1, Math.round(h / 24)));
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [side, side, plain, plain, front, front]);
}

/** Copper mansard roof along local X: steep lower slope, flat top */
function mansardRoof(length: number, depth: number, height: number, mat: THREE.Material): THREE.Mesh {
  const s = new THREE.Shape();
  const hd = depth / 2;
  s.moveTo(-hd, 0);
  s.lineTo(hd, 0);
  s.lineTo(hd - 2.2, height * 0.72);
  s.lineTo(hd - 4.6, height);
  s.lineTo(-hd + 4.6, height);
  s.lineTo(-hd + 2.2, height * 0.72);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: length, bevelEnabled: false });
  geo.translate(0, 0, -length / 2);
  geo.rotateY(Math.PI / 2);
  return new THREE.Mesh(geo, mat);
}

/** Stepped Renaissance dormer gable facing local +Z */
function dormerGable(w: number, h: number, mat: THREE.Material, cap: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(w / 2, h * 0.45);
  s.lineTo(w * 0.3, h * 0.45);
  s.lineTo(w * 0.3, h * 0.72);
  s.lineTo(0, h);
  s.lineTo(-w * 0.3, h * 0.72);
  s.lineTo(-w * 0.3, h * 0.45);
  s.lineTo(-w / 2, h * 0.45);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 1.2, bevelEnabled: false });
  g.add(new THREE.Mesh(geo, mat));
  const win = new THREE.Mesh(new THREE.BoxGeometry(w * 0.3, h * 0.35, 0.1), cap);
  win.position.set(0, h * 0.3, 1.22);
  g.add(win);
  return g;
}

function clockTexture(): THREE.CanvasTexture {
  return canvasTexture(
    256,
    (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.fillStyle = '#1d2b2a';
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e8bc44';
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.fillStyle = '#e8bc44';
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(s / 2 + Math.cos(a) * s * 0.38, s / 2 + Math.sin(a) * s * 0.38, i % 3 ? 5 : 9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#e8bc44';
      ctx.lineCap = 'round';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(s / 2, s / 2);
      ctx.lineTo(s / 2 + s * 0.16, s / 2 - s * 0.12);
      ctx.stroke();
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(s / 2, s / 2);
      ctx.lineTo(s / 2 - s * 0.03, s / 2 - s * 0.32);
      ctx.stroke();
    },
    false
  );
}

/** Gilded inscription band (two lines, font fitted to the width) */
function createMottoTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2b3a38';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#e8bc44';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, c.width - 12, c.height - 12);
  const words = text.split(' ');
  const half = Math.ceil(words.length / 2);
  const lines = [words.slice(0, half).join(' '), words.slice(half).join(' ')];
  ctx.fillStyle = '#e8bc44';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let size = 48;
  ctx.font = `700 ${size}px Georgia, serif`;
  while (size > 12 && Math.max(...lines.map((l) => ctx.measureText(l).width)) > c.width - 60) {
    size -= 2;
    ctx.font = `700 ${size}px Georgia, serif`;
  }
  lines.forEach((l, i) => ctx.fillText(l, c.width / 2, c.height * (0.32 + i * 0.38)));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/* ================================================================ 1. Rathaus */

function buildRathaus(m: HamburgMaterials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'HamburgerRathaus';
  g.rotation.y = RATHAUS_YAW;
  const facadeTex = createRathausFacadeTexture();

  // ---------------------------------------------------------------- tower
  const tower = new THREE.Group();
  tower.position.z = TOWER_Z;
  const TW = 15;
  const TD = 14;
  const A = RATHAUS_PORTAL.archWidth / 2;
  const springY = RATHAUS_PORTAL.archHeight - A;
  const baseH = 15;
  // base block with the portal passage cut through
  const base = createArchSpandrel(TW, baseH, A, springY, TD, m.sandstone);
  tower.add(base);
  // passage vault lining
  const vaultMat = new THREE.MeshStandardMaterial({ color: '#968a76', roughness: 0.9, metalness: 0.02, side: THREE.BackSide });
  const vault = new THREE.Mesh(new THREE.CylinderGeometry(A, A, TD - 0.1, 16, 1, true, -Math.PI / 2, Math.PI), vaultMat);
  vault.rotation.x = -Math.PI / 2;
  vault.position.y = springY;
  tower.add(vault);
  // portal surround on both faces: archivolt, twin columns, coat of arms and the motto
  const arms = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#c8102e';
      ctx.beginPath();
      ctx.moveTo(s * 0.12, s * 0.08);
      ctx.lineTo(s * 0.88, s * 0.08);
      ctx.lineTo(s * 0.88, s * 0.55);
      ctx.quadraticCurveTo(s * 0.88, s * 0.88, s * 0.5, s * 0.96);
      ctx.quadraticCurveTo(s * 0.12, s * 0.88, s * 0.12, s * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#e8bc44';
      ctx.lineWidth = 8;
      ctx.stroke();
      drawHamburgCastle(ctx, s * 0.5, s * 0.56, s * 0.62, '#c8102e');
    },
    false
  );
  const armsMat = new THREE.MeshStandardMaterial({ map: arms, transparent: true, alphaTest: 0.4, roughness: 0.5, metalness: 0.2 });
  const motto = createMottoTexture('LIBERTATEM QVAM PEPERERE MAIORES DIGNE STVDEAT SERVARE POSTERITAS');
  const mottoMat = new THREE.MeshStandardMaterial({ map: motto, roughness: 0.5 });
  for (const side of [1, -1]) {
    const fz = side * (TD / 2 + 0.25);
    const av = createArchivolt(A, 0.75, 0.5, m.sandstoneLight);
    av.position.set(0, springY, fz);
    tower.add(av);
    for (const sx of [-1, 1]) {
      const col = createClassicalColumn(springY + A * 0.9, 0.42, m.sandstoneDark, m.sandstoneLight);
      col.position.set(sx * (A + 1.1), 0, side * (TD / 2 + 0.55));
      tower.add(col);
    }
    const ent = new THREE.Mesh(new THREE.BoxGeometry(A * 2 + 4.2, 0.7, 1.1), m.sandstoneLight);
    ent.position.set(0, RATHAUS_PORTAL.archHeight + 1.2, side * (TD / 2 + 0.5));
    tower.add(ent);
    if (side === 1) {
      const shield = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), armsMat);
      shield.position.set(0, RATHAUS_PORTAL.archHeight + 3.6, TD / 2 + 0.06);
      tower.add(shield);
      const band = new THREE.Mesh(new THREE.PlaneGeometry(TW - 1, (TW - 1) / 8), mottoMat);
      band.position.set(0, baseH - 1.4, TD / 2 + 0.06);
      tower.add(band);
    }
  }
  // shaft with window bays, corner pilasters and a balcony
  const shaftH = 41;
  const shaft = facadeBox(TW, shaftH, TD, facadeTex, m.sandstone, 7.5);
  shaft.position.y = baseH + shaftH / 2;
  tower.add(shaft);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(1.1, shaftH + baseH, 1.1), m.sandstoneLight);
      pil.position.set(sx * (TW / 2 + 0.15), (shaftH + baseH) / 2, sz * (TD / 2 + 0.15));
      tower.add(pil);
    }
  const topY = baseH + shaftH;
  const balcony = new THREE.Mesh(new THREE.BoxGeometry(TW + 1.6, 0.9, TD + 1.6), m.sandstoneLight);
  balcony.position.y = topY + 0.45;
  tower.add(balcony);
  // clock stage
  const stageH = 12;
  const stage = new THREE.Mesh(new THREE.BoxGeometry(TW - 2, stageH, TD - 2), m.sandstone);
  stage.position.y = topY + 0.9 + stageH / 2;
  tower.add(stage);
  const clockMat = new THREE.MeshStandardMaterial({ map: clockTexture(), transparent: true, alphaTest: 0.3, roughness: 0.4, metalness: 0.3 });
  const clockY = topY + 0.9 + stageH * 0.55;
  for (const [px, pz, ry, half] of [[0, 1, 0, TD / 2 - 1], [0, -1, Math.PI, TD / 2 - 1], [1, 0, Math.PI / 2, TW / 2 - 1], [-1, 0, -Math.PI / 2, TW / 2 - 1]] as const) {
    const clock = new THREE.Mesh(new THREE.CircleGeometry(2.6, 24), clockMat);
    clock.position.set(px * (half + 0.05), clockY, pz * (half + 0.05));
    clock.rotation.y = ry;
    tower.add(clock);
    // arched sound openings under the clock
    for (const o of [-1, 1]) {
      const op = new THREE.Mesh(new THREE.BoxGeometry(pz ? 1.3 : 0.1, 3.6, px ? 1.3 : 0.1), m.windowDark);
      op.position.set(px * (half + 0.04) + (pz ? o * 3 : 0), topY + 3.8, pz * (half + 0.04) + (px ? o * 3 : 0));
      tower.add(op);
    }
  }
  // copper helm: square frustum, open lantern with corner pinnacles, dome, spire
  const helmY = topY + 0.9 + stageH;
  const helm = new THREE.Mesh(new THREE.CylinderGeometry(4.6, ((TW - 2) / 2) * Math.SQRT2, 14, 4, 1), m.copper);
  helm.rotation.y = Math.PI / 4;
  helm.position.y = helmY + 7;
  tower.add(helm);
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 3.2, 11, 8), m.copperDark);
  lantern.position.y = helmY + 14 + 5.5;
  tower.add(lantern);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const op = new THREE.Mesh(new THREE.BoxGeometry(0.9, 4.5, 0.2), m.windowDark);
    op.position.set(Math.cos(a) * 3.0, helmY + 14 + 6, Math.sin(a) * 3.0);
    op.rotation.y = -a + Math.PI / 2;
    tower.add(op);
  }
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const pin = new THREE.Mesh(new THREE.ConeGeometry(0.55, 16, 6), m.copper);
      pin.position.set(sx * 3.4, helmY + 14 + 8, sz * 3.4);
      tower.add(pin);
    }
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3.3, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.copper);
  dome.scale.y = 1.5;
  dome.position.y = helmY + 25;
  tower.add(dome);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(1.5, 12, 8), m.copper);
  spire.position.y = helmY + 25 + 4.9 + 6;
  tower.add(spire);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), m.gold);
  ball.position.y = helmY + 25 + 4.9 + 12.4;
  tower.add(ball);
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.35, 1.0, 8), m.gold);
  crown.position.y = ball.position.y + 0.9;
  tower.add(crown);
  g.add(tower);

  // ---------------------------------------------------------------- front wing (two halves beside the tower)
  const wingZ0 = -12;
  const wingZ1 = 1.1;
  const wingD = wingZ1 - wingZ0;
  const wingH = 24;
  for (const sx of [-1, 1]) {
    const x0 = 7.5;
    const x1 = 48.5;
    const w = x1 - x0;
    const cx = sx * (x0 + w / 2);
    const wing = facadeBox(w, wingH, wingD, facadeTex, m.sandstone);
    wing.position.set(cx, wingH / 2, (wingZ0 + wingZ1) / 2);
    g.add(wing);
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(w, 0.8, wingD + 1.0), m.sandstoneLight);
    cornice.position.set(cx, wingH + 0.4, (wingZ0 + wingZ1) / 2);
    g.add(cornice);
    const roof = mansardRoof(w, wingD + 0.6, 11, m.copper);
    roof.position.set(cx, wingH + 0.8, (wingZ0 + wingZ1) / 2);
    g.add(roof);
    // the emperors' gallery: statues on consoles between the first-floor windows
    for (let i = 0; i < 6; i++) {
      const x = sx * (x0 + 3.4 + i * ((w - 6.8) / 5));
      const st = createStatueOnPedestal(0.35, 2.4, m.sandstoneLight, m.sandstoneLight);
      st.position.set(x, 11.2, wingZ1 + 0.45);
      st.scale.setScalar(0.9);
      g.add(st);
      // dormer gables on the roof
      const gable = dormerGable(4.4, 7.5, m.sandstone, m.windowDark);
      gable.position.set(x, wingH + 0.8, wingZ1 - 0.6);
      g.add(gable);
    }
    // balustrade
    const bal = new THREE.Mesh(new THREE.BoxGeometry(w, 1.1, 0.4), m.sandstoneLight);
    bal.position.set(cx, wingH + 1.35, wingZ1 + 0.2);
    g.add(bal);
  }

  // ---------------------------------------------------------------- Rathausdiele & Festsaal block behind the tower
  const dX = 20.5;
  const dZ0 = -33.8;
  const dZ1 = -7.5;
  const hallW = 6.2;
  const hallBack = -26;
  const hallH = 9;
  const dCz = (dZ0 + dZ1) / 2;
  const dDepth = dZ1 - dZ0;
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(dX - hallW, hallH, dDepth), m.sandstone);
    side.position.set(sx * (hallW + (dX - hallW) / 2), hallH / 2, dCz);
    g.add(side);
  }
  const back = new THREE.Mesh(new THREE.BoxGeometry(hallW * 2, hallH, hallBack - dZ0), m.sandstone);
  back.position.set(0, hallH / 2, (dZ0 + hallBack) / 2);
  g.add(back);
  const upperH = 21;
  const upper = facadeBox(dX * 2, upperH, dDepth, facadeTex, m.sandstone);
  upper.position.set(0, hallH + upperH / 2, dCz);
  g.add(upper);
  const hipGeo = new THREE.CylinderGeometry(0.42 / Math.SQRT2, 1 / Math.SQRT2, 1, 4, 1);
  hipGeo.rotateY(Math.PI / 4);
  const hip = new THREE.Mesh(hipGeo, m.copper);
  hip.scale.set(dX * 2 + 0.6, 12, dDepth + 0.6);
  hip.position.set(0, hallH + upperH + 6, dCz);
  g.add(hip);
  // hall interior: marble floor, two rows of sandstone columns, lanterns
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(hallW * 2, dZ1 - hallBack + TD / 2), m.hallFloor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0.03, (hallBack + TOWER_Z + TD / 2) / 2);
  g.add(floor);
  const colXs = [-4.4, 4.4];
  const colZs = [-11.5, -16.5, -21.5];
  for (const cx of colXs)
    for (const cz of colZs) {
      const col = createClassicalColumn(hallH, 0.48, m.sandstoneDark, m.sandstoneLight);
      col.position.set(cx, 0, cz);
      g.add(col);
    }
  for (const cz of colZs) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), m.lampGlow);
    lamp.position.set(0, hallH - 1.6, cz);
    g.add(lamp);
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.2, 4), m.darkIron);
    chain.position.set(0, hallH - 0.7, cz);
    g.add(chain);
  }
  castReceive(g);

  // ---------------------------------------------------------------- physics (portal & hall left open)
  const rx = Math.cos(RATHAUS_YAW);
  const rz = -Math.sin(RATHAUS_YAW);
  const fx = Math.sin(RATHAUS_YAW);
  const fz = Math.cos(RATHAUS_YAW);
  const box = (x0: number, x1: number, z0: number, z1: number, h: number) => {
    const lx = (x0 + x1) / 2;
    const lz = (z0 + z1) / 2;
    physics.addStaticBox(rx * lx + fx * lz, h / 2, rz * lx + fz * lz, (x1 - x0) / 2, h / 2, (z1 - z0) / 2, 0.5, 0.05, RATHAUS_YAW);
  };
  box(-55.5, -hallW, -43.5, wingZ1, 30);
  box(hallW, 55.5, -43.5, wingZ1, 30);
  box(-TW / 2, -A, TOWER_Z - TD / 2, TOWER_Z + TD / 2, 14);
  box(A, TW / 2, TOWER_Z - TD / 2, TOWER_Z + TD / 2, 14);
  box(-hallW, hallW, -43.5, hallBack, 30);
  for (const cx of colXs)
    for (const cz of colZs) physics.addStaticCylinder(rx * cx + fx * cz, hallH / 2, rz * cx + fz * cz, hallH / 2, 0.55);
  return g;
}

/* ================================================================ 2. Alsterfontäne & Alster steamers */

function largestWaterNear(opts: MunichLandmarksOptions, x: number, z: number): THREE.Vector2 | null {
  let best: { a: number; c: [number, number] } | null = null;
  for (const w of opts.waterPolys) {
    if (!inPoly(x, z, w.o)) continue;
    const a = Math.abs(ringArea(w.o));
    if (!best || a > best.a) best = { a, c: ringCentroid(w.o) };
  }
  return best ? new THREE.Vector2(best.c[0], best.c[1]) : null;
}

const onWater = (opts: MunichLandmarksOptions, x: number, z: number) => opts.waterPolys.some((w) => inPoly(x, z, w.o) && !(w.hs ?? []).some((h) => inPoly(x, z, h)));

function buildAlsterFountain(m: HamburgMaterials, x: number, z: number, anim: AnimatedWater): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Alsterfontaene';
  g.position.set(x, 0, z);
  const jetMat = m.waterJet;
  const mist = new THREE.MeshStandardMaterial({ color: '#f2f8fb', transparent: true, opacity: 0.32, roughness: 0.2, depthWrite: false });
  const layers: Array<[number, number, number, THREE.Material, number]> = [
    // [top radius, bottom radius, height, material, amplitude]
    [0.35, 0.8, 58, jetMat, 0.05],
    [1.8, 1.2, 50, mist, 0.07],
    [3.8, 2.2, 36, mist, 0.09],
  ];
  layers.forEach(([rt, rb, h, mat, amp], i) => {
    const geo = new THREE.CylinderGeometry(rt, rb, 1, 12, 1, true);
    geo.translate(0, 0.5, 0);
    const jet = new THREE.Mesh(geo, mat);
    jet.scale.y = h;
    jet.position.y = 0.2;
    g.add(jet);
    anim.plumes.push({ mesh: jet, baseY: 0.2, baseScaleY: h, phase: i * 1.7, amp });
  });
  const crown = new THREE.Mesh(new THREE.SphereGeometry(4.2, 14, 8), mist);
  crown.scale.y = 0.6;
  crown.position.y = 56;
  g.add(crown);
  const foam = new THREE.Mesh(new THREE.CircleGeometry(7, 24), m.waterFoam);
  foam.rotation.x = -Math.PI / 2;
  foam.position.y = 0.12;
  g.add(foam);
  return g;
}

/** White Alsterdampfer with a red band, glazed saloon, sun deck and a slim funnel */
function createAlsterSteamer(m: HamburgMaterials, name: string): THREE.Group {
  const g = new THREE.Group();
  g.name = `Alsterdampfer ${name}`;
  const L = 24;
  const B = 4.8;
  const hull = new THREE.Mesh(new THREE.BoxGeometry(B, 1.6, L - 3), m.hullWhite);
  hull.position.y = 0.5;
  g.add(hull);
  const bow = new THREE.Mesh(new THREE.CylinderGeometry(B / 2, B / 2, 1.6, 12, 1, false, 0, Math.PI), m.hullWhite);
  bow.scale.z = 1.25;
  bow.position.set(0, 0.5, (L - 3) / 2);
  bow.rotation.y = -Math.PI / 2;
  g.add(bow);
  const band = new THREE.Mesh(new THREE.BoxGeometry(B + 0.04, 0.3, L - 3), m.hullRed);
  band.position.y = 0.95;
  g.add(band);
  const saloon = new THREE.Mesh(new THREE.BoxGeometry(B - 0.6, 2.1, L - 8), m.hullWhite);
  saloon.position.set(0, 2.35, -0.6);
  g.add(saloon);
  for (const sx of [-1, 1]) {
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.1, L - 9), m.windowDark);
    glass.position.set(sx * ((B - 0.6) / 2 + 0.03), 2.6, -0.6);
    g.add(glass);
  }
  const deck = new THREE.Mesh(new THREE.BoxGeometry(B - 0.4, 0.15, L - 7.5), m.deckWood);
  deck.position.set(0, 3.48, -0.6);
  g.add(deck);
  const wheelhouse = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.5, 2.2), m.hullWhite);
  wheelhouse.position.set(0, 4.3, 5.2);
  g.add(wheelhouse);
  const whGlass = new THREE.Mesh(new THREE.BoxGeometry(2.42, 0.6, 2.22), m.windowDark);
  whGlass.position.set(0, 4.55, 5.2);
  g.add(whGlass);
  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 2.2, 10), m.hullRed);
  funnel.position.set(0, 4.6, 1.5);
  g.add(funnel);
  const funnelTop = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.47, 0.4, 10), m.darkIron);
  funnelTop.position.set(0, 5.85, 1.5);
  g.add(funnelTop);
  const nameTex = createWidePlaqueTex(name.toUpperCase(), '#f4f4f0', '#0f2a4a', '#f4f4f0');
  for (const sx of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(5, 0.62), new THREE.MeshStandardMaterial({ map: nameTex, roughness: 0.5 }));
    plate.position.set(sx * (B / 2 + 0.03), 0.48, 6.5);
    plate.rotation.y = sx * Math.PI / 2;
    g.add(plate);
  }
  castReceive(g, true, false);
  return g;
}

/* ================================================================ 3. street icons: U-Bahn signs, Litfaßsäulen */

function buildHamburgStreetIcons(m: HamburgMaterials, opts: MunichLandmarksOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'HamburgStreetIcons';
  const uTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#0d5ca6';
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
  const uMat = new THREE.MeshStandardMaterial({ map: uTex, emissive: '#1e78d6', emissiveMap: uTex, emissiveIntensity: 0.3, roughness: 0.35 });
  const silver = new THREE.MeshStandardMaterial({ color: '#b7bec4', roughness: 0.38, metalness: 0.72 });
  // U-Bahn entrances: Rathaus (U3), Jungfernstieg (U1/U2/U4), Mönckebergstraße (U3)
  const stations: Array<[number, number, string]> = [
    [70, -70, 'Rathaus'],
    [112, -150, 'Jungfernstieg'],
    [48, -232, 'Jungfernstieg'],
    [390, -60, 'Mönckebergstraße'],
  ];
  for (const [tx, tz, name] of stations) {
    const spot = findSafeSpot(tx, tz, 1.2, opts.isFree, opts.onCarriageway);
    if (!spot) continue;
    const sign = new THREE.Group();
    sign.name = `U ${name}`;
    sign.position.set(spot[0], 0, spot[1]);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 3.6, 8), silver);
    pole.position.y = 1.8;
    sign.add(pole);
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), uMat);
    cube.position.y = 3.95;
    sign.add(cube);
    sign.rotation.y = Math.atan2(-spot[0], -spot[1]);
    g.add(sign);
    opts.physics.addStaticCylinder(spot[0], 1.8, spot[1], 1.8, 0.12);
  }
  // Litfaßsäulen (advertising columns) along Ballindamm and Rathausmarkt
  const posterColors = ['#c8102e', '#0f2a4a', '#f2b632', '#2e8b57'];
  const posterTex = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#ece6d6';
    ctx.fillRect(0, 0, s, s);
    posterColors.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.fillRect(i * (s / 4) + 6, 14, s / 4 - 12, s - 28);
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 22px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(['MUSICAL', 'HAFEN', 'ALSTER', 'KIEZ'][i], i * (s / 4) + s / 8, s / 2);
    });
  });
  const posterMat = new THREE.MeshStandardMaterial({ map: posterTex, roughness: 0.7 });
  const capMat = new THREE.MeshStandardMaterial({ color: '#2f4f3f', roughness: 0.5, metalness: 0.3 });
  for (const [tx, tz] of [[300, -305], [215, -205], [95, -30], [175, -95]] as const) {
    const spot = findSafeSpot(tx, tz, 1.0, opts.isFree, opts.onCarriageway);
    if (!spot) continue;
    const col = new THREE.Group();
    col.position.set(spot[0], 0, spot[1]);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 2.8, 16), posterMat);
    body.position.y = 1.55;
    col.add(body);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.72, 0.15, 16), capMat);
    plinth.position.y = 0.075;
    col.add(plinth);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.78, 0.55, 16), capMat);
    cap.position.y = 3.2;
    col.add(cap);
    g.add(col);
    opts.physics.addStaticCylinder(spot[0], 1.5, spot[1], 1.5, 0.66);
  }
  castReceive(g);
  return g;
}

/* ================================================================ 4. skyline: Michel, Elbphilharmonie, Heinrich-Hertz-Turm */

function buildSkyline(): { group: THREE.Group; onCamera: (cam: THREE.Vector3) => void } {
  const group = new THREE.Group();
  group.name = 'HamburgSkyline';
  const haze = (c: string) => new THREE.MeshBasicMaterial({ color: c, fog: false, transparent: true, opacity: 0.9, depthWrite: false });

  // St. Michaelis: brick tower with the copper-green baroque helm (132 m)
  const michel = new THREE.Group();
  const brick = haze('#9a6a60');
  const tower = new THREE.Mesh(new THREE.BoxGeometry(14, 72, 14), brick);
  tower.position.y = 36;
  michel.add(tower);
  const nave = new THREE.Mesh(new THREE.BoxGeometry(40, 30, 50), brick);
  nave.position.set(0, 15, 30);
  michel.add(nave);
  const green = haze('#6fa392');
  const stage1 = new THREE.Mesh(new THREE.CylinderGeometry(6, 7.5, 16, 8), green);
  stage1.position.y = 80;
  michel.add(stage1);
  const stage2 = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.8, 14, 8), green);
  stage2.position.y = 95;
  michel.add(stage2);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(4, 10, 8), green);
  bulb.scale.y = 0.8;
  bulb.position.y = 104;
  michel.add(bulb);
  const needle = new THREE.Mesh(new THREE.ConeGeometry(1.6, 26, 8), green);
  needle.position.y = 119;
  michel.add(needle);
  group.add(michel);

  // Elbphilharmonie: dark brick Kaispeicher with the white glass wave on top (110 m)
  const elphi = new THREE.Group();
  const speicher = new THREE.Mesh(new THREE.BoxGeometry(110, 37, 40), haze('#6e4a40'));
  speicher.position.y = 18.5;
  elphi.add(speicher);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(108, 50, 38), haze('#cfdce4'));
  glass.position.y = 62;
  elphi.add(glass);
  const waveMat = haze('#eef3f6');
  for (const [x, w, h] of [[-38, 34, 20], [-6, 30, 26], [24, 34, 18], [44, 20, 12]] as const) {
    const wave = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), waveMat);
    wave.scale.set(w / 2, h, 19);
    wave.position.set(x, 87, 0);
    elphi.add(wave);
  }
  group.add(elphi);

  // Heinrich-Hertz-Turm (Telemichel, 280 m): slim concrete shaft, two platform discs, antenna
  const tele = new THREE.Group();
  const concrete = haze('#a7a9b0');
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(4, 9, 200, 14), concrete);
  shaft.position.y = 100;
  tele.add(shaft);
  for (const [y, r, h] of [[150, 16, 14], [172, 13, 8]] as const) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.85, h, 18), haze('#c7c9cf'));
    disc.position.y = y;
    tele.add(disc);
  }
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 2.5, 80, 8), haze('#e9e3e6'));
  mast.position.y = 240;
  tele.add(mast);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.6, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff4a4a', fog: false, toneMapped: false }));
  beacon.position.y = 280;
  tele.add(beacon);
  group.add(tele);

  for (const o of [michel, elphi, tele]) {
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
    o.rotation.y = Math.atan2(dx, dz);
  };
  return {
    group,
    onCamera: (cam) => {
      place(michel, MICHEL.x, MICHEL.z, 1.6, cam);
      place(elphi, ELBPHILHARMONIE.x, ELBPHILHARMONIE.z, 1.5, cam);
      place(tele, HEINRICH_HERTZ_TURM.x, HEINRICH_HERTZ_TURM.z, 1.3, cam);
    },
  };
}

/* ================================================================ main entry */

export function buildHamburgLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult {
  const group = new THREE.Group();
  group.name = 'HamburgBespokeLandmarks';
  const m = createHamburgMaterials(createMaterials());
  const anim: AnimatedWater = { plumes: [], veils: [], rings: [], scrollTextures: [], particles: [] };
  const animated = new Set<THREE.Object3D>();

  group.add(buildRathaus(m, opts.physics));

  // Alsterfontäne in the middle of the Binnenalster
  const lake = largestWaterNear(opts, ALSTER_FOUNTAIN.x, ALSTER_FOUNTAIN.z);
  const fx = lake && onWater(opts, ALSTER_FOUNTAIN.x, ALSTER_FOUNTAIN.z) ? ALSTER_FOUNTAIN.x : lake?.x ?? ALSTER_FOUNTAIN.x;
  const fz = lake && onWater(opts, ALSTER_FOUNTAIN.x, ALSTER_FOUNTAIN.z) ? ALSTER_FOUNTAIN.z : lake?.y ?? ALSTER_FOUNTAIN.z;
  const fountain = buildAlsterFountain(m, fx, fz, anim);
  group.add(fountain);

  // two Alsterdampfer at the Jungfernstieg landing stages
  for (const s of STEAMERS) {
    if (!onWater(opts, s.x, s.z)) continue;
    const boat = createAlsterSteamer(m, s.name);
    boat.position.set(s.x, 0, s.z);
    boat.rotation.y = s.yaw;
    group.add(boat);
  }

  group.add(buildHamburgStreetIcons(m, opts));

  const skyline = buildSkyline();
  group.add(skyline.group);
  animated.add(skyline.group);
  skyline.group.traverse((o) => animated.add(o));

  const landmarks = [
    { n: 'Hamburger Rathaus', x: RATHAUS_PORTAL.x, z: RATHAUS_PORTAL.z },
    { n: 'Rathausmarkt', x: 60, z: -50 },
    { n: 'Alsterfontäne · Binnenalster', x: fx, z: fz },
    { n: 'Jungfernstieg', x: 85, z: -215 },
    { n: 'Ballindamm', x: 320, z: -330 },
    { n: 'Hauptkirche St. Petri', x: 250, z: 17 },
    { n: 'Hauptkirche St. Jacobi', x: 515, z: 18 },
  ];
  const keepClearZones: Array<{ x: number; z: number; r: number }> = [
    { x: RATHAUS_PORTAL.x + Math.sin(RATHAUS_YAW) * 14, z: RATHAUS_PORTAL.z + Math.cos(RATHAUS_YAW) * 14, r: 12 },
  ];
  // the finish approach across Rathausmarkt and through the Plan stays free of lamps / trees
  for (let d = 26; d <= 200; d += 12) keepClearZones.push({ x: Math.sin(RATHAUS_YAW) * d, z: Math.cos(RATHAUS_YAW) * d, r: 7 });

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
