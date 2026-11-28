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
  createGabledRoof,
  createMaterials,
  createStatueOnPedestal,
  createWidePlaqueTex,
  findSafeSpot,
  Materials,
  MunichLandmarksOptions,
  MunichLandmarksResult,
} from '../munich/munichLandmarks';
import { FRANKFURT_TIMBER_HOUSES, FRANKFURT_TOWER_LIGHTS, FRANKFURT_TOWERS, TowerStyle } from './frankfurtData';

/**
 * Eschenheimer Turm (1426–28, Madern Gerthener): the late-Gothic gate tower of the old city wall,
 * centre of its square base from OSM. The Item Drive comes along Hochstraße from the WSW, so the
 * gateway passage is turned onto the run's axis (in reality it runs north–south): local +Z points
 * back down Hochstraße, local +X along the square's side. Passage 5.6 m wide, 7.2 m to the apex.
 */
export const ESCHENHEIMER_TURM = { x: -5.5, z: -0.3, yaw: -1.406, depth: 10.4, archWidth: 5.6, archHeight: 7.2 };

/** OSM ids replaced by bespoke geometry: Römer house row, Kaiserdom west tower, Eschenheimer Turm */
export const FRANKFURT_REPLACED_BUILDING_IDS = new Set<number>([
  // Römer: Alt-Limpurg, Haus zum Römer, Löwenstein, Frauenstein, Salzhaus
  72449456, 72449466, 174469545, 174469544, 174469543,
  // Kaiserdom St. Bartholomäus: west tower (Pfarrturm) parts
  174503727, 505859760, 505859761, 505920703,
  // Eschenheimer Turm
  53671623,
]);

const DOMTURM = { x: 370.2, z: 701.4, yaw: -0.09 };
const ROEMERBERG = { x: 171, z: 724 };
const ALTE_OPER_FRONT = { x: -522.5, z: 83.5, nx: 0.94, nz: 0.35 };
const EISERNER_STEG = { ax: 151, az: 903, bx: 191, bz: 1079 };
const EURO = { x: -404, z: 858 };
const EURO_FACING = { x: -370, z: 885 };
const MESSETURM = { x: -1967, z: 516 };
const EUROPATURM = { x: -1987, z: -2690 };
const WESTEND_TOWER = { x: -1199, z: 698 };

/* ================================================================ materials */

function createFrankfurtMaterials(base: Materials) {
  // red Main sandstone (Römer trim, Dom, Paulskirche) in three tones
  const redSandstone = new THREE.MeshStandardMaterial({ color: '#a4503d', roughness: 0.88, metalness: 0.02 });
  const redSandstoneDark = new THREE.MeshStandardMaterial({ color: '#813c2e', roughness: 0.9, metalness: 0.02 });
  const redSandstoneLight = new THREE.MeshStandardMaterial({ color: '#bd6c55', roughness: 0.85, metalness: 0.02 });
  const rubble = new THREE.MeshStandardMaterial({ color: '#8f8576', roughness: 0.95, metalness: 0.0 });
  const rubbleDark = new THREE.MeshStandardMaterial({ color: '#6f675c', roughness: 0.95, metalness: 0.0 });
  const slate = new THREE.MeshStandardMaterial({ color: '#3f464d', roughness: 0.62, metalness: 0.12 });
  const slateDark = new THREE.MeshStandardMaterial({ color: '#2f343a', roughness: 0.6, metalness: 0.15 });
  const steelBlue = new THREE.MeshStandardMaterial({ color: '#4f6f82', roughness: 0.48, metalness: 0.55 });
  const euroBlue = new THREE.MeshStandardMaterial({ color: '#1d46b4', emissive: '#0c2a8a', emissiveIntensity: 0.35, roughness: 0.32, metalness: 0.2 });
  const euroYellow = new THREE.MeshStandardMaterial({ color: '#ffcc00', emissive: '#ffb400', emissiveIntensity: 0.45, roughness: 0.35, metalness: 0.2 });
  const paintedGold = new THREE.MeshStandardMaterial({ color: '#d8b24a', roughness: 0.3, metalness: 0.75 });
  const white = new THREE.MeshStandardMaterial({ color: '#f1efe8', roughness: 0.6 });
  return {
    ...base,
    redSandstone,
    redSandstoneDark,
    redSandstoneLight,
    rubble,
    rubbleDark,
    slate,
    slateDark,
    steelBlue,
    euroBlue,
    euroYellow,
    paintedGold,
    white,
  };
}

type FrankfurtMaterials = ReturnType<typeof createFrankfurtMaterials>;

function wideCanvas(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, repeat = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Pointed (Gothic) arch path in canvas pixels, springing at y0, apex at y0 - rise */
function gothicArchPath(ctx: CanvasRenderingContext2D, cx: number, w: number, yBottom: number, ySpring: number) {
  const r = w * 0.85;
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, yBottom);
  ctx.lineTo(cx - w / 2, ySpring);
  ctx.arc(cx - w / 2 + r, ySpring, r, Math.PI, Math.PI + Math.acos((r - w / 2) / r), false);
  ctx.arc(cx + w / 2 - r, ySpring, r, -Math.acos((r - w / 2) / r), 0, false);
  ctx.lineTo(cx + w / 2, yBottom);
  ctx.closePath();
}

/* ================================================================ 1. Eschenheimer Turm (finish gate) */

function buildEschenheimerTurm(m: FrankfurtMaterials, physics: PhysicsWorld): THREE.Group {
  const T = ESCHENHEIMER_TURM;
  const g = new THREE.Group();
  g.name = 'EschenheimerTurm';
  g.position.set(T.x, 0, T.z);
  g.rotation.y = T.yaw;

  const side = 10.4;
  const baseH = 13.5;
  const pw = T.archWidth;
  const springY = 4.6;
  const wallW = (side - pw) / 2;

  // rubble-stone texture with sandstone quoins for the square gate block
  const stoneTex = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#8c8273';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 260; i++) {
      const x = hash(i * 3 + 1) * s;
      const y = hash(i * 7 + 2) * s;
      const w = 10 + hash(i * 11) * 22;
      const h = 6 + hash(i * 13) * 10;
      const k = 0.82 + hash(i * 17) * 0.3;
      ctx.fillStyle = `rgb(${Math.round(140 * k)}, ${Math.round(130 * k)}, ${Math.round(115 * k)})`;
      ctx.fillRect(x, y, w, h);
    }
    ctx.strokeStyle = 'rgba(60, 52, 44, 0.35)';
    ctx.lineWidth = 1;
    for (let y = 0; y < s; y += 14) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(s, y + 3);
      ctx.stroke();
    }
  });
  stoneTex.repeat.set(2, 2.5);
  const stone = new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.95 });

  // gate block: two walls beside the passage and the vault above it (the passage stays open)
  for (const sx of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(wallW, baseH, side), stone);
    wall.position.set(sx * (pw / 2 + wallW / 2), baseH / 2, 0);
    g.add(wall);
    // sandstone corner quoins
    for (let y = 0.4; y < baseH; y += 1.1) {
      for (const sz of [-1, 1]) {
        const q = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, y % 2.2 < 1.1 ? 1.1 : 0.7), m.redSandstoneLight);
        q.position.set(sx * (side / 2 - 0.2), y, sz * (side / 2 - 0.3));
        g.add(q);
      }
    }
  }
  // Gothic pointed arch: two arcs of radius r meeting at the apex (rise above the springing line)
  const r = pw * 0.82;
  const off = r - pw / 2;
  const rise = Math.sqrt(r * r - off * off);
  // solid vault above the apex, plus two spandrels following the arch
  const above = new THREE.Mesh(new THREE.BoxGeometry(pw + 0.02, baseH - springY - rise, side), stone);
  above.position.set(0, springY + rise + (baseH - springY - rise) / 2, 0);
  g.add(above);
  for (const sx of [-1, 1]) {
    const sp = new THREE.Shape();
    // spandrel between the passage wall and the arch curve
    sp.moveTo(sx * (pw / 2), 0);
    sp.lineTo(sx * (pw / 2), rise);
    sp.lineTo(0, rise);
    for (let i = 0; i <= 12; i++) {
      const a = Math.atan2(rise, off) * (1 - i / 12);
      sp.lineTo(sx * (-off + r * Math.cos(a)), r * Math.sin(a));
    }
    sp.closePath();
    const geo = new THREE.ExtrudeGeometry(sp, { depth: side, bevelEnabled: false });
    geo.translate(0, springY, -side / 2);
    g.add(new THREE.Mesh(geo, stone));
  }
  // sandstone archivolt framing both portals
  for (const sz of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    pts.push(new THREE.Vector3(-pw / 2 - 0.15, 0, 0));
    pts.push(new THREE.Vector3(-pw / 2 - 0.15, springY, 0));
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI - Math.atan2(rise, off) * (i / 10);
      pts.push(new THREE.Vector3(off + (r + 0.15) * Math.cos(a), springY + (r + 0.15) * Math.sin(a), 0));
    }
    for (let i = 0; i <= 10; i++) {
      const a = Math.atan2(rise, off) * (1 - i / 10);
      pts.push(new THREE.Vector3(-off + (r + 0.15) * Math.cos(a), springY + (r + 0.15) * Math.sin(a), 0));
    }
    pts.push(new THREE.Vector3(pw / 2 + 0.15, springY, 0));
    pts.push(new THREE.Vector3(pw / 2 + 0.15, 0, 0));
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.05), 48, 0.26, 5, false), m.redSandstone);
    tube.position.z = sz * (side / 2 + 0.05);
    g.add(tube);
    // Frankfurt eagle shield above the portal
    const shield = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.7, 0.12), new THREE.MeshStandardMaterial({ map: frankfurtEagleTexture(), roughness: 0.6 }));
    shield.position.set(0, springY + rise + 1.8, sz * (side / 2 + 0.08));
    if (sz < 0) shield.rotation.y = Math.PI;
    g.add(shield);
  }
  // passage ceiling (dark) and cobbles
  const ceil = new THREE.Mesh(new THREE.BoxGeometry(pw, 0.2, side), m.rubbleDark);
  ceil.position.y = springY + rise - 0.1;
  g.add(ceil);
  // cornice on top of the square block
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(side + 0.6, 0.5, side + 0.6), m.redSandstoneDark);
  cornice.position.y = baseH + 0.25;
  g.add(cornice);

  // round shaft
  const shaftR = 4.7;
  const shaftTop = 33;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(shaftR, shaftR + 0.15, shaftTop - baseH - 0.5, 28), stone);
  shaft.position.y = baseH + 0.5 + (shaftTop - baseH - 0.5) / 2;
  g.add(shaft);
  // narrow slit windows and a few pointed windows
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    for (const y of [17.5, 22.5, 27.5]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.6, 0.3), m.slateDark);
      win.position.set(Math.cos(a) * (shaftR + 0.05), y, Math.sin(a) * (shaftR + 0.05));
      win.rotation.y = -a + Math.PI / 2;
      g.add(win);
    }
  }
  // corbelled machicolation gallery with crenellations
  const corbelY = shaftTop;
  const corbel = new THREE.Mesh(new THREE.CylinderGeometry(shaftR + 1.0, shaftR, 1.2, 28), m.redSandstone);
  corbel.position.y = corbelY + 0.6;
  g.add(corbel);
  const parapet = new THREE.Mesh(new THREE.CylinderGeometry(shaftR + 1.0, shaftR + 1.0, 1.6, 28, 1, true), stone);
  parapet.position.y = corbelY + 2.0;
  g.add(parapet);
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const merlon = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.8, 0.45), m.redSandstoneLight);
    merlon.position.set(Math.cos(a) * (shaftR + 0.95), corbelY + 3.2, Math.sin(a) * (shaftR + 0.95));
    merlon.rotation.y = -a;
    g.add(merlon);
  }
  // four round corner oriels (Wichhäuser) with pointed slate caps
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const ox = Math.cos(a) * (shaftR + 1.5);
    const oz = Math.sin(a) * (shaftR + 1.5);
    const oriel = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 0.7, 3.4, 12), stone);
    oriel.position.set(ox, corbelY + 2.2, oz);
    g.add(oriel);
    const ocap = new THREE.Mesh(new THREE.ConeGeometry(1.25, 3.8, 12), m.slate);
    ocap.position.set(ox, corbelY + 3.9 + 1.9, oz);
    g.add(ocap);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), m.gold);
    knob.position.set(ox, corbelY + 7.8, oz);
    g.add(knob);
  }
  // upper drum and the tall pointed slate spire
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 3.7, 4.2, 24), stone);
  drum.position.y = corbelY + 2.8 + 2.1;
  g.add(drum);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(4.3, 9.5, 24), m.slate);
  spire.position.y = corbelY + 7.0 + 4.75;
  g.add(spire);
  const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 2.4, 6), m.darkIron);
  finial.position.y = corbelY + 16.5 + 1.2;
  g.add(finial);
  const vane = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.04), m.gold);
  vane.position.set(0.4, corbelY + 18.2, 0);
  g.add(vane);
  // small dormers on the spire
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const dormer = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.9), m.slateDark);
    dormer.position.set(Math.cos(a) * 3.2, corbelY + 9.2, Math.sin(a) * 3.2);
    g.add(dormer);
  }
  castReceive(g);

  // physics: only the two walls beside the passage (drivable through the centre)
  const rx = Math.cos(T.yaw);
  const rz = -Math.sin(T.yaw);
  for (const sx of [-1, 1]) {
    const lx = sx * (pw / 2 + wallW / 2);
    physics.addStaticBox(T.x + rx * lx, 6, T.z + rz * lx, wallW / 2, 6, side / 2, 0.5, 0.05, T.yaw);
  }
  return g;
}

