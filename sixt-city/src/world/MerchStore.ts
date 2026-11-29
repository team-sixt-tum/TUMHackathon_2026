import * as THREE from 'three';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { drawHackatumLogo, drawSixtLogo, loadHackatumLogo, SIXT_LOGO_ASPECT } from '../branding/logos';
import { HACKATUM_BLUE, HACKATUM_NAVY, SIXT_ORANGE } from '../wardrobe/wardrobeCatalog';

/** Where the merch store stands; the wardrobe opens within `r` of it */
export interface MerchStoreSpot {
  x: number;
  z: number;
  /** the glass front faces this heading; forward = (sin(yaw), cos(yaw)) */
  yaw: number;
  r: number;
}

export const MERCH_STORE_NAME = 'SIXT × hackaTUM Swag';

/** footprint (metres): width along the street, depth away from it */
const W = 5.4;
const D = 3.4;
const H = 3.0;
const DOOR = 1.7;

interface StreetPoint {
  x: number;
  z: number;
  dx: number;
  dz: number;
}

interface PlacementQueries {
  isFree: (x: number, z: number, r: number) => boolean;
  /** anything else the footprint must not touch (asphalt, water, keep-clear zones) */
  blocked?: (x: number, z: number) => boolean;
}

/** Tries to stand the pavilion on the pavement beside street point `p`, front to the street */
function fitBesideStreet(p: StreetPoint, halfWidth: number, side: number, q: PlacementQueries): MerchStoreSpot | null {
  for (const gap of [1.9, 2.6, 1.4]) {
    const off = halfWidth + gap + D / 2;
    const rx = -p.dz * side;
    const rz = p.dx * side;
    const x = p.x + rx * off;
    const z = p.z + rz * off;
    // centre plus the four corners: nothing of the footprint may touch a wall
    let ok = q.isFree(x, z, 2.4) && !q.blocked?.(x, z);
    for (const [cu, cv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      if (!ok) break;
      const qx = x + p.dx * cu * (W / 2) + rx * cv * (D / 2);
      const qz = z + p.dz * cu * (W / 2) + rz * cv * (D / 2);
      ok = q.isFree(qx, qz, 0.9) && !q.blocked?.(qx, qz);
    }
    if (ok) return { x, z, yaw: Math.atan2(-rx, -rz), r: 4.2 };
  }
  return null;
}

/**
 * Picks the spot for the pavilion: on the pavement of the SIXT station's own street, as close to
 * the station as there is room, so the player sees it from where he starts. Only if that street
 * has no free pavement does it move to the nearest other road.
 */
export function findMerchStoreSpot(
  o: PlacementQueries & {
    /** polyline `p` (flat x, z), width `w`, class `c` (0 service, 1 residential, 2 main), name `n` */
    roads: Array<{ p: ArrayLike<number>; w: number; c: number; n?: string }>;
    station: { x: number; z: number };
    /** street of the SIXT station */
    mainStreet?: string;
    inPlay: (x: number, z: number) => boolean;
  }
): MerchStoreSpot | null {
  for (const pass of [0, 1]) {
    const minDist = 13;
    const maxDist = pass === 0 ? 160 : 320;
    let best: MerchStoreSpot | null = null;
    let bestDist = Infinity;
    for (const road of o.roads) {
      if (road.c > 2 || (pass === 0 && (!o.mainStreet || road.n !== o.mainStreet))) continue;
      const pts = road.p;
      let carry = 0;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const ax = pts[i];
        const az = pts[i + 1];
        const len = Math.hypot(pts[i + 2] - ax, pts[i + 3] - az);
        if (len < 0.01) continue;
        const dx = (pts[i + 2] - ax) / len;
        const dz = (pts[i + 3] - az) / len;
        for (let s = carry; s < len; s += 4) {
          const p = { x: ax + dx * s, z: az + dz * s, dx, dz };
          if (!o.inPlay(p.x, p.z)) continue;
          for (const side of [1, -1]) {
            const spot = fitBesideStreet(p, road.w / 2, side, o);
            if (!spot || !o.inPlay(spot.x, spot.z)) continue;
            const dist = Math.hypot(spot.x - o.station.x, spot.z - o.station.z);
            if (dist < minDist || dist > maxDist || dist >= bestDist) continue;
            bestDist = dist;
            best = spot;
          }
        }
        carry = carry + 4 * Math.ceil((len - carry) / 4) - len;
      }
    }
    if (best) return best;
  }
  return null;
}

function signTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const draw = (tum: HTMLImageElement | null) => {
    ctx.fillStyle = '#f5f5f2';
    ctx.fillRect(0, 0, c.width, c.height);
    // SIXT logo  x  hackaTUM logo, side by side
    const sixtW = 330;
    drawSixtLogo(ctx, 190, 128 - sixtW / SIXT_LOGO_ASPECT / 2, sixtW, '#0b0b0b');
    ctx.fillStyle = '#8a8f99';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '300 72px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('×', 596, 126);
    drawHackatumLogo(ctx, tum, 668, 36, 184);
    t.needsUpdate = true;
  };
  draw(null);
  loadHackatumLogo()
    .then(draw)
    .catch(() => {
      /* the drawn stand-in stays */
    });
  return t;
}

function fasciaTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const draw = (tum: HTMLImageElement | null) => {
    ctx.fillStyle = '#101114';
    ctx.fillRect(0, 0, c.width, c.height);
    // SIXT logo  x  hackaTUM logo  |  SWAG
    const sixtW = 236;
    drawSixtLogo(ctx, 150, 80 - sixtW / SIXT_LOGO_ASPECT / 2, sixtW, '#ffffff');
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#8a8f99';
    ctx.font = '300 52px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('×', 440, 80);
    drawHackatumLogo(ctx, tum, 494, 16, 128);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(668, 44, 2, 72);
    ctx.fillStyle = '#f2f3f5';
    ctx.textAlign = 'left';
    ctx.font = '600 44px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('S W A G', 700, 83);
    t.needsUpdate = true;
  };
  draw(null);
  loadHackatumLogo()
    .then(draw)
    .catch(() => {
      /* the drawn stand-in stays */
    });
  return t;
}

/**
 * Small glass pavilion: slim black frame, floor-to-ceiling glazing on all four sides, a floating
 * white roof slab and a softly lit display wall inside. Deliberately quiet next to the neon of
 * the SIXT station; the merch on the rails is the only colour.
 */
