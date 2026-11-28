import { perfOff } from '../../perfFlags';
import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { canvasTexture, Ring } from './geometry';
import { ParkedCarBatch } from '../../vehicles/ParkedCarBatch';

export interface MunichLandmarksResult {
  group: THREE.Group;
  update: (elapsedTime: number) => void;
  landmarks: Array<{ n: string; x: number; z: number }>;
  /** Circular zones (x, z, r) to keep clear of generic street lamps/trees */
  keepClearZones: Array<{ x: number; z: number; r: number }>;
  /** meshes moved by update() every frame (their matrices must stay live) */
  animated: Set<THREE.Object3D>;
  /** called every frame with the camera position (e.g. distant skyline landmarks) */
  onCamera?: (cameraPosition: THREE.Vector3) => void;
}

export interface MunichLandmarksOptions {
  physics: PhysicsWorld;
  waterPolys: Array<{ o: Ring; hs?: Ring[] }>;
  isFree: (x: number, z: number, r: number) => boolean;
  onCarriageway: (x: number, z: number) => boolean;
  /** turnaround island behind the Siegestor (Leopoldstraße): gets a Gärtner-Brunnen sized to it */
  siegestorRondell?: { x: number; z: number; radius: number } | null;
}

/**
 * OSM building IDs replaced by bespoke architectural landmarks (plus broken OSM parts like the
 * 16.2m solid block where the Feldherrnhalle staircase should be).
 */
export const REPLACED_BUILDING_IDS = new Set<number>([
  25505402, // Feldherrnhalle main hall
  312008138, // Feldherrnhalle staircase (wrongly extruded to 16.2 m in OSM)
  22727580, // Siegestor
  918330976, // Reiterstandbild König Ludwig I. am Odeonsplatz
  150797475, // Dianatempel im Hofgarten
  477871713, // Floating 27.5m red OSM roof canopy hovering above LMU Hauptgebäude
  477871709, // Floating 4m brown OSM roof artifact along LMU south wing
  // St. Ludwig (Ludwigskirche) — replaced by full bespoke 3D Neo-Romanesque church + twin 71m towers + arcades
  25440202,
  580947520,
  580947521,
  358879139,
  358879140,
  580947522,
  124735806,
  124735810,
  // Theatinerkirche St. Kajetan — replaced by full bespoke 3D Baroque church + twin volute towers + 71m crossing dome
  25514390,
  312008156,
  312008157,
  497670959,
  1193085484,
  // Bazargebäude am Odeonsplatz (all 5 symmetrical Leo von Klenze wings incl. Café Tambosi)
  124731776,
  25503949,
  98344459,
  286825217,
  25503947,
  373507647, // Floating OSM U-Bahn entrance roof slab hovering in front of Café Tambosi / Odeonsplatz
]);

interface FountainParticleSpec {
  tier: 0 | 1 | 2 | 3; // 0 = top geyser, 1 = upper cascade, 2 = lower cascade, 3 = basin splash mist
  angle: number;
  phase: number;
  speed: number;
  radialJitter: number;
  outVel: number;
  upVel: number;
}

interface FountainParticleSystem {
  positions: Float32Array;
  attr: THREE.BufferAttribute;
  specs: FountainParticleSpec[];
}

export interface AnimatedWater {
  plumes: Array<{ mesh: THREE.Mesh; baseY: number; baseScaleY: number; phase: number; amp: number }>;
  veils: Array<{ mesh: THREE.Mesh; phase: number }>;
  rings: Array<{ mesh: THREE.Mesh; phase: number }>;
  scrollTextures: Array<{ tex: THREE.Texture; speedY: number; speedX: number }>;
  particles: FountainParticleSystem[];
}

/** Procedurally generates a seamless falling-water curtain texture with vertical white streaks & droplets */
function createWaterfallTexture(seedStart: number, density: number): THREE.CanvasTexture {
  const tex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      let seed = seedStart;
      const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      // Subtle misty base sheet
      const grad = ctx.createLinearGradient(0, 0, 0, s);
      grad.addColorStop(0, 'rgba(240, 250, 255, 0.28)');
      grad.addColorStop(0.5, 'rgba(235, 248, 255, 0.16)');
      grad.addColorStop(1, 'rgba(245, 252, 255, 0.30)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, s, s);

      // Vertical pouring water streams & frothy rivulets (wrapped vertically for seamless scrolling)
      for (let i = 0; i < density; i++) {
        const x = rnd() * s;
        const y = rnd() * s;
        const w = 1.0 + rnd() * 2.8;
        const h = 28 + rnd() * 95;
        const alpha = 0.22 + rnd() * 0.55;
        const g = ctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, `rgba(255,255,255,0)`);
        g.addColorStop(0.2, `rgba(245,252,255,${alpha})`);
        g.addColorStop(0.8, `rgba(255,255,255,${alpha * 0.85})`);
        g.addColorStop(1, `rgba(255,255,255,0)`);
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, h);
        if (y + h > s) ctx.fillRect(x, y - s, w, h);
      }

      // Sparkling droplets & white foam flecks
      for (let i = 0; i < density * 3; i++) {
        const x = rnd() * s;
        const y = rnd() * s;
        const rx = 0.7 + rnd() * 1.8;
        const ry = rx * (1.4 + rnd() * 2.2);
        ctx.fillStyle = `rgba(255, 255, 255, ${0.35 + rnd() * 0.55})`;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    true
  );
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Soft round white water droplet sprite texture for THREE.Points */
function createDropletTexture(): THREE.CanvasTexture {
  return canvasTexture(
    64,
    (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const r = s / 2;
      const g = ctx.createRadialGradient(r, r, 1, r, r, r);
      g.addColorStop(0, 'rgba(255, 255, 255, 1)');
      g.addColorStop(0.42, 'rgba(240, 250, 255, 0.82)');
      g.addColorStop(1, 'rgba(220, 244, 255, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    },
    false
  );
}

/* ================================================================ shared materials */

export function createMaterials() {
  const limestone = new THREE.MeshStandardMaterial({ color: '#ddd2bc', roughness: 0.84, metalness: 0.02 });
  const limestoneTrim = new THREE.MeshStandardMaterial({ color: '#ebe3d2', roughness: 0.78, metalness: 0.02 });
  const limestoneDark = new THREE.MeshStandardMaterial({ color: '#bfb59e', roughness: 0.88, metalness: 0.02 });
  const granite = new THREE.MeshStandardMaterial({ color: '#8f8b83', roughness: 0.88, metalness: 0.03 });
  const graniteLight = new THREE.MeshStandardMaterial({ color: '#a8a49b', roughness: 0.84, metalness: 0.03 });
  const marble = new THREE.MeshStandardMaterial({ color: '#efeae0', roughness: 0.55, metalness: 0.04 });
  const redMarble = new THREE.MeshStandardMaterial({ color: '#8b463d', roughness: 0.42, metalness: 0.08 });
  const bronze = new THREE.MeshStandardMaterial({ color: '#2b473e', roughness: 0.38, metalness: 0.68 });
  const darkIron = new THREE.MeshStandardMaterial({ color: '#222826', roughness: 0.5, metalness: 0.65 });
  const copperGreen = new THREE.MeshStandardMaterial({ color: '#58937e', roughness: 0.46, metalness: 0.36 });
  // Luminous verdigris turquoise-green copper patina of the real LMU twin fountains
  const lmuVerdigris = new THREE.MeshStandardMaterial({ color: '#56b894', roughness: 0.42, metalness: 0.32 });
  const lmuVerdigrisDark = new THREE.MeshStandardMaterial({ color: '#459e7d', roughness: 0.48, metalness: 0.35 });
  const roofTerracotta = new THREE.MeshStandardMaterial({ color: '#9b4d37', roughness: 0.85, metalness: 0.02 });
  const gold = new THREE.MeshStandardMaterial({ color: '#e8bc44', roughness: 0.24, metalness: 0.88 });
  const waterSurface = new THREE.MeshStandardMaterial({
    color: '#20d8e0',
    emissive: '#0c7c92',
    emissiveIntensity: 0.55,
    roughness: 0.08,
    metalness: 0.28,
    transparent: true,
    opacity: 0.9,
  });
  const waterJet = new THREE.MeshStandardMaterial({
    color: '#dffeff',
    emissive: '#6ef0ff',
    emissiveIntensity: 0.52,
    roughness: 0.14,
    metalness: 0.05,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const waterFoam = new THREE.MeshBasicMaterial({
    color: '#f2fcff',
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const wfTexOuter = createWaterfallTexture(1337, 130);
  wfTexOuter.repeat.set(5, 1.4);
  const wfTexInner = createWaterfallTexture(4219, 105);
  wfTexInner.repeat.set(4, 1.2);
  const dropletTex = createDropletTexture();

  const waterfallOuter = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#d8f1f8',
    emissiveIntensity: 0.28,
    map: wfTexOuter,
    roughness: 0.18,
    metalness: 0.05,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const waterfallInner = new THREE.MeshStandardMaterial({
    color: '#f4fbff',
    emissive: '#c8ebf5',
    emissiveIntensity: 0.24,
    map: wfTexInner,
    roughness: 0.2,
    metalness: 0.05,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const dropletMat = new THREE.PointsMaterial({
    color: '#ffffff',
    map: dropletTex,
    size: 0.24,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });

  return {
    limestone,
    limestoneTrim,
    limestoneDark,
    granite,
    graniteLight,
    marble,
    redMarble,
    bronze,
    darkIron,
    copperGreen,
    lmuVerdigris,
    lmuVerdigrisDark,
    roofTerracotta,
    gold,
    waterSurface,
    waterJet,
    waterFoam,
    wfTexOuter,
    wfTexInner,
    waterfallOuter,
    waterfallInner,
    dropletMat,
  };
}

export type Materials = ReturnType<typeof createMaterials>;

export function castReceive<T extends THREE.Object3D>(obj: T, cast = true, receive = true): T {
  obj.traverse((c) => {
    if (c instanceof THREE.Mesh) {
      c.castShadow = cast;
      c.receiveShadow = receive;
    }
  });
  return obj;
}

/** Creates an extruded wall block with a semicircular arched opening cut out of the bottom */
export function createArchSpandrel(
  width: number,
  totalHeight: number,
  archHalfW: number,
  springY: number,
  depth: number,
  material: THREE.Material
): THREE.Mesh {
  const hw = width / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(-archHalfW, 0);
  shape.lineTo(-archHalfW, springY);
  shape.absarc(0, springY, archHalfW, Math.PI, 0, true);
  shape.lineTo(archHalfW, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, totalHeight);
  shape.lineTo(-hw, totalHeight);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 18 });
  geom.translate(0, 0, -depth / 2);
  return new THREE.Mesh(geom, material);
}

/** Creates a projecting semicircular archivolt molding frame around an arch */
export function createArchivolt(
  archHalfW: number,
  thickness: number,
  depth: number,
  material: THREE.Material
): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, archHalfW + thickness, Math.PI, 0, true);
  shape.lineTo(archHalfW, 0);
  shape.absarc(0, 0, archHalfW, 0, Math.PI, false);
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 18 });
  geom.translate(0, 0, -depth / 2);
  return new THREE.Mesh(geom, material);
}

/** Classical column with plinth, base torus, tapered shaft, and Corinthian-style capital */
export function createClassicalColumn(
  height: number,
  radius: number,
  matShaft: THREE.Material,
  matTrim: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  const baseH = Math.min(0.45, height * 0.06);
  const capH = Math.min(0.75, height * 0.09);
  const shaftH = Math.max(0.5, height - baseH - capH);

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(radius * 2.5, baseH * 0.65, radius * 2.5), matTrim);
  plinth.position.y = baseH * 0.325;
  g.add(plinth);

  const torus = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.15, radius * 1.25, baseH * 0.35, 12), matTrim);
  torus.position.y = baseH * 0.825;
  g.add(torus);

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.88, radius, shaftH, 14), matShaft);
  shaft.position.y = baseH + shaftH / 2;
  g.add(shaft);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.18, radius * 0.9, capH * 0.65, 12), matTrim);
  neck.position.y = baseH + shaftH + capH * 0.325;
  g.add(neck);

  const abacus = new THREE.Mesh(new THREE.BoxGeometry(radius * 2.55, capH * 0.35, radius * 2.55), matTrim);
  abacus.position.y = baseH + shaftH + capH * 0.825;
  g.add(abacus);

  return g;
}

/** Sculpted classical standing statue silhouette (pedestal + robed figure) */
export function createStatueOnPedestal(
  pedH: number,
  statueH: number,
  pedMat: THREE.Material,
  statueMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.35, 1.45), pedMat);
  base.position.y = 0.175;
  g.add(base);

  const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.05, pedH - 0.65, 1.05), pedMat);
  shaft.position.y = 0.35 + (pedH - 0.65) / 2;
  g.add(shaft);

  const cap = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.3, 1.35), pedMat);
  cap.position.y = pedH - 0.15;
  g.add(cap);

  const y0 = pedH;
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.18, 10), statueMat);
  plinth.position.y = y0 + 0.09;
  g.add(plinth);

  const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, statueH * 0.45, 10), statueMat);
  lower.position.y = y0 + 0.18 + statueH * 0.225;
  g.add(lower);

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, statueH * 0.35, 10), statueMat);
  torso.position.y = y0 + 0.18 + statueH * 0.62;
  g.add(torso);

  const head = new THREE.Mesh(new THREE.SphereGeometry(statueH * 0.095, 10, 8), statueMat);
  head.position.y = y0 + 0.18 + statueH * 0.87;
  g.add(head);

  // raised arm / cloak gesture
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, statueH * 0.28, 7), statueMat);
  arm.position.set(0.26, y0 + 0.18 + statueH * 0.72, 0.14);
  arm.rotation.set(0.45, 0, -0.5);
  g.add(arm);

  return g;
}

/** Sculpted Bavarian lion silhouette (for Feldherrnhalle stairs & Siegestor Quadriga) */
export function createLion(scale: number, material: THREE.Material, seated = false): THREE.Group {
  const g = new THREE.Group();
  if (seated) {
    // proud seated heraldic lion (Feldherrnhalle style)
    const haunch = new THREE.Mesh(new THREE.SphereGeometry(0.52, 10, 8), material);
    haunch.scale.set(0.85, 0.9, 1.15);
    haunch.position.set(0, 0.48, -0.45);
    g.add(haunch);

    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.4, 1.15, 10), material);
    chest.position.set(0, 0.82, 0.12);
    chest.rotation.x = 0.28;
    g.add(chest);

    const mane = new THREE.Mesh(new THREE.SphereGeometry(0.48, 10, 8), material);
    mane.scale.set(0.95, 1.05, 0.95);
    mane.position.set(0, 1.32, 0.35);
    g.add(mane);

    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.32, 0.46), material);
    snout.position.set(0, 1.28, 0.68);
    g.add(snout);

    for (const sx of [-0.24, 0.24]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.11, 0.88, 8), material);
      leg.position.set(sx, 0.44, 0.52);
      g.add(leg);
      const paw = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.36), material);
      paw.position.set(sx, 0.07, 0.68);
      g.add(paw);
    }
  } else {
    // striding bronze lion (Siegestor Quadriga)
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.32, 1.45, 10), material);
    body.rotation.x = Math.PI / 2;
    body.position.set(0, 0.78, 0);
    g.add(body);

    const mane = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), material);
    mane.position.set(0, 0.95, 0.65);
    g.add(mane);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.28, 0.38), material);
    head.position.set(0, 0.94, 0.96);
    g.add(head);

    const legs: Array<[number, number, number]> = [
      [-0.2, 0.48, 0.12],
      [0.2, 0.48, -0.18],
      [-0.2, -0.48, -0.15],
      [0.2, -0.48, 0.14],
    ];
    for (const [lx, lz, rx] of legs) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.08, 0.76, 7), material);
      leg.position.set(lx, 0.38, lz);
      leg.rotation.x = rx;
      g.add(leg);
    }
  }
  g.scale.setScalar(scale);
  return g;
}

/* ================================================================ 1. Feldherrnhalle am Odeonsplatz */