/* ================================================================ Frankfurt flag & eagle */

/** Simplified Frankfurt eagle (white, crowned, facing the hoist) centred at (cx, cy) */
function drawFrankfurtEagle(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color = '#ffffff'): void {
  ctx.save();
  ctx.translate(cx, cy);
  const k = size / 100;
  ctx.scale(k, k);
  ctx.fillStyle = color;
  // body
  ctx.beginPath();
  ctx.ellipse(0, 6, 13, 24, 0, 0, Math.PI * 2);
  ctx.fill();
  // spread wings with three feather tips each
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 8, -8);
    ctx.quadraticCurveTo(s * 34, -34, s * 46, -22);
    ctx.lineTo(s * 40, -12);
    ctx.lineTo(s * 47, -6);
    ctx.lineTo(s * 39, 2);
    ctx.lineTo(s * 44, 10);
    ctx.lineTo(s * 30, 12);
    ctx.quadraticCurveTo(s * 18, 10, s * 10, 16);
    ctx.closePath();
    ctx.fill();
  }
  // head towards the hoist (left) with beak
  ctx.beginPath();
  ctx.arc(-4, -26, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-10, -28);
  ctx.lineTo(-19, -24);
  ctx.lineTo(-10, -22);
  ctx.closePath();
  ctx.fill();
  // crown
  ctx.beginPath();
  ctx.moveTo(-10, -34);
  ctx.lineTo(-8, -44);
  ctx.lineTo(-4, -38);
  ctx.lineTo(0, -46);
  ctx.lineTo(3, -38);
  ctx.lineTo(7, -44);
  ctx.lineTo(8, -34);
  ctx.closePath();
  ctx.fill();
  // fanned tail and legs with talons
  ctx.beginPath();
  ctx.moveTo(-8, 26);
  ctx.lineTo(-14, 44);
  ctx.lineTo(0, 38);
  ctx.lineTo(14, 44);
  ctx.lineTo(8, 26);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-6, 22);
  ctx.lineTo(-16, 34);
  ctx.moveTo(6, 22);
  ctx.lineTo(16, 34);
  ctx.stroke();
  ctx.restore();
}

/** Frankfurt flag: red over white with the white crowned eagle on a red shield in the centre */
export function drawFrankfurtFlag(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#d4121f';
  ctx.fillRect(0, 0, w, h / 2);
  // shield straddling the stripes
  const sw = h * 0.5;
  const sh = h * 0.62;
  const sx = w * 0.42 - sw / 2;
  const sy = h / 2 - sh / 2;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(sx + sw, sy);
  ctx.lineTo(sx + sw, sy + sh * 0.6);
  ctx.quadraticCurveTo(sx + sw, sy + sh, sx + sw / 2, sy + sh);
  ctx.quadraticCurveTo(sx, sy + sh, sx, sy + sh * 0.6);
  ctx.closePath();
  ctx.fillStyle = '#d4121f';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  drawFrankfurtEagle(ctx, sx + sw / 2, sy + sh * 0.52, sh * 0.85);
}

let eagleTex: THREE.CanvasTexture | null = null;
function frankfurtEagleTexture(): THREE.CanvasTexture {
  if (eagleTex) return eagleTex;
  eagleTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#c8202a';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#e9e1c8';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, s - 10, s - 10);
      drawFrankfurtEagle(ctx, s / 2, s / 2 + 6, s * 0.78);
    },
    false
  );
  return eagleTex;
}

/* ================================================================ 2. Römer (stepped gables) & Gerechtigkeitsbrunnen */

interface RoemerHouse {
  a: [number, number];
  b: [number, number];
  depth: number;
  eave: number;
  gable: number;
  steps: number;
  wall: string;
  trim: string;
  arches: number;
  balcony?: boolean;
  timber?: boolean;
}

/** Facade texture of one Römer house: ground-floor arcade, Gothic windows, string courses */
function roemerFacadeTexture(h: RoemerHouse, width: number): THREE.CanvasTexture {
  const ppm = 28;
  const W = Math.min(1024, Math.round(width * ppm));
  const H = Math.min(1024, Math.round(h.eave * ppm));
  return wideCanvas(W, H, (ctx, w, hh) => {
    const k = w / width;
    ctx.fillStyle = h.wall;
    ctx.fillRect(0, 0, w, hh);
    if (h.timber) {
      // Salzhaus: carved half-timbered upper floors on a stone ground floor
      ctx.fillStyle = '#efe2c6';
      ctx.fillRect(0, 0, w, hh - 4.6 * k);
      ctx.strokeStyle = '#5c3020';
      ctx.lineWidth = 0.28 * k;
      for (let y = 0; y < hh - 4.6 * k; y += 3.1 * k) {
        ctx.strokeRect(0, y, w, 3.1 * k);
        for (let x = 0; x < w; x += 2.1 * k) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + 3.1 * k);
          ctx.moveTo(x, y + 3.1 * k);
          ctx.lineTo(x + 1.05 * k, y + 1.4 * k);
          ctx.lineTo(x + 2.1 * k, y + 3.1 * k);
          ctx.stroke();
        }
      }
    }
    // string courses per floor
    ctx.fillStyle = h.trim;
    const floors = Math.max(2, Math.round((h.eave - 4.6) / 3.3));
    const fh = (h.eave - 4.6) / floors;
    for (let f = 0; f <= floors; f++) {
      const y = hh - (4.6 + f * fh) * k;
      ctx.fillRect(0, y - 0.18 * k, w, 0.36 * k);
    }
    // upper floor windows: paired Gothic lancets with sandstone frames
    const nWin = Math.max(2, Math.round(width / 2.6));
    for (let f = 0; f < floors; f++) {
      const y0 = hh - (4.6 + f * fh) * k;
      for (let i = 0; i < nWin; i++) {
        const cx = ((i + 0.5) / nWin) * w;
        const ww = 1.15 * k;
        const wh = fh * 0.58 * k;
        const yb = y0 - fh * 0.2 * k;
        ctx.fillStyle = h.trim;
        ctx.fillRect(cx - ww / 2 - 0.15 * k, yb - wh - 0.15 * k, ww + 0.3 * k, wh + 0.3 * k);
        ctx.fillStyle = '#2d3a44';
        ctx.fillRect(cx - ww / 2, yb - wh, ww, wh);
        ctx.fillStyle = '#e8e0cc';
        ctx.fillRect(cx - 0.05 * k, yb - wh, 0.1 * k, wh);
        ctx.fillRect(cx - ww / 2, yb - wh * 0.62, ww, 0.08 * k);
      }
    }
    // ground floor arcade with pointed arches
    const archW = Math.min(3.4, (width - 1.2) / h.arches - 0.6) * k;
    for (let i = 0; i < h.arches; i++) {
      const cx = ((i + 0.5) / h.arches) * w;
      ctx.fillStyle = h.trim;
      gothicArchPath(ctx, cx, archW + 0.5 * k, hh, hh - 2.6 * k);
      ctx.fill();
      ctx.fillStyle = '#3a2a22';
      gothicArchPath(ctx, cx, archW, hh, hh - 2.4 * k);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 220, 150, 0.35)';
      ctx.fillRect(cx - archW * 0.3, hh - 2.1 * k, archW * 0.6, 2.1 * k);
    }
    if (h.balcony) {
      // the Römer's emperor balcony, clock and coats of arms
      ctx.fillStyle = '#e7dfc8';
      ctx.beginPath();
      ctx.arc(w / 2, hh - (4.6 + fh * 1.55) * k, 0.75 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#2b2b2b';
      ctx.lineWidth = 0.1 * k;
      ctx.beginPath();
      ctx.moveTo(w / 2, hh - (4.6 + fh * 1.55) * k);
      ctx.lineTo(w / 2, hh - (4.6 + fh * 1.55 + 0.5) * k);
      ctx.moveTo(w / 2, hh - (4.6 + fh * 1.55) * k);
      ctx.lineTo(w / 2 + 0.35 * k, hh - (4.6 + fh * 1.55) * k);
      ctx.stroke();
      ctx.fillStyle = '#c8202a';
      for (const sx of [-1, 1]) ctx.fillRect(w / 2 + sx * 2.6 * k - 0.4 * k, hh - (4.6 + fh * 1.7) * k, 0.8 * k, 1.0 * k);
    }
    // dirt / weathering at the base
    const grad = ctx.createLinearGradient(0, hh - 1.2 * k, 0, hh);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(40,25,20,0.25)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, hh - 1.2 * k, w, 1.2 * k);
  });
}

