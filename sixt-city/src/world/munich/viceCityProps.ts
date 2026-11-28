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
export const PALM_TIP_LOCAL = new THREE.Vector3(0.92, 8.35, 0);

export function createPalmTrunkGeometry(): THREE.BufferGeometry {
  const height = 8.4;
  // Lean 5-sided curved trunk (~30 tris)
  const geo = new THREE.CylinderGeometry(0.18, 0.38, height, 5, 3, true);
  geo.translate(0, height * 0.5, 0);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, y / height));
    pos.setX(i, pos.getX(i) + Math.pow(t, 1.8) * 0.92);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Full, chunky 8-frond arched palm crown with deep 3D V-folded blades (~96 tris total — fast & lush!).
 */
export function createPalmCrownGeometry(): THREE.BufferGeometry {
  const frondCount = 8;
  const segs = 3;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  for (let f = 0; f < frondCount; f++) {
    const angle = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.18;
    const tierLift = f % 2 === 0 ? 0.72 : 1.32;
    const frondLen = f % 2 === 0 ? 4.2 : 3.5;

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const perpX = -sinA;
    const perpZ = cosA;

    for (let s = 0; s <= segs; s++) {
      const t = Math.max(0, Math.min(1, s / segs));
      const r = t * frondLen;
      const y = Math.sin(t * Math.PI * 0.76) * tierLift - Math.pow(t, 2.05) * 1.65;
      // Wide lush frond + deep V-fold so blades look thick & volumetric even from the side
      const halfWidth = Math.sin(t * Math.PI) * 0.98 + 0.14;
      const drop = halfWidth * 0.48;

      const cx = cosA * r;
      const cz = sinA * r;

      positions.push(cx - perpX * halfWidth, y - drop, cz - perpZ * halfWidth);
      positions.push(cx, y + 0.16, cz);
      positions.push(cx + perpX * halfWidth, y - drop, cz + perpZ * halfWidth);

      normals.push(-perpX * 0.4, 0.92, -perpZ * 0.4);
      normals.push(0, 1, 0);
      normals.push(perpX * 0.4, 0.92, perpZ * 0.4);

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

/** Plain, zero-overhead palm frond material (no custom per-vertex shader) */
export function createPalmFrondMaterial(_windUniform: { value: number }): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.72,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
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
  onCarriageway: (x: number, z: number) => boolean,
  extraBoulevards: Iterable<string> = []
): Array<[number, number]> {
  const boulevards = new Set([...PALM_BOULEVARDS, ...extraBoulevards]);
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
    if (r.c !== 2 || r.w < 8.5) continue;
    const isStar = Boolean(r.n && boulevards.has(r.n));
    if (!isStar) continue;
    const spacing = 24;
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

let sharedArchBannerTex: THREE.CanvasTexture | null = null;
/** Welcome banner text of a city's arches: chunky white block word + neon script (e.g. BERLIN / Spree City) */
export interface CityArchBanner {
  block: string;
  script: string;
  /** colour of the thin bands along the top and bottom edge */
  band?: string;
}

const cityBannerTex = new Map<string, THREE.CanvasTexture>();

function cityArchBannerTexture(b: CityArchBanner): THREE.CanvasTexture {
  const key = `${b.block}|${b.script}|${b.band ?? ''}`;
  const cached = cityBannerTex.get(key);
  if (cached) return cached;
  const blockSize = b.block.length > 7 ? Math.round(150 * (7 / b.block.length)) : 150;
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
    if (b.band) {
      ctx.fillStyle = b.band;
      ctx.fillRect(8, 8, 1008, 12);
      ctx.fillRect(8, 236, 1008, 12);
    }
    ctx.strokeStyle = '#2ef2ff';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 1008, 240);
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${blockSize}px Anton, Impact, "Arial Black", sans-serif`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 16;
    ctx.strokeStyle = '#09060e';
    ctx.strokeText(b.block, 36, 132);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(b.block, 36, 132);
    ctx.restore();
    drawWeissCityScript(ctx, b.script, 720, 126, b.script.length > 11 ? 120 : 150, true);
  };
  draw();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  refreshTextureOnFontReady(`400 150px ${VICE_SCRIPT_FAMILY}`, draw, tex);
  cityBannerTex.set(key, tex);
  return tex;
}

function archBannerTexture(): THREE.CanvasTexture {
  if (sharedArchBannerTex) return sharedArchBannerTex;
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
  sharedArchBannerTex = tex;
  return tex;
}

let sharedBavarianFlagTex: THREE.CanvasTexture | null = null;

/** High-contrast crisp Bavarian Rautenflagge texture (lightweight 256×160, no custom shader) */
export function getBavarianFlagTexture(): THREE.CanvasTexture {
  if (sharedBavarianFlagTex) return sharedBavarianFlagTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  drawBavarianLozenges(ctx, 0, 0, 256, 160, 32, 1);
  ctx.strokeStyle = 'rgba(0, 65, 130, 0.28)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 156);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  sharedBavarianFlagTex = t;
  return t;
}

let sharedFlagMat: THREE.MeshStandardMaterial | null = null;

/**
 * Cloth material for the Rautenflagge: the vertex shader ripples the flag in the wind, pinned
 * at the pole (local x = 0) and freest at the fly end. Same wave as the SIXT flags
 * (SixtPopup.waveFlags), so every flag in the city blows in one breeze. `windUniform.value`
 * is the elapsed time in seconds.
 */
function getSharedBavarianFlagMaterial(windUniform: { value: number }): THREE.MeshStandardMaterial {
  if (sharedFlagMat) return sharedFlagMat;
  const mat = new THREE.MeshStandardMaterial({
    map: getBavarianFlagTexture(),
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlagWind = windUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uFlagWind;')
      .replace(
        '#include <beginnormal_vertex>',
        `
        // each flag gets its own phase from where it stands
        float flagPhase = modelMatrix[3].x * 0.37 + modelMatrix[3].z * 0.23;
        float flagGust = 0.75 + 0.25 * sin(uFlagWind * 0.7 + flagPhase);
        float flagA1 = position.x * 4.2 - uFlagWind * 6.2 + flagPhase;
        float flagA2 = position.x * 9.0 - uFlagWind * 9.5 + position.y * 2.4 + flagPhase;
        float flagWave = 0.16 * sin(flagA1) + 0.07 * sin(flagA2);
        float flagZ = position.x * flagGust * flagWave;
        // slope of the cloth, so the folds catch the light
        float flagDzDx = flagGust * (flagWave + position.x * (0.672 * cos(flagA1) + 0.63 * cos(flagA2)));
        float flagDzDy = position.x * flagGust * 0.168 * cos(flagA2);
        vec3 objectNormal = normalize(vec3(-flagDzDx, -flagDzDy, 1.0));
        `
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += flagZ;');
  };
  mat.customProgramCacheKey = () => 'bavarian-flag-wind';
  sharedFlagMat = mat;
  return mat;
}

/** Bavarian lozenge flag hanging from its left edge (local x = 0), rippling in the wind */
export function createWavingBavarianFlag(
  width: number,
  height: number,
  windUniform: { value: number }
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, height, 16, 6);
  geo.translate(width * 0.5, 0, 0);
  // the shader moves the cloth out of its plane: keep it from being culled at the screen edge
  geo.computeBoundingSphere();
  geo.boundingSphere!.radius += width * 0.25;
  return new THREE.Mesh(geo, getSharedBavarianFlagMaterial(windUniform));
}

/** Simple flagpole + finial + crisp Bavarian Rautenflagge */
export function createBavarianFlagpole(
  poleHeight: number,
  flagW: number,
  flagH: number,
  windUniform: { value: number }
): THREE.Group {
  const g = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: '#eceef2', roughness: 0.4, metalness: 0.5 });
  const goldMat = new THREE.MeshStandardMaterial({ color: '#f4c542', roughness: 0.35, metalness: 0.7 });

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, poleHeight, 6), poleMat);
  pole.position.y = poleHeight * 0.5;
  g.add(pole);

  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 4), goldMat);
  finial.position.y = poleHeight + 0.08;
  g.add(finial);

  const flag = createWavingBavarianFlag(flagW, flagH, windUniform);
  flag.position.set(0.05, poleHeight - flagH * 0.5 - 0.15, 0);
  g.add(flag);

  return g;
}

/** Draws the Berlin coat-of-arms bear (rampant, facing left, red tongue & claws) centred at (cx, cy) */
export function drawBerlinBear(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  ctx.save();
  ctx.translate(cx, cy);
  const k = size / 100;
  ctx.scale(k, k);
  ctx.fillStyle = '#111111';
  ctx.beginPath();
  // body leaning into the rampant pose
  ctx.ellipse(4, 8, 22, 34, 0.18, 0, Math.PI * 2);
  ctx.fill();
  // head with snout towards the hoist (left)
  ctx.beginPath();
  ctx.ellipse(-12, -32, 15, 12, -0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-27, -28, 9, 6, -0.25, 0, Math.PI * 2);
  ctx.fill();
  // ears
  ctx.beginPath();
  ctx.arc(-6, -43, 5, 0, Math.PI * 2);
  ctx.fill();
  // raised fore paws
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(-6, -12);
  ctx.lineTo(-30, -6);
  ctx.moveTo(-4, 2);
  ctx.lineTo(-30, 12);
  // hind legs
  ctx.moveTo(10, 34);
  ctx.lineTo(-6, 50);
  ctx.moveTo(18, 30);
  ctx.lineTo(26, 50);
  // tail
  ctx.moveTo(24, 22);
  ctx.lineTo(34, 18);
  ctx.stroke();
  // red tongue & claws
  ctx.strokeStyle = '#e3001b';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-33, -25);
  ctx.lineTo(-40, -21);
  for (const [x, y] of [[-34, -6], [-34, 12], [-10, 52], [30, 52]] as const) {
    ctx.moveTo(x, y - 3);
    ctx.lineTo(x - 5, y);
    ctx.moveTo(x, y + 1);
    ctx.lineTo(x - 5, y + 4);
  }
  ctx.stroke();
  ctx.restore();
}

/** Berlin flag: red - white - red (1:3:1) with the black bear slightly towards the hoist */
export function drawBerlinFlag(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#e3001b';
  ctx.fillRect(0, 0, w, h / 5);
  ctx.fillRect(0, (4 * h) / 5, w, h / 5);
  drawBerlinBear(ctx, w * 0.46, h * 0.51, h * 0.51);
}

/** Draws a city flag onto a 256 x 160 canvas */
export type FlagDrawer = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

const cityFlagMats = new Map<FlagDrawer, THREE.MeshStandardMaterial>();

function cityFlagMaterial(draw: FlagDrawer, windUniform: { value: number }): THREE.MeshStandardMaterial {
  let mat = cityFlagMats.get(draw);
  if (mat) return mat;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  draw(c.getContext('2d')!, 256, 160);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  mat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.78, metalness: 0, side: THREE.DoubleSide });
  // same wind ripple as the Rautenflagge
  const wind = getSharedBavarianFlagMaterial(windUniform);
  mat.onBeforeCompile = wind.onBeforeCompile;
  mat.customProgramCacheKey = wind.customProgramCacheKey;
  cityFlagMats.set(draw, mat);
  return mat;
}

/** Flagpole with the Bavarian Rautenflagge (default, Munich) or a city's own flag */
export function createCityFlagpole(
  drawFlag: FlagDrawer | undefined,
  poleHeight: number,
  flagW: number,
  flagH: number,
  windUniform: { value: number }
): THREE.Group {
  const g = createBavarianFlagpole(poleHeight, flagW, flagH, windUniform);
  if (drawFlag) {
    const bavarian = getSharedBavarianFlagMaterial(windUniform);
    const own = cityFlagMaterial(drawFlag, windUniform);
    g.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material === bavarian) o.material = own;
    });
  }
  return g;
}

export interface ViceCityArchOptions {
  x: number;
  z: number;
  /** unit direction along the road */
  dx: number;
  dz: number;
  roadWidth: number;
  /** pylon-to-pylon distance; defaults to the road width plus pavement */
  span?: number;
  physics: PhysicsWorld;
  windUniform: { value: number };
  /** banner text (default: BLAU Weiß City) */
  banner?: CityArchBanner;
  /** pylon flags (default: Bavarian Rautenflagge) */
  drawFlag?: FlagDrawer;
  /** shared world-space Y rotation for flag fly direction so all station flags blow in one wind */
  windYaw?: number;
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

  const span = o.span ?? Math.max(15.5, o.roadWidth + 2.4);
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
    const pylonFlag = createCityFlagpole(o.drawFlag, 3.6, 2.7, 1.65, o.windUniform);
    pylonFlag.position.set(px, height + 1.5, 0);
    pylonFlag.rotation.y = o.windYaw !== undefined ? o.windYaw - yaw : -0.2;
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
  const bannerTex = o.banner ? cityArchBannerTexture(o.banner) : archBannerTexture();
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
 * Keeps the city streets clean and fast — iconic GTA atmosphere comes from the sunset sky,
 * palm boulevards, BLAU Weiß City bridge with Bavarian flags, and GTA-SIXT Hollywood horizon
 * without cluttering sidewalks with extra sign meshes or physics obstacles.
 */
export function buildViceCityProps(_o: ViceCityPropsOptions): {
  group: THREE.Group;
  update: (elapsedTime: number) => void;
} {
  const group = new THREE.Group();
  group.name = 'ViceCityProps';
  return { group, update: () => undefined };
}

/* ================================================================ GTA Horizon (Skyline + Realistic GTASIXT Hollywood Sign) */

export function createGtaSixtHollywoodSignTexture(): THREE.CanvasTexture {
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