function buildFeldherrnhalle(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Feldherrnhalle';
  // Exact OSM footprint center & orientation (local +Z faces NNE down Ludwigstraße)
  const cx = -255.1;
  const cz = -75.3;
  const yaw = 2.838;
  g.position.set(cx, 0, cz);
  g.rotation.y = yaw;

  const W = 34.2;
  const D = 12.2;
  const podH = 2.6;
  const loggiaH = 13.8; // y = 2.6 .. 16.4
  const bayW = 9.6;

  // 1. Rusticated podium (body ends cleanly underneath the cornice cap to prevent floor z-fighting)
  const corniceH = 0.28;
  const podBodyH = podH - corniceH;
  const pod = new THREE.Mesh(new THREE.BoxGeometry(W, podBodyH, D), mats.limestoneDark);
  pod.position.y = podBodyH / 2;
  g.add(pod);
  const podCornice = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, corniceH, D + 0.5), mats.limestoneTrim);
  podCornice.position.y = podH - corniceH / 2;
  g.add(podCornice);

  // 2. Grand Freitreppe (broad ceremonial stairs extending into Odeonsplatz, local +Z)
  const stairW = 12.0;
  const stairD = 5.8;
  const steps = 11;
  const stairRunD = stairD - 0.25;
  const treadSteps = steps - 1; // podCornice (y = podH) forms the top landing
  for (let i = 0; i < treadSteps; i++) {
    const h = podH / steps;
    const d = 0.25 + stairRunD * (1 - i / treadSteps);
    const step = new THREE.Mesh(new THREE.BoxGeometry(stairW, h, d), mats.graniteLight);
    step.position.set(0, h * (i + 0.5), D / 2 + d / 2);
    g.add(step);
  }
  // Flanking cheek walls + Bavarian lions on sculpted pedestals
  const pedZ = D / 2 + stairD - 1.1;
  const pedD = 3.1;
  const cheekStartZ = D / 2;
  const cheekEndZ = pedZ - pedD / 2;
  const cheekD = cheekEndZ - cheekStartZ;
  for (const sx of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(1.8, podH * 0.72, cheekD), mats.limestone);
    cheek.position.set(sx * (stairW / 2 + 0.9), podH * 0.36, (cheekStartZ + cheekEndZ) / 2);
    g.add(cheek);

    const ped = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.35, pedD), mats.limestoneTrim);
    ped.position.set(sx * (stairW / 2 + 1.05), 1.175, pedZ);
    g.add(ped);

    const pedCap = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.24, 3.35), mats.limestone);
    pedCap.position.set(sx * (stairW / 2 + 1.05), 2.42, pedZ);
    g.add(pedCap);

    const lion = createLion(1.42, mats.marble, true);
    lion.position.set(sx * (stairW / 2 + 1.05), 2.54, D / 2 + stairD - 1.0);
    g.add(lion);
  }

  // 3. Solid back wall with recessed blind-arch relief framing
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(W, loggiaH, 1.35), mats.limestone);
  backWall.position.set(0, podH + loggiaH / 2, -D / 2 + 0.68);
  g.add(backWall);
  // Decorative dark recessed panels on back wall behind each bay
  for (const bx of [-bayW, 0, bayW]) {
    const niche = new THREE.Mesh(new THREE.BoxGeometry(6.8, 9.6, 0.25), mats.limestoneDark);
    niche.position.set(bx, podH + 5.1, -D / 2 + 1.38);
    g.add(niche);
  }

  // 4. Three towering open semicircular arches on the front facade (Loggia dei Lanzi!)
  const frontZ = D / 2 - 0.85;
  const springY = 8.4;
  const archHalfW = 3.95;
  // End corners outside the 3 bays
  for (const sx of [-1, 1]) {
    const corner = new THREE.Mesh(new THREE.BoxGeometry(2.7, loggiaH, 1.75), mats.limestone);
    corner.position.set(sx * (W / 2 - 1.35), podH + loggiaH / 2, frontZ);
    g.add(corner);
  }
  for (const bx of [-bayW, 0, bayW]) {
    const spandrel = createArchSpandrel(bayW, loggiaH, archHalfW, springY, 1.65, mats.limestone);
    spandrel.position.set(bx, podH, frontZ);
    g.add(spandrel);

    const mold = createArchivolt(archHalfW, 0.42, 1.88, mats.limestoneTrim);
    mold.position.set(bx, podH + springY, frontZ);
    g.add(mold);
  }
  // Clustered pilasters & capitals on the 4 front piers
  for (const px of [-W / 2 + 1.5, -bayW / 2, bayW / 2, W / 2 - 1.5]) {
    const pierTrim = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.55, 2.15), mats.limestoneTrim);
    pierTrim.position.set(px, podH + springY, frontZ);
    g.add(pierTrim);

    const pilaster = new THREE.Mesh(new THREE.BoxGeometry(0.95, springY - 0.3, 0.35), mats.limestoneTrim);
    pilaster.position.set(px, podH + (springY - 0.3) / 2, frontZ + 0.92);
    g.add(pilaster);
  }
  // Sculpted medallions in the spandrels between arches
  for (const mx of [-bayW / 2, bayW / 2]) {
    const med = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.22, 16), mats.limestoneTrim);
    med.rotation.x = Math.PI / 2;
    med.position.set(mx, podH + springY + 2.6, frontZ + 0.88);
    g.add(med);
  }

  // 5. Open side arches (east & west flanks, spanning flush between front piers and back wall)
  const sideBackZ = -D / 2 + 1.35;
  const sideFrontZ = frontZ - 1.75 / 2;
  const sideSpan = sideFrontZ - sideBackZ;
  const sideMidZ = (sideBackZ + sideFrontZ) / 2;
  for (const sx of [-1, 1]) {
    const sideArch = createArchSpandrel(sideSpan, loggiaH, 3.6, springY, 1.45, mats.limestone);
    sideArch.rotation.y = Math.PI / 2;
    sideArch.position.set(sx * (W / 2 - 0.725), podH, sideMidZ);
    g.add(sideArch);

    const sideMold = createArchivolt(3.6, 0.38, 1.66, mats.limestoneTrim);
    sideMold.rotation.y = Math.PI / 2;
    sideMold.position.set(sx * (W / 2 - 0.725), podH + springY, sideMidZ);
    g.add(sideMold);
  }

  // 6. Vaulted ceiling slab + interior ribs
  const ceiling = new THREE.Mesh(new THREE.BoxGeometry(W - 2.9, 0.7, sideSpan), mats.limestoneDark);
  ceiling.position.set(0, podH + loggiaH - 0.36, sideMidZ);
  g.add(ceiling);
  for (const rx of [-bayW / 2, bayW / 2]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, D - 1.5), mats.limestoneTrim);
    beam.position.set(rx, podH + loggiaH - 0.8, 0);
    g.add(beam);
  }

  // 7. Statues inside the open loggia!
  // Center: Bayerisches Armeedenkmal (multi-figure bronze group on stepped pedestal)
  const armyBase = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.55, 2.8), mats.granite);
  armyBase.position.set(0, podH + 0.275, -1.6);
  g.add(armyBase);
  const armyPed = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.5, 2.1), mats.limestoneTrim);
  armyPed.position.set(0, podH + 1.8, -1.6);
  g.add(armyPed);
  const centralWarrior = createStatueOnPedestal(0.3, 3.3, mats.bronze, mats.bronze);
  centralWarrior.position.set(0, podH + 3.0, -1.6);
  g.add(centralWarrior);
  // Flag pole held by the Bayerisches Armeedenkmal warrior
  const bannerPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.8, 6), mats.bronze);
  bannerPole.position.set(0.35, podH + 5.6, -1.45);
  bannerPole.rotation.z = -0.14;
  g.add(bannerPole);
  const bannerCloth = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.35, 0.14), mats.bronze);
  bannerCloth.position.set(0.85, podH + 6.9, -1.45);
  g.add(bannerCloth);
  for (const sx of [-0.95, 0.95]) {
    const flank = createStatueOnPedestal(0.2, 2.2, mats.bronze, mats.bronze);
    flank.position.set(sx, podH + 3.0, -1.4);
    g.add(flank);
  }

  // Left & Right bays: Graf Tilly & Fürst Wrede dark-bronze field marshal statues
  for (const sx of [-bayW, bayW]) {
    const marshal = createStatueOnPedestal(2.7, 3.1, mats.limestoneTrim, mats.bronze);
    marshal.position.set(sx, podH, 0.4);
    g.add(marshal);
  }

  // 8. Projecting corbelled cornice, frieze, balustrade parapet & low roof
  const topY = podH + loggiaH; // 16.4
  const frieze = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 0.95, D + 0.4), mats.limestone);
  frieze.position.y = topY + 0.48;
  g.add(frieze);

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(W + 1.5, 0.55, D + 1.5), mats.limestoneTrim);
  cornice.position.y = topY + 1.2;
  g.add(cornice);

  // Corbels under the cornice along the front facade
  for (let x = -W / 2 + 0.8; x <= W / 2 - 0.8; x += 1.45) {
    const corbel = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.6, 0.48), mats.limestoneTrim);
    corbel.position.set(x, topY + 0.65, D / 2 + 0.35);
    g.add(corbel);
  }

  // Roof balustrade
  const balY = topY + 1.48;
  const railFront = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.22, 0.45), mats.limestoneTrim);
  railFront.position.set(0, balY + 1.15, D / 2 + 0.1);
  g.add(railFront);
  const railBack = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.22, 0.45), mats.limestoneTrim);
  railBack.position.set(0, balY + 1.15, -D / 2 - 0.1);
  g.add(railBack);
  for (let x = -W / 2 + 0.4; x <= W / 2 - 0.3; x += 1.55) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.15, 0.32), mats.limestone);
    post.position.set(x, balY + 0.58, D / 2 + 0.1);
    g.add(post);
  }
  for (const sx of [-1, 1]) {
    const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.25, D + 0.5), mats.limestone);
    sideRail.position.set(sx * (W / 2 + 0.1), balY + 0.62, 0);
    g.add(sideRail);
  }

  // Shallow hipped roof behind balustrade
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W - 1.2, 1.15, D - 1.2), mats.roofTerracotta);
  roof.position.y = balY + 0.6;
  g.add(roof);

  castReceive(g);

  // Physics: main hall + staircase podium
  physics.addStaticBox(cx, 5.0, cz, W / 2, 5.0, D / 2, 0.5, 0.05, yaw);
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  physics.addStaticBox(
    cx + fwdX * (D / 2 + stairD / 2),
    1.3,
    cz + fwdZ * (D / 2 + stairD / 2),
    stairW / 2 + 2.2,
    1.3,
    stairD / 2,
    0.5,
    0.05,
    yaw
  );

  return g;
}

/* ================================================================ 2. Siegestor */

export function createInscriptionTexture(lines: string[], bg = '#dfd6c2'): THREE.CanvasTexture {
  return canvasTexture(
    512,
    (ctx, s) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#b4a88e';
      ctx.lineWidth = 10;
      ctx.strokeRect(18, 18, s - 36, s - 36);
      ctx.fillStyle = '#5c5446';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const fontSize = lines.length > 2 ? 32 : 42;
      ctx.font = `700 ${fontSize}px Georgia, serif`;
      const gap = fontSize * 1.45;
      const y0 = s / 2 - ((lines.length - 1) * gap) / 2;
      lines.forEach((line, i) => ctx.fillText(line, s / 2, y0 + i * gap));
    },
    false
  );
}

/**
 * Siegestor placement: exact OSM footprint centre & orientation (local +Z faces SOUTH down
 * Ludwigstraße). The centre arch is open between the inner piers (±2.9 m) up to 7.3 m.
 */
export const SIEGESTOR = { x: 103.25, z: -1261.4, yaw: -0.3218, depth: 10, archWidth: 5.8, archHeight: 7.3 };

function buildSiegestor(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Siegestor';
  const cx = SIEGESTOR.x;
  const cz = SIEGESTOR.z;
  const yaw = SIEGESTOR.yaw;
  g.position.set(cx, 0, cz);
  g.rotation.y = yaw;

  const W = 23.4;
  const D = 10.0;
  const mainH = 13.4;

  // 1. Three real OPEN 3D pass-through arches!
  // Center bay (width 8.8m, opening 5.6m wide, springing y=7.3, crown y=10.1)
  const centerArch = createArchSpandrel(8.8, mainH, 2.8, 7.3, D, mats.limestone);
  g.add(centerArch);
  for (const sz of [-1, 1]) {
    const mold = createArchivolt(2.8, 0.36, 0.35, mats.limestoneTrim);
    mold.position.set(0, 7.3, sz * (D / 2 + 0.05));
    g.add(mold);
  }

  // Two side bays (each width 7.3m, opening 3.1m wide, springing y=5.5, crown y=7.05)
  for (const sx of [-1, 1]) {
    const bx = sx * 8.05;
    const sideArch = createArchSpandrel(7.3, mainH, 1.55, 5.5, D, mats.limestone);
    sideArch.position.x = bx;
    g.add(sideArch);

    for (const sz of [-1, 1]) {
      const mold = createArchivolt(1.55, 0.28, 0.32, mats.limestoneTrim);
      mold.position.set(bx, 5.5, sz * (D / 2 + 0.05));
      g.add(mold);

      // Sculpted relief panel & medallion above each side arch
      const relief = new THREE.Mesh(new THREE.BoxGeometry(3.3, 1.85, 0.22), mats.limestoneDark);
      relief.position.set(bx, 9.6, sz * (D / 2 + 0.08));
      g.add(relief);
      const med = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.26, 16), mats.limestoneTrim);
      med.rotation.x = Math.PI / 2;
      med.position.set(bx, 9.6, sz * (D / 2 + 0.14));
      g.add(med);
    }
  }

  // 2. Eight detached Corinthian columns on tall pedestals (4 south, 4 north)
  const colXs = [-10.7, -4.15, 4.15, 10.7];
  for (const sz of [-1, 1]) {
    const czLocal = sz * (D / 2 + 0.72);
    for (const colX of colXs) {
      const ped = new THREE.Mesh(new THREE.BoxGeometry(1.55, 2.7, 1.55), mats.limestoneTrim);
      ped.position.set(colX, 1.35, czLocal);
      g.add(ped);

      const col = createClassicalColumn(9.9, 0.44, mats.limestoneTrim, mats.limestone);
      col.position.set(colX, 2.7, czLocal);
      g.add(col);

      // Projecting entablature block over each column
      const res = new THREE.Mesh(new THREE.BoxGeometry(1.65, 1.75, 1.75), mats.limestoneTrim);
      res.position.set(colX, 13.45, czLocal);
      g.add(res);
    }
  }

  // 3. Full entablature, cornice & inscribed attic
  const entab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 1.65, D + 0.6), mats.limestoneTrim);
  entab.position.y = mainH + 0.82;
  g.add(entab);

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(W + 1.8, 0.55, D + 1.8), mats.limestoneTrim);
  cornice.position.y = mainH + 1.92;
  g.add(cornice);

  const atticY = mainH + 2.2;
  const atticH = 4.4;
  const attic = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, atticH, D - 0.6), mats.limestone);
  attic.position.y = atticY + atticH / 2;
  g.add(attic);

  const atticCap = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 0.48, D + 0.4), mats.limestoneTrim);
  atticCap.position.y = atticY + atticH + 0.24;
  g.add(atticCap);

  // Street View-verified inscription plaques:
  // South/Ludwigstraße side: "DEM SIEGE GEWEIHT VOM KRIEG ZERSTÖRT ZUM FRIEDEN MAHNEND"
  // North/Schwabing side: "DEM BAYERISCHEN HEERE"
  const southTex = createInscriptionTexture(['DEM SIEGE GEWEIHT', 'VOM KRIEG ZERSTÖRT', 'ZUM FRIEDEN MAHNEND']);
  const northTex = createInscriptionTexture(['DEM BAYERISCHEN', 'HEERE']);
  const plaqueS = new THREE.Mesh(
    new THREE.PlaneGeometry(11.4, 3.0),
    new THREE.MeshStandardMaterial({ map: southTex, roughness: 0.85 })
  );
  plaqueS.position.set(0, atticY + atticH / 2, (D - 0.6) / 2 + 0.06);
  g.add(plaqueS);

  const plaqueN = new THREE.Mesh(
    new THREE.PlaneGeometry(11.4, 3.0),
    new THREE.MeshStandardMaterial({ map: northTex, roughness: 0.85 })
  );
  plaqueN.rotation.y = Math.PI;
  plaqueN.position.set(0, atticY + atticH / 2, -(D - 0.6) / 2 - 0.06);
  g.add(plaqueN);

  // 4. Bavaria Quadriga (verdigris bronze chariot, Bavaria & 4 bronze lions facing SOUTH!)
  const qY = atticY + atticH + 0.48; // ~20.48m
  const qPlinth = new THREE.Mesh(new THREE.BoxGeometry(8.8, 1.05, 6.4), mats.limestoneTrim);
  qPlinth.position.set(0, qY + 0.525, 0);
  g.add(qPlinth);

  const quad = new THREE.Group();
  quad.position.set(0, qY + 1.05, 0);
  // Chariot body & wheels
  const chariot = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.25, 2.0), mats.bronze);
  chariot.position.set(0, 1.0, -1.45);
  quad.add(chariot);
  for (const sx of [-1.35, 1.35]) {
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.1, 8, 16), mats.bronze);
    wheel.rotation.y = Math.PI / 2;
    wheel.position.set(sx, 0.72, -1.55);
    quad.add(wheel);
  }
  // Tall standing Bavaria figure inside chariot
  const bavaria = createStatueOnPedestal(0.15, 3.4, mats.bronze, mats.bronze);
  bavaria.position.set(0, 1.25, -1.45);
  quad.add(bavaria);

  // Four sculpted bronze lions harnessed side by side facing south (+Z)
  for (const lx of [-2.4, -0.8, 0.8, 2.4]) {
    const lion = createLion(1.45, mats.bronze, false);
    lion.position.set(lx, 0, 1.35);
    quad.add(lion);
  }
  g.add(quad);

  castReceive(g);

  // Physics: 4 separate pier boxes so the 3 archways are physically pass-through!
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  const addPierCol = (localX: number, halfW: number) => {
    physics.addStaticBox(
      cx + rightX * localX,
      5.0,
      cz + rightZ * localX,
      halfW,
      5.0,
      D / 2 + 0.6,
      0.5,
      0.05,
      yaw
    );
  };
  addPierCol(-10.65, 1.15);
  addPierCol(-4.35, 1.45);
  addPierCol(4.35, 1.45);
  addPierCol(10.65, 1.15);
  // keep unused fwd vars happy
  void fwdX;
  void fwdZ;

  return g;
}

/* ================================================================ 3. Die zwei Gärtner-Brunnen vor der LMU */

/**
 * Authentic LMU Gärtner-Brunnen (Geschwister-Scholl-Platz & Professor-Huber-Platz):
 * 16-sided weathered granite basin, luminous verdigris copper-green two-tier sculpture
 * (wide saucer bowl + upper mushroom umbrella dome), dual parabolic scrolling-water curtains,
 * bubbling apex geyser, and live gravity-driven 3D water spray particles.
 */