function buildRoemer(m: FrankfurtMaterials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Roemer';
  // east facade corners from the OSM footprints (south -> north)
  const houses: RoemerHouse[] = [
    { a: [139.5, 737.5], b: [140, 725], depth: 23, eave: 12.2, gable: 9.6, steps: 5, wall: '#d29a83', trim: '#a8563f', arches: 3 },
    { a: [140, 725], b: [145, 713], depth: 25, eave: 12.8, gable: 10.6, steps: 6, wall: '#c9735d', trim: '#9e4934', arches: 3, balcony: true },
    { a: [145, 713], b: [150, 701], depth: 28, eave: 12.2, gable: 9.6, steps: 5, wall: '#d6a48c', trim: '#a8563f', arches: 3 },
    { a: [150, 701], b: [152, 693], depth: 16, eave: 11.4, gable: 7.4, steps: 4, wall: '#e2c29f', trim: '#a8563f', arches: 2 },
    { a: [152, 693], b: [153.2, 686], depth: 19, eave: 11.8, gable: 7.0, steps: 0, wall: '#b8836a', trim: '#8f4733', arches: 2, timber: true },
  ];
  const roofMat = m.slate;
  for (const h of houses) {
    const dx = h.b[0] - h.a[0];
    const dz = h.b[1] - h.a[1];
    const width = Math.hypot(dx, dz);
    const ux = dx / width;
    const uz = dz / width;
    const nx = -uz;
    const nz = ux;
    const yaw = Math.atan2(nx, nz);
    const house = new THREE.Group();
    house.position.set((h.a[0] + h.b[0]) / 2, 0, (h.a[1] + h.b[1]) / 2);
    house.rotation.y = yaw;
    const wallMat = new THREE.MeshStandardMaterial({ color: h.wall, roughness: 0.86 });
    const facadeMat = new THREE.MeshStandardMaterial({ map: roemerFacadeTexture(h, width), roughness: 0.84 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(width, h.eave, h.depth), [wallMat, wallMat, wallMat, wallMat, facadeMat, wallMat]);
    body.position.set(0, h.eave / 2, -h.depth / 2);
    house.add(body);
    // steep slate saddle roof, ridge running back from the gable
    const roof = createGabledRoof(width + 0.3, h.gable, h.depth - 0.8, roofMat);
    roof.position.set(0, h.eave, -h.depth / 2 - 0.3);
    house.add(roof);
    // gable wall on the square
    const gs = new THREE.Shape();
    const steps = h.steps;
    if (steps > 0) {
      // stepped gable: a staircase of sandstone-capped steps up to a pinnacle
      gs.moveTo(-width / 2, 0);
      for (let i = 0; i < steps; i++) {
        const x = -width / 2 + (i * width) / (2 * steps + 1);
        const y = ((i + 1) / (steps + 0.6)) * h.gable;
        gs.lineTo(x, y);
        gs.lineTo(x + width / (2 * steps + 1), y);
      }
      gs.lineTo(-width / (2 * (2 * steps + 1)), h.gable + 0.6);
      gs.lineTo(width / (2 * (2 * steps + 1)), h.gable + 0.6);
      for (let i = steps - 1; i >= 0; i--) {
        const x = width / 2 - (i * width) / (2 * steps + 1);
        const y = ((i + 1) / (steps + 0.6)) * h.gable;
        gs.lineTo(x - width / (2 * steps + 1), y);
        gs.lineTo(x, y);
      }
      gs.lineTo(width / 2, 0);
    } else {
      gs.moveTo(-width / 2, 0);
      gs.lineTo(0, h.gable);
      gs.lineTo(width / 2, 0);
    }
    gs.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(gs, { depth: 0.7, bevelEnabled: false });
    gableGeo.translate(0, h.eave, -0.7);
    house.add(new THREE.Mesh(gableGeo, h.timber ? new THREE.MeshStandardMaterial({ color: '#efe2c6', roughness: 0.85 }) : wallMat));
    if (steps > 0) {
      // sandstone copings and little finials on each step
      for (let i = 0; i < steps; i++) {
        const y = ((i + 1) / (steps + 0.6)) * h.gable;
        for (const s of [-1, 1]) {
          const x = s * (width / 2 - (i * width) / (2 * steps + 1) - width / (2 * (2 * steps + 1)));
          const cap = new THREE.Mesh(new THREE.BoxGeometry(width / (2 * steps + 1) + 0.2, 0.22, 0.9), m.redSandstoneLight);
          cap.position.set(x, h.eave + y + 0.11, -0.35);
          house.add(cap);
          const fin = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.7, 6), m.redSandstoneLight);
          fin.position.set(s * (width / 2 - (i * width) / (2 * steps + 1) - 0.1), h.eave + y + 0.55, -0.35);
          house.add(fin);
        }
      }
      const top = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.4, 8), m.redSandstoneLight);
      top.position.set(0, h.eave + h.gable + 1.3, -0.35);
      house.add(top);
    }
    // gable windows
    for (let i = 0; i < 3; i++) {
      const gy = h.eave + 1.6 + i * 2.6;
      const count = i === 0 ? 3 : i === 1 ? 2 : 1;
      if (gy > h.eave + h.gable - 1.5) break;
      for (let j = 0; j < count; j++) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.4, 0.1), m.slateDark);
        win.position.set((j - (count - 1) / 2) * 2.2, gy, 0.02);
        house.add(win);
      }
    }
    if (h.balcony) {
      // balcony on the first floor with four emperor statues in niches above
      const slab = new THREE.Mesh(new THREE.BoxGeometry(width * 0.7, 0.3, 1.3), m.redSandstone);
      slab.position.set(0, 5.0, 0.65);
      house.add(slab);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(width * 0.7, 0.9, 0.12), m.redSandstoneLight);
      rail.position.set(0, 5.6, 1.25);
      house.add(rail);
      for (let i = 0; i < 4; i++) {
        const st = createStatueOnPedestal(0.4, 1.7, m.redSandstoneLight, m.paintedGold);
        st.position.set((i - 1.5) * (width * 0.16), 8.6, 0.25);
        st.scale.setScalar(0.75);
        house.add(st);
      }
      // little flag poles with the city flag
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.2, 6), m.white);
      pole.position.set(width * 0.32, 7.4, 0.9);
      pole.rotation.x = 0.7;
      house.add(pole);
    }
    castReceive(house);
    g.add(house);
    const cx = house.position.x - nx * (h.depth / 2);
    const cz = house.position.z - nz * (h.depth / 2);
    physics.addStaticBox(cx, 6, cz, width / 2, 6, h.depth / 2, 0.5, 0.05, yaw);
  }
  return g;
}

/** Gerechtigkeitsbrunnen: octagonal basin, column and Justitia with scales and sword */
function buildGerechtigkeitsbrunnen(x: number, z: number, m: FrankfurtMaterials, physics: PhysicsWorld, anim: AnimatedWater): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Gerechtigkeitsbrunnen';
  g.position.set(x, 0, z);
  const R = 3.6;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(R, R + 0.15, 0.85, 8, 1, true), m.redSandstone);
  rim.position.y = 0.425;
  g.add(rim);
  const rimTop = new THREE.Mesh(new THREE.TorusGeometry(R - 0.05, 0.2, 4, 8), m.redSandstoneLight);
  rimTop.rotation.x = Math.PI / 2;
  rimTop.rotation.z = Math.PI / 8;
  rimTop.position.y = 0.86;
  g.add(rimTop);
  const water = new THREE.Mesh(new THREE.CircleGeometry(R - 0.1, 8), m.waterSurface);
  water.rotation.x = -Math.PI / 2;
  water.rotation.z = Math.PI / 8;
  water.position.y = 0.7;
  g.add(water);
  // octagonal stem with four water-spouting masks
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 3.4, 8), m.redSandstone);
  stem.position.y = 1.7;
  g.add(stem);
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 0.5, 0.5, 16), m.redSandstoneLight);
  bowl.position.y = 3.2;
  g.add(bowl);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 1.3, 6, 1, true), m.waterJet);
    jet.position.set(Math.cos(a) * 1.1, 2.4, Math.sin(a) * 1.1);
    jet.rotation.z = Math.cos(a) * 0.9;
    jet.rotation.x = -Math.sin(a) * 0.9;
    g.add(jet);
    anim.plumes.push({ mesh: jet, baseY: 2.4, baseScaleY: 1, phase: i * 0.7, amp: 0.1 });
  }
  const capital = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.4, 1.8, 8), m.redSandstone);
  capital.position.y = 4.3;
  g.add(capital);
  // Justitia (painted bronze, gilded attributes) — not blindfolded, as in Frankfurt
  const justitia = createStatueOnPedestal(0.3, 2.2, m.redSandstoneLight, m.bronze);
  justitia.position.y = 5.2;
  g.add(justitia);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.12), m.bronze);
  arm.position.set(-0.3, 6.95, 0);
  g.add(arm);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.05), m.paintedGold);
  beam.position.set(-0.95, 7.25, 0);
  g.add(beam);
  for (const s of [-1, 1]) {
    const pan = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.08, 0.06, 10), m.paintedGold);
    pan.position.set(-0.95 + s * 0.42, 6.85, 0);
    g.add(pan);
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.4, 3), m.paintedGold);
    cord.position.set(-0.95 + s * 0.42, 7.05, 0);
    g.add(cord);
  }
  const sword = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.3, 0.12), m.paintedGold);
  sword.position.set(0.45, 6.4, 0.1);
  g.add(sword);
  castReceive(g);
  physics.addStaticCylinder(x, 0.6, z, 0.6, R + 0.15);
  physics.addStaticCylinder(x, 3, z, 3, 0.75);
  return g;
}

