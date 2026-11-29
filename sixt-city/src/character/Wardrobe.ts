import * as THREE from 'three';
import { drawHackatumLogo, drawSixtLogo, loadHackatumLogo, SIXT_LOGO_ASPECT, sixtLogoColorsOn } from '../branding/logos';
import { findMerch, MerchItem, Outfit } from '../wardrobe/wardrobeCatalog';
import { setSockStyle } from './SixtSocks';

/**
 * Merch the player character can wear: cap, hoodie, sunglasses, neck chain and coloured socks.
 *
 * Everything is fitted to the rigged model itself. The head, eyes and torso are measured once in
 * the rest pose; rigid pieces (cap, shades, chain, hood) are then built to those measurements and
 * hung on the head / chest bones, so they follow every animation. The hoodie is the character's
 * own jacket and shirt re-dyed in the shader (the fabric folds of the original texture are kept as
 * shading), with the print projected onto chest and back in rest-pose space so it bends with the body.
 */

const baseName = (n: string) => n.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');

function meshLabel(mesh: THREE.Mesh): string {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return `${mesh.name} ${mesh.parent?.name ?? ''} ${mats.map((m) => m.name).join(' ')}`;
}

const IS_HAIR = /hair/i;
const IS_HEAD = /Modelhead|(^|\s)Head_/;
const IS_EYES = /Modeleyes|(^|\s)Eye_/;
const IS_JACKET = /Modeltop1|Jacket/i;
const IS_SHIRT = /Modeltop2|(^|\s)cloth/i;

/** Rest-pose positions of every vertex of a skinned mesh, in the frame of the model root's parent */
function restPositions(mesh: THREE.SkinnedMesh): Float32Array {
  const pos = mesh.geometry.getAttribute('position');
  const out = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  mesh.skeleton.update();
  for (let i = 0; i < pos.count; i++) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }
  return out;
}

function luminance(hex: string): number {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/**
 * Fabric colour as it should be given to a lit material: the sunset light and the bloom pass
 * wash pale colours out to white, so they go in darker and a touch more saturated.
 */
function fabricColor(hex: string): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return c.setHSL(hsl.h, Math.min(1, hsl.s * 1.12), hsl.l * 0.7);
}

// --- prints -------------------------------------------------------------------------------------

interface LogoPrint {
  texture: THREE.CanvasTexture;
  /** width / height */
  aspect: number;
}

const printCache = new Map<string, LogoPrint>();

/**
 * The brand's real logo, transparent around it: the SIXT logo in the colours it takes on cloth
 * of colour `cloth`, or the square hackaTUM artwork.
 */
function getLogoPrint(print: string, cloth: string): LogoPrint {
  const sixt = print === 'SIXT';
  const key = sixt ? `SIXT|${cloth}` : print;
  const cached = printCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  let aspect = 1;
  if (sixt) {
    canvas.width = 1024;
    canvas.height = Math.round(1024 / SIXT_LOGO_ASPECT);
    aspect = canvas.width / canvas.height;
    const colors = sixtLogoColorsOn(cloth);
    drawSixtLogo(ctx, 0, 0, canvas.width, colors.wordmark, colors.swoosh);
  } else {
    canvas.width = 512;
    canvas.height = 512;
    drawHackatumLogo(ctx, null, 0, 0, 512);
    loadHackatumLogo()
      .then((img) => {
        ctx.clearRect(0, 0, 512, 512);
        drawHackatumLogo(ctx, img, 0, 0, 512);
        texture.needsUpdate = true;
      })
      .catch(() => {
        /* the drawn stand-in stays */
      });
  }
  const logo = { texture, aspect };
  printCache.set(key, logo);
  return logo;
}

// --- hoodie (shared by the player and his seated copies) ------------------------------------------

const hoodieUniforms = {
  uTint: { value: new THREE.Color('#8fd0f5') },
  uPrintMap: { value: null as THREE.Texture | null },
  /** min x, min y, width, height in rest-pose metres */
  uChestRect: { value: new THREE.Vector4() },
  uBackRect: { value: new THREE.Vector4() },
  uMidZ: { value: 0 },
};
const hoodieMaterials = new WeakMap<THREE.Material, THREE.Material>();

/** Mean linear luminance of a texture, to tell fabric folds (darker / lighter than average) apart */
function meanLuma(map: THREE.Texture | null): number {
  try {
    const image = map?.image as CanvasImageSource | undefined;
    if (!image) return 0.2;
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum +=
        0.2126 * Math.pow(data[i] / 255, 2.2) +
        0.7152 * Math.pow(data[i + 1] / 255, 2.2) +
        0.0722 * Math.pow(data[i + 2] / 255, 2.2);
    }
    return Math.max(0.02, sum / (data.length / 4));
  } catch {
    return 0.2;
  }
}

