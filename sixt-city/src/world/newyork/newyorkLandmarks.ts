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
  createArchSpandrel,
  createMaterials,
  createStatueOnPedestal,
  findSafeSpot,
  Materials,
  MunichLandmarksOptions,
  MunichLandmarksResult,
} from '../munich/munichLandmarks';
import { NYC_FIRE_ESCAPES, NYC_WATER_TOWERS } from './nycRooftops';

/**
 * Washington Square Arch (Stanford White, 1892) at the foot of Fifth Avenue. Local +Z points
 * NORTH-EAST up Fifth Avenue (where the Item Drive comes from), local +X runs along the arch.
 * The opening is 9.1 m wide and 14.3 m high; the car drives through it into the park.
 */
export const WASHINGTON_ARCH = { x: -2.75, z: -8.3, yaw: 2.573, depth: 6.6, archWidth: 8.6, archHeight: 14 };

/** OSM ids replaced by bespoke geometry (filled in from the OSM data, see tools/newyork/README.md) */
export const NEWYORK_REPLACED_BUILDING_IDS = new Set<number>([
  248166269, // Washington Square Arch (OSM: a 4-corner block)
  264768896, // Flatiron Building
]);

const FOUNTAIN = { x: -32.2, z: 37.5, r: 11.6 };
/** OSM footprint of the Flatiron Building (Fifth Avenue / Broadway / 23rd Street), prow to the north */
const FLATIRON = {
  tip: { x: 636, z: -1126 },
  ring: [
    629.7, -1066.8, 627.3, -1068.0, 608.6, -1078.4, 607.7, -1079.5, 607.2, -1081.4, 607.8, -1083.2, 619.6, -1104.4, 624.8, -1113.6,
    631.5, -1125.6, 633.1, -1126.7, 634.6, -1126.9, 636.1, -1126.6, 637.4, -1125.7, 638.0, -1125.0, 638.5, -1123.0, 635.6, -1095.8,
    632.7, -1068.7, 631.7, -1067.4,
  ],
};
const UNION_SQUARE_STATUE = { x: 538, z: -426, yaw: -0.497 };
/** true positions (metres around the arch, +x east, +z south) of the skyline towers */
const EMPIRE_STATE = { x: 962, z: -1925 };
const ONE_WTC = { x: -1376, z: 2042 };
/** Manhattan street grid: unit vector up the avenues (north-north-east) */
const AVE = { x: Math.sin(Math.PI - WASHINGTON_ARCH.yaw), z: -Math.cos(Math.PI - WASHINGTON_ARCH.yaw) };

/* ================================================================ materials */

function createNycMaterials(base: Materials) {
  const marble = new THREE.MeshStandardMaterial({ color: '#efece4', roughness: 0.62, metalness: 0.02 });
  const marbleShade = new THREE.MeshStandardMaterial({ color: '#dedad0', roughness: 0.7, metalness: 0.02 });
  const marbleTrim = new THREE.MeshStandardMaterial({ color: '#f7f5ef', roughness: 0.55, metalness: 0.02 });
  const subwayGreen = new THREE.MeshStandardMaterial({ color: '#2f5a3c', roughness: 0.5, metalness: 0.55 });
  const globeGreen = new THREE.MeshStandardMaterial({
    color: '#7ee39a',
    emissive: '#3fe07a',
    emissiveIntensity: 1.1,
    roughness: 0.25,
    transparent: true,
    opacity: 0.92,
  });
  const steel = new THREE.MeshStandardMaterial({ color: '#c9ced2', roughness: 0.28, metalness: 0.85 });
  const blackIron = new THREE.MeshStandardMaterial({ color: '#1d1f21', roughness: 0.55, metalness: 0.6 });
  const hydrantRed = new THREE.MeshStandardMaterial({ color: '#b8231d', roughness: 0.5, metalness: 0.3 });
  const hydrantCap = new THREE.MeshStandardMaterial({ color: '#d9d9d2', roughness: 0.4, metalness: 0.6 });
  const conEdOrange = new THREE.MeshStandardMaterial({ color: '#f06a1d', roughness: 0.55, metalness: 0.05 });
  const conEdWhite = new THREE.MeshStandardMaterial({ color: '#f3f1ea', roughness: 0.55, metalness: 0.05 });
  const steam = new THREE.MeshStandardMaterial({
    color: '#f4f6f8',
    roughness: 1,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const cedar = new THREE.MeshStandardMaterial({ color: '#7a5a3f', roughness: 0.92, metalness: 0 });
  const cedarDark = new THREE.MeshStandardMaterial({ color: '#4d3a2b', roughness: 0.9, metalness: 0 });
  return {
    ...base,
    marble,
    marbleShade,
    marbleTrim,
    subwayGreen,
    globeGreen,
    steel,
    blackIron,
    hydrantRed,
    hydrantCap,
    conEdOrange,
    conEdWhite,
    steam,
    cedar,
    cedarDark,
  };
}

type NycMaterials = ReturnType<typeof createNycMaterials>;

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

/** world position of a point given in a group's local frame (x along, z forward) */
function toWorld(o: { x: number; z: number; yaw: number }, lx: number, lz: number): [number, number] {
  const c = Math.cos(o.yaw);
  const s = Math.sin(o.yaw);
  return [o.x + lx * c + lz * s, o.z - lx * s + lz * c];
}

/* ================================================================ 1. Washington Square Arch */

/** attic inscription (north face) */
function createArchInscriptionTexture(): THREE.CanvasTexture {
  return wideTexture(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ebe8df';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#cfcabe';
    ctx.lineWidth = 6;
    ctx.strokeRect(70, 26, w - 140, h - 52);
    ctx.fillStyle = '#8f897c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 31px Georgia, "Times New Roman", serif';
    ctx.fillText('LET US RAISE A STANDARD TO WHICH', w / 2, h * 0.3);
    ctx.fillText('THE WISE AND THE HONEST CAN REPAIR. THE', w / 2, h * 0.45);
    ctx.fillText('EVENT IS IN THE HAND OF GOD', w / 2, h * 0.6);
    ctx.font = 'italic 600 28px Georgia, "Times New Roman", serif';
    ctx.fillText('— WASHINGTON —', w / 2, h * 0.77);
  });
}

/** frieze with wreaths, stars and the initial "W" medallions */
function createArchFriezeTexture(): THREE.CanvasTexture {
  return wideTexture(1024, 64, (ctx, w, h) => {
    ctx.fillStyle = '#e6e2d8';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(140, 132, 116, 0.75)';
    ctx.fillStyle = 'rgba(140, 132, 116, 0.75)';
    ctx.lineWidth = 3;
    const n = 13;
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * w;
      if (i % 2 === 0) {
        ctx.beginPath();
        ctx.arc(x, h / 2, h * 0.32, 0, Math.PI * 2);
        ctx.stroke();
        ctx.font = '700 22px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(i === 6 ? 'W' : '★', x, h / 2 + 1);
      } else {
        // laurel festoon
        ctx.beginPath();
        ctx.arc(x, h * 0.18, w / n / 2.2, 0.2 * Math.PI, 0.8 * Math.PI);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#c9c3b5';
    ctx.fillRect(0, 0, w, 3);
    ctx.fillRect(0, h - 3, w, 3);
  });
}

/** coffered barrel-vault soffit with rosettes */
function createCofferTexture(): THREE.CanvasTexture {
  const t = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#d8d3c6';
      ctx.fillRect(0, 0, s, s);
      const n = 2;
      const u = s / n;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          const x = i * u;
          const y = j * u;
          ctx.fillStyle = '#c4bdad';
          ctx.fillRect(x + 8, y + 8, u - 16, u - 16);
          ctx.fillStyle = '#b5ad9b';
          ctx.fillRect(x + 18, y + 18, u - 36, u - 36);
          ctx.fillStyle = '#ece8de';
          ctx.beginPath();
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            ctx.ellipse(x + u / 2 + Math.cos(a) * 12, y + u / 2 + Math.sin(a) * 12, 9, 5, a, 0, Math.PI * 2);
          }
          ctx.fill();
          ctx.beginPath();
          ctx.arc(x + u / 2, y + u / 2, 7, 0, Math.PI * 2);
          ctx.fillStyle = '#d3cdbf';
          ctx.fill();
        }
      }
    },
    true
  );
  return t;
}