/* ================================================================ 3. Kaiserdom St. Bartholomäus west tower */

function buildDomturm(m: FrankfurtMaterials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Kaiserdom';
  g.position.set(DOMTURM.x, 0, DOMTURM.z);
  g.rotation.y = DOMTURM.yaw;
  const S = 15.6;
  const baseH = 40;
  // Gothic tracery texture: tall lancet windows with wimpergs
  const towerTex = wideCanvas(256, 512, (ctx, w, h) => {
    ctx.fillStyle = '#a4503d';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) {
      ctx.fillStyle = y % 16 ? 'rgba(90, 35, 25, 0.12)' : 'rgba(255, 200, 170, 0.06)';
      ctx.fillRect(0, y, w, 2);
    }
    for (const cx of [w * 0.3, w * 0.7]) {
      ctx.fillStyle = '#7b3528';
      gothicArchPath(ctx, cx, w * 0.24, h * 0.95, h * 0.42);
      ctx.fill();
      ctx.fillStyle = '#26303a';
      gothicArchPath(ctx, cx, w * 0.17, h * 0.93, h * 0.45);
      ctx.fill();
      ctx.fillStyle = '#7b3528';
      ctx.fillRect(cx - 2, h * 0.3, 4, h * 0.63);
      for (let y = h * 0.5; y < h * 0.93; y += h * 0.12) ctx.fillRect(cx - w * 0.085, y, w * 0.17, 3);
    }
    // gallery band at the top
    ctx.fillStyle = '#c0705a';
    ctx.fillRect(0, h * 0.06, w, h * 0.04);
    for (let x = 6; x < w; x += 22) {
      ctx.fillStyle = '#7b3528';
      gothicArchPath(ctx, x + 8, 12, h * 0.06, h * 0.025);
      ctx.fill();
    }
  });
  const towerMat = new THREE.MeshStandardMaterial({ map: towerTex, roughness: 0.88 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(S, baseH, S), [towerMat, towerMat, towerMat, towerMat, towerMat, towerMat]);
  base.position.y = baseH / 2;
  g.add(base);
  // stepped corner buttresses with pinnacles
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const bh = baseH - i * 9;
        const b = new THREE.Mesh(new THREE.BoxGeometry(2.0 - i * 0.4, bh, 2.0 - i * 0.4), m.redSandstone);
        b.position.set(sx * (S / 2 + 0.2 + i * 0.1), bh / 2, sz * (S / 2 + 0.2 + i * 0.1));
        g.add(b);
      }
      const pin = new THREE.Mesh(new THREE.ConeGeometry(0.9, 6, 8), m.redSandstoneLight);
      pin.position.set(sx * (S / 2 - 0.3), baseH + 3, sz * (S / 2 - 0.3));
      g.add(pin);
    }
  }
  // tracery gallery around the top of the square stage
  const gallery = new THREE.Mesh(new THREE.BoxGeometry(S + 1.2, 1.4, S + 1.2), m.redSandstoneLight);
  gallery.position.y = baseH + 0.7;
  g.add(gallery);
  // octagonal stage
  const octR = 6.9;
  const octH = 25;
  const octTex = wideCanvas(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#a65340';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) {
      const cx = ((i + 0.5) / 8) * w;
      ctx.fillStyle = '#7b3528';
      gothicArchPath(ctx, cx, w / 8 * 0.55, h * 0.94, h * 0.4);
      ctx.fill();
      ctx.fillStyle = '#26303a';
      gothicArchPath(ctx, cx, w / 8 * 0.4, h * 0.92, h * 0.43);
      ctx.fill();
      ctx.fillStyle = '#7b3528';
      ctx.fillRect(cx - 1.5, h * 0.3, 3, h * 0.62);
      ctx.fillStyle = 'rgba(70, 25, 20, 0.4)';
      ctx.fillRect(i * (w / 8), 0, 3, h);
    }
  });
  const oct = new THREE.Mesh(new THREE.CylinderGeometry(octR, octR, octH, 8, 1, true), new THREE.MeshStandardMaterial({ map: octTex, roughness: 0.88 }));
  oct.position.y = baseH + 1.4 + octH / 2;
  oct.rotation.y = Math.PI / 8;
  g.add(oct);
  // wimperg gables and pinnacles around the octagon's foot and top
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const px = Math.cos(a) * (octR + 0.6);
    const pz = Math.sin(a) * (octR + 0.6);
    const pin = new THREE.Mesh(new THREE.ConeGeometry(0.5, 5.5, 6), m.redSandstoneLight);
    pin.position.set(px, baseH + 1.4 + octH + 2.4, pz);
    g.add(pin);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.8, 5, 0.8), m.redSandstone);
    shaft.position.set(px, baseH + 1.4 + octH - 2.3, pz);
    g.add(shaft);
  }
  const octCap = new THREE.Mesh(new THREE.CylinderGeometry(octR + 0.5, octR + 0.5, 0.9, 8), m.redSandstoneLight);
  octCap.position.y = baseH + 1.4 + octH + 0.45;
  octCap.rotation.y = Math.PI / 8;
  g.add(octCap);
  // the "Kuppel": a ribbed, slightly bulbous stone cap with eight dormer gables, lantern and spire
  const capY = baseH + 1.4 + octH + 0.9;
  const prof: THREE.Vector2[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const rr = octR * (1 - t) ** 0.8 * (1 + 0.12 * Math.sin(t * Math.PI));
    prof.push(new THREE.Vector2(Math.max(0.9, rr), t * 15));
  }
  const kuppel = new THREE.Mesh(new THREE.LatheGeometry(prof, 8), m.redSandstone);
  kuppel.position.y = capY;
  kuppel.rotation.y = Math.PI / 8;
  g.add(kuppel);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.35, 14.5, 0.35), m.redSandstoneLight);
    rib.position.set(Math.cos(a) * (octR * 0.55), capY + 6.5, Math.sin(a) * (octR * 0.55));
    rib.rotation.set(0, -a, 0);
    rib.rotateZ(0.36);
    g.add(rib);
    const da = a + Math.PI / 8;
    const dormer = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.6, 4), m.redSandstoneLight);
    dormer.position.set(Math.cos(da) * (octR - 0.6), capY + 2.6, Math.sin(da) * (octR - 0.6));
    g.add(dormer);
  }
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 4.2, 8), m.redSandstoneLight);
  lantern.position.y = capY + 15 + 2.1;
  g.add(lantern);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(1.2, 7.5, 8), m.redSandstone);
  spire.position.y = capY + 19.2 + 3.75;
  g.add(spire);
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), m.gold);
  orb.position.y = capY + 27.1;
  g.add(orb);
  const cross = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.6, 0.14), m.gold);
  cross.position.y = capY + 28.2;
  g.add(cross);
  const crossArm = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.14, 0.14), m.gold);
  crossArm.position.y = capY + 28.5;
  g.add(crossArm);
  // west portal
  const portal = new THREE.Mesh(new THREE.BoxGeometry(0.4, 7, 4.2), m.redSandstoneDark);
  portal.position.set(-S / 2 - 0.15, 3.5, 0);
  g.add(portal);
  castReceive(g);
  physics.addStaticBox(DOMTURM.x, 6, DOMTURM.z, S / 2 + 1, 6, S / 2 + 1, 0.5, 0.05, DOMTURM.yaw);
  return g;
}

/* ================================================================ 4. Alte Oper: Pegasus & inscription */