function buildLmuFountain(
  x: number,
  z: number,
  mats: Materials,
  physics: PhysicsWorld,
  anim: AnimatedWater,
  phaseOffset: number,
  /** uniform size factor and ground height (a smaller copy standing on a traffic island) */
  scale = 1,
  baseY = 0,
  /** false where the spot already has its own collider */
  collider = true
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'LmuBrunnen';
  g.position.set(x, baseY, z);
  g.scale.setScalar(scale);

  // 1. 16-sided stepped granite terrace & straight-walled paneled basin (exact real LMU look)
  const step1 = new THREE.Mesh(new THREE.CylinderGeometry(6.25, 6.38, 0.22, 16), mats.granite);
  step1.position.y = 0.11;
  g.add(step1);

  const basinPts = [
    new THREE.Vector2(5.18, 0.22),
    new THREE.Vector2(5.72, 0.22),
    new THREE.Vector2(5.72, 1.24),
    new THREE.Vector2(5.84, 1.32),
    new THREE.Vector2(5.84, 1.42),
    new THREE.Vector2(5.18, 1.42),
    new THREE.Vector2(5.16, 1.28),
    new THREE.Vector2(5.16, 0.24),
  ];
  const basinMesh = new THREE.Mesh(new THREE.LatheGeometry(basinPts, 16), mats.granite);
  g.add(basinMesh);

  // Subtle top granite coping highlight ring
  const coping = new THREE.Mesh(new THREE.RingGeometry(5.18, 5.84, 16), mats.graniteLight);
  coping.rotation.x = -Math.PI / 2;
  coping.position.y = 1.425;
  g.add(coping);

  // Deep shimmering basin water surface
  const pool = new THREE.Mesh(new THREE.CircleGeometry(5.2, 24), mats.waterSurface);
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = 1.18;
  g.add(pool);

  // 2. Iconic verdigris turquoise-green copper fountain sculpture (two-tier Roman umbrella!)
  const sculpturePts = [
    // Massive molded base pedestal rising out of basin
    new THREE.Vector2(0.01, 0.24),
    new THREE.Vector2(1.48, 0.24),
    new THREE.Vector2(1.48, 1.25),
    new THREE.Vector2(1.36, 1.42),
    new THREE.Vector2(1.16, 1.56),
    new THREE.Vector2(1.12, 2.55),
    new THREE.Vector2(1.26, 2.74),
    new THREE.Vector2(1.04, 2.94),
    // Wide deep lower bowl curving out dramatically to r = 3.05m
    new THREE.Vector2(1.55, 3.16),
    new THREE.Vector2(2.38, 3.45),
    new THREE.Vector2(2.88, 3.82),
    new THREE.Vector2(3.08, 4.04),
    new THREE.Vector2(3.12, 4.18),
    new THREE.Vector2(2.94, 4.22),
    new THREE.Vector2(2.35, 4.04),
    // Inner bowl floor -> upper sculpted urn baluster shaft
    new THREE.Vector2(1.08, 4.04),
    new THREE.Vector2(0.98, 4.42),
    new THREE.Vector2(0.86, 4.88),
    new THREE.Vector2(0.62, 5.18),
    new THREE.Vector2(0.76, 5.45),
    new THREE.Vector2(0.56, 5.74),
    // Top inverted-umbrella / mushroom dome cap (iconic LMU fountain crown!)
    new THREE.Vector2(1.18, 5.95),
    new THREE.Vector2(1.54, 6.18),
    new THREE.Vector2(1.58, 6.32),
    new THREE.Vector2(1.46, 6.56),
    new THREE.Vector2(1.12, 6.78),
    new THREE.Vector2(0.58, 6.92),
    new THREE.Vector2(0.24, 6.96),
    new THREE.Vector2(0.01, 6.96),
  ];
  const centerPiece = new THREE.Mesh(new THREE.LatheGeometry(sculpturePts, 32), mats.lmuVerdigris);
  g.add(centerPiece);

  // Decorative relief ribs on the octagonal base pedestal for authentic detail
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.15, 0.24), mats.lmuVerdigrisDark);
    rib.position.set(Math.cos(a) * 1.15, 2.05, Math.sin(a) * 1.15);
    rib.rotation.y = -a + Math.PI / 2;
    g.add(rib);
  }

  // Water pool filling the wide lower saucer bowl
  const lowerBowlWater = new THREE.Mesh(new THREE.CircleGeometry(2.95, 28), mats.waterSurface);
  lowerBowlWater.rotation.x = -Math.PI / 2;
  lowerBowlWater.position.y = 4.14;
  g.add(lowerBowlWater);

  castReceive(g);

  // 3. Parabolic scrolling-water curtains (Tier 1: Mushroom Cap -> Lower Bowl; Tier 2: Lower Bowl -> Basin)
  const makeParabolicCurtain = (
    rTop: number,
    yTop: number,
    rBot: number,
    yBot: number,
    lipCurve: number,
    mat: THREE.Material
  ) => {
    const pts: THREE.Vector2[] = [];
    const segs = 12;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      // Realistic parabolic gravity arc (starts hugging the rim, arcs gently outward as it accelerates down)
      const r = rTop + (rBot - rTop) * Math.pow(t, 0.62) + Math.sin(t * Math.PI) * lipCurve;
      const y = yTop - (yTop - yBot) * (t * t * 0.65 + t * 0.35);
      pts.push(new THREE.Vector2(r, y));
    }
    const geo = new THREE.LatheGeometry(pts, 32);
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 8;
    return m;
  };

  // Tier 1 (upper mushroom cap -> wide lower bowl): dual scrolling curtains for rich depth
  const upperCurtainOut = makeParabolicCurtain(1.52, 6.32, 1.88, 4.12, 0.14, mats.waterfallOuter);
  const upperCurtainIn = makeParabolicCurtain(1.42, 6.26, 1.66, 4.12, 0.08, mats.waterfallInner);
  g.add(upperCurtainOut, upperCurtainIn);
  anim.veils.push({ mesh: upperCurtainOut, phase: phaseOffset });
  anim.veils.push({ mesh: upperCurtainIn, phase: phaseOffset + 1.4 });

  // Tier 2 (wide lower bowl -> main granite basin): dramatic full-circle cascading water veil!
  const lowerCurtainOut = makeParabolicCurtain(3.06, 4.16, 3.74, 1.18, 0.24, mats.waterfallOuter);
  const lowerCurtainIn = makeParabolicCurtain(2.94, 4.12, 3.38, 1.18, 0.14, mats.waterfallInner);
  g.add(lowerCurtainOut, lowerCurtainIn);
  anim.veils.push({ mesh: lowerCurtainOut, phase: phaseOffset + 0.6 });
  anim.veils.push({ mesh: lowerCurtainIn, phase: phaseOffset + 2.1 });

  // 4. Bubbling white geyser crown erupting from the top of the mushroom cap
  const geyserOuter = new THREE.Mesh(
    new THREE.ConeGeometry(0.46, 1.15, 14, 1, true).translate(0, 0.55, 0),
    mats.waterfallOuter
  );
  geyserOuter.position.y = 6.92;
  g.add(geyserOuter);
  anim.plumes.push({ mesh: geyserOuter, baseY: 6.92, baseScaleY: 1, phase: phaseOffset, amp: 0.22 });

  const geyserCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.36, 12, 10),
    mats.waterFoam
  );
  geyserCore.scale.set(1.0, 1.75, 1.0);
  geyserCore.position.y = 7.22;
  g.add(geyserCore);
  anim.plumes.push({ mesh: geyserCore, baseY: 7.22, baseScaleY: 1.75, phase: phaseOffset + 0.9, amp: 0.26 });

  // 5. Animated white splash foam rings where both waterfalls impact the water pools
  const upperSplash = new THREE.Mesh(new THREE.RingGeometry(1.42, 2.25, 28), mats.waterFoam);
  upperSplash.rotation.x = -Math.PI / 2;
  upperSplash.position.y = 4.165;
  g.add(upperSplash);
  anim.rings.push({ mesh: upperSplash, phase: phaseOffset + 0.5 });

  const lowerSplash = new THREE.Mesh(new THREE.RingGeometry(3.05, 4.18, 32), mats.waterFoam);
  lowerSplash.rotation.x = -Math.PI / 2;
  lowerSplash.position.y = 1.21;
  g.add(lowerSplash);
  anim.rings.push({ mesh: lowerSplash, phase: phaseOffset });

  // 6. Live 3D gravity-driven sparkling water spray droplets (THREE.Points!)
  const count = 420;
  const positions = new Float32Array(count * 3);
  const specs: FountainParticleSpec[] = [];
  let seed = Math.round(Math.abs(x * 73 + z * 31)) + 17;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < count; i++) {
    const tier: 0 | 1 | 2 | 3 = i < 45 ? 0 : i < 155 ? 1 : i < 355 ? 2 : 3;
    specs.push({
      tier,
      angle: rnd() * Math.PI * 2,
      phase: rnd(),
      speed: 0.85 + rnd() * 0.48,
      radialJitter: (rnd() - 0.5) * 0.32,
      outVel: tier === 0 ? 0.3 + rnd() * 0.85 : tier === 1 ? 0.35 + rnd() * 0.5 : tier === 2 ? 0.55 + rnd() * 0.72 : 0.35 + rnd() * 0.8,
      upVel: tier === 0 ? 2.4 + rnd() * 1.4 : tier === 3 ? 1.3 + rnd() * 1.2 : 0.15 + rnd() * 0.35,
    });
  }
  const pGeo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(positions, 3);
  pGeo.setAttribute('position', attr);
  const points = new THREE.Points(pGeo, mats.dropletMat);
  points.frustumCulled = false;
  points.renderOrder = 9;
  g.add(points);
  anim.particles.push({ positions, attr, specs });

  if (collider) physics.addStaticCylinder(x, baseY + 0.85 * scale, z, 0.85 * scale, 5.95 * scale);
  return g;
}

/* ================================================================ 4. Weitere Münchner Brunnen */

/** Creates a 3D granite wall tracing an arbitrary OSM water polygon ring */
export function buildPolygonRim(ring: Ring, height: number, thickness: number, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x1 = ring[i * 2];
    const z1 = ring[i * 2 + 1];
    const x2 = ring[j * 2];
    const z2 = ring[j * 2 + 1];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 0.2) continue;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(thickness, height, len + thickness * 0.4), mat);
    wall.position.set((x1 + x2) / 2, height / 2, (z1 + z2) / 2);
    wall.rotation.y = Math.atan2(x2 - x1, z2 - z1);
    g.add(wall);
  }
  return g;
}

export function buildWaterSurfaceFromRing(ring: Ring, y: number, mat: THREE.Material): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(ring[0], -ring[1]);
  for (let i = 2; i < ring.length; i += 2) shape.lineTo(ring[i], -ring[i + 1]);
  shape.closePath();
  const waterGeo = new THREE.ShapeGeometry(shape);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMesh = new THREE.Mesh(waterGeo, mat);
  waterMesh.position.y = y;
  return waterMesh;
}

function buildStachusFountain(ring: Ring, mats: Materials, physics: PhysicsWorld, anim: AnimatedWater): THREE.Group {
  const g = new THREE.Group();
  g.name = 'StachusBrunnen';
  // Stepped rim tracing the actual semicircular Stachus fountain polygon
  g.add(buildPolygonRim(ring, 0.58, 0.65, mats.graniteLight));

  // Center of Stachus-Brunnen water basin
  const cx = -1096.8;
  const cz = 196.1;

  // Raised water surface inside basin (slightly above base ground)
  g.add(buildWaterSurfaceFromRing(ring, 0.42, mats.waterSurface));

  // Iconic semicircular arc of 13 synchronized tall vertical water jets!
  const jetCount = 13;
  for (let i = 0; i < jetCount; i++) {
    const t = i / (jetCount - 1);
    const ang = -Math.PI * 0.45 + t * Math.PI * 0.9 - 0.3;
    const r = 8.2;
    const jx = cx + Math.cos(ang) * r;
    const jz = cz + Math.sin(ang) * r;
    const jetH = 2.8 + Math.sin(t * Math.PI) * 1.9;

    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.55, 8), mats.bronze);
    nozzle.position.set(jx, 0.32, jz);
    g.add(nozzle);

    const plumeGeom = new THREE.CylinderGeometry(0.08, 0.28, jetH, 8, 1, true);
    plumeGeom.translate(0, jetH / 2, 0);
    const plume = new THREE.Mesh(plumeGeom, mats.waterJet);
    plume.position.set(jx, 0.52, jz);
    g.add(plume);
    anim.plumes.push({ mesh: plume, baseY: 0.52, baseScaleY: 1, phase: i * 0.45, amp: 0.18 });

    const foam = new THREE.Mesh(new THREE.RingGeometry(0.25, 0.65, 12), mats.waterFoam);
    foam.rotation.x = -Math.PI / 2;
    foam.position.set(jx, 0.45, jz);
    g.add(foam);
    anim.rings.push({ mesh: foam, phase: i * 0.45 });
  }

  castReceive(g);
  physics.addStaticCylinder(cx, 0.6, cz, 0.6, 13.0);
  return g;
}

function buildFischbrunnen(x: number, z: number, mats: Materials, physics: PhysicsWorld, anim: AnimatedWater): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Fischbrunnen';
  g.position.set(x, 0, z);

  // Stepped octagonal limestone basin
  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.45, 3.55, 0.18, 8), mats.granite);
  base.position.y = 0.09;
  g.add(base);

  const basinPts = [
    new THREE.Vector2(2.55, 0.18),
    new THREE.Vector2(3.12, 0.18),
    new THREE.Vector2(3.12, 0.92),
    new THREE.Vector2(3.26, 0.98),
    new THREE.Vector2(3.26, 1.1),
    new THREE.Vector2(2.55, 1.1),
    new THREE.Vector2(2.55, 0.22),
  ];
  const basin = new THREE.Mesh(new THREE.LatheGeometry(basinPts, 8), mats.limestone);
  g.add(basin);

  const water = new THREE.Mesh(new THREE.CircleGeometry(2.6, 8), mats.waterSurface);
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.88;
  g.add(water);

  // Central bronze column topped by sculpted fish + 3 Metzgergesellen figures
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.38, 2.75, 12), mats.bronze);
  col.position.y = 1.55;
  g.add(col);
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.32, 0.42, 12), mats.bronze);
  bowl.position.y = 2.95;
  g.add(bowl);
  // Sculpted bronze fish leaping at apex
  const fish = new THREE.Mesh(new THREE.SphereGeometry(0.36, 10, 8), mats.bronze);
  fish.scale.set(0.55, 1.55, 0.9);
  fish.position.y = 3.55;
  g.add(fish);

  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 + 0.4;
    const fig = createStatueOnPedestal(0.45, 1.15, mats.limestoneDark, mats.bronze);
    fig.position.set(Math.cos(a) * 1.55, 0.72, Math.sin(a) * 1.55);
    fig.rotation.y = -a + Math.PI / 2;
    g.add(fig);
  }

  castReceive(g);

  const jetGeom = new THREE.ConeGeometry(0.24, 1.15, 10, 1, true);
  jetGeom.translate(0, 0.58, 0);
  const jet = new THREE.Mesh(jetGeom, mats.waterJet);
  jet.position.y = 3.85;
  g.add(jet);
  anim.plumes.push({ mesh: jet, baseY: 3.85, baseScaleY: 1, phase: 2.1, amp: 0.2 });

  physics.addStaticCylinder(x, 0.7, z, 0.7, 3.35);
  return g;
}

function buildWittelsbacherFountain(
  ring: Ring,
  mats: Materials,
  physics: PhysicsWorld,
  anim: AnimatedWater
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Wittelsbacherbrunnen';
  g.add(buildPolygonRim(ring, 0.72, 0.55, mats.limestoneTrim));
  g.add(buildWaterSurfaceFromRing(ring, 0.52, mats.waterSurface));

  const cx = -846.0;
  const cz = -39.5;
  // Classical rear water-wall & twin allegorical limestone sculptures (Hildebrand style)
  const wallGroup = new THREE.Group();
  wallGroup.position.set(cx, 0, cz);
  wallGroup.rotation.y = 0.56;

  const wall = new THREE.Mesh(new THREE.BoxGeometry(11.5, 3.4, 1.6), mats.limestone);
  wall.position.set(0, 1.7, -3.2);
  wallGroup.add(wall);
  const coping = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.35, 2.0), mats.limestoneTrim);
  coping.position.set(0, 3.55, -3.2);
  wallGroup.add(coping);

  const centerBasin = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.2, 1.1, 18), mats.limestoneTrim);
  centerBasin.position.set(0, 1.65, -0.6);
  wallGroup.add(centerBasin);

  for (const sx of [-4.4, 4.4]) {
    const statue = createStatueOnPedestal(1.2, 2.3, mats.limestoneTrim, mats.marble);
    statue.position.set(sx, 2.4, -3.0);
    wallGroup.add(statue);
  }
  g.add(wallGroup);
  castReceive(g);

  const plumeGeom = new THREE.ConeGeometry(0.38, 1.9, 12, 1, true);
  plumeGeom.translate(0, 0.95, 0);
  const plume = new THREE.Mesh(plumeGeom, mats.waterJet);
  plume.position.set(cx, 2.2, cz);
  g.add(plume);
  anim.plumes.push({ mesh: plume, baseY: 2.2, baseScaleY: 1, phase: 0.7, amp: 0.16 });

  physics.addStaticCylinder(cx, 0.8, cz, 0.8, 10.2);
  return g;
}

export function buildCompactPlazaFountain(
  x: number,
  z: number,
  radius: number,
  mats: Materials,
  physics: PhysicsWorld,
  anim: AnimatedWater,
  phase: number
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'PlatzBrunnen';
  g.position.set(x, 0, z);
  const pts = [
    new THREE.Vector2(radius - 0.35, 0),
    new THREE.Vector2(radius, 0),
    new THREE.Vector2(radius, 0.75),
    new THREE.Vector2(radius + 0.12, 0.84),
    new THREE.Vector2(radius - 0.35, 0.84),
    new THREE.Vector2(radius - 0.35, 0.1),
  ];
  g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 16), mats.graniteLight));
  const water = new THREE.Mesh(new THREE.CircleGeometry(radius - 0.32, 16), mats.waterSurface);
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.68;
  g.add(water);

  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.36, 1.8, 10), mats.bronze);
  col.position.y = 0.95;
  g.add(col);
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.32, 0.32, 12), mats.bronze);
  bowl.position.y = 1.9;
  g.add(bowl);

  castReceive(g);

  const jetGeom = new THREE.ConeGeometry(0.22, 1.25, 10, 1, true);
  jetGeom.translate(0, 0.625, 0);
  const jet = new THREE.Mesh(jetGeom, mats.waterJet);
  jet.position.y = 2.05;
  g.add(jet);
  anim.plumes.push({ mesh: jet, baseY: 2.05, baseScaleY: 1, phase, amp: 0.18 });

  physics.addStaticCylinder(x, 0.6, z, 0.6, radius + 0.15);
  return g;
}

/* ================================================================ 5. Reiterstandbild König Ludwig I. */

function buildKingLudwigMonument(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'KoenigLudwigI';
  const cx = -223.65;
  const cz = -292.89;
  // Faces south-southwest down Odeonsplatz toward Feldherrnhalle
  const yaw = -0.304;
  g.position.set(cx, 0, cz);
  g.rotation.y = yaw;

  // Stepped granite platform
  const s1 = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.32, 6.8), mats.granite);
  s1.position.y = 0.16;
  g.add(s1);
  const s2 = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.32, 6.0), mats.graniteLight);
  s2.position.y = 0.48;
  g.add(s2);

  // Classical molded limestone pedestal
  const pedBase = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.65, 4.4), mats.limestoneTrim);
  pedBase.position.y = 0.96;
  g.add(pedBase);
  const pedShaft = new THREE.Mesh(new THREE.BoxGeometry(2.5, 3.1, 3.6), mats.limestone);
  pedShaft.position.y = 2.83;
  g.add(pedShaft);
  const pedCap = new THREE.Mesh(new THREE.BoxGeometry(3.05, 0.42, 4.15), mats.limestoneTrim);
  pedCap.position.y = 4.58;
  g.add(pedCap);

  // Bronze relief plaques on sides
  for (const sx of [-1, 1]) {
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.5, 2.2), mats.bronze);
    plaque.position.set(sx * 1.28, 2.85, 0);
    g.add(plaque);
  }

  // Two bronze page figures flanking the pedestal (Religion & Poetry / Art)
  for (const sz of [-1, 1]) {
    const page = createStatueOnPedestal(0.3, 2.0, mats.granite, mats.bronze);
    page.position.set(0, 0.64, sz * 2.55);
    g.add(page);
  }

  // Sculpted bronze equestrian statue of King Ludwig I on horseback (facing +Z)
  const horseY = 4.8;
  const horseBody = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.45, 2.35, 12), mats.bronze);
  horseBody.rotation.x = Math.PI / 2;
  horseBody.position.set(0, horseY + 1.55, 0);
  g.add(horseBody);

  const horseNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.4, 1.15, 10), mats.bronze);
  horseNeck.position.set(0, horseY + 2.2, 1.05);
  horseNeck.rotation.x = 0.42;
  g.add(horseNeck);

  const horseHead = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.72), mats.bronze);
  horseHead.position.set(0, horseY + 2.62, 1.48);
  horseHead.rotation.x = 0.32;
  g.add(horseHead);

  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 1.15, 8), mats.bronze);
  tail.position.set(0, horseY + 1.15, -1.32);
  tail.rotation.x = -0.35;
  g.add(tail);

  const legPos: Array<[number, number, number]> = [
    [-0.28, 0.85, 0.22],
    [0.28, 0.72, -0.1],
    [-0.28, -0.82, -0.15],
    [0.28, -0.82, 0.12],
  ];
  for (const [lx, lz, rx] of legPos) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.08, 1.48, 8), mats.bronze);
    leg.position.set(lx, horseY + 0.74, lz);
    leg.rotation.x = rx;
    g.add(leg);
  }

  // King Ludwig I seated upright on the horse with royal cloak & scepter
  const rider = createStatueOnPedestal(0.1, 2.05, mats.bronze, mats.bronze);
  rider.position.set(0, horseY + 1.72, 0.05);
  g.add(rider);

  castReceive(g);
  physics.addStaticBox(cx, 2.5, cz, 2.8, 2.5, 3.4, 0.5, 0.05, yaw);
  return g;
}

/* ================================================================ 6. Dianatempel im Hofgarten */