/** winged Victory relief for a spandrel (transparent background) */
function createVictoryReliefTexture(flip: boolean): THREE.CanvasTexture {
  return wideTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    if (flip) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.fillStyle = 'rgba(214, 208, 194, 1)';
    ctx.strokeStyle = 'rgba(150, 142, 126, 0.9)';
    ctx.lineWidth = 3;
    // reclining figure with a trumpet, wings spread back
    ctx.beginPath();
    ctx.moveTo(30, 200);
    ctx.quadraticCurveTo(110, 150, 220, 120);
    ctx.quadraticCurveTo(200, 160, 120, 205);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(205, 105, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // wing
    ctx.beginPath();
    ctx.moveTo(150, 140);
    ctx.quadraticCurveTo(110, 40, 40, 30);
    ctx.quadraticCurveTo(90, 80, 100, 150);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.moveTo(60 + i * 14, 45 + i * 18);
      ctx.lineTo(120 + i * 6, 120 + i * 5);
      ctx.stroke();
    }
    // trumpet
    ctx.beginPath();
    ctx.moveTo(215, 110);
    ctx.lineTo(250, 70);
    ctx.stroke();
    ctx.restore();
  });
}

/** standing Washington with two allegorical figures behind him (relief against the pier) */
function createWashingtonGroup(m: NycMaterials, war: boolean): THREE.Group {
  const g = new THREE.Group();
  // granite-like marble pedestal
  const ped = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.2, 2.0), m.marbleShade);
  ped.position.y = 1.1;
  g.add(ped);
  const pedCap = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.3, 2.3), m.marbleTrim);
  pedCap.position.y = 2.35;
  g.add(pedCap);
  // George Washington
  const gw = createStatueOnPedestal(0.01, 4.7, m.marble, m.marble);
  gw.position.set(0, 2.5, 0.25);
  g.add(gw);
  // cloak over the shoulders
  const cloak = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.75, 2.6, 10, 1, true, Math.PI * 0.6, Math.PI * 0.8), m.marbleShade);
  cloak.position.set(0, 2.5 + 2.6, 0.05);
  g.add(cloak);
  if (war) {
    // Commander-in-Chief: sword held down at his side
    const sword = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.9, 0.05), m.marbleShade);
    sword.position.set(-0.52, 2.5 + 1.7, 0.35);
    sword.rotation.z = 0.12;
    g.add(sword);
  } else {
    // President: an open book of the law in his hand
    const book = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 0.42), m.marbleShade);
    book.position.set(-0.45, 2.5 + 2.8, 0.55);
    book.rotation.x = -0.5;
    g.add(book);
  }
  // Fame & Valor / Wisdom & Justice in low relief behind
  for (const sx of [-1, 1]) {
    const fig = createStatueOnPedestal(0.01, 4.1, m.marbleShade, m.marbleShade);
    fig.position.set(sx * 1.15, 2.5, -0.55);
    fig.scale.set(0.85, 1, 0.55);
    g.add(fig);
  }
  if (war) {
    // Fame's raised trumpet
    const trumpet = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.16, 1.4, 8), m.marbleShade);
    trumpet.position.set(1.4, 2.5 + 4.6, -0.4);
    trumpet.rotation.z = -0.7;
    g.add(trumpet);
  } else {
    // Justice's book and Wisdom's hand-mirror
    const tablet = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.1), m.marbleShade);
    tablet.position.set(1.2, 2.5 + 3.8, -0.25);
    g.add(tablet);
  }
  return g;
}