function buildAlteOperDetails(m: FrankfurtMaterials): THREE.Group {
  const A = ALTE_OPER_FRONT;
  const g = new THREE.Group();
  g.name = 'AlteOper';
  g.position.set(A.x + A.nx * 0.3, 0, A.z + A.nz * 0.3);
  g.rotation.y = Math.atan2(A.nx, A.nz);
  const ins = new THREE.Mesh(
    new THREE.PlaneGeometry(15, 1.1),
    new THREE.MeshStandardMaterial({ map: createWidePlaqueTex('DEM WAHREN SCHÖNEN GUTEN', '#d9cbab', '#6a5636', '#c4b38e'), roughness: 0.85 })
  );
  ins.position.set(0, 17.2, 0.1);
  g.add(ins);
  // Pegasus on the pediment, wings raised
  const peg = new THREE.Group();
  peg.position.set(0, 22.4, -1.5);
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), m.bronze);
  body.scale.set(0.55, 0.6, 1.35);
  body.position.y = 2.1;
  body.rotation.x = -0.35;
  peg.add(body);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.42, 1.4, 10), m.bronze);
  neck.position.set(0, 3.1, 1.25);
  neck.rotation.x = 0.7;
  peg.add(neck);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.4, 0.9), m.bronze);
  head.position.set(0, 3.7, 1.75);
  head.rotation.x = -0.5;
  peg.add(head);
  for (const s of [-1, 1]) {
    const wing = new THREE.Shape();
    wing.moveTo(0, 0);
    wing.quadraticCurveTo(1.2, 1.2, 2.4, 3.2);
    wing.quadraticCurveTo(1.2, 2.2, 0.3, 1.4);
    wing.closePath();
    const wm = new THREE.Mesh(new THREE.ExtrudeGeometry(wing, { depth: 0.08, bevelEnabled: false }), m.bronze);
    wm.position.set(s * 0.3, 2.4, 0.2);
    wm.scale.x = s;
    wm.rotation.y = s * -0.5;
    peg.add(wm);
    // rearing front legs and planted hind legs
    const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 1.4, 6), m.bronze);
    fl.position.set(s * 0.25, 2.2, 1.3);
    fl.rotation.x = -1.0;
    peg.add(fl);
    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 1.6, 6), m.bronze);
    hl.position.set(s * 0.25, 0.9, -0.8);
    hl.rotation.x = 0.25;
    peg.add(hl);
  }
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.2, 6), m.bronze);
  tail.position.set(0, 1.7, -1.5);
  tail.rotation.x = -2.4;
  peg.add(tail);
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(2, 0.6, 3.2), m.limestone);
  plinth.position.y = 0.3;
  peg.add(plinth);
  peg.scale.setScalar(1.4);
  g.add(peg);
  castReceive(g);
  return g;
}

/* ================================================================ 5. Eiserner Steg */

function buildEisernerSteg(m: FrankfurtMaterials, physics: PhysicsWorld): THREE.Group {
  const E = EISERNER_STEG;
  const g = new THREE.Group();
  g.name = 'EisernerSteg';
  const dx = E.bx - E.ax;
  const dz = E.bz - E.az;
  const L = Math.hypot(dx, dz);
  g.position.set(E.ax, 0, E.az);
  g.rotation.y = Math.atan2(dx, dz); // local +Z along the bridge (north bank -> Sachsenhausen)
  const deckY = 6.2;
  const halfW = 2.6;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2, 0.5, L), m.darkIron);
  deck.position.set(0, deckY - 0.25, L / 2);
  g.add(deck);
  const walk = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 - 0.4, 0.06, L), new THREE.MeshStandardMaterial({ color: '#7d7468', roughness: 0.9 }));
  walk.position.set(0, deckY + 0.03, L / 2);
  g.add(walk);
  // river piers and the north abutment with its staircase
  const s1 = L * 0.27;
  const s2 = L * 0.73;
  for (const s of [s1, s2]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 1.5, deckY + 4, 3.2), m.redSandstone);
    pier.position.set(0, (deckY + 4) / 2 - 4, s);
    g.add(pier);
    const cut = new THREE.Mesh(new THREE.ConeGeometry(2.6, 3.2, 4), m.redSandstone);
    cut.position.set(0, 0.6, s);
    cut.rotation.y = Math.PI / 4;
    cut.scale.set(1.3, deckY / 3.2 + 0.4, 0.8);
    g.add(cut);
  }
  const abut = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 1.2, deckY, 6), m.redSandstone);
  abut.position.set(0, deckY / 2, 1.5);
  g.add(abut);
  for (let i = 0; i < 12; i++) {
    const h = (deckY * (i + 1)) / 12;
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.45, h, 3.2), m.granite);
    step.position.set(halfW + 0.6 + (11 - i) * 0.45 + 0.22, h / 2, 1.5);
    g.add(step);
  }
  // riveted steel girders: arched top chord over the main channel, flat side spans
  const chordY = (s: number) => {
    if (s < s1 || s > s2) return deckY + 2.2;
    const t = (s - s1) / (s2 - s1);
    return deckY + 2.2 + Math.sin(t * Math.PI) * 5.2;
  };
  for (const sx of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 60; i++) {
      const s = (i / 60) * L;
      pts.push(new THREE.Vector3(sx * halfW, chordY(s), s));
    }
    const top = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, 0.22, 5, false), m.steelBlue);
    g.add(top);
    const bottom = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.7, L), m.steelBlue);
    bottom.position.set(sx * halfW, deckY + 0.1, L / 2);
    g.add(bottom);
    // verticals and crossed diagonals in every panel
    const panels = 42;
    for (let i = 0; i <= panels; i++) {
      const s = (i / panels) * L;
      const h = chordY(s) - deckY;
      const v = new THREE.Mesh(new THREE.BoxGeometry(0.16, h, 0.2), m.steelBlue);
      v.position.set(sx * halfW, deckY + h / 2, s);
      g.add(v);
      if (i < panels) {
        const s2b = ((i + 1) / panels) * L;
        const h2 = chordY(s2b) - deckY;
        for (const dir of [1, -1]) {
          const y0 = dir > 0 ? 0.4 : h;
          const y1 = dir > 0 ? h2 : 0.4;
          const len = Math.hypot(s2b - s, y1 - y0);
          const d = new THREE.Mesh(new THREE.BoxGeometry(0.1, len, 0.12), m.steelBlue);
          d.position.set(sx * halfW, deckY + (y0 + y1) / 2, (s + s2b) / 2);
          d.rotation.x = Math.atan2(s2b - s, y1 - y0);
          g.add(d);
        }
      }
    }
    // railing
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, L), m.darkIron);
    rail.position.set(sx * (halfW - 0.25), deckY + 1.1, L / 2);
    g.add(rail);
  }
  // portal beams with the name plates at both ends of the arch
  for (const s of [s1, s2]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.4, 0.35, 0.3), m.steelBlue);
    beam.position.set(0, deckY + 4.6, s);
    g.add(beam);
  }
  // south abutment with a matching staircase on the Sachsenhausen bank
  const abutS = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 1.2, deckY, 6), m.redSandstone);
  abutS.position.set(0, deckY / 2, L - 1.5);
  g.add(abutS);
  for (let i = 0; i < 12; i++) {
    const h = (deckY * (i + 1)) / 12;
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.45, h, 3.2), m.granite);
    step.position.set(-(halfW + 0.6 + (11 - i) * 0.45 + 0.22), h / 2, L - 1.5);
    g.add(step);
  }
  castReceive(g);

  // physics: walkable deck with parapets, the two abutments, piers, and a ramp down each staircase
  const yaw = Math.atan2(dx, dz);
  const ux = dx / L;
  const uz = dz / L;
  const rx = uz;
  const rz = -ux;
  const at = (lx: number, s: number) => [E.ax + rx * lx + ux * s, E.az + rz * lx + uz * s] as const;
  {
    const [cx, cz] = at(0, L / 2);
    physics.addStaticBox(cx, deckY - 0.25, cz, halfW, 0.25, L / 2, 0.8, 0.02, yaw);
    for (const sx of [-1, 1]) {
      const [px, pz] = at(sx * (halfW + 0.1), L / 2);
      physics.addStaticBox(px, deckY + 0.7, pz, 0.12, 0.7, L / 2, 0.5, 0.05, yaw);
    }
  }
  for (const s of [1.5, L - 1.5]) {
    const [cx, cz] = at(0, s);
    physics.addStaticBox(cx, deckY / 2, cz, halfW + 0.6, deckY / 2, 3, 0.5, 0.05, yaw);
  }
  for (const s of [s1, s2]) {
    const [cx, cz] = at(0, s);
    physics.addStaticBox(cx, deckY / 2, cz, halfW + 0.75, deckY / 2 + 2, 1.6, 0.5, 0.05, yaw);
  }
  // ramps over the staircases: north one runs down to local +X, south one to local -X
  const ramp = (side: number, s: number) => {
    const verts: number[] = [];
    const run = 12 * 0.45 + 0.6;
    for (const [lx, y] of [[side * (halfW + 0.6), deckY], [side * (halfW + 0.6 + run), 0]] as const) {
      for (const ds of [-1.6, 1.6]) {
        const [x, z] = at(lx, s + ds);
        verts.push(x, y, z);
      }
    }
    for (const ds of [-1.6, 1.6]) {
      const [x, z] = at(side * (halfW + 0.6), s + ds);
      verts.push(x, 0, z);
    }
    // top slope (0,1,3,2), two side triangles and the back wall
    const idx = [0, 1, 3, 0, 3, 2, 0, 2, 4, 1, 5, 3, 0, 4, 5, 0, 5, 1];
    physics.addStaticTrimesh(new Float32Array(verts), new Uint32Array(idx));
  };
  ramp(1, 1.5);
  ramp(-1, L - 1.5);
  return g;
}

/* ================================================================ 6. Euro sculpture (Willy-Brandt-Platz) */

function buildEuroSculpture(x: number, z: number, m: FrankfurtMaterials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'EuroSkulptur';
  g.position.set(x, 0, z);
  // the sign faces the square and the tram stop (south-east)
  g.rotation.y = Math.atan2(EURO_FACING.x - x, EURO_FACING.z - z);
  const H = 14;
  const R = 4.4;
  const t = 1.25;
  // the open "C" of the € sign
  const c = new THREE.Shape();
  const a0 = 0.62;
  const a1 = Math.PI * 2 - 0.62;
  c.absarc(0, 0, R, a0, a1, false);
  c.absarc(0, 0, R - t, a1, a0, true);
  c.closePath();
  const ext = { depth: 1.0, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2, curveSegments: 40 };
  const sign = new THREE.Group();
  sign.position.y = H / 2 + 0.9;
  const cMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(c, ext), m.euroBlue);
  cMesh.position.z = -0.5;
  sign.add(cMesh);
  for (const by of [0.75, -0.75]) {
    const bar = new THREE.Shape();
    bar.moveTo(-R - 1.0, by - 0.42);
    bar.lineTo(R * 0.55, by - 0.42);
    bar.lineTo(R * 0.65, by + 0.42);
    bar.lineTo(-R - 0.8, by + 0.42);
    bar.closePath();
    const bm = new THREE.Mesh(new THREE.ExtrudeGeometry(bar, ext), m.euroBlue);
    bm.position.z = -0.5;
    sign.add(bm);
  }
  sign.scale.setScalar(H / (2 * R + 1.5));
  g.add(sign);
  const star = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const rr = i % 2 ? 0.22 : 0.55;
    if (i === 0) star.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else star.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  star.closePath();
  const starGeo = new THREE.ExtrudeGeometry(star, { depth: 0.2, bevelEnabled: false });
  // twelve stars on an arc over the sign (from lower right, over the top, to lower left)
  for (let i = 0; i < 12; i++) {
    const a = -Math.PI / 6 + (i / 11) * ((4 * Math.PI) / 3);
    const s = new THREE.Mesh(starGeo, m.euroYellow);
    s.position.set(Math.cos(a) * 8.4, H / 2 + 0.9 + Math.sin(a) * 8.4, 0.2);
    g.add(s);
  }
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.9, 2.2), m.granite);
  plinth.position.y = 0.45;
  g.add(plinth);
  castReceive(g);
  physics.addStaticBox(x, 1.5, z, 3.2, 1.5, 1.2, 0.5, 0.05, g.rotation.y);
  return g;
}

