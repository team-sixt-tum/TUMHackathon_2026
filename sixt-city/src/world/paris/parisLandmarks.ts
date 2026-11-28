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
  createMaterials,
  createStatueOnPedestal,
  findSafeSpot,
  Materials,
  MunichLandmarksOptions,
  MunichLandmarksResult,
} from '../munich/munichLandmarks';

/**
 * Arc de Triomphe de l'Étoile: centre of the OSM footprint (= map origin). Local +Z points
 * ESE back down the Champs-Élysées (where the Item Drive comes from), local +X runs along the
 * 45 m wide front. The grand vault is 14.6 m wide and 29.2 m high.
 */
export const ARC_DE_TRIOMPHE = { x: 0.7, z: 1.6, yaw: 1.127, depth: 22.2, archWidth: 14.2, archHeight: 29 };

/** OSM ids replaced by bespoke geometry (the Arc de Triomphe outline and its parts) */
export const PARIS_REPLACED_BUILDING_IDS = new Set<number>([
  226413508, 226413509, 226413510, 226413511, 226413512, 226413513, 226413514, 226413515, 226413516, 226413517,
  226413519, 226413520, 226413521, 226413522, 226520145, 226520146,
]);

/** unit vector down the Champs-Élysées (ESE) and its right-hand normal */
const AX = { x: Math.sin(ARC_DE_TRIOMPHE.yaw), z: Math.cos(ARC_DE_TRIOMPHE.yaw) };
const NX = { x: -AX.z, z: AX.x };
/** point on the Champs-Élysées axis `s` metres from the Arc, `off` metres to the side (+ = south) */
export function champs(s: number, off = 0): { x: number; z: number } {
  return { x: ARC_DE_TRIOMPHE.x + AX.x * s + NX.x * off, z: ARC_DE_TRIOMPHE.z + AX.z * s + NX.z * off };
}

/** distant sights (metres around the Arc, +x = east, +z = south) */
const EIFFEL = { x: -40, z: 1714 };
const SACRE_COEUR = { x: 3517, z: -1432 };
const GRANDE_ARCHE = { x: -4316, z: -2075 };

/* ================================================================ materials */