function buildWashingtonArch(m: NycMaterials, physics: PhysicsWorld): THREE.Group {
  const A = WASHINGTON_ARCH;
  const g = new THREE.Group();
  g.name = 'WashingtonSquareArch';
  g.position.set(A.x, 0, A.z);
  g.rotation.y = A.yaw;

  const W = 18.9;
  const D = 6.6;
  const openHalf = 4.55;
  const springY = 9.8;
  const bodyH = 16.9; // up to the entablature
  const pierW = W / 2 - openHalf;
  const pierX = openHalf + pierW / 2;

  // main body with the real round-headed opening
  const body = createArchSpandrel(W, bodyH, openHalf, springY, D, m.marble);
  g.add(body);

  // base course on the piers (the passage stays flush with the pavement)
  for (const sx of [-1, 1]) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(pierW + 0.5, 1.3, D + 0.5), m.marbleShade);
    base.position.set(sx * pierX, 0.65, 0);
    g.add(base);
    const baseCap = new THREE.Mesh(new THREE.BoxGeometry(pierW + 0.6, 0.18, D + 0.6), m.marbleTrim);
    baseCap.position.set(sx * pierX, 1.36, 0);
    g.add(baseCap);
    // impost moulding at the springing line
    const impost = new THREE.Mesh(new THREE.BoxGeometry(pierW + 0.3, 0.45, D + 0.3), m.marbleTrim);
    impost.position.set(sx * pierX, springY - 0.2, 0);
    g.add(impost);
    // recessed panels with carved rosettes on both faces of each pier
    for (const sz of [-1, 1]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(pierW - 1.4, springY - 4.2, 0.12), m.marbleShade);
      panel.position.set(sx * pierX, 1.5 + (springY - 4.2) / 2 + 0.9, sz * (D / 2 + 0.04));
      g.add(panel);
      // flanking pilasters at the outer corners
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.85, bodyH - 1.5, 0.35), m.marbleTrim);
      pil.position.set(sx * (W / 2 - 0.42), 1.45 + (bodyH - 1.5) / 2, sz * (D / 2 + 0.15));
      g.add(pil);
    }
    // the outer side faces
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.12, springY - 3, D - 1.4), m.marbleShade);
    side.position.set(sx * (W / 2 + 0.04), 1.5 + (springY - 3) / 2 + 0.6, 0);
    g.add(side);
  }

  // archivolt around the opening on both faces, keystone with the eagle above
  for (const sz of [-1, 1]) {
    const av = createArchivolt(openHalf, 0.75, 0.3, m.marbleTrim);
    av.position.set(0, springY, sz * (D / 2 + 0.13));
    g.add(av);
    const key = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.6, 0.55), m.marbleTrim);
    key.position.set(0, springY + openHalf + 0.55, sz * (D / 2 + 0.2));
    g.add(key);
  }
  // coffered barrel vault
  const cofferTex = createCofferTexture();
  cofferTex.repeat.set(4, 2);
  const soffitMat = new THREE.MeshStandardMaterial({ map: cofferTex, roughness: 0.8, side: THREE.BackSide });
  const soffit = new THREE.Mesh(new THREE.CylinderGeometry(openHalf - 0.02, openHalf - 0.02, D - 0.02, 24, 1, true, -Math.PI / 2, Math.PI), soffitMat);
  soffit.rotation.x = Math.PI / 2;
  soffit.rotation.y = Math.PI / 2;
  soffit.position.y = springY;
  g.add(soffit);
  // jambs of the opening (the passage walls) with the same panels
  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.1, springY - 2.6, D - 1.2), m.marbleShade);
    jamb.position.set(sx * (openHalf - 0.04), 1.5 + (springY - 2.6) / 2, 0);
    g.add(jamb);
  }

  // spandrel Victories (both faces)
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const tex = createVictoryReliefTexture(sx > 0);
      const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.4, roughness: 0.7 });
      const relief = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), mat);
      relief.position.set(sx * 4.5, springY + 3.9, sz * (D / 2 + 0.08));
      if (sz < 0) relief.rotation.y = Math.PI;
      g.add(relief);
    }
  }

  // entablature: architrave, frieze, dentil cornice
  const friezeMat = new THREE.MeshStandardMaterial({ map: createArchFriezeTexture(), roughness: 0.75 });
  const arch1 = new THREE.Mesh(new THREE.BoxGeometry(W + 0.3, 0.7, D + 0.3), m.marbleTrim);
  arch1.position.y = bodyH + 0.35;
  g.add(arch1);
  const frieze = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, 1.3, D + 0.2), [m.marble, m.marble, m.marble, m.marble, friezeMat, friezeMat]);
  frieze.position.y = bodyH + 0.7 + 0.65;
  g.add(frieze);
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(W + 1.3, 0.55, D + 1.3), m.marbleTrim);
  cornice.position.y = bodyH + 2.0 + 0.275;
  g.add(cornice);
  for (const sz of [-1, 1]) {
    // dentils
    for (let i = 0; i < 34; i++) {
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.22), m.marbleShade);
      d.position.set(-W / 2 - 0.3 + (i + 0.5) * ((W + 0.6) / 34), bodyH + 1.92, sz * (D / 2 + 0.45));
      g.add(d);
    }
  }
  // attic with the inscription on the north face
  const atticY = bodyH + 2.55;
  const atticH = 3.9;
  const inscr = new THREE.MeshStandardMaterial({ map: createArchInscriptionTexture(), roughness: 0.7 });
  const attic = new THREE.Mesh(new THREE.BoxGeometry(W - 0.4, atticH, D - 0.2), [m.marble, m.marble, m.marble, m.marble, inscr, m.marble]);
  attic.position.y = atticY + atticH / 2;
  g.add(attic);
  const atticCap = new THREE.Mesh(new THREE.BoxGeometry(W, 0.5, D + 0.2), m.marbleTrim);
  atticCap.position.y = atticY + atticH + 0.25;
  g.add(atticCap);
  // balustrade-like blocking course
  const blocking = new THREE.Mesh(new THREE.BoxGeometry(W - 1.2, 0.5, D - 0.6), m.marbleShade);
  blocking.position.y = atticY + atticH + 0.75;
  g.add(blocking);

  // eagle on the keystone
  for (const sz of [-1, 1]) {
    const eagle = new THREE.Group();
    const bodyE = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), m.marbleTrim);
    bodyE.scale.set(0.8, 1.2, 0.6);
    eagle.add(bodyE);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), m.marbleTrim);
    head.position.y = 0.6;
    eagle.add(head);
    for (const wx of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.7, 0.12), m.marbleTrim);
      wing.position.set(wx * 0.85, 0.25, 0);
      wing.rotation.z = wx * 0.45;
      eagle.add(wing);
    }
    eagle.position.set(0, springY + openHalf + 1.7, sz * (D / 2 + 0.45));
    g.add(eagle);
  }

  // Washington at War (east pier) and Washington at Peace (west pier), on the north face
  for (const sx of [-1, 1]) {
    const grp = createWashingtonGroup(m, sx < 0);
    grp.position.set(sx * pierX, 1.3, D / 2 + 1.1);
    g.add(grp);
  }

  castReceive(g);

  // physics: only the two piers (+ statue pedestals); the opening stays drivable
  for (const sx of [-1, 1]) {
    const [px, pz] = toWorld(A, sx * pierX, 0);
    physics.addStaticBox(px, 6, pz, pierW / 2 + 0.25, 6, D / 2 + 0.25, 0.5, 0.05, A.yaw);
    const [qx, qz] = toWorld(A, sx * pierX, D / 2 + 1.1);
    physics.addStaticBox(qx, 2, qz, 1.95, 2, 1.15, 0.5, 0.05, A.yaw);
  }
  return g;
}

/* ================================================================ 2. Washington Square fountain */

function buildWashingtonFountain(m: NycMaterials, physics: PhysicsWorld, anim: AnimatedWater): THREE.Group {
  const g = new THREE.Group();
  g.name = 'WashingtonSquareFountain';
  const R = FOUNTAIN.r;
  g.position.set(FOUNTAIN.x, 0, FOUNTAIN.z);
  // low granite rim (people sit on it), sunken basin with steps down to the water
  const rim = new THREE.Mesh(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(R - 0.6, -0.05),
        new THREE.Vector2(R - 0.6, 0.45),
        new THREE.Vector2(R + 0.05, 0.5),
        new THREE.Vector2(R + 0.1, 0.0),
      ],
      48
    ),
    m.graniteLight
  );
  g.add(rim);
  const steps = new THREE.Mesh(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(R - 4.4, -0.35),
        new THREE.Vector2(R - 3.6, -0.35),
        new THREE.Vector2(R - 3.6, -0.2),
        new THREE.Vector2(R - 2.6, -0.2),
        new THREE.Vector2(R - 2.6, 0.0),
        new THREE.Vector2(R - 0.6, 0.0),
      ],
      48
    ),
    m.granite
  );
  g.add(steps);
  const water = new THREE.Mesh(new THREE.CircleGeometry(R - 3.5, 40), m.waterSurface);
  water.rotation.x = -Math.PI / 2;
  water.position.y = -0.27;
  g.add(water);
  castReceive(g);

  // the big central jet and a ring of small arching jets
  const jetGeom = new THREE.ConeGeometry(0.55, 6.5, 14, 1, true);
  jetGeom.translate(0, 3.25, 0);
  const jet = new THREE.Mesh(jetGeom, m.waterJet);
  jet.position.y = -0.27;
  g.add(jet);
  anim.plumes.push({ mesh: jet, baseY: -0.27, baseScaleY: 1, phase: 0.4, amp: 0.12 });
  const foam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.2, 0.6, 18, 1, true), m.waterJet);
  foam.position.y = 0.0;
  g.add(foam);
  anim.plumes.push({ mesh: foam, baseY: 0, baseScaleY: 1, phase: 1.7, amp: 0.2 });
  const small = new THREE.ConeGeometry(0.12, 2.0, 6, 1, true);
  small.translate(0, 1.0, 0);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const j = new THREE.Mesh(small, m.waterJet);
    j.position.set(Math.cos(a) * (R - 4.2), -0.27, Math.sin(a) * (R - 4.2));
    j.rotation.set(Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45);
    g.add(j);
    anim.plumes.push({ mesh: j, baseY: -0.27, baseScaleY: 1, phase: i * 0.9, amp: 0.15 });
  }
  // the rim is low enough to look over but solid for cars
  physics.addStaticCylinder(FOUNTAIN.x, 0.5, FOUNTAIN.z, 0.5, R + 0.15);
  return g;
}