/* ================================================================ 7. Skyscraper curtain-wall skins & aviation lights */

interface SkinStyle {
  tileW: number;
  tileH: number;
  roughness: number;
  metalness: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  /** lit window cells [cols, rows] for the emissive map */
  cells: [number, number];
  inset: [number, number, number, number];
}

function glassStyle(top: string, bottom: string, mullion: string, spandrel: string): SkinStyle['draw'] {
  return (ctx, w, h) => {
    const cols = 4;
    const rows = 2;
    const cw = w / cols;
    const rh = h / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const grad = ctx.createLinearGradient(0, r * rh, 0, (r + 1) * rh);
        grad.addColorStop(0, top);
        grad.addColorStop(1, bottom);
        ctx.fillStyle = grad;
        ctx.fillRect(c * cw, r * rh, cw, rh);
        // faint sky reflection streak
        ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
        ctx.beginPath();
        ctx.moveTo(c * cw + cw * 0.15, r * rh);
        ctx.lineTo(c * cw + cw * 0.45, r * rh);
        ctx.lineTo(c * cw + cw * 0.2, (r + 1) * rh);
        ctx.lineTo(c * cw, (r + 1) * rh);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = spandrel;
      ctx.fillRect(0, (r + 1) * rh - rh * 0.16, w, rh * 0.16);
    }
    ctx.fillStyle = mullion;
    for (let c = 0; c <= cols; c++) ctx.fillRect(c * cw - 2, 0, 4, h);
    for (let r = 0; r <= rows; r++) ctx.fillRect(0, r * rh - 2, w, 3);
  };
}

function punchedStyle(wall: string, win: string, frame: string): SkinStyle['draw'] {
  return (ctx, w, h) => {
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, w, h);
    const cols = 4;
    const rows = 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = (c + 0.18) * (w / cols);
        const y = (r + 0.14) * (h / rows);
        ctx.fillStyle = frame;
        ctx.fillRect(x - 2, y - 2, (w / cols) * 0.64 + 4, (h / rows) * 0.68 + 4);
        ctx.fillStyle = win;
        ctx.fillRect(x, y, (w / cols) * 0.64, (h / rows) * 0.68);
      }
    }
  };
}

const SKIN_STYLES: Record<TowerStyle, SkinStyle> = {
  glassBlue: { tileW: 6, tileH: 7.4, roughness: 0.2, metalness: 0.35, cells: [4, 2], inset: [0, 0, 1, 0.84], draw: glassStyle('#8fb2cf', '#3c5f7e', '#c7d2da', '#2b3d4e') },
  glassTeal: { tileW: 6, tileH: 7.4, roughness: 0.22, metalness: 0.32, cells: [4, 2], inset: [0, 0, 1, 0.84], draw: glassStyle('#94c2c4', '#3e6d72', '#c9d6d6', '#2c4447') },
  glassGreen: { tileW: 6, tileH: 7.6, roughness: 0.24, metalness: 0.3, cells: [4, 2], inset: [0, 0, 1, 0.84], draw: glassStyle('#c4d4ce', '#6f8c86', '#e6ebe8', '#55666a') },
  mirror: { tileW: 5, tileH: 7.4, roughness: 0.1, metalness: 0.55, cells: [4, 2], inset: [0, 0, 1, 0.9], draw: glassStyle('#d9e6f0', '#7f9ab0', '#e9eef2', '#90a4b4') },
  silver: { tileW: 5, tileH: 7.6, roughness: 0.3, metalness: 0.5, cells: [4, 2], inset: [0.18, 0.14, 0.64, 0.68], draw: punchedStyle('#c3cad0', '#3d5262', '#9aa4ac') },
  stone: { tileW: 6, tileH: 7.6, roughness: 0.75, metalness: 0.02, cells: [4, 2], inset: [0.18, 0.14, 0.64, 0.68], draw: punchedStyle('#e6e0d0', '#3e5466', '#c9c1ad') },
  stoneDark: { tileW: 5, tileH: 7.6, roughness: 0.5, metalness: 0.1, cells: [4, 2], inset: [0.18, 0.14, 0.64, 0.68], draw: punchedStyle('#3a3534', '#24313c', '#55504d') },
  stoneBrown: { tileW: 6, tileH: 7.6, roughness: 0.6, metalness: 0.05, cells: [4, 2], inset: [0.18, 0.14, 0.64, 0.68], draw: punchedStyle('#7c5645', '#2d3d4a', '#5e4033') },
  ribbon: {
    tileW: 6,
    tileH: 7.4,
    roughness: 0.3,
    metalness: 0.3,
    cells: [1, 2],
    inset: [0, 0.1, 1, 0.55],
    draw: (ctx, w, h) => {
      ctx.fillStyle = '#9aa5ad';
      ctx.fillRect(0, 0, w, h);
      for (let r = 0; r < 2; r++) {
        const grad = ctx.createLinearGradient(0, (r + 0.1) * (h / 2), 0, (r + 0.65) * (h / 2));
        grad.addColorStop(0, '#7f9fb6');
        grad.addColorStop(1, '#34495a');
        ctx.fillStyle = grad;
        ctx.fillRect(0, (r + 0.1) * (h / 2), w, (h / 2) * 0.55);
        ctx.fillStyle = '#c4ccd2';
        for (let c = 0; c <= 8; c++) ctx.fillRect((c / 8) * w - 1, (r + 0.1) * (h / 2), 2, (h / 2) * 0.55);
      }
    },
  },
};

function skinMaterial(style: TowerStyle): THREE.MeshStandardMaterial {
  const st = SKIN_STYLES[style];
  const map = wideCanvas(256, 256, st.draw, true);
  // lit offices: warm cells at random (same grid as the colour map)
  const emissive = wideCanvas(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
      const [cols, rows] = st.cells;
      const [ix, iy, iw, ih] = st.inset;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const k = hash(c * 17 + r * 131 + style.length * 7);
          if (k > 0.42) continue;
          ctx.fillStyle = k < 0.2 ? '#ffe2b0' : '#cfe4ff';
          ctx.fillRect((c + ix) * (w / cols), (r + iy) * (h / rows), (w / cols) * iw, (h / rows) * ih);
        }
      }
    },
    true
  );
  return new THREE.MeshStandardMaterial({
    map,
    emissiveMap: emissive,
    emissive: '#ffffff',
    emissiveIntensity: 0.22,
    roughness: st.roughness,
    metalness: st.metalness,
    vertexColors: true,
  });
}

/**
 * Quads a few centimetres outside every footprint edge from y0 to y1 (u along the perimeter,
 * v by absolute height so floors line up across towers). Vertex colours brighten with height
 * (sky reflection).
 */
function appendSkin(
  ring: Ring,
  y0: number,
  y1: number,
  tileW: number,
  tileH: number,
  vOffset: number,
  out: { pos: number[]; uv: number[]; nor: number[]; col: number[]; idx: number[] },
  shade: (y: number) => number,
  offset = 0.07
): void {
  const n = ring.length / 2;
  let sA = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    sA += ring[i] * ring[j + 1] - ring[j] * ring[i + 1];
  }
  const sign = sA >= 0 ? 1 : -1;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x1 = ring[2 * i];
    const z1 = ring[2 * i + 1];
    const x2 = ring[2 * j];
    const z2 = ring[2 * j + 1];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 0.2) continue;
    // outward normal (counter-clockwise rings in x/z have the outside on the left-hand side)
    const nx = (-(z2 - z1) / len) * sign * -1;
    const nz = ((x2 - x1) / len) * sign * -1;
    const ox = nx * offset;
    const oz = nz * offset;
    const b = out.pos.length / 3;
    const u1 = acc / tileW;
    const u2 = (acc + len) / tileW;
    acc += len;
    out.pos.push(x1 + ox, y0, z1 + oz, x2 + ox, y0, z2 + oz, x2 + ox, y1, z2 + oz, x1 + ox, y1, z1 + oz);
    out.uv.push(u1, (y0 - vOffset) / tileH, u2, (y0 - vOffset) / tileH, u2, (y1 - vOffset) / tileH, u1, (y1 - vOffset) / tileH);
    for (let k = 0; k < 4; k++) out.nor.push(nx, 0, nz);
    const c0 = shade(y0);
    const c1 = shade(y1);
    out.col.push(c0, c0, c0, c0, c0, c0, c1, c1, c1, c1, c1, c1);
    // wind so the face points along the outward normal
    const cross = (x2 - x1) * nz - (z2 - z1) * nx;
    if (cross > 0) out.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    else out.idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  }
}