function buildDianatempel(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Dianatempel';
  const cx = -54.5;
  const cz = -215.9;
  g.position.set(cx, 0, cz);

  const R = 7.4; // distance from center to center of each octagonal arch face
  const sideW = 2 * R * Math.tan(Math.PI / 8); // ~6.13m per octagon face
  const archH = 7.6;

  // Two-stepped octagonal stone plinth
  const step1 = new THREE.Mesh(new THREE.CylinderGeometry(8.55, 8.75, 0.22, 8), mats.granite);
  step1.rotation.y = Math.PI / 8;
  step1.position.y = 0.11;
  g.add(step1);

  const step2 = new THREE.Mesh(new THREE.CylinderGeometry(8.05, 8.15, 0.22, 8), mats.limestoneTrim);
  step2.rotation.y = Math.PI / 8;
  step2.position.y = 0.33;
  g.add(step2);

  // 8 OPEN Renaissance semicircular arches forming the octagonal pavilion
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const fx = Math.sin(ang) * R;
    const fz = Math.cos(ang) * R;

    const face = createArchSpandrel(sideW + 0.3, archH, 1.95, 4.6, 0.85, mats.limestone);
    face.position.set(fx, 0.44, fz);
    face.rotation.y = ang;
    g.add(face);

    const mold = createArchivolt(1.95, 0.24, 1.0, mats.limestoneTrim);
    mold.position.set(fx, 0.44 + 4.6, fz);
    mold.rotation.y = ang;
    g.add(mold);

    // Corner pier physics collider so the player can walk right through the open arches!
    const pAng = ang + Math.PI / 8;
    const pr = R / Math.cos(Math.PI / 8);
    physics.addStaticCylinder(cx + Math.sin(pAng) * pr, 3.0, cz + Math.cos(pAng) * pr, 3.0, 0.72);
  }

  // Interior decorative shell fountain / central stone table inside Dianatempel
  const innerPed = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.65, 1.25, 12), mats.graniteLight);
  innerPed.position.y = 1.05;
  g.add(innerPed);
  const innerShell = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 0.6, 0.38, 12), mats.limestoneTrim);
  innerShell.position.y = 1.75;
  g.add(innerShell);

  // Molded octagonal cornice & drum
  const topY = 0.44 + archH; // 8.04
  const cornice = new THREE.Mesh(new THREE.CylinderGeometry(8.55, 8.2, 0.75, 8), mats.limestoneTrim);
  cornice.rotation.y = Math.PI / 8;
  cornice.position.y = topY + 0.38;
  g.add(cornice);

  // 8-sided ribbed verdigris copper-green Renaissance dome (LatheGeometry with 8 segments)
  const domePts = [
    new THREE.Vector2(7.9, 0),
    new THREE.Vector2(7.65, 0.9),
    new THREE.Vector2(6.8, 2.0),
    new THREE.Vector2(5.4, 3.1),
    new THREE.Vector2(3.5, 4.1),
    new THREE.Vector2(1.75, 4.75),
    new THREE.Vector2(1.5, 4.85),
  ];
  const dome = new THREE.Mesh(new THREE.LatheGeometry(domePts, 8), mats.copperGreen);
  dome.rotation.y = Math.PI / 8;
  dome.position.y = topY + 0.75;
  g.add(dome);

  // Octagonal lantern cupola
  const lanternY = topY + 5.6;
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.55, 1.45, 8), mats.limestoneTrim);
  lantern.rotation.y = Math.PI / 8;
  lantern.position.y = lanternY + 0.72;
  g.add(lantern);

  const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(1.65, 1.2, 8), mats.copperGreen);
  lanternCap.rotation.y = Math.PI / 8;
  lanternCap.position.y = lanternY + 2.0;
  g.add(lanternCap);

  // Golden Tellus Bavarica statue crowning Dianatempel!
  const tellus = createStatueOnPedestal(0.12, 2.15, mats.gold, mats.gold);
  tellus.position.y = lanternY + 2.52;
  g.add(tellus);

  castReceive(g);
  return g;
}

/* ================================================================ 7. Mariensäule am Marienplatz */

function buildMariensaeule(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Mariensaeule';
  const cx = -391.5;
  const cz = 420.1;
  g.position.set(cx, 0, cz);
  g.rotation.y = 0.3;

  // Square stepped marble terrace
  const s1 = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.25, 5.6), mats.granite);
  s1.position.y = 0.125;
  g.add(s1);
  const s2 = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.25, 4.6), mats.graniteLight);
  s2.position.y = 0.375;
  g.add(s2);

  // Low wrought-iron corner posts around the terrace
  for (const sx of [-2.2, 2.2]) {
    for (const sz of [-2.2, 2.2]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.05, 8), mats.darkIron);
      post.position.set(sx, 0.95, sz);
      g.add(post);
    }
  }

  // Tall square pedestal + 4 corner bronze hero-putti statues
  const ped = new THREE.Mesh(new THREE.BoxGeometry(2.05, 3.1, 2.05), mats.limestoneTrim);
  ped.position.y = 2.05;
  g.add(ped);
  const pedCap = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.32, 2.45), mats.limestoneTrim);
  pedCap.position.y = 3.72;
  g.add(pedCap);

  for (const sx of [-1.2, 1.2]) {
    for (const sz of [-1.2, 1.2]) {
      const putto = createStatueOnPedestal(0.85, 1.15, mats.limestone, mats.bronze);
      putto.position.set(sx, 0.5, sz);
      g.add(putto);
    }
  }

  // Slender red-marble Corinthian column
  const col = createClassicalColumn(7.4, 0.36, mats.redMarble, mats.gold);
  col.position.y = 3.88;
  g.add(col);

  // Gleaming golden Patrona Bavariae (Virgin Mary on crescent moon)
  const crescent = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.08, 8, 16, Math.PI * 1.2), mats.gold);
  crescent.rotation.z = Math.PI * 0.9;
  crescent.position.y = 11.45;
  g.add(crescent);

  const mary = createStatueOnPedestal(0.1, 2.25, mats.gold, mats.gold);
  mary.position.y = 11.35;
  g.add(mary);

  castReceive(g);
  physics.addStaticBox(cx, 2.5, cz, 2.6, 2.5, 2.6, 0.5, 0.05, 0.3);
  return g;
}

/* ================================================================ 8. Bayerische Staatsbibliothek Freitreppe & Vier Gelehrte */

function buildBsbStairsAndScholars(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'BSBFreitreppe';
  // Flush against BSB west facade (-46.9, -724.0) facing WNW toward Ludwigstraße
  const cx = -47.2;
  const cz = -724.0;
  const yaw = -1.876;
  g.position.set(cx, 0, cz);
  g.rotation.y = yaw;

  const stairW = 24.0;
  const stairD = 4.4;
  const topH = 1.9;
  const steps = 8;

  for (let i = 0; i < steps; i++) {
    const h = topH / steps;
    const d = stairD * (1 - i / steps);
    const step = new THREE.Mesh(new THREE.BoxGeometry(stairW, h, d), mats.graniteLight);
    step.position.set(0, h * (i + 0.5), d / 2);
    g.add(step);
  }

  // The famous 4 seated marble scholar statues (Thucydides, Homer, Aristotle, Hippocrates)
  for (const sx of [-9.4, -3.4, 3.4, 9.4]) {
    const ped = new THREE.Mesh(new THREE.BoxGeometry(1.55, 2.15, 1.75), mats.limestone);
    ped.position.set(sx, 1.075, stairD - 0.55);
    g.add(ped);

    const pedCap = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.22, 1.95), mats.limestoneTrim);
    pedCap.position.set(sx, 2.25, stairD - 0.55);
    g.add(pedCap);

    // Seated classical scholar figure in pale marble
    const chair = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.85, 0.9), mats.marble);
    chair.position.set(sx, 2.75, stairD - 0.65);
    g.add(chair);
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 1.05, 10), mats.marble);
    torso.position.set(sx, 3.42, stairD - 0.55);
    g.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), mats.marble);
    head.position.set(sx, 4.18, stairD - 0.48);
    g.add(head);
  }

  castReceive(g);
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  physics.addStaticBox(
    cx + fwdX * (stairD / 2),
    1.1,
    cz + fwdZ * (stairD / 2),
    stairW / 2,
    1.1,
    stairD / 2,
    0.5,
    0.05,
    yaw
  );
  return g;
}

/* ================================================================ 8b. LMU Hauptgebäude Haupteingang & Weiße-Rose-Mahnmal */

function buildLmuEntranceAndMemorial(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'LMUHaupteingang';
  // Exact center of LMU Hauptgebäude front wall (id=17973243), facing ESE straight at the west fountain
  const cx = -17.25;
  const cz = -1082.9;
  const yaw = 1.2646;
  g.position.set(cx, 0, cz);
  g.rotation.y = yaw;

  const ivoryMat = new THREE.MeshStandardMaterial({ color: '#ede6d6', roughness: 0.82, metalness: 0.02 });
  const ivoryTrim = new THREE.MeshStandardMaterial({ color: '#f4efe2', roughness: 0.76, metalness: 0.02 });
  const darkRecess = new THREE.MeshStandardMaterial({ color: '#1b1e22', roughness: 0.55, metalness: 0.15 });
  const darkGlass = new THREE.MeshStandardMaterial({ color: '#1e242c', roughness: 0.14, metalness: 0.72 });

  const W = 31.2;
  const D = 2.0;

  // 1. Wide low granite entrance steps leading up to the 5 entrance arches
  for (let i = 0; i < 3; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(27.0 + (2 - i) * 0.8, 0.16, 2.8 - i * 0.65), mats.graniteLight);
    step.position.set(0, 0.08 + i * 0.16, D + (2.8 - i * 0.65) / 2 - 0.1);
    g.add(step);
  }

  // 2. Ground Floor (y = 0..5.6m): recessed dark vestibule + 5 REAL OPEN 3D semicircular entrance arches
  const vestBack = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 5.6, 0.35), darkRecess);
  vestBack.position.set(0, 2.8, 0.2);
  g.add(vestBack);
  // Subtle bronze entrance door frames inside the vestibule
  for (let i = -2; i <= 2; i++) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.8, 0.18), mats.darkIron);
    door.position.set(i * 5.6, 2.35, 0.42);
    g.add(door);
  }

  const bayW = 5.6;
  for (let i = -2; i <= 2; i++) {
    const bx = i * bayW;
    const archWall = createArchSpandrel(bayW, 5.6, 1.95, 3.05, 0.85, ivoryMat);
    archWall.position.set(bx, 0, D - 0.42);
    g.add(archWall);

    const mold = createArchivolt(1.95, 0.22, 1.0, ivoryTrim);
    mold.position.set(bx, 3.05, D - 0.42);
    g.add(mold);
  }
  // End corner piers closing the 5-arch portico
  for (const sx of [-1, 1]) {
    const corner = new THREE.Mesh(new THREE.BoxGeometry(1.6, 16.5, D), ivoryMat);
    corner.position.set(sx * (W / 2 - 0.8), 8.25, D / 2);
    g.add(corner);
  }

  // Classical stone inscription frieze above the entrance portico
  const belt1 = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.45, D + 0.45), ivoryTrim);
  belt1.position.set(0, 5.75, D / 2 + 0.1);
  g.add(belt1);

  const lmuCanvas = document.createElement('canvas');
  lmuCanvas.width = 1024;
  lmuCanvas.height = 64;
  const lmuCtx = lmuCanvas.getContext('2d')!;
  lmuCtx.fillStyle = '#ede6d6';
  lmuCtx.fillRect(0, 0, 1024, 64);
  lmuCtx.strokeStyle = '#c8bfa9';
  lmuCtx.lineWidth = 4;
  lmuCtx.strokeRect(4, 4, 1016, 56);
  lmuCtx.fillStyle = '#4e483c';
  lmuCtx.textAlign = 'center';
  lmuCtx.textBaseline = 'middle';
  lmuCtx.font = '700 34px Georgia, serif';
  lmuCtx.fillText('LUDWIG-MAXIMILIANS-UNIVERSITÄT', 512, 34);
  const lmuTex = new THREE.CanvasTexture(lmuCanvas);
  lmuTex.colorSpace = THREE.SRGBColorSpace;
  lmuTex.anisotropy = 8;
  const titlePlaque = new THREE.Mesh(
    new THREE.PlaneGeometry(19.2, 1.2),
    new THREE.MeshStandardMaterial({ map: lmuTex, roughness: 0.8 })
  );
  titlePlaque.position.set(0, 6.48, D + 0.06);
  g.add(titlePlaque);

  // 3. Piano Nobile (y = 5.95..11.4m — Große Aula): 5 grand 3D Trifora / Bifora round-arched windows!
  const midBack = new THREE.Mesh(new THREE.BoxGeometry(W - 0.4, 5.45, D - 0.35), ivoryMat);
  midBack.position.set(0, 8.68, (D - 0.35) / 2);
  g.add(midBack);

  for (let i = -2; i <= 2; i++) {
    const bx = i * bayW;
    // Recessed dark arched window opening + 3D stone relieving arch + twin slender ivory colonnettes
    const winBg = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.65, 0.12), darkGlass);
    winBg.position.set(bx, 8.85, D - 0.18);
    g.add(winBg);

    const frameTop = createArchSpandrel(bayW, 4.35, 1.85, 2.35, 0.42, ivoryMat);
    frameTop.position.set(bx, 7.05, D - 0.21);
    g.add(frameTop);

    const archTrim = createArchivolt(1.85, 0.22, 0.56, ivoryTrim);
    archTrim.position.set(bx, 9.4, D - 0.21);
    g.add(archTrim);

    // Two slender dividing colonnettes forming the iconic LMU Trifora/Bifora triple arch!
    for (const cxOff of [-0.62, 0.62]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 2.55, 8), ivoryTrim);
      col.position.set(bx + cxOff, 8.32, D - 0.06);
      g.add(col);
    }
    const sill = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.22, 0.38), ivoryTrim);
    sill.position.set(bx, 7.02, D + 0.04);
    g.add(sill);
  }

  // Horizontal cornice separating 2nd and 3rd stories
  const belt2 = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.38, D + 0.42), ivoryTrim);
  belt2.position.set(0, 11.48, D / 2 + 0.1);
  g.add(belt2);

  // 4. Top Story (y = 11.65..16.5m): 5 pairs of twin dark narrow round-arched windows + Bogenfries eaves!
  const topWall = new THREE.Mesh(new THREE.BoxGeometry(W - 0.4, 4.85, D), ivoryMat);
  topWall.position.set(0, 14.08, D / 2);
  g.add(topWall);

  for (let i = -2; i <= 2; i++) {
    const bx = i * bayW;
    for (const sub of [-0.72, 0.72]) {
      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.92, 2.35, 0.12), darkGlass);
      pane.position.set(bx + sub, 13.85, D + 0.02);
      g.add(pane);
      const topArc = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.12, 12), darkGlass);
      topArc.rotation.x = Math.PI / 2;
      topArc.position.set(bx + sub, 15.02, D + 0.02);
      g.add(topArc);
    }
    const midMull = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 2.65, 8), ivoryTrim);
    midMull.position.set(bx, 13.95, D + 0.07);
    g.add(midMull);
  }

  // Projecting Bogenfries corbel cornice & terracotta roof cap blending into main LMU roof
  const eaves = new THREE.Mesh(new THREE.BoxGeometry(W + 1.0, 0.48, D + 0.85), ivoryTrim);
  eaves.position.set(0, 16.52, D / 2 + 0.25);
  g.add(eaves);
  for (let x = -W / 2 + 0.6; x <= W / 2 - 0.6; x += 1.05) {
    const corb = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.42, 0.34), ivoryTrim);
    corb.position.set(x, 16.12, D + 0.16);
    g.add(corb);
  }
  const risalitRoof = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, 1.35, D + 0.4), mats.roofTerracotta);
  risalitRoof.position.set(0, 17.38, D / 2 + 0.05);
  g.add(risalitRoof);

  // 5. Weiße-Rose-Mahnmal: scattered pale bronze/stone flyer plaques set flush in front of the entrance
  const flyerMat = new THREE.MeshStandardMaterial({ color: '#d8d0c0', roughness: 0.55, metalness: 0.28 });
  const flyers: Array<[number, number, number]> = [
    [-4.8, 5.2, 0.3], [-2.9, 6.4, -0.5], [-1.1, 4.9, 0.8], [0.4, 7.1, -0.2],
    [2.1, 5.6, 0.45], [3.9, 6.8, -0.7], [5.4, 5.1, 0.15], [-3.8, 8.2, 1.1],
    [-1.6, 8.8, -0.4], [1.2, 9.2, 0.6], [3.5, 8.5, -0.9], [-0.3, 6.1, 0.2],
    [-6.2, 6.7, -0.3], [6.1, 7.4, 0.5], [0.8, 10.6, -0.15], [-2.4, 10.2, 0.7],
  ];
  for (const [fx, fz, rot] of flyers) {
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.03, 0.64), flyerMat);
    plaque.position.set(fx, 0.032, fz);
    plaque.rotation.y = rot;
    g.add(plaque);
  }

  castReceive(g);
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  physics.addStaticBox(cx + fwdX * (D / 2), 4.0, cz + fwdZ * (D / 2), W / 2, 4.0, D / 2, 0.5, 0.05, yaw);
  return g;
}

/* ================================================================ 8c. St. Ludwig (Ludwigskirche) */

/** Procedural Munich Ludwigskirche glazed-tile diamond mosaic roof texture */
function createLudwigMosaicRoofTex(): THREE.CanvasTexture {
  const tex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#53585c';
      ctx.fillRect(0, 0, s, s);
      const cell = s / 4;
      const palette = ['#ede5d2', '#a84e36', '#4c6e58', '#d6a54b', '#3f464b'];
      for (let r = -1; r <= 4; r++) {
        for (let c = -1; c <= 4; c++) {
          const cx = (c + (r % 2 ? 0.5 : 0)) * cell;
          const cy = r * cell;
          const col = palette[((r * 3 + c * 2) % palette.length + palette.length) % palette.length];
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(cx, cy - cell * 0.46);
          ctx.lineTo(cx + cell * 0.46, cy);
          ctx.lineTo(cx, cy + cell * 0.46);
          ctx.lineTo(cx - cell * 0.46, cy);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#33383c';
          ctx.lineWidth = 3;
          ctx.stroke();

          // Inner contrasting lozenge jewel
          ctx.fillStyle = (r + c) % 2 === 0 ? '#f0e9d8' : '#7a3c2d';
          ctx.beginPath();
          ctx.moveTo(cx, cy - cell * 0.19);
          ctx.lineTo(cx + cell * 0.19, cy);
          ctx.lineTo(cx, cy + cell * 0.19);
          ctx.lineTo(cx - cell * 0.19, cy);
          ctx.closePath();
          ctx.fill();
        }
      }
    },
    true
  );
  tex.repeat.set(0.18, 0.18);
  return tex;
}

/** Procedural circular church tower clock face with golden Roman numerals & hands */
function createChurchClockTex(): THREE.CanvasTexture {
  return canvasTexture(
    256,
    (ctx, s) => {
      const r = s / 2;
      ctx.fillStyle = '#1f262e';
      ctx.beginPath();
      ctx.arc(r, r, r - 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#dfb548';
      ctx.lineWidth = 10;
      ctx.stroke();

      // Hour ticks
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.strokeStyle = '#e7c15a';
        ctx.lineWidth = i % 3 === 0 ? 7 : 4;
        ctx.beginPath();
        ctx.moveTo(r + Math.cos(a) * (r * 0.68), r + Math.sin(a) * (r * 0.68));
        ctx.lineTo(r + Math.cos(a) * (r * 0.86), r + Math.sin(a) * (r * 0.86));
        ctx.stroke();
      }
      // Clock hands (10:10)
      ctx.strokeStyle = '#f2cf68';
      ctx.lineCap = 'round';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(r, r);
      ctx.lineTo(r - r * 0.38, r - r * 0.25);
      ctx.stroke();
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(r, r);
      ctx.lineTo(r + r * 0.52, r - r * 0.36);
      ctx.stroke();
      ctx.fillStyle = '#f2cf68';
      ctx.beginPath();
      ctx.arc(r, r, 10, 0, Math.PI * 2);
      ctx.fill();
    },
    false
  );
}

