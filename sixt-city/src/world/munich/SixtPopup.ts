import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { SpawnPose } from '../GameMap';
import { BAZAR_ODEONSPLATZ } from './munichLandmarks';

interface PopupOptions {
  /** parked fleet cars: marked bays */
  bays: SpawnPose[];
  /** shared world-space Y rotation for the wind direction so all SIXT and arch flags blow together */
  windYaw?: number;
}

const SIXT_ORANGE = '#ff5f00';
const LOGO_URL = '/sixt-logo.svg';
const LOGO_ASPECT = 1000 / 410;

let logoImage: Promise<HTMLImageElement> | null = null;

/** The SIXT logo asset (white wordmark, orange swoosh), rasterised large enough for signage */
function loadSixtLogo(): Promise<HTMLImageElement> {
  if (logoImage) return logoImage;
  logoImage = fetch(LOGO_URL)
    .then((r) => r.text())
    .then(
      (svg) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          // the asset has only a viewBox: give it a pixel size so every browser can draw it to a canvas
          const sized = svg.replace('<svg', '<svg width="1000" height="410"');
          const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
          const img = new Image();
          img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
          };
          img.onerror = reject;
          img.src = url;
        })
    );
  return logoImage;
}

/** Canvas texture that is painted once now and again as soon as the logo asset is loaded */
function logoTexture(
  w: number,
  h: number,
  paint: (ctx: CanvasRenderingContext2D, logo: HTMLImageElement | null) => void
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  paint(ctx, null);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  loadSixtLogo()
    .then((logo) => {
      paint(ctx, logo);
      t.needsUpdate = true;
    })
    .catch(() => undefined);
  return t;
}