/* ================================================================ 3. Flatiron Building */

/** Beaux-Arts limestone / terracotta facade: rusticated base, window grid, ornate crown */
function createFlatironFacadeTexture(): THREE.CanvasTexture {
  const t = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#d9cdb6';
      ctx.fillRect(0, 0, s, s);
      // 4 bays x 4 floors per tile
      for (let fy = 0; fy < 4; fy++) {
        for (let bx = 0; bx < 4; bx++) {
          const x = bx * 64;
          const y = fy * 64;
          ctx.fillStyle = '#c9bb9f';
          ctx.fillRect(x + 4, y, 2, 64);
          ctx.fillStyle = '#2f3a42';
          ctx.fillRect(x + 16, y + 14, 32, 38);
          ctx.fillStyle = '#5d6d78';
          ctx.fillRect(x + 18, y + 16, 13, 16);
          ctx.fillRect(x + 33, y + 16, 13, 16);
          ctx.fillStyle = '#b9aa8d';
          ctx.fillRect(x + 12, y + 52, 40, 4);
          ctx.fillRect(x + 14, y + 8, 36, 4);
        }
      }
    },
    true
  );
  return t;
}

/** side walls of an extruded footprint with UVs in metres (u along the wall, v up) */
function prismWalls(ring: number[], y0: number, y1: number, uScale: number, vScale: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let u = 0;
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = ring[i * 2];
    const az = ring[i * 2 + 1];
    const bx = ring[j * 2];
    const bz = ring[j * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const b = pos.length / 3;
    pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
    uv.push(u / uScale, y0 / vScale, (u + len) / uScale, y0 / vScale, (u + len) / uScale, y1 / vScale, u / uScale, y1 / vScale);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    u += len;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function ringSignedArea(r: number[]): number {
  let s = 0;
  for (let i = 0, n = r.length; i < n; i += 2) {
    const j = (i + 2) % n;
    s += r[i] * r[j + 1] - r[j] * r[i + 1];
  }
  return s / 2;
}

/** a flat cap for a footprint at height y */
function ringCap(ring: number[], y: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < ring.length; i += 2) {
    if (i === 0) shape.moveTo(ring[i], -ring[i + 1]);
    else shape.lineTo(ring[i], -ring[i + 1]);
  }
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  return geo;
}

/** shrinks / grows a ring around its centroid */
function scaleRing(ring: number[], k: number): number[] {
  let cx = 0;
  let cz = 0;
  const n = ring.length / 2;
  for (let i = 0; i < ring.length; i += 2) {
    cx += ring[i];
    cz += ring[i + 1];
  }
  cx /= n;
  cz /= n;
  return ring.map((v, i) => (i % 2 === 0 ? cx + (v - cx) * k : cz + (v - cz) * k));
}

function buildFlatiron(m: NycMaterials): THREE.Group | null {
  let ring = FLATIRON.ring;
  if (ring.length < 6) return null;
  // counter-clockwise in x/-z so the walls face outwards
  if (ringSignedArea(ring) < 0) {
    const r: number[] = [];
    for (let i = ring.length - 2; i >= 0; i -= 2) r.push(ring[i], ring[i + 1]);
    ring = r;
  }
  const g = new THREE.Group();
  g.name = 'FlatironBuilding';
  const H = 87;
  const tex = createFlatironFacadeTexture();
  const facade = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, side: THREE.DoubleSide });
  const baseTex = createFlatironFacadeTexture();
  const baseMat = new THREE.MeshStandardMaterial({ map: baseTex, color: '#cbbd9f', roughness: 0.85, side: THREE.DoubleSide });
  // rusticated limestone base (4 floors), terracotta shaft, crown with heavy cornice
  g.add(new THREE.Mesh(prismWalls(scaleRing(ring, 1.01), 0, 16, 16, 16), baseMat));
  g.add(new THREE.Mesh(prismWalls(ring, 16, H - 7, 16, 16), facade));
  const crownMat = new THREE.MeshStandardMaterial({ color: '#cdbd9c', roughness: 0.8, side: THREE.DoubleSide });
  g.add(new THREE.Mesh(prismWalls(scaleRing(ring, 1.012), H - 7, H - 1.2, 16, 16), facade));
  g.add(new THREE.Mesh(prismWalls(scaleRing(ring, 1.035), H - 1.2, H, 16, 16), crownMat));
  g.add(new THREE.Mesh(prismWalls(scaleRing(ring, 1.02), 15.6, 16.6, 16, 16), crownMat));
  g.add(new THREE.Mesh(ringCap(scaleRing(ring, 1.035), H), new THREE.MeshStandardMaterial({ color: '#77736c', roughness: 0.9 })));
  castReceive(g, true, true);
  return g;
}

/* ================================================================ 4. Union Square: Washington on horseback */

function buildUnionSquareStatue(m: NycMaterials, physics: PhysicsWorld): THREE.Group {
  const S = UNION_SQUARE_STATUE;
  const g = new THREE.Group();
  g.name = 'UnionSquareWashington';
  g.position.set(S.x, 0, S.z);
  g.rotation.y = S.yaw;
  const ped = new THREE.Mesh(new THREE.BoxGeometry(3.6, 4.4, 6.2), m.granite);
  ped.position.y = 2.2;
  g.add(ped);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.4, 6.6), m.graniteLight);
  cap.position.y = 4.6;
  g.add(cap);
  const bronze = m.bronze;
  const horse = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), bronze);
  body.scale.set(0.6, 0.7, 1.45);
  body.position.y = 2.2;
  horse.add(body);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.48, 1.4, 10), bronze);
  neck.position.set(0, 3.0, 1.3);
  neck.rotation.x = 0.65;
  horse.add(neck);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 0.95), bronze);
  head.position.set(0, 3.5, 1.85);
  head.rotation.x = 0.6;
  horse.add(head);
  for (const [lx, lz, lift] of [[-0.3, 0.95, 0.9], [0.3, 0.95, 0], [-0.3, -0.95, 0], [0.3, -0.95, 0]] as const) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 1.7, 7), bronze);
    leg.position.set(lx, 0.85 + lift * 0.35, lz + lift * 0.3);
    leg.rotation.x = lift;
    horse.add(leg);
  }
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.2, 6), bronze);
  tail.position.set(0, 2.0, -1.55);
  tail.rotation.x = -2.6;
  horse.add(tail);
  // rider with his arm stretched out
  const rider = createStatueOnPedestal(0.01, 2.0, bronze, bronze);
  rider.position.set(0, 2.55, 0.1);
  horse.add(rider);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.9, 6), bronze);
  arm.position.set(0.45, 4.2, 0.4);
  arm.rotation.set(1.1, 0, -0.3);
  horse.add(arm);
  horse.position.y = 4.8;
  g.add(horse);
  castReceive(g);
  physics.addStaticBox(S.x, 2.4, S.z, 2.0, 2.4, 3.3, 0.5, 0.05, S.yaw);
  return g;
}