/** Procedural circular stained-glass rose window with radial limestone wheel tracery */
function createRoseWindowTex(): THREE.CanvasTexture {
  return canvasTexture(
    512,
    (ctx, s) => {
      const r = s / 2;
      ctx.fillStyle = '#192338';
      ctx.beginPath();
      ctx.arc(r, r, r, 0, Math.PI * 2);
      ctx.fill();

      // Vibrant stained glass radial petals
      const spokes = 12;
      for (let i = 0; i < spokes; i++) {
        const a0 = (i / spokes) * Math.PI * 2;
        const a1 = ((i + 1) / spokes) * Math.PI * 2;
        const grad = ctx.createRadialGradient(r, r, 24, r, r, r * 0.9);
        grad.addColorStop(0, '#d89b32');
        grad.addColorStop(0.45, i % 2 === 0 ? '#234a8c' : '#8c2832');
        grad.addColorStop(0.85, i % 2 === 0 ? '#1b3563' : '#5e1d26');
        grad.addColorStop(1, '#141c2b');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(r, r);
        ctx.arc(r, r, r * 0.92, a0, a1);
        ctx.closePath();
        ctx.fill();
      }

      // Crisp pale Kelheim stone radial wheel tracery
      ctx.strokeStyle = '#ede7da';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(r, r, r * 0.92, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(r, r, r * 0.56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r, r, r * 0.22, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < spokes; i++) {
        const a = (i / spokes) * Math.PI * 2;
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.moveTo(r + Math.cos(a) * (r * 0.22), r + Math.sin(a) * (r * 0.22));
        ctx.lineTo(r + Math.cos(a) * (r * 0.92), r + Math.sin(a) * (r * 0.92));
        ctx.stroke();
      }
    },
    false
  );
}

/** Creates a triangular extruded gabled roof block */
export function createGabledRoof(width: number, ridgeH: number, length: number, mat: THREE.Material): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  shape.lineTo(width / 2, 0);
  shape.lineTo(0, ridgeH);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
  geo.translate(0, 0, -length / 2);
  return new THREE.Mesh(geo, mat);
}

/** Creates a Latin cross finial in gold or stone */
function createCross(height: number, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const t = height * 0.11;
  const vert = new THREE.Mesh(new THREE.BoxGeometry(t, height, t), mat);
  vert.position.y = height / 2;
  g.add(vert);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(height * 0.58, t, t), mat);
  arm.position.y = height * 0.68;
  g.add(arm);
  return g;
}

function buildStLudwig(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'StLudwig';
  // Exact midpoint between south & north towers; local +Z faces WNW directly onto Ludwigstraße
  const cx = 5.24;
  const cz = -877.8;
  const yaw = -1.8864;
  g.position.set(cx, 0, cz);
  g.rotation.y = yaw;

  const stone = new THREE.MeshStandardMaterial({ color: '#eeeae0', roughness: 0.8, metalness: 0.02 });
  const trim = new THREE.MeshStandardMaterial({ color: '#f7f4ec', roughness: 0.74, metalness: 0.02 });
  const stoneDark = new THREE.MeshStandardMaterial({ color: '#d2ccc0', roughness: 0.86, metalness: 0.02 });
  const darkRecess = new THREE.MeshStandardMaterial({ color: '#1b1e23', roughness: 0.55, metalness: 0.12 });
  const darkWindow = new THREE.MeshStandardMaterial({ color: '#1d2530', roughness: 0.18, metalness: 0.65 });
  const spireSlate = new THREE.MeshStandardMaterial({ color: '#4c575c', roughness: 0.62, metalness: 0.18 });
  const mosaicRoofMat = new THREE.MeshStandardMaterial({
    map: createLudwigMosaicRoofTex(),
    roughness: 0.58,
    metalness: 0.08,
  });
  const clockMat = new THREE.MeshStandardMaterial({ map: createChurchClockTex(), roughness: 0.4 });
  const roseMat = new THREE.MeshStandardMaterial({ map: createRoseWindowTex(), roughness: 0.25, metalness: 0.2 });

  const frontZ = 3.8; // West facade line facing Ludwigstraße

  // 1. Grand forecourt staircase (Freitreppe) leading to the 5-arch entrance loggia
  for (let i = 0; i < 6; i++) {
    const d = 4.2 - i * 0.58;
    const step = new THREE.Mesh(new THREE.BoxGeometry(26.0 + (5 - i) * 0.5, 0.18, d), mats.graniteLight);
    step.position.set(0, 0.09 + i * 0.18, frontZ + d / 2);
    g.add(step);
  }

  // 2. Open 5-arch entrance Vorhalle (loggia) between the two towers (y = 1.08 .. 10.2m)
  const loggiaW = 32.8;
  const bayW = loggiaW / 5; // 6.56m
  const vestBack = new THREE.Mesh(new THREE.BoxGeometry(loggiaW, 9.2, 0.6), darkRecess);
  vestBack.position.set(0, 5.6, frontZ - 3.6);
  g.add(vestBack);
  // 3 monumental arched bronze church doors inside the loggia
  for (const dx of [-bayW, 0, bayW]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(2.8, 4.6, 0.25), mats.bronze);
    door.position.set(dx, 3.4, frontZ - 3.2);
    g.add(door);
  }
  const loggiaFloor = new THREE.Mesh(new THREE.BoxGeometry(loggiaW, 1.08, 4.0), mats.granite);
  loggiaFloor.position.set(0, 0.54, frontZ - 2.0);
  g.add(loggiaFloor);
  const loggiaRoof = new THREE.Mesh(new THREE.BoxGeometry(loggiaW + 0.4, 0.7, 4.3), trim);
  loggiaRoof.position.set(0, 10.35, frontZ - 1.9);
  g.add(loggiaRoof);

  for (let i = -2; i <= 2; i++) {
    const bx = i * bayW;
    const arch = createArchSpandrel(bayW, 9.0, 2.25, 5.2, 1.15, stone);
    arch.position.set(bx, 1.08, frontZ - 0.55);
    g.add(arch);
    const mold = createArchivolt(2.25, 0.28, 1.35, trim);
    mold.position.set(bx, 6.28, frontZ - 0.55);
    g.add(mold);
  }

  // 5 sculpted white-limestone statues (Christus & die 4 Evangelisten by Schwanthaler!) atop the loggia cornice
  for (let i = -2; i <= 2; i++) {
    const st = createStatueOnPedestal(0.55, i === 0 ? 2.85 : 2.55, trim, trim);
    st.position.set(i * 4.6, 10.7, frontZ - 0.35);
    g.add(st);
  }

  // 3. Central West Gable Facade (Schaufassade, y = 10.4 .. 35.2m) + Iconic Rose Window
  const facadeW = 32.8;
  const facadeWall = new THREE.Mesh(new THREE.BoxGeometry(facadeW, 15.6, 2.2), stone);
  facadeWall.position.set(0, 18.2, frontZ - 2.7);
  g.add(facadeWall);

  // Horizontal cornice & Bogenfries band across west facade
  const fBelt = new THREE.Mesh(new THREE.BoxGeometry(facadeW + 0.6, 0.55, 2.7), trim);
  fBelt.position.set(0, 25.8, frontZ - 2.6);
  g.add(fBelt);

  // Huge 6.6m-diameter circular Rose Window (Fensterrose) centered above the loggia!
  const roseZ = frontZ - 1.54;
  const roseRing = new THREE.Mesh(new THREE.TorusGeometry(3.45, 0.34, 12, 32), trim);
  roseRing.position.set(0, 18.4, roseZ);
  g.add(roseRing);
  const roseGlass = new THREE.Mesh(new THREE.CircleGeometry(3.32, 32), roseMat);
  roseGlass.position.set(0, 18.4, roseZ - 0.04);
  g.add(roseGlass);

  // Flanking tall paired Romanesque round-arched lancet windows left & right of the rose window
  for (const sx of [-1, 1]) {
    for (const ox of [8.6, 11.8]) {
      const pane = new THREE.Mesh(new THREE.BoxGeometry(1.55, 5.6, 0.16), darkWindow);
      pane.position.set(sx * ox, 17.6, roseZ - 0.02);
      g.add(pane);
      const topArc = new THREE.Mesh(new THREE.CylinderGeometry(0.775, 0.775, 0.16, 14), darkWindow);
      topArc.rotation.x = Math.PI / 2;
      topArc.position.set(sx * ox, 20.4, roseZ - 0.02);
      g.add(topArc);
      const sill = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.24, 0.35), trim);
      sill.position.set(sx * ox, 14.75, roseZ + 0.05);
      g.add(sill);
    }
  }

  // Tall Triangular West Gable (Dreiecksgiebel) crowning the central nave facade + cross finial
  const westGable = createGabledRoof(18.6, 9.8, 2.5, stone);
  westGable.position.set(0, 26.0, frontZ - 2.7);
  g.add(westGable);
  const gableTrim = createGabledRoof(19.4, 10.2, 0.55, trim);
  gableTrim.position.set(0, 26.0, frontZ - 1.52);
  g.add(gableTrim);
  // Small circular oculus in the gable triangle
  const gableOc = new THREE.Mesh(new THREE.CircleGeometry(1.15, 20), roseMat);
  gableOc.position.set(0, 29.5, frontZ - 1.2);
  g.add(gableOc);
  // Stone cross atop the west gable peak
  const gableCross = createCross(2.6, trim);
  gableCross.position.set(0, 36.1, frontZ - 1.6);
  g.add(gableCross);

  // 4. TWO ICONIC 71-METER WHITE-LIMESTONE TWIN TOWERS (Südturm x=+20.48, Nordturm x=-20.48)
  const towerXs = [-20.48, 20.48];
  for (const tx of towerXs) {
    const tower = new THREE.Group();
    tower.position.set(tx, 0, 0);

    // Rusticated lower plinth (y = 0 .. 10.5m)
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(8.5, 10.5, 8.5), stoneDark);
    plinth.position.y = 5.25;
    tower.add(plinth);

    // Main tall square limestone shaft (y = 10.5 .. 48.0m)
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(8.0, 37.5, 8.0), stone);
    shaft.position.y = 29.25;
    tower.add(shaft);

    // 4 crisp corner pilasters (Lisenen) running up the shaft
    for (const px of [-3.75, 3.75]) {
      for (const pz of [-3.75, 3.75]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.75, 38.0, 0.75), trim);
        pil.position.set(px, 29.2, pz);
        tower.add(pil);
      }
    }

    // 5 horizontal belt cornices (Gurtgesimse) dividing the tower into authentic Neo-Romanesque stories
    for (const by of [10.5, 19.5, 28.5, 37.2, 47.6]) {
      const belt = new THREE.Mesh(new THREE.BoxGeometry(8.75, 0.58, 8.75), trim);
      belt.position.y = by;
      tower.add(belt);
    }

    // Stacked Romanesque arched windows on all 4 sides of tiers 2 & 3
    for (const wy of [15.0, 24.0]) {
      for (let side = 0; side < 4; side++) {
        const ang = (side * Math.PI) / 2;
        const winG = new THREE.Group();
        winG.rotation.y = ang;
        for (const ox of [-1.25, 1.25]) {
          const wBox = new THREE.Mesh(new THREE.BoxGeometry(0.95, 3.2, 0.14), darkWindow);
          wBox.position.set(ox, wy, 4.02);
          winG.add(wBox);
          const wArc = new THREE.Mesh(new THREE.CylinderGeometry(0.475, 0.475, 0.14, 12), darkWindow);
          wArc.rotation.x = Math.PI / 2;
          wArc.position.set(ox, wy + 1.6, 4.02);
          winG.add(wArc);
        }
        tower.add(winG);
      }
    }

    // Tier 4 (y = 32.8m): iconic dark circular tower clock faces on West (+Z) & East (-Z) + North/South!
    for (let side = 0; side < 4; side++) {
      const ang = (side * Math.PI) / 2;
      const clock = new THREE.Mesh(new THREE.CircleGeometry(1.75, 24), clockMat);
      clock.position.set(Math.sin(ang) * 4.07, 32.8, Math.cos(ang) * 4.07);
      clock.rotation.y = ang;
      tower.add(clock);
    }

    // Tier 5 — Belfry (Glockenstube, y = 38.2 .. 46.5m): tall triple Romanesque sound arcades on all 4 sides!
    for (let side = 0; side < 4; side++) {
      const ang = (side * Math.PI) / 2;
      const belfryG = new THREE.Group();
      belfryG.rotation.y = ang;
      for (const ox of [-1.85, 0, 1.85]) {
        const louver = new THREE.Mesh(new THREE.BoxGeometry(1.18, 5.4, 0.18), darkRecess);
        louver.position.set(ox, 42.1, 4.02);
        belfryG.add(louver);
        const lArc = new THREE.Mesh(new THREE.CylinderGeometry(0.59, 0.59, 0.18, 12), darkRecess);
        lArc.rotation.x = Math.PI / 2;
        lArc.position.set(ox, 44.8, 4.02);
        belfryG.add(lArc);
      }
      // Slender white stone colonnettes between belfry arches
      for (const cxCol of [-0.92, 0.92]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 5.8, 8), trim);
        col.position.set(cxCol, 42.3, 4.09);
        belfryG.add(col);
      }
      tower.add(belfryG);
    }

    // 4 steep triangular stone gables (Wimperge) transitioning into the tall slender octagonal spire!
    const gA = createGabledRoof(8.2, 5.4, 8.2, trim);
    gA.position.y = 47.8;
    tower.add(gA);
    const gB = createGabledRoof(8.2, 5.4, 8.2, trim);
    gB.rotation.y = Math.PI / 2;
    gB.position.y = 47.8;
    tower.add(gB);

    // Tall slender octagonal slate spire rising to 70.5 m!
    const spire = new THREE.Mesh(new THREE.ConeGeometry(3.85, 22.4, 8), spireSlate);
    spire.rotation.y = Math.PI / 8;
    spire.position.y = 48.2 + 11.2; // tip at y = 70.6m!
    tower.add(spire);

    // Golden orb + tall gleaming Latin cross crowning each 71m tower!
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), mats.gold);
    orb.position.y = 70.7;
    tower.add(orb);
    const cross = createCross(3.1, mats.gold);
    cross.position.y = 70.9;
    tower.add(cross);

    g.add(tower);
  }

  // 5. Cruciform Basilica Nave (Langhaus), Side Aisles, Transept (Querschiff) & Eastern Apse with MOSAIC ROOF!
  const naveLen = 65.0;
  const naveCenterZ = frontZ - 3.8 - naveLen / 2; // spans z = 0 .. -65
  const naveBody = new THREE.Mesh(new THREE.BoxGeometry(17.2, 26.0, naveLen), stone);
  naveBody.position.set(0, 13.0, naveCenterZ);
  g.add(naveBody);

  // Steep gabled world-famous Ludwigskirche Mosaic Roof over the central nave!
  const naveRoof = createGabledRoof(18.6, 9.6, naveLen + 1.2, mosaicRoofMat);
  naveRoof.position.set(0, 26.0, naveCenterZ);
  g.add(naveRoof);

  // Clerestory round-arched windows high on both nave walls
  for (const sx of [-1, 1]) {
    for (let wz = -6; wz >= -58; wz -= 6.5) {
      if (wz < -33 && wz > -51) continue; // inside transept crossing
      const cw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 4.2, 1.9), darkWindow);
      cw.position.set(sx * 8.64, 20.5, wz);
      g.add(cw);
      const ca = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.16, 12), darkWindow);
      ca.rotation.z = Math.PI / 2;
      ca.position.set(sx * 8.64, 22.6, wz);
      g.add(ca);
    }
  }

  // Flanking lower side aisles (Seitenschiffe) with mosaic lean-to roofs
  const aisleBody = new THREE.Mesh(new THREE.BoxGeometry(33.2, 14.5, naveLen - 4.0), stone);
  aisleBody.position.set(0, 7.25, naveCenterZ);
  g.add(aisleBody);
  for (const sx of [-1, 1]) {
    const leanRoof = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.55, naveLen - 3.6), mosaicRoofMat);
    leanRoof.position.set(sx * 12.6, 15.8, naveCenterZ);
    leanRoof.rotation.z = sx * -0.32;
    g.add(leanRoof);
  }

  // Grand Transept (Querschiff) centered at z = -42.0m with mosaic gabled roof & side rose windows
  const trZ = -42.0;
  const trW = 42.0;
  const trD = 15.6;
  const transept = new THREE.Mesh(new THREE.BoxGeometry(trW, 26.0, trD), stone);
  transept.position.set(0, 13.0, trZ);
  g.add(transept);

  const trRoof = createGabledRoof(trD + 1.4, 9.6, trW + 1.0, mosaicRoofMat);
  trRoof.rotation.y = Math.PI / 2;
  trRoof.position.set(0, 26.0, trZ);
  g.add(trRoof);

  for (const sx of [-1, 1]) {
    const trRose = new THREE.Mesh(new THREE.CircleGeometry(2.65, 24), roseMat);
    trRose.position.set(sx * (trW / 2 + 0.08), 18.8, trZ);
    trRose.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    g.add(trRose);
  }

  // Semicircular Eastern Apse (Chor-Apsis)
  const apse = new THREE.Mesh(new THREE.CylinderGeometry(7.8, 7.8, 20.5, 18), stone);
  apse.position.set(0, 10.25, -65.0);
  g.add(apse);
  const apseRoof = new THREE.Mesh(new THREE.ConeGeometry(8.3, 6.2, 18), mosaicRoofMat);
  apseRoof.position.set(0, 23.6, -65.0);
  g.add(apseRoof);

  // 6. Symmetrical Flanking Open-Arched Cloister Arcades (Arkadengänge connecting towers to Pfarrhaus/Pavilion!)
  for (const sx of [-1, 1]) {
    const arcLen = 20.8;
    const arcCenterX = sx * (24.5 + arcLen / 2);
    const arcBay = arcLen / 5;
    // Back wall of the open cloister walkway
    const backW = new THREE.Mesh(new THREE.BoxGeometry(arcLen, 7.6, 0.8), stoneDark);
    backW.position.set(arcCenterX, 3.8, -2.5);
    g.add(backW);
    // 5 open 3D semicircular stone arches facing Ludwigstraße
    for (let k = 0; k < 5; k++) {
      const ax = sx * (24.5 + arcBay * (k + 0.5));
      const sp = createArchSpandrel(arcBay, 7.6, 1.45, 4.1, 0.9, stone);
      sp.position.set(ax, 0, 2.2);
      g.add(sp);
      const mo = createArchivolt(1.45, 0.2, 1.05, trim);
      mo.position.set(ax, 4.1, 2.2);
      g.add(mo);
    }
    const arcCornice = new THREE.Mesh(new THREE.BoxGeometry(arcLen + 0.4, 0.42, 6.0), trim);
    arcCornice.position.set(arcCenterX, 7.75, -0.1);
    g.add(arcCornice);
    const arcRoof = createGabledRoof(6.2, 2.1, arcLen + 0.4, mats.roofTerracotta);
    arcRoof.rotation.y = Math.PI / 2;
    arcRoof.position.set(arcCenterX, 7.95, -0.1);
    g.add(arcRoof);
  }

  castReceive(g);

  // Clean static physics colliders aligned to St. Ludwig's local frame
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  const addBox = (lx: number, lz: number, hx: number, hy: number, hz: number) => {
    physics.addStaticBox(
      cx + rightX * lx + fwdX * lz,
      hy,
      cz + rightZ * lx + fwdZ * lz,
      hx,
      hy,
      hz,
      0.5,
      0.05,
      yaw
    );
  };
  addBox(0, naveCenterZ, 16.8, 5.0, naveLen / 2 + 2.0); // main basilica & aisles
  addBox(0, trZ, trW / 2, 5.0, trD / 2); // transept
  addBox(-20.48, 0, 4.4, 5.0, 4.4); // north tower
  addBox(20.48, 0, 4.4, 5.0, 4.4); // south tower
  addBox(-34.9, -0.1, 10.5, 4.0, 3.0); // north cloister arcade
  addBox(34.9, -0.1, 10.5, 4.0, 3.0); // south cloister arcade

  return g;
}