function drawLogo(ctx: CanvasRenderingContext2D, logo: HTMLImageElement | null, cx: number, cy: number, width: number): void {
  const h = width / LOGO_ASPECT;
  if (logo) {
    ctx.drawImage(logo, cx - width / 2, cy - h / 2, width, h);
    return;
  }
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(h * 0.9)}px Inter, Arial Black, sans-serif`;
  ctx.fillText('SIXT', cx, cy);
}

/** Black sign board with the logo, a thin orange frame around it */
function signTexture(): THREE.CanvasTexture {
  return logoTexture(1024, 448, (ctx, logo) => {
    ctx.fillStyle = '#0b0b0d';
    ctx.fillRect(0, 0, 1024, 448);
    ctx.strokeStyle = SIXT_ORANGE;
    ctx.lineWidth = 10;
    ctx.strokeRect(9, 9, 1006, 430);
    drawLogo(ctx, logo, 512, 224, 820);
  });
}

/** Orange flag with a black band carrying the logo */
function flagTexture(): THREE.CanvasTexture {
  return logoTexture(512, 320, (ctx, logo) => {
    ctx.fillStyle = SIXT_ORANGE;
    ctx.fillRect(0, 0, 512, 320);
    ctx.fillStyle = '#0b0b0d';
    ctx.fillRect(0, 62, 512, 196);
    drawLogo(ctx, logo, 256, 160, 400);
  });
}

interface WindFlag {
  geo: THREE.PlaneGeometry;
  w: number;
  phase: number;
  zOffset: number;
}

/**
 * Double-sided cloth flag hanging from its left edge (front + back planes so the SIXT logo
 * reads left-to-right from both sides, never mirrored); vertices are moved by `waveFlags` every frame.
 */
function createFlag(w: number, h: number, mat: THREE.Material, flags: WindFlag[], phaseIndex: number): [THREE.Mesh, THREE.Mesh] {
  const phase = phaseIndex * 1.7;
  const frontGeo = new THREE.PlaneGeometry(w, h, 14, 6);
  frontGeo.translate(w / 2, 0, 0);
  const front = new THREE.Mesh(frontGeo, mat);
  flags.push({ geo: frontGeo, w, phase, zOffset: 0.002 });

  const backGeo = new THREE.PlaneGeometry(w, h, 14, 6);
  backGeo.rotateY(Math.PI);
  backGeo.translate(w / 2, 0, 0);
  const back = new THREE.Mesh(backGeo, mat);
  flags.push({ geo: backGeo, w, phase, zOffset: -0.002 });

  return [front, back];
}

function waveFlags(flags: WindFlag[], t: number): void {
  for (const f of flags) {
    const pos = f.geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const k = x / f.w; // 0 at the pole, 1 at the fly end
      const gust = 0.75 + 0.25 * Math.sin(t * 0.7 + f.phase);
      const z =
        k * gust * f.w * (0.16 * Math.sin(x * 4.2 - t * 6.2 + f.phase) + 0.07 * Math.sin(x * 9.0 - t * 9.5 + y * 2.4 + f.phase));
      pos.setZ(i, z + f.zOffset);
    }
    pos.needsUpdate = true;
    f.geo.computeVertexNormals();
  }
}

/**
 * SIXT station at Odeonsplatz: the Bazargebäude itself carries the branding (a logo attic on
 * its central pavilion, SIXT flags waving on the roof edge and on two masts by the passage),
 * and the parked fleet stands in orange-marked bays. `userData.animated` are the objects that
 * must stay out of a static bake, `userData.update` moves the flags.
 */
export function buildSixtPopup(physics: PhysicsWorld, o: PopupOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'SixtPopupStation';

  const orange = new THREE.MeshStandardMaterial({ color: SIXT_ORANGE, roughness: 0.45, metalness: 0.1 });
  const wall = new THREE.MeshStandardMaterial({ color: '#f2e6c4', roughness: 0.78, metalness: 0.02 });
  const trim = new THREE.MeshStandardMaterial({ color: '#faf6eb', roughness: 0.72, metalness: 0.02 });
  const gold = new THREE.MeshStandardMaterial({ color: '#f4c542', roughness: 0.35, metalness: 0.7 });

  // --- branding in the Bazargebäude's own frame (+z = its Odeonsplatz front)
  const B = BAZAR_ODEONSPLATZ;
  const brand = new THREE.Group();
  brand.position.set(B.x, 0, B.z);
  brand.rotation.y = B.yaw;
  g.add(brand);

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, shadow = true): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    brand.add(m);
    return m;
  };
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, shadow = true) =>
    add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, shadow);

  const zF = B.centerFrontZ;
  const roofY = B.centerEavesY;

  // attic above the central pavilion's cornice with the big SIXT logo, facing the square
  const atticW = 11.8;
  const atticH = 4.8;
  const zA = zF - 0.25;
  box(atticW, atticH, 1.0, wall, 0, roofY + atticH / 2, zA);
  box(atticW + 0.6, 0.3, 1.4, trim, 0, roofY + atticH + 0.15, zA);
  for (const sx of [-1, 1]) {
    box(0.5, atticH, 1.12, trim, sx * (atticW / 2 - 0.25), roofY + atticH / 2, zA, false);
    // scroll-like shoulders stepping down to the eaves
    box(1.6, atticH * 0.45, 0.8, wall, sx * (atticW / 2 + 0.8), roofY + atticH * 0.225, zA, false);
    box(1.9, 0.22, 1.0, trim, sx * (atticW / 2 + 0.8), roofY + atticH * 0.45 + 0.11, zA, false);
  }
  const logoW = atticW - 1.6;
  const logoH = logoW * (448 / 1024);
  const signMat = new THREE.MeshBasicMaterial({ map: signTexture(), color: new THREE.Color('#d6d7dc') });
  add(new THREE.PlaneGeometry(logoW, logoH), signMat, 0, roofY + atticH / 2, zA + 0.56, false).name = 'SixtBazarLogo';
  box(logoW + 0.2, logoH + 0.2, 0.1, orange, 0, roofY + atticH / 2, zA + 0.5, false);

  // --- SIXT flags in the wind (every SIXT flag & welcome-arch Bavarian flag shares one wind direction)
  const flags: WindFlag[] = [];
  const animated = new Set<THREE.Object3D>();
  const keepClear: Array<{ x: number; z: number; r: number }> = [];
  const flagMat = new THREE.MeshStandardMaterial({ map: flagTexture(), roughness: 0.75, side: THREE.FrontSide });
  const flagRotY = o.windYaw !== undefined ? o.windYaw - B.yaw : -1.771;
  let flagCount = 0;
  const flagpole = (x: number, baseY: number, z: number, height: number, fw: number, fh: number) => {
    add(new THREE.CylinderGeometry(0.05, 0.075, height, 8), trim, x, baseY + height / 2, z);
    add(new THREE.SphereGeometry(0.13, 8, 6), gold, x, baseY + height + 0.1, z, false);
    const [front, back] = createFlag(fw, fh, flagMat, flags, flagCount++);
    const fx = x + Math.cos(flagRotY) * 0.06;
    const fy = baseY + height - fh / 2 - 0.14;
    const fz = z - Math.sin(flagRotY) * 0.06;
    for (const side of [front, back]) {
      side.rotation.y = flagRotY;
      side.position.set(fx, fy, fz);
      brand.add(side);
      animated.add(side);
    }
    front.castShadow = true;
  };
  // along the pavilion's roof edge, either side of the attic
  for (const x of [-15.9, -12.3, -8.7, 8.7, 12.3, 15.9]) {
    box(0.55, 0.7, 0.55, trim, x, roofY + 0.35, zF, false);
    flagpole(x, roofY + 0.7, zF, 4.6, 2.7, 1.65);
  }
  // two tall masts on the pavement, flanking the central Hofgarten passage
  const cy = Math.cos(B.yaw);
  const sy = Math.sin(B.yaw);
  for (const x of [-7.33, 7.33]) {
    const z = zF + 2.4;
    const wx = B.x + x * cy + z * sy;
    const wz = B.z - x * sy + z * cy;
    box(0.6, 0.4, 0.6, trim, x, 0.2, z, false);
    flagpole(x, 0.4, z, 10, 3.2, 2.0);
    physics.addStaticBox(wx, 1.2, wz, 0.3, 1.2, 0.3, 0.6, 0.05, B.yaw);
    keepClear.push({ x: wx, z: wz, r: 1.2 });
  }
  // four symmetric promenade SIXT flags framing both corners of the central pavilion (x = ±17.1)
  // on both sides of Odeonsplatz (~5.1 m behind each kerb, road centerline at z ≈ 33.0),
  // blowing in the same wind as the building & arch flags
  for (const x of [-17.1, 17.1]) {
    for (const z of [zF + 11.0, zF + 35.0]) {
      const wx = B.x + x * cy + z * sy;
      const wz = B.z - x * sy + z * cy;
      box(0.5, 0.3, 0.5, trim, x, 0.15, z, false);
      flagpole(x, 0.3, z, 4.6, 2.3, 1.45);
      physics.addStaticBox(wx, 1.2, wz, 0.28, 1.2, 0.28, 0.6, 0.05, B.yaw);
      keepClear.push({ x: wx, z: wz, r: 1.2 });
    }
  }
  g.userData.animated = animated;
  g.userData.keepClear = keepClear;
  g.userData.update = (t: number) => waveFlags(flags, t);
  waveFlags(flags, 0);

  // --- orange bay markings around each parked car
  const lineMat = new THREE.MeshBasicMaterial({ color: SIXT_ORANGE, depthWrite: false });
  const bayW = 2.5;
  const bayL = 6.0;
  const lw = 0.22; // wide enough to stay unbroken when seen flat across the street
  for (const bay of o.bays) {
    const b = new THREE.Group();
    b.position.set(bay.x, 0.035, bay.z);
    b.rotation.y = bay.yaw;
    const parts: Array<[number, number, number, number]> = [
      [-bayW / 2, 0, lw, bayL],
      [bayW / 2, 0, lw, bayL],
      [0, -bayL / 2, bayW, lw],
      [0, bayL / 2, bayW, lw],
    ];
    for (const [px, pz, w, l] of parts) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), lineMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(px, 0, pz);
      m.renderOrder = 7;
      b.add(m);
    }
    g.add(b);
  }

  return g;
}