/* ================================================================ 5. NYC street icons */

function buildSubwayEntrance(m: NycMaterials, x: number, z: number, yaw: number, physics: PhysicsWorld): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = yaw;
  const L = 4.6;
  const Wd = 1.9;
  // dark stairwell going down
  const hole = new THREE.Mesh(new THREE.PlaneGeometry(Wd, L), new THREE.MeshBasicMaterial({ color: '#0d0e10' }));
  hole.rotation.x = -Math.PI / 2;
  hole.position.y = 0.04;
  g.add(hole);
  for (let i = 0; i < 6; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(Wd, 0.05, 0.36), m.graniteLight);
    step.position.set(0, 0.03, -L / 2 + 0.25 + i * 0.36);
    step.scale.y = 1;
    step.material = i % 2 ? m.granite : m.graniteLight;
    g.add(step);
  }
  // green-painted cast-iron railing around three sides
  const railH = 1.05;
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, L), m.subwayGreen);
    rail.position.set(sx * (Wd / 2 + 0.05), railH, 0);
    g.add(rail);
    for (let k = 0; k <= 8; k++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.035, railH, 0.035), m.subwayGreen);
      bar.position.set(sx * (Wd / 2 + 0.05), railH / 2, -L / 2 + (k / 8) * L);
      g.add(bar);
    }
  }
  const back = new THREE.Mesh(new THREE.BoxGeometry(Wd + 0.1, 0.08, 0.06), m.subwayGreen);
  back.position.set(0, railH, -L / 2);
  g.add(back);
  for (let k = 0; k <= 4; k++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.035, railH, 0.035), m.subwayGreen);
    bar.position.set(-Wd / 2 + (k / 4) * Wd, railH / 2, -L / 2);
    g.add(bar);
  }
  // the two green globe lamps on their posts at the stair head
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 2.3, 8), m.subwayGreen);
    post.position.set(sx * (Wd / 2 + 0.05), 1.15, L / 2);
    g.add(post);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.09, 0.14, 10), m.subwayGreen);
    collar.position.set(sx * (Wd / 2 + 0.05), 2.32, L / 2);
    g.add(collar);
    const globe = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 10), m.globeGreen);
    globe.position.set(sx * (Wd / 2 + 0.05), 2.6, L / 2);
    g.add(globe);
  }
  // "SUBWAY" plate on the railing
  const plateTex = wideTexture(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#1b1b1b';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 38px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SUBWAY', w / 2, h / 2 + 2);
  });
  const plate = new THREE.Mesh(new THREE.BoxGeometry(Wd * 0.8, 0.28, 0.05), new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 }));
  plate.position.set(0, railH + 0.25, -L / 2);
  g.add(plate);
  castReceive(g);
  physics.addStaticBox(x, 0.7, z, Wd / 2 + 0.15, 0.7, L / 2 + 0.05, 0.5, 0.05, yaw);
  return g;
}

function buildHotDogCart(m: NycMaterials, x: number, z: number, yaw: number, signMat: THREE.Material, umbrellaMat: THREE.Material[]): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = yaw;
  const box = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.75, 0.95), m.steel);
  box.position.y = 0.85;
  g.add(box);
  const sign = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.32, 0.97), [m.steel, m.steel, m.steel, m.steel, signMat, signMat]);
  sign.position.y = 0.6;
  g.add(sign);
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.06, 1.05), m.steel);
  top.position.y = 1.25;
  g.add(top);
  // condiment bottles and the steam tray
  for (const [bx, c] of [[-0.6, '#d8282a'], [-0.45, '#f2c51b']] as const) {
    const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.24, 6), new THREE.MeshStandardMaterial({ color: c, roughness: 0.4 }));
    bottle.position.set(bx, 1.4, 0.2);
    g.add(bottle);
  }
  for (const sx of [-1, 1]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.08, 14), m.blackIron);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(0.55, 0.28, sx * 0.5);
    g.add(wheel);
  }
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.08), m.steel);
  leg.position.set(-0.85, 0.25, 0);
  g.add(leg);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.9, 6), m.steel);
  handle.rotation.x = Math.PI / 2;
  handle.position.set(-1.1, 1.05, 0);
  g.add(handle);
  // striped blue / yellow umbrella
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.4, 6), m.steel);
  pole.position.set(0.2, 1.95, 0);
  g.add(pole);
  const seg = 8;
  for (let i = 0; i < seg; i++) {
    const wedge = new THREE.Mesh(new THREE.ConeGeometry(1.25, 0.45, 1, 1, true, (i / seg) * Math.PI * 2, (Math.PI * 2) / seg), umbrellaMat[i % 2]);
    wedge.position.set(0.2, 2.75, 0);
    g.add(wedge);
  }
  castReceive(g);
  return g;
}

function buildFireHydrant(m: NycMaterials): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.22, 0.12, 10), m.hydrantRed);
  base.position.y = 0.06;
  g.add(base);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.55, 10), m.hydrantRed);
  barrel.position.y = 0.4;
  g.add(barrel);
  const bonnet = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), m.hydrantCap);
  bonnet.position.y = 0.67;
  g.add(bonnet);
  const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.08, 5), m.hydrantCap);
  nut.position.y = 0.84;
  g.add(nut);
  for (const a of [0, Math.PI / 2, Math.PI]) {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.14, 8), m.hydrantCap);
    nozzle.rotation.z = Math.PI / 2;
    nozzle.rotation.y = a;
    nozzle.position.set(Math.cos(a) * 0.17, 0.48, -Math.sin(a) * 0.17);
    g.add(nozzle);
  }
  castReceive(g);
  return g;
}

/** Con Edison style orange / white striped steam chimney over a manhole */
function buildSteamStack(m: NycMaterials, anim: AnimatedWater, phase: number): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < 5; i++) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.4, 0.4, 14), i % 2 ? m.conEdWhite : m.conEdOrange);
    band.position.y = 0.2 + i * 0.4;
    g.add(band);
  }
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.04, 6, 14), m.conEdOrange);
  lip.rotation.x = Math.PI / 2;
  lip.position.y = 2.02;
  g.add(lip);
  castReceive(g);
  g.add(steamPlume(m, anim, 2.0, 0.35, 4.5, phase));
  return g;
}