/* ================================================================ 8d. Theatinerkirche St. Kajetan am Odeonsplatz */

/** Creates an extruded Baroque S-scroll volute wing (for Cuvilliés gable & Theatinerkirche tower corners) */
function createBaroqueVolute(width: number, height: number, depth: number, mat: THREE.Material): THREE.Mesh {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(width, 0);
  s.bezierCurveTo(width * 0.95, height * 0.42, width * 0.45, height * 0.52, width * 0.22, height * 0.86);
  s.quadraticCurveTo(width * 0.12, height, 0, height);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 14 });
  geo.translate(0, 0, -depth / 2);
  return new THREE.Mesh(geo, mat);
}

function buildTheatinerkirche(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Theatinerkirche';
  // Exact midpoint between North & South towers; local +Z faces ESE directly onto Odeonsplatz!
  const cx = -279.32;
  const cz = -113.32;
  const yaw = 1.304;
  g.position.set(cx, 0, cz);
  g.rotation.y = yaw;

  const ochre = new THREE.MeshStandardMaterial({ color: '#ecc552', roughness: 0.76, metalness: 0.02 });
  const ochreDark = new THREE.MeshStandardMaterial({ color: '#d7ad3c', roughness: 0.82, metalness: 0.02 });
  const whiteTrim = new THREE.MeshStandardMaterial({ color: '#f6f2e6', roughness: 0.7, metalness: 0.02 });
  const copperDome = new THREE.MeshStandardMaterial({ color: '#55947d', roughness: 0.44, metalness: 0.36 });
  const copperRib = new THREE.MeshStandardMaterial({ color: '#457d68', roughness: 0.48, metalness: 0.4 });
  const roofSlate = new THREE.MeshStandardMaterial({ color: '#6b473a', roughness: 0.82, metalness: 0.04 });
  const darkRecess = new THREE.MeshStandardMaterial({ color: '#1b1d21', roughness: 0.55, metalness: 0.12 });
  const darkWindow = new THREE.MeshStandardMaterial({ color: '#1d252e', roughness: 0.16, metalness: 0.7 });
  const clockMat = new THREE.MeshStandardMaterial({ map: createChurchClockTex(), roughness: 0.38 });

  const frontZ = 4.6; // East facade plane facing Odeonsplatz

  // 1. Broad Granite Entrance Steps (Freitreppe facing Odeonsplatz)
  for (let i = 0; i < 6; i++) {
    const d = 3.6 - i * 0.5;
    const step = new THREE.Mesh(new THREE.BoxGeometry(27.0 + (5 - i) * 0.5, 0.18, d), mats.graniteLight);
    step.position.set(0, 0.09 + i * 0.18, frontZ + d / 2);
    g.add(step);
  }

  // 2. Iconic Cuvilliés Rococo-Baroque East Facade (between the twin towers, x = -18..+18, y = 1..35m)
  const facW = 35.4;
  // Lower & Upper facade body in saturated saffron-ochre
  const facBody = new THREE.Mesh(new THREE.BoxGeometry(facW, 27.2, 3.6), ochre);
  facBody.position.set(0, 13.6, frontZ - 1.8);
  g.add(facBody);

  // Rusticated stone plinth band
  const facPlinth = new THREE.Mesh(new THREE.BoxGeometry(facW + 0.4, 2.2, 3.9), whiteTrim);
  facPlinth.position.set(0, 1.1, frontZ - 1.8);
  g.add(facPlinth);

  // Projecting Baroque entablatures dividing lower order (y=14.6) & upper order (y=27.2)
  for (const ey of [14.6, 27.2]) {
    const ent = new THREE.Mesh(new THREE.BoxGeometry(facW + 1.4, 1.25, 4.4), whiteTrim);
    ent.position.set(0, ey, frontZ - 1.55);
    g.add(ent);
    const dentil = new THREE.Mesh(new THREE.BoxGeometry(facW + 0.8, 0.45, 4.1), ochreDark);
    dentil.position.set(0, ey - 0.78, frontZ - 1.65);
    g.add(dentil);
  }

  // Paired white Composite columns across BOTH facade stories (signature Theatinerkirche rhythm!)
  const colPairs = [-14.2, -12.6, -5.8, -4.2, 4.2, 5.8, 12.6, 14.2];
  for (const colX of colPairs) {
    // Lower order columns (y = 2.0 .. 14.0m)
    const cLow = createClassicalColumn(12.0, 0.42, whiteTrim, whiteTrim);
    cLow.position.set(colX, 2.0, frontZ + 0.25);
    g.add(cLow);
    // Upper order columns (y = 15.2 .. 26.6m)
    const cHigh = createClassicalColumn(11.4, 0.38, whiteTrim, whiteTrim);
    cHigh.position.set(colX, 15.2, frontZ + 0.22);
    g.add(cHigh);
  }

  // Three monumental arched church portals on the ground story (center main portal + 2 flanking portals)
  const portalSpecs: Array<[number, number, number]> = [
    [0, 3.8, 7.6],
    [-9.2, 2.6, 6.0],
    [9.2, 2.6, 6.0],
  ];
  for (const [px, pw, ph] of portalSpecs) {
    const portalRecess = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, 0.55), darkRecess);
    portalRecess.position.set(px, 1.08 + ph / 2, frontZ - 0.08);
    g.add(portalRecess);
    const door = new THREE.Mesh(new THREE.BoxGeometry(pw - 0.4, ph - 1.1, 0.25), mats.bronze);
    door.position.set(px, 1.08 + (ph - 1.1) / 2, frontZ + 0.08);
    g.add(door);
    const pArch = new THREE.Mesh(new THREE.CylinderGeometry(pw / 2, pw / 2, 0.55, 16), darkRecess);
    pArch.rotation.x = Math.PI / 2;
    pArch.position.set(px, 1.08 + ph, frontZ - 0.08);
    g.add(pArch);
    const pFrame = createArchivolt(pw / 2, 0.35, 0.55, whiteTrim);
    pFrame.position.set(px, 1.08 + ph, frontZ + 0.14);
    g.add(pFrame);
    // Curved Baroque pediment over each portal
    const ped = new THREE.Mesh(new THREE.BoxGeometry(pw + 1.4, 0.55, 0.72), whiteTrim);
    ped.position.set(px, 1.08 + ph + pw / 2 + 0.45, frontZ + 0.22);
    g.add(ped);
  }

  // Upper facade centerpiece: grand arched Baroque window + flanking saint niches with white statues!
  const centerWin = new THREE.Mesh(new THREE.BoxGeometry(3.4, 5.8, 0.25), darkWindow);
  centerWin.position.set(0, 19.8, frontZ + 0.04);
  g.add(centerWin);
  const cwArc = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.25, 16), darkWindow);
  cwArc.rotation.x = Math.PI / 2;
  cwArc.position.set(0, 22.7, frontZ + 0.04);
  g.add(cwArc);
  const cwMold = createArchivolt(1.7, 0.34, 0.45, whiteTrim);
  cwMold.position.set(0, 22.7, frontZ + 0.12);
  g.add(cwMold);

  // 4 White Baroque Saint Statues in recessed niches (upper & lower flanking bays)
  for (const sx of [-9.2, 9.2]) {
    // Upper recessed niche + statue
    const niche = new THREE.Mesh(new THREE.BoxGeometry(2.2, 4.6, 0.25), ochreDark);
    niche.position.set(sx, 19.6, frontZ + 0.02);
    g.add(niche);
    const nArch = createArchivolt(1.1, 0.24, 0.36, whiteTrim);
    nArch.position.set(sx, 21.9, frontZ + 0.12);
    g.add(nArch);
    const saint = createStatueOnPedestal(0.45, 3.1, whiteTrim, whiteTrim);
    saint.position.set(sx, 17.3, frontZ + 0.25);
    g.add(saint);
  }

  // Ornate Rococo Central Gable (Volutengiebel by Cuvilliés, y = 27.8 .. 35.8m)
  const gableCore = new THREE.Mesh(new THREE.BoxGeometry(11.6, 6.2, 2.2), ochre);
  gableCore.position.set(0, 30.9, frontZ - 1.1);
  g.add(gableCore);
  const gableTri = createGabledRoof(12.6, 3.4, 2.5, whiteTrim);
  gableTri.position.set(0, 34.0, frontZ - 1.1);
  g.add(gableTri);
  // Oval Baroque oculus & golden Bavarian Elector cartouche in the gable
  const gableOculus = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 0.3, 18), darkWindow);
  gableOculus.rotation.x = Math.PI / 2;
  gableOculus.scale.set(0.82, 1, 1.18);
  gableOculus.position.set(0, 31.1, frontZ + 0.02);
  g.add(gableOculus);
  const gableGold = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.28, 14), mats.gold);
  gableGold.rotation.x = Math.PI / 2;
  gableGold.position.set(0, 35.1, frontZ + 0.18);
  g.add(gableGold);
  const gableCross = createCross(2.5, mats.gold);
  gableCross.position.set(0, 37.3, frontZ - 1.0);
  g.add(gableCross);

  // Sweeping Rococo S-scroll Volute wings flanking the central gable + decorative Baroque urns!
  for (const sx of [-1, 1]) {
    const vol = createBaroqueVolute(7.4, 6.8, 1.5, whiteTrim);
    vol.scale.x = sx;
    vol.position.set(sx * 5.7, 27.8, frontZ - 1.0);
    g.add(vol);

    // Decorative white Baroque finial urns atop the outer facade balustrade
    for (const ux of [12.4, 15.2]) {
      const urn = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.32, 1.55, 10), whiteTrim);
      urn.position.set(sx * ux, 28.6, frontZ - 0.4);
      g.add(urn);
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 8), whiteTrim);
      finial.position.set(sx * ux, 29.55, frontZ - 0.4);
      g.add(finial);
    }
  }

  // 3. TWO ICONIC 66-METER HIGH-BAROQUE TWIN TOWERS WITH CORNER VOLUTES & GREEN BELL-DOMES (x = ±22.05m)
  for (const tx of [-22.05, 22.05]) {
    const tower = new THREE.Group();
    tower.position.set(tx, 0, 0);

    // Square Baroque ochre shaft (y = 0 .. 42.0m)
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(8.8, 42.0, 8.8), ochre);
    shaft.position.y = 21.0;
    tower.add(shaft);

    // Paired white corner pilasters framing all 4 faces
    for (const px of [-3.95, 3.95]) {
      for (const pz of [-3.95, 3.95]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.95, 42.2, 0.95), whiteTrim);
        pil.position.set(px, 21.1, pz);
        tower.add(pil);
      }
    }

    // Layered white projecting Baroque cornices
    for (const by of [14.6, 27.2, 35.8, 42.0]) {
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(9.9, 0.85, 9.9), whiteTrim);
      cornice.position.y = by;
      tower.add(cornice);
    }

    // Arched Baroque windows + circular tower clocks on all 4 sides
    for (let side = 0; side < 4; side++) {
      const ang = (side * Math.PI) / 2;
      const sideG = new THREE.Group();
      sideG.rotation.y = ang;
      for (const wy of [20.5, 31.2]) {
        const w = new THREE.Mesh(new THREE.BoxGeometry(2.1, 4.2, 0.18), darkWindow);
        w.position.set(0, wy, 4.44);
        sideG.add(w);
        const wArc = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.18, 12), darkWindow);
        wArc.rotation.x = Math.PI / 2;
        wArc.position.set(0, wy + 2.1, 4.44);
        sideG.add(wArc);
        const wPed = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.36, 0.35), whiteTrim);
        wPed.position.set(0, wy + 3.25, 4.5);
        sideG.add(wPed);
      }
      // Tower clock dial in the upper story (y = 38.9m)
      const clock = new THREE.Mesh(new THREE.CircleGeometry(1.65, 22), clockMat);
      clock.position.set(0, 38.9, 4.48);
      sideG.add(clock);
      tower.add(sideG);
    }

    // Octagonal Baroque Belfry Drum (y = 42.4 .. 50.6m) with white corner pilasters & arched sound openings
    const belfry = new THREE.Mesh(new THREE.CylinderGeometry(3.85, 4.05, 8.2, 8), ochre);
    belfry.rotation.y = Math.PI / 8;
    belfry.position.y = 46.5;
    tower.add(belfry);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const bWin = new THREE.Mesh(new THREE.BoxGeometry(1.35, 4.4, 0.2), darkRecess);
      bWin.position.set(Math.sin(a) * 3.68, 46.2, Math.cos(a) * 3.68);
      bWin.rotation.y = a;
      tower.add(bWin);
      const bPil = new THREE.Mesh(new THREE.BoxGeometry(0.42, 8.3, 0.42), whiteTrim);
      const pa = a + Math.PI / 8;
      bPil.position.set(Math.sin(pa) * 3.85, 46.5, Math.cos(pa) * 3.85);
      bPil.rotation.y = pa;
      tower.add(bPil);
    }
    const belfryCap = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.0, 0.72, 8), whiteTrim);
    belfryCap.rotation.y = Math.PI / 8;
    belfryCap.position.y = 50.8;
    tower.add(belfryCap);

    // Iconic Theatinerkirche S-scroll BAROQUE VOLUTES curling diagonally at all 4 tower corners (y = 42.2..49.0m)!
    for (let k = 0; k < 4; k++) {
      const diagAng = (k * Math.PI) / 2 + Math.PI / 4;
      const vol = createBaroqueVolute(2.8, 6.4, 0.85, whiteTrim);
      vol.rotation.y = diagAng + Math.PI / 2;
      vol.position.set(Math.sin(diagAng) * 3.25, 42.3, Math.cos(diagAng) * 3.25);
      tower.add(vol);
    }

    // Sinuous High-Baroque Verdigris Copper-Green Bell-Dome (Glockenhaube, y = 51.1 .. 60.0m)
    const bellPts = [
      new THREE.Vector2(4.0, 0),
      new THREE.Vector2(4.15, 1.2),
      new THREE.Vector2(3.75, 2.8),
      new THREE.Vector2(2.75, 4.6),
      new THREE.Vector2(2.15, 6.2),
      new THREE.Vector2(2.55, 7.2),
      new THREE.Vector2(1.95, 8.3),
      new THREE.Vector2(1.35, 8.9),
    ];
    const bellDome = new THREE.Mesh(new THREE.LatheGeometry(bellPts, 8), copperDome);
    bellDome.rotation.y = Math.PI / 8;
    bellDome.position.y = 51.1;
    tower.add(bellDome);

    // White Baroque Lantern Cupola + Copper Cap + Golden Orb & Cross (apex ~67.2m)
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.35, 3.6, 8), whiteTrim);
    lantern.rotation.y = Math.PI / 8;
    lantern.position.y = 61.8;
    tower.add(lantern);
    const lCap = new THREE.Mesh(new THREE.ConeGeometry(1.5, 2.3, 8), copperDome);
    lCap.rotation.y = Math.PI / 8;
    lCap.position.y = 64.7;
    tower.add(lCap);
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), mats.gold);
    orb.position.y = 65.95;
    tower.add(orb);
    const cross = createCross(2.6, mats.gold);
    cross.position.y = 66.2;
    tower.add(cross);

    g.add(tower);
  }

  // 4. Cruciform Baroque Basilica Nave, Side Chapels, Transept & Western Apse (z = 0 .. -68m)
  const naveLen = 62.0;
  const naveCenterZ = -31.0;
  const naveMain = new THREE.Mesh(new THREE.BoxGeometry(19.0, 26.5, naveLen), ochre);
  naveMain.position.set(0, 13.25, naveCenterZ);
  g.add(naveMain);
  const naveRoof = createGabledRoof(20.2, 6.4, naveLen + 1.0, roofSlate);
  naveRoof.position.set(0, 26.5, naveCenterZ);
  g.add(naveRoof);

  // Side chapels (Seitenschiffe) in yellow-ochre with white cornice bands
  const chapels = new THREE.Mesh(new THREE.BoxGeometry(36.0, 16.5, naveLen - 6.0), ochre);
  chapels.position.set(0, 8.25, naveCenterZ);
  g.add(chapels);
  const chapCornice = new THREE.Mesh(new THREE.BoxGeometry(36.8, 0.75, naveLen - 5.4), whiteTrim);
  chapCornice.position.set(0, 16.6, naveCenterZ);
  g.add(chapCornice);

  // Transept (Querschiff) centered right under the 71m crossing dome at z = -38.8m
  const domeX = -1.4;
  const domeZ = -38.8;
  const trW = 46.5;
  const trD = 20.5;
  const transept = new THREE.Mesh(new THREE.BoxGeometry(trW, 26.5, trD), ochre);
  transept.position.set(domeX, 13.25, domeZ);
  g.add(transept);
  const trRoof = createGabledRoof(trD + 1.2, 6.4, trW + 1.0, roofSlate);
  trRoof.rotation.y = Math.PI / 2;
  trRoof.position.set(domeX, 26.5, domeZ);
  g.add(trRoof);
  // White Baroque pilasters & arched windows along both transept ends
  for (const sx of [-1, 1]) {
    const trCornice = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.0, trD + 1.0), whiteTrim);
    trCornice.position.set(domeX + sx * (trW / 2), 26.3, domeZ);
    g.add(trCornice);
    const trWin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 6.5, 4.2), darkWindow);
    trWin.position.set(domeX + sx * (trW / 2 + 0.06), 18.2, domeZ);
    g.add(trWin);
  }

  // Semicircular Western Choir Apse (at z = -62m)
  const apse = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 9.2, 23.0, 18), ochre);
  apse.position.set(domeX, 11.5, -60.5);
  g.add(apse);
  const apseRoof = new THREE.Mesh(new THREE.ConeGeometry(9.8, 5.2, 18), roofSlate);
  apseRoof.position.set(domeX, 25.6, -60.5);
  g.add(apseRoof);

  // 5. MONUMENTAL 71-METER HIGH-BAROQUE CROSSING DOME (Vierungskuppel at x = -1.4, z = -38.8)!
  const domeGroup = new THREE.Group();
  domeGroup.position.set(domeX, 26.0, domeZ);

  // Square crossing podium base
  const dBase = new THREE.Mesh(new THREE.BoxGeometry(22.4, 4.2, 22.4), ochre);
  dBase.position.y = 2.1;
  domeGroup.add(dBase);
  const dBaseTrim = new THREE.Mesh(new THREE.BoxGeometry(23.2, 0.75, 23.2), whiteTrim);
  dBaseTrim.position.y = 4.3;
  domeGroup.add(dBaseTrim);

  // Tall Cylindrical Baroque Drum (Tambour, y = 4.5 .. 19.2m above nave -> 30.5 .. 45.2m world!)
  const drumR = 10.1;
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(drumR, drumR + 0.2, 14.8, 24), ochre);
  drum.position.y = 11.9;
  domeGroup.add(drum);

  // 8 paired white Corinthian drum columns & 8 tall recessed Baroque arched drum windows!
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    // Tall arched drum window
    const dw = new THREE.Mesh(new THREE.BoxGeometry(2.45, 7.6, 0.24), darkWindow);
    dw.position.set(Math.sin(a) * (drumR + 0.08), 11.8, Math.cos(a) * (drumR + 0.08));
    dw.rotation.y = a;
    domeGroup.add(dw);
    const dArch = new THREE.Mesh(new THREE.CylinderGeometry(1.225, 1.225, 0.24, 12), darkWindow);
    dArch.rotation.x = Math.PI / 2;
    dArch.rotation.z = -a;
    dArch.position.set(Math.sin(a) * (drumR + 0.08), 15.6, Math.cos(a) * (drumR + 0.08));
    domeGroup.add(dArch);
    const dPed = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.52, 0.55), whiteTrim);
    dPed.position.set(Math.sin(a) * (drumR + 0.25), 17.1, Math.cos(a) * (drumR + 0.25));
    dPed.rotation.y = a;
    domeGroup.add(dPed);

    // Paired white Corinthian columns between drum windows
    for (const dOff of [-0.075, 0.075]) {
      const ca = a + Math.PI / 8 + dOff;
      const col = createClassicalColumn(12.2, 0.42, whiteTrim, whiteTrim);
      col.position.set(Math.sin(ca) * (drumR + 0.42), 5.6, Math.cos(ca) * (drumR + 0.42));
      domeGroup.add(col);
    }
  }

  // Projecting white drum cornice & circular attic ring
  const drumCornice = new THREE.Mesh(new THREE.CylinderGeometry(drumR + 1.25, drumR + 0.55, 1.25, 24), whiteTrim);
  drumCornice.position.y = 19.3;
  domeGroup.add(drumCornice);
  const drumAttic = new THREE.Mesh(new THREE.CylinderGeometry(drumR + 0.1, drumR + 0.35, 1.6, 24), whiteTrim);
  drumAttic.position.y = 20.6;
  domeGroup.add(drumAttic);

  // Tall High-Baroque Ribbed Verdigris Copper-Green Ovoid Dome (y = 21.2 .. 36.2m above nave -> 47.2 .. 62.2m world!)
  const mainDomePts = [
    new THREE.Vector2(9.95, 0),
    new THREE.Vector2(9.85, 2.5),
    new THREE.Vector2(9.3, 5.4),
    new THREE.Vector2(8.15, 8.4),
    new THREE.Vector2(6.4, 11.2),
    new THREE.Vector2(4.2, 13.4),
    new THREE.Vector2(2.65, 14.8),
  ];
  const mainDome = new THREE.Mesh(new THREE.LatheGeometry(mainDomePts, 32), copperDome);
  mainDome.position.y = 21.2;
  domeGroup.add(mainDome);

  // 16 raised vertical copper ribs climbing the dome
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8;
    const ribPts = mainDomePts.map((pt) => new THREE.Vector2(pt.x + 0.18, pt.y));
    const ribArc = new THREE.Mesh(new THREE.LatheGeometry(ribPts, 2, a - 0.03, 0.06), copperRib);
    ribArc.position.y = 21.2;
    domeGroup.add(ribArc);
  }

  // Tall White-Columned Baroque Lantern + Copper Cupola + Golden Orb & Cross (world apex ~74m!)
  const lanY = 35.9; // world y = 61.9m
  const lanDrum = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.75, 6.2, 12), whiteTrim);
  lanDrum.position.y = lanY + 3.1;
  domeGroup.add(lanDrum);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const lw = new THREE.Mesh(new THREE.BoxGeometry(0.85, 3.8, 0.18), darkRecess);
    lw.position.set(Math.sin(a) * 2.58, lanY + 3.0, Math.cos(a) * 2.58);
    lw.rotation.y = a;
    domeGroup.add(lw);
  }
  const lanCornice = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 2.75, 0.65, 12), whiteTrim);
  lanCornice.position.y = lanY + 6.35;
  domeGroup.add(lanCornice);
  const lanCupola = new THREE.Mesh(new THREE.ConeGeometry(2.7, 3.4, 12), copperDome);
  lanCupola.position.y = lanY + 8.35;
  domeGroup.add(lanCupola);
  const mainOrb = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 10), mats.gold);
  mainOrb.position.y = lanY + 10.2;
  domeGroup.add(mainOrb);
  const mainCross = createCross(3.2, mats.gold);
  mainCross.position.y = lanY + 10.5;
  domeGroup.add(mainCross);

  g.add(domeGroup);

  castReceive(g);

  // Clean static physics colliders aligned to Theatinerkirche's footprint
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  const addBox = (lx: number, lz: number, hx: number, hy: number, hz: number) => {
    physics.addStaticBox(
      cx + rightX * lx + fwdX * lz,
      hy,
      cz + rightZ * lx + fwdZ * lz,
      hx,
      hy,
      hz,
      0.5,
      0.05,
      yaw
    );
  };
  addBox(0, naveCenterZ + 1.5, 18.2, 5.0, naveLen / 2 + 2.5); // basilica & facade
  addBox(domeX, domeZ, trW / 2, 5.0, trD / 2); // transept
  addBox(-22.05, 0, 4.6, 5.0, 4.6); // south tower
  addBox(22.05, 0, 4.6, 5.0, 4.6); // north tower

  return g;
}

