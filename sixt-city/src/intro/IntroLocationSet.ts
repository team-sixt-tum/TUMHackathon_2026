import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityConfig } from '../config/cities';
import {
  createCoconutClusterGeometry,
  createPalmCrownGeometry,
  createPalmTrunkGeometry,
  drawBavarianLozenges,
  drawWeissCityScript,
  PALM_TIP_LOCAL,
} from '../world/munich/viceCityProps';
import type { TrafficCarModel } from './TrafficCarModel';

/**
 * "Rastplatz SIXT": the place the opening call happens, before the player has picked a city.
 *
 * A motorway lay-by in open country, belonging to no city: the car is parked on it, the road
 * runs on under a sign gantry with one blue destination sign per city and into a tunnel. The
 * sign of the city picked on the phone turns SIXT orange.
 *
 * Everything is built in code, in the set's own frame: the parked car stands at the origin and
 * looks down +Z, +X is its left (the carriageway), -X its right (the meadow). Nothing here has
 * physics: the game is paused for as long as the set exists.
 */

const ORANGE = 0xff5f00;
const SIGN_BLUE = '#0d4c9e';

// --- road layout (x in metres, see the frame described above)
const SHOULDER_X = -0.9; // right edge of the hard shoulder
const LAYBY_X = -3.4; // right edge of the lay-by
const LAYBY_Z0 = -34;
const LAYBY_Z1 = 20;
const LAYBY_TAPER = 14;
const EDGE_LINE_X = 2.05;
const LANE_W = 3.75;
const LEFT_EDGE_X = EDGE_LINE_X + LANE_W * 3;
const MEDIAN_X0 = LEFT_EDGE_X + 0.5;
const MEDIAN_X1 = MEDIAN_X0 + 3.2;
const OPP_EDGE_X = MEDIAN_X1 + 0.5;
const OPP_FAR_X = OPP_EDGE_X + LANE_W * 3;
const OPP_SHOULDER_X = OPP_FAR_X + 2.6;
const ROAD_Z0 = -470;
const GANTRY_Z = 27;
const PORTAL_Z = 150;
/** the tunnel tubes are modelled this deep; the hill takes over behind */
const TUNNEL_END_Z = 208;
const HILL_Z = PORTAL_Z + 167;
const BRIDGE_Z = -92;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Collects geometry per material and merges it into one mesh each */
class Batcher {
  private readonly buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }>();

  public define(key: string, material: THREE.Material, cast = false, receive = true): void {
    this.buckets.set(key, { material, geos: [], cast, receive });
  }

  public add(key: string, geo: THREE.BufferGeometry): void {
    const bucket = this.buckets.get(key);
    if (!bucket) throw new Error(`IntroLocationSet: unknown bucket ${key}`);
    const flat = geo.index ? geo.toNonIndexed() : geo;
    if (flat !== geo) geo.dispose();
    // every bucket carries the same three attributes so anything can be merged with anything
    for (const name of Object.keys(flat.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') flat.deleteAttribute(name);
    }
    if (!flat.getAttribute('uv')) {
      flat.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(flat.getAttribute('position').count * 2), 2));
    }
    bucket.geos.push(flat);
  }

  public build(parent: THREE.Object3D): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.geos.length === 0) continue;
      const merged = mergeGeometries(bucket.geos, false);
      for (const g of bucket.geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, bucket.material);
      mesh.name = `IntroSet:${key}`;
      mesh.castShadow = bucket.cast;
      mesh.receiveShadow = bucket.receive;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
    }
  }
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): THREE.BufferGeometry => {
  const g = new THREE.BoxGeometry(w, h, d);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
};

/** Rounded hill: a squashed sphere with softly uneven flanks and smooth shading */
function mound(
  seed: number,
  wSegs: number,
  hSegs: number,
  lumpiness: number,
  radii: [number, number, number],
  centre: [number, number, number]
): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const geo = new THREE.SphereGeometry(1, wSegs, hSegs);
  const pos = geo.getAttribute('position');
  // the sphere's seam and poles repeat vertices: the same spot must get the same push
  const push = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let k = push.get(key);
    if (k === undefined) {
      k = 1 + (rng() - 0.5) * 2 * lumpiness;
      push.set(key, k);
    }
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k, pos.getZ(i) * k);
  }
  geo.scale(radii[0], radii[1], radii[2]);
  geo.translate(centre[0], centre[1], centre[2]);
  geo.computeVertexNormals();
  return geo;
}

/** Flat rectangle lying on the ground, facing up */
const slab = (x0: number, x1: number, z0: number, z1: number, y: number): THREE.BufferGeometry => {
  const g = new THREE.PlaneGeometry(Math.abs(x1 - x0), Math.abs(z1 - z0));
  g.rotateX(-Math.PI / 2);
  g.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  return g;
};

