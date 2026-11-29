import * as THREE from 'three';
import { drawSixtLogo, SIXT_LOGO_ASPECT, sixtLogoColorsOn } from '../branding/logos';

/**
 * White ribbed SIXT crew socks (two orange stripes, SIXT logo on the outside of the ankle), worn
 * under the jeans. The jeans are cropped above the ankle so the socks peek out between the hem and
 * the shoes.
 *
 * The sock is not a separate prop: it is the lower part of the trouser-leg mesh itself, drawn a
 * second time with the same skeleton and skin weights, pulled in towards the shin so it is as slim
 * as a leg, and textured as a sock. It therefore bends at the ankle and moves exactly like the leg.
 * The jeans pass simply stops at the hem.
 */

/** Heights as fractions of the shin length above the ankle joint */
const SOCK_BOTTOM = 0.1; // inside the shoe
const SOCK_TOP = 0.66; // hidden under the jeans
const HEM = 0.47; // where the jeans end
/** How slim the sock is compared with the trouser leg: calf (at the hem) -> ankle (at the shoe) */
const FIT_CALF = 0.74;
const FIT_ANKLE = 0.6;
const TROUSERS = /jeans|pants|trouser/i;
const SIXT_ORANGE = '#ff5f00';

export interface SockStyle {
  /** knit colour */
  color: string;
  /** the two stripes below the hem */
  accent: string;
  /** wordmark on the outside of the ankle */
  print: string;
}

const DEFAULT_SOCK_STYLE: SockStyle = { color: '#f6f6f3', accent: SIXT_ORANGE, print: 'SIXT' };
const textureCache = new Map<string, THREE.CanvasTexture>();
/** One uniform for every sock material (player and his seated copies): swapping its value re-dresses all */
const sockMapUniform: { value: THREE.Texture | null } = { value: null };

function luminance(hex: string): number {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function getSockTexture(style: SockStyle): THREE.CanvasTexture {
  const key = `${style.color}|${style.accent}|${style.print}`;
  const cached = textureCache.get(key);
  if (cached) return cached;
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const dark = luminance(style.color) < 0.2;
  const ink = dark ? '#f4f4f2' : '#0b0b0b';

  // Knitted base with vertical ribbing (stronger on the cuff / shaft, like the real sock)
  ctx.fillStyle = style.color;
  ctx.fillRect(0, 0, w, h);
  const ribs = 56;
  for (let i = 0; i < ribs; i++) {
    const x = (i / ribs) * w;
    ctx.fillStyle = dark ? 'rgba(0, 0, 0, 0.3)' : 'rgba(0, 0, 0, 0.075)';
    ctx.fillRect(x, 0, 5, h);
    ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(255, 255, 255, 0.5)';
    ctx.fillRect(x + 9, 0, 5, h);
  }

  // Two stripes just below the trouser hem (canvas y = 0 is the top of the sock; the part
  // above ~0.34 is hidden under the jeans, the part below ~0.8 is inside the shoe)
  ctx.fillStyle = style.accent;
  ctx.fillRect(0, h * 0.375, w, h * 0.06);
  ctx.fillRect(0, h * 0.47, w, h * 0.06);

  const drawLogo = (cx: number, cy: number, size: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ink;
    if (style.print === 'SIXT') {
      // the official logo, in the colours it takes on this knit
      const colors = sixtLogoColorsOn(style.color);
      const width = size * 2.5;
      drawSixtLogo(ctx, -width / 2, -width / SIXT_LOGO_ASPECT / 2, width, colors.wordmark, colors.swoosh);
    } else {
      ctx.font = `800 ${size * 0.62}px "Helvetica Neue", Arial, sans-serif`;
      ctx.fillText(style.print, 0, 0);
    }
    ctx.restore();
  };
  drawLogo(w * 0.5, h * 0.68, 78);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  textureCache.set(key, tex);
  return tex;
}

/** Re-knits the socks of every character wearing them (merch store) */
export function setSockStyle(style: SockStyle): void {
  sockMapUniform.value = getSockTexture(style);
}

function isTrousers(mesh: THREE.Mesh): boolean {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return TROUSERS.test(mesh.name) || TROUSERS.test(mesh.parent?.name ?? '') || mats.some((m) => TROUSERS.test(m.name));
}

function findBone(model: THREE.Object3D, pattern: RegExp): THREE.Bone | null {
  let found: THREE.Bone | null = null;
  model.traverse((obj) => {
    if (!found && (obj as THREE.Bone).isBone && pattern.test(obj.name)) found = obj as THREE.Bone;
  });
  return found;
}

interface Shin {
  ankle: THREE.Vector3;
  knee: THREE.Vector3;
  /** +1 / -1: world x direction pointing away from the other leg */
  outward: number;
}

/** Jeans pass: nothing below the hem */
function makeCroppedTrouserMaterial(source: THREE.Material, hemY: number): THREE.Material {
  const mat = source.clone();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHemY = { value: hemY };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float restHeight;\nvarying float vRestHeight;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRestHeight = restHeight;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRestHeight;\nuniform float uHemY;')
      .replace('#include <map_fragment>', '#include <map_fragment>\nif (vRestHeight < uHemY) discard;');
  };
  mat.customProgramCacheKey = () => 'sixt-cropped-trousers';
  return mat;
}