/* ================================================================ 8e. Bazargebäude am Odeonsplatz (Leo von Klenze) */

export function createWidePlaqueTex(text: string, bg: string, fg: string, border: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 64);
  ctx.strokeStyle = border;
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 504, 56);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 32px Georgia, serif';
  ctx.fillText(text, 256, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * Placement of the Bazargebäude and the front of its central pavilion (local +Z, towards
 * Odeonsplatz), for things mounted on it such as the SIXT signage.
 */
export const BAZAR_ODEONSPLATZ = {
  x: -171.0,
  z: -275.75,
  yaw: -1.8749,
  /** local z of the central pavilion's front wall */
  centerFrontZ: 10.0,
  /** top of the central pavilion's roof cornice */
  centerEavesY: 13.04,
};

function buildBazarOdeonsplatz(mats: Materials, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.name = 'BazargebaeudeOdeonsplatz';
  // Exact center & alignment of the 148m symmetrical 5-wing Klenze Bazargebäude
  // Local +Z faces WNW onto Odeonsplatz; local -Z faces ESE into the Hofgarten; +X = south (Café Tambosi)
  const cx = BAZAR_ODEONSPLATZ.x;
  const cz = BAZAR_ODEONSPLATZ.z;
  const yaw = BAZAR_ODEONSPLATZ.yaw;
  g.position.set(cx, 0, cz);
  g.rotation.y = yaw;

  const creamWall = new THREE.MeshStandardMaterial({ color: '#f2e6c4', roughness: 0.78, metalness: 0.02 });
  const creamTrim = new THREE.MeshStandardMaterial({ color: '#faf6eb', roughness: 0.72, metalness: 0.02 });
  const stonePlinth = new THREE.MeshStandardMaterial({ color: '#dfd6c0', roughness: 0.84, metalness: 0.02 });
  const slateRoof = new THREE.MeshStandardMaterial({ color: '#585d63', roughness: 0.72, metalness: 0.14 });
  const shopGlass = new THREE.MeshStandardMaterial({
    color: '#20262d',
    emissive: '#f5be6b',
    emissiveIntensity: 0.24,
    roughness: 0.16,
    metalness: 0.65,
  });
  const winGlass = new THREE.MeshStandardMaterial({ color: '#212933', roughness: 0.16, metalness: 0.72 });
  const awningGreen = new THREE.MeshStandardMaterial({ color: '#244d38', roughness: 0.85, side: THREE.DoubleSide });
  const parasolCream = new THREE.MeshStandardMaterial({ color: '#f5efe0', roughness: 0.82, side: THREE.DoubleSide });
  const boxwoodMat = new THREE.MeshStandardMaterial({ color: '#3b6636', roughness: 0.9 });

  interface WingSpec {
    x0: number;
    x1: number;
    depth: number;
    frontOut: number; // extra projection toward Odeonsplatz
    stories: 2 | 3;
    bays: number;
    isCenter?: boolean;
    isTambosi?: boolean;
  }

  const wings: WingSpec[] = [
    { x0: -74.0, x1: -56.0, depth: 19.2, frontOut: 0.9, stories: 3, bays: 4 }, // North Pavilion
    { x0: -56.0, x1: -17.1, depth: 18.0, frontOut: 0, stories: 2, bays: 8 }, // North Gallery Wing
    { x0: -17.1, x1: 17.1, depth: 19.2, frontOut: 1.0, stories: 3, bays: 7, isCenter: true }, // Central Bazar Pavilion
    { x0: 17.1, x1: 56.0, depth: 18.0, frontOut: 0, stories: 2, bays: 8 }, // South Gallery Wing
    { x0: 56.0, x1: 74.0, depth: 19.2, frontOut: 0.9, stories: 3, bays: 4, isTambosi: true }, // South Pavilion (Café Tambosi!)
  ];

  const gfH = 4.9; // Ground-floor classical round-arched arcade height
  const f1H = 4.4; // Piano nobile height
  const f2H = 3.3; // Mezzanine 3rd story on pavilions

  for (const w of wings) {
    const len = w.x1 - w.x0;
    const midX = (w.x0 + w.x1) / 2;
    const fz = 9.0 + w.frontOut; // Front wall Z toward Odeonsplatz
    const bz = -9.0; // Back wall Z toward Hofgarten (continuous flat Hofgarten arcade line!)
    const totalD = fz - bz;
    const midZ = (fz + bz) / 2;
    const wallH = w.stories === 3 ? gfH + f1H + f2H : gfH + f1H;
    const bayW = len / w.bays;

    // 1. Solid interior core recessed behind the ground-floor arcades on BOTH front (+Z) and back (-Z)
    const gfCore = new THREE.Mesh(new THREE.BoxGeometry(len - 0.1, gfH, totalD - 4.2), stonePlinth);
    gfCore.position.set(midX, gfH / 2, midZ);
    g.add(gfCore);

    // Upper stories full body
    const upH = wallH - gfH;
    const upperBody = new THREE.Mesh(new THREE.BoxGeometry(len, upH, totalD), creamWall);
    upperBody.position.set(midX, gfH + upH / 2, midZ);
    g.add(upperBody);

    // Belt cornice above ground arcades & classical roof cornice
    const belt1 = new THREE.Mesh(new THREE.BoxGeometry(len + 0.35, 0.36, totalD + 0.45), creamTrim);
    belt1.position.set(midX, gfH + 0.12, midZ);
    g.add(belt1);

    if (w.stories === 3) {
      const belt2 = new THREE.Mesh(new THREE.BoxGeometry(len + 0.25, 0.28, totalD + 0.3), creamTrim);
      belt2.position.set(midX, gfH + f1H + 0.08, midZ);
      g.add(belt2);
    }

    const eaves = new THREE.Mesh(new THREE.BoxGeometry(len + 0.85, 0.48, totalD + 0.85), creamTrim);
    eaves.position.set(midX, wallH + 0.2, midZ);
    g.add(eaves);

    // Classical dark-slate pitched roof (hipped look on 3-story pavilions, gabled on 2-story gallery wings)
    const roofH = w.stories === 3 ? 2.8 : 2.3;
    const roof = createGabledRoof(totalD + 0.5, roofH, len - (w.stories === 3 ? 0.6 : 0), slateRoof);
    roof.rotation.y = Math.PI / 2;
    roof.position.set(midX, wallH + 0.42, midZ);
    g.add(roof);

    // 2. Continuous 3D Classical Round-Arched Ground Arcades + Upper Windows on BOTH sides!
    const archHalfW = Math.min(1.55, bayW * 0.33);
    for (let k = 0; k < w.bays; k++) {
      const bx = w.x0 + bayW * (k + 0.5);
      const isCenterPassage = w.isCenter && k === Math.floor(w.bays / 2);

      // Front Odeonsplatz arcade bay (+Z)
      const fArch = createArchSpandrel(bayW, gfH, archHalfW, 2.75, 0.72, stonePlinth);
      fArch.position.set(bx, 0, fz - 0.36);
      g.add(fArch);
      const fMold = createArchivolt(archHalfW, 0.2, 0.88, creamTrim);
      fMold.position.set(bx, 2.75, fz - 0.36);
      g.add(fMold);

      // Warm boutique/café glazing tucked behind the Odeonsplatz arch (except open center Hofgarten passage!)
      if (!isCenterPassage) {
        const shopW = new THREE.Mesh(new THREE.BoxGeometry(archHalfW * 2.05, 3.85, 0.14), shopGlass);
        shopW.position.set(bx, 2.05, fz - 1.95);
        g.add(shopW);
      }

      // Classic Munich dark-green sloped café awnings over Café Tambosi & select Bazar bays
      if (w.isTambosi || (w.isCenter && (k === 1 || k === 5))) {
        const awn = new THREE.Mesh(new THREE.BoxGeometry(archHalfW * 2.0, 0.08, 1.35), awningGreen);
        awn.position.set(bx, 3.15, fz + 0.55);
        awn.rotation.x = 0.38;
        g.add(awn);
      }

      // Back Hofgarten Arkaden bay (-Z, open vaulted arcade facing Hofgarten & Dianatempel!)
      const bArch = createArchSpandrel(bayW, gfH, archHalfW, 2.75, 0.72, creamWall);
      bArch.position.set(bx, 0, bz + 0.36);
      g.add(bArch);
      const bMold = createArchivolt(archHalfW, 0.18, 0.85, creamTrim);
      bMold.position.set(bx, 2.75, bz + 0.36);
      g.add(bMold);

      // Piano Nobile (1st upper floor) classical windows on BOTH Odeonsplatz & Hofgarten facades!
      for (const side of [1, -1]) {
        const wz = side > 0 ? fz + 0.04 : bz - 0.04;
        const win = new THREE.Mesh(new THREE.BoxGeometry(1.55, 2.45, 0.12), winGlass);
        win.position.set(bx, gfH + 2.25, wz);
        g.add(win);
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.24, 0.28), creamTrim);
        lintel.position.set(bx, gfH + 3.58, wz + side * 0.06);
        g.add(lintel);
        const sill = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.18, 0.25), creamTrim);
        sill.position.set(bx, gfH + 0.98, wz + side * 0.05);
        g.add(sill);

        // Wrought-iron Juliet balconies on the 3-story pavilions facing Odeonsplatz
        if (side > 0 && w.stories === 3) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.72, 0.22), mats.darkIron);
          rail.position.set(bx, gfH + 1.32, wz + 0.16);
          g.add(rail);
        }

        // Mezzanine 3rd-story square windows on the 3-story pavilions
        if (w.stories === 3) {
          const mw = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.45, 0.12), winGlass);
          mw.position.set(bx, gfH + f1H + 1.65, wz);
          g.add(mw);
          const mf = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.16, 0.22), creamTrim);
          mf.position.set(bx, gfH + f1H + 2.45, wz + side * 0.04);
          g.add(mf);
        }
      }
    }

    // Subtle classical signage on Central Bazar Pavilion & Café Tambosi South Pavilion
    if (w.isCenter) {
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(7.6, 0.95),
        new THREE.MeshStandardMaterial({
          map: createWidePlaqueTex('BAZAR · ODEONSPLATZ', '#f2e6c4', '#4f4638', '#cbbd9c'),
          roughness: 0.75,
        })
      );
      sign.position.set(midX, gfH + 0.55, fz + 0.28);
      g.add(sign);
    }
    if (w.isTambosi) {
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(6.8, 0.85),
        new THREE.MeshStandardMaterial({
          map: createWidePlaqueTex('CAFÉ TAMBOSI', '#1f4230', '#f4e6c2', '#c8a855'),
          roughness: 0.55,
        })
      );
      sign.position.set(midX, gfH + 0.55, fz + 0.28);
      g.add(sign);
    }
  }

  // 3. Authentic Café Tambosi Outdoor Terrace (cream parasols, bistro tables & boxwood planters along Odeonsplatz!)
  for (let i = 0; i < 4; i++) {
    const tx = 58.2 + i * 4.5;
    const tz = 11.9;
    // Bistro table
    const tBase = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.28, 0.75, 8), mats.darkIron);
    tBase.position.set(tx, 0.375, tz);
    g.add(tBase);
    const tTop = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.05, 14), mats.marble);
    tTop.position.set(tx, 0.77, tz);
    g.add(tTop);
    // Cream Café Tambosi parasol
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.75, 8), mats.darkIron);
    pole.position.set(tx, 1.38, tz);
    g.add(pole);
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.75, 0.52, 8), parasolCream);
    canopy.position.set(tx, 2.68, tz);
    g.add(canopy);
  }
  // Low boxwood planter boxes framing the terrace edge
  for (const px of [56.2, 65.0, 73.6]) {
    const planter = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.55, 0.55), mats.granite);
    planter.position.set(px, 0.275, 13.4);
    g.add(planter);
    const bush = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.45, 0.45), boxwoodMat);
    bush.position.set(px, 0.72, 13.4);
    g.add(bush);
  }

  castReceive(g);

  // Clean static physics collider for the 148m Bazargebäude footprint
  physics.addStaticBox(cx, 5.0, cz, 74.0, 5.0, 9.5, 0.5, 0.05, yaw);
  return g;
}

/* ================================================================ 9. Munich U-Bahn "U", MVG "H" & Litfaßsäulen */

export function findSafeSpot(
  tx: number,
  tz: number,
  radius: number,
  isFree: (x: number, z: number, r: number) => boolean,
  onCarriageway: (x: number, z: number) => boolean
): [number, number] | null {
  if (isFree(tx, tz, radius) && !onCarriageway(tx, tz)) return [tx, tz];
  for (let dist = 1.5; dist <= 12; dist += 1.5) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const x = tx + Math.cos(a) * dist;
      const z = tz + Math.sin(a) * dist;
      if (isFree(x, z, radius) && !onCarriageway(x, z)) return [x, z];
    }
  }
  return null;
}