/** soft column of steam (scaled every frame by the plume animation) */
function steamPlume(m: NycMaterials, anim: AnimatedWater, y: number, r0: number, h: number, phase: number): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(r0 * 3.2, r0, h, 12, 4, true);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const yy = pos.getY(i) / h + 0.5;
    const wob = 1 + 0.18 * Math.sin(pos.getX(i) * 3 + yy * 7 + phase);
    pos.setX(i, pos.getX(i) * wob + yy * yy * 0.6);
    pos.setZ(i, pos.getZ(i) * wob);
  }
  geo.computeVertexNormals();
  geo.translate(0, h / 2, 0);
  const plume = new THREE.Mesh(geo, m.steam);
  plume.position.y = y;
  plume.castShadow = false;
  plume.receiveShadow = false;
  anim.plumes.push({ mesh: plume, baseY: y, baseScaleY: 1, phase, amp: 0.1 });
  return plume;
}

function buildNycStreetIcons(m: NycMaterials, opts: MunichLandmarksOptions, anim: AnimatedWater, animated: Set<THREE.Object3D>): THREE.Group {
  const g = new THREE.Group();
  g.name = 'NycStreetIcons';
  const aveYaw = Math.atan2(AVE.x, AVE.z);

  // subway entrances: 14 St–Union Sq, 14 St / 6 Av, W 4 St–Washington Sq, 8 St–NYU, Astor Pl
  for (const [sx, sz, along] of NYC_SUBWAY_ENTRANCES) {
    const pos = findSafeSpot(sx, sz, 2.6, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    g.add(buildSubwayEntrance(m, pos[0], pos[1], along ? aveYaw : aveYaw + Math.PI / 2, opts.physics));
  }

  // hot-dog carts on the corners
  const signTex = wideTexture(512, 96, (ctx, w, h) => {
    ctx.fillStyle = '#1d4fa3';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f7c51e';
    ctx.font = '900 54px Impact, "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HOT DOGS · PRETZELS', w / 2, h / 2 + 3);
  });
  const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 });
  const umbrella = [
    new THREE.MeshStandardMaterial({ color: '#1f58b5', roughness: 0.7, side: THREE.DoubleSide }),
    new THREE.MeshStandardMaterial({ color: '#f5c51c', roughness: 0.7, side: THREE.DoubleSide }),
  ];
  for (const [hx, hz] of NYC_HOTDOG_CARTS) {
    const pos = findSafeSpot(hx, hz, 1.3, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const yaw = aveYaw + (hash(Math.round(hx * 7 + hz)) > 0.5 ? 0 : Math.PI / 2);
    g.add(buildHotDogCart(m, pos[0], pos[1], yaw, signMat, umbrella));
    opts.physics.addStaticBox(pos[0], 0.8, pos[1], 1.05, 0.8, 0.6, 0.5, 0.05, yaw);
  }

  // fire hydrants along the kerbs of the avenues and cross streets
  const hydrant = buildFireHydrant(m);
  let placed = 0;
  for (let i = 0; i < NYC_HYDRANTS.length && placed < 48; i += 2) {
    const pos = findSafeSpot(NYC_HYDRANTS[i], NYC_HYDRANTS[i + 1], 0.4, opts.isFree, opts.onCarriageway);
    if (!pos) continue;
    const h = hydrant.clone();
    h.position.set(pos[0], 0, pos[1]);
    h.rotation.y = hash(i) * Math.PI;
    g.add(h);
    opts.physics.addStaticCylinder(pos[0], 0.45, pos[1], 0.45, 0.2);
    placed++;
  }

  // steam: striped stacks on the kerb and plain manholes puffing in the middle of the street
  NYC_STEAM_STACKS.forEach(([sx, sz], i) => {
    const pos = findSafeSpot(sx, sz, 0.6, opts.isFree, opts.onCarriageway);
    if (!pos) return;
    const st = buildSteamStack(m, anim, i * 1.3);
    st.position.set(pos[0], 0, pos[1]);
    g.add(st);
    st.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material === m.steam) animated.add(o);
    });
    opts.physics.addStaticCylinder(pos[0], 1, pos[1], 1, 0.42);
  });
  const manholeMat = new THREE.MeshStandardMaterial({ color: '#3b3a37', roughness: 0.6, metalness: 0.5 });
  NYC_STEAM_MANHOLES.forEach(([sx, sz], i) => {
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 16), manholeMat);
    lid.position.set(sx, 0.05, sz);
    lid.receiveShadow = true;
    g.add(lid);
    const plume = steamPlume(m, anim, 0.05, 0.5, 5.5, 2.1 + i);
    plume.position.set(sx, 0.05, sz);
    g.add(plume);
    animated.add(plume);
  });
  return g;
}

/* ================================================================ 6. Rooftop water towers & fire escapes */

/** cedar-stave water tanks on steel stilts (the Manhattan roofscape) */
function buildWaterTowers(m: NycMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'NycWaterTowers';
  const tank: THREE.BufferGeometry[] = [];
  const roof: THREE.BufferGeometry[] = [];
  const steel: THREE.BufferGeometry[] = [];
  const hoop: THREE.BufferGeometry[] = [];
  const tmp = new THREE.Matrix4();
  for (let i = 0; i < NYC_WATER_TOWERS.length; i += 4) {
    const x = NYC_WATER_TOWERS[i];
    const z = NYC_WATER_TOWERS[i + 1];
    const y = NYC_WATER_TOWERS[i + 2];
    const s = NYC_WATER_TOWERS[i + 3];
    const r = 1.9 * s;
    const legH = 3.2 * s;
    const th = 4.4 * s;
    const t = new THREE.CylinderGeometry(r, r * 1.03, th, 14, 1, false);
    t.applyMatrix4(tmp.makeTranslation(x, y + legH + th / 2, z));
    tank.push(t);
    const c = new THREE.ConeGeometry(r * 1.06, 1.6 * s, 14);
    c.applyMatrix4(tmp.makeTranslation(x, y + legH + th + 0.8 * s, z));
    roof.push(c);
    for (let k = 0; k < 3; k++) {
      const h = new THREE.TorusGeometry(r * 1.035, 0.05, 4, 16);
      h.rotateX(Math.PI / 2);
      h.applyMatrix4(tmp.makeTranslation(x, y + legH + 0.7 + k * (th - 1.4) / 2, z));
      hoop.push(h);
    }
    for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const leg = new THREE.BoxGeometry(0.22, legH, 0.22);
      leg.applyMatrix4(tmp.makeTranslation(x + lx * r * 0.62, y + legH / 2, z + lz * r * 0.62));
      steel.push(leg);
    }
    const deck = new THREE.BoxGeometry(r * 1.6, 0.18, r * 1.6);
    deck.applyMatrix4(tmp.makeTranslation(x, y + legH, z));
    steel.push(deck);
  }
  if (!tank.length) return g;
  const add = (geos: THREE.BufferGeometry[], mat: THREE.Material) => {
    const merged = mergeGeometries(geos.map((x) => (x.index ? x.toNonIndexed() : x)), false);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  add(tank, m.cedar);
  add(roof, m.cedarDark);
  add(hoop, m.blackIron);
  add(steel, m.blackIron);
  return g;
}