function meshFrom(out: { pos: number[]; uv: number[]; nor: number[]; col: number[]; idx: number[] }, mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(out.nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
  geo.setIndex(out.idx);
  geo.computeBoundingSphere();
  return new THREE.Mesh(geo, mat);
}

function buildTowerSkins(m: FrankfurtMaterials): { group: THREE.Group; lightMat: THREE.MeshBasicMaterial } {
  const g = new THREE.Group();
  g.name = 'FrankfurtSkylineSkins';
  const by = new Map<TowerStyle, { pos: number[]; uv: number[]; nor: number[]; col: number[]; idx: number[] }>();
  const crown = { pos: [] as number[], uv: [] as number[], nor: [] as number[], col: [] as number[], idx: [] as number[] };
  for (const t of FRANKFURT_TOWERS) {
    let buf = by.get(t.s);
    if (!buf) by.set(t.s, (buf = { pos: [], uv: [], nor: [], col: [], idx: [] }));
    const st = SKIN_STYLES[t.s];
    appendSkin(t.o, Math.max(t.b, t.b === 0 ? 0.05 : t.b), t.t, st.tileW, st.tileH, 0, buf, (y) => 0.78 + Math.min(0.42, (y / 220) * 0.42));
    // illuminated crown band on the tallest towers (the Bankenviertel's night signature)
    if (t.t > 120) appendSkin(t.o, t.t - 1.4, t.t + 0.5, 4, 1.9, t.t - 1.4, crown, () => 1, 0.16);
  }
  for (const [style, buf] of by) {
    const mesh = meshFrom(buf, skinMaterial(style));
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  const crownMat = new THREE.MeshStandardMaterial({ color: '#e9f6ff', emissive: '#bfe6ff', emissiveIntensity: 0.9, roughness: 0.4, vertexColors: true });
  g.add(meshFrom(crown, crownMat));

  // Main Tower: red-white antenna mast on the round glass tower
  const mainRound = FRANKFURT_TOWERS.find((t) => t.i === 183071928);
  if (mainRound) {
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < mainRound.o.length; i += 2) {
      cx += mainRound.o[i];
      cz += mainRound.o[i + 1];
    }
    cx /= mainRound.o.length / 2;
    cz /= mainRound.o.length / 2;
    for (let i = 0; i < 8; i++) {
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.35 - i * 0.03, 0.4 - i * 0.03, 5, 8), i % 2 ? m.white : new THREE.MeshStandardMaterial({ color: '#d6252b', roughness: 0.5 }));
      seg.position.set(cx, mainRound.t + 2.5 + i * 5, cz);
      g.add(seg);
    }
  }

  // aviation obstruction lights (blink in update)
  const lightMat = new THREE.MeshBasicMaterial({ color: '#ff2a1f', toneMapped: false });
  const lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.7, 8, 6), lightMat, FRANKFURT_TOWER_LIGHTS.length + 1);
  const mtx = new THREE.Matrix4();
  FRANKFURT_TOWER_LIGHTS.forEach(([x, y, z], i) => {
    mtx.makeTranslation(x, y, z);
    lights.setMatrixAt(i, mtx);
  });
  if (mainRound) {
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < mainRound.o.length; i += 2) {
      cx += mainRound.o[i];
      cz += mainRound.o[i + 1];
    }
    mtx.makeTranslation(cx / (mainRound.o.length / 2), mainRound.t + 41, cz / (mainRound.o.length / 2));
    lights.setMatrixAt(FRANKFURT_TOWER_LIGHTS.length, mtx);
  }
  lights.instanceMatrix.needsUpdate = true;
  lights.computeBoundingSphere();
  lights.frustumCulled = false;
  g.add(lights);
  return { group: g, lightMat };
}

/* ================================================================ 8. Half-timbered houses (Ostzeile, Neue Altstadt) */

const TIMBER_VARIANTS: Array<{ plaster: string; timber: string; shutter: string }> = [
  { plaster: '#f3ede0', timber: '#5a3524', shutter: '#3f6b4a' },
  { plaster: '#f1e5cc', timber: '#7b2b20', shutter: '#7b2b20' },
  { plaster: '#e6c588', timber: '#4a2d1f', shutter: '#2f5a3c' },
  { plaster: '#ecc8bb', timber: '#5a3a2c', shutter: '#5a6f7d' },
  { plaster: '#f6f4ee', timber: '#1f1f22', shutter: '#1f1f22' },
];

function timberTexture(v: number): THREE.CanvasTexture {
  const c = TIMBER_VARIANTS[v];
  return wideCanvas(
    256,
    184,
    (ctx, w, h) => {
      ctx.fillStyle = c.plaster;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(0,0,0,0.04)';
      for (let i = 0; i < 200; i++) ctx.fillRect(hash(i * 5 + v) * w, hash(i * 9 + v) * h, 3, 2);
      ctx.strokeStyle = c.timber;
      ctx.fillStyle = c.timber;
      // sill (bottom) and head plate (top) of the storey
      ctx.fillRect(0, h - 14, w, 14);
      ctx.fillRect(0, 0, w, 10);
      // posts at the tile edge and in the middle
      ctx.fillRect(0, 0, 12, h);
      ctx.fillRect(w / 2 - 6, 0, 12, h);
      // windows with frames, crosses and shutters
      for (const wx of [w * 0.25, w * 0.75]) {
        const ww = 52;
        const wh = 78;
        const y0 = 40;
        ctx.fillStyle = c.shutter;
        ctx.fillRect(wx - ww / 2 - 18, y0, 15, wh);
        ctx.fillRect(wx + ww / 2 + 3, y0, 15, wh);
        ctx.fillStyle = c.timber;
        ctx.fillRect(wx - ww / 2 - 4, y0 - 6, ww + 8, 6);
        ctx.fillRect(wx - ww / 2 - 4, y0 + wh, ww + 8, 7);
        ctx.fillStyle = '#f3f0e8';
        ctx.fillRect(wx - ww / 2, y0, ww, wh);
        ctx.fillStyle = '#2c3842';
        ctx.fillRect(wx - ww / 2 + 4, y0 + 4, ww / 2 - 6, wh / 2 - 6);
        ctx.fillRect(wx + 2, y0 + 4, ww / 2 - 6, wh / 2 - 6);
        ctx.fillRect(wx - ww / 2 + 4, y0 + wh / 2 + 2, ww / 2 - 6, wh / 2 - 6);
        ctx.fillRect(wx + 2, y0 + wh / 2 + 2, ww / 2 - 6, wh / 2 - 6);
        // Andreaskreuz (St Andrew's cross) in the parapet field below the window
        ctx.strokeStyle = c.timber;
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(wx - ww / 2, y0 + wh + 8);
        ctx.lineTo(wx + ww / 2, h - 14);
        ctx.moveTo(wx + ww / 2, y0 + wh + 8);
        ctx.lineTo(wx - ww / 2, h - 14);
        ctx.stroke();
      }
      // "Mann" braces from the posts up to the window heads
      ctx.lineWidth = 9;
      ctx.beginPath();
      for (const px of [6, w / 2, w + 6]) {
        ctx.moveTo(px, h - 14);
        ctx.lineTo(px - 26, 40);
        ctx.moveTo(px, h - 14);
        ctx.lineTo(px + 26, 40);
      }
      ctx.stroke();
    },
    true
  );
}

function buildTimberSkins(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'AltstadtFachwerk';
  const bufs = TIMBER_VARIANTS.map(() => ({ pos: [] as number[], uv: [] as number[], nor: [] as number[], col: [] as number[], idx: [] as number[] }));
  const firstFloor = 3.6;
  for (const h of FRANKFURT_TIMBER_HOUSES) {
    if (h.t - firstFloor < 2.5) continue;
    appendSkin(h.o, firstFloor, h.t, 4.2, 3.05, firstFloor, bufs[h.v], (y) => 0.92 + Math.min(0.1, (y - firstFloor) * 0.01), 0.06);
  }
  bufs.forEach((b, v) => {
    if (!b.idx.length) return;
    const mesh = meshFrom(b, new THREE.MeshStandardMaterial({ map: timberTexture(v), roughness: 0.88, vertexColors: true }));
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    g.add(mesh);
  });
  return g;
}

/* ================================================================ 9. Frankfurt street icons (VGF U-Bahn, S-Bahn, RMV stops, Litfaßsäulen) */

