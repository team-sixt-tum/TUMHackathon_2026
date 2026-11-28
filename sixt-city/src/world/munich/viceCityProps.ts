import * as THREE from 'three';
import { PhysicsWorld } from '../../engine/PhysicsWorld';
import { buildChunkedInstances } from './chunkedInstances';
import { inBox } from './crop';
import { canvasTexture, hash } from './geometry';
import { Box, MunichRoad } from './types';

/* ================================================================ Palm Trees */

/**
 * Curved tropical palm trunk with natural bark ring ridges.
 * Base sits at (0, 0, 0); crown attaches at local (0.95, 8.6, 0).
 */
export const PALM_TIP_LOCAL = new THREE.Vector3(0.95, 8.55, 0);

export function createPalmTrunkGeometry(): THREE.BufferGeometry {
  const height = 8.6;
  const radialSegs = 7;
  const heightSegs = 11;
  const geo = new THREE.CylinderGeometry(0.15, 0.34, height, radialSegs, heightSegs, false);
  geo.translate(0, height * 0.5, 0);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    // Clamp t to [0, 1]: Float32 translate can leave bottom vertices at -1e-7, where Math.pow(t, 1.8) is NaN
    const t = Math.max(0, Math.min(1, y / height));
    const curveX = Math.pow(t, 1.8) * 0.95;
    const ring = 1.0 + Math.sin(t * Math.PI * 18) * 0.075;
    pos.setX(i, pos.getX(i) * ring + curveX);
    pos.setZ(i, pos.getZ(i) * ring);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Lush 12-frond arched tropical palm canopy with V-folded leaflet blades
 * and three nestled coconuts at the crown base.
 */
export function createPalmCrownGeometry(): THREE.BufferGeometry {
  const frondCount = 12;
  const segs = 6;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  for (let f = 0; f < frondCount; f++) {
    const angle = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.14;
    const tierLift = f % 2 === 0 ? 0.62 : 1.18;
    const frondLen = f % 2 === 0 ? 3.85 : 3.15;

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const perpX = -sinA;
    const perpZ = cosA;

    for (let s = 0; s <= segs; s++) {
      const t = Math.max(0, Math.min(1, s / segs));
      const r = t * frondLen;
      const y = Math.sin(t * Math.PI * 0.78) * tierLift - Math.pow(t, 2.15) * 1.62;
      const halfWidth = Math.sin(t * Math.PI) * 0.62 + 0.04;
      const vFold = -halfWidth * 0.28;

      const cx = cosA * r;
      const cz = sinA * r;

      positions.push(cx - perpX * halfWidth, y + vFold, cz - perpZ * halfWidth);
      positions.push(cx, y + 0.09, cz);
      positions.push(cx + perpX * halfWidth, y + vFold, cz + perpZ * halfWidth);

      normals.push(-perpX * 0.3, 0.95, -perpZ * 0.3);
      normals.push(0, 1, 0);
      normals.push(perpX * 0.3, 0.95, perpZ * 0.3);

      if (s < segs) {
        const row = vertexOffset + s * 3;
        const next = row + 3;
        indices.push(row, next, row + 1);
        indices.push(row + 1, next, next + 1);
        indices.push(row + 1, next + 1, row + 2);
        indices.push(row + 2, next + 1, next + 2);
      }
    }
    vertexOffset += (segs + 1) * 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Cluster of 3 coconuts tucked beneath the palm crown */
export function createCoconutClusterGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  const base = new THREE.IcosahedronGeometry(0.22, 0);
  const bPos = base.attributes.position as THREE.BufferAttribute;
  const bNor = base.attributes.normal as THREE.BufferAttribute;
  const bIdx = base.index;

  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.4;
    const ox = Math.cos(a) * 0.24;
    const oz = Math.sin(a) * 0.24;
    const oy = -0.22;
    for (let i = 0; i < bPos.count; i++) {
      positions.push(bPos.getX(i) + ox, bPos.getY(i) * 1.15 + oy, bPos.getZ(i) + oz);
      normals.push(bNor.getX(i), bNor.getY(i), bNor.getZ(i));
    }
    if (bIdx) {
      for (let i = 0; i < bIdx.count; i++) indices.push(bIdx.getX(i) + offset);
    } else {
      for (let i = 0; i < bPos.count; i++) indices.push(i + offset);
    }
    offset += bPos.count;
  }
  base.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createPalmFrondMaterial(windUniform: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.62,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float tipDist = length(position.xz);
         float phase = uWindTime * 1.55 + instanceMatrix[3].x * 0.11 + instanceMatrix[3].z * 0.09;
         float sway = sin(phase) * 0.11 * tipDist + cos(phase * 1.7 + position.x) * 0.045 * tipDist;
         transformed.y += sway * 0.42;
         transformed.x += sway * 0.62;
         transformed.z += sway * 0.35;`
      );
  };
  return mat;
}

const PALM_BOULEVARDS = new Set([
  'Ludwigstraße',
  'Leopoldstraße',
  'Odeonsplatz',
  'Brienner Straße',
  'Maximilianstraße',
  'Theatinerstraße',
  'Residenzstraße',
  'Prinzregentenstraße',
  'Karlsplatz',
  'Sonnenstraße',
  'Tal',
]);

/** Generates lush Ocean-Drive-style palm colonnade coordinates along major Munich boulevards */
export function collectBoulevardPalms(
  roads: MunichRoad[],
  play: Box,
  isFree: (x: number, z: number, r: number) => boolean,
  onCarriageway: (x: number, z: number) => boolean
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const CELL = 12;
  const placed = new Map<number, Array<[number, number]>>();
  const key = (cx: number, cz: number) => cx * 100003 + cz;
  const tooClose = (x: number, z: number, minD: number) => {
    const gx = Math.floor(x / CELL);
    const gz = Math.floor(z / CELL);
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iz = gz - 1; iz <= gz + 1; iz++) {
        for (const [px, pz] of placed.get(key(ix, iz)) ?? []) {
          if (Math.hypot(px - x, pz - z) < minD) return true;
        }
      }
    }
    return false;
  };
  const mark = (x: number, z: number) => {
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
    let b = placed.get(k);
    if (!b) placed.set(k, (b = []));
    b.push([x, z]);
  };

  for (const r of roads) {
    if (r.c !== 2 || r.w < 7.5) continue;
    const isStar = Boolean(r.n && PALM_BOULEVARDS.has(r.n));
    const spacing = isStar ? 17 : 28;
    const curbOff = r.w / 2 + 1.55;
    let acc = 0;
    let nextS = 9;
    for (let i = 0; i < r.p.length - 2; i += 2) {
      const x0 = r.p[i];
      const z0 = r.p[i + 1];
      const dx = r.p[i + 2] - x0;
      const dz = r.p[i + 3] - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const ux = dx / len;
      const uz = dz / len;
      const nx = -uz;
      const nz = ux;
      while (nextS <= acc + len) {
        const t = (nextS - acc) / len;
        const bx = x0 + dx * t;
        const bz = z0 + dz * t;
        for (const side of isStar ? [-1, 1] : [Math.floor(nextS / spacing) % 2 === 0 ? 1 : -1]) {
          const px = bx + nx * curbOff * side;
          const pz = bz + nz * curbOff * side;
          if (!inBox(px, pz, play, -6)) continue;
          if (onCarriageway(px, pz)) continue;
          if (!isFree(px, pz, 1.45)) continue;
          if (tooClose(px, pz, 11.5)) continue;
          mark(px, pz);
          pts.push([px, pz]);
        }
        nextS += spacing;
      }
      acc += len;
    }
  }
  return pts;
}

/* ================================================================ GTA Vice City Props */

const VICE_SCRIPT_FAMILY = `'Mr Dafoe', 'Brush Script MT', 'Snell Roundhand', cursive`;

/** Re-renders a canvas texture as soon as the Google Font finishes loading */
export function refreshTextureOnFontReady(fontSpec: string, redraw: () => void, tex: THREE.CanvasTexture): void {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  void document.fonts.load(fontSpec, 'Weiß City').then(() => {
    redraw();
    tex.needsUpdate = true;
  });
}

/**
 * Draws the authentic Bavarian blue-white elongated lozenge pattern ("Bayern-Rauten")
 * clipped cleanly inside the rectangle (x, y, w, h).
 * Uses true elongated diamond geometry (~1.65:1 ratio, ~30° diagonal tilt) and rich Bayern-Blau
 * so the diamonds stay unmistakable even under emissive bloom and at driving distance.
 */
export function drawBavarianLozenges(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  size = 34,
  alpha = 1
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.globalAlpha = alpha;

  // Pure crisp white background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, w, h);

  // Authentic Bavarian lozenge lattice: elongated diamonds tilted diagonally upward-right
  ctx.translate(x + w * 0.5, y + h * 0.5);
  ctx.rotate(-0.52); // ~30° classic Bavarian flag diagonal angle

  const rw = size * 1.48; // elongated lozenge length
  const rh = size * 0.86; // crisp acute diamond width
  const diag = Math.hypot(w, h) * 1.5;
  const cols = Math.ceil(diag / rw) + 2;
  const rows = Math.ceil(diag / rh) + 2;

  // Deep saturated Bayern-Blau so emissive bloom never washes it out to white.
  // Placing diamonds on the integer grid (c * rw, r * rh) leaves congruent white diamonds
  // in every staggered gap ((c + 0.5) * rw, (r + 0.5) * rh) — a true 50/50 Bavarian Rauten lattice!
  ctx.fillStyle = '#0072ce';
  for (let r = -rows; r <= rows; r++) {
    for (let c = -cols; c <= cols; c++) {
      const cx = c * rw;
      const cy = r * rh;
      ctx.beginPath();
      ctx.moveTo(cx, cy - rh * 0.5);
      ctx.lineTo(cx + rw * 0.5, cy);
      ctx.lineTo(cx, cy + rh * 0.5);
      ctx.lineTo(cx - rw * 0.5, cy);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * Draws "Weiß City" in a highly legible GTA Vice City 80s neon brush-script style:
 * dark backing outline for contrast, vibrant hot-pink neon glow, bright glossy white-pink fill
 * so every letter stays crisp at driving speed, plus the sweeping curved underline swoosh.
 */
export function drawWeissCityScript(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  fontSize: number,
  withSwoosh = true
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.065);
  ctx.font = `400 ${fontSize}px ${VICE_SCRIPT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const metrics = ctx.measureText(text);
  const sw = Math.max(metrics.width * 0.9, fontSize * 2.2);

  const traceSwoosh = () => {
    const sy = fontSize * 0.37;
    ctx.beginPath();
    ctx.moveTo(-sw * 0.46, sy + fontSize * 0.05);
    ctx.quadraticCurveTo(sw * 0.06, sy - fontSize * 0.06, sw * 0.50, sy + fontSize * 0.04);
  };

  // 1. Crisp dark outer backing so the neon script pops cleanly against any background
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = fontSize * 0.14;
  ctx.strokeStyle = '#09060e';
  ctx.lineWidth = Math.max(8, fontSize * 0.16);
  ctx.strokeText(text, 0, 0);
  if (withSwoosh) {
    traceSwoosh();
    ctx.stroke();
  }

  // 2. Glowing hot-pink Vice City neon outline
  ctx.shadowColor = '#ff2ea6';
  ctx.shadowBlur = fontSize * 0.22;
  ctx.strokeStyle = '#ff44ae';
  ctx.lineWidth = Math.max(5, fontSize * 0.09);
  ctx.strokeText(text, 0, 0);
  if (withSwoosh) {
    traceSwoosh();
    ctx.stroke();
  }

  // 3. Bright glossy white-pink inner fill for instant legibility from afar
  ctx.shadowBlur = 0;
  const fillGrad = ctx.createLinearGradient(0, -fontSize * 0.45, 0, fontSize * 0.42);
  fillGrad.addColorStop(0, '#ffffff');
  fillGrad.addColorStop(0.55, '#ffd4ef');
  fillGrad.addColorStop(1, '#ff78c8');
  ctx.fillStyle = fillGrad;
  ctx.fillText(text, 0, 0);
  if (withSwoosh) {
    ctx.strokeStyle = '#ffe0f4';
    ctx.lineWidth = Math.max(2.5, fontSize * 0.038);
    traceSwoosh();
    ctx.stroke();
  }

  ctx.restore();
}

function neonSignTexture(
  title: string,
  subtitle: string,
  accent: string,
  bg = '#130b24',
  useViceScript = false
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d')!;
  const s = 512;

  const draw = () => {
    const grad = ctx.createLinearGradient(0, 0, s, s);
    grad.addColorStop(0, bg);
    grad.addColorStop(1, '#26103d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);

    // Retro horizontal scanlines
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    for (let y = 0; y < s; y += 8) ctx.fillRect(0, y, s, 2);

    // Bavarian blue-white lozenge bands on all Blau Weiß City signs!
    const hasBlauWeiss = useViceScript || subtitle.toUpperCase().includes('BLAU WEISS');
    if (hasBlauWeiss) {
      drawBavarianLozenges(ctx, 38, 38, s - 76, 54, 30, 1);
      drawBavarianLozenges(ctx, 38, s - 92, s - 76, 54, 30, 1);
      // Subtle dark divider line under/over the bands so text stays super clean
      ctx.fillStyle = '#09060e';
      ctx.fillRect(38, 92, s - 76, 4);
      ctx.fillRect(38, s - 96, s - 76, 4);
    }

    // Glowing neon double border
    ctx.strokeStyle = accent;
    ctx.lineWidth = 14;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 22;
    ctx.strokeRect(22, 22, s - 44, s - 44);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.strokeRect(36, 36, s - 72, s - 72);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (useViceScript) {
      // Chunky white GTA block "BLAU" above neon pink script "Weiß City"
      ctx.shadowColor = '#2fd2ff';
      ctx.shadowBlur = 16;
      ctx.font = '900 68px Anton, Impact, "Arial Black", sans-serif';
      ctx.lineWidth = 11;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#09060e';
      ctx.strokeText('BLAU', s / 2, s * 0.29);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('BLAU', s / 2, s * 0.29);

      drawWeissCityScript(ctx, 'Weiß City', s / 2, s * 0.52, 102, true);
    } else {
      ctx.shadowColor = accent;
      ctx.shadowBlur = 28;
      ctx.fillStyle = '#ffffff';
      const fontSize = title.length > 10 ? 64 : 82;
      ctx.font = `900 italic ${fontSize}px Impact, "Arial Black", sans-serif`;
      ctx.fillText(title, s / 2, s * 0.43);
    }

    // Subtitle pill
    ctx.shadowColor = accent;
    ctx.shadowBlur = 14;
    ctx.fillStyle = accent;
    const subSize = subtitle.length > 24 ? 24 : 30;
    ctx.font = `800 ${subSize}px Inter, Arial, sans-serif`;
    ctx.fillText(subtitle, s / 2, hasBlauWeiss ? s * 0.77 : s * 0.72);
  };

  draw();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  if (useViceScript) refreshTextureOnFontReady(`400 108px ${VICE_SCRIPT_FAMILY}`, draw, tex);
  return tex;
}

function archBannerTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const draw = () => {
    const g = ctx.createLinearGradient(0, 0, 1024, 256);
    g.addColorStop(0, '#09142e');
    g.addColorStop(0.55, '#160d34');
    g.addColorStop(1, '#2b0c3e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1024, 256);

    // Clean glowing cyan border frame (full area dedicated to giant BLAU Weiß City lettering)
    ctx.strokeStyle = '#2ef2ff';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 1008, 240);

    // Giant bold white GTA block "BLAU" centered vertically on the left
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '900 164px Anton, Impact, "Arial Black", sans-serif';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 16;
    ctx.strokeStyle = '#09060e';
    ctx.strokeText('BLAU', 42, 132);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('BLAU', 42, 132);
    ctx.restore();

    // Giant glowing pink-white neon script "Weiß City" centered across the full banner height
    drawWeissCityScript(ctx, 'Weiß City', 666, 126, 182, true);
  };

  draw();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  refreshTextureOnFontReady(`400 182px ${VICE_SCRIPT_FAMILY}`, draw, tex);
  return tex;
}

let sharedBavarianFlagTex: THREE.CanvasTexture | null = null;

/** High-contrast crisp Bavarian Rautenflagge texture (non-emissive so bloom never washes out the blue) */
export function getBavarianFlagTexture(): THREE.CanvasTexture {
  if (sharedBavarianFlagTex) return sharedBavarianFlagTex;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 320;
  const ctx = c.getContext('2d')!;
  drawBavarianLozenges(ctx, 0, 0, 512, 320, 62, 1);

  // Subtle woven-fabric border & soft shading so the flag looks like real cloth
  ctx.strokeStyle = 'rgba(0, 65, 130, 0.28)';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 506, 314);
  const sheen = ctx.createLinearGradient(0, 0, 512, 0);
  sheen.addColorStop(0, 'rgba(0,0,0,0.14)');
  sheen.addColorStop(0.12, 'rgba(255,255,255,0.06)');
  sheen.addColorStop(0.5, 'rgba(0,0,0,0.02)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.08)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 512, 320);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  sharedBavarianFlagTex = t;
  return t;
}

/**
 * Builds a wind-animated 3D waving Bavarian lozenge flag (hoist edge sits at local x = 0,
 * flag flies out along +X, centered vertically around y = 0).
 */
export function createWavingBavarianFlag(
  width: number,
  height: number,
  windUniform: { value: number },
  phaseOffset = 0
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, height, 14, 4);
  // Shift so x = 0 is the flagpole attachment edge and x = +width is the flying tip
  geo.translate(width * 0.5, 0, 0);

  const mat = new THREE.MeshStandardMaterial({
    map: getBavarianFlagTexture(),
    roughness: 0.72,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniform;
    shader.uniforms.uPhase = { value: phaseOffset };
    shader.uniforms.uWidth = { value: width };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;\nuniform float uPhase;\nuniform float uWidth;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float u = clamp(position.x / uWidth, 0.0, 1.0);
         float wave = sin(u * 6.5 - uWindTime * 4.2 + uPhase) * 0.14 * u
                    + sin(u * 12.0 - uWindTime * 6.8 + position.y * 1.4 + uPhase) * 0.045 * u * u;
         transformed.z += wave;
         transformed.y += sin(u * 4.2 - uWindTime * 2.8 + uPhase) * 0.05 * u;`
      );
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Complete flagpole + golden finial + waving Bavarian Rautenflagge */
export function createBavarianFlagpole(
  poleHeight: number,
  flagW: number,
  flagH: number,
  windUniform: { value: number },
  phaseOffset = 0
): THREE.Group {
  const g = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: '#eceef2', roughness: 0.35, metalness: 0.65 });
  const goldMat = new THREE.MeshStandardMaterial({ color: '#f4c542', roughness: 0.28, metalness: 0.85 });

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, poleHeight, 8), poleMat);
  pole.position.y = poleHeight * 0.5;
  pole.castShadow = true;
  g.add(pole);

  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), goldMat);
  finial.position.y = poleHeight + 0.08;
  g.add(finial);

  const flag = createWavingBavarianFlag(flagW, flagH, windUniform, phaseOffset);
  flag.position.set(0.05, poleHeight - flagH * 0.5 - 0.15, 0);
  g.add(flag);

  return g;
}

export interface ViceCityArchOptions {
  x: number;
  z: number;
  /** unit direction along the road */
  dx: number;
  dz: number;
  roadWidth: number;
  physics: PhysicsWorld;
  windUniform: { value: number };
}

/**
 * Iconic Miami Beach / GTA Vice City glowing Art Deco archway spanning Ludwigstraße
 * just north of the SIXT station, framing the drive toward Siegestor.
 */
export function buildViceWelcomeArch(o: ViceCityArchOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = 'ViceWelcomeArch';
  g.position.set(o.x, 0, o.z);
  const yaw = Math.atan2(o.dx, o.dz);
  g.rotation.y = yaw;

  const span = Math.max(15.5, o.roadWidth + 2.4);
  const height = 9.2;
  const halfSpan = span * 0.5;

  const decoWhite = new THREE.MeshStandardMaterial({ color: '#e6e0e6', roughness: 0.65, metalness: 0.05 });
  const darkHousing = new THREE.MeshStandardMaterial({ color: '#170f28', roughness: 0.55, metalness: 0.35 });
  const neonPink = new THREE.MeshStandardMaterial({
    color: '#ff48b0',
    emissive: '#ff2f9f',
    emissiveIntensity: 0.85,
    roughness: 0.35,
  });
  const neonCyan = new THREE.MeshStandardMaterial({
    color: '#2ef2ff',
    emissive: '#18d8f0',
    emissiveIntensity: 0.85,
    roughness: 0.35,
  });
  const neonOrange = new THREE.MeshStandardMaterial({
    color: '#ff6a00',
    emissive: '#ff5f00',
    emissiveIntensity: 0.85,
    roughness: 0.35,
  });

  // Local +X rotated by yaw = atan2(dx, dz) maps to world (dz, -dx)
  const rx = o.dz;
  const rz = -o.dx;

  for (const sx of [-1, 1]) {
    const px = sx * halfSpan;
    // Stepped Art Deco fluted pylon
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.4, 1.9), decoWhite);
    base.position.set(px, 0.7, 0);
    base.castShadow = true;
    g.add(base);

    const pylon = new THREE.Mesh(new THREE.BoxGeometry(1.3, height, 1.45), decoWhite);
    pylon.position.set(px, height * 0.5, 0);
    pylon.castShadow = true;
    g.add(pylon);

    const finial = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.6, 0.8), decoWhite);
    finial.position.set(px, height + 0.8, 0);
    g.add(finial);

    // Clean waving 3D Bavarian Rautenflagge atop each outer bridge pylon (blowing in the same breeze)
    const pylonFlag = createBavarianFlagpole(3.6, 2.7, 1.65, o.windUniform, sx > 0 ? 0.4 : 1.9);
    pylonFlag.position.set(px, height + 1.5, 0);
    pylonFlag.rotation.y = -0.2;
    g.add(pylonFlag);

    // Vertical neon accent tubes on inner & outer faces
    const tubeIn = new THREE.Mesh(new THREE.BoxGeometry(0.18, height - 1.0, 1.56), neonCyan);
    tubeIn.position.set(px - sx * 0.58, height * 0.5, 0);
    g.add(tubeIn);

    const tubeOut = new THREE.Mesh(new THREE.BoxGeometry(0.18, height - 0.8, 1.56), neonPink);
    tubeOut.position.set(px + sx * 0.58, height * 0.5, 0);
    g.add(tubeOut);

    // Collider only on the sidewalk pylons (completely clear of the roadway)
    const wx = o.x + rx * px;
    const wz = o.z + rz * px;
    o.physics.addStaticBox(wx, height * 0.5, wz, 0.85, height * 0.5, 0.95, 0.5, 0.05, yaw);
  }

  // Overhead illuminated Art Deco beam (clearance > 7.6 m!)
  const beamY = height - 0.55;
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 2.2, 2.0, 1.15), darkHousing);
  beam.position.set(0, beamY, 0);
  beam.castShadow = true;
  g.add(beam);

  // Triple neon contour rails (SIXT orange top, cyan bottom, hot-pink crown)
  const topRail = new THREE.Mesh(new THREE.BoxGeometry(span + 2.5, 0.22, 1.32), neonOrange);
  topRail.position.set(0, beamY + 1.08, 0);
  g.add(topRail);

  const botRail = new THREE.Mesh(new THREE.BoxGeometry(span + 2.0, 0.2, 1.3), neonCyan);
  botRail.position.set(0, beamY - 1.06, 0);
  g.add(botRail);

  const crown = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.9, 0.9), darkHousing);
  crown.position.set(0, beamY + 1.55, 0);
  g.add(crown);
  const crownNeon = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.18, 1.02), neonPink);
  crownNeon.position.set(0, beamY + 2.02, 0);
  g.add(crownNeon);

  // Double-sided crisp marquee banner kept strictly below bloom threshold so text stays razor-sharp
  const bannerTex = archBannerTexture();
  const bannerMat = new THREE.MeshBasicMaterial({
    map: bannerTex,
    color: new THREE.Color('#c8cad2'),
  });
  const board = new THREE.Mesh(new THREE.BoxGeometry(Math.min(13.6, span - 1.6), 1.75, 1.24), [
    darkHousing,
    darkHousing,
    darkHousing,
    darkHousing,
    bannerMat,
    bannerMat,
  ]);
  board.position.set(0, beamY, 0);
  g.add(board);

  return g;
}

export interface ViceCityPropsOptions {
  roads: MunichRoad[];
  play: Box;
  physics: PhysicsWorld;
  windUniform: { value: number };
  isFree: (x: number, z: number, r: number) => boolean;
  onCarriageway: (x: number, z: number) => boolean;
  keepClear?: { x: number; z: number; r: number } | null;
  keepClearZones?: Array<{ x: number; z: number; r: number }>;
}

/**
 * Adds GTA Vice City personality to the city:
 * - Glowing neon hotel/club totems & satirical GTA billboards along main boulevards
 * - Tropical pink flamingos around fountains and plazas
 * - Animated pulsing neon accents
 */
export function buildViceCityProps(o: ViceCityPropsOptions): {
  group: THREE.Group;
  update: (elapsedTime: number) => void;
} {
  const group = new THREE.Group();
  group.name = 'ViceCityProps';
  const pulseMats: Array<{ mat: THREE.MeshStandardMaterial; base: number; speed: number; phase: number }> = [];

  const clear = (x: number, z: number, pad = 0) => {
    if (o.keepClear && Math.hypot(x - o.keepClear.x, z - o.keepClear.z) <= o.keepClear.r + pad) return false;
    if (o.keepClearZones) {
      for (const zc of o.keepClearZones) {
        if (Math.hypot(x - zc.x, z - zc.z) <= zc.r + pad) return false;
      }
    }
    return true;
  };

  // 1. Glowing Blau Weiß City Neon Totems & Billboards along Ludwigstraße & major boulevards
  const SIGN_SPECS: Array<{ title: string; sub: string; accent: string; script?: boolean }> = [
    { title: 'BLAU WEISS', sub: 'OPEN 24/7 • VIP CLUB', accent: '#ff48b0', script: true },
    { title: 'SIXT PALACE', sub: 'RENT THE DREAM • BLAU WEISS CITY', accent: '#ff6a00' },
    { title: 'OCEAN LOUNGE', sub: 'SUNSET COCKTAILS & BEATS', accent: '#2ef2ff' },
    { title: 'ISAR BEACH', sub: 'SIXT FM 88.3 LIVE', accent: '#c85cff' },
    { title: 'NEON DRIVE', sub: 'TURBO UPGRADES AHEAD', accent: '#2ef2ff' },
    { title: 'FLAMINGO', sub: 'BOUTIQUE HOTEL & ROOFTOP', accent: '#ff4da6' },
    { title: 'STARFISH', sub: 'GRAND CASINO & CLUB', accent: '#ffbe2e' },
    { title: 'BLAU WEISS', sub: 'STEAL THE DEAL, NOT THE CAR', accent: '#ff5f00', script: true },
  ];

  const poleMat = new THREE.MeshStandardMaterial({ color: '#1b1629', roughness: 0.4, metalness: 0.72 });
  const signPlaced: Array<[number, number]> = [];
  let specIdx = 0;

  for (const r of o.roads) {
    if (r.c !== 2 || r.w < 10) continue;
    const isStar = Boolean(r.n && PALM_BOULEVARDS.has(r.n));
    if (!isStar) continue;
    let acc = 0;
    let nextS = 28;
    for (let i = 0; i < r.p.length - 2; i += 2) {
      const x0 = r.p[i];
      const z0 = r.p[i + 1];
      const dx = r.p[i + 2] - x0;
      const dz = r.p[i + 3] - z0;
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const ux = dx / len;
      const uz = dz / len;
      const nx = -uz;
      const nz = ux;
      while (nextS <= acc + len) {
        const t = (nextS - acc) / len;
        const side = specIdx % 2 === 0 ? 1 : -1;
        const px = x0 + dx * t + nx * (r.w / 2 + 2.3) * side;
        const pz = z0 + dz * t + nz * (r.w / 2 + 2.3) * side;
        if (
          inBox(px, pz, o.play, -15) &&
          clear(px, pz, 2.5) &&
          !o.onCarriageway(px, pz) &&
          o.isFree(px, pz, 1.8) &&
          !signPlaced.some(([sx, sz]) => Math.hypot(sx - px, sz - pz) < 52)
        ) {
          signPlaced.push([px, pz]);
          const spec = SIGN_SPECS[specIdx % SIGN_SPECS.length];
          const tex = neonSignTexture(spec.title, spec.sub, spec.accent, '#130b24', Boolean(spec.script));
          const faceMat = new THREE.MeshBasicMaterial({
            map: tex,
            color: new THREE.Color('#c8cad2'),
          });
          const neonEdgeMat = new THREE.MeshStandardMaterial({
            color: spec.accent,
            emissive: spec.accent,
            emissiveIntensity: 0.9,
            roughness: 0.3,
          });
          pulseMats.push({ mat: neonEdgeMat, base: 0.9, speed: 2.2 + (specIdx % 3) * 0.7, phase: specIdx * 1.3 });

          const totem = new THREE.Group();
          totem.position.set(px, 0, pz);
          // Angled slightly toward oncoming traffic so drivers can read it easily
          totem.rotation.y = Math.atan2(ux, uz) + side * 0.28;

          const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 4.6, 8), poleMat);
          mast.position.y = 2.3;
          mast.castShadow = true;
          totem.add(mast);

          const board = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.2, 0.26), [
            poleMat,
            poleMat,
            poleMat,
            poleMat,
            faceMat,
            faceMat,
          ]);
          board.position.y = 5.3;
          board.castShadow = true;
          totem.add(board);

          const topBar = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.12, 0.34), neonEdgeMat);
          topBar.position.y = 6.45;
          totem.add(topBar);

          const botBar = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.12, 0.34), neonEdgeMat);
          botBar.position.y = 4.15;
          totem.add(botBar);

          group.add(totem);
          o.physics.addStaticCylinder(px, 1.6, pz, 1.6, 0.22);
          specIdx++;
        }
        nextS += 68;
      }
      acc += len;
    }
  }

  // 2. Tropical Pink Flamingos around plazas, LMU fountains, Hofgarten & Odeonsplatz!
  const flamingoSpots: Array<[number, number]> = [
    // Near LMU fountains (Geschwister-Scholl-Platz & Professor-Huber-Platz)
    [9, -1066], [24, -1068], [13, -1084], [61, -1052], [75, -1065], [64, -1068],
    // Hofgarten & Dianatempel lawns
    [-44, -206], [-64, -224], [-48, -228], [-62, -205], [-30, -214], [-78, -216],
    // Odeonsplatz / Finanzgarten
    [-108, -390], [-118, -400], [-215, -284], [-232, -298],
    // Near SIXT station sidewalk edges (decorative!)
    [-116, -504], [-118, -536],
  ];

  const validFlamingos = flamingoSpots.filter(
    ([x, z]) => inBox(x, z, o.play) && !o.onCarriageway(x, z) && o.isFree(x, z, 0.8)
  );
  if (validFlamingos.length) {
    const legGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.72, 5);
    legGeo.translate(0, 0.36, 0);
    const bodyGeo = new THREE.SphereGeometry(0.24, 8, 6);
    bodyGeo.scale(0.85, 0.72, 1.35);
    bodyGeo.translate(0, 0.84, 0);
    const neckGeo = new THREE.CylinderGeometry(0.045, 0.065, 0.56, 6);
    neckGeo.rotateX(0.22);
    neckGeo.translate(0, 1.15, 0.26);
    const headGeo = new THREE.SphereGeometry(0.105, 7, 6);
    headGeo.translate(0, 1.42, 0.34);

    const legMat = new THREE.MeshStandardMaterial({ color: '#ff8fb8', roughness: 0.6 });
    const pinkMat = new THREE.MeshStandardMaterial({
      color: '#ff4ca6',
      emissive: '#ff2a8a',
      emissiveIntensity: 0.22,
      roughness: 0.45,
    });

    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const v = new THREE.Vector3();
    const instances = validFlamingos.map(([x, z], idx) => {
      const yaw = hash(idx * 37 + 11) * Math.PI * 2;
      const sc = 0.95 + hash(idx * 71 + 3) * 0.35;
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
      const m = new THREE.Matrix4().compose(v.set(x, 0, z), q, s.setScalar(sc));
      return { matrices: [m, m, m, m] };
    });

    group.add(
      buildChunkedInstances(
        [
          { geometry: legGeo, material: legMat, castShadow: true, useInstanceColor: false },
          { geometry: bodyGeo, material: pinkMat, castShadow: true, useInstanceColor: false },
          { geometry: neckGeo, material: pinkMat, castShadow: true, useInstanceColor: false },
          { geometry: headGeo, material: pinkMat, castShadow: true, useInstanceColor: false },
        ],
        instances,
        240
      )
    );
  }

  const update = (elapsedTime: number) => {
    for (const p of pulseMats) {
      p.mat.emissiveIntensity = p.base + Math.sin(elapsedTime * p.speed + p.phase) * 0.42;
    }
  };

  return { group, update };
}

/* ================================================================ GTA Horizon (Skyline + Realistic GTASIXT Hollywood Sign) */

function createGtaSixtHollywoodSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1536;
  c.height = 384;
  const ctx = c.getContext('2d')!;

  const draw = () => {
    ctx.clearRect(0, 0, c.width, c.height);

    const letters = ['G', 'T', 'A', '-', 'S', 'I', 'X', 'T'];
    // Subtle uneven hillside elevations & slight natural tilts per letter (real Mount Lee / Vinewood feel)
    const yOffsets = [22, 10, 0, -4, -6, -4, 6, 18];
    const tilts = [-0.032, -0.015, 0.012, 0.0, -0.008, 0.018, -0.02, 0.028];
    const startX = 166;
    const stepX = 172;
    const baseY = 178;
    const letterH = 174;
    const groundY = 368;

    // 1. Back steel truss scaffolding, crossbeams & diagonal X-braces anchoring every letter into the hill
    ctx.lineCap = 'square';
    for (let i = 0; i < letters.length; i++) {
      const ch = letters[i];
      const lx = startX + i * stepX;
      const ly = baseY + yOffsets[i];
      const isDash = ch === '-';
      const topY = isDash ? ly - 8 : ly - letterH * 0.44;
      const botY = isDash ? ly + 18 : ly + letterH * 0.44;
      const halfW = ch === 'I' ? 24 : isDash ? 28 : 50;

      // Shadowed steel back struts + angled rear support poles
      ctx.strokeStyle = 'rgba(46, 36, 62, 0.85)';
      ctx.lineWidth = 6;
      for (const sx of isDash ? [-halfW * 0.65, halfW * 0.65] : [-halfW * 0.72, 0, halfW * 0.72]) {
        ctx.beginPath();
        ctx.moveTo(lx + sx, topY + (isDash ? 0 : 12));
        ctx.lineTo(lx + sx, groundY);
        ctx.stroke();
      }

      // Lighter sunlit front steel truss legs
      ctx.strokeStyle = 'rgba(182, 166, 186, 0.72)';
      ctx.lineWidth = 3.2;
      for (const sx of [-halfW * 0.72, halfW * 0.72]) {
        ctx.beginPath();
        ctx.moveTo(lx + sx - 2, botY - 8);
        ctx.lineTo(lx + sx - 2, groundY);
        ctx.stroke();
      }

      // Horizontal girder rungs & diagonal X-bracing below each letter
      ctx.strokeStyle = 'rgba(72, 58, 88, 0.78)';
      ctx.lineWidth = 3;
      const tiers = 3;
      const spanH = (groundY - botY) / tiers;
      for (let t = 0; t < tiers; t++) {
        const y0 = botY + t * spanH;
        const y1 = y0 + spanH;
        ctx.beginPath();
        ctx.moveTo(lx - halfW * 0.75, y0);
        ctx.lineTo(lx + halfW * 0.75, y0);
        ctx.moveTo(lx - halfW * 0.72, y0);
        ctx.lineTo(lx + halfW * 0.72, y1);
        ctx.moveTo(lx + halfW * 0.72, y0);
        ctx.lineTo(lx - halfW * 0.72, y1);
        ctx.stroke();
      }
    }

    // 2. Physical 3D sheet-metal letters catching warm golden sunset light (no fake neon sticker glow!)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontSpec = '700 208px Oswald, Anton, "Arial Narrow", Impact, sans-serif';
    ctx.font = fontSpec;

    for (let i = 0; i < letters.length; i++) {
      const ch = letters[i];
      const lx = startX + i * stepX;
      const ly = baseY + yOffsets[i];

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(tilts[i]);
      ctx.scale(0.94, 1.06); // Classic tall Hollywood Sign letter proportions

      // 3D steel side-edge extrusion depth (dark cool shadow to the east/right, away from west sunset)
      ctx.fillStyle = '#3c304a';
      for (let d = 7; d >= 1; d--) {
        ctx.fillText(ch, d * 1.15, d * 0.75);
      }

      // Crisp dark structural edge rim
      ctx.lineWidth = 4;
      ctx.lineJoin = 'miter';
      ctx.strokeStyle = '#4e415e';
      ctx.strokeText(ch, 0, 0);

      // Sun-bleached painted white sheet-metal face tinted naturally by the golden-pink sunset
      const faceGrad = ctx.createLinearGradient(-50, -95, 50, 95);
      faceGrad.addColorStop(0, '#fff4e6'); // Warm sunlit top-left
      faceGrad.addColorStop(0.55, '#ede2de'); // Sun-bleached matte white
      faceGrad.addColorStop(1, '#c8b8c6'); // Subtle twilight shadow toward base
      ctx.fillStyle = faceGrad;
      ctx.fillText(ch, 0, 0);

      // Subtle vertical sheet-metal panel seams clipped inside the letter
      ctx.globalCompositeOperation = 'source-atop';
      ctx.strokeStyle = 'rgba(70, 56, 84, 0.16)';
      ctx.lineWidth = 2;
      for (let px = -70; px <= 70; px += 18) {
        ctx.beginPath();
        ctx.moveTo(px, -110);
        ctx.lineTo(px, 110);
        ctx.stroke();
      }
      // Subtle horizontal weathering seam across the middle
      ctx.beginPath();
      ctx.moveTo(-80, 0);
      ctx.lineTo(80, 0);
      ctx.stroke();

      ctx.restore();
    }
  };

  draw();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  refreshTextureOnFontReady('700 208px Oswald', draw, t);
  return t;
}

/**
 * Replaces the snowy Bavarian Alps with an iconic GTA sunset horizon:
 * - Purple-pink coastal hills wrapping the distance
 * - Distant Vice City / Los Santos skyscraper silhouettes with glowing cyan/magenta/gold penthouse crowns
 * - A giant illuminated "SIXTWOOD" Vinewood-style hillside sign visible on the northern ridge!
 */
export function buildGtaHorizon(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'GtaViceHorizon';
  const R = 365;

  // 1. Coastal mountain/hill ridge silhouette wrapping 360° in sunset haze, with a Mount-Lee-style peak under GTASIXT
  const signAngle = -Math.PI * 0.5 + 0.28;
  const seg = 180;
  const pos: number[] = [];
  const col: number[] = [];
  const cBase = new THREE.Color('#3b204d');
  const cRidge = new THREE.Color('#8e4e7c');
  const hAt = (i: number) => {
    const a = (i / seg) * Math.PI * 2;
    let dSign = ((a - signAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    const mountLee = 16 * Math.exp(-(dSign * dSign) / 0.055);
    const ridge =
      14 +
      mountLee +
      12 * Math.abs(Math.sin(a * 3.0 + 0.6)) +
      7.5 * Math.abs(Math.sin(a * 7.0 + 1.9)) +
      4.0 * Math.sin(a * 13.0) ** 2;
    return ridge;
  };
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const x0 = Math.cos(a0) * R;
    const z0 = Math.sin(a0) * R;
    const x1 = Math.cos(a1) * R;
    const z1 = Math.sin(a1) * R;
    const h0 = hAt(i);
    const h1 = hAt(i + 1);
    const y0 = -10;
    pos.push(x0, y0, z0, x1, y0, z1, x1, h1, z1, x0, y0, z0, x1, h1, z1, x0, h0, z0);
    const c0 = cBase.clone().lerp(cRidge, Math.min(1, h0 / 38));
    const c1 = cBase.clone().lerp(cRidge, Math.min(1, h1 / 38));
    for (const c of [cBase, cBase, c1, cBase, c1, c0]) col.push(c.r, c.g, c.b);
  }
  const hillGeo = new THREE.BufferGeometry();
  hillGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hillGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const hills = new THREE.Mesh(
    hillGeo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      fog: false,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    })
  );
  hills.frustumCulled = false;
  hills.renderOrder = -2;
  group.add(hills);

  // 2. Distant Vice City / Los Santos neon skyline silhouettes around the horizon
  const towerGeo = new THREE.BoxGeometry(1, 1, 1);
  const towerMat = new THREE.MeshBasicMaterial({
    color: '#2e1346',
    fog: false,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  });
  const crownGeo = new THREE.BoxGeometry(1.06, 0.04, 1.06);
  const crownMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    fog: false,
    toneMapped: false,
    depthWrite: false,
  });

  const towerSpecs: Array<{ a: number; w: number; h: number; neon: string }> = [];
  const neonPalette = ['#ff48b0', '#2ef2ff', '#ff7b29', '#c76dff', '#ffd166'];
  // Clusters of skyscrapers on the east, west, and south horizons (leaving north clear for SIXTWOOD!)
  const clusterAngles = [0.15, 0.85, 1.55, 2.35, 3.05, 5.75];
  let idx = 0;
  for (const baseA of clusterAngles) {
    for (let k = -3; k <= 3; k++) {
      const a = baseA + k * 0.042 + (hash(idx * 17 + 5) - 0.5) * 0.015;
      const w = 10 + hash(idx * 23 + 9) * 14;
      const h = 24 + (1 - Math.abs(k) / 4.2) * 34 + hash(idx * 31 + 2) * 18;
      towerSpecs.push({ a, w, h, neon: neonPalette[idx % neonPalette.length] });
      idx++;
    }
  }

  const towersInst = new THREE.InstancedMesh(towerGeo, towerMat, towerSpecs.length);
  const crownsInst = new THREE.InstancedMesh(crownGeo, crownMat, towerSpecs.length);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  const skyR = R - 18;
  towerSpecs.forEach((t, i) => {
    const x = Math.cos(t.a) * skyR;
    const z = Math.sin(t.a) * skyR;
    dummy.position.set(x, t.h * 0.5 - 6, z);
    dummy.rotation.set(0, -t.a, 0);
    dummy.scale.set(t.w, t.h, t.w * 0.8);
    dummy.updateMatrix();
    towersInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(x, t.h - 7.5, z);
    dummy.scale.set(t.w, t.h, t.w * 0.8);
    dummy.updateMatrix();
    crownsInst.setMatrixAt(i, dummy.matrix);
    cTmp.set(t.neon).multiplyScalar(1.4);
    crownsInst.setColorAt(i, cTmp);
  });
  towersInst.instanceMatrix.needsUpdate = true;
  crownsInst.instanceMatrix.needsUpdate = true;
  if (crownsInst.instanceColor) crownsInst.instanceColor.needsUpdate = true;
  towersInst.frustumCulled = false;
  crownsInst.frustumCulled = false;
  towersInst.renderOrder = -1;
  crownsInst.renderOrder = -1;
  group.add(towersInst, crownsInst);

  // 3. Realistic Vinewood / Hollywood hilltop "GTASIXT" sign planted directly onto the Mount-Lee ridge crest
  const signTex = createGtaSixtHollywoodSignTexture();
  const signMat = new THREE.MeshBasicMaterial({
    map: signTex,
    transparent: true,
    opacity: 0.94,
    fog: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(132, 33), signMat);
  const signR = R - 10;
  // Grounded right onto the Mount-Lee ridge crest so the steel scaffolding legs sit inside the hill
  signMesh.position.set(Math.cos(signAngle) * signR, 35.5, Math.sin(signAngle) * signR);
  signMesh.lookAt(0, 35.5, 0);
  signMesh.frustumCulled = false;
  signMesh.renderOrder = -1;
  group.add(signMesh);

  return group;
}