/** black iron fire escapes: one balcony with railing and a ladder per floor on street facades */
function buildFireEscapes(m: NycMaterials): THREE.Group {
  const g = new THREE.Group();
  g.name = 'NycFireEscapes';
  const railTex = wideTexture(256, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, 6);
    ctx.fillRect(0, h * 0.5, w, 3);
    for (let x = 0; x < w; x += 16) ctx.fillRect(x, 0, 3, h);
  });
  railTex.wrapS = THREE.RepeatWrapping;
  const ladderTex = wideTexture(64, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 6, h);
    ctx.fillRect(w - 6, 0, 6, h);
    for (let y = 8; y < h; y += 22) ctx.fillRect(0, y, w, 4);
  });
  const railMat = new THREE.MeshStandardMaterial({ color: '#202224', alphaMap: railTex, alphaTest: 0.5, roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide });
  const ladderMat = new THREE.MeshStandardMaterial({ color: '#202224', alphaMap: ladderTex, alphaTest: 0.5, roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide });
  const slabs: THREE.BufferGeometry[] = [];
  const rails: THREE.BufferGeometry[] = [];
  const ladders: THREE.BufferGeometry[] = [];
  const mtx = new THREE.Matrix4();
  const rot = new THREE.Matrix4();
  for (let i = 0; i < NYC_FIRE_ESCAPES.length; i += 6) {
    const x = NYC_FIRE_ESCAPES[i];
    const z = NYC_FIRE_ESCAPES[i + 1];
    const nx = NYC_FIRE_ESCAPES[i + 2];
    const nz = NYC_FIRE_ESCAPES[i + 3];
    const w = NYC_FIRE_ESCAPES[i + 4];
    const floors = NYC_FIRE_ESCAPES[i + 5];
    const yaw = Math.atan2(nx, nz);
    const depth = 1.05;
    for (let f = 0; f < floors; f++) {
      const y = 4.4 + f * 3.15;
      rot.makeRotationY(yaw);
      const place = (geo: THREE.BufferGeometry, lx: number, ly: number, lz: number) => {
        geo.applyMatrix4(mtx.makeTranslation(lx, ly, lz));
        geo.applyMatrix4(rot);
        geo.applyMatrix4(mtx.makeTranslation(x, 0, z));
        return geo;
      };
      slabs.push(place(new THREE.BoxGeometry(w, 0.07, depth), 0, y, depth / 2 + 0.05).toNonIndexed());
      const front = new THREE.PlaneGeometry(w, 0.95);
      front.attributes.uv.array.forEach((_, k, arr) => {
        if (k % 2 === 0) (arr as Float32Array)[k] *= w / 2;
      });
      rails.push(place(front, 0, y + 0.5, depth + 0.05).toNonIndexed());
      for (const sx of [-1, 1]) {
        const side = new THREE.PlaneGeometry(depth, 0.95);
        side.rotateY(Math.PI / 2);
        rails.push(place(side, (sx * w) / 2, y + 0.5, depth / 2 + 0.05).toNonIndexed());
      }
      // diagonal ladder up to the next balcony
      if (f < floors - 1) {
        const lad = new THREE.PlaneGeometry(0.5, 3.6);
        lad.rotateZ(f % 2 ? 0.95 : -0.95);
        ladders.push(place(lad, (f % 2 ? 1 : -1) * w * 0.12, y + 1.6, depth * 0.55).toNonIndexed());
      }
    }
    // drop ladder down to the first floor
    const drop = new THREE.PlaneGeometry(0.5, 2.2);
    ladders.push(place0(drop, x, z, yaw, w * 0.35, 3.3, depth + 0.02));
  }
  function place0(geo: THREE.BufferGeometry, x: number, z: number, yaw: number, lx: number, ly: number, lz: number) {
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(lx, ly, lz));
    geo.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(x, 0, z));
    return geo.toNonIndexed();
  }
  const add = (geos: THREE.BufferGeometry[], mat: THREE.Material, shadow: boolean) => {
    if (!geos.length) return;
    const merged = mergeGeometries(geos, false);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  add(slabs, m.blackIron, true);
  add(rails, railMat, false);
  add(ladders, ladderMat, false);
  return g;
}

/* ================================================================ 7. Skyline: Empire State & One World Trade Center */

/** twisted square antiprism: square base, square top rotated by 45° (One WTC's eight triangles) */
function antiprism(rBottom: number, rTop: number, h: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const b = (k: number) => [Math.cos((k * Math.PI) / 2) * rBottom, 0, Math.sin((k * Math.PI) / 2) * rBottom];
  const t = (k: number) => [Math.cos((k * Math.PI) / 2 + Math.PI / 4) * rTop, h, Math.sin((k * Math.PI) / 2 + Math.PI / 4) * rTop];
  for (let k = 0; k < 4; k++) {
    pos.push(...b(k), ...t(k), ...b(k + 1));
    pos.push(...b(k + 1), ...t(k), ...t(k + 1));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildSkyline(): { group: THREE.Group; onCamera: (cam: THREE.Vector3) => void } {
  const group = new THREE.Group();
  group.name = 'NewYorkSkyline';
  const haze = (c: string) => new THREE.MeshBasicMaterial({ color: c, fog: false, transparent: true, opacity: 0.92, depthWrite: false });

  // Empire State Building (443 m to the antenna tip): 5-storey base, setbacks, shaft, crown, mast
  const esb = new THREE.Group();
  const stone = haze('#a3a2a8');
  const stoneLight = haze('#b5b4bb');
  const tiers: Array<[number, number, number, number]> = [
    // width, depth, y0, y1
    [130, 60, 0, 22],
    [92, 52, 22, 95],
    [62, 44, 95, 255],
    [52, 36, 255, 285],
    [40, 28, 285, 312],
    [26, 22, 312, 330],
  ];
  tiers.forEach(([w, d, y0, y1], i) => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, y1 - y0, d), i % 2 ? stone : stoneLight);
    box.position.y = (y0 + y1) / 2;
    esb.add(box);
  });
  // vertical piers on the main shaft
  const pierMat = haze('#c4c3c9');
  for (let k = -3; k <= 3; k++) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(2.2, 158, 45), pierMat);
    p.position.set(k * 8.6, 175, 0);
    esb.add(p);
  }
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(7, 11, 42, 8), haze('#d8d4cf'));
  crown.position.y = 351;
  esb.add(crown);
  const lit = new THREE.MeshBasicMaterial({ color: '#ffd98a', fog: false, toneMapped: false, transparent: true, opacity: 0.9, depthWrite: false });
  const crownLights = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 9, 10, 8), lit);
  crownLights.position.y = 345;
  esb.add(crownLights);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 2.6, 62, 8), haze('#bdbcc2'));
  mast.position.y = 403;
  esb.add(mast);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.8, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff4a4a', fog: false, toneMapped: false }));
  beacon.position.y = 436;
  esb.add(beacon);
  group.add(esb);

  // One World Trade Center (541 m): cubic podium, tapering glass antiprism, spire
  const wtc = new THREE.Group();
  const podium = new THREE.Mesh(new THREE.BoxGeometry(61, 56, 61), haze('#8fa0ad'));
  podium.position.y = 28;
  wtc.add(podium);
  const tower = new THREE.Mesh(antiprism(43, 28, 361), haze('#9ab4c6'));
  tower.position.y = 56;
  tower.rotation.y = Math.PI / 4;
  wtc.add(tower);
  const edgeMat = haze('#c9d8e2');
  const parapet = new THREE.Mesh(new THREE.BoxGeometry(41, 6, 41), edgeMat);
  parapet.position.y = 417 + 3;
  wtc.add(parapet);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 6, 12), edgeMat);
  ring.position.y = 426;
  wtc.add(ring);
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 2.6, 118, 8), haze('#e2e6ea'));
  spire.position.y = 429 + 59;
  wtc.add(spire);
  const beacon2 = beacon.clone();
  beacon2.position.y = 541;
  wtc.add(beacon2);
  group.add(wtc);

  for (const o of [esb, wtc]) {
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
    // keep the Manhattan grid orientation
    o.rotation.y = WASHINGTON_ARCH.yaw;
  };
  return {
    group,
    onCamera: (cam) => {
      place(esb, EMPIRE_STATE.x, EMPIRE_STATE.z, 1.3, cam);
      place(wtc, ONE_WTC.x, ONE_WTC.z, 1.3, cam);
    },
  };
}