function buildMunichStreetIcons(
  mats: Materials,
  opts: MunichLandmarksOptions
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'MunichStreetIcons';

  // --- Iconic cobalt-blue Munich U-Bahn ("U") signs
  const uSignTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#0056a4';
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
  const uMat = new THREE.MeshStandardMaterial({
    map: uSignTex,
    emissive: '#1e78d6',
    emissiveMap: uSignTex,
    emissiveIntensity: 0.32,
    roughness: 0.35,
  });
  const uBlueMat = new THREE.MeshStandardMaterial({
    color: '#0056a4',
    emissive: '#0c3b73',
    emissiveIntensity: 0.2,
    roughness: 0.38,
  });
  const uCubeMats = [uMat, uMat, uBlueMat, uBlueMat, uMat, uMat];
  const silverMat = new THREE.MeshStandardMaterial({ color: '#b7bec4', roughness: 0.38, metalness: 0.72 });

  const uPoleGeo = new THREE.CylinderGeometry(0.065, 0.08, 4.1, 10);
  const uCubeGeo = new THREE.BoxGeometry(0.76, 0.76, 0.76);
  const uPlateGeo = new THREE.BoxGeometry(1.16, 0.28, 0.08);
  const plateMatCache = new Map<string, THREE.MeshStandardMaterial[]>();
  const getStationPlateMats = (name: string): THREE.MeshStandardMaterial[] => {
    const cached = plateMatCache.get(name);
    if (cached) return cached;
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0056a4';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, c.width - 12, c.height - 12);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let fontSize = 54;
    ctx.font = `700 ${fontSize}px Inter, Arial, sans-serif`;
    while (fontSize > 24 && ctx.measureText(name).width > c.width - 44) {
      fontSize -= 2;
      ctx.font = `700 ${fontSize}px Inter, Arial, sans-serif`;
    }
    ctx.fillText(name, c.width / 2, c.height / 2 + 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4 });
    const matsArr = [uBlueMat, uBlueMat, uBlueMat, uBlueMat, faceMat, faceMat];
    plateMatCache.set(name, matsArr);
    return matsArr;
  };

  const ubahnStations: Array<{ x: number; z: number; name: string; yaw: number }> = [
    { x: 10.5, z: -1028.0, name: 'Universität', yaw: -0.3 },
    { x: 56.5, z: -1126.0, name: 'Universität', yaw: -0.3 },
    { x: -246.0, z: -162.0, name: 'Odeonsplatz', yaw: -0.3 },
    { x: -206.0, z: -172.0, name: 'Odeonsplatz', yaw: -0.3 },
    { x: -195.0, z: -252.0, name: 'Odeonsplatz', yaw: -0.3 },
    { x: -364.0, z: 420.0, name: 'Marienplatz', yaw: 0 },
    { x: -1075.0, z: 214.0, name: 'Karlsplatz (Stachus)', yaw: -0.3 },
  ];

  for (const st of ubahnStations) {
    const pos = findSafeSpot(st.x, st.z, 0.75, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const [sx, sz] = pos;
    const sign = new THREE.Group();
    sign.position.set(sx, 0, sz);
    sign.rotation.y = st.yaw;

    const pole = new THREE.Mesh(uPoleGeo, silverMat);
    pole.position.y = 2.05;
    sign.add(pole);

    // Classic blue U-Bahn cube at top (upright "U" on all 4 vertical faces, solid blue top/bottom)
    const cube = new THREE.Mesh(uCubeGeo, uCubeMats);
    cube.position.y = 4.35;
    sign.add(cube);

    // Station name plate underneath (4:1 aspect canvas, upright front & back faces)
    const plate = new THREE.Mesh(uPlateGeo, getStationPlateMats(st.name));
    plate.position.y = 3.62;
    sign.add(plate);

    castReceive(sign);
    g.add(sign);
    opts.physics.addStaticCylinder(sx, 1.5, sz, 1.5, 0.16);
  }

  // --- Classic German / Munich MVG "H" Haltestelle signs (Zeichen 224)
  const hTex = canvasTexture(
    512,
    (ctx, s) => {
      ctx.fillStyle = '#f4c300';
      ctx.fillRect(0, 0, s, s);
      // Outer crisp green ring (Zeichen 224)
      ctx.beginPath();
      ctx.arc(s / 2, s / 2, s * 0.435, 0, Math.PI * 2);
      ctx.strokeStyle = '#006b3c';
      ctx.lineWidth = s * 0.085;
      ctx.stroke();
      // Bold upright green "H"
      ctx.fillStyle = '#006b3c';
      ctx.font = `900 ${Math.round(s * 0.56)}px Inter, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('H', s / 2, s / 2 + s * 0.03);
    },
    false
  );
  const hFaceMat = new THREE.MeshStandardMaterial({ map: hTex, roughness: 0.35, metalness: 0.05 });
  const hRimMat = new THREE.MeshStandardMaterial({ color: '#006b3c', roughness: 0.4, metalness: 0.25 });
  const mvgBlue = new THREE.MeshStandardMaterial({ color: '#004c97', roughness: 0.45 });
  const timetablePaper = new THREE.MeshStandardMaterial({ color: '#f3f1ea', roughness: 0.7 });

  // Open rim cylinder + upright front/back CircleGeometry faces (CylinderGeometry cap UVs are rotated 90° when stood upright)
  const hRimGeo = new THREE.CylinderGeometry(0.30, 0.30, 0.076, 28, 1, true);
  hRimGeo.rotateX(Math.PI / 2);
  const hFaceGeo = new THREE.CircleGeometry(0.296, 28);
  const hPoleGeo = new THREE.CylinderGeometry(0.036, 0.046, 2.99, 10);
  const timetableBoxGeo = new THREE.BoxGeometry(0.42, 0.72, 0.12);
  const timetableFaceGeo = new THREE.PlaneGeometry(0.34, 0.54);

  const busStops: Array<{ x: number; z: number; yaw: number }> = [
    { x: -124.0, z: -565.0, yaw: -0.3 }, // Ludwigstraße south of BSB
    { x: -58.0, z: -760.0, yaw: -0.3 }, // Staatsbibliothek
    { x: 22.0, z: -985.0, yaw: -0.3 }, // Universität
    { x: -255.0, z: -196.0, yaw: 1.27 }, // Odeonsplatz / Brienner Str.
    { x: -1068.0, z: 178.0, yaw: 1.82 }, // Stachus Tram
  ];
  for (const bs of busStops) {
    const pos = findSafeSpot(bs.x, bs.z, 0.65, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const [sx, sz] = pos;
    const stop = new THREE.Group();
    stop.position.set(sx, 0, sz);
    stop.rotation.y = bs.yaw;

    // Pole seats cleanly into the bottom of the rim (top y = 2.99, radius 0.036 < rim half-depth 0.038)
    const pole = new THREE.Mesh(hPoleGeo, silverMat);
    pole.position.y = 1.495;
    stop.add(pole);

    // Clean green metallic rim + two upright CircleGeometry faces (front + back) so "H" is never rotated/smeared
    const rim = new THREE.Mesh(hRimGeo, hRimMat);
    rim.position.y = 3.28;
    stop.add(rim);

    const frontFace = new THREE.Mesh(hFaceGeo, hFaceMat);
    frontFace.position.set(0, 3.28, 0.038);
    stop.add(frontFace);

    const backFace = new THREE.Mesh(hFaceGeo, hFaceMat);
    backFace.position.set(0, 3.28, -0.038);
    backFace.rotation.y = Math.PI;
    stop.add(backFace);

    // MVG timetable housing (0.12 m deep > 0.09 m pole diameter so the pole never clips through)
    const timetable = new THREE.Mesh(timetableBoxGeo, mvgBlue);
    timetable.position.y = 1.65;
    stop.add(timetable);

    const ttFront = new THREE.Mesh(timetableFaceGeo, timetablePaper);
    ttFront.position.set(0, 1.63, 0.062);
    stop.add(ttFront);

    const ttBack = new THREE.Mesh(timetableFaceGeo, timetablePaper);
    ttBack.position.set(0, 1.63, -0.062);
    ttBack.rotation.y = Math.PI;
    stop.add(ttBack);

    castReceive(stop);
    g.add(stop);
    opts.physics.addStaticCylinder(sx, 1.4, sz, 1.4, 0.14);
  }

  // --- Classic Munich Litfaßsäulen (cultural poster advertising columns!)
  const posterTex = canvasTexture(
    512,
    (ctx, s) => {
      ctx.fillStyle = '#f0ead8';
      ctx.fillRect(0, 0, s, s);
      const posters = [
        { x: 10, y: 16, w: 154, h: 225, bg: '#16386b', fg: '#f6d155', t1: 'STAATSOPER', t2: 'MÜNCHEN' },
        { x: 176, y: 16, w: 158, h: 225, bg: '#c93326', fg: '#fff7e8', t1: 'PINAKOTHEK', t2: 'KUNST' },
        { x: 346, y: 16, w: 154, h: 225, bg: '#0c6b50', fg: '#f4f0e4', t1: 'RESIDENZ', t2: 'KONZERT' },
        { x: 10, y: 258, w: 236, h: 236, bg: '#e6a622', fg: '#19222b', t1: 'MÜNCHNER', t2: 'PHILHARMONIKER' },
        { x: 262, y: 258, w: 238, h: 236, bg: '#262b34', fg: '#ff5f00', t1: 'HAUS DER', t2: 'KUNST' },
      ];
      for (const p of posters) {
        ctx.fillStyle = p.bg;
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = p.fg;
        ctx.textAlign = 'center';
        ctx.font = '800 22px Inter, Arial, sans-serif';
        ctx.fillText(p.t1, p.x + p.w / 2, p.y + p.h * 0.45);
        ctx.font = '600 18px Inter, Arial, sans-serif';
        ctx.fillText(p.t2, p.x + p.w / 2, p.y + p.h * 0.62);
      }
    },
    true
  );
  const posterMat = new THREE.MeshStandardMaterial({ map: posterTex, roughness: 0.72 });

  const pillarSpots: Array<[number, number]> = [
    [-232.0, -135.0], // Odeonsplatz
    [-162.0, -395.0], // Ludwigstraße south
    [-50.0, -640.0], // Near Staatsbibliothek
    [4.0, -1042.0], // Geschwister-Scholl-Platz
    [82.0, -1095.0], // Professor-Huber-Platz
    [-352.0, 442.0], // Marienplatz
    [-1068.0, 232.0], // Stachus
  ];
  for (const [px, pz] of pillarSpots) {
    const pos = findSafeSpot(px, pz, 1.1, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const [sx, sz] = pos;
    const lit = new THREE.Group();
    lit.position.set(sx, 0, sz);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.72, 0.45, 16), mats.darkIron);
    plinth.position.y = 0.225;
    lit.add(plinth);

    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 2.55, 18), posterMat);
    drum.position.y = 1.72;
    lit.add(drum);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.74, 0.24, 18), mats.darkIron);
    cap.position.y = 3.1;
    lit.add(cap);

    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.72, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mats.darkIron);
    dome.scale.y = 0.55;
    dome.position.y = 3.2;
    lit.add(dome);

    castReceive(lit);
    g.add(lit);
    opts.physics.addStaticCylinder(sx, 1.6, sz, 1.6, 0.75);
  }

  return g;
}

/** Animates fountain plumes, veils, ripples, waterfall textures and spray particles */
export function animateWater(anim: AnimatedWater, elapsedTime: number): void {
    for (const st of anim.scrollTextures) {
      st.tex.offset.y = (elapsedTime * st.speedY) % 1;
      st.tex.offset.x = (elapsedTime * st.speedX) % 1;
    }
    for (const p of anim.plumes) {
      const wave = 1 + Math.sin(elapsedTime * 5.2 + p.phase) * p.amp + Math.sin(elapsedTime * 8.7 + p.phase * 1.7) * (p.amp * 0.45);
      p.mesh.scale.set(1 + (wave - 1) * 0.35, p.baseScaleY * wave, 1 + (wave - 1) * 0.35);
    }
    for (const v of anim.veils) {
      const pulse = 1 + Math.sin(elapsedTime * 6.5 + v.phase) * 0.018;
      v.mesh.scale.set(pulse, 1, pulse);
      v.mesh.rotation.y = elapsedTime * 0.06;
    }
    for (const r of anim.rings) {
      const s = 0.95 + Math.sin(elapsedTime * 4.8 + r.phase) * 0.07;
      r.mesh.scale.set(s, s, 1);
    }
    // Live gravity-driven 3D fountain spray droplets
    const G = 8.4;
    for (const ps of anim.particles) {
      const pos = ps.positions;
      const specs = ps.specs;
      for (let i = 0; i < specs.length; i++) {
        const s = specs[i];
        const cycle = (elapsedTime * s.speed + s.phase) % 1;
        let r = 0;
        let y = 0;
        if (s.tier === 0) {
          // Apex bubbling geyser erupting out of mushroom crown
          const t = cycle * 0.72;
          r = 0.12 + s.outVel * t;
          y = 6.95 + s.upVel * t - 0.5 * G * t * t;
          if (y < 6.42) y = 6.42;
        } else if (s.tier === 1) {
          // Upper waterfall droplets pouring from mushroom rim into wide lower bowl
          const t = cycle * 0.74;
          r = 1.5 + s.radialJitter + s.outVel * t;
          y = 6.32 + s.upVel * t - 0.5 * G * t * t;
          if (y < 4.14) y = 4.14;
        } else if (s.tier === 2) {
          // Lower waterfall heavy droplets cascading from wide saucer bowl into granite basin
          const t = cycle * 0.86;
          r = 3.04 + s.radialJitter + s.outVel * t;
          y = 4.14 + s.upVel * t - 0.5 * G * t * t;
          if (y < 1.18) y = 1.18;
        } else {
          // Rebounding splash mist bouncing off the main granite basin water surface
          const t = cycle * 0.45;
          r = 3.55 + s.radialJitter * 2.2 + s.outVel * t;
          y = 1.2 + s.upVel * t - 0.5 * G * t * t;
          if (y < 1.2) y = 1.2;
        }
        const a = s.angle + cycle * 0.08;
        pos[i * 3] = Math.cos(a) * r;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = Math.sin(a) * r;
      }
      ps.attr.needsUpdate = true;
    }
}

/* ================================================================ main entry */

export function buildMunichLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult {
  const group = new THREE.Group();
  group.name = 'MunichBespokeLandmarks';

  const mats = createMaterials();
  const anim: AnimatedWater = {
    plumes: [],
    veils: [],
    rings: [],
    scrollTextures: [
      // Negative speedY scrolls LatheGeometry V=0 (top rim) -> V=1 (basin) smoothly downward
      { tex: mats.wfTexOuter, speedY: -1.45, speedX: 0.03 },
      { tex: mats.wfTexInner, speedY: -1.9, speedX: -0.04 },
    ],
    particles: [],
  };

  // 1. Feldherrnhalle am Odeonsplatz
  group.add(buildFeldherrnhalle(mats, opts.physics));

  // 2. Siegestor with 3 open arches & Bavaria Quadriga
  group.add(buildSiegestor(mats, opts.physics));

  // 3. Twin Gärtner-Brunnen in front of LMU (Geschwister-Scholl-Platz & Professor-Huber-Platz)
  group.add(buildLmuFountain(16.2, -1075.2, mats, opts.physics, anim, 0));
  group.add(buildLmuFountain(68.0, -1059.2, mats, opts.physics, anim, 1.7));

  // 3b. The same Gärtner-Brunnen on the turnaround island behind the Siegestor, sized to the
  // island so the driving loop around it stays free (the island brings its own collider)
  const sr = opts.siegestorRondell;
  if (sr) {
    group.add(buildLmuFountain(sr.x, sr.z, mats, opts.physics, anim, 3.3, sr.radius / 6.38, 0.34, false));
  }

  // 4. Reiterstandbild König Ludwig I. am Odeonsplatz
  group.add(buildKingLudwigMonument(mats, opts.physics));

  // 5. Dianatempel im Hofgarten (open octagonal Renaissance pavilion + copper dome + Tellus Bavarica)
  group.add(buildDianatempel(mats, opts.physics));

  // 6. Mariensäule am Marienplatz
  group.add(buildMariensaeule(mats, opts.physics));

  // 7. Bayerische Staatsbibliothek Freitreppe & Vier Gelehrte
  group.add(buildBsbStairsAndScholars(mats, opts.physics));

  // 7b. LMU Hauptgebäude central entrance portico (Mittelrisalit) + Weiße-Rose-Mahnmal
  group.add(buildLmuEntranceAndMemorial(mats, opts.physics));

  // 7c. St. Ludwig (Ludwigskirche) with twin 71m towers, rose window, mosaic roof & flanking arcades
  group.add(buildStLudwig(mats, opts.physics));

  // 7d. Theatinerkirche St. Kajetan am Odeonsplatz (Baroque saffron-yellow facade, twin volute towers & 71m dome)
  group.add(buildTheatinerkirche(mats, opts.physics));

  // 7e. Bazargebäude am Odeonsplatz (Leo von Klenze 5-wing arcade complex & Café Tambosi)
  group.add(buildBazarOdeonsplatz(mats, opts.physics));

  // 8. Fischbrunnen am Marienplatz
  group.add(buildFischbrunnen(-339.5, 418.1, mats, opts.physics, anim));

  // 9. Match remaining fountain water polygons in PLAY (Stachus-Brunnen, Wittelsbacherbrunnen, Finanzgarten, Rindermarkt)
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

  const stachusRing = findWaterNear(-1096.8, 196.1, 20);
  if (stachusRing) group.add(buildStachusFountain(stachusRing, mats, opts.physics, anim));

  const wittelsRing = findWaterNear(-846.0, -39.5, 20);
  if (wittelsRing) group.add(buildWittelsbacherFountain(wittelsRing, mats, opts.physics, anim));

  // Finanzgarten / Odeonsplatz fountain & Rindermarktbrunnen
  group.add(buildCompactPlazaFountain(-113.0, -395.4, 2.7, mats, opts.physics, anim, 3.1));
  group.add(buildCompactPlazaFountain(-506.4, 540.1, 4.2, mats, opts.physics, anim, 4.4));

  // 10. Iconic Munich U-Bahn "U", MVG "H" Haltestellen, & Litfaßsäulen
  group.add(buildMunichStreetIcons(mats, opts));

  const update = (elapsedTime: number) => animateWater(anim, elapsedTime);

  const landmarks = [
    { n: 'Feldherrnhalle · Odeonsplatz', x: -255.1, z: -75.3 },
    { n: 'Siegestor', x: 103.25, z: -1261.4 },
    { n: 'LMU · Geschwister-Scholl-Platz', x: 16.2, z: -1075.2 },
    { n: 'Professor-Huber-Platz', x: 68.0, z: -1059.2 },
    { n: 'Reiterstandbild König Ludwig I.', x: -223.65, z: -292.89 },
    { n: 'Dianatempel · Hofgarten', x: -54.5, z: -215.9 },
    { n: 'Mariensäule · Marienplatz', x: -391.5, z: 420.1 },
    { n: 'Fischbrunnen · Marienplatz', x: -339.5, z: 418.1 },
    { n: 'Stachus-Brunnen · Karlsplatz', x: -1096.8, z: 196.1 },
    { n: 'Wittelsbacherbrunnen', x: -846.0, z: -39.5 },
    { n: 'Bayerische Staatsbibliothek', x: -47.2, z: -724.0 },
    { n: 'St. Ludwig · Ludwigskirche', x: 5.24, z: -877.8 },
    { n: 'Theatinerkirche St. Kajetan', x: -279.32, z: -113.32 },
    { n: 'Bazargebäude · Odeonsplatz', x: -170.95, z: -275.75 },
  ];
  if (sr) landmarks.push({ n: 'Brunnen am Siegestor · Leopoldstraße', x: sr.x, z: sr.z });

  const keepClearZones = [
    { x: -255.1, z: -75.3, r: 22 },
    { x: 103.25, z: -1261.4, r: 16 },
    { x: 16.2, z: -1075.2, r: 9 },
    { x: 68.0, z: -1059.2, r: 9 },
    { x: -223.65, z: -292.89, r: 7 },
    { x: -54.5, z: -215.9, r: 12 },
    { x: -391.5, z: 420.1, r: 6 },
    { x: -47.2, z: -724.0, r: 14 },
    { x: 5.24, z: -877.8, r: 16 },
    { x: -279.32, z: -113.32, r: 14 },
    { x: -193.0, z: -213.0, r: 12 }, // keep Café Tambosi terrace clear
  ];

  // static architecture: one mesh per material and landmark instead of thousands of primitives
  // (same geometry and look; the animated fountain water stays separate)
  const animated = new Set<THREE.Object3D>();
  for (const a of [...anim.plumes, ...anim.veils, ...anim.rings]) animated.add(a.mesh);
  // (fountain particles are THREE.Points: the baker only merges meshes)
  // ?nobake keeps the original primitives (A/B comparisons)
  const noBake = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nobake');
  // One mesh per material and 200 m cell across all landmarks (neighbouring monuments share the
  // limestone, bronze, ... materials), still frustum-culled per cell.
  if (!noBake) {
    if (perfOff('lmcell')) for (const lm of [...group.children]) ParkedCarBatch.bakeStatic(lm, animated);
    else ParkedCarBatch.bakeStatic(group, animated, 200);
  }

  return { group, update, landmarks, keepClearZones, animated };
}