export function buildMerchStore(physics: PhysicsWorld, spot: MerchStoreSpot): THREE.Group {
  const g = new THREE.Group();
  g.name = 'MerchStore';
  g.position.set(spot.x, 0, spot.z);
  g.rotation.y = spot.yaw;

  const steel = new THREE.MeshStandardMaterial({ color: '#15171b', roughness: 0.45, metalness: 0.7 });
  const white = new THREE.MeshStandardMaterial({ color: '#f1f1ee', roughness: 0.6 });
  const floorMat = new THREE.MeshStandardMaterial({ color: '#2a2c31', roughness: 0.25, metalness: 0.2 });
  const oak = new THREE.MeshStandardMaterial({ color: '#b98d5e', roughness: 0.7 });
  const glass = new THREE.MeshStandardMaterial({
    color: '#cfe9f4',
    transparent: true,
    opacity: 0.16,
    roughness: 0.03,
    metalness: 0.85,
    envMapIntensity: 1.5,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const glow = new THREE.MeshStandardMaterial({ color: '#fff4e2', emissive: '#ffe9c8', emissiveIntensity: 0.9 });

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, shadow = false) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

  // floor and roof
  add(box(W + 0.3, 0.03, D + 0.3), floorMat, 0, 0.015, 0);
  add(box(W + 0.9, 0.14, D + 1.1), white, 0, H + 0.07, 0.15, true);
  add(box(W + 0.94, 0.03, D + 1.14), steel, 0, H - 0.015, 0.15);
  // recessed light panel in the soffit
  add(box(W - 0.8, 0.02, D - 0.9), glow, 0, H - 0.04, 0);

  // slim frame: corner posts, door posts, head rail
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) add(box(0.07, H, 0.07), steel, (sx * W) / 2, H / 2, (sz * D) / 2, true);
    add(box(0.05, H, 0.05), steel, (sx * DOOR) / 2, H / 2, D / 2);
  }
  add(box(DOOR, 0.05, 0.05), steel, 0, 2.3, D / 2);

  // glazing: back, sides, and the front either side of the open doorway (plus the transom above it)
  const pane = 0.02;
  add(box(W, H, pane), glass, 0, H / 2, -D / 2).renderOrder = 3;
  for (const sx of [-1, 1]) {
    add(box(pane, H, D), glass, (sx * W) / 2, H / 2, 0).renderOrder = 3;
    const fw = (W - DOOR) / 2;
    add(box(fw, H, pane), glass, sx * (DOOR / 2 + fw / 2), H / 2, D / 2).renderOrder = 3;
  }
  add(box(DOOR, H - 2.3, pane), glass, 0, (H + 2.3) / 2, D / 2).renderOrder = 3;

  // sign board with both logos standing on the roof edge, with one thin orange line under it
  const signW = W * 0.66;
  const signH = signW * (160 / 1024);
  add(box(signW + 0.06, signH + 0.06, 0.05), steel, 0, H + 0.14 + signH / 2, D / 2 + 0.66, true);
  const fascia = add(new THREE.PlaneGeometry(signW, signH), new THREE.MeshBasicMaterial({ map: fasciaTexture(), color: '#d5d6da' }), 0, H + 0.14 + signH / 2, D / 2 + 0.687);
  fascia.receiveShadow = false;
  add(box(W + 0.9, 0.018, 0.012), new THREE.MeshStandardMaterial({ color: SIXT_ORANGE, emissive: SIXT_ORANGE, emissiveIntensity: 0.5 }), 0, H - 0.04, D / 2 + 0.71);

  // display wall with the store sign, standing free in front of the back glass
  const wallZ = -D / 2 + 0.35;
  add(box(3.0, 2.3, 0.12), white, 0, 1.2, wallZ, true);
  const sign = add(new THREE.PlaneGeometry(2.6, 0.65), new THREE.MeshBasicMaterial({ map: signTexture(), color: '#dcdcd8' }), 0, 1.75, wallZ + 0.065);
  sign.receiveShadow = false;
  // shelf under the sign: folded socks in every colour
  add(box(2.6, 0.04, 0.3), oak, 0, 1.0, wallZ + 0.2);
  const sockColors = ['#f6f6f3', SIXT_ORANGE, '#1a1b1f', HACKATUM_BLUE, HACKATUM_NAVY, '#ff5fa8', '#8fe3c4'];
  sockColors.forEach((color, i) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
    const x = -1.05 + i * 0.35;
    add(box(0.2, 0.07, 0.12), m, x, 1.055, wallZ + 0.2);
    add(box(0.2, 0.07, 0.12), m, x + 0.02, 1.125, wallZ + 0.21);
  });

  // left: garment rail with hoodies
  const railX = -W / 2 + 0.75;
  add(box(0.03, 1.7, 0.03), steel, railX, 0.85, -1.0);
  add(box(0.03, 1.7, 0.03), steel, railX, 0.85, 0.75);
  add(box(0.03, 0.03, 1.78), steel, railX, 1.7, -0.125);
  const hoodieColors = [HACKATUM_BLUE, SIXT_ORANGE, '#1b1c21', HACKATUM_NAVY, HACKATUM_BLUE, '#f1f1ee'];
  hoodieColors.forEach((color, i) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.92 });
    const z = -0.85 + i * 0.29;
    add(box(0.56, 0.62, 0.07), m, railX, 1.33, z, true);
    add(box(0.74, 0.2, 0.065), m, railX, 1.54, z);
    add(box(0.02, 0.1, 0.02), steel, railX, 1.69, z);
  });

  // right: oak shelves with caps, and a low table with sunglasses and a gold chain
  const shelfX = W / 2 - 0.55;
  const capGeo = new THREE.SphereGeometry(0.1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const brimGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.008, 14, 1, false, -Math.PI / 2, Math.PI);
  const capColors = [HACKATUM_BLUE, SIXT_ORANGE, '#15161a', HACKATUM_NAVY, SIXT_ORANGE, HACKATUM_BLUE];
  [0.95, 1.4].forEach((y, row) => {
    add(box(0.5, 0.035, 1.7), oak, shelfX, y, -0.15);
    for (let i = 0; i < 3; i++) {
      const m = new THREE.MeshStandardMaterial({ color: capColors[row * 3 + i], roughness: 0.85 });
      const z = -0.7 + i * 0.55;
      const cap = add(capGeo, m, shelfX, y + 0.02, z);
      cap.scale.set(1, 0.9, 1.1);
      cap.rotation.y = -Math.PI / 2;
      const brim = add(brimGeo, m, shelfX - 0.09, y + 0.026, z);
      brim.rotation.y = Math.PI / 2;
    }
  });
  add(box(0.05, 1.45, 0.05), steel, shelfX + 0.2, 0.725, -1.0);
  add(box(0.05, 1.45, 0.05), steel, shelfX + 0.2, 0.725, 0.7);

  const table = add(box(0.9, 0.06, 0.5), oak, 0.2, 0.74, 0.35, true);
  table.rotation.y = 0.12;
  for (const [tx, tz] of [[-0.2, 0.15], [0.6, 0.25], [-0.15, 0.55], [0.55, 0.52]]) add(box(0.035, 0.72, 0.035), steel, tx, 0.36, tz);
  const lens = new THREE.MeshStandardMaterial({ color: '#0c0d10', roughness: 0.08, metalness: 0.9 });
  for (const [tx, tz, c] of [[0.0, 0.3, '#0c0d10'], [0.28, 0.38, SIXT_ORANGE]] as Array<[number, number, string]>) {
    const m = c === '#0c0d10' ? lens : new THREE.MeshStandardMaterial({ color: c, roughness: 0.08, metalness: 0.9 });
    add(box(0.06, 0.012, 0.045), m, tx - 0.036, 0.78, tz);
    add(box(0.06, 0.012, 0.045), m, tx + 0.036, 0.78, tz);
  }
  const chain = add(
    new THREE.TorusGeometry(0.075, 0.006, 6, 24),
    new THREE.MeshStandardMaterial({ color: '#e0b040', roughness: 0.2, metalness: 1 }),
    0.47,
    0.777,
    0.2
  );
  chain.rotation.x = Math.PI / 2;
  chain.scale.set(1, 1.35, 1);

  // colliders: glass walls (leaving the doorway open) and the display wall
  const cos = Math.cos(spot.yaw);
  const sin = Math.sin(spot.yaw);
  const solid = (lx: number, lz: number, hx: number, hz: number, hy = H / 2) => {
    physics.addStaticBox(spot.x + lx * cos + lz * sin, hy, spot.z - lx * sin + lz * cos, hx, hy, hz, 0.6, 0.05, spot.yaw);
  };
  solid(0, -D / 2, W / 2, 0.06);
  for (const sx of [-1, 1]) {
    solid((sx * W) / 2, 0, 0.06, D / 2);
    const fw = (W - DOOR) / 2;
    solid(sx * (DOOR / 2 + fw / 2), D / 2, fw / 2, 0.06);
  }
  solid(0, wallZ, 1.5, 0.08, 1.15);
  solid(railX, -0.125, 0.3, 0.9, 0.85);
  solid(shelfX, -0.15, 0.27, 0.86, 0.75);

  g.updateMatrixWorld(true);
  g.traverse((o) => {
    o.matrixAutoUpdate = false;
  });
  return g;
}