/* ================================================================ props layout */

/** [x, z, along-avenue] stair heads of the subway entrances */
const NYC_SUBWAY_ENTRANCES: Array<[number, number, boolean]> = [
  [470, -436, true], // 14 St–Union Sq (Union Square West)
  [594, -382, false], // 14 St–Union Sq (Union Square East)
  [540, -392, false], // 14 St–Union Sq (south plaza)
  [32, -676, true], // 14 St / 6 Av
  [-316, -72, true], // W 4 St–Washington Sq
  [402, 50, true], // 8 St–NYU (Broadway)
  [512, -240, true], // Broadway / 12th Street
];
/** Fifth Avenue corners (8th to 20th Street) */
const FIFTH_CORNERS: Array<[number, number]> = [
  [59, -122], [96, -190], [131, -254], [169, -321], [208, -391], [249, -462], [290, -539], [333, -615], [373, -686], [407, -752], [444, -817], [479, -882], [515, -946],
];
const PERP = { x: 0.879, z: 0.477 };
const NYC_HOTDOG_CARTS: Array<[number, number]> = [
  [290 + PERP.x * 11 + 0.477 * 6, -539 + PERP.z * 11 - 0.879 * 6],
  [59 - PERP.x * 11, -122 - PERP.z * 11],
  [470, -470],
  [-62, -4],
  [444 + PERP.x * 11, -817 + PERP.z * 11],
  [131 - PERP.x * 11, -254 - PERP.z * 11],
];
const NYC_HYDRANTS: number[] = FIFTH_CORNERS.flatMap(([x, z], i) => {
  const s = i % 2 ? 1 : -1;
  return [x + PERP.x * 9.2 * s + 0.477 * 9, z + PERP.z * 9.2 * s - 0.879 * 9, x - PERP.x * 9.2 * s - 0.477 * 14, z - PERP.z * 9.2 * s + 0.879 * 14];
});
const NYC_STEAM_STACKS: Array<[number, number]> = [
  [228 + PERP.x * 9, -428 + PERP.z * 9],
  [390 - PERP.x * 9, -720 - PERP.z * 9],
  [274 + 6, -175 + 6],
  [502 - 6, -228 - 4],
];
/** puffing manholes in the middle of the avenue (drive-through, no collision) */
const NYC_STEAM_MANHOLES: Array<[number, number]> = [
  [113, -222],
  [229, -428],
  [352, -650],
  [461, -850],
  [-180, -150],
];

/* ================================================================ main entry */

export function buildNewYorkLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult {
  const group = new THREE.Group();
  group.name = 'NewYorkBespokeLandmarks';
  const m = createNycMaterials(createMaterials());
  const anim: AnimatedWater = { plumes: [], veils: [], rings: [], scrollTextures: [], particles: [] };
  const animated = new Set<THREE.Object3D>();

  group.add(buildWashingtonArch(m, opts.physics));
  group.add(buildWashingtonFountain(m, opts.physics, anim));
  const flatiron = buildFlatiron(m);
  if (flatiron) group.add(flatiron);
  group.add(buildUnionSquareStatue(m, opts.physics));
  group.add(buildNycStreetIcons(m, opts, anim, animated));
  group.add(buildWaterTowers(m));
  group.add(buildFireEscapes(m));

  const skyline = buildSkyline();
  group.add(skyline.group);
  animated.add(skyline.group);
  skyline.group.traverse((o) => animated.add(o));

  const [ax, az] = [WASHINGTON_ARCH.x, WASHINGTON_ARCH.z];
  const landmarks = [
    { n: 'Washington Square Arch', x: ax, z: az },
    { n: 'Washington Square Park', x: FOUNTAIN.x, z: FOUNTAIN.z },
    { n: 'Union Square', x: UNION_SQUARE_STATUE.x, z: UNION_SQUARE_STATUE.z },
    { n: 'Flatiron Building', x: FLATIRON.tip.x, z: FLATIRON.tip.z + 60 },
  ];
  const keepClearZones: Array<{ x: number; z: number; r: number }> = [
    { x: ax, z: az, r: 16 },
    { x: FOUNTAIN.x, z: FOUNTAIN.z, r: FOUNTAIN.r + 3 },
    { x: UNION_SQUARE_STATUE.x, z: UNION_SQUARE_STATUE.z, r: 8 },
  ];
  // the approach from Fifth Avenue into the arch stays free of trees and lamps
  for (let d = 8; d <= 60; d += 8) keepClearZones.push({ x: ax + AVE.x * d, z: az + AVE.z * d, r: 7 });
  for (let d = 6; d <= 24; d += 6) keepClearZones.push({ x: ax - AVE.x * d, z: az - AVE.z * d, r: 6 });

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

/** NYC flag: vertical blue / white / orange tricolour with the city seal on the white band */
export function drawNewYorkFlag(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#1b3f8b';
  ctx.fillRect(0, 0, w / 3, h);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(w / 3, 0, w / 3, h);
  ctx.fillStyle = '#f26a21';
  ctx.fillRect((2 * w) / 3, 0, w / 3, h);
  // simplified seal: blue ring with a windmill-sail cross
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w / 6, h / 2) * 0.72;
  ctx.strokeStyle = '#1b3f8b';
  ctx.lineWidth = r * 0.12;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = r * 0.16;
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7);
    ctx.stroke();
  }
  ctx.fillStyle = '#1b3f8b';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.16, 0, Math.PI * 2);
  ctx.fill();
}