function createParisMaterials(base: Materials) {
  const ashlarTex = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#e6dcc4';
      ctx.fillRect(0, 0, s, s);
      // four courses of dressed limestone blocks per tile, staggered joints
      for (let i = 0; i < 4; i++) {
        const y = (i * s) / 4;
        ctx.fillStyle = `rgba(120, 104, 76, ${0.05 + hash(i * 17) * 0.05})`;
        ctx.fillRect(0, y + 4, s, s / 4 - 8);
        ctx.fillStyle = 'rgba(122, 106, 80, 0.38)';
        ctx.fillRect(0, y, s, 3);
        const off = i % 2 ? s / 4 : 0;
        for (let x = off; x < s + s / 2; x += s / 2) ctx.fillRect(x % s, y, 3, s / 4);
      }
      for (let k = 0; k < 900; k++) {
        ctx.fillStyle = `rgba(${hash(k) > 0.5 ? '255,250,238' : '140,124,96'}, 0.12)`;
        ctx.fillRect(hash(k * 3) * s, hash(k * 7) * s, 2, 2);
      }
    },
    true
  );
  ashlarTex.repeat.set(1 / 4.4, 1 / 4.4);
  const ashlar = new THREE.MeshStandardMaterial({ color: '#ffffff', map: ashlarTex, roughness: 0.86, metalness: 0.02 });
  const stone = new THREE.MeshStandardMaterial({ color: '#e2d7bd', roughness: 0.86, metalness: 0.02 });
  const stoneLight = new THREE.MeshStandardMaterial({ color: '#eee6d2', roughness: 0.8, metalness: 0.02 });
  const stoneDark = new THREE.MeshStandardMaterial({ color: '#c7b995', roughness: 0.9, metalness: 0.02 });
  const sculpt = new THREE.MeshStandardMaterial({ color: '#ddd0b0', roughness: 0.82, metalness: 0.02 });
  // Paris street furniture: the dark "vert Wallace" cast iron
  const ironGreen = new THREE.MeshStandardMaterial({ color: '#2b4a3a', roughness: 0.5, metalness: 0.55 });
  const ironGreenLight = new THREE.MeshStandardMaterial({ color: '#3d6650', roughness: 0.48, metalness: 0.55 });
  const glass = new THREE.MeshStandardMaterial({
    color: '#a9cfdc',
    emissive: '#3d6f80',
    emissiveIntensity: 0.25,
    roughness: 0.06,
    metalness: 0.5,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const steelGreen = new THREE.MeshStandardMaterial({ color: '#7c9a8e', roughness: 0.4, metalness: 0.7 });
  const pit = new THREE.MeshStandardMaterial({ color: '#16181a', roughness: 0.95, metalness: 0 });
  const amber = new THREE.MeshStandardMaterial({ color: '#ffb35a', emissive: '#ff8a2a', emissiveIntensity: 1.4, roughness: 0.3 });
  return { ...base, ashlar, stone, stoneLight, stoneDark, sculpt, ironGreen, ironGreenLight, glass, steelGreen, pit, amber };
}

type ParisMaterials = ReturnType<typeof createParisMaterials>;

function wideTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, transparent = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  if (transparent) ctx.clearRect(0, 0, w, h);
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** a crowd of relief figures (soldiers, horses, standards) on a stone ground */
function drawReliefFigures(ctx: CanvasRenderingContext2D, x0: number, x1: number, yBase: number, figH: number, seed: number, ink: string): void {
  ctx.fillStyle = ink;
  const n = Math.max(3, Math.round((x1 - x0) / (figH * 0.32)));
  for (let i = 0; i < n; i++) {
    const r = hash(seed * 97 + i);
    const x = x0 + ((i + 0.5) / n) * (x1 - x0) + (r - 0.5) * figH * 0.1;
    const h = figH * (0.85 + r * 0.2);
    if (r > 0.82) {
      // a horse
      ctx.beginPath();
      ctx.ellipse(x, yBase - h * 0.5, h * 0.3, h * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(x - h * 0.26, yBase - h * 0.42, h * 0.05, h * 0.42);
      ctx.fillRect(x + h * 0.2, yBase - h * 0.42, h * 0.05, h * 0.42);
      ctx.beginPath();
      ctx.ellipse(x + h * 0.33, yBase - h * 0.72, h * 0.07, h * 0.15, -0.5, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.arc(x, yBase - h * 0.88, h * 0.075, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - h * 0.13, yBase);
    ctx.lineTo(x - h * 0.08, yBase - h * 0.78);
    ctx.lineTo(x + h * 0.08, yBase - h * 0.78);
    ctx.lineTo(x + h * 0.14, yBase);
    ctx.closePath();
    ctx.fill();
    // raised arm, sword or standard
    ctx.save();
    ctx.translate(x + h * 0.06, yBase - h * 0.72);
    ctx.rotate(-0.4 - r * 0.9);
    ctx.fillRect(0, -h * 0.025, h * (r > 0.6 ? 0.55 : 0.3), h * 0.05);
    ctx.restore();
  }
}

/** La grande frise: the departure and return of the armies, running round the whole monument */
function createGrandeFriseTexture(seed: number): THREE.CanvasTexture {
  return wideTexture(2048, 128, (ctx, w, h) => {
    ctx.fillStyle = '#ddd1b3';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#cdbf9c';
    ctx.fillRect(0, 10, w, h - 20);
    drawReliefFigures(ctx, 10, w - 10, h - 14, h * 0.78, seed, 'rgba(140, 118, 84, 0.72)');
    ctx.fillStyle = '#b8a67f';
    ctx.fillRect(0, 0, w, 8);
    ctx.fillRect(0, h - 8, w, 8);
  });
}

/** Attic: a row of round shields carrying the names of the great victories */
function createAtticShieldsTexture(names: string[]): THREE.CanvasTexture {
  return wideTexture(2048, 512, (ctx, w, h) => {
    ctx.fillStyle = '#e4d9bf';
    ctx.fillRect(0, 0, w, h);
    // panel frames
    ctx.strokeStyle = 'rgba(150, 132, 98, 0.55)';
    ctx.lineWidth = 6;
    ctx.strokeRect(14, 40, w - 28, h - 80);
    ctx.fillStyle = 'rgba(150, 132, 98, 0.35)';
    ctx.fillRect(0, h - 30, w, 6);
    ctx.fillRect(0, 24, w, 6);
    const n = names.length;
    for (let i = 0; i < n; i++) {
      const cx = ((i + 0.5) / n) * w;
      const cy = h * 0.46;
      const r = Math.min(h * 0.24, (w / n) * 0.32);
      // laurel wreath round the shield
      ctx.strokeStyle = 'rgba(130, 112, 80, 0.75)';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.15, 0.65 * Math.PI, 2.35 * Math.PI);
      ctx.stroke();
      ctx.fillStyle = '#d6c8a6';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(120, 102, 72, 0.8)';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(96, 80, 56, 0.9)';
      ctx.font = `700 ${Math.round(r * 0.34)}px Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(names[i], cx, cy);
      ctx.fillStyle = 'rgba(130, 112, 80, 0.55)';
      ctx.fillRect(cx - r * 0.7, cy + r * 1.35, r * 1.4, 8);
    }
  });
}

/** Bas-relief panel (e.g. "Les Funérailles du général Marceau") with a moulded frame */
function createReliefPanelTexture(seed: number, figures: number): THREE.CanvasTexture {
  return wideTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#c3b38d';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d8cbaa';
    ctx.fillRect(14, 14, w - 28, h - 28);
    ctx.strokeStyle = 'rgba(110, 94, 66, 0.6)';
    ctx.lineWidth = 4;
    ctx.strokeRect(22, 22, w - 44, h - 44);
    drawReliefFigures(ctx, 40, w - 40, h - 34, (h - 70) * (figures > 6 ? 0.85 : 1), seed, 'rgba(126, 106, 74, 0.78)');
  });
}

/** Coffered vault: rows of square caissons with rosettes */
function createCofferTexture(): THREE.CanvasTexture {
  const t = canvasTexture(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#d9ccad';
      ctx.fillRect(0, 0, s, s);
      const n = 2;
      const u = s / n;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          const x = i * u;
          const y = j * u;
          ctx.fillStyle = '#b9a881';
          ctx.fillRect(x + u * 0.1, y + u * 0.1, u * 0.8, u * 0.8);
          ctx.fillStyle = '#a8966f';
          ctx.fillRect(x + u * 0.2, y + u * 0.2, u * 0.6, u * 0.6);
          // rosette
          ctx.fillStyle = '#e2d6b8';
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            ctx.beginPath();
            ctx.ellipse(x + u / 2 + Math.cos(a) * u * 0.1, y + u / 2 + Math.sin(a) * u * 0.1, u * 0.09, u * 0.045, a, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.beginPath();
          ctx.arc(x + u / 2, y + u / 2, u * 0.06, 0, Math.PI * 2);
          ctx.fillStyle = '#c7b58c';
          ctx.fill();
        }
      }
    },
    true
  );
  return t;
}

/** Two winged Fames with trumpets, reclining in the spandrels of the grand vault (transparent) */
function createSpandrelFamesTexture(): THREE.CanvasTexture {
  return wideTexture(1024, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(214, 200, 168, 1)';
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(w / 2 + side * w * 0.3, h * 0.42);
      ctx.scale(side, 1);
      // wing
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(w * 0.1, -h * 0.34, w * 0.2, -h * 0.3);
      ctx.quadraticCurveTo(w * 0.12, -h * 0.12, w * 0.04, h * 0.04);
      ctx.closePath();
      ctx.fill();
      // reclining body flying towards the keystone
      ctx.beginPath();
      ctx.ellipse(-w * 0.04, h * 0.06, w * 0.13, h * 0.06, -0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-w * 0.15, -h * 0.05, h * 0.045, 0, Math.PI * 2);
      ctx.fill();
      // trumpet and laurel crown
      ctx.save();
      ctx.translate(-w * 0.17, -h * 0.08);
      ctx.rotate(-0.55);
      ctx.fillRect(-w * 0.1, -3, w * 0.1, 6);
      ctx.beginPath();
      ctx.moveTo(-w * 0.1, -10);
      ctx.lineTo(-w * 0.12, -16);
      ctx.lineTo(-w * 0.12, 16);
      ctx.lineTo(-w * 0.1, 10);
      ctx.fill();
      ctx.restore();
      ctx.restore();
    }
    // keystone
    ctx.fillStyle = 'rgba(206, 192, 160, 1)';
    ctx.fillRect(w / 2 - 34, h * 0.68, 68, h * 0.32);
  }, true);
}

/** A monumental sculpture group (e.g. Rude's "Le Départ des volontaires de 1792") against a pier */
function createSculptureGroup(m: ParisMaterials, seed: number, winged: boolean): THREE.Group {
  const g = new THREE.Group();
  // pedestal with inscription band
  const ped = new THREE.Mesh(new THREE.BoxGeometry(8.6, 4.6, 3.4), m.stone);
  ped.position.set(0, 2.3, 0);
  g.add(ped);
  const pedCap = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.45, 3.8), m.stoneLight);
  pedCap.position.set(0, 4.8, 0);
  g.add(pedCap);
  const pedBase = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.6, 3.8), m.stoneDark);
  pedBase.position.set(0, 0.3, 0);
  g.add(pedBase);
  // background slab that ties the figures to the pier
  const slab = new THREE.Mesh(new THREE.BoxGeometry(7.8, 11.2, 0.8), m.sculpt);
  slab.position.set(0, 5 + 5.6, -1.3);
  g.add(slab);
  // the figures: a tall central hero, a youth and a veteran beside him, a fallen warrior in front
  const figs: Array<[number, number, number, number]> = [
    [0, 0.2, 2.65, 0],
    [-2.3, 0.4, 2.1, 0.35],
    [2.4, 0.3, 2.25, -0.3],
    [-1.1, 0.8, 1.6, 0.6],
  ];
  figs.forEach(([fx, fz, sc, ry], i) => {
    const f = createStatueOnPedestal(0.01, 3.1, m.sculpt, m.sculpt);
    f.position.set(fx, 5.0, fz - 0.2);
    f.scale.setScalar(sc);
    f.rotation.y = ry + (hash(seed * 7 + i) - 0.5) * 0.4;
    g.add(f);
  });
  // shields and swords
  const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.18, 16), m.sculpt);
  shield.rotation.x = Math.PI / 2;
  shield.position.set(1.6, 7.0, 0.8);
  g.add(shield);
  const sword = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.6, 0.12), m.sculpt);
  sword.position.set(-0.4, 12.4, 0.2);
  sword.rotation.z = -0.35;
  g.add(sword);
  if (winged) {
    // the winged Genius of Liberty hovering above, arm stretched forward (La Marseillaise)
    const genius = createStatueOnPedestal(0.01, 3.1, m.sculpt, m.sculpt);
    genius.position.set(0.3, 11.2, -0.4);
    genius.scale.setScalar(1.9);
    genius.rotation.x = 0.25;
    g.add(genius);
    for (const sx of [-1, 1]) {
      const ws = new THREE.Shape();
      ws.moveTo(0, 0);
      ws.quadraticCurveTo(1.6, 0.8, 3.0, 3.2);
      ws.quadraticCurveTo(1.5, 2.2, 0.3, 1.6);
      ws.closePath();
      const wing = new THREE.Mesh(new THREE.ExtrudeGeometry(ws, { depth: 0.18, bevelEnabled: false }), m.sculpt);
      wing.position.set(0.3 + sx * 0.3, 15.0, -0.8);
      wing.scale.x = sx;
      wing.rotation.y = sx * 0.3;
      g.add(wing);
    }
  } else {
    // laurel-crowning Victory / Fame above the group
    const fame = createStatueOnPedestal(0.01, 3.1, m.sculpt, m.sculpt);
    fame.position.set(-0.4, 11.6, -0.7);
    fame.scale.setScalar(1.5);
    g.add(fame);
    const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.12, 6, 16), m.sculpt);
    wreath.position.set(0.6, 16.0, -0.3);
    g.add(wreath);
  }
  return g;
}

/* ================================================================ 1. Arc de Triomphe */

function buildArcDeTriomphe(m: ParisMaterials, physics: PhysicsWorld): THREE.Group {
  const A = ARC_DE_TRIOMPHE;
  const g = new THREE.Group();
  g.name = 'ArcDeTriomphe';
  g.position.set(A.x, 0, A.z);
  g.rotation.y = A.yaw;

  const W = 44.8; // front (local X)
  const D = 22.2; // depth along the axis (local Z)
  const aHalf = 7.3; // grand vault half width
  const aSpring = 21.9; // grand vault springing (crown 29.2 m)
  const tHalf = 4.22; // transverse vaults half width
  const tSpring = 14.46; // transverse crown 18.7 m
  const bodyH = 32.4;
  const pierW = W / 2 - aHalf;
  const pierX = aHalf + pierW / 2;

  // --- the two piers, each pierced by a transverse vault
  for (const sx of [-1, 1]) {
    const shape = new THREE.Shape();
    shape.moveTo(-D / 2, 0);
    shape.lineTo(-tHalf, 0);
    shape.lineTo(-tHalf, tSpring);
    shape.absarc(0, tSpring, tHalf, Math.PI, 0, true);
    shape.lineTo(tHalf, 0);
    shape.lineTo(D / 2, 0);
    shape.lineTo(D / 2, bodyH);
    shape.lineTo(-D / 2, bodyH);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: pierW, bevelEnabled: false, curveSegments: 20 });
    geo.translate(0, 0, -pierW / 2);
    geo.rotateY(Math.PI / 2);
    const pier = new THREE.Mesh(geo, m.ashlar);
    pier.position.x = sx * pierX;
    g.add(pier);
    // rusticated base course
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(pierW + 0.8, 1.4, D + 0.8), m.stoneDark);
    plinth.position.set(sx * pierX, 0.7, 0);
    g.add(plinth);
    // impost cornice at the springing of the grand vault (inner face) and round the outer faces
    const impost = new THREE.Mesh(new THREE.BoxGeometry(pierW + 0.7, 0.75, D + 0.7), m.stoneLight);
    impost.position.set(sx * pierX, aSpring - 0.4, 0);
    g.add(impost);
    const impostT = new THREE.Mesh(new THREE.BoxGeometry(pierW + 0.5, 0.55, D + 0.5), m.stoneLight);
    impostT.position.set(sx * pierX, tSpring - 0.3, 0);
    g.add(impostT);
    // archivolt round the transverse vault on the outer side face
    const tv = createArchivolt(tHalf, 0.7, 0.5, m.stoneLight);
    tv.rotation.y = Math.PI / 2;
    tv.position.set(sx * (W / 2 + 0.2), tSpring, 0);
    g.add(tv);
    // coffered soffit of the transverse vault
    const tTex = createCofferTexture();
    tTex.repeat.set(5, 4);
    // half shell along local X, opening downwards
    const tGeo = new THREE.CylinderGeometry(tHalf - 0.04, tHalf - 0.04, pierW - 0.05, 18, 1, true, 0, Math.PI);
    tGeo.rotateZ(Math.PI / 2);
    const tcof = new THREE.Mesh(tGeo, new THREE.MeshStandardMaterial({ map: tTex, roughness: 0.85, side: THREE.DoubleSide }));
    tcof.position.set(sx * pierX, tSpring, 0);
    g.add(tcof);
  }

  // --- the vault section between the piers
  {
    const shape = new THREE.Shape();
    shape.moveTo(-aHalf, aSpring);
    shape.lineTo(-aHalf, bodyH);
    shape.lineTo(aHalf, bodyH);
    shape.lineTo(aHalf, aSpring);
    shape.absarc(0, aSpring, aHalf, 0, Math.PI, false);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: D, bevelEnabled: false, curveSegments: 28 });
    geo.translate(0, 0, -D / 2);
    g.add(new THREE.Mesh(geo, m.ashlar));
    // coffered grand vault (rosettes)
    const tex = createCofferTexture();
    tex.repeat.set(9, 7);
    const cof = new THREE.Mesh(
      new THREE.CylinderGeometry(aHalf - 0.04, aHalf - 0.04, D - 0.06, 32, 1, true, Math.PI / 2, Math.PI),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide })
    );
    cof.geometry.rotateX(Math.PI / 2);
    cof.position.y = aSpring;
    g.add(cof);
    // archivolts and spandrel Fames on both fronts
    const famesMat = new THREE.MeshStandardMaterial({ map: createSpandrelFamesTexture(), transparent: true, alphaTest: 0.5, roughness: 0.82 });
    for (const sz of [-1, 1]) {
      const av = createArchivolt(aHalf, 1.0, 0.7, m.stoneLight);
      av.position.set(0, aSpring, sz * (D / 2 + 0.3));
      g.add(av);
      const fames = new THREE.Mesh(new THREE.PlaneGeometry(2 * aHalf + 3.4, bodyH - aSpring - 1.2), famesMat);
      fames.position.set(0, (aSpring + bodyH - 1.2) / 2 + 0.2, sz * (D / 2 + 0.06));
      if (sz < 0) fames.rotation.y = Math.PI;
      g.add(fames);
      // keystone console
      const key = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.4, 1.2), m.stoneLight);
      key.position.set(0, aSpring + aHalf + 0.6, sz * (D / 2 + 0.35));
      g.add(key);
    }
  }

  // --- the four sculpture groups on the pier fronts
  //  east (Champs-Élysées): Le Départ de 1792 (north pier) & Le Triomphe de 1810 (south pier)
  //  west (Grande Armée): La Résistance & La Paix de 1815
  let seed = 1;
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const grp = createSculptureGroup(m, seed++, sz > 0 && sx < 0);
      grp.position.set(sx * pierX, 0, sz * (D / 2 + 1.7));
      if (sz < 0) grp.rotation.y = Math.PI;
      g.add(grp);
    }
  }

  // --- bas-relief panels above the groups and above the transverse vaults
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const mat = new THREE.MeshStandardMaterial({ map: createReliefPanelTexture(sx * 3 + sz * 5 + 11, 8), roughness: 0.85 });
      const p = new THREE.Mesh(new THREE.BoxGeometry(11.4, 5.8, 0.35), mat);
      p.position.set(sx * pierX, 25.2, sz * (D / 2 + 0.12));
      g.add(p);
    }
  }
  for (const sx of [-1, 1]) {
    const mat = new THREE.MeshStandardMaterial({ map: createReliefPanelTexture(sx * 7 + 41, 9), roughness: 0.85 });
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.35, 5.8, 15.6), mat);
    p.position.set(sx * (W / 2 + 0.12), 25.2, 0);
    g.add(p);
  }

  // --- entablature: la grande frise, cornice with modillions
  const frise = createGrandeFriseTexture(3);
  frise.wrapS = THREE.RepeatWrapping;
  const friseSide = createGrandeFriseTexture(9);
  const friseMat = new THREE.MeshStandardMaterial({ map: frise, roughness: 0.85 });
  const friseSideMat = new THREE.MeshStandardMaterial({ map: friseSide, roughness: 0.85 });
  const fr = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 3.0, D + 0.5), [friseSideMat, friseSideMat, m.stone, m.stone, friseMat, friseMat]);
  fr.position.y = bodyH + 1.5;
  g.add(fr);
  const band = new THREE.Mesh(new THREE.BoxGeometry(W + 0.9, 0.55, D + 0.9), m.stoneLight);
  band.position.y = bodyH + 3.27;
  g.add(band);
  const dentilTex = canvasTexture(
    128,
    (ctx, s) => {
      ctx.fillStyle = '#9c8c68';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#e8dfc8';
      for (let i = 0; i < 4; i++) ctx.fillRect(i * (s / 4) + 6, 0, s / 4 - 12, s);
    },
    true
  );
  dentilTex.repeat.set(36, 1);
  const dentilMat = new THREE.MeshStandardMaterial({ map: dentilTex, roughness: 0.85 });
  const dentilSide = dentilTex.clone();
  dentilSide.repeat.set(18, 1);
  dentilSide.needsUpdate = true;
  const dentilSideMat = new THREE.MeshStandardMaterial({ map: dentilSide, roughness: 0.85 });
  const dentils = new THREE.Mesh(new THREE.BoxGeometry(W + 1.4, 0.7, D + 1.4), [dentilSideMat, dentilSideMat, m.stone, m.stone, dentilMat, dentilMat]);
  dentils.position.y = bodyH + 3.9;
  g.add(dentils);
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(W + 2.2, 0.9, D + 2.2), m.stoneLight);
  cornice.position.y = bodyH + 4.7;
  g.add(cornice);
  const lip = new THREE.Mesh(new THREE.BoxGeometry(W + 2.5, 0.22, D + 2.5), m.stoneDark);
  lip.position.y = bodyH + 5.2;
  g.add(lip);

  // --- the attic with the 30 shields of the victories
  const aY = bodyH + 5.3;
  const atticH = 10.6;
  const front = createAtticShieldsTexture(['MARENGO', 'AUSTERLITZ', 'IÉNA', 'FRIEDLAND', 'WAGRAM', 'MOSKOWA']);
  const back = createAtticShieldsTexture(['JEMMAPES', 'FLEURUS', 'ARCOLE', 'RIVOLI', 'ABOUKIR', 'ZURICH']);
  const side = createAtticShieldsTexture(['LUTZEN', 'MONTMIRAIL', 'ULM']);
  const sideB = createAtticShieldsTexture(['HÉLIOPOLIS', 'PYRAMIDES', 'EYLAU']);
  const atticMats = [
    new THREE.MeshStandardMaterial({ map: side, roughness: 0.86 }),
    new THREE.MeshStandardMaterial({ map: sideB, roughness: 0.86 }),
    m.stone,
    m.stone,
    new THREE.MeshStandardMaterial({ map: front, roughness: 0.86 }),
    new THREE.MeshStandardMaterial({ map: back, roughness: 0.86 }),
  ];
  const attic = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, atticH, D - 0.2), atticMats);
  attic.position.y = aY + atticH / 2;
  g.add(attic);
  const atticBase = new THREE.Mesh(new THREE.BoxGeometry(W + 0.3, 1.0, D + 0.3), m.stoneDark);
  atticBase.position.y = aY + 0.5;
  g.add(atticBase);
  const atticCornice = new THREE.Mesh(new THREE.BoxGeometry(W + 0.9, 0.8, D + 0.9), m.stoneLight);
  atticCornice.position.y = aY + atticH + 0.4;
  g.add(atticCornice);
  // the roof terrace parapet
  const roofY = aY + atticH + 0.8;
  for (const [w, d, x, z] of [
    [W + 0.6, 0.5, 0, D / 2 + 0.15],
    [W + 0.6, 0.5, 0, -D / 2 - 0.15],
    [0.5, D, W / 2 + 0.15, 0],
    [0.5, D, -W / 2 - 0.15, 0],
  ] as const) {
    const par = new THREE.Mesh(new THREE.BoxGeometry(w, 1.1, d), m.stone);
    par.position.set(x, roofY + 0.55, z);
    g.add(par);
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W - 1, 0.3, D - 1), m.graniteLight);
  roof.position.y = roofY + 0.15;
  g.add(roof);
  // the small attic hall on the roof terrace and the visitor railing
  const hall = new THREE.Mesh(new THREE.BoxGeometry(7, 2.6, 4.2), m.stone);
  hall.position.set(0, roofY + 1.3, 0);
  g.add(hall);
  const railMat = m.darkIron;
  for (const [w, d, x, z] of [
    [W - 1.2, 0.06, 0, D / 2 - 0.6],
    [W - 1.2, 0.06, 0, -D / 2 + 0.6],
    [0.06, D - 1.2, W / 2 - 0.6, 0],
    [0.06, D - 1.2, -W / 2 + 0.6, 0],
  ] as const) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), railMat);
    rail.position.set(x, roofY + 2.1, z);
    g.add(rail);
  }

  // --- the great tricolore hanging in the grand vault (cars pass underneath)
  const flagTex = canvasTexture(
    128,
    (ctx, s) => {
      ctx.fillStyle = '#0a3d91';
      ctx.fillRect(0, 0, s / 3, s);
      ctx.fillStyle = '#f7f7f2';
      ctx.fillRect(s / 3, 0, s / 3, s);
      ctx.fillStyle = '#e1222e';
      ctx.fillRect((2 * s) / 3, 0, s / 3, s);
    },
    false
  );
  const flagGeo = new THREE.PlaneGeometry(9.5, 12.5, 16, 8);
  const fp = flagGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < fp.count; i++) {
    const x = fp.getX(i);
    const y = fp.getY(i);
    fp.setZ(i, Math.sin(x * 0.9) * 0.35 * (0.5 - y / 12.5));
  }
  flagGeo.computeVertexNormals();
  const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ map: flagTex, roughness: 0.8, side: THREE.DoubleSide }));
  flag.position.set(0, 28.4 - 6.25, 0);
  g.add(flag);
  const flagBar = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 10.2, 6), m.darkIron);
  flagBar.rotation.z = Math.PI / 2;
  flagBar.position.set(0, 28.5, 0);
  g.add(flagBar);

  // --- Tomb of the Unknown Soldier is kept out of the drive lane: bronze wreath plaques on the piers' inner faces
  for (const sx of [-1, 1]) {
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.2, 3.4), m.bronze);
    plaque.position.set(sx * (aHalf - 0.05), 3.4, 0);
    g.add(plaque);
  }

  castReceive(g);
  flag.castShadow = false;

  // physics: the four pier legs only (the grand vault and the transverse vaults stay open)
  const rx = Math.cos(A.yaw);
  const rz = -Math.sin(A.yaw);
  const fx = Math.sin(A.yaw);
  const fz = Math.cos(A.yaw);
  const legD = (D / 2 - tHalf) / 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = sx * pierX;
      const lz = sz * (tHalf + legD);
      // leg incl. the sculpture group pedestal in front
      physics.addStaticBox(A.x + rx * lx + fx * lz, 8, A.z + rz * lx + fz * lz, pierW / 2 + 0.4, 8, legD + 0.4, 0.5, 0.05, A.yaw);
      const gz = sz * (D / 2 + 1.7);
      physics.addStaticBox(A.x + rx * lx + fx * gz, 3, A.z + rz * lx + fz * gz, 4.5, 3, 1.9, 0.5, 0.05, A.yaw);
    }
  }
  return g;
}

/** Bronze bollards linked by chains round the Arc's terrace (open in front of the vaults) */
function buildArcTerrace(m: ParisMaterials, physics: PhysicsWorld): THREE.Group {
  const A = ARC_DE_TRIOMPHE;
  const g = new THREE.Group();
  g.name = 'ArcTerrace';
  g.position.set(A.x, 0, A.z);
  g.rotation.y = A.yaw;
  const hw = 33;
  const hd = 23;
  const posts: Array<[number, number]> = [];
  const step = 3.0;
  for (let x = -hw; x <= hw + 0.01; x += step) posts.push([x, -hd], [x, hd]);
  for (let z = -hd + step; z <= hd - step + 0.01; z += step) posts.push([-hw, z], [hw, z]);
  const open = (x: number, z: number) => (Math.abs(z) > hd - 0.5 && Math.abs(x) < 10) || (Math.abs(x) > hw - 0.5 && Math.abs(z) < 6.5);
  const postGeo = new THREE.CylinderGeometry(0.16, 0.22, 1.0, 10);
  const capGeo = new THREE.SphereGeometry(0.2, 10, 8);
  const kept = posts.filter(([x, z]) => !open(x, z));
  const rx = Math.cos(A.yaw);
  const rz = -Math.sin(A.yaw);
  const fx = Math.sin(A.yaw);
  const fz = Math.cos(A.yaw);
  for (const [x, z] of kept) {
    const p = new THREE.Mesh(postGeo, m.bronze);
    p.position.set(x, 0.5, z);
    g.add(p);
    const c = new THREE.Mesh(capGeo, m.bronze);
    c.position.set(x, 1.05, z);
    g.add(c);
    physics.addStaticCylinder(A.x + rx * x + fx * z, 0.6, A.z + rz * x + fz * z, 0.6, 0.22);
  }
  // sagging chains between neighbouring posts
  const chainMat = m.darkIron;
  for (let i = 0; i < kept.length; i++) {
    for (let j = i + 1; j < kept.length; j++) {
      const [ax, az] = kept[i];
      const [bx, bz] = kept[j];
      const d = Math.hypot(ax - bx, az - bz);
      if (d > step + 0.05) continue;
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(ax, 0.82, az), new THREE.Vector3((ax + bx) / 2, 0.45, (az + bz) / 2), new THREE.Vector3(bx, 0.82, bz));
      g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 6, 0.035, 4, false), chainMat));
    }
  }
  // pale granite terrace under the monument
  const terrace = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 2, 0.06, hd * 2 + 2), new THREE.MeshStandardMaterial({ color: '#b9b2a4', roughness: 0.9 }));
  terrace.position.y = 0.03;
  terrace.receiveShadow = true;
  g.add(terrace);
  castReceive(g, false, true);
  return g;
}

/* ================================================================ 2. Street furniture: Métro, Morris, Wallace */

function createMetropolitainTexture(): THREE.CanvasTexture {
  return wideTexture(512, 96, (ctx, w, h) => {
    ctx.fillStyle = '#2d4b3b';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f2dd8a';
    ctx.fillRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#2d4b3b';
    ctx.font = 'italic 700 52px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('METROPOLITAIN', w / 2, h / 2 + 3);
  });
}

function createBalustradeTexture(): THREE.CanvasTexture {
  return wideTexture(256, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    // Guimard's whiplash plant shields: a heart-shaped cartouche between curling stems
    ctx.lineWidth = 6;
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(w / 2, h - 8);
      ctx.bezierCurveTo(w / 2 + sx * 90, h * 0.9, w / 2 + sx * 20, h * 0.15, w / 2 + sx * 110, h * 0.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(w / 2 + sx * 30, h - 8);
      ctx.bezierCurveTo(w / 2 + sx * 60, h * 0.6, w / 2 + sx * 100, h * 0.7, w / 2 + sx * 120, h * 0.5);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(w / 2, h * 0.45, 26, 32, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }, true);
}

/** Hector Guimard's Art-Nouveau Métro entrance (balustrade, lamp stalks, METROPOLITAIN sign) */
function createGuimardEntrance(m: ParisMaterials, balMat: THREE.Material, signMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const L = 6.2; // stair length (local Z, entrance at +Z)
  const Wd = 2.6;
  // the stairwell: dark opening with a few visible treads
  const hole = new THREE.Mesh(new THREE.PlaneGeometry(Wd - 0.2, L - 0.2), m.pit);
  hole.rotation.x = -Math.PI / 2;
  hole.position.y = 0.025;
  g.add(hole);
  for (let i = 0; i < 5; i++) {
    const tread = new THREE.Mesh(new THREE.PlaneGeometry(Wd - 0.3, 0.12), m.graniteLight);
    tread.rotation.x = -Math.PI / 2;
    tread.position.set(0, 0.03, L / 2 - 0.4 - i * 0.55);
    g.add(tread);
  }
  // stone kerb + cast-iron balustrade on three sides
  for (const [w, d, x, z] of [
    [0.3, L, -Wd / 2, 0],
    [0.3, L, Wd / 2, 0],
    [Wd + 0.3, 0.3, 0, -L / 2],
  ] as const) {
    const kerb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.25, d), m.granite);
    kerb.position.set(x, 0.125, z);
    g.add(kerb);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(w * 0.4, 0.08, d), m.ironGreen);
    rail.position.set(x, 1.05, z);
    g.add(rail);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(w, d), 0.8), balMat);
    panel.position.set(x, 0.65, z);
    if (d > w) panel.rotation.y = Math.PI / 2;
    g.add(panel);
  }
  // the two plant-stem lamp standards bending towards each other, with the amber "eyes"
  for (const sx of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      pts.push(new THREE.Vector3(sx * (Wd / 2 + 0.05 - Math.sin(t * 1.4) * 0.25 + t * t * 0.3), t * 3.6, L / 2 + 0.1 - t * 0.15));
    }
    const stem = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.07, 6, false), m.ironGreen);
    g.add(stem);
    const top = pts[pts.length - 1];
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), m.amber);
    bulb.scale.y = 1.5;
    bulb.position.set(top.x - sx * 0.12, top.y + 0.05, top.z);
    bulb.rotation.z = sx * 0.6;
    g.add(bulb);
    const calyx = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.3, 8, 1, true), m.ironGreenLight);
    calyx.position.set(top.x - sx * 0.05, top.y - 0.15, top.z);
    calyx.rotation.z = Math.PI;
    g.add(calyx);
  }
  const sign = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.48, 0.06), signMat);
  sign.position.set(0, 2.85, L / 2 + 0.02);
  g.add(sign);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.08, 0.1), m.ironGreen);
  frame.position.set(0, 3.12, L / 2 + 0.02);
  g.add(frame);
  return g;
}

function createMorrisPosterTexture(seed: number): THREE.CanvasTexture {
  return canvasTexture(
    512,
    (ctx, s) => {
      ctx.fillStyle = '#efe7d2';
      ctx.fillRect(0, 0, s, s);
      const posters = [
        { bg: '#1b1b1f', fg: '#f4c542', t1: 'OPÉRA', t2: 'GARNIER' },
        { bg: '#b01e2b', fg: '#fff4e0', t1: 'MOULIN', t2: 'ROUGE' },
        { bg: '#1d3f7a', fg: '#f6efe0', t1: 'LIDO', t2: 'CHAMPS-ÉLYSÉES' },
        { bg: '#e5a12b', fg: '#1b2430', t1: 'COMÉDIE', t2: 'FRANÇAISE' },
        { bg: '#262b34', fg: '#ff5f00', t1: 'SIXT', t2: 'PARIS ÉTOILE' },
        { bg: '#f1ede3', fg: '#1d3f7a', t1: 'MUSÉE DU', t2: 'LOUVRE' },
      ];
      const w = s / 3;
      for (let i = 0; i < 6; i++) {
        const p = posters[(i + seed) % posters.length];
        const x = (i % 3) * w;
        const y = i < 3 ? 12 : s / 2 + 6;
        ctx.fillStyle = p.bg;
        ctx.fillRect(x + 6, y, w - 12, s / 2 - 20);
        ctx.fillStyle = p.fg;
        ctx.textAlign = 'center';
        ctx.font = '800 26px Georgia, serif';
        ctx.fillText(p.t1, x + w / 2, y + s * 0.2);
        ctx.font = '600 15px Inter, Arial, sans-serif';
        ctx.fillText(p.t2, x + w / 2, y + s * 0.28);
      }
    },
    true
  );
}

/** Colonne Morris: green cast-iron advertising column with its scalloped cupola */
function createMorrisColumn(m: ParisMaterials, posterMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.84, 0.5, 18), m.ironGreen);
  base.position.y = 0.25;
  g.add(base);
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.66, 2.7, 20), posterMat);
  drum.position.y = 0.5 + 1.35;
  g.add(drum);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.72, 0.3, 18), m.ironGreen);
  ring.position.y = 3.35;
  g.add(ring);
  // scalloped crown of twelve little pediments
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const sc = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.32, 4), m.ironGreenLight);
    sc.position.set(Math.cos(a) * 0.72, 3.62, Math.sin(a) * 0.72);
    g.add(sc);
  }
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.76, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), m.ironGreen);
  dome.scale.y = 0.75;
  dome.position.y = 3.5;
  g.add(dome);
  const finial = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.6, 8), m.ironGreenLight);
  finial.position.y = 4.35;
  g.add(finial);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), m.gold);
  ball.position.y = 4.68;
  g.add(ball);
  return g;
}

/** Fontaine Wallace: four caryatids carrying a scaled dome, a thin stream falling in the middle */
function createWallaceFountain(m: ParisMaterials): THREE.Group {
  const g = new THREE.Group();
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.7, 0.35, 8), m.ironGreen);
  plinth.position.y = 0.175;
  g.add(plinth);
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.55, 0.75, 8), m.ironGreen);
  pedestal.position.y = 0.35 + 0.375;
  g.add(pedestal);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.45, 0.14, 8), m.ironGreenLight);
  top.position.y = 1.17;
  g.add(top);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const c = createStatueOnPedestal(0.01, 1.2, m.ironGreen, m.ironGreen);
    c.scale.set(0.42, 0.95, 0.42);
    c.position.set(Math.cos(a) * 0.3, 1.24, Math.sin(a) * 0.3);
    c.rotation.y = -a + Math.PI / 2;
    g.add(c);
  }
  const ent = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.42, 0.18, 8), m.ironGreenLight);
  ent.position.y = 2.42;
  g.add(ent);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.48, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), m.ironGreen);
  dome.scale.y = 0.9;
  dome.position.y = 2.5;
  g.add(dome);
  const fin = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.35, 6), m.ironGreenLight);
  fin.position.y = 3.1;
  g.add(fin);
  const stream = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.1, 5), m.waterJet);
  stream.position.y = 1.82;
  g.add(stream);
  return g;
}

/** Green Paris newspaper kiosk with its ornate roof */
function createKiosk(m: ParisMaterials, posterMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.3, 1.7), m.ironGreen);
  body.position.y = 1.15;
  g.add(body);
  const counter = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.2, 0.05), posterMat);
  counter.position.set(0, 1.4, 0.88);
  g.add(counter);
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 1.9, 0.8, 6), m.ironGreenLight);
  roof.scale.z = 0.7;
  roof.position.y = 2.7;
  g.add(roof);
  const fin = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.5, 6), m.ironGreen);
  fin.position.y = 3.3;
  g.add(fin);
  return g;
}

function buildParisStreetFurniture(m: ParisMaterials, opts: MunichLandmarksOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'ParisStreetFurniture';
  const balMat = new THREE.MeshStandardMaterial({ map: createBalustradeTexture(), color: '#2b4a3a', transparent: true, alphaTest: 0.5, roughness: 0.5, metalness: 0.5, side: THREE.DoubleSide });
  const signMat = new THREE.MeshStandardMaterial({ map: createMetropolitainTexture(), emissive: '#f2dd8a', emissiveIntensity: 0.15, roughness: 0.5 });

  const place = (s: number, off: number, r: number) => {
    const p = champs(s, off);
    return findSafeSpot(p.x, p.z, r, opts.isFree, opts.onCarriageway);
  };

  // Métro entrances along the Champs-Élysées pavements (stairs run parallel to the avenue)
  const metro: Array<[number, number, number]> = [
    [165, -27, 1], // Charles de Gaulle – Étoile
    [180, 27, -1],
    [460, -26, -1], // George V
    [475, 26, 1],
    [1050, -26, 1], // Franklin D. Roosevelt
  ];
  for (const [s, off, dir] of metro) {
    const pos = place(s, off, 3.6);
    if (!pos) continue;
    const e = createGuimardEntrance(m, balMat, signMat);
    e.position.set(pos[0], 0, pos[1]);
    e.rotation.y = ARC_DE_TRIOMPHE.yaw + (dir > 0 ? 0 : Math.PI);
    castReceive(e);
    g.add(e);
    opts.physics.addStaticBox(pos[0], 0.6, pos[1], 1.45, 0.6, 3.2, 0.5, 0.05, e.rotation.y);
  }

  // Colonnes Morris
  [[250, -24], [600, 25], [720, -25], [930, 24], [330, 28], [1120, -24]].forEach(([s, off], i) => {
    const pos = place(s, off, 1.1);
    if (!pos) return;
    const col = createMorrisColumn(m, new THREE.MeshStandardMaterial({ map: createMorrisPosterTexture(i), roughness: 0.72 }));
    col.position.set(pos[0], 0, pos[1]);
    col.rotation.y = hash(i * 5) * Math.PI * 2;
    castReceive(col);
    g.add(col);
    opts.physics.addStaticCylinder(pos[0], 1.8, pos[1], 1.8, 0.8);
  });

  // Fontaines Wallace
  [[205, 24], [540, -24], [800, 25], [1000, -25]].forEach(([s, off]) => {
    const pos = place(s, off, 0.8);
    if (!pos) return;
    const f = createWallaceFountain(m);
    f.position.set(pos[0], 0, pos[1]);
    castReceive(f);
    g.add(f);
    opts.physics.addStaticCylinder(pos[0], 1.4, pos[1], 1.4, 0.6);
  });

  // kiosques à journaux
  const kioskPoster = new THREE.MeshStandardMaterial({ map: createMorrisPosterTexture(3), roughness: 0.7 });
  [[390, -25], [660, 26], [870, -25]].forEach(([s, off]) => {
    const pos = place(s, off, 1.8);
    if (!pos) return;
    const k = createKiosk(m, kioskPoster);
    k.position.set(pos[0], 0, pos[1]);
    k.rotation.y = ARC_DE_TRIOMPHE.yaw + (off > 0 ? Math.PI : 0) + Math.PI / 2;
    castReceive(k);
    g.add(k);
    opts.physics.addStaticBox(pos[0], 1.2, pos[1], 1.35, 1.2, 0.9, 0.5, 0.05, k.rotation.y);
  });
  return g;
}

/* ================================================================ 3. Grand Palais & Petit Palais glass roofs */

export interface GlassRoofSpec {
  x: number;
  z: number;
  /** base height of the glass (top of the stone walls) */
  y: number;
  /** nave length (along `yaw`) and span */
  len: number;
  span: number;
  yaw: number;
  /** central dome radius (0 = none) */
  dome: number;
  domeX?: number;
}

/** Barrel-vaulted iron-and-glass nave with an optional glass dome (Grand Palais 1900) */
function buildGlassRoof(m: ParisMaterials, s: GlassRoofSpec, animated: Set<THREE.Object3D>): THREE.Group {
  const g = new THREE.Group();
  g.position.set(s.x, s.y, s.z);
  g.rotation.y = s.yaw;
  const r = s.span / 2;
  // nave vault: half cylinder along local X
  const vault = new THREE.Mesh(new THREE.CylinderGeometry(r, r, s.len, 28, 1, true, 0, Math.PI), m.glass);
  vault.rotation.z = Math.PI / 2;
  vault.renderOrder = 2;
  g.add(vault);
  animated.add(vault);
  // iron ribs
  const ribGeo = new THREE.TorusGeometry(r, 0.32, 4, 24, Math.PI);
  const n = Math.max(4, Math.round(s.len / 6));
  for (let i = 0; i <= n; i++) {
    const rib = new THREE.Mesh(ribGeo, m.steelGreen);
    rib.rotation.y = Math.PI / 2;
    rib.position.x = -s.len / 2 + (i / n) * s.len;
    g.add(rib);
  }
  for (let k = 1; k < 6; k++) {
    const a = (k / 6) * Math.PI;
    const purlin = new THREE.Mesh(new THREE.BoxGeometry(s.len, 0.25, 0.25), m.steelGreen);
    purlin.position.set(0, Math.sin(a) * r, Math.cos(a) * r);
    g.add(purlin);
  }
  if (s.dome > 0) {
    const dx = s.domeX ?? 0;
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(s.dome, s.dome, 4, 24, 1, true), m.glass);
    drum.position.set(dx, r * 0.55 + 2, 0);
    g.add(drum);
    animated.add(drum);
    const domeGeo = new THREE.SphereGeometry(s.dome, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    const dome = new THREE.Mesh(domeGeo, m.glass);
    dome.scale.y = 1.25;
    dome.position.set(dx, r * 0.55 + 4, 0);
    dome.renderOrder = 2;
    g.add(dome);
    animated.add(dome);
    for (let i = 0; i < 16; i++) {
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 10; k++) {
        const t = (k / 10) * (Math.PI / 2);
        const a = (i / 16) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * Math.cos(t) * s.dome, Math.sin(t) * s.dome * 1.25, Math.sin(a) * Math.cos(t) * s.dome));
      }
      const rib = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.16, 4, false), m.steelGreen);
      rib.position.set(dx, r * 0.55 + 4, 0);
      g.add(rib);
    }
    // the flag-staff lantern on top
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.6, 3, 12), m.steelGreen);
    lantern.position.set(dx, r * 0.55 + 4 + s.dome * 1.25 + 1.2, 0);
    g.add(lantern);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 8, 6), m.steelGreen);
    pole.position.set(dx, r * 0.55 + 4 + s.dome * 1.25 + 6, 0);
    g.add(pole);
  }
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  return g;
}

/* ================================================================ 4. Skyline: Eiffel Tower, Sacré-Cœur, Grande Arche */

function buildSkyline(): { group: THREE.Group; onCamera: (cam: THREE.Vector3) => void } {
  const group = new THREE.Group();
  group.name = 'ParisSkyline';
  const haze = (c: string) => new THREE.MeshBasicMaterial({ color: c, fog: false, transparent: true, opacity: 0.92, depthWrite: false });

  // Eiffel Tower (330 m): lattice legs, the arches, the three platforms and the antenna
  const eiffel = new THREE.Group();
  const iron = haze('#5a4438');
  const ironLight = haze('#8a6c58');
  const leg = (x0: number, z0: number, y0: number, x1: number, z1: number, y1: number, w0: number, w1: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    const geo = new THREE.CylinderGeometry(w1, w0, len, 4, 1);
    geo.rotateY(Math.PI / 4);
    const mesh = new THREE.Mesh(geo, iron);
    mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0).normalize());
    eiffel.add(mesh);
  };
  // the four splayed legs up to the first platform, then the tapering shaft reads as one silhouette
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    leg(sx * 60, sz * 60, 0, sx * 30, sz * 30, 60, 12, 8.5);
    leg(sx * 30, sz * 30, 60, sx * 19, sz * 19, 116, 8, 6);
  }
  const frustum = (r0: number, r1: number, y0: number, y1: number) => {
    const geo = new THREE.CylinderGeometry(r1, r0, y1 - y0, 4, 1);
    geo.rotateY(Math.PI / 4);
    const mesh = new THREE.Mesh(geo, iron);
    mesh.position.y = (y0 + y1) / 2;
    eiffel.add(mesh);
  };
  frustum(25, 12, 116, 190);
  frustum(12, 4.5, 190, 276);
  // decorative arches between the legs
  for (let i = 0; i < 4; i++) {
    const arch = new THREE.Mesh(new THREE.TorusGeometry(38, 1.6, 4, 20, Math.PI), ironLight);
    arch.rotation.y = (i * Math.PI) / 2;
    const a = (i * Math.PI) / 2;
    arch.position.set(Math.sin(a) * 44, 18, Math.cos(a) * 44);
    arch.scale.y = 0.62;
    eiffel.add(arch);
  }
  const p1 = new THREE.Mesh(new THREE.BoxGeometry(70, 7, 70), ironLight);
  p1.position.y = 60;
  eiffel.add(p1);
  const p2 = new THREE.Mesh(new THREE.BoxGeometry(40, 5, 40), ironLight);
  p2.position.y = 117;
  eiffel.add(p2);
  const p3 = new THREE.Mesh(new THREE.BoxGeometry(11, 8, 11), ironLight);
  p3.position.y = 278;
  eiffel.add(p3);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 2, 46, 6), iron);
  mast.position.y = 305;
  eiffel.add(mast);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(2.6, 8, 6), new THREE.MeshBasicMaterial({ color: '#fff2c4', fog: false, toneMapped: false }));
  beacon.position.y = 287;
  eiffel.add(beacon);
  // golden sparkle lights along the legs
  const sparkle = new THREE.MeshBasicMaterial({ color: '#ffd27a', fog: false, toneMapped: false, transparent: true, opacity: 0.85, depthWrite: false });
  for (let i = 0; i < 40; i++) {
    const t = i / 40;
    const y = t * 270;
    const w = y < 57 ? 60 - (y / 57) * 34 : y < 116 ? 26 - ((y - 57) / 59) * 12 : 14 - ((y - 116) / 160) * 11;
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
      const sp = new THREE.Mesh(new THREE.SphereGeometry(1.1, 4, 3), sparkle);
      sp.position.set(sx * w, y, sz * w);
      eiffel.add(sp);
    }
  }
  group.add(eiffel);

  // Sacré-Cœur: white travertine domes on Montmartre (with the hill under it)
  const sc = new THREE.Group();
  const white = haze('#efe9e4');
  const hill = new THREE.Mesh(new THREE.SphereGeometry(160, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), haze('#7e7480'));
  hill.scale.set(1.6, 0.42, 1.2);
  sc.add(hill);
  const nave = new THREE.Mesh(new THREE.BoxGeometry(80, 40, 40), white);
  nave.position.y = 67 + 20;
  sc.add(nave);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(18, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), white);
  dome.scale.y = 1.6;
  dome.position.y = 67 + 52;
  sc.add(dome);
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 14, 16), white);
  drum.position.y = 67 + 46;
  sc.add(drum);
  const bell = new THREE.Mesh(new THREE.BoxGeometry(10, 84, 10), white);
  bell.position.set(-34, 67 + 42, 0);
  sc.add(bell);
  for (const sx of [-1, 1]) {
    const small = new THREE.Mesh(new THREE.SphereGeometry(8, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), white);
    small.scale.y = 1.6;
    small.position.set(sx * 26, 67 + 42, 14);
    sc.add(small);
  }
  group.add(sc);

  // La Grande Arche de la Défense at the end of the historic axis, with towers around it
  const def = new THREE.Group();
  const archMat = haze('#d8dde2');
  for (const [w, h, d, x, y] of [
    [110, 12, 112, 0, 104],
    [110, 10, 112, 0, 5],
    [12, 110, 112, -49, 55],
    [12, 110, 112, 49, 55],
  ] as const) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), archMat);
    b.position.set(x, y, 0);
    def.add(b);
  }
  const towerMat = haze('#8d9aaa');
  const towerMat2 = haze('#6e7c8f');
  // the business district spreads out on both sides behind the Arche (local -Z = away from Paris)
  for (let i = 0; i < 12; i++) {
    const h = 110 + hash(i * 13) * 140;
    const side = i % 2 ? 1 : -1;
    const t = new THREE.Mesh(new THREE.BoxGeometry(30 + hash(i) * 22, h, 30 + hash(i * 5) * 14), i % 3 ? towerMat : towerMat2);
    t.position.set(side * (95 + Math.floor(i / 2) * 58 + hash(i * 7) * 20), h / 2, -60 - hash(i * 3) * 260);
    t.rotation.y = (hash(i * 11) - 0.5) * 0.6;
    def.add(t);
  }
  group.add(def);

  for (const o of [eiffel, sc, def]) {
    o.traverse((c) => {
      if (c instanceof THREE.Mesh) {
        c.frustumCulled = false;
        c.renderOrder = -1;
        c.castShadow = false;
        c.receiveShadow = false;
      }
    });
  }
  // the Grande Arche faces down the axis towards the Arc
  def.rotation.y = ARC_DE_TRIOMPHE.yaw;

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
      place(eiffel, EIFFEL.x, EIFFEL.z, 2.0, cam);
      place(sc, SACRE_COEUR.x, SACRE_COEUR.z, 1.6, cam);
      place(def, GRANDE_ARCHE.x, GRANDE_ARCHE.z, 1.5, cam);
    },
  };
}

/* ================================================================ main entry */

/** Grand Palais: the 200 m iron-and-glass nave with its dome over the crossing (OSM 56185523, outside the playable box) */
export const GRAND_PALAIS = { id: 56185523, x: 1262, z: 849, wallTop: 20 };
const PARIS_GLASS_ROOFS: GlassRoofSpec[] = [
  { x: GRAND_PALAIS.x, z: GRAND_PALAIS.z, y: GRAND_PALAIS.wallTop, len: 196, span: 46, yaw: -1.5, dome: 17 },
];

export function buildParisLandmarks(opts: MunichLandmarksOptions): MunichLandmarksResult {
  const group = new THREE.Group();
  group.name = 'ParisBespokeLandmarks';
  const m = createParisMaterials(createMaterials());
  const anim: AnimatedWater = { plumes: [], veils: [], rings: [], scrollTextures: [], particles: [] };
  const animated = new Set<THREE.Object3D>();

  group.add(buildArcDeTriomphe(m, opts.physics));
  group.add(buildArcTerrace(m, opts.physics));
  group.add(buildParisStreetFurniture(m, opts));
  for (const r of PARIS_GLASS_ROOFS) group.add(buildGlassRoof(m, r, animated));

  const skyline = buildSkyline();
  group.add(skyline.group);
  animated.add(skyline.group);
  skyline.group.traverse((o) => animated.add(o));

  const A = ARC_DE_TRIOMPHE;
  const landmarks = [
    { n: 'Arc de Triomphe de l’Étoile', x: A.x, z: A.z },
    { n: 'Place Charles-de-Gaulle · Étoile', ...champs(70, 0) },
    { n: 'Avenue des Champs-Élysées', ...champs(330, 0) },
    { n: 'George V', ...champs(470, 0) },
    { n: 'Avenue Montaigne · Triangle d’Or', ...champs(1000, 40) },
    { n: 'Rond-Point des Champs-Élysées', ...champs(1180, 0) },
    { n: 'Grand Palais', x: GRAND_PALAIS.x, z: GRAND_PALAIS.z },
  ];
  const keepClearZones: Array<{ x: number; z: number; r: number }> = [{ x: A.x, z: A.z, r: 42 }];
  // the run's lead-in across the place and through the grand vault
  for (let s = -30; s <= 130; s += 12) keepClearZones.push({ ...champs(s, 0), r: 9 });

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