/** Sock pass: the same mesh pulled in to leg width, only between the shoe and just above the hem */
function makeSockMaterial(yBottom: number, yTop: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    // Slightly off-white: pure white blows out in the bloom pass and washes the logo away
    color: '#d9d9d6',
    roughness: 0.92,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  mat.name = 'SixtSockMaterial';
  mat.onBeforeCompile = (shader) => {
    sockMapUniform.value ??= getSockTexture(DEFAULT_SOCK_STYLE);
    shader.uniforms.uSockMap = sockMapUniform;
    shader.uniforms.uSockBottom = { value: yBottom };
    shader.uniforms.uSockTop = { value: yTop };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float restHeight;
attribute vec3 sockShrink;
attribute vec2 sockDir;
varying float vRestHeight;
varying vec2 vSockDir;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
transformed += sockShrink;
vRestHeight = restHeight;
vSockDir = sockDir;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vRestHeight;
varying vec2 vSockDir;
uniform sampler2D uSockMap;
uniform float uSockBottom;
uniform float uSockTop;`
      )
      .replace(
        '#include <map_fragment>',
        `if (vRestHeight < uSockBottom || vRestHeight > uSockTop) discard;
{
  // Wrap the sock texture around the leg; logo (u = 0.5) on the outside, seam on the inside.
  // Derivatives come from whichever unwrapping is continuous here, so the seam stays invisible.
  float sockU = atan(vSockDir.y, vSockDir.x) / 6.28318530718 + 0.5;
  float sockV = (vRestHeight - uSockBottom) / (uSockTop - uSockBottom);
  vec2 uvA = vec2(sockU, sockV);
  vec2 uvB = vec2(fract(sockU + 0.5), sockV);
  vec2 gx = abs(dFdx(uvA.x)) < abs(dFdx(uvB.x)) ? dFdx(uvA) : dFdx(uvB);
  vec2 gy = abs(dFdy(uvA.x)) < abs(dFdy(uvB.x)) ? dFdy(uvA) : dFdy(uvB);
  diffuseColor *= textureGrad(uSockMap, uvA, gx, gy);
}`
      );
  };
  mat.customProgramCacheKey = () => 'sixt-sock';
  return mat;
}

/**
 * Per-vertex data for both passes, taken from the rest pose: the height above ground, the offset
 * that pulls a trouser vertex in towards its shin, and its direction around the shin (for the
 * texture wrap).
 */
function addSockAttributes(mesh: THREE.SkinnedMesh, shins: Shin[], kneeY: number): void {
  const geometry = mesh.geometry;
  const pos = geometry.getAttribute('position');
  mesh.skeleton.update();
  // The offset is added before skinning, so it has to be expressed in the pre-skinning space of
  // each vertex: measure how that space maps to the rest-pose world (finite differences) and invert.
  const toLocal = new THREE.Matrix3();
  const base = new THREE.Vector3();
  const probe = new THREE.Vector3();
  const cols = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const EPS = 0.01;
  const restWorld = (i: number, dx: number, dy: number, dz: number, out: THREE.Vector3) => {
    out.fromBufferAttribute(pos as THREE.BufferAttribute, i);
    out.x += dx;
    out.y += dy;
    out.z += dz;
    return mesh.applyBoneTransform(i, out).applyMatrix4(mesh.matrixWorld);
  };
  const rest = new Float32Array(pos.count);
  const shrink = new Float32Array(pos.count * 3);
  const dir = new Float32Array(pos.count * 2);
  const v = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const delta = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
    rest[i] = v.y;
    if (v.y > kneeY) continue;

    // Nearest shin axis at this height decides which leg the vertex belongs to
    let best: Shin | null = null;
    let bestDist = Infinity;
    let bx = 0;
    let bz = 0;
    for (const shin of shins) {
      const t = (v.y - shin.ankle.y) / (shin.knee.y - shin.ankle.y);
      axis.lerpVectors(shin.ankle, shin.knee, t);
      const d = Math.hypot(v.x - axis.x, v.z - axis.z);
      if (d < bestDist) {
        bestDist = d;
        best = shin;
        bx = v.x - axis.x;
        bz = v.z - axis.z;
      }
    }
    if (!best) continue;

    const shinLen = best.knee.y - best.ankle.y;
    const yBottom = best.ankle.y + shinLen * SOCK_BOTTOM;
    const yHem = best.ankle.y + shinLen * HEM;
    const fit = THREE.MathUtils.lerp(
      FIT_ANKLE,
      FIT_CALF,
      THREE.MathUtils.clamp((v.y - yBottom) / (yHem - yBottom), 0, 1)
    );
    restWorld(i, 0, 0, 0, base);
    cols[0].copy(restWorld(i, EPS, 0, 0, probe)).sub(base).divideScalar(EPS);
    cols[1].copy(restWorld(i, 0, EPS, 0, probe)).sub(base).divideScalar(EPS);
    cols[2].copy(restWorld(i, 0, 0, EPS, probe)).sub(base).divideScalar(EPS);
    toLocal
      .set(cols[0].x, cols[1].x, cols[2].x, cols[0].y, cols[1].y, cols[2].y, cols[0].z, cols[1].z, cols[2].z)
      .invert();
    delta.set(-bx * (1 - fit), 0, -bz * (1 - fit)).applyMatrix3(toLocal);
    shrink[i * 3] = delta.x;
    shrink[i * 3 + 1] = delta.y;
    shrink[i * 3 + 2] = delta.z;
    dir[i * 2] = bx * best.outward;
    dir[i * 2 + 1] = -bz * best.outward;
  }

  geometry.setAttribute('restHeight', new THREE.BufferAttribute(rest, 1));
  geometry.setAttribute('sockShrink', new THREE.BufferAttribute(shrink, 3));
  geometry.setAttribute('sockDir', new THREE.BufferAttribute(dir, 2));
}

/** Crops the jeans and puts SIXT socks on a rigged Mixamo character that is still in its rest pose. */
export function attachSixtSocks(model: THREE.Object3D): void {
  model.updateMatrixWorld(true);
  const shins: Shin[] = [];
  for (const side of ['Left', 'Right'] as const) {
    const legBone = findBone(model, new RegExp(`${side}Leg(_\\d+)?$`));
    const footBone = findBone(model, new RegExp(`${side}Foot(_\\d+)?$`));
    if (!legBone || !footBone) continue;
    const knee = legBone.getWorldPosition(new THREE.Vector3());
    const ankle = footBone.getWorldPosition(new THREE.Vector3());
    if (knee.y - ankle.y > 0.05) shins.push({ ankle, knee, outward: 1 });
  }
  if (shins.length < 2) return;
  shins[0].outward = Math.sign(shins[0].knee.x - shins[1].knee.x) || 1;
  shins[1].outward = -shins[0].outward;

  const at = (f: number) => Math.min(...shins.map((s) => s.ankle.y + (s.knee.y - s.ankle.y) * f));
  const kneeY = Math.max(...shins.map((s) => s.knee.y));
  const sockMaterial = makeSockMaterial(at(SOCK_BOTTOM), at(SOCK_TOP));

  const trousers: THREE.SkinnedMesh[] = [];
  model.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && isTrousers(obj)) trousers.push(obj);
  });
  for (const mesh of trousers) {
    addSockAttributes(mesh, shins, kneeY);
    const hemY = at(HEM);
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map((m) => makeCroppedTrouserMaterial(m, hemY))
      : makeCroppedTrouserMaterial(mesh.material, hemY);

    const sock = new THREE.SkinnedMesh(mesh.geometry, sockMaterial);
    sock.name = 'SixtSocks';
    sock.position.copy(mesh.position);
    sock.quaternion.copy(mesh.quaternion);
    sock.scale.copy(mesh.scale);
    sock.castShadow = false; // the jeans mesh already casts the leg shadow
    sock.receiveShadow = true;
    sock.frustumCulled = false;
    mesh.parent?.add(sock);
    sock.updateMatrixWorld(true);
    sock.bind(mesh.skeleton, mesh.bindMatrix);
  }
}

/** Blocky sock for the procedural placeholder character (bottom of the shin, above the shoe). */
export function buildProceduralSock(): THREE.Group {
  const group = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: '#f6f6f3', roughness: 0.92 });
  const orange = new THREE.MeshStandardMaterial({ color: SIXT_ORANGE, roughness: 0.8 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 0.15), white);
  body.castShadow = true;
  group.add(body);
  for (const y of [0.045, 0.085]) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.144, 0.022, 0.154), orange);
    stripe.position.y = y;
    group.add(stripe);
  }
  return group;
}