function buildFrankfurtStreetIcons(m: FrankfurtMaterials, opts: MunichLandmarksOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'FrankfurtStreetIcons';
  const silver = new THREE.MeshStandardMaterial({ color: '#b7bec4', roughness: 0.38, metalness: 0.72 });
  const uTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#0b5aa6';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 190px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('U', s / 2, s / 2 + 12);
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
    { x: -60, z: 360, name: 'Hauptwache', s: true },
    { x: -98, z: 414, name: 'Hauptwache', s: true },
    { x: 262, z: 714, name: 'Dom/Römer', s: false },
    { x: -372, z: 874, name: 'Willy-Brandt-Platz', s: false },
    { x: -505, z: 160, name: 'Alte Oper', s: false },
    { x: -58, z: 26, name: 'Eschenheimer Tor', s: false },
    { x: -655, z: 560, name: 'Taunusanlage', s: true },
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
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), uMat);
    cube.position.y = 4.4;
    sign.add(cube);
    if (st.s) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), sMat);
      disc.position.set(0, 5.3, 0);
      const disc2 = disc.clone();
      disc2.rotation.y = Math.PI / 2;
      sign.add(disc, disc2);
    }
    const plateTex = canvasTexture(
      256,
      (ctx, s) => {
        ctx.fillStyle = '#0b5aa6';
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 28px Inter, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(st.name, s / 2, s / 2);
      },
      false
    );
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.24, 0.08), new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 }));
    plate.position.y = 3.62;
    sign.add(plate);
    castReceive(sign);
    g.add(sign);
    opts.physics.addStaticCylinder(sx, 1.5, sz, 1.5, 0.16);
  }

  // RMV / traffiQ bus & tram stops (green H on yellow)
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
  const yellow = new THREE.MeshStandardMaterial({ color: '#f0d722', roughness: 0.45 });
  for (const [bx, bz] of [[-430, 760], [-505, 470], [-300, 100], [40, 560], [130, 880], [-150, 55]] as const) {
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
    const timetable = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 0.08), yellow);
    timetable.position.y = 1.65;
    stop.add(timetable);
    castReceive(stop);
    g.add(stop);
    opts.physics.addStaticCylinder(sx, 1.4, sz, 1.4, 0.14);
  }

  // Litfaßsäulen with Frankfurt posters
  const posterTex = canvasTexture(
    512,
    (ctx, s) => {
      ctx.fillStyle = '#f0ead8';
      ctx.fillRect(0, 0, s, s);
      const posters = [
        { x: 10, y: 16, w: 154, h: 225, bg: '#111111', fg: '#e30613', t1: 'EINTRACHT', t2: 'FRANKFURT' },
        { x: 176, y: 16, w: 158, h: 225, bg: '#d9cfb0', fg: '#3b2f22', t1: 'ALTE OPER', t2: 'KONZERTHAUS' },
        { x: 346, y: 16, w: 154, h: 225, bg: '#1d4f91', fg: '#f4f0e4', t1: 'MUSEUMS', t2: 'UFERFEST' },
        { x: 10, y: 258, w: 236, h: 236, bg: '#c8202a', fg: '#ffffff', t1: 'BUCHMESSE', t2: 'FRANKFURT' },
        { x: 262, y: 258, w: 238, h: 236, bg: '#262b34', fg: '#ff5f00', t1: 'SIXT', t2: 'MAINHATTAN' },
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
  for (const [px, pz] of [[-60, 470], [70, 600], [200, 820], [-460, 300], [-330, 90], [-420, 790]] as const) {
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
  return g;
}

/* ================================================================ 10. Skyline beyond the map: Messeturm, Westend Tower, Europaturm */

function buildSkyline(): { group: THREE.Group; onCamera: (cam: THREE.Vector3) => void } {
  const group = new THREE.Group();
  group.name = 'FrankfurtSkyline';
  const haze = (c: string) => new THREE.MeshBasicMaterial({ color: c, fog: false, transparent: true, opacity: 0.9, depthWrite: false });
  const beaconMat = new THREE.MeshBasicMaterial({ color: '#ff4a4a', fog: false, toneMapped: false });

  // Messeturm (257 m): red granite shaft with the glass pyramid top
  const messe = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(41, 205, 41), haze('#9b7a7a'));
  shaft.position.y = 102.5;
  messe.add(shaft);
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(17, 17, 26, 20), haze('#8b9aa8'));
  cyl.position.y = 218;
  messe.add(cyl);
  const pyr = new THREE.Mesh(new THREE.ConeGeometry(15, 26, 4), haze('#c5ced6'));
  pyr.position.y = 244;
  pyr.rotation.y = Math.PI / 4;
  messe.add(pyr);
  const mb = new THREE.Mesh(new THREE.SphereGeometry(1.6, 8, 6), beaconMat);
  mb.position.y = 258;
  messe.add(mb);
  group.add(messe);

  // Westend Tower / Kronenhochhaus (208 m) with its crown
  const westend = new THREE.Group();
  const ws = new THREE.Mesh(new THREE.BoxGeometry(38, 192, 32), haze('#9fa9b3'));
  ws.position.y = 96;
  westend.add(ws);
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(19, 16, 16, 24, 1, true), haze('#e8edf2'));
  crown.position.y = 200;
  westend.add(crown);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(1.4, 9, 4), haze('#f4f6f8'));
    spike.position.set(Math.cos(a) * 18, 212, Math.sin(a) * 18);
    westend.add(spike);
  }
  group.add(westend);

  // Europaturm "Ginnheimer Spargel" (337 m) TV tower
  const euro = new THREE.Group();
  const es = new THREE.Mesh(new THREE.CylinderGeometry(6, 10, 220, 16), haze('#a9a9b0'));
  es.position.y = 110;
  euro.add(es);
  const pod = new THREE.Mesh(new THREE.CylinderGeometry(29, 24, 18, 24), haze('#c6c8cf'));
  pod.position.y = 228;
  euro.add(pod);
  const pod2 = new THREE.Mesh(new THREE.CylinderGeometry(20, 26, 8, 24), haze('#8f939c'));
  pod2.position.y = 241;
  euro.add(pod2);
  for (let i = 0; i < 6; i++) {
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2, 15, 8), haze(i % 2 ? '#f3eef0' : '#e0414c'));
    seg.position.y = 252 + i * 15;
    euro.add(seg);
  }
  const eb = new THREE.Mesh(new THREE.SphereGeometry(1.8, 8, 6), beaconMat);
  eb.position.y = 337;
  euro.add(eb);
  group.add(euro);

  for (const o of [messe, westend, euro]) {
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
    const k = Math.min(1, (HORIZON_R / d) * exaggerate);
    o.position.set(cam.x + (dx / d) * HORIZON_R, -8 * k, cam.z + (dz / d) * HORIZON_R);
    o.scale.setScalar(k);
  };
  return {
    group,
    onCamera: (cam) => {
      place(messe, MESSETURM.x, MESSETURM.z, 1.5, cam);
      place(westend, WESTEND_TOWER.x, WESTEND_TOWER.z, 1.2, cam);
      place(euro, EUROPATURM.x, EUROPATURM.z, 2.2, cam);
    },
  };
}

/* ================================================================ main entry */

/** Centroid of the OSM water polygon (a fountain basin) nearest to (tx, tz) within maxDist */
function findWaterNear(polys: Array<{ o: Ring }>, tx: number, tz: number, maxDist: number): [number, number] | null {
  let best: [number, number] | null = null;
  let bd = maxDist;
  for (const w of polys) {
    if (w.o.length > 40) continue;
    let sx = 0;
    let sz = 0;
    const n = w.o.length / 2;
    for (let i = 0; i < w.o.length; i += 2) {
      sx += w.o[i];
      sz += w.o[i + 1];
    }
    const d = Math.hypot(sx / n - tx, sz / n - tz);
    if (d < bd) {
      bd = d;
      best = [sx / n, sz / n];
    }
  }
  return best;
}

export function buildFrankfurtLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult {
  const group = new THREE.Group();
  group.name = 'FrankfurtBespokeLandmarks';
  const m = createFrankfurtMaterials(createMaterials());
  const anim: AnimatedWater = { plumes: [], veils: [], rings: [], scrollTextures: [], particles: [] };
  const animated = new Set<THREE.Object3D>();

  group.add(buildEschenheimerTurm(m, opts.physics));
  group.add(buildRoemer(m, opts.physics));
  // the Gerechtigkeitsbrunnen stands on its real OSM basin (fallback: centre of Römerberg)
  const basin = findWaterNear(opts.waterPolys, ROEMERBERG.x, ROEMERBERG.z, 14);
  const fountainPos = basin ?? findSafeSpot(ROEMERBERG.x, ROEMERBERG.z, 4.2, opts.isFree, opts.onCarriageway) ?? [ROEMERBERG.x, ROEMERBERG.z];
  group.add(buildGerechtigkeitsbrunnen(fountainPos[0], fountainPos[1], m, opts.physics, anim));
  group.add(buildDomturm(m, opts.physics));
  group.add(buildAlteOperDetails(m));
  group.add(buildEisernerSteg(m, opts.physics));
  const euroPos = findSafeSpot(EURO.x, EURO.z, 3.5, opts.isFree, opts.onCarriageway) ?? [EURO.x, EURO.z];
  group.add(buildEuroSculpture(euroPos[0], euroPos[1], m, opts.physics));

  // Lucae-Brunnen on Opernplatz
  const lucae = findSafeSpot(-492, 112, 5.2, opts.isFree, opts.onCarriageway);
  if (lucae) group.add(buildCompactPlazaFountain(lucae[0], lucae[1], 5.2, m, opts.physics, anim, 0.8));

  const skins = buildTowerSkins(m);
  group.add(skins.group);
  group.add(buildTimberSkins());
  group.add(buildFrankfurtStreetIcons(m, opts));

  const skyline = buildSkyline();
  group.add(skyline.group);
  animated.add(skyline.group);
  skyline.group.traverse((o) => animated.add(o));
  // the blinking aviation lights keep their own (shared) material and instance matrices
  skins.group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) animated.add(o);
  });

  const T = ESCHENHEIMER_TURM;
  const back = { x: Math.sin(T.yaw), z: Math.cos(T.yaw) };
  const landmarks = [
    { n: 'Eschenheimer Turm', x: T.x, z: T.z },
    { n: 'Römer · Römerberg', x: 158, z: 712 },
    { n: 'Gerechtigkeitsbrunnen', x: fountainPos[0], z: fountainPos[1] },
    { n: 'Neue Altstadt · Dom-Römer', x: 290, z: 690 },
    { n: 'Kaiserdom St. Bartholomäus', x: DOMTURM.x, z: DOMTURM.z },
    { n: 'Paulskirche', x: 70, z: 642 },
    { n: 'Alte Oper', x: -515, z: 100 },
    { n: 'Main Tower', x: -537, z: 503 },
    { n: 'Commerzbank Tower', x: -387, z: 643 },
    { n: 'Euro-Skulptur · Willy-Brandt-Platz', x: euroPos[0], z: euroPos[1] },
    { n: 'Eiserner Steg', x: 152, z: 905 },
    { n: 'Hauptwache', x: -72, z: 386 },
  ];
  const keepClearZones: Array<{ x: number; z: number; r: number }> = [
    { x: T.x, z: T.z, r: 12 },
    { x: 150, z: 712, r: 14 },
    { x: fountainPos[0], z: fountainPos[1], r: 7 },
    { x: DOMTURM.x, z: DOMTURM.z, r: 13 },
    { x: euroPos[0], z: euroPos[1], r: 8 },
    { x: EISERNER_STEG.ax, z: EISERNER_STEG.az, r: 9 },
  ];
  // lead-in from Hochstraße into the gateway stays clear of trees and lamps
  for (let d = 8; d <= 56; d += 8) keepClearZones.push({ x: T.x + back.x * d, z: T.z + back.z * d, r: 5 });
  if (lucae) keepClearZones.push({ x: lucae[0], z: lucae[1], r: 8 });

  for (const a of anim.plumes) animated.add(a.mesh);
  const noBake = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nobake');
  if (!noBake) {
    if (perfOff('lmcell')) for (const lm of [...group.children]) ParkedCarBatch.bakeStatic(lm, animated);
    else ParkedCarBatch.bakeStatic(group, animated, 200);
  }

  return {
    group,
    update: (t) => {
      animateWater(anim, t);
      // obstruction lights: short flash once a second
      const on = t % 1.5 < 0.5;
      skins.lightMat.color.setRGB(on ? 1 : 0.22, on ? 0.16 : 0.03, on ? 0.12 : 0.02);
    },
    onCamera: skyline.onCamera,
    landmarks,
    keepClearZones,
    animated,
  };
}
