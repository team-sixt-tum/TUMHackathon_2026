import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { buildChunkedInstances, withStickerLabel } from './chunkedInstances';
import { EdgePlaza } from './edgeBuildings';
import { Geo, hash } from './geometry';
import {
  createPalmCrownGeometry,
  createPalmFrondMaterial,
  createPalmTrunkGeometry,
  PALM_TIP_LOCAL,
} from './viceCityProps';

/**
 * Builds the 3D architectural & urban-design props for all road-end turnaround plazas:
 *  - Circular turnaround Rondell islands (raised granite curb ring, lush emerald turf,
 *    sculpted turquoise tiered Munich fountains or tropical Vice-City palm oases)
 *  - Curved rows of classic Munich granite bollards (with Rapier colliders so cars stop
 *    smoothly before the pedestrian promenade without hitting building walls or invisible air)
 *  - Limestone planter boxes with clipped greenery, warm European café umbrellas,
 *    and golden globe plaza lanterns
 *  - Bespoke 3D arched Palais loggia / Munich Torbogen portals mounted flush on the
 *    front facade of every street-closing border building
 */
export function buildEdgePlazaProps(
  plazas: EdgePlaza[],
  physics: PhysicsWorld,
  windUniform: { value: number }
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'EdgePlazas';
  if (!plazas.length) return group;

  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const v = new THREE.Vector3();
  const up = THREE.Object3D.DEFAULT_UP;

  // --- 1. Munich granite bollards along curved promenade curbs (instanced + Rapier cylinder colliders)
  const bollardBodyGeo = new THREE.CylinderGeometry(0.145, 0.17, 0.88, 8);
  bollardBodyGeo.translate(0, 0.44, 0);
  const bollardBandGeo = new THREE.CylinderGeometry(0.156, 0.156, 0.11, 8);
  bollardBandGeo.translate(0, 0.72, 0);
  const bollardCapGeo = new THREE.SphereGeometry(0.145, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.55);
  bollardCapGeo.translate(0, 0.88, 0);

  const graniteMat = new THREE.MeshStandardMaterial({ color: '#8f8b85', roughness: 0.78, metalness: 0.08 });
  const accentBandMat = new THREE.MeshStandardMaterial({
    color: '#ff6a1a',
    emissive: '#ff5500',
    emissiveIntensity: 0.35,
    roughness: 0.35,
    metalness: 0.15,
  });
  const capMat = new THREE.MeshStandardMaterial({ color: '#d8d2c7', roughness: 0.55, metalness: 0.25 });

  const bollardInstances: Array<{ matrices: THREE.Matrix4[] }> = [];
  for (const p of plazas) {
    for (const b of p.bollards) {
      const m = new THREE.Matrix4().makeTranslation(b.x, 0, b.z);
      bollardInstances.push({ matrices: [m, m, m] });
      // Solid static cylinder so cars smoothly stop at the curved promenade edge
      physics.addStaticCylinder(b.x, 0.55, b.z, 0.55, 0.22, 0.4);
    }
  }
  if (bollardInstances.length) {
    group.add(
      withStickerLabel(buildChunkedInstances(
        [
          { geometry: bollardBodyGeo, material: graniteMat, castShadow: true, receiveShadow: true },
          { geometry: bollardBandGeo, material: accentBandMat, castShadow: false, receiveShadow: false },
          { geometry: bollardCapGeo, material: capMat, castShadow: false, receiveShadow: false },
        ],
        bollardInstances
      ), 'Poller')
    );
  }

  // --- 2. Limestone planter boxes with clipped hedges (instanced)
  const planterBoxGeo = new THREE.BoxGeometry(2.0, 0.68, 0.92);
  planterBoxGeo.translate(0, 0.34, 0);
  const planterTrimGeo = new THREE.BoxGeometry(2.14, 0.12, 1.06);
  planterTrimGeo.translate(0, 0.68, 0);
  const hedgeGeo = new THREE.BoxGeometry(1.76, 0.58, 0.74);
  hedgeGeo.translate(0, 0.95, 0);

  const limestoneMat = new THREE.MeshStandardMaterial({ color: '#e5ddd0', roughness: 0.84, metalness: 0.02 });
  const limestoneTrimMat = new THREE.MeshStandardMaterial({ color: '#f0eadf', roughness: 0.78, metalness: 0.02 });
  const hedgeMat = new THREE.MeshStandardMaterial({ color: '#398a4c', roughness: 0.9, metalness: 0 });

  const planterInstances: Array<{ matrices: THREE.Matrix4[] }> = [];
  for (const p of plazas) {
    for (const pl of p.planters) {
      q.setFromAxisAngle(up, pl.yaw);
      const m = new THREE.Matrix4().compose(v.set(pl.x, 0, pl.z), q, s.set(1, 1, 1));
      planterInstances.push({ matrices: [m, m, m] });
    }
  }
  if (planterInstances.length) {
    group.add(
      withStickerLabel(buildChunkedInstances(
        [
          { geometry: planterBoxGeo, material: limestoneMat, castShadow: true, receiveShadow: true },
          { geometry: planterTrimGeo, material: limestoneTrimMat, castShadow: false, receiveShadow: true },
          { geometry: hedgeGeo, material: hedgeMat, castShadow: true, receiveShadow: false },
        ],
        planterInstances
      ), 'Pflanzkübel')
    );
  }

  // --- 3. Cozy European sidewalk café umbrellas on wide forecourt wings (instanced)
  const umbPoleGeo = new THREE.CylinderGeometry(0.035, 0.045, 2.55, 6);
  umbPoleGeo.translate(0, 1.275, 0);
  const umbCanopyGeo = new THREE.ConeGeometry(1.45, 0.58, 8);
  umbCanopyGeo.translate(0, 2.55, 0);
  const umbTableGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.06, 10);
  umbTableGeo.translate(0, 0.78, 0);

  const poleMat = new THREE.MeshStandardMaterial({ color: '#2b2d32', roughness: 0.5, metalness: 0.6 });
  const canopyMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
  const tableMat = new THREE.MeshStandardMaterial({ color: '#f2ece2', roughness: 0.65, metalness: 0.05 });

  const UMBRELLA_COLORS = [
    new THREE.Color('#f4ede1'), // warm cream
    new THREE.Color('#d86544'), // Munich terracotta
    new THREE.Color('#2794d4'), // Bavarian sky blue
  ];
  const umbInstances: Array<{ matrices: THREE.Matrix4[]; color: THREE.Color }> = [];
  for (const p of plazas) {
    for (const u of p.umbrellas) {
      const yaw = hash(Math.round(u.x * 10 + u.z * 7)) * Math.PI * 2;
      q.setFromAxisAngle(up, yaw);
      const m = new THREE.Matrix4().compose(v.set(u.x, 0, u.z), q, s.set(1, 1, 1));
      umbInstances.push({ matrices: [m, m, m], color: UMBRELLA_COLORS[u.colorIdx % UMBRELLA_COLORS.length] });
    }
  }
  if (umbInstances.length) {
    group.add(
      withStickerLabel(buildChunkedInstances(
        [
          { geometry: umbPoleGeo, material: poleMat, castShadow: false, receiveShadow: false },
          { geometry: umbCanopyGeo, material: canopyMat, castShadow: true, receiveShadow: false, useInstanceColor: true },
          { geometry: umbTableGeo, material: tableMat, castShadow: false, receiveShadow: true },
        ],
        umbInstances
      ), 'Sonnenschirm')
    );
  }

  // --- 4. Warm golden globe plaza lanterns framing every road-end forecourt (instanced)
  const lampPostGeo = new THREE.CylinderGeometry(0.06, 0.1, 4.1, 6);
  lampPostGeo.translate(0, 2.05, 0);
  const lampBaseGeo = new THREE.CylinderGeometry(0.18, 0.24, 0.65, 6);
  lampBaseGeo.translate(0, 0.325, 0);
  const lampGlobeGeo = new THREE.SphereGeometry(0.27, 10, 8);
  lampGlobeGeo.translate(0, 4.28, 0);

  const ironMat = new THREE.MeshStandardMaterial({ color: '#24292e', roughness: 0.55, metalness: 0.65 });
  const globeMat = new THREE.MeshStandardMaterial({
    color: '#fff4d8',
    emissive: '#ffca72',
    emissiveIntensity: 0.95,
    roughness: 0.25,
  });

  const lampInstances: Array<{ matrices: THREE.Matrix4[] }> = [];
  for (const p of plazas) {
    for (const l of p.lamps) {
      const m = new THREE.Matrix4().makeTranslation(l.x, 0, l.z);
      lampInstances.push({ matrices: [m, m, m] });
    }
  }
  if (lampInstances.length) {
    group.add(
      withStickerLabel(buildChunkedInstances(
        [
          { geometry: lampPostGeo, material: ironMat, castShadow: true, receiveShadow: false },
          { geometry: lampBaseGeo, material: ironMat, castShadow: false, receiveShadow: false },
          { geometry: lampGlobeGeo, material: globeMat, castShadow: false, receiveShadow: false },
        ],
        lampInstances
      ), 'Laterne')
    );
  }

  // --- 5. Central Turnaround Rondell Islands (merged static mesh + turquoise fountain / palm clusters!)
  const rondellGeo = new Geo(false);
  const fountainWaterGeo = new Geo(false);
  const palmInstances: Array<{ matrices: THREE.Matrix4[]; color: THREE.Color }> = [];

  const cCurb = new THREE.Color('#cfc8be');
  const cTurf = new THREE.Color('#3b9b52');
  const cStone = new THREE.Color('#e3dacb');
  const cStoneTrim = new THREE.Color('#efe8db');
  const cWater = new THREE.Color('#2ae0ec');

  const addCyl = (
    geo: Geo,
    cx: number,
    cz: number,
    y0: number,
    y1: number,
    rBot: number,
    rTop: number,
    col: THREE.Color,
    segs = 20,
    capTop = true
  ) => {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const nx = (c0 + c1) * 0.5;
      const nz = (s0 + s1) * 0.5;
      geo.tri(
        cx + c0 * rBot, y0, cz + s0 * rBot,
        cx + c1 * rBot, y0, cz + s1 * rBot,
        cx + c1 * rTop, y1, cz + s1 * rTop,
        col, nx, 0, nz
      );
      geo.tri(
        cx + c0 * rBot, y0, cz + s0 * rBot,
        cx + c1 * rTop, y1, cz + s1 * rTop,
        cx + c0 * rTop, y1, cz + s0 * rTop,
        col, nx, 0, nz
      );
      if (capTop) {
        geo.tri(
          cx, y1, cz,
          cx + c0 * rTop, y1, cz + s0 * rTop,
          cx + c1 * rTop, y1, cz + s1 * rTop,
          col, 0, 1, 0
        );
      }
    }
  };

  for (const p of plazas) {
    const rd = p.rondell;
    if (!rd) continue;
    const { x, z, radius, hasFountain } = rd;

    // Physics collider slightly inset inside the stone curb so cars glance smoothly around the rondell
    physics.addStaticCylinder(x, 0.9, z, 0.9, radius - 0.15, 0.45);

    // Outer stepped granite island curb + lush raised emerald turf
    addCyl(rondellGeo, x, z, 0.0, 0.34, radius, radius - 0.06, cCurb, 24, true);
    // the island carries a bespoke landmark fountain (munichLandmarks): just the curb plinth here
    if (rd.bespokeFountain) continue;
    addCyl(rondellGeo, x, z, 0.34, 0.42, radius - 0.35, radius - 0.42, cTurf, 20, true);

    if (hasFountain) {
      // Sculpted Munich-style tiered limestone fountain with glowing turquoise basin
      const basinR = Math.min(2.35, radius * 0.64);
      addCyl(rondellGeo, x, z, 0.4, 1.05, basinR, basinR, cStone, 18, true);
      addCyl(rondellGeo, x, z, 1.05, 1.18, basinR + 0.12, basinR + 0.12, cStoneTrim, 18, true);
      // Glowing turquoise water disc inside main basin
      addCyl(fountainWaterGeo, x, z, 1.06, 1.11, basinR - 0.18, basinR - 0.18, cWater, 16, true);
      // Central carved pedestal + upper bowl + finial plume
      addCyl(rondellGeo, x, z, 1.1, 2.35, 0.45, 0.34, cStoneTrim, 12, true);
      addCyl(rondellGeo, x, z, 2.35, 2.68, 0.72, 1.08, cStone, 14, true);
      addCyl(fountainWaterGeo, x, z, 2.66, 2.71, 0.96, 0.96, cWater, 14, true);
      addCyl(rondellGeo, x, z, 2.68, 3.45, 0.24, 0.14, cStoneTrim, 10, true);
      // Soft shimmering water spray cone
      addCyl(fountainWaterGeo, x, z, 2.7, 4.1, 0.42, 0.05, cWater, 10, false);
    } else {
      // Tropical Vice-City palm cluster oasis (3 gracefully angled palms on a sculpted mound)
      addCyl(rondellGeo, x, z, 0.4, 0.78, radius * 0.72, radius * 0.45, cTurf, 16, true);
      const tip = new THREE.Vector3();
      for (let k = 0; k < 3; k++) {
        const ang = (k / 3) * Math.PI * 2 + hash(p.id * 17 + k) * 0.6;
        const offR = radius * 0.28;
        const px = x + Math.cos(ang) * offR;
        const pz = z + Math.sin(ang) * offR;
        const scaleXZ = 0.76 + hash(p.id * 29 + k) * 0.22;
        const scaleY = 0.72 + hash(p.id * 37 + k) * 0.3;
        q.setFromAxisAngle(up, ang);
        const trunk = new THREE.Matrix4().compose(v.set(px, 0.55, pz), q, s.set(scaleXZ, scaleY, scaleXZ));
        tip.set(PALM_TIP_LOCAL.x * scaleXZ, PALM_TIP_LOCAL.y * scaleY + 0.55, 0).applyQuaternion(q);
        const crown = new THREE.Matrix4().compose(
          v.set(px + tip.x, tip.y, pz + tip.z),
          q,
          s.setScalar(0.84 + hash(p.id * 43 + k) * 0.22)
        );
        const col = new THREE.Color().setHSL(0.3 + hash(p.id * 11 + k) * 0.07, 0.56, 0.32);
        palmInstances.push({ matrices: [trunk, crown], color: col });
      }
    }
  }

  if (rondellGeo.n) {
    const m = new THREE.Mesh(
      rondellGeo.build(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.03 })
    );
    m.castShadow = true;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  if (fountainWaterGeo.n) {
    const m = new THREE.Mesh(
      fountainWaterGeo.build(),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        emissive: 0x0f8ca0,
        emissiveIntensity: 0.55,
        roughness: 0.1,
        metalness: 0.3,
      })
    );
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  if (palmInstances.length) {
    const trunkG = createPalmTrunkGeometry();
    const crownG = createPalmCrownGeometry();
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#8a6850', roughness: 0.9 });
    const frondMat = createPalmFrondMaterial(windUniform);
    group.add(
      withStickerLabel(buildChunkedInstances(
        [
          { geometry: trunkG, material: trunkMat, castShadow: true, receiveShadow: false },
          { geometry: crownG, material: frondMat, castShadow: false, receiveShadow: false, useInstanceColor: true },
        ],
        palmInstances
      ), 'Palme')
    );
  }

  // --- 6. Bespoke 3D architectural arched Palais loggia / Munich Torbogen portals on street-closing facades
  const portalGeo = new Geo(false);
  const cPortalStone = new THREE.Color('#eee6d8');
  const cPortalTrim = new THREE.Color('#dfd5c3');
  const cPortalDoor = new THREE.Color('#3b2c25');
  const cPortalRecess = new THREE.Color('#221d24');

  const addLocalBox = (
    geo: Geo,
    ox: number,
    oz: number,
    cosY: number,
    sinY: number,
    lx: number,
    ly: number,
    lz: number,
    sx: number,
    sy: number,
    sz: number,
    col: THREE.Color
  ) => {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const toW = (x: number, y: number, z: number): [number, number, number] => [
      ox + x * cosY + z * sinY,
      y,
      oz - x * sinY + z * cosY,
    ];
    const quad = (a: number[], b: number[], c: number[], d: number[], nx: number, ny: number, nz: number) => {
      const wnx = nx * cosY + nz * sinY;
      const wnz = -nx * sinY + nz * cosY;
      geo.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], col, wnx, ny, wnz);
      geo.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], col, wnx, ny, wnz);
    };
    const fbl = toW(lx - hx, ly - hy, lz + hz);
    const fbr = toW(lx + hx, ly - hy, lz + hz);
    const ftr = toW(lx + hx, ly + hy, lz + hz);
    const ftl = toW(lx - hx, ly + hy, lz + hz);
    const bbl = toW(lx - hx, ly - hy, lz - hz);
    const bbr = toW(lx + hx, ly - hy, lz - hz);
    const btr = toW(lx + hx, ly + hy, lz - hz);
    const btl = toW(lx - hx, ly + hy, lz - hz);
    quad(fbl, fbr, ftr, ftl, 0, 0, 1);
    quad(bbr, bbl, btl, btr, 0, 0, -1);
    quad(fbr, bbr, btr, ftr, 1, 0, 0);
    quad(bbl, fbl, ftl, btl, -1, 0, 0);
    quad(ftl, ftr, btr, btl, 0, 1, 0);
  };

  for (const p of plazas) {
    const pt = p.portal;
    if (!pt) continue;
    const cosY = Math.cos(pt.yaw);
    const sinY = Math.sin(pt.yaw);
    const W = pt.width;
    const H = pt.height;

    if (pt.isGrand) {
      // Grand Munich Palais tri-bay classical portico projecting 0.7m in front of the facade
      const depth = 0.82;
      const pierCount = 4;
      const pierW = 0.72;
      // Dark recessed triple-arch loggia backing panel
      addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, 0, H * 0.45, 0.14, W - 0.5, H * 0.88, 0.22, cPortalRecess);
      // Warm arched wooden double-doors in the center bay
      addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, 0, H * 0.34, 0.26, W * 0.28, H * 0.68, 0.16, cPortalDoor);
      // Four projecting limestone pilasters with bases & capitals
      for (let i = 0; i < pierCount; i++) {
        const px = -W * 0.5 + pierW * 0.5 + (i / (pierCount - 1)) * (W - pierW);
        addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, px, H * 0.44, depth * 0.5, pierW, H * 0.88, depth, cPortalStone);
        addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, px, 0.3, depth * 0.55, pierW + 0.18, 0.6, depth + 0.14, cPortalTrim);
        addLocalBox(
          portalGeo,
          pt.x,
          pt.z,
          cosY,
          sinY,
          px,
          H * 0.86,
          depth * 0.55,
          pierW + 0.2,
          0.32,
          depth + 0.16,
          cPortalTrim
        );
      }
      // Classical entablature + projecting cornice balcony atop the portico
      addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, 0, H * 0.94, depth * 0.52, W + 0.4, 0.72, depth + 0.16, cPortalStone);
      addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, 0, H + 0.16, depth * 0.62, W + 0.9, 0.34, depth + 0.38, cPortalTrim);
    } else {
      // Classic Munich Torbogen (courtyard carriage archway + heavy timber doors + keystone lintel)
      const depth = 0.58;
      const jambW = 0.56;
      addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, 0, H * 0.45, 0.16, W - 0.6, H * 0.86, 0.2, cPortalDoor);
      for (const sx of [-1, 1]) {
        addLocalBox(
          portalGeo,
          pt.x,
          pt.z,
          cosY,
          sinY,
          sx * (W * 0.5 - jambW * 0.5),
          H * 0.45,
          depth * 0.5,
          jambW,
          H * 0.9,
          depth,
          cPortalStone
        );
      }
      // Stepped stone architrave + keystone cornice
      addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, 0, H * 0.92, depth * 0.52, W + 0.26, 0.55, depth + 0.1, cPortalStone);
      addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, 0, H + 0.08, depth * 0.62, W + 0.6, 0.26, depth + 0.26, cPortalTrim);
      addLocalBox(portalGeo, pt.x, pt.z, cosY, sinY, 0, H * 0.9, depth * 0.66, 0.52, 0.74, 0.28, cPortalTrim);
    }
  }

  if (portalGeo.n) {
    const m = new THREE.Mesh(
      portalGeo.build(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.03 })
    );
    m.castShadow = true;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    group.add(m);
  }

  return group;
}