function getHoodieMaterial(source: THREE.Material, shade: number): THREE.Material {
  const cached = hoodieMaterials.get(source);
  if (cached) return cached;
  const mat = source.clone() as THREE.MeshStandardMaterial;
  mat.name = 'MerchHoodie';
  mat.color.set('#ffffff');
  mat.roughness = 0.94;
  mat.metalness = 0;
  mat.roughnessMap = null;
  mat.metalnessMap = null;
  const mean = meanLuma((source as THREE.MeshStandardMaterial).map ?? null);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, hoodieUniforms, {
      uShade: { value: shade },
      uMeanLuma: { value: mean },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 restPos;\nvarying vec3 vRestPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRestPos = restPos;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vRestPos;
uniform vec3 uTint;
uniform sampler2D uPrintMap;
uniform vec4 uChestRect;
uniform vec4 uBackRect;
uniform float uMidZ;
uniform float uShade;
uniform float uMeanLuma;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  // keep the folds and seams of the original garment as light / dark, drop its colour
  float luma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  float fold = clamp(0.9 + 0.4 * (luma / uMeanLuma - 1.0), 0.62, 1.08);
  // the old garment's own logo is black / white on a coloured cloth: unsaturated texels are
  // print, not shading, and must not show through the new colour
  float hi = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
  float lo = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
  fold = mix(0.9, fold, smoothstep(0.25, 0.5, (hi - lo) / max(hi, 0.001)));
  fold = mix(0.9, fold, smoothstep(0.2, 0.42, luma / uMeanLuma));
  vec3 fabric = uTint * fold * uShade;
  bool front = vRestPos.z > uMidZ;
  vec4 rect = front ? uChestRect : uBackRect;
  vec2 puv = (vRestPos.xy - rect.xy) / rect.zw;
  if (!front) puv.x = 1.0 - puv.x;
  if (puv.x > 0.0 && puv.x < 1.0 && puv.y > 0.0 && puv.y < 1.0) {
    vec4 ink = texture2D(uPrintMap, puv);
    fabric = mix(fabric, ink.rgb * fold, ink.a);
  }
  diffuseColor.rgb = fabric;
}`
      );
  };
  mat.customProgramCacheKey = () => 'merch-hoodie';
  hoodieMaterials.set(source, mat);
  return mat;
}

// --- cap ---------------------------------------------------------------------------------------

/** Hair above this rest-pose plane is under the cap: (band height, centre z, slope along z) */
const capClip = { value: new THREE.Vector3() };
const clippedHairMaterials = new WeakMap<THREE.Material, THREE.Material>();

/** The character's hair, minus everything a cap would press flat (it pokes through the crown otherwise) */
function getClippedHairMaterial(source: THREE.Material): THREE.Material {
  const cached = clippedHairMaterials.get(source);
  if (cached) return cached;
  const mat = source.clone();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCapClip = capClip;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 restPos;\nvarying vec3 vRestPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRestPos = restPos;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRestPos;\nuniform vec3 uCapClip;')
      .replace(
        '#include <map_fragment>',
        'if (vRestPos.y > uCapClip.x + (vRestPos.z - uCapClip.y) * uCapClip.z) discard;\n#include <map_fragment>'
      );
  };
  mat.customProgramCacheKey = () => 'merch-hair-under-cap';
  clippedHairMaterials.set(source, mat);
  return mat;
}

/** Cap worn a little back: the band sits higher on the forehead than at the nape */
const CAP_TILT = 0.05;

/**
 * Crown outline of a six-panel baseball cap: radius (0..1) at height fraction u (0 = sweatband,
 * 1 = button) in direction phi (0 = front). The two front panels are stiffened and stand up
 * straighter than the soft ones behind them.
 */
function crownRadius(u: number, phi: number): number {
  const soft = Math.pow(Math.max(0, 1 - Math.pow(u, 2.5)), 0.5);
  const front = Math.max(0, Math.cos(phi));
  return soft * (1 + 0.07 * front * front * Math.sin(Math.PI * Math.min(1, u * 1.15)));
}

/**
 * Part of the crown surface as a grid: u0..u1 in height, phi0..phi1 around (0 = front).
 * `widthAt` (0..1 for row height 0..1) narrows the patch row by row, e.g. to an arch.
 */
function crownPatch(
  rx: number,
  ry: number,
  rz: number,
  u0: number,
  u1: number,
  phi0: number,
  phi1: number,
  nu: number,
  nphi: number,
  inflate = 0,
  widthAt?: (v: number) => number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const mid = (phi0 + phi1) / 2;
  for (let j = 0; j <= nu; j++) {
    const u = u0 + ((u1 - u0) * j) / nu;
    const w = widthAt ? widthAt(j / nu) : 1;
    for (let i = 0; i <= nphi; i++) {
      const phi = mid + (phi0 + ((phi1 - phi0) * i) / nphi - mid) * w;
      const r = crownRadius(u, phi);
      positions.push((rx + inflate) * r * Math.sin(phi), (ry + inflate) * u, (rz + inflate) * r * Math.cos(phi));
      uvs.push(i / nphi, j / nu);
    }
  }
  for (let j = 0; j < nu; j++) {
    for (let i = 0; i < nphi; i++) {
      const a = j * (nphi + 1) + i;
      const b = a + 1;
      const c = a + nphi + 1;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved peak: starts along the front of the sweatband, reaches `length` forward in the middle,
 * slopes down and is bent across like a worn-in baseball cap. A solid sheet `thickness` thick.
 */
function capPeak(rx: number, rz: number, length: number, thickness: number): THREE.BufferGeometry {
  const SPREAD = 1.08;
  const nS = 30;
  const nT = 8;
  const positions: number[] = [];
  const indices: number[] = [];
  const point = (i: number, j: number, drop: number) => {
    const s = (i / nS) * 2 - 1;
    const phi = s * SPREAD;
    const t = j / nT;
    const reach = length * Math.pow(Math.max(0, Math.cos((s * Math.PI) / 2)), 0.55);
    positions.push(
      rx * 0.98 * Math.sin(phi) * (1 + 0.1 * t * (reach / length)),
      -0.36 * t * reach - 0.03 * s * s * t - drop,
      rz * 0.98 * Math.cos(phi) + t * reach
    );
  };
  const row = nS + 1;
  for (const drop of [0, thickness]) {
    for (let j = 0; j <= nT; j++) for (let i = 0; i <= nS; i++) point(i, j, drop);
  }
  const sheet = (nT + 1) * row;
  for (let j = 0; j < nT; j++) {
    for (let i = 0; i < nS; i++) {
      const a = j * row + i;
      indices.push(a, a + row, a + row + 1, a, a + row + 1, a + 1);
      const b = sheet + a;
      indices.push(b, b + row + 1, b + row, b, b + 1, b + row + 1);
    }
  }
  // front edge joining the two sheets (its own vertices, so the rim keeps a crisp fold)
  const rim = positions.length / 3;
  for (const drop of [0, thickness]) for (let i = 0; i <= nS; i++) point(i, nT, drop);
  for (let i = 0; i < nS; i++) {
    const a = rim + i;
    indices.push(a, a + row, a + row + 1, a, a + row + 1, a + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface HeadFit {
  /** crown centre at the sweatband */
  cx: number;
  bandY: number;
  cz: number;
  rx: number;
  ry: number;
  rz: number;
  eyeY: number;
  /** half distance between the eye centres */
  eyeDx: number;
  /** just in front of brow and nose bridge */
  faceZ: number;
  /** half head width at eye height */
  templeX: number;
  earZ: number;
}

interface TorsoFit {
  cx: number;
  neckY: number;
  neckZ: number;
  /** model height / 1.76: scales the hand-picked offsets below */
  k: number;
  points: Float32Array;
}

export class CharacterWardrobe {
  private readonly headAnchor = new THREE.Group();
  private readonly chestAnchor = new THREE.Group();
  private readonly head: HeadFit | null = null;
  private readonly torso: TorsoFit | null = null;
  private readonly jacketMeshes: Array<{
    mesh: THREE.SkinnedMesh;
    original: THREE.Material | THREE.Material[];
    shade: number;
  }> = [];
  private readonly hairMeshes: Array<{ mesh: THREE.SkinnedMesh; original: THREE.Material | THREE.Material[] }> = [];
  /** rest-pose heights of the hoodie prints */
  private printY = { chest: 0, back: 0 };
  private readonly slots = new Map<string, THREE.Object3D>();
  private applied: Partial<Outfit> = {};

  /** `model` must be in its rest pose and not yet parented (its own frame is then the "world") */
  constructor(model: THREE.Object3D) {
    model.updateMatrixWorld(true);
    const bones = new Map<string, THREE.Object3D>();
    const skinned: THREE.SkinnedMesh[] = [];
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone && !bones.has(baseName(o.name))) bones.set(baseName(o.name), o);
      if (o instanceof THREE.SkinnedMesh) skinned.push(o);
    });
    const headBone = bones.get('Head');
    const chestBone = bones.get('Spine2');
    const neckBone = bones.get('Neck');
    if (!headBone || !chestBone || !neckBone) return;

    // anchors whose frame equals the rest-pose world: pieces are built in plain metres
    this.headAnchor.name = 'MerchHeadAnchor';
    this.chestAnchor.name = 'MerchChestAnchor';
    headBone.attach(this.headAnchor);
    chestBone.attach(this.chestAnchor);

    const box = new THREE.Box3().setFromObject(model);
    const k = Math.max(0.5, box.max.y / 1.76);

    // --- head
    const eyeMesh = skinned.find((m) => IS_EYES.test(meshLabel(m)));
    const headMeshes = skinned.filter((m) => IS_HEAD.test(meshLabel(m)) || IS_HAIR.test(meshLabel(m)));
    const skinMesh = skinned.find((m) => IS_HEAD.test(meshLabel(m)));
    if (eyeMesh && headMeshes.length && skinMesh) {
      const eyes = restPositions(eyeMesh);
      const eb = new THREE.Box3();
      const v = new THREE.Vector3();
      for (let i = 0; i < eyes.length; i += 3) eb.expandByPoint(v.set(eyes[i], eyes[i + 1], eyes[i + 2]));
      const eyeY = (eb.min.y + eb.max.y) / 2;
      const cx = (eb.min.x + eb.max.x) / 2;
      // The cap is pulled down to just above the brows. Its height follows the skull (the hair
      // on top is pressed flat: it is clipped away while a cap is worn), its girth follows the
      // head with its hair at band level, so no hair is left standing proud of the cap's edge.
      const skin = restPositions(skinMesh);
      let topY = -Infinity;
      for (let i = 1; i < skin.length; i += 3) topY = Math.max(topY, skin[i]);
      const bandY = eyeY + (topY - eyeY) * 0.31;
      const cb = new THREE.Box3();
      const girth = (cloud: Float32Array, upTo: number) => {
        for (let i = 0; i < cloud.length; i += 3) {
          const y = cloud[i + 1];
          if (y >= bandY - 0.006 * k && y <= upTo) cb.expandByPoint(v.set(cloud[i], y, cloud[i + 2]));
        }
      };
      girth(skin, Infinity);
      for (const mesh of headMeshes) {
        if (!IS_HAIR.test(meshLabel(mesh))) continue;
        const rest = restPositions(mesh);
        girth(rest, bandY + 0.03 * k);
        if (!mesh.geometry.getAttribute('restPos')) {
          mesh.geometry.setAttribute('restPos', new THREE.BufferAttribute(rest, 3));
        }
        this.hairMeshes.push({ mesh, original: mesh.material });
      }
      // face: brow / nose bridge front and head width at eye height (skin only, no hair)
      const eyeSpan = (eb.max.x - eb.min.x) / 2;
      let faceZ = eb.max.z;
      let templeX = eyeSpan;
      for (let i = 0; i < skin.length; i += 3) {
        const dy = Math.abs(skin[i + 1] - eyeY);
        // eye sockets and brow either side of the nose (the nose itself would push the lenses out)
        const ax = Math.abs(skin[i] - cx);
        if (dy < 0.007 * k && ax > eyeSpan * 0.4 && ax < eyeSpan * 1.05) faceZ = Math.max(faceZ, skin[i + 2]);
        if (dy < 0.01 * k && skin[i + 2] > (cb.min.z + cb.max.z) / 2 - 0.02 * k) {
          templeX = Math.max(templeX, Math.abs(skin[i] - cx));
        }
      }
      const margin = 0.006 * k;
      this.head = {
        cx: (cb.min.x + cb.max.x) / 2,
        bandY,
        cz: (cb.min.z + cb.max.z) / 2,
        rx: (cb.max.x - cb.min.x) / 2 + margin,
        ry: topY - bandY + 0.018 * k,
        rz: (cb.max.z - cb.min.z) / 2 + margin,
        eyeY,
        eyeDx: eyeSpan * 0.7,
        faceZ,
        templeX,
        earZ: (cb.min.z + cb.max.z) / 2 - 0.005 * k,
      };
    }

    // --- torso: jacket + shirt (hoodie) and, with the neck skin, the surface the chain lies on
    const neck = neckBone.getWorldPosition(new THREE.Vector3());
    const clouds: Float32Array[] = [];
    for (const mesh of skinned) {
      const name = meshLabel(mesh);
      const isJacket = IS_JACKET.test(name);
      if (!isJacket && !IS_SHIRT.test(name)) continue;
      const rest = restPositions(mesh);
      clouds.push(rest);
      if (!mesh.geometry.getAttribute('restPos')) {
        mesh.geometry.setAttribute('restPos', new THREE.BufferAttribute(rest, 3));
      }
      this.jacketMeshes.push({ mesh, original: mesh.material, shade: isJacket ? 1 : 0.9 });
    }
    if (clouds.length) {
      if (skinMesh) clouds.push(restPositions(skinMesh));
      const total = clouds.reduce((n, c) => n + c.length, 0);
      const points = new Float32Array(total);
      let offset = 0;
      for (const c of clouds) {
        points.set(c, offset);
        offset += c.length;
      }
      this.torso = { cx: this.head?.cx ?? neck.x, neckY: neck.y, neckZ: neck.z, k, points };

      // print placement: small wordmark on the chest, a large one between the shoulder blades
      const t = this.torso;
      const chestY = t.neckY - 0.115 * k;
      const front = this.surfaceZ(t.cx, chestY, 0.05 * k, 1);
      const back = this.surfaceZ(t.cx, chestY, 0.05 * k, -1);
      hoodieUniforms.uMidZ.value = (front + back) / 2;
      this.printY = { chest: chestY, back: t.neckY - 0.14 * k };
    }
  }

  /** Front (dir 1) or back (dir -1) surface of the torso near (x, y), in rest-pose z */
  private surfaceZ(x: number, y: number, radius: number, dir: 1 | -1, fallback?: number): number {
    const t = this.torso!;
    const p = t.points;
    let best = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      if (Math.abs(p[i] - x) > radius || Math.abs(p[i + 1] - y) > radius) continue;
      best = Math.max(best, p[i + 2] * dir);
    }
    return best === -Infinity ? fallback ?? t.neckZ : best * dir;
  }

  /** Highest point of the torso near (x, z): the top of the shoulders / collar */
  private surfaceTopY(x: number, z: number, radius: number): number {
    const t = this.torso!;
    const p = t.points;
    let best = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      // the head and the upper neck are not something a chain rests on
      if (p[i + 1] > t.neckY + 0.03 * t.k) continue;
      if (Math.abs(p[i] - x) > radius || Math.abs(p[i + 2] - z) > radius) continue;
      best = Math.max(best, p[i + 1]);
    }
    return best;
  }

  public apply(outfit: Outfit): void {
    if (outfit.socks !== this.applied.socks) {
      const socks = findMerch('socks', outfit.socks);
      setSockStyle({ color: socks.color, accent: socks.accent, print: socks.print ?? 'SIXT' });
    }
    if (outfit.cap !== this.applied.cap) {
      const cap = this.buildCap(findMerch('cap', outfit.cap));
      this.setPiece('cap', this.headAnchor, cap);
      if (cap && this.head) capClip.value.set(this.head.bandY + 0.001, this.head.cz, CAP_TILT);
      for (const hair of this.hairMeshes) {
        hair.mesh.material = !cap
          ? hair.original
          : Array.isArray(hair.original)
            ? hair.original.map(getClippedHairMaterial)
            : getClippedHairMaterial(hair.original);
      }
    }
    if (outfit.shades !== this.applied.shades) {
      this.setPiece('shades', this.headAnchor, this.buildShades(findMerch('shades', outfit.shades)));
    }
    if (outfit.chain !== this.applied.chain) {
      this.setPiece('chain', this.chestAnchor, this.buildChain(findMerch('chain', outfit.chain)));
    }
    if (outfit.hoodie !== this.applied.hoodie) {
      const hoodie = findMerch('hoodie', outfit.hoodie);
      const on = hoodie.id !== 'none';
      if (on) {
        hoodieUniforms.uTint.value.copy(fabricColor(hoodie.color));
        const logo = getLogoPrint(hoodie.print ?? 'SIXT', hoodie.color);
        hoodieUniforms.uPrintMap.value = logo.texture;
        // SIXT logo: wide wordmark; hackaTUM: square artwork
        const k = this.torso?.k ?? 1;
        const cx = this.torso?.cx ?? 0;
        const wide = logo.aspect > 1.5;
        // small logo on the wearer's left chest, large one between the shoulder blades
        const chestW = (wide ? 0.085 : 0.058) * k;
        const chestH = chestW / logo.aspect;
        const chestX = cx + 0.082 * k;
        const chestY = this.printY.chest + 0.02 * k;
        hoodieUniforms.uChestRect.value.set(chestX - chestW / 2, chestY - chestH / 2, chestW, chestH);
        const backW = (wide ? 0.25 : 0.19) * k;
        const backH = backW / logo.aspect;
        const backY = this.printY.back - (wide ? 0 : 0.03 * k);
        hoodieUniforms.uBackRect.value.set(cx - backW / 2, backY - backH / 2, backW, backH);
      }
      for (const j of this.jacketMeshes) {
        j.mesh.material = on
          ? Array.isArray(j.original)
            ? j.original.map((m) => getHoodieMaterial(m, j.shade))
            : getHoodieMaterial(j.original, j.shade)
          : j.original;
      }
      this.setPiece('hood', this.chestAnchor, on ? this.buildHood(hoodie) : null);
    }
    this.applied = { ...outfit };
  }

  private setPiece(slot: string, anchor: THREE.Object3D, piece: THREE.Object3D | null): void {
    const old = this.slots.get(slot);
    if (old) {
      old.removeFromParent();
      old.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
      });
      this.slots.delete(slot);
    }
    if (!piece) return;
    piece.traverse((o) => {
      if (o instanceof THREE.Mesh) o.frustumCulled = false;
    });
    anchor.add(piece);
    this.slots.set(slot, piece);
  }

  private buildCap(item: MerchItem): THREE.Object3D | null {
    const h = this.head;
    if (!h || item.id === 'none') return null;
    const k = this.torso?.k ?? 1;
    const g = new THREE.Group();
    g.name = 'MerchCap';
    g.position.set(h.cx, h.bandY, h.cz);
    g.rotation.x = -CAP_TILT;
    const cloth = fabricColor(item.color);
    const fabric = new THREE.MeshStandardMaterial({ color: cloth, roughness: 0.9, side: THREE.DoubleSide });
    const stitch = new THREE.MeshStandardMaterial({ color: cloth.clone().multiplyScalar(0.7), roughness: 0.95 });
    const shadow = new THREE.MeshStandardMaterial({ color: '#15110f', roughness: 1 });
    const patch = (u0: number, u1: number, p0: number, p1: number, nu: number, np: number, inflate: number, mat: THREE.Material, widthAt?: (v: number) => number) => {
      const m = new THREE.Mesh(crownPatch(h.rx, h.ry, h.rz, u0, u1, p0, p1, nu, np, inflate, widthAt), mat);
      g.add(m);
      return m;
    };

    patch(0, 1, 0, Math.PI * 2, 18, 54, 0, fabric).castShadow = true;
    // sweatband edge, six panel seams with an eyelet in every panel, and the covered button
    patch(0, 0.045, 0, Math.PI * 2, 1, 54, 0.0009 * k, stitch);
    for (let i = 0; i < 6; i++) {
      const seam = (i / 6) * Math.PI * 2;
      patch(0.04, 0.99, seam - 0.007, seam + 0.007, 16, 1, 0.0008 * k, stitch);
      const eyelet = seam + Math.PI / 6;
      patch(0.6, 0.632, eyelet - 0.03, eyelet + 0.03, 3, 4, 0.0009 * k, shadow, (v) => Math.sqrt(Math.max(0.05, 1 - (2 * v - 1) ** 2)));
    }
    const button = new THREE.Mesh(new THREE.SphereGeometry(0.0095 * k, 14, 8), fabric);
    button.scale.y = 0.5;
    button.position.y = h.ry;
    g.add(button);
    // arched opening at the back with the adjuster strap across it
    patch(0, 0.3, Math.PI - 0.36, Math.PI + 0.36, 8, 12, 0.001 * k, shadow, (v) => Math.sqrt(Math.max(0, 1 - v * v)));
    patch(0, 0.075, Math.PI - 0.4, Math.PI + 0.4, 1, 10, 0.002 * k, fabric);

    const peak = new THREE.Mesh(capPeak(h.rx, h.rz, 0.078 * k, 0.0045 * k), fabric);
    peak.position.y = 0.004 * k;
    peak.castShadow = true;
    g.add(peak);

    // logo embroidered across the two front panels
    if (item.print) {
      const logo = getLogoPrint(item.print, item.color);
      const wide = logo.aspect > 1.5;
      const width = (wide ? 0.08 : 0.05) * k;
      const mid = wide ? 0.37 : 0.4;
      const halfPhi = width / 2 / (h.rz * crownRadius(mid, 0));
      const halfU = width / logo.aspect / 2 / h.ry;
      patch(
        mid - halfU,
        mid + halfU,
        -halfPhi,
        halfPhi,
        8,
        14,
        0.0014 * k,
        new THREE.MeshStandardMaterial({ map: logo.texture, alphaTest: 0.4, color: '#c9c9c9', roughness: 0.85 })
      );
    }
    return g;
  }

  private buildShades(item: MerchItem): THREE.Object3D | null {
    const h = this.head;
    if (!h || item.id === 'none') return null;
    const k = this.torso?.k ?? 1;
    const g = new THREE.Group();
    g.name = 'MerchShades';
    const z = h.faceZ + 0.004 * k;
    g.position.set(h.cx, h.eyeY - 0.003 * k, z);
    // kept matt: polished frames and mirror lenses catch the low sun and bloom into glowing blobs
    const bright = luminance(item.color) > 0.3;
    const frame = new THREE.MeshStandardMaterial({
      color: new THREE.Color(item.color).multiplyScalar(bright ? 0.7 : 1),
      roughness: 0.42,
      metalness: bright ? 0.55 : 0.2,
      envMapIntensity: 0.45,
    });
    const lens = new THREE.MeshStandardMaterial({
      color: new THREE.Color(item.accent).multiplyScalar(0.8),
      roughness: 0.14,
      metalness: 0.45,
      envMapIntensity: 0.6,
    });

    // lens outline: flat brow line, rounded towards the cheek
    const lw = 0.05 * k;
    const lh = 0.037 * k;
    const outline = (grow: number) => {
      const w = lw / 2 + grow;
      const top = lh * 0.46 + grow;
      const bottom = lh * 0.54 + grow;
      const s = new THREE.Shape();
      s.moveTo(-w * 0.78, top);
      s.lineTo(w * 0.78, top);
      s.quadraticCurveTo(w, top, w, top * 0.45);
      s.bezierCurveTo(w, -bottom * 0.75, w * 0.6, -bottom, 0, -bottom);
      s.bezierCurveTo(-w * 0.6, -bottom, -w, -bottom * 0.75, -w, top * 0.45);
      s.quadraticCurveTo(-w, top, -w * 0.78, top);
      return s;
    };
    const rimShape = outline(0.0022 * k);
    rimShape.holes.push(outline(-0.0004 * k));
    const rimGeo = new THREE.ExtrudeGeometry(rimShape, { depth: 0.0034 * k, bevelEnabled: false, curveSegments: 10 });
    const lensGeo = new THREE.ExtrudeGeometry(outline(0), { depth: 0.0016 * k, bevelEnabled: false, curveSegments: 10 });
    lensGeo.translate(0, 0, 0.001 * k);

    // lenses sit over the eyes, but never closer together than a nose bridge allows
    const lensX = Math.max(h.eyeDx, lw / 2 + 0.008 * k);
    const browY = lh * 0.3;
    const earBack = Math.max(0.05 * k, z - h.earZ);
    for (const side of [-1, 1]) {
      const eye = new THREE.Group();
      eye.position.set(side * lensX, 0, 0);
      // wrap around the face a little
      eye.rotation.y = side * 0.1;
      eye.add(new THREE.Mesh(rimGeo, frame), new THREE.Mesh(lensGeo, lens));
      g.add(eye);

      // temple: one straight arm from the corner of the frame back and outwards to the ear
      const fromX = side * (lensX + lw / 2 + 0.001 * k);
      const toX = side * (Math.max(h.templeX, lensX + lw / 2) + 0.002 * k);
      const length = Math.hypot(toX - fromX, earBack);
      const temple = new THREE.Mesh(new THREE.BoxGeometry(0.0022 * k, 0.0042 * k, length), frame);
      temple.position.set((fromX + toX) / 2, browY, -earBack / 2);
      temple.rotation.y = Math.atan2(toX - fromX, -earBack) + Math.PI;
      g.add(temple);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.008 * k, lensX * 2 - lw), 0.003 * k, 0.003 * k), frame);
    bridge.position.set(0, browY, 0.0017 * k);
    g.add(bridge);
    return g;
  }

  private buildChain(item: MerchItem): THREE.Object3D | null {
    const t = this.torso;
    if (!t || item.id === 'none') return null;
    const k = t.k;
    const g = new THREE.Group();
    g.name = 'MerchChain';
    const metal = new THREE.MeshStandardMaterial({ color: item.color, roughness: 0.2, metalness: 1 });

    // loop: round the back of the neck, over the shoulders close to the neck, down onto the chest
    const halfWidth = 0.062 * k;
    const yBack = t.neckY + 0.012 * k;
    const yFront = t.neckY - 0.125 * k;
    const lift = 0.0035 * k;
    const samples = 36;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < samples; i++) {
      const a = (i / samples) * Math.PI * 2;
      const x = t.cx + halfWidth * Math.sin(a);
      const frontness = (1 + Math.cos(a)) / 2;
      const y = THREE.MathUtils.lerp(yBack, yFront, Math.pow(frontness, 1.6));
      const zFront = this.surfaceZ(x, y, 0.014 * k, 1) + lift;
      const zBack = this.surfaceZ(x, y, 0.014 * k, -1, t.neckZ - 0.05 * k) - lift;
      const z = THREE.MathUtils.lerp(zBack, zFront, THREE.MathUtils.smoothstep(frontness, 0.3, 0.62));
      const top = this.surfaceTopY(x, z, 0.016 * k);
      // where the loop crosses the shoulders it rides on top of them instead of cutting through
      const onShoulder = 1 - Math.abs(frontness - 0.46) / 0.3;
      pts.push(new THREE.Vector3(x, onShoulder > 0 && top > y ? Math.max(y, top + lift) : y, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    const length = curve.getLength();
    const linkR = 0.0038 * k;
    const count = Math.max(24, Math.round(length / (linkR * 1.55)));
    const links = new THREE.InstancedMesh(new THREE.TorusGeometry(linkR, linkR * 0.34, 6, 12), metal, count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const twist = new THREE.Quaternion();
    const scale = new THREE.Vector3(1.25, 0.9, 1);
    const xAxis = new THREE.Vector3(1, 0, 0);
    const tangent = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const u = i / count;
      const p = curve.getPointAt(u);
      curve.getTangentAt(u, tangent);
      // the link's long axis follows the chain; every other link is turned a quarter
      q.setFromUnitVectors(xAxis, tangent);
      twist.setFromAxisAngle(xAxis, i % 2 ? Math.PI / 2 : 0);
      m.compose(p, q.multiply(twist), scale);
      links.setMatrixAt(i, m);
    }
    links.instanceMatrix.needsUpdate = true;
    g.add(links);

    if (item.pendant) {
      const low = pts[0];
      const pendant = new THREE.Group();
      pendant.position.set(low.x, low.y - 0.017 * k, low.z + 0.002 * k);
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.014 * k, 0.014 * k, 0.004 * k, 6), metal);
      plate.rotation.x = Math.PI / 2;
      const face = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0102 * k, 0.0102 * k, 0.0046 * k, 6),
        new THREE.MeshStandardMaterial({ color: item.accent, roughness: 0.35, metalness: 0.3 })
      );
      face.rotation.x = Math.PI / 2;
      face.position.z = 0.0005;
      const bail = new THREE.Mesh(new THREE.TorusGeometry(0.005 * k, 0.0016 * k, 6, 10), metal);
      bail.position.y = 0.017 * k;
      pendant.add(plate, face, bail);
      g.add(pendant);
    }
    return g;
  }

  private buildHood(item: MerchItem): THREE.Object3D | null {
    const t = this.torso;
    if (!t) return null;
    const k = t.k;
    const g = new THREE.Group();
    // the garment already has its hood; the merch version adds drawstrings in the trim colour
    g.name = 'MerchHood';
    const fabric = new THREE.MeshStandardMaterial({ color: fabricColor(item.color), roughness: 0.94 });
    const y = t.neckY - 0.012 * k;

    // drawstrings with dipped tips
    const cord = new THREE.MeshStandardMaterial({ color: fabricColor(item.accent), roughness: 0.7 });
    for (const side of [-1, 1]) {
      const x = t.cx + side * 0.034 * k;
      const top = new THREE.Vector3(x, y - 0.012 * k, this.surfaceZ(x, y - 0.03 * k, 0.012 * k, 1) + 0.004 * k);
      const endY = y - (side < 0 ? 0.135 : 0.118) * k;
      const end = new THREE.Vector3(x + side * 0.004 * k, endY, this.surfaceZ(x, endY, 0.012 * k, 1) + 0.005 * k);
      const mid = top.clone().lerp(end, 0.5);
      mid.z = Math.max(mid.z, this.surfaceZ(x, mid.y, 0.012 * k, 1) + 0.005 * k);
      const path = new THREE.CatmullRomCurve3([top, mid, end]);
      g.add(new THREE.Mesh(new THREE.TubeGeometry(path, 10, 0.0026 * k, 6), cord));
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.0036 * k, 0.0036 * k, 0.014 * k, 6), fabric);
      tip.position.copy(end);
      g.add(tip);
    }
    return g;
  }
}