/** Ground polygon from [x, z] corners, facing up */
const groundPoly = (points: Array<[number, number]>, y: number): THREE.BufferGeometry => {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxWidth: number): number {
  let s = size;
  for (; s > 20; s -= 4) {
    ctx.font = `${weight} ${s}px Oswald, "Arial Narrow", "Helvetica Neue", Arial, sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) break;
  }
  return s;
}

const SIGN_PX = { w: 768, h: 576 };
const MUNICH_SIGN_PX = { w: 1280, h: 640 };

/** Iconic Vice City "BLAU Weiß City" inset badge matching the Munich welcome arches */
function drawBlauWeissCityBadge(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  roundRect(ctx, x, y, w, h, 20);
  ctx.clip();

  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#09142e');
  g.addColorStop(0.55, '#160d34');
  g.addColorStop(1, '#2b0c3e');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);

  // Measure both parts so the lockup fills the wide plaque edge-to-edge
  const blauSize = 216;
  const weissSize = 250;
  ctx.font = `900 ${blauSize}px Anton, Impact, "Arial Black", sans-serif`;
  const blauW = ctx.measureText('BLAU').width;
  ctx.font = `400 ${weissSize}px 'Mr Dafoe', 'Brush Script MT', 'Snell Roundhand', cursive`;
  const weissW = ctx.measureText('Weiß City').width;
  const gap = 36;
  const totalW = blauW + gap + weissW;
  const maxContentW = w - 64;
  const scale = totalW > maxContentW ? maxContentW / totalW : 1;

  const cy = y + h * 0.51;
  ctx.save();
  ctx.translate(x + w * 0.5, cy);
  ctx.scale(scale, scale);

  const leftEdge = -totalW * 0.5;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${blauSize}px Anton, Impact, "Arial Black", sans-serif`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 22;
  ctx.strokeStyle = '#09060e';
  ctx.strokeText('BLAU', leftEdge, 4);
  ctx.fillStyle = '#ffffff';
  ctx.fillText('BLAU', leftEdge, 4);

  drawWeissCityScript(ctx, 'Weiß City', leftEdge + blauW + gap + weissW * 0.5, -4, weissSize, true);
  ctx.restore();
  ctx.restore();

  // Crisp glowing cyan frame matching the Munich welcome arches
  ctx.save();
  ctx.strokeStyle = '#2ef2ff';
  ctx.lineWidth = 8;
  ctx.shadowColor = '#2ef2ff';
  ctx.shadowBlur = 14;
  roundRect(ctx, x, y, w, h, 20);
  ctx.stroke();
  ctx.restore();
}

/** One overhead destination sign: German motorway blue, or SIXT orange once it is the chosen city */
function drawCitySign(ctx: CanvasRenderingContext2D, city: CityConfig, selected: boolean): void {
  const isMunich = city.id === 'munich';
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const ink = selected ? '#111216' : '#ffffff';
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = selected ? '#ff5f00' : SIGN_BLUE;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = ink;
  ctx.lineWidth = isMunich ? 16 : 14;
  roundRect(ctx, 20, 20, w - 40, h - 40, 34);
  ctx.stroke();

  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  if (isMunich) {
    // Compact top header row: [SIXT / YOUR CITY] pill + "München" side-by-side to maximize BLAU Weiß City size
    const tag = selected ? 'YOUR CITY' : 'SIXT';
    ctx.font = '600 42px Oswald, "Arial Narrow", Arial, sans-serif';
    const tagW = ctx.measureText(tag).width + 44;
    ctx.font = '600 94px Oswald, "Arial Narrow", Arial, sans-serif';
    const cityW = ctx.measureText(city.signName).width;
    const headerGap = 32;
    const headerTotal = tagW + headerGap + cityW;
    const hx0 = (w - headerTotal) / 2;

    ctx.fillStyle = selected ? '#111216' : '#ffffff';
    roundRect(ctx, hx0, 56, tagW, 64, 12);
    ctx.fill();
    ctx.fillStyle = selected ? '#ff5f00' : SIGN_BLUE;
    ctx.font = '600 42px Oswald, "Arial Narrow", Arial, sans-serif';
    ctx.fillText(tag, hx0 + tagW / 2, 104);

    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    ctx.font = '600 94px Oswald, "Arial Narrow", Arial, sans-serif';
    ctx.fillText(city.signName, hx0 + tagW + headerGap, 122);

    // Giant centerpiece BLAU Weiß City banner (no km line)
    drawBlauWeissCityBadge(ctx, 48, 152, w - 96, 336);

    // lane arrow pointing down onto the road
    ctx.fillStyle = ink;
    const ax = w / 2;
    const ay = 506;
    ctx.beginPath();
    ctx.moveTo(ax - 22, ay);
    ctx.lineTo(ax + 22, ay);
    ctx.lineTo(ax + 22, ay + 36);
    ctx.lineTo(ax + 62, ay + 36);
    ctx.lineTo(ax, ay + 90);
    ctx.lineTo(ax - 62, ay + 36);
    ctx.lineTo(ax - 22, ay + 36);
    ctx.closePath();
    ctx.fill();
    return;
  }

  // top line: road-number style tag
  const tag = selected ? 'YOUR CITY' : 'SIXT';
  ctx.font = '600 44px Oswald, "Arial Narrow", Arial, sans-serif';
  const tagW = ctx.measureText(tag).width + 44;
  ctx.fillStyle = selected ? '#111216' : '#ffffff';
  roundRect(ctx, w / 2 - tagW / 2, 58, tagW, 66, 12);
  ctx.fill();
  ctx.fillStyle = selected ? '#ff5f00' : SIGN_BLUE;
  ctx.fillText(tag, w / 2, 108);

  ctx.fillStyle = ink;
  const size = fitText(ctx, city.signName, 600, 178, w - 110);
  ctx.fillText(city.signName, w / 2, 232 + size * 0.36);

  ctx.font = '500 64px Oswald, "Arial Narrow", Arial, sans-serif';
  ctx.fillText(`${city.km} km`, w / 2, 400);

  // lane arrow pointing down onto the road
  const ax = w / 2;
  const ay = 430;
  ctx.beginPath();
  ctx.moveTo(ax - 17, ay);
  ctx.lineTo(ax + 17, ay);
  ctx.lineTo(ax + 17, ay + 46);
  ctx.lineTo(ax + 50, ay + 46);
  ctx.lineTo(ax, ay + 106);
  ctx.lineTo(ax - 50, ay + 46);
  ctx.lineTo(ax - 17, ay + 46);
  ctx.closePath();
  ctx.fill();
}

/** Draws the iconic Hollywood / Vinewood hillside "SIXT" sign with steel truss scaffolding */
function drawSixtHollywoodSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);

  const letters = ['S', 'I', 'X', 'T'];
  const yOffsets = [16, -6, -4, 14];
  const tilts = [-0.026, 0.01, -0.014, 0.024];
  const startX = 276;
  const stepX = 328;
  const baseY = 178;
  const letterH = 228;
  const groundY = h - 10;

  // 1. Steel truss scaffolding, vertical struts, rungs & diagonal X-bracing into the mountain
  ctx.lineCap = 'square';
  for (let i = 0; i < letters.length; i++) {
    const ch = letters[i];
    const lx = startX + i * stepX;
    const ly = baseY + yOffsets[i];
    const topY = ly - letterH * 0.44;
    const botY = ly + letterH * 0.44;
    const halfW = ch === 'I' ? 38 : 82;

    ctx.strokeStyle = 'rgba(42, 32, 58, 0.88)';
    ctx.lineWidth = 8;
    for (const sx of ch === 'I' ? [-halfW * 0.65, halfW * 0.65] : [-halfW * 0.74, 0, halfW * 0.74]) {
      ctx.beginPath();
      ctx.moveTo(lx + sx, topY + 14);
      ctx.lineTo(lx + sx, groundY);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(204, 186, 200, 0.78)';
    ctx.lineWidth = 4;
    for (const sx of [-halfW * 0.74, halfW * 0.74]) {
      ctx.beginPath();
      ctx.moveTo(lx + sx - 3, botY - 10);
      ctx.lineTo(lx + sx - 3, groundY);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(68, 54, 86, 0.82)';
    ctx.lineWidth = 4;
    const tiers = 3;
    const spanH = (groundY - botY) / tiers;
    for (let t = 0; t < tiers; t++) {
      const y0 = botY + t * spanH;
      const y1 = y0 + spanH;
      ctx.beginPath();
      ctx.moveTo(lx - halfW * 0.78, y0);
      ctx.lineTo(lx + halfW * 0.78, y0);
      ctx.moveTo(lx - halfW * 0.74, y0);
      ctx.lineTo(lx + halfW * 0.74, y1);
      ctx.moveTo(lx + halfW * 0.74, y0);
      ctx.lineTo(lx - halfW * 0.74, y1);
      ctx.stroke();
    }
  }

  // 2. Giant 3D sheet-metal Hollywood letters catching warm golden-pink sunset light
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 286px Oswald, Anton, "Arial Narrow", Impact, sans-serif';

  for (let i = 0; i < letters.length; i++) {
    const ch = letters[i];
    const lx = startX + i * stepX;
    const ly = baseY + yOffsets[i];

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(tilts[i]);
    ctx.scale(0.95, 1.08);

    // 3D steel side-edge extrusion depth
    ctx.fillStyle = '#3b2c4b';
    for (let d = 10; d >= 1; d--) {
      ctx.fillText(ch, d * 1.2, d * 0.8);
    }

    // Crisp dark structural edge rim
    ctx.lineWidth = 5;
    ctx.lineJoin = 'miter';
    ctx.strokeStyle = '#4c3e5d';
    ctx.strokeText(ch, 0, 0);

    // Sun-warmed Hollywood white sheet-metal face with gentle golden-rose sunset tint
    const faceGrad = ctx.createLinearGradient(-70, -135, 70, 135);
    faceGrad.addColorStop(0, '#fff7ed');
    faceGrad.addColorStop(0.58, '#f3e7e4');
    faceGrad.addColorStop(1, '#d8b7c2');
    ctx.fillStyle = faceGrad;
    ctx.fillText(ch, 0, 0);

    // Subtle sheet-metal panel seams clipped inside the letter
    ctx.globalCompositeOperation = 'source-atop';
    ctx.strokeStyle = 'rgba(66, 52, 82, 0.16)';
    ctx.lineWidth = 2.5;
    for (let px = -96; px <= 96; px += 22) {
      ctx.beginPath();
      ctx.moveTo(px, -150);
      ctx.lineTo(px, 150);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-110, 0);
    ctx.lineTo(110, 0);
    ctx.stroke();

    ctx.restore();
  }
}

function drawBillboard(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#ff5f00';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#111216';
  ctx.fillRect(0, 0, w * 0.3, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ff5f00';
  ctx.font = `700 ${Math.round(h * 0.4)}px Oswald, "Arial Narrow", Arial, sans-serif`;
  ctx.fillText('SIXT', w * 0.15, h * 0.52);
  ctx.fillStyle = '#111216';
  ctx.textAlign = 'left';
  ctx.font = `700 ${Math.round(h * 0.215)}px Oswald, "Arial Narrow", Arial, sans-serif`;
  ctx.fillText('DEINE STADT.', w * 0.345, h * 0.27);
  ctx.fillText('DEIN AUTO.', w * 0.345, h * 0.52);
  ctx.fillStyle = '#ffffff';
  ctx.fillText('EIN ANRUF.', w * 0.345, h * 0.77);
}

function drawSmallSign(ctx: CanvasRenderingContext2D, kind: 'parking' | 'sos'): void {
  const s = 256;
  if (kind === 'parking') {
    ctx.fillStyle = SIGN_BLUE;
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 12;
    roundRect(ctx, 12, 12, s - 24, s - 24, 22);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 190px Oswald, Arial, sans-serif';
    ctx.fillText('P', s / 2, s / 2 + 12);
  } else {
    ctx.fillStyle = '#ff5f00';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 104px Oswald, Arial, sans-serif';
    ctx.fillText('SOS', s / 2, s / 2 + 6);
  }
}

function canvasTexture(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { canvas, ctx, texture };
}

interface CitySign {
  city: CityConfig;
  pivot: THREE.Group;
  material: THREE.MeshStandardMaterial;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  glow: number;
  pulse: number;
}

interface TrafficCar {
  group: THREE.Group;
  x: number;
  z: number;
  speed: number;
  /** +1 drives towards the tunnel, -1 comes out of it */
  dir: 1 | -1;
  /** wheel pivots of the near detail level (fleet models only) */
  wheels: THREE.Object3D[];
}

export class IntroLocationSet {
  public readonly group = new THREE.Group();

  private readonly signs: CitySign[] = [];
  private readonly redraw: Array<() => void> = [];
  private readonly traffic: TrafficCar[] = [];
  private trafficModels: TrafficCarModel[] = [];
  private readonly lamps: THREE.MeshBasicMaterial;
  private readonly fairyLights: THREE.MeshBasicMaterial;
  private readonly beaconMat: THREE.MeshBasicMaterial;
  private readonly flagWind = { value: 0 };
  private motes: {
    points: THREE.Points;
    base: Float32Array;
    phase: Float32Array;
  } | null = null;
  private selectedId: string | null = null;
  private disposed = false;

  /**
   * @param cities one gantry sign each, left to right
   * @param sunLocal direction to the sun in the set's own frame: the ridge stays low under it
   */
  constructor(cities: CityConfig[], sunLocal: THREE.Vector3) {
    this.group.name = 'IntroLocationSet';
    this.lamps = new THREE.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false });
    this.fairyLights = new THREE.MeshBasicMaterial({ color: 0xffe29a, toneMapped: false });
    this.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3b4a, toneMapped: false });

    const b = new Batcher();
    const std = (color: number | string, roughness = 0.9, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
      new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
    // layered ground: each layer is pulled a little towards the camera so nothing flickers far away
    const layered = (color: number | string, layer: number, roughness = 0.95) =>
      std(color, roughness, 0, { polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer * 2 });

    b.define('grass', std('#6f8c4a', 1));
    b.define('meadow', layered('#839c54', 1, 1));
    b.define('asphalt', layered('#3a3940', 2, 0.92));
    b.define('asphaltLight', layered('#4b4a51', 3, 0.92));
    b.define('paving', layered('#a79f96', 3, 0.9));
    b.define('marking', layered('#f1efe8', 5, 0.7));
    b.define('concrete', std('#b7afa5', 0.9), true);
    b.define('concreteFar', std('#b7afa5', 0.9));
    b.define('steel', std('#9aa0a8', 0.45, 0.65), true);
    b.define('steelFar', std('#9aa0a8', 0.5, 0.5));
    b.define('dark', std('#1c1b22', 0.8), true);
    b.define('white', std('#f2f0ea', 0.7), true);
    b.define('wood', std('#8a6a48', 0.95), true);
    b.define('hay', std('#dcb45f', 1), true);
    b.define('orange', std(ORANGE, 0.6), true);
    b.define('trunk', std('#8a6b50', 0.92), true);
    b.define('trunkFar', std('#8a6b50', 0.92));
    b.define('coconut', std('#563a27', 0.85), true);
    b.define('foliageA', std('#2f7b44', 0.78, 0, { flatShading: true, side: THREE.DoubleSide }), true);
    b.define('foliageB', std('#458f4d', 0.78, 0, { flatShading: true, side: THREE.DoubleSide }), true);
    b.define('foliageFarA', std('#2f7b44', 0.82, 0, { flatShading: true, side: THREE.DoubleSide }));
    b.define('foliageFarB', std('#458f4d', 0.82, 0, { flatShading: true, side: THREE.DoubleSide }));
    b.define('shrub', std('#275f39', 0.9, 0, { flatShading: true }), true);
    b.define('bloomPink', std('#e55392', 0.82, 0, { flatShading: true }));
    b.define('bloomCoral', std('#ff7c48', 0.82, 0, { flatShading: true }));
    b.define('hill', std('#637b4b', 1));
    b.define('tunnelDark', new THREE.MeshBasicMaterial({ color: 0x0d0b12, side: THREE.BackSide }));
    b.define('lamps', this.lamps, false, false);
    b.define('fairy', this.fairyLights, false, false);
    b.define('beacon', this.beaconMat, false, false);
    b.define('portal', std('#8d8781', 0.95));
    b.define('neon', new THREE.MeshBasicMaterial({ color: 0xff6a14, toneMapped: false }), false, false);
    b.define('neonCyan', new THREE.MeshBasicMaterial({ color: 0x3ae8ff, toneMapped: false }), false, false);
    b.define('neonPink', new THREE.MeshBasicMaterial({ color: 0xff66b3, toneMapped: false }), false, false);
    b.define('studWhite', new THREE.MeshBasicMaterial({ color: 0xfff1d6, toneMapped: false }), false, false);
    b.define('laneGreen', new THREE.MeshBasicMaterial({ color: 0x3ae895, toneMapped: false }), false, false);

    this.buildGround(b);
    this.buildRoad(b);
    this.buildLayby(b);
    this.buildGuardrails(b);
    this.buildStreetlights(b);
    this.buildGantryFrame(b);
    this.buildTunnel(b);
    this.buildBridge(b);
    this.buildMeadow(b);
    this.buildTrees(b);
    b.build(this.group);

    this.buildRidges(sunLocal);
    this.buildHilltopSign();
    this.buildCitySigns(cities);
    this.buildBillboards();
    this.buildFlags();
    this.buildAtmosphereMotes();
    this.buildTraffic();

    // the sign fonts arrive with the page's web fonts: draw again once they are there
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts?.load) {
      const redrawAll = () => {
        if (!this.disposed) for (const draw of this.redraw) draw();
      };
      void Promise.all([fonts.load('600 96px Oswald'), fonts.load('700 96px Oswald'), fonts.load('500 64px Oswald')])
        .then(redrawAll)
        .catch(() => undefined);
      void Promise.all([fonts.load('900 76px Anton'), fonts.load('400 88px "Mr Dafoe"', 'Weiß City')])
        .then(redrawAll)
        .catch(() => undefined);
    }

    this.group.updateMatrixWorld(true);
  }

  /* ------------------------------------------------------------------ ground & road */

  private buildGround(b: Batcher): void {
    b.add('grass', slab(-900, 900, -900, 900, -0.06));
    // lighter mown meadow next to the lay-by
    b.add('meadow', slab(-70, LAYBY_X - 0.4, -70, 120, -0.05));
  }

  private buildRoad(b: Batcher): void {
    // both carriageways with their hard shoulders, the median strip between them
    b.add('asphalt', slab(SHOULDER_X, MEDIAN_X0, ROAD_Z0, TUNNEL_END_Z, 0));
    b.add('asphalt', slab(MEDIAN_X1, OPP_SHOULDER_X, ROAD_Z0, TUNNEL_END_Z, 0));
    b.add('concreteFar', box(MEDIAN_X1 - MEDIAN_X0, 0.16, PORTAL_Z - ROAD_Z0, (MEDIAN_X0 + MEDIAN_X1) / 2, 0.08, (ROAD_Z0 + PORTAL_Z) / 2));

    const line = (x: number, z0: number, z1: number, width = 0.16) => b.add('marking', slab(x - width / 2, x + width / 2, z0, z1, 0.004));
    const dashed = (x: number, z0: number, z1: number, dash: number, gap: number, width = 0.16) => {
      for (let z = z0; z + dash <= z1; z += dash + gap) line(x, z, z + dash, width);
    };
    // solid edge lines
    line(LEFT_EDGE_X, ROAD_Z0, TUNNEL_END_Z, 0.3);
    line(OPP_EDGE_X, ROAD_Z0, TUNNEL_END_Z, 0.3);
    line(OPP_FAR_X, ROAD_Z0, TUNNEL_END_Z, 0.3);
    // right edge line: solid, wide blocks where the lay-by opens
    line(EDGE_LINE_X, ROAD_Z0, LAYBY_Z0 - LAYBY_TAPER - 4, 0.3);
    line(EDGE_LINE_X, LAYBY_Z1 + LAYBY_TAPER + 4, TUNNEL_END_Z, 0.3);
    dashed(EDGE_LINE_X, LAYBY_Z0 - LAYBY_TAPER - 4, LAYBY_Z1 + LAYBY_TAPER + 4, 3, 3, 0.34);
    // lane lines: 6 m line, 12 m gap
    for (const x of [EDGE_LINE_X + LANE_W, EDGE_LINE_X + LANE_W * 2, OPP_EDGE_X + LANE_W, OPP_EDGE_X + LANE_W * 2]) {
      dashed(x, ROAD_Z0, TUNNEL_END_Z, 6, 12);
    }

    // glowing cat's-eye road studs catching the sunset bloom along lanes & tunnel approach
    for (let z = -150; z < PORTAL_Z - 2; z += 18) {
      for (const x of [EDGE_LINE_X + LANE_W, EDGE_LINE_X + LANE_W * 2, OPP_EDGE_X + LANE_W, OPP_EDGE_X + LANE_W * 2]) {
        b.add('studWhite', box(0.14, 0.025, 0.24, x, 0.014, z + 3));
      }
      b.add('neon', box(0.15, 0.028, 0.26, EDGE_LINE_X, 0.015, z));
      b.add('neon', box(0.15, 0.028, 0.26, LEFT_EDGE_X, 0.015, z));
    }
    // warm SIXT-orange runway studs guiding into the tunnel mouth
    for (let z = GANTRY_Z + 8; z < PORTAL_Z; z += 10) {
      b.add('neon', box(0.16, 0.032, 0.34, SHOULDER_X + 0.25, 0.018, z));
      b.add('neon', box(0.16, 0.032, 0.34, MEDIAN_X0 - 0.15, 0.018, z));
    }
  }

  private buildLayby(b: Batcher): void {
    const z0 = LAYBY_Z0;
    const z1 = LAYBY_Z1;
    b.add(
      'asphaltLight',
      groundPoly(
        [
          [SHOULDER_X + 0.02, z0 - LAYBY_TAPER],
          [LAYBY_X, z0],
          [LAYBY_X, z1],
          [SHOULDER_X + 0.02, z1 + LAYBY_TAPER],
        ],
        0
      )
    );
    // kerb along the back of the lay-by
    b.add('concrete', box(0.24, 0.14, z1 - z0, LAYBY_X - 0.12, 0.07, (z0 + z1) / 2));
    // parking bay ticks on the kerb side
    for (let z = z0 + 3; z <= z1 - 3; z += 6.5) {
      b.add('marking', slab(LAYBY_X + 0.1, LAYBY_X + 1.5, z - 0.07, z + 0.07, 0.004));
    }
    b.add('marking', slab(LAYBY_X + 0.1, LAYBY_X + 0.24, z0 + 3, z1 - 3, 0.004));

    // rest-area furniture on a paved pad behind the kerb
    const padX0 = LAYBY_X - 5.2;
    const padX1 = LAYBY_X - 0.3;
    b.add('paving', slab(padX0, padX1, -1.5, 10.5, 0.0));
    const tx = LAYBY_X - 2.9;
    const tz = 4.6;
    b.add('wood', box(0.9, 0.07, 1.9, tx, 0.76, tz));
    for (const dx of [-0.75, 0.75]) b.add('wood', box(0.34, 0.06, 1.9, tx + dx, 0.45, tz));
    for (const dz of [-0.7, 0.7]) {
      b.add('dark', box(1.7, 0.06, 0.08, tx, 0.42, tz + dz));
      b.add('dark', box(0.08, 0.74, 0.08, tx - 0.3, 0.37, tz + dz));
      b.add('dark', box(0.08, 0.74, 0.08, tx + 0.3, 0.37, tz + dz));
    }
    // two tiny SIXT takeaway coffee cups resting on the picnic table
    for (const [cx, cz] of [[tx - 0.14, tz - 0.28], [tx + 0.18, tz + 0.22]] as const) {
      const cup = new THREE.CylinderGeometry(0.048, 0.036, 0.13, 8);
      cup.translate(cx, 0.86, cz);
      b.add('orange', cup);
      const lid = new THREE.CylinderGeometry(0.052, 0.052, 0.02, 8);
      lid.translate(cx, 0.935, cz);
      b.add('white', lid);
    }

    // Modern sunset timber & steel pergola spanning the rest-area lounge pad
    const pergX0 = padX0 + 0.22;
    const pergX1 = padX1 - 0.25;
    const pergZ0 = 0.8;
    const pergZ1 = 8.4;
    const pergH = 3.15;
    for (const px of [pergX0, pergX1]) {
      for (const pz of [pergZ0, (pergZ0 + pergZ1) / 2, pergZ1]) {
        b.add('dark', box(0.14, pergH, 0.14, px, pergH / 2, pz));
      }
      b.add('dark', box(0.14, 0.16, pergZ1 - pergZ0 + 0.3, px, pergH, (pergZ0 + pergZ1) / 2));
    }
    // timber pergola rafters overhead casting warm sunset stripes
    for (let pz = pergZ0; pz <= pergZ1 + 0.05; pz += 0.62) {
      b.add('wood', box(pergX1 - pergX0 + 0.45, 0.11, 0.09, (pergX0 + pergX1) / 2, pergH + 0.1, pz));
    }
    // subtle glowing Art-Deco neon trim on the roadside fascia of the pergola
    b.add('neon', box(0.05, 0.055, pergZ1 - pergZ0, pergX1 + 0.08, pergH + 0.04, (pergZ0 + pergZ1) / 2));
    b.add('neonCyan', box(0.045, 0.04, pergZ1 - pergZ0, pergX1 + 0.08, pergH - 0.06, (pergZ0 + pergZ1) / 2));

    // warm draped fairy-light bulbs hanging in gentle catenary arcs across the pergola
    const bulbGeo = (x: number, y: number, z: number, r = 0.055) => {
      const g = new THREE.IcosahedronGeometry(r, 0);
      g.translate(x, y, z);
      return g;
    };
    for (const pz of [pergZ0 + 0.6, (pergZ0 + pergZ1) / 2 - 0.5, (pergZ0 + pergZ1) / 2 + 1.2, pergZ1 - 0.6]) {
      const bulbs = 7;
      for (let i = 0; i < bulbs; i++) {
        const t = (i + 0.5) / bulbs;
        const bx = THREE.MathUtils.lerp(pergX0 + 0.15, pergX1 - 0.15, t);
        const sag = Math.sin(t * Math.PI) * 0.34;
        b.add('fairy', bulbGeo(bx, pergH - 0.08 - sag, pz));
      }
    }

    // glowing modern architectural bollards lining the lay-by kerb
    for (const bz of [-8.5, -1.2, 4.6, 10.4, 17.2]) {
      const bx = LAYBY_X - 0.42;
      b.add('dark', box(0.18, 0.88, 0.18, bx, 0.44, bz));
      b.add('fairy', box(0.2, 0.14, 0.2, bx, 0.72, bz));
      b.add('neon', box(0.19, 0.04, 0.19, bx, 0.84, bz));
    }

    // sleek illuminated SIXT 24/7 coffee & chill kiosk at the north end of the pad
    const kx = LAYBY_X - 2.85;
    const kz = 9.55;
    b.add('dark', box(2.5, 2.25, 1.05, kx, 1.125, kz));
    b.add('white', box(2.6, 0.12, 1.15, kx, 2.28, kz));
    b.add('neon', box(2.54, 0.09, 0.08, kx, 2.15, kz - 0.54));
    b.add('neonPink', box(2.54, 0.05, 0.08, kx, 2.02, kz - 0.54));
    // warm glowing coffee machine / display window inset
    b.add('fairy', box(1.9, 0.95, 0.06, kx, 1.32, kz - 0.53));
    b.add('orange', box(2.2, 0.55, 0.06, kx, 0.48, kz - 0.53));

    // litter bin
    const bin = new THREE.CylinderGeometry(0.26, 0.22, 0.8, 10);
    bin.translate(LAYBY_X - 1.0, 0.5, 0.2);
    b.add('dark', bin);
    b.add('dark', box(0.07, 0.3, 0.07, LAYBY_X - 1.0, 0.1, 0.2));

    // emergency phone pillar and the blue P sign pole (their faces are textured planes, added later)
    b.add('orange', box(0.36, 1.55, 0.3, LAYBY_X - 0.75, 0.775, 15.5));
    b.add('fairy', box(0.38, 0.08, 0.32, LAYBY_X - 0.75, 1.52, 15.5));
    b.add('steel', box(0.07, 2.6, 0.07, LAYBY_X - 0.8, 1.3, LAYBY_Z0 - 6));

    // reflector posts along the verge (with tiny glowing dusk reflectors)
    const post = (x: number, z: number) => {
      b.add('white', box(0.12, 1.0, 0.1, x, 0.5, z));
      b.add('dark', box(0.125, 0.22, 0.105, x, 0.74, z));
      b.add('studWhite', box(0.13, 0.11, 0.04, x, 0.75, z - 0.05));
    };
    for (let z = ROAD_Z0 + 20; z < PORTAL_Z; z += 25) {
      const inLayby = z > LAYBY_Z0 - LAYBY_TAPER - 2 && z < LAYBY_Z1 + LAYBY_TAPER + 2;
      if (!inLayby) post(SHOULDER_X - 0.9, z);
      post(OPP_SHOULDER_X + 0.9, z);
    }
  }

  private buildGuardrails(b: Batcher): void {
    const rail = (x: number, z0: number, z1: number, near: boolean) => {
      const key = near ? 'steel' : 'steelFar';
      b.add(key, box(0.07, 0.3, z1 - z0, x, 0.62, (z0 + z1) / 2));
      for (let z = z0 + 1; z < z1; z += 4) b.add(key, box(0.1, 0.72, 0.12, x + 0.02, 0.36, z));
    };
    const split = (x: number, z0: number, z1: number) => {
      // only the stretch around the car needs to cast shadows
      const a = Math.max(z0, -110);
      const c = Math.min(z1, 110);
      if (z0 < a) rail(x, z0, a, false);
      if (a < c) rail(x, a, c, true);
      if (c < z1) rail(x, c, z1, false);
    };
    const mid = (MEDIAN_X0 + MEDIAN_X1) / 2;
    split(mid - 0.45, ROAD_Z0, PORTAL_Z);
    split(mid + 0.45, ROAD_Z0, PORTAL_Z);
    split(OPP_SHOULDER_X + 0.4, ROAD_Z0, PORTAL_Z);
    split(SHOULDER_X - 0.4, ROAD_Z0, LAYBY_Z0 - LAYBY_TAPER - 2);
    split(SHOULDER_X - 0.4, LAYBY_Z1 + LAYBY_TAPER + 2, PORTAL_Z);
  }

  /** Sleek twin-arm motorway streetlights lining the median strip, glowing warmly at dusk */
  private buildStreetlights(b: Batcher): void {
    const mid = (MEDIAN_X0 + MEDIAN_X1) / 2;
    for (let z = -196; z <= PORTAL_Z - 16; z += 32) {
      if (Math.abs(z - BRIDGE_Z) < 16 || Math.abs(z - GANTRY_Z) < 13) continue;
      const near = Math.abs(z) < 120;
      const poleKey = near ? 'steel' : 'steelFar';
      const poleH = 8.8;
      // tapered mast
      const mast = new THREE.CylinderGeometry(0.09, 0.17, poleH, 6);
      mast.translate(mid, poleH / 2, z);
      b.add(poleKey, mast);
      // twin angled cantilevered arms over both carriageways
      for (const side of [-1, 1]) {
        const arm = new THREE.BoxGeometry(2.5, 0.1, 0.1);
        arm.rotateZ(side * 0.18);
        arm.translate(mid + side * 1.25, poleH + 0.18, z);
        b.add(poleKey, arm);
        // luminaire head + glowing golden-amber sodium LED panel underneath
        b.add('dark', box(0.95, 0.14, 0.34, mid + side * 2.45, poleH + 0.42, z));
        b.add('lamps', box(0.78, 0.08, 0.24, mid + side * 2.45, poleH + 0.33, z));
      }
    }
  }

  /* ------------------------------------------------------------------ gantry */

  private gantrySpan(): { x0: number; x1: number } {
    return { x0: LAYBY_X - 1.6, x1: (MEDIAN_X0 + MEDIAN_X1) / 2 - 1.1 };
  }

  private buildGantryFrame(b: Batcher): void {
    const { x0, x1 } = this.gantrySpan();
    const z = GANTRY_Z;
    const depth = 1.1;
    const yLow = 5.55;
    const yHigh = 7.75;
    for (const x of [x0, x1]) {
      for (const dz of [0, depth]) b.add('steel', box(0.34, yHigh + 0.2, 0.34, x, (yHigh + 0.2) / 2, z + dz));
      for (let y = 1.2; y < yHigh; y += 1.5) b.add('steel', box(0.12, 0.12, depth, x, y, z + depth / 2));
      b.add('concrete', box(1.5, 0.7, 2.3, x, 0.35, z + depth / 2));
    }
    const len = x1 - x0;
    const cx = (x0 + x1) / 2;
    for (const y of [yLow, yHigh]) for (const dz of [0, depth]) b.add('steel', box(len, 0.2, 0.2, cx, y, z + dz));
    const bays = Math.round(len / 2.2);
    const bay = len / bays;
    for (let i = 0; i <= bays; i++) {
      const x = x0 + i * bay;
      for (const dz of [0, depth]) b.add('steel', box(0.1, yHigh - yLow, 0.1, x, (yLow + yHigh) / 2, z + dz));
      for (const y of [yLow, yHigh]) b.add('steel', box(0.1, 0.1, depth, x, y, z + depth / 2));
      if (i < bays) {
        // diagonal brace of the rear face
        const diag = new THREE.BoxGeometry(Math.hypot(bay, yHigh - yLow), 0.08, 0.08);
        diag.rotateZ((i % 2 === 0 ? 1 : -1) * Math.atan2(yHigh - yLow, bay));
        diag.translate(x + bay / 2, (yLow + yHigh) / 2, z + depth);
        b.add('steel', diag);
      }
    }
    // subtle Vice-City cyan & orange accent rails + aviation beacons atop the gantry towers
    b.add('neonCyan', box(len - 0.4, 0.055, 0.06, cx, yLow - 0.14, z - 0.06));
    b.add('neon', box(len - 0.4, 0.06, 0.06, cx, yHigh + 0.14, z - 0.06));
    for (const x of [x0, x1]) {
      const beacon = new THREE.SphereGeometry(0.14, 8, 6);
      beacon.translate(x, yHigh + 0.36, z + depth / 2);
      b.add('beacon', beacon);
    }
  }

  private buildCitySigns(cities: CityConfig[]): void {
    if (cities.length === 0) return;
    const { x0, x1 } = this.gantrySpan();
    const usable = x1 - x0 - 0.8;
    const gap = 0.2;
    const n = cities.length;
    const weights = cities.map((c) => (c.id === 'munich' ? 1.85 : 1));
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const wBase = Math.min(3.25, (usable - gap * (n - 1)) / weightSum);
    const widths = weights.map((wt) => wBase * wt);
    const total = widths.reduce((a, b) => a + b, 0) + gap * (n - 1);
    const cx = (x0 + x1) / 2;
    const y = 6.65;
    const plate = new THREE.MeshStandardMaterial({ color: 0x6f747c, roughness: 0.6, metalness: 0.4 });

    let cursor = cx + total / 2;
    cities.forEach((city, i) => {
      const isMunich = city.id === 'munich';
      const px = isMunich ? MUNICH_SIGN_PX : SIGN_PX;
      const w = widths[i];
      const h = w * (px.h / px.w);
      // the viewer looks down +Z, so their left is +X: the first city hangs leftmost
      const x = cursor - w / 2;
      cursor -= w + gap;

      const plateGeo = new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.07);
      const faceGeo = new THREE.PlaneGeometry(w, h);
      faceGeo.rotateY(Math.PI); // the signs face the car, which looks down +Z

      const { ctx, texture } = canvasTexture(px.w, px.h);
      const material = new THREE.MeshStandardMaterial({
        map: texture,
        emissiveMap: texture,
        emissive: 0xffffff,
        emissiveIntensity: 0.34,
        roughness: 0.55,
        metalness: 0,
      });
      const pivot = new THREE.Group();
      pivot.position.set(x, y, GANTRY_Z - 0.22);
      const face = new THREE.Mesh(faceGeo, material);
      face.position.z = -0.04;
      const back = new THREE.Mesh(plateGeo, plate);
      back.castShadow = true;
      pivot.add(back, face);
      this.group.add(pivot);
      const sign: CitySign = { city, pivot, material, ctx, texture, glow: 0, pulse: 0 };
      this.signs.push(sign);
      this.redraw.push(() => {
        drawCitySign(ctx, city, this.selectedId === city.id);
        texture.needsUpdate = true;
      });
    });
    for (const draw of this.redraw) draw();
  }

  /* ------------------------------------------------------------------ tunnel, bridge */

  private buildTunnel(b: Batcher): void {
    const tubes = [
      { x0: SHOULDER_X - 0.3, x1: MEDIAN_X0 + 0.2 },
      { x0: MEDIAN_X1 - 0.2, x1: OPP_SHOULDER_X + 0.3 },
    ];
    const wallH = 12.5;
    const wall = new THREE.Shape();
    wall.moveTo(-46, 0);
    wall.lineTo(78, 0);
    wall.lineTo(78, wallH * 0.55);
    wall.lineTo(46, wallH);
    wall.lineTo(-14, wallH);
    wall.lineTo(-46, wallH * 0.55);
    wall.closePath();
    const springY = 4.6;
    const crownY = 7.6;
    /** Mouth of a tube: straight walls, arched crown. `inset` shrinks it all round. */
    const mouth = <T extends THREE.Path>(path: T, t: { x0: number; x1: number }, inset: number): T => {
      const x0 = t.x0 + inset;
      const x1 = t.x1 - inset;
      path.moveTo(x0, inset);
      path.lineTo(x0, springY);
      path.bezierCurveTo(x0, crownY + 0.9 - inset * 1.4, x1, crownY + 0.9 - inset * 1.4, x1, springY);
      path.lineTo(x1, inset);
      path.closePath();
      return path;
    };
    for (const t of tubes) wall.holes.push(mouth(new THREE.Path(), t, 0));
    const portal = new THREE.ExtrudeGeometry(wall, { depth: TUNNEL_END_Z - PORTAL_Z + 2, bevelEnabled: false, curveSegments: 14 });
    portal.translate(0, 0, PORTAL_Z);
    b.add('portal', portal);
    // coping along the top of the portal wall + subtle cyan accent trim & glowing lane-open arrows
    b.add('concreteFar', box(61, 0.7, 1.2, 16, wallH + 0.2, PORTAL_Z + 0.2));
    b.add('neonCyan', box(58, 0.1, 0.12, 16, wallH - 0.18, PORTAL_Z - 0.36));
    // green overhead lane-open arrows above the 3 entry lanes
    for (let lane = 0; lane < 3; lane++) {
      const lx = EDGE_LINE_X + LANE_W * (lane + 0.5);
      const ly = 9.5;
      const lz = PORTAL_Z - 0.18;
      b.add('dark', box(1.15, 1.15, 0.16, lx, ly, lz + 0.08));
      b.add('laneGreen', box(0.18, 0.56, 0.08, lx, ly + 0.12, lz));
      const wingL = new THREE.BoxGeometry(0.42, 0.16, 0.08);
      wingL.rotateZ(-0.78);
      wingL.translate(lx - 0.14, ly - 0.2, lz);
      const wingR = new THREE.BoxGeometry(0.42, 0.16, 0.08);
      wingR.rotateZ(0.78);
      wingR.translate(lx + 0.14, ly - 0.2, lz);
      b.add('laneGreen', wingL);
      b.add('laneGreen', wingR);
    }
    // each tube mouth is traced by a band of SIXT-orange light
    for (const t of tubes) {
      const pts: THREE.Vector3[] = [];
      const z = PORTAL_Z - 0.12;
      for (let y = 0.2; y < springY; y += 1.1) pts.push(new THREE.Vector3(t.x0, y, z));
      const arc = new THREE.CubicBezierCurve3(
        new THREE.Vector3(t.x0, springY, z),
        new THREE.Vector3(t.x0, crownY + 0.9, z),
        new THREE.Vector3(t.x1, crownY + 0.9, z),
        new THREE.Vector3(t.x1, springY, z)
      );
      pts.push(...arc.getPoints(26));
      for (let y = springY - 1.1; y > 0.2; y -= 1.1) pts.push(new THREE.Vector3(t.x1, y, z));
      pts.push(new THREE.Vector3(t.x1, 0.2, z));
      b.add('neon', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.05), 90, 0.13, 6, false));
    }

    for (const t of tubes) {
      const w = t.x1 - t.x0;
      // unlit lining just inside the concrete: seen from within, it is the dark of the tunnel
      const lining = new THREE.ExtrudeGeometry(mouth(new THREE.Shape(), t, 0.06), {
        depth: TUNNEL_END_Z - PORTAL_Z - 0.3,
        bevelEnabled: false,
        curveSegments: 14,
      });
      lining.translate(0, 0, PORTAL_Z + 0.3);
      b.add('tunnelDark', lining);
      // two rows of sodium lamps running into the dark
      for (let z = PORTAL_Z + 4; z < TUNNEL_END_Z - 3; z += 7) {
        for (const fx of [0.3, 0.7]) b.add('lamps', box(0.5, 0.08, 2.2, t.x0 + w * fx, crownY - 0.75, z));
      }
    }

    // the hill the tunnel runs into + a distinct coastal peak to the left of the motorway for the SIXT Hollywood sign
    b.add('hill', mound(77, 26, 14, 0.045, [230, 62, 105], [16, -9, HILL_Z]));
    b.add('hill', mound(91, 20, 12, 0.04, [88, 56, 68], [128, -6, 214]));
  }

  private buildBridge(b: Batcher): void {
    const z = BRIDGE_Z;
    const deckY = 7.3;
    const x0 = -52;
    const x1 = 86;
    b.add('concreteFar', box(x1 - x0, 1.15, 9.5, (x0 + x1) / 2, deckY, z));
    for (const dz of [-4.6, 4.6]) {
      b.add('steelFar', box(x1 - x0, 0.09, 0.09, (x0 + x1) / 2, deckY + 1.6, z + dz));
      b.add('concreteFar', box(x1 - x0, 0.5, 0.25, (x0 + x1) / 2, deckY + 0.8, z + dz));
    }
    for (const x of [SHOULDER_X - 3.4, (MEDIAN_X0 + MEDIAN_X1) / 2, OPP_SHOULDER_X + 3.4]) {
      b.add('concreteFar', box(1.3, deckY, 6.4, x, deckY / 2, z));
    }
    // the embankments the bridge lands on
    for (const [cx, seed] of [[x0 - 26, 5], [x1 + 26, 6]] as Array<[number, number]>) {
      b.add('hill', mound(seed, 14, 8, 0.05, [60, deckY + 0.6, 30], [cx, -0.4, z]));
    }
  }

  /* ------------------------------------------------------------------ meadow & trees */

  private buildMeadow(b: Batcher): void {
    // timber fence between rest area and meadow + warm fairy-light strand along the top rail
    const fx = LAYBY_X - 6.2;
    const z0 = -52;
    const z1 = 46;
    for (let z = z0; z <= z1; z += 3.5) b.add('wood', box(0.14, 1.15, 0.14, fx, 0.57, z));
    for (const y of [0.45, 0.9]) b.add('wood', box(0.07, 0.13, z1 - z0, fx, y, (z0 + z1) / 2));
    for (let z = -24; z <= 26; z += 1.65) {
      const bulb = new THREE.IcosahedronGeometry(0.048, 0);
      bulb.translate(fx + 0.09, 1.02 - Math.abs(Math.sin(z * 0.9)) * 0.08, z);
      b.add('fairy', bulb);
    }

    // round hay bales scattered over the mown field
    const rng = mulberry32(31);
    for (let i = 0; i < 11; i++) {
      const bale = new THREE.CylinderGeometry(0.78, 0.78, 1.25, 14);
      bale.rotateZ(Math.PI / 2);
      bale.rotateY(rng() * Math.PI);
      bale.translate(fx - 6 - rng() * 44, 0.76, -46 + rng() * 130);
      b.add('hay', bale);
    }
  }

  private buildTrees(b: Batcher): void {
    const rng = mulberry32(1234);
    const trunkBase = createPalmTrunkGeometry();
    const crownBase = createPalmCrownGeometry();
    const coconutBase = createCoconutClusterGeometry();
    const tip = new THREE.Vector3();

    const palm = (x: number, y: number, z: number, scale: number, near: boolean, forcedRotY?: number) => {
      const s = scale;
      const rotY = forcedRotY ?? rng() * Math.PI * 2;
      const leanX = (rng() - 0.5) * 0.1;
      const leanZ = (rng() - 0.5) * 0.1;

      const trunk = trunkBase.clone();
      trunk.scale(s * 0.95, s, s * 0.95);
      trunk.rotateY(rotY);
      trunk.rotateX(leanX);
      trunk.rotateZ(leanZ);
      trunk.translate(x, y, z);
      b.add(near ? 'trunk' : 'trunkFar', trunk);

      // Compute exact crown tip after the same scale + rotation + lean
      tip.copy(PALM_TIP_LOCAL);
      tip.set(tip.x * s * 0.95, tip.y * s, tip.z * s * 0.95);
      tip.applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
      tip.applyAxisAngle(new THREE.Vector3(1, 0, 0), leanX);
      tip.applyAxisAngle(new THREE.Vector3(0, 0, 1), leanZ);
      tip.add(new THREE.Vector3(x, y, z));

      const crownScale = s * (0.94 + rng() * 0.18);
      const crown = crownBase.clone();
      crown.scale(crownScale, crownScale, crownScale);
      crown.rotateY(rotY + rng() * Math.PI);
      crown.translate(tip.x, tip.y, tip.z);
      const key = (near ? 'foliage' : 'foliageFar') + (rng() < 0.5 ? 'A' : 'B');
      b.add(key, crown);

      if (near) {
        const coco = coconutBase.clone();
        coco.scale(s, s, s);
        coco.rotateY(rotY);
        coco.translate(tip.x, tip.y, tip.z);
        b.add('coconut', coco);
      }
    };

    const clearOfBridge = (_x: number, z: number) => Math.abs(z - BRIDGE_Z) > 20;

    // 1. Hero GTA highway palm colonnade framing the opposite carriageway & lay-by edge
    for (let z = -110; z <= PORTAL_Z - 14; z += 19) {
      if (!clearOfBridge(0, z)) continue;
      const jitterZ = (rng() - 0.5) * 3.5;
      const x = OPP_SHOULDER_X + 3.4 + rng() * 2.4;
      const pz = z + jitterZ;
      palm(x, -0.05, pz, 0.98 + rng() * 0.34, Math.hypot(x, pz) < 130, Math.PI * (0.75 + rng() * 0.5));
    }

    // Curated framing palms along the lay-by meadow edge (clear of the SIXT billboard and gantry legs)
    const laybyPalms: Array<[number, number, number, number]> = [
      [LAYBY_X - 9.2, -38, 1.05, 0.3],
      [LAYBY_X - 11.5, -24, 1.18, -0.4],
      [LAYBY_X - 8.8, 7.5, 1.02, 0.5],
      [LAYBY_X - 11.8, 17.5, 1.2, -0.25],
      [LAYBY_X - 10.2, 39, 1.12, 0.45],
      [LAYBY_X - 8.6, 56, 1.04, 0.15],
      [LAYBY_X - 11.4, 76, 1.24, -0.35],
      [LAYBY_X - 9.4, 98, 1.1, 0.3],
      [LAYBY_X - 11.2, 120, 1.16, -0.2],
      [LAYBY_X - 9.6, 138, 1.05, 0.4],
    ];
    for (const [px, pz, ps, rot] of laybyPalms) {
      palm(px, -0.05, pz, ps, Math.hypot(px, pz) < 130, rot);
    }

    // Lush coastal shrubs & bougainvillea blossom clusters framing the lay-by, fence & palm bases
    const addBush = (bx: number, bz: number, r: number, withBlooms: boolean) => {
      const bush = new THREE.IcosahedronGeometry(r, 1);
      bush.scale(1.25, 0.72, 1.15);
      bush.rotateY(rng() * Math.PI);
      bush.translate(bx, r * 0.42, bz);
      b.add('shrub', bush);
      if (withBlooms) {
        const bloomKey = rng() < 0.62 ? 'bloomPink' : 'bloomCoral';
        for (let k = 0; k < 4; k++) {
          const ang = rng() * Math.PI * 2;
          const dist = r * (0.45 + rng() * 0.55);
          const fl = new THREE.IcosahedronGeometry(0.14 + rng() * 0.08, 0);
          fl.translate(bx + Math.cos(ang) * dist, r * (0.45 + rng() * 0.42), bz + Math.sin(ang) * dist);
          b.add(bloomKey, fl);
        }
      }
    };
    for (const [px, pz] of laybyPalms) {
      addBush(px + (rng() - 0.5) * 1.4, pz + (rng() - 0.5) * 1.4, 0.75 + rng() * 0.4, true);
      addBush(px + (rng() - 0.5) * 2.1, pz + (rng() - 0.5) * 2.1, 0.55 + rng() * 0.3, rng() < 0.65);
    }
    for (const bz of [-16, -6, -1.8, 10.9, 13.5, 19.5]) {
      addBush(LAYBY_X - 5.6 - rng() * 0.9, bz, 0.62 + rng() * 0.35, true);
    }

    // 2. Scattered palm groves across the countryside & highway flanks (replacing all pine trees)
    const scatter = (n: number, x0: number, x1: number, z0: number, z1: number, keep?: (x: number, z: number) => boolean) => {
      for (let i = 0; i < n; i++) {
        const x = x0 + rng() * (x1 - x0);
        const z = z0 + rng() * (z1 - z0);
        if (keep && !keep(x, z)) continue;
        const near = Math.hypot(x, z) < 125;
        palm(x, -0.1, z, 0.85 + rng() * 0.6, near);
      }
    };
    // palm groves beyond the opposite carriageway
    scatter(125, OPP_SHOULDER_X + 9, OPP_SHOULDER_X + 145, ROAD_Z0 + 60, PORTAL_Z - 6, clearOfBridge);
    // palm groves along the far meadow, ahead on the right, and behind the lay-by
    scatter(95, -225, -72, ROAD_Z0 + 60, PORTAL_Z - 6, clearOfBridge);
    scatter(24, -64, -18, 58, PORTAL_Z - 10);
    scatter(40, -70, SHOULDER_X - 11, ROAD_Z0 + 60, -64, clearOfBridge);

    // 3. Coastal palms crowning the hillside above the tunnel portal & the left Hollywood mountain
    for (let i = 0; i < 68; i++) {
      const u = rng() * 2 - 1;
      const v = rng();
      const x = 16 + u * 200;
      const zr = -1 + v * 1.2; // front half of the hill
      const yy = 1 - u * u - zr * zr;
      if (yy < 0.05) continue;
      const y = -9 + 62 * Math.sqrt(yy);
      const z = HILL_Z + zr * 105;
      if (y < 13.5 && x > -48 && x < 80) continue; // not on the portal wall
      palm(x, y - 1.2, z, 0.95 + rng() * 0.7, false);
    }
    // palms dotting the flanks of the left mountain (leaving the SIXT Hollywood sign clear)
    for (let i = 0; i < 26; i++) {
      const u = rng() * 2 - 1;
      const zr = -0.95 + rng() * 1.1;
      const yy = 1 - u * u - zr * zr;
      if (yy < 0.08) continue;
      const x = 128 + u * 86;
      const z = 214 + zr * 66;
      const y = -6 + 56 * Math.sqrt(yy);
      if (x > 76 && x < 152 && z > 165 && z < 212 && y > 26) continue;
      palm(x, y - 1.0, z, 0.9 + rng() * 0.65, false);
    }

    trunkBase.dispose();
    crownBase.dispose();
    coconutBase.dispose();
  }

  /** Two hazy mountain ridges close the horizon all the way round */
  private buildRidges(sunLocal: THREE.Vector3): void {
    const sunAz = Math.atan2(sunLocal.z, sunLocal.x);
    const ridge = (seed: number, radius: number, hLow: number, hHigh: number, color: string) => {
      const rng = mulberry32(seed);
      const segs = 120;
      const p1 = rng() * 6.28;
      const p2 = rng() * 6.28;
      const top: THREE.Vector3[] = [];
      const base: THREE.Vector3[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        let h = hLow + (hHigh - hLow) * (0.5 + 0.5 * Math.sin(a * 3 + p1)) * (0.62 + 0.38 * Math.sin(a * 8 + p2));
        h += (rng() - 0.3) * (hHigh - hLow) * 0.22;
        // keep the low sun free: nothing may rise in front of it
        let d = Math.abs(a - sunAz);
        if (d > Math.PI) d = Math.PI * 2 - d;
        const open = THREE.MathUtils.smoothstep(d, 0.22, 0.75);
        h = THREE.MathUtils.lerp(Math.min(h, radius * 0.07), h, open);
        const r = radius + (rng() - 0.5) * 26;
        top.push(new THREE.Vector3(Math.cos(a) * r, h, Math.sin(a) * r));
        base.push(new THREE.Vector3(Math.cos(a) * (r - 95), -2, Math.sin(a) * (r - 95)));
      }
      // shared vertices: smooth normals, so the slopes read as soft haze, not as facets
      const verts: number[] = [];
      for (const v of [...base, ...top]) verts.push(v.x, v.y, v.z);
      const index: number[] = [];
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        index.push(i, segs + i, j, j, segs + i, segs + j);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      geo.setIndex(index);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 1, side: THREE.DoubleSide }));
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    };
    ridge(11, 325, 26, 74, '#765f7a');
    ridge(23, 415, 60, 150, '#876487');

    // Distant twilight city skyline clusters peeking over the horizon ridges (leaves sun azimuth clear)
    const skyRng = mulberry32(404);
    const towerGeo = new THREE.BoxGeometry(1, 1, 1);
    const towerMat = new THREE.MeshBasicMaterial({
      color: '#3c2452',
      fog: false,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    const crownGeo = new THREE.BoxGeometry(1.06, 0.04, 1.06);
    const crownMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      fog: false,
      toneMapped: false,
      depthWrite: false,
    });
    const neonPalette = ['#ff6ab3', '#3ae8ff', '#ff8538', '#d082ff', '#ffd57a'];
    const clusters = [0.22, 0.92, 2.28, 3.02, 5.52];
    const specs: Array<{ a: number; w: number; h: number; neon: string }> = [];
    for (const baseA of clusters) {
      for (let k = -3; k <= 3; k++) {
        const a = baseA + k * 0.044 + (skyRng() - 0.5) * 0.014;
        let dSun = Math.abs(a - sunAz);
        if (dSun > Math.PI) dSun = Math.PI * 2 - dSun;
        if (dSun < 0.48) continue;
        const w = 9 + skyRng() * 12;
        const h = 24 + (1 - Math.abs(k) / 4.2) * 32 + skyRng() * 14;
        specs.push({ a, w, h, neon: neonPalette[specs.length % neonPalette.length] });
      }
    }
    const towers = new THREE.InstancedMesh(towerGeo, towerMat, specs.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, specs.length);
    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();
    const skyR = 350;
    specs.forEach((t, i) => {
      const x = Math.cos(t.a) * skyR;
      const z = Math.sin(t.a) * skyR;
      dummy.position.set(x, t.h * 0.5 - 4, z);
      dummy.rotation.set(0, -t.a, 0);
      dummy.scale.set(t.w, t.h, t.w * 0.8);
      dummy.updateMatrix();
      towers.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, t.h - 5.5, z);
      dummy.scale.set(t.w, t.h, t.w * 0.8);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
      cTmp.set(t.neon).multiplyScalar(1.15);
      crowns.setColorAt(i, cTmp);
    });
    towers.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    towers.frustumCulled = false;
    crowns.frustumCulled = false;
    this.group.add(towers, crowns);
  }

  /** Iconic Hollywood / Vinewood-style "SIXT" sign perched on the coastal mountain to the left of the motorway */
  private buildHilltopSign(): void {
    const { ctx, texture } = canvasTexture(1536, 440);
    const draw = () => {
      drawSixtHollywoodSign(ctx, 1536, 440);
      texture.needsUpdate = true;
    };
    draw();
    this.redraw.push(draw);
    const signMat = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 0.97,
      fog: false,
      side: THREE.DoubleSide,
    });
    const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(70, 20), signMat);
    // Perched on the upper sunlit slope of the left mountain, well clear of the gantry & tunnel hill
    signMesh.position.set(114, 48, 188);
    signMesh.rotation.y = Math.PI + 0.42;
    signMesh.frustumCulled = false;
    this.group.add(signMesh);
  }

  /* ------------------------------------------------------------------ billboard & small signs */

  private buildBillboards(): void {
    // SIXT hoarding at the edge of the meadow, turned towards the parked car
    const board = canvasTexture(1024, 384);
    const drawBoard = () => {
      drawBillboard(board.ctx, 1024, 384);
      board.texture.needsUpdate = true;
    };
    drawBoard();
    this.redraw.push(drawBoard);
    const bw = 9.6;
    const bh = 3.6;
    const hoarding = new THREE.Group();
    hoarding.position.set(LAYBY_X - 13.5, 0, -10.5);
    hoarding.rotation.y = 1.12;
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(bw, bh),
      new THREE.MeshStandardMaterial({
        map: board.texture,
        emissiveMap: board.texture,
        emissive: 0xffffff,
        emissiveIntensity: 0.5,
        roughness: 0.7,
      })
    );
    face.position.set(0, 4.4, 0.09);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x23222a, roughness: 0.7 });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.3, bh + 0.3, 0.16), frameMat);
    frame.position.set(0, 4.4, 0);
    frame.castShadow = true;
    // subtle Art-Deco sunset neon trim & warm bottom uplights on the SIXT billboard
    const topNeon = new THREE.Mesh(
      new THREE.BoxGeometry(bw + 0.36, 0.08, 0.2),
      new THREE.MeshBasicMaterial({ color: 0xff66b3, toneMapped: false })
    );
    topNeon.position.set(0, 4.4 + bh / 2 + 0.18, 0.02);
    const botNeon = new THREE.Mesh(
      new THREE.BoxGeometry(bw + 0.36, 0.08, 0.2),
      new THREE.MeshBasicMaterial({ color: 0x3ae8ff, toneMapped: false })
    );
    botNeon.position.set(0, 4.4 - bh / 2 - 0.18, 0.02);
    hoarding.add(frame, face, topNeon, botNeon);
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe4a8, toneMapped: false });
    for (const lx of [-3.2, 0, 3.2]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.75), frameMat);
      arm.position.set(lx, 4.4 - bh / 2 - 0.18, 0.42);
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.24), frameMat);
      hood.position.set(lx, 4.4 - bh / 2 - 0.16, 0.8);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.14), lampMat);
      lens.position.set(lx, 4.4 - bh / 2 - 0.08, 0.77);
      hoarding.add(arm, hood, lens);
    }
    for (const dx of [-3.2, 3.2]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.6, 0.28), frameMat);
      leg.position.set(dx, 1.3, -0.05);
      leg.castShadow = true;
      hoarding.add(leg);
    }
    this.group.add(hoarding);

    const backMat = new THREE.MeshStandardMaterial({ color: 0x8a8f97, roughness: 0.6, metalness: 0.4 });
    const small = (kind: 'parking' | 'sos', size: number, x: number, y: number, z: number, ry: number) => {
      const t = canvasTexture(256, 256);
      const draw = () => {
        drawSmallSign(t.ctx, kind);
        t.texture.needsUpdate = true;
      };
      draw();
      this.redraw.push(draw);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshStandardMaterial({ map: t.texture, emissiveMap: t.texture, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.6 })
      );
      mesh.position.set(x, y, z);
      mesh.rotation.y = ry;
      // plain metal from behind
      const back = new THREE.Mesh(new THREE.PlaneGeometry(size, size), backMat);
      back.rotation.y = Math.PI;
      back.position.z = -0.01;
      mesh.add(back);
      this.group.add(mesh);
    };
    // P sign at the start of the lay-by faces the traffic arriving from behind
    small('parking', 0.95, LAYBY_X - 0.8, 2.25, LAYBY_Z0 - 6.05, Math.PI);
    // SOS badge on the emergency phone, towards the lay-by
    small('sos', 0.3, LAYBY_X - 0.75 + 0.185, 1.2, 15.5, Math.PI / 2);
  }

  /** Animated SIXT & Bavarian Rautenflaggen waving in the sunset breeze along the lay-by */
  private buildFlags(): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: '#eceef2', roughness: 0.4, metalness: 0.5 });
    const goldMat = new THREE.MeshStandardMaterial({ color: '#f4c542', roughness: 0.35, metalness: 0.7 });
    const windUniform = this.flagWind;

    const makeFlagMat = (kind: 'sixt' | 'bavaria'): THREE.MeshStandardMaterial => {
      const { ctx, texture } = canvasTexture(256, 160);
      const drawFlag = () => {
        if (kind === 'bavaria') {
          drawBavarianLozenges(ctx, 0, 0, 256, 160, 26, 1);
        } else {
          ctx.fillStyle = '#ff5f00';
          ctx.fillRect(0, 0, 256, 160);
          ctx.fillStyle = '#111216';
          ctx.fillRect(0, 126, 256, 34);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = '700 84px Oswald, "Arial Narrow", Arial, sans-serif';
          ctx.fillText('SIXT', 128, 70);
        }
        texture.needsUpdate = true;
      };
      drawFlag();
      if (kind === 'sixt') this.redraw.push(drawFlag);
      const mat = new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 0.75,
        metalness: 0,
        side: THREE.DoubleSide,
      });
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uFlagWind = windUniform;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uFlagWind;')
          .replace(
            '#include <beginnormal_vertex>',
            `
            float flagPhase = modelMatrix[3].x * 0.27 + modelMatrix[3].z * 0.19;
            float flagGust = 0.75 + 0.25 * sin(uFlagWind * 0.7 + flagPhase);
            float flagA1 = position.x * 4.2 - uFlagWind * 6.2 + flagPhase;
            float flagA2 = position.x * 9.0 - uFlagWind * 9.5 + position.y * 2.4 + flagPhase;
            float flagWave = 0.16 * sin(flagA1) + 0.07 * sin(flagA2);
            float flagZ = position.x * flagGust * flagWave;
            float flagDzDx = flagGust * (flagWave + position.x * (0.672 * cos(flagA1) + 0.63 * cos(flagA2)));
            float flagDzDy = flagGust * 0.168 * cos(flagA2);
            vec3 objectNormal = normalize(vec3(-flagDzDx, -flagDzDy, 1.0));
            `
          )
          .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += flagZ;');
      };
      mat.customProgramCacheKey = () => 'intro-flag-wind';
      return mat;
    };

    const sixtMat = makeFlagMat('sixt');
    const bavMat = makeFlagMat('bavaria');
    const poleGeo = new THREE.CylinderGeometry(0.045, 0.06, 6.2, 6);
    const finialGeo = new THREE.SphereGeometry(0.11, 6, 4);
    const clothGeo = new THREE.PlaneGeometry(2.1, 1.3, 14, 5);
    clothGeo.translate(1.05, 0, 0);
    clothGeo.computeBoundingSphere();
    clothGeo.boundingSphere!.radius += 0.6;

    const placements: Array<[number, number, 'sixt' | 'bavaria']> = [
      [LAYBY_X - 7.8, -17.5, 'sixt'],
      [LAYBY_X - 7.8, -3.5, 'bavaria'],
      [LAYBY_X - 6.9, 13.8, 'sixt'],
    ];
    for (const [fx, fz, kind] of placements) {
      const g = new THREE.Group();
      g.position.set(fx, 0, fz);
      g.rotation.y = 0.38;
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = 3.1;
      pole.castShadow = true;
      const finial = new THREE.Mesh(finialGeo, goldMat);
      finial.position.y = 6.28;
      const cloth = new THREE.Mesh(clothGeo, kind === 'sixt' ? sixtMat : bavMat);
      cloth.position.set(0.05, 5.4, 0);
      g.add(pole, finial, cloth);
      this.group.add(g);
    }
  }

  /** Soft golden-rose sunset dust motes & twilight fireflies drifting around the lay-by and palms */
  private buildAtmosphereMotes(): void {
    const rng = mulberry32(777);
    const count = 180;
    const positions = new Float32Array(count * 3);
    const base = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const phase = new Float32Array(count);
    const palette = [new THREE.Color('#ffd994'), new THREE.Color('#ff96cc'), new THREE.Color('#ff9452')];

    for (let i = 0; i < count; i++) {
      const x = -22 + rng() * 44;
      const y = 0.65 + rng() * 8.2;
      const z = -22 + rng() * 82;
      base[i * 3] = positions[i * 3] = x;
      base[i * 3 + 1] = positions[i * 3 + 1] = y;
      base[i * 3 + 2] = positions[i * 3 + 2] = z;
      const c = palette[i % palette.length];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
      phase[i] = rng() * Math.PI * 2;
    }

    const { ctx, texture } = canvasTexture(64, 64);
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.32, 'rgba(255,240,220,0.65)');
    grad.addColorStop(1, 'rgba(255,200,180,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    texture.needsUpdate = true;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.34,
      map: texture,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      toneMapped: false,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    this.group.add(points);
    this.motes = { points, base, phase };
  }

  /* ------------------------------------------------------------------ passing traffic */

  private buildTraffic(): void {
    const rng = mulberry32(99);
    const glass = new THREE.MeshStandardMaterial({ color: 0x15161c, roughness: 0.25, metalness: 0.6 });
    const tyre = new THREE.MeshStandardMaterial({ color: 0x121216, roughness: 0.9 });
    const head = new THREE.MeshBasicMaterial({ color: 0xfff1d0, toneMapped: false });
    const tail = new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false });
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    const lampGeo = new THREE.BoxGeometry(0.42, 0.13, 0.06);

    const kinds = [
      { len: 4.5, w: 1.84, body: 0.62, cabin: 0.56, cabinLen: 2.3, cabinAt: -0.25 }, // saloon
      { len: 4.7, w: 1.92, body: 0.78, cabin: 0.66, cabinLen: 3.0, cabinAt: -0.35 }, // SUV
      { len: 5.6, w: 2.0, body: 1.25, cabin: 0.75, cabinLen: 1.7, cabinAt: 1.5 }, // van
    ];
    const paints = [0xf3f1ec, 0x1b1c22, 0x9aa1ab, ORANGE, 0x2b4a7a, 0xf3f1ec, 0x7d2a2a, 0x1b1c22];
    const lanes: Array<{ x: number; dir: 1 | -1 }> = [
      { x: EDGE_LINE_X + LANE_W * 1.5, dir: 1 },
      { x: EDGE_LINE_X + LANE_W * 2.5, dir: 1 },
      { x: OPP_EDGE_X + LANE_W * 0.5, dir: -1 },
      { x: OPP_EDGE_X + LANE_W * 1.5, dir: -1 },
      { x: OPP_EDGE_X + LANE_W * 2.5, dir: -1 },
    ];
    const span = TUNNEL_END_Z - ROAD_Z0;
    paints.forEach((paint, i) => {
      const lane = lanes[i % lanes.length];
      const k = kinds[i % 3 === 2 ? 1 : paint === ORANGE ? 2 : i % 2];
      const group = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({ color: paint, roughness: 0.35, metalness: 0.5 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(k.w, k.body, k.len), bodyMat);
      body.position.y = 0.3 + k.body / 2;
      body.castShadow = true;
      const cabinGeo = new THREE.BoxGeometry(k.w * 0.9, k.cabin, k.cabinLen);
      // roof narrower and shorter than the belt line: raked screens instead of a box
      const cp = cabinGeo.getAttribute('position');
      for (let v = 0; v < cp.count; v++) {
        if (cp.getY(v) > 0) cp.setXYZ(v, cp.getX(v) * 0.86, cp.getY(v), cp.getZ(v) * (k.body > 1 ? 0.84 : 0.62) - (k.body > 1 ? 0.12 : 0.1));
      }
      cabinGeo.computeVertexNormals();
      const cabin = new THREE.Mesh(cabinGeo, glass);
      cabin.position.set(0, 0.3 + k.body + k.cabin / 2 - 0.02, k.cabinAt);
      cabin.castShadow = true;
      group.add(body, cabin);
      if (k.body > 1) {
        // van: the load space is painted, only the cab is glass
        const load = new THREE.Mesh(new THREE.BoxGeometry(k.w, k.cabin + 0.02, k.len - k.cabinLen - 0.5), bodyMat);
        load.position.set(0, 0.3 + k.body + k.cabin / 2 - 0.02, -(k.cabinLen + 0.5) / 2);
        load.castShadow = true;
        group.add(load);
      }
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const wheel = new THREE.Mesh(wheelGeo, tyre);
          wheel.position.set(sx * (k.w / 2 - 0.1), 0.34, sz * (k.len / 2 - 0.85));
          group.add(wheel);
        }
        const hl = new THREE.Mesh(lampGeo, head);
        hl.position.set(sx * (k.w / 2 - 0.33), 0.3 + k.body * 0.72, k.len / 2 + 0.02);
        const tl = new THREE.Mesh(lampGeo, tail);
        tl.position.set(sx * (k.w / 2 - 0.33), 0.3 + k.body * 0.78, -k.len / 2 - 0.02);
        group.add(hl, tl);
      }
      group.rotation.y = lane.dir === 1 ? 0 : Math.PI;
      const car: TrafficCar = {
        group,
        x: lane.x,
        z: ROAD_Z0 + ((i * 0.618 + rng() * 0.2) % 1) * span,
        speed: 25 + rng() * 9,
        dir: lane.dir,
        wheels: [],
      };
      group.position.set(car.x, 0, car.z);
      this.traffic.push(car);
      this.group.add(group);
    });
  }

  /* ------------------------------------------------------------------ runtime */

  /** Turns that city's gantry sign orange (null: all signs back to blue) */
  public setSelectedCity(id: string | null): void {
    if (id === this.selectedId) return;
    this.selectedId = id;
    for (const sign of this.signs) {
      drawCitySign(sign.ctx, sign.city, sign.city.id === id);
      sign.texture.needsUpdate = true;
      if (sign.city.id === id) sign.pulse = 1;
    }
  }

  /**
   * Swaps the stand-in traffic for real fleet cars (see TrafficCarModel): the same models the
   * player rents, each in three levels of detail that switch by distance to the camera.
   * The set takes ownership of the models and frees their baked levels when it is disposed.
   */
  public useTrafficModels(models: TrafficCarModel[]): void {
    if (this.disposed) {
      for (const m of models) m.dispose();
      return;
    }
    if (models.length === 0) return;
    this.trafficModels = models;
    const standIns = new Set<THREE.BufferGeometry | THREE.Material>();
    this.traffic.forEach((car, i) => {
      for (const child of [...car.group.children]) {
        child.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          standIns.add(o.geometry);
          standIns.add(o.material as THREE.Material);
        });
        car.group.remove(child);
      }
      // neighbours in the list drive in different lanes: spread the models so no two alike follow each other
      const instance = models[i % models.length].instantiate();
      for (const wheel of instance.wheels) wheel.rotation.order = 'YXZ';
      car.wheels = instance.wheels;
      car.group.add(instance.object);
      // geometry and materials in here belong to the fleet: dispose() must leave them alone
      car.group.userData.fleetModel = true;
    });
    for (const res of standIns) res.dispose();
    this.group.updateMatrixWorld(true);
  }

  /** Traffic cars with the detail level each one is drawn at right now (debug) */
  public getTrafficInfo(): Array<{ model: string; z: number; level: number; triangles?: [number, number, number] }> {
    return this.traffic.map((car) => {
      let level = -1;
      let model = 'stand-in';
      car.group.traverse((o) => {
        if (o instanceof THREE.LOD) level = o.getCurrentLevel();
        if (o.name.startsWith('Traffic_')) model = o.name.slice(8);
      });
      return { model, z: Math.round(car.z), level, triangles: this.trafficModels.find((m) => m.id === model)?.triangles };
    });
  }

  /** Take the traffic out of one lane (x in the set's frame): the closing shot drives down it */
  public clearLane(x: number): void {
    for (const car of this.traffic) {
      if (car.dir === 1 && Math.abs(car.x - x) < 2.6) car.group.visible = false;
    }
  }

  /** Centre of a city's sign (or of the whole gantry) in the set's frame */
  public getSignPosition(id: string | null, out = new THREE.Vector3()): THREE.Vector3 {
    const sign = this.signs.find((s) => s.city.id === id);
    if (sign) return out.copy(sign.pivot.position);
    const { x0, x1 } = this.gantrySpan();
    return out.set((x0 + x1) / 2, 6.65, GANTRY_Z);
  }

  public update(dt: number, time: number): void {
    for (const sign of this.signs) {
      const on = sign.city.id === this.selectedId;
      sign.glow += ((on ? 1 : 0) - sign.glow) * Math.min(1, dt * 6);
      sign.pulse = Math.max(0, sign.pulse - dt * 1.6);
      // the chosen sign swells for a moment, then keeps breathing a little
      const pop = Math.sin(sign.pulse * Math.PI) * 0.1;
      const breathe = on ? Math.sin(time * 2.4) * 0.006 : 0;
      sign.pivot.scale.setScalar(1 + pop + breathe);
      sign.material.emissiveIntensity = 0.34 + sign.glow * (0.2 + Math.sin(time * 2.4) * 0.05) + sign.pulse * 0.45;
    }
    const span = TUNNEL_END_Z - ROAD_Z0;
    for (const car of this.traffic) {
      car.z += car.speed * car.dir * dt;
      if (car.z > TUNNEL_END_Z) car.z -= span;
      else if (car.z < ROAD_Z0) car.z += span;
      car.group.position.z = car.z;
      // wheels turn on the near level; further away nobody can tell
      const spin = (car.speed / 0.34) * dt;
      for (const wheel of car.wheels) wheel.rotation.x += spin;
    }
    this.lamps.color.setRGB(1, 0.85, 0.63).multiplyScalar(0.94 + Math.sin(time * 9) * 0.03);
    this.fairyLights.color.setRGB(1, 0.88, 0.58).multiplyScalar(0.9 + Math.sin(time * 3.1) * 0.1);
    const beaconPulse = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(time * 3.6), 3);
    this.beaconMat.color.setRGB(1, 0.22, 0.28).multiplyScalar(beaconPulse * 1.35);
    this.flagWind.value = time;

    if (this.motes) {
      const pos = this.motes.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const { base, phase } = this.motes;
      for (let i = 0; i < phase.length; i++) {
        const p = phase[i];
        pos.setXYZ(
          i,
          base[i * 3] + Math.sin(time * 0.55 + p) * 0.65,
          base[i * 3 + 1] + Math.sin(time * 0.85 + p * 1.7) * 0.35,
          base[i * 3 + 2] + Math.cos(time * 0.42 + p * 1.3) * 0.55
        );
      }
      pos.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.disposed = true;
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    const collect = (o: THREE.Object3D): void => {
      // traffic built from fleet cars shares their geometry and materials: not ours to free
      if (o.userData.fleetModel) return;
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        geometries.add(o.geometry);
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m);
      }
      for (const child of o.children) collect(child);
    };
    collect(this.group);
    for (const model of this.trafficModels) model.dispose();
    this.trafficModels = [];
    for (const g of geometries) g.dispose();
    for (const m of materials) {
      const map = (m as THREE.MeshStandardMaterial).map;
      if (map) map.dispose();
      m.dispose();
    }
    this.group.removeFromParent();
    this.motes = null;
    this.signs.length = 0;
    this.traffic.length = 0;
    this.redraw.length = 0;
  }
}
