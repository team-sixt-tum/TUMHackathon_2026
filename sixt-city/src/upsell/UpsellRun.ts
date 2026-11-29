import * as THREE from 'three';
import type { PhysicsWorld } from '../engine/PhysicsWorld';
import { KIND_COLORS, RUN_BRANCHES, RUN_LAYOUT, UpsellItemDef, UpsellKind, shortPrice } from './upsellCatalog';
import { loadUpsellIcon } from './upsellIcons';
import { demoMode } from '../config/demoMode';

/** Road the upgrade run is laid out on (flat [x0, z0, x1, z1, ...] in drive direction) */
export interface UpsellRunPath {
  pts: number[];
  /** narrowest carriageway width in metres */
  width: number;
  /** carriageway width per path segment */
  widths?: number[];
  name: string;
  /** Optional exact start point of the Item Drive gate (Munich: Ludwigstraße / Rheinbergerstraße) */
  itemDriveStart?: { x: number; z: number };
  /** Optional exact end gate of the Item Drive (Munich: between the two LMU fountains, spanning full boulevard width) */
  itemDriveEnd?: { x: number; z: number; width?: number; dx?: number; dz?: number };
  /** Optional exact boulevard-centered placement for the Level 4 Insurance Point behind the Item Drive */
  insurancePoint?: { x: number; z: number; width?: number; dx?: number; dz?: number };
  /**
   * The finish line sits in a gateway the path drives through (Munich: the Siegestor's centre
   * arch) instead of under a free-standing arch. yaw: the gateway's local +Z points back down the run.
   */
  finishGate?: { x: number; z: number; yaw: number; depth: number; width: number; height: number };
  /** display name of the finish gateway (Munich: Siegestor, Berlin: Brandenburger Tor) */
  finishGateName?: string;
  /** side loops off the run (start and end on the run), -1 = left of the drive direction */
  branches?: Array<{ pts: number[]; side: -1 | 1 }>;
  /** distance from a point to the nearest car-road edge (negative = on the asphalt); keeps arch pylons off the road */
  roadClearance?: (x: number, z: number) => number;
}

interface Branch {
  sampler: PathSampler;
  side: -1 | 1;
  /** run progress where the loop leaves and rejoins */
  sFork: number;
  sMerge: number;
}

/** Item Drive ends this far before the Siegestor gateway, giving a clean Level 4 sprint to the finish line */
const GATE_FINISH_RUNOUT = 140;

/**
 * Invisible oriented bounding box spanning the Item Drive from Start Gate to End Gate.
 * Defines unambiguously whether a vehicle is currently inside the Item Drive (Level 3)
 * or has crossed past the End Gate into the Finish Sprint corridor (Level 4).
 */
export interface ItemDriveBox {
  /** Start Gate centre (along = 0) */
  x: number;
  z: number;
  /** Unit forward vector pointing from Start Gate towards End Gate */
  fx: number;
  fz: number;
  /** Distance between Start Gate and End Gate in metres */
  length: number;
  /** Half-width in metres covering the full boulevard carriageway and sidewalks */
  halfWidth: number;
}

export interface UpsellToken {
  id: number;
  key: string;
  gate: number;
  side: -1 | 1;
  s: number;
  x: number;
  z: number;
  root: THREE.Group;
  float: THREE.Group;
  chip: THREE.Mesh;
  halo: THREE.Mesh;
  beam: THREE.Mesh;
  ground: THREE.Mesh;
  label: THREE.Sprite;
  labelKey: string;
  phase: number;
  /** offered for the current car and not collected */
  available: boolean;
  state: 'idle' | 'collecting' | 'hidden';
  anim: number;
  /** red flash after a refused pickup */
  reject: number;
  /** the car is inside the pickup radius (one trigger per pass) */
  inside: boolean;
  /** easter egg: no light beam, shows up only close by, not on the map or in the counter */
  secret: boolean;
}

export interface UpsellPickup {
  token: UpsellToken;
}

/** A token booked by voice (Cara) rushing at the car */
interface FlyThrough {
  token: UpsellToken;
  /** 0..1 progress, negative while it waits for the one before it */
  t: number;
  onHit: () => void;
}

interface Burst {
  ring: THREE.Mesh;
  sparks: THREE.Points;
  vel: Float32Array;
  t: number;
  active: boolean;
}

const FLOAT_Y = 1.35;
const PICK_RADIUS = 2.35;
/** the damage-cover token sits in your lane on any street: a little more forgiving */
const COVER_RADIUS = 3.3;
const COVER_SCALE = 1.35;
const COVER_ID = 999;
/** dedicated Level 4 Insurance Point checkpoint right behind the Item Drive end gate */
const INSURANCE_POINT_RADIUS = 4.4;
const INSURANCE_POINT_SCALE = 1.65;
const INSURANCE_POINT_ID = 998;
const VIEW_DIST = 340;
const LABEL_DIST = 190;
/** easter-egg tokens only appear when you are already in their corner */
const SECRET_VIEW_DIST = 45;
const SECRET_LABEL_DIST = 22;
/** sign size in metres at close range; it grows with distance up to LABEL_GROW times */
const LABEL_W = 4.8;
const LABEL_H = 1.2;
const LABEL_GROW = 2.7;
const COLLECT_TIME = 0.5;
const BURST_TIME = 0.55;
/** voice-booked options: the token appears this far ahead and the car drives through it */
const FLY_AHEAD = 30;
const FLY_TIME = 0.85;
const FLY_STAGGER = 0.4;
/** gate number of voice-booked tokens: they are never picked up by position */
const FLY_GATE = -2;
/** Demo mode: no insurance on the Item Drive itself, only at the Insurance Point behind it */
const demoNoCover = (def: UpsellItemDef | undefined): boolean =>
  demoMode.get() && !!def && (def.kind === 'protection' || !!def.isProtectionAddon);

/** gate of an item moved to the end of the Item Drive (moveTokenToEnd) */
const LAST_GATE = 99;
const SPARKS = 18;

/* ------------------------------------------------------------------ textures */

/** Oswald / Anton / Mr Dafoe (the HUD & Vice City script fonts) may still be downloading when the first signs are drawn */
const fontsReady: Promise<unknown> =
  typeof document !== 'undefined' && document.fonts
    ? Promise.all([
        document.fonts.load('600 46px Oswald'),
        document.fonts.load('84px Anton'),
        document.fonts.load('400 154px "Mr Dafoe"'),
      ]).catch(() => undefined)
    : Promise.resolve();

function canvasTex(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
  usesText = false
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (usesText) {
    void fontsReady.then(() => {
      ctx.clearRect(0, 0, w, h);
      draw(ctx);
      t.needsUpdate = true;
    });
  }
  return t;
}

/** Vertical light beam: bright at the bottom, fading out upwards */
function beamTexture(): THREE.CanvasTexture {
  return canvasTex(8, 128, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.12)');
    g.addColorStop(0.85, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0.8)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8, 128);
  });
}

/** Ground halo: a soft disc with a crisp ring */
function groundTexture(): THREE.CanvasTexture {
  return canvasTex(128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.18)');
    g.addColorStop(0.8, 'rgba(255,255,255,0.05)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(64, 64, 50, 0, Math.PI * 2);
    ctx.stroke();
  });
}

function sparkTexture(): THREE.CanvasTexture {
  return canvasTex(32, 32, (ctx) => {
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.6)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
  });
}

/** Chip face: sleek dark studio glass disc, glowing rim, crisp 512px photorealistic product cutout */
function chipFaceTexture(def: UpsellItemDef): THREE.CanvasTexture {
  const color = KIND_COLORS[def.kind];
  const S = 512;
  const tex = canvasTex(S, S, (ctx) => drawChipFace(ctx, S, color, null, def));
  void Promise.all([loadUpsellIcon(def.icon, 2.2), fontsReady]).then(([img]) => {
    const ctx = (tex.image as HTMLCanvasElement).getContext('2d')!;
    drawChipFace(ctx, S, color, img, def);
    tex.needsUpdate = true;
  });
  return tex;
}

function drawChipFace(
  ctx: CanvasRenderingContext2D,
  S: number,
  color: string,
  icon: HTMLImageElement | null,
  def: UpsellItemDef
): void {
  ctx.clearRect(0, 0, S, S);
  // Subtle automotive studio backdrop so dark leather & metallic cutouts pop cleanly
  const g = ctx.createRadialGradient(S * 0.48, S * 0.42, S * 0.04, S / 2, S / 2, S * 0.48);
  g.addColorStop(0, '#3e4656');
  g.addColorStop(0.55, '#1d222c');
  g.addColorStop(1, '#0a0d13');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);

  // Soft studio highlight ring
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = S * 0.01;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S * 0.38, 0, Math.PI * 2);
  ctx.stroke();

  // Category glowing rim
  ctx.strokeStyle = color;
  ctx.lineWidth = S * 0.05;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S * 0.44, 0, Math.PI * 2);
  ctx.stroke();

  if (icon) {
    const k = def.kind === 'voucher' ? S * 0.56 : S * 0.68;
    const iw = icon.naturalWidth || icon.width || k;
    const ih = icon.naturalHeight || icon.height || k;
    const scale = Math.min(k / iw, k / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.72)';
    ctx.shadowBlur = S * 0.055;
    ctx.shadowOffsetY = S * 0.018;
    ctx.drawImage(icon, (S - dw) / 2, (S - dh) / 2 - (def.kind === 'voucher' ? S * 0.075 : 0), dw, dh);
    ctx.restore();
  }
  if (def.kind === 'voucher') {
    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(S * 0.145)}px Oswald, 'Arial Narrow', sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(`-${def.value}€`, S / 2, S * 0.855);
  }
}

/** Floating sign: name + price, GTA-style condensed type */
function labelTexture(def: UpsellItemDef, sub?: string): THREE.CanvasTexture {
  const W = 1024;
  const H = 256;
  return canvasTex(W, H, (ctx) => {
    const color = KIND_COLORS[def.kind];
    ctx.fillStyle = 'rgba(8,10,14,0.78)';
    roundRect(ctx, 10, 20, W - 20, H - 40, 34);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillRect(10 + 34, H - 30, W - 88, 8);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    // shrink long names to fit the plate
    let size = 104;
    ctx.font = `600 ${size}px Oswald, 'Arial Narrow', sans-serif`;
    const title = def.title.toUpperCase();
    while (size > 60 && ctx.measureText(title).width > W - 90) {
      size -= 4;
      ctx.font = `600 ${size}px Oswald, 'Arial Narrow', sans-serif`;
    }
    ctx.fillText(title, W / 2, 124);
    ctx.fillStyle = color;
    const line2 = sub ?? shortPrice(def).toUpperCase();
    let size2 = 64;
    ctx.font = `600 ${size2}px Oswald, 'Arial Narrow', sans-serif`;
    while (size2 > 40 && ctx.measureText(line2).width > W - 90) {
      size2 -= 3;
      ctx.font = `600 ${size2}px Oswald, 'Arial Narrow', sans-serif`;
    }
    ctx.fillText(line2, W / 2, 200);
  }, true);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Clean, tidy SIXT racing finish sign with a uniform black-and-white chequered surface */
function gtaFinishBannerTexture(): THREE.CanvasTexture {
  return canvasTex(1536, 320, (ctx) => {
    // 1. Uniform black-and-white racing chequered pattern cleanly filling the entire sign
    const cols = 24;
    const rows = 5;
    const sqW = 1536 / cols;
    const sqH = 320 / rows;
    for (let x = 0; x < cols; x++) {
      for (let y = 0; y < rows; y++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#e8eaee' : '#14161d';
        ctx.fillRect(x * sqW, y * sqH, sqW + 0.5, sqH + 0.5);
      }
    }

    // Clean SIXT orange outer border flush to the edges
    ctx.strokeStyle = '#ff5f00';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, 1522, 306);
  });
}

/** Motorsport SIXT-orange & carbon racing marquee banner for Item Drive gantries */
function bannerTexture(title: string, sub: string): THREE.CanvasTexture {
  return canvasTex(1024, 256, (ctx) => {
    // Deep matte-carbon racing backdrop
    const g = ctx.createLinearGradient(0, 0, 1024, 256);
    g.addColorStop(0, '#0d0f14');
    g.addColorStop(0.5, '#171922');
    g.addColorStop(1, '#0d0f14');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1024, 256);

    // Subtle angled motorsport stripes across the dark backdrop
    ctx.fillStyle = 'rgba(255, 95, 0, 0.06)';
    for (let x = -256; x < 1280; x += 44) {
      ctx.beginPath();
      ctx.moveTo(x, 256);
      ctx.lineTo(x + 18, 256);
      ctx.lineTo(x + 114, 0);
      ctx.lineTo(x + 96, 0);
      ctx.fill();
    }

    // Bold SIXT-orange speed chevrons framing left (>>>) and right (<<<) sides
    const drawChevron = (cx: number, dir: 1 | -1, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(cx, 30);
      ctx.lineTo(cx + dir * 28, 30);
      ctx.lineTo(cx + dir * 68, 128);
      ctx.lineTo(cx + dir * 28, 226);
      ctx.lineTo(cx, 226);
      ctx.lineTo(cx + dir * 40, 128);
      ctx.closePath();
      ctx.fill();
    };
    drawChevron(26, 1, '#ff5f00');
    drawChevron(68, 1, '#ff8c24');
    drawChevron(998, -1, '#ff5f00');
    drawChevron(956, -1, '#ff8c24');

    // Crisp SIXT-orange top & bottom racing accent bars
    ctx.fillStyle = '#ff5f00';
    ctx.fillRect(0, 0, 1024, 12);
    ctx.fillRect(0, 244, 1024, 12);

    // Subtle glowing amber inner hairline
    ctx.strokeStyle = 'rgba(255, 170, 60, 0.55)';
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 20, 988, 216);

    // Giant bold white GTA/Motorsport block headline centered vertically (no subtitle)
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const titleSize = title.length > 11 ? 130 : 156;
    ctx.font = `900 ${titleSize}px Anton, Impact, "Arial Black", sans-serif`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 16;
    ctx.strokeStyle = '#07080c';
    ctx.strokeText(title, 512, 134);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#ff5f00';
    ctx.strokeText(title, 512, 134);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(title, 512, 134);
    ctx.restore();
    void sub;
  }, true);
}

/* ------------------------------------------------------------------ path */

class PathSampler {
  private readonly cum: number[] = [0];
  public readonly length: number;

  constructor(private readonly p: number[]) {
    let acc = 0;
    for (let i = 0; i < p.length - 2; i += 2) {
      acc += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
      this.cum.push(acc);
    }
    this.length = acc;
  }

  public at(s: number): { x: number; z: number; dx: number; dz: number; seg: number } {
    const p = this.p;
    const c = this.cum;
    s = Math.max(0, Math.min(this.length, s));
    let i = 0;
    while (i < c.length - 2 && c[i + 1] < s) i++;
    const len = c[i + 1] - c[i] || 1e-6;
    const t = (s - c[i]) / len;
    const x1 = p[i * 2];
    const z1 = p[i * 2 + 1];
    const dx = (p[i * 2 + 2] - x1) / len;
    const dz = (p[i * 2 + 3] - z1) / len;
    return { x: x1 + dx * len * t, z: z1 + dz * len * t, dx, dz, seg: i };
  }

  /** arc length and signed lateral offset (right = +) of the closest point */
  public project(x: number, z: number): { s: number; lateral: number; dist: number } {
    const p = this.p;
    let best = { s: 0, lateral: 0, dist: Infinity };
    for (let i = 0; i < p.length - 2; i += 2) {
      const x1 = p[i];
      const z1 = p[i + 1];
      const dx = p[i + 2] - x1;
      const dz = p[i + 3] - z1;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - x1) * dx + (z - z1) * dz) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = x1 + dx * t;
      const pz = z1 + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.dist) {
        const len = Math.sqrt(l2) || 1e-6;
        // right of heading (dx, dz) is (-dz, dx)
        const lateral = ((x - px) * -dz + (z - pz) * dx) / len;
        best = { s: this.cum[i / 2] + len * t, lateral, dist: d };
      }
    }
    return best;
  }

  /** polyline from s0 to s1 (flat xz), sampled at the path vertices */
  public slice(s0: number, s1: number): number[] {
    const out: number[] = [];
    const a = this.at(s0);
    out.push(a.x, a.z);
    for (let i = 1; i < this.cum.length - 1; i++) {
      if (this.cum[i] > s0 && this.cum[i] < s1) out.push(this.p[i * 2], this.p[i * 2 + 1]);
    }
    const b = this.at(s1);
    out.push(b.x, b.z);
    return out;
  }
}

/**
 * Builds a CylinderGeometry whose top and bottom circular caps have upright, unmirrored UVs
 * when the mesh stands vertically via `chip.rotation.x = Math.PI / 2`.
 */
function createUprightChipGeometry(radius: number, thickness: number, segments: number): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(radius, radius, thickness, segments, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const idx = geo.index;
  if (idx) {
    const invD = 1 / (2 * radius);
    for (const g of geo.groups) {
      if (g.materialIndex !== 1 && g.materialIndex !== 2) continue;
      const isFront = g.materialIndex === 1;
      for (let i = g.start; i < g.start + g.count; i++) {
        const vi = idx.getX(i);
        const x = pos.getX(vi);
        const z = pos.getZ(vi);
        const u = isFront ? 0.5 + x * invD : 0.5 - x * invD;
        const v = 0.5 - z * invD;
        uv.setXY(vi, u, v);
      }
    }
    uv.needsUpdate = true;
  }
  return geo;
}

/* ------------------------------------------------------------------ run */

/**
 * The SIXT upgrade run: a two-lane gauntlet of floating booking options on a boulevard.
 * Drive through a token to add the option to the car's booking; steer around it to skip it.
 * Cheap to draw: shared geometry and materials, additive glow (no lights), distance culled.
 */
export class UpsellRun {
  public readonly group = new THREE.Group();
  public readonly tokens: UpsellToken[] = [];
  public readonly startS: number;
  public readonly itemDriveEndS: number;
  /** Dedicated Level 4 Insurance Point right behind the Item Drive end gate */
  public readonly insurancePointS: number;
  /** Exact world position & forward direction of the Item Drive end gate (used for crisp Level 3 -> 4 crossing) */
  public readonly itemDriveEndPlane: { x: number; z: number; dx: number; dz: number };
  /** Invisible oriented box around the Item Drive corridor (Start Gate -> End Gate) */
  public readonly itemDriveBox: ItemDriveBox;
  public readonly endS: number;
  private readonly firstGateS: number;
  private readonly lastGateS: number;
  private layoutSig = '';
  private nextDynamicTokenId = 500;
  private nextDynamicGate = 60;
  private readonly sampler: PathSampler;
  private readonly path: UpsellRunPath;

  private readonly chipGeo = createUprightChipGeometry(0.62, 0.16, 48);
  private readonly haloGeo = new THREE.TorusGeometry(0.86, 0.035, 8, 64);
  private readonly beamGeo = new THREE.CylinderGeometry(0.34, 0.5, 7, 24, 1, true);
  private readonly groundGeo = new THREE.PlaneGeometry(2.8, 2.8);
  private readonly sideMats = new Map<UpsellKind | 'reject', THREE.MeshBasicMaterial>();
  private readonly haloMats = new Map<UpsellKind, THREE.MeshBasicMaterial>();
  private readonly beamMats = new Map<UpsellKind, THREE.MeshBasicMaterial>();
  private readonly groundMats = new Map<UpsellKind, THREE.MeshBasicMaterial>();
  private readonly faceMats = new Map<string, THREE.MeshBasicMaterial>();
  private readonly labelMats = new Map<string, THREE.SpriteMaterial>();
  private readonly textures: THREE.Texture[] = [];
  private readonly beamTex = beamTexture();
  private readonly groundTex = groundTexture();
  private readonly sparkTex = sparkTexture();
  private readonly bursts: Burst[] = [];
  private catalog: Map<string, UpsellItemDef> = new Map();
  private readonly branches: Branch[] = [];
  /** roaming protection token that shows up on the road ahead after a crash */
  public readonly cover: UpsellToken;
  /** dedicated Level 4 blue Insurance Point bubble right behind the Item Drive end gate */
  public readonly insurancePoint: UpsellToken;
  /** 1: the cover offer is about to run out (token blinks) */
  public coverBlink = 0;
  /** token id currently targeted by proximity inspect ([I] Info): highlighted with a pulsing lock-on ring */
  public focusedTokenId: number | null = null;
  private time = 0;
  /** tokens for voice-booked options (not part of the run, never picked up by position) */
  private readonly flyPool: UpsellToken[] = [];
  private flying: FlyThrough[] = [];
  private readonly flyDir = new THREE.Vector3();
  /** Shared animated motorsport light materials for the Item Drive gantries */
  private readonly archChaseMats: THREE.MeshBasicMaterial[] = [];
  private readonly archPodMats: THREE.MeshBasicMaterial[] = [];
  private readonly archBeaconMats: THREE.MeshBasicMaterial[] = [];
  /** Waving blue flags flanking the Insurance Point */
  private readonly insuranceFlags: THREE.Mesh[] = [];

  constructor(scene: THREE.Scene, path: UpsellRunPath, physics?: PhysicsWorld) {
    this.path = path;
    this.sampler = new PathSampler(path.pts);
    this.group.name = 'UpsellRun';
    this.textures.push(this.beamTex, this.groundTex, this.sparkTex);

    const L = this.sampler.length;
    const gates = RUN_LAYOUT.length;
    this.startS = path.itemDriveStart
      ? this.sampler.project(path.itemDriveStart.x, path.itemDriveStart.z).s
      : Math.min(30, L * 0.08);
    const fg = path.finishGate;
    // finish line at the gateway's front face
    const finishFront = fg ? { x: fg.x + Math.sin(fg.yaw) * (fg.depth / 2 + 0.75), z: fg.z + Math.cos(fg.yaw) * (fg.depth / 2 + 0.75) } : null;
    this.endS = finishFront ? this.sampler.project(finishFront.x, finishFront.z).s : L - Math.min(20, L * 0.05);
    const defaultLastGateS = this.endS - (fg ? GATE_FINISH_RUNOUT : 0);
    let maxBranchMerge = defaultLastGateS;
    for (const b of path.branches ?? []) {
      const sampler = new PathSampler(b.pts);
      const a = this.sampler.project(b.pts[0], b.pts[1]).s;
      const z = this.sampler.project(b.pts[b.pts.length - 2], b.pts[b.pts.length - 1]).s;
      const sMerge = Math.max(a, z);
      maxBranchMerge = Math.max(maxBranchMerge, sMerge);
      this.branches.push({ sampler, side: b.side, sFork: Math.min(a, z), sMerge });
    }
    this.itemDriveEndS = path.itemDriveEnd
      ? Math.min(this.endS - 35, this.sampler.project(path.itemDriveEnd.x, path.itemDriveEnd.z).s)
      : Math.min(this.endS - 35, Math.max(defaultLastGateS + 14, maxBranchMerge + 8));
    this.insurancePointS = path.insurancePoint
      ? this.sampler.project(path.insurancePoint.x, path.insurancePoint.z).s
      : Math.min(this.endS - 28, this.itemDriveEndS + 34);
    const endSample = this.sampler.at(this.itemDriveEndS);
    this.itemDriveEndPlane = {
      x: path.itemDriveEnd?.x ?? endSample.x,
      z: path.itemDriveEnd?.z ?? endSample.z,
      dx: path.itemDriveEnd?.dx ?? endSample.dx,
      dz: path.itemDriveEnd?.dz ?? endSample.dz,
    };
    const startSample = this.sampler.at(this.startS);
    const startX = path.itemDriveStart?.x ?? startSample.x;
    const startZ = path.itemDriveStart?.z ?? startSample.z;
    const bdx = this.itemDriveEndPlane.x - startX;
    const bdz = this.itemDriveEndPlane.z - startZ;
    const boxLen = Math.max(1, Math.hypot(bdx, bdz));
    const maxRoadW = path.widths?.length ? Math.max(path.width, ...path.widths) : path.width;
    this.itemDriveBox = {
      x: startX,
      z: startZ,
      fx: bdx / boxLen,
      fz: bdz / boxLen,
      length: boxLen,
      halfWidth: Math.max(22, maxRoadW * 0.5 + 10),
    };
    // Distribute all extras evenly between the Start Gate (Rheinbergerstraße) and End Gate (behind LMU)
    // first item well past the start gate: the driver has time to line up for it
    this.firstGateS = this.startS + 55;
    this.lastGateS = Math.max(this.firstGateS + 80, this.itemDriveEndS - 26);
    const spacing = (this.lastGateS - this.firstGateS) / Math.max(1, gates - 1);
    const gateS = (gate: number) => this.firstGateS + gate * spacing;

    for (const kind of ['extra', 'protection', 'voucher'] as UpsellKind[]) {
      const c = new THREE.Color(KIND_COLORS[kind]);
      this.sideMats.set(kind, new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(2.4), toneMapped: false }));
      this.haloMats.set(
        kind,
        new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(2.2), toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      this.beamMats.set(
        kind,
        new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(0.42), map: this.beamTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })
      );
      this.groundMats.set(
        kind,
        new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(1.4), map: this.groundTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4 })
      );
    }
    this.sideMats.set('reject', new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a3a').multiplyScalar(2.6), toneMapped: false }));

    RUN_LAYOUT.forEach((pair, gate) => {
      pair.forEach((key, li) => {
        if (!key) return;
        const side: -1 | 1 = li === 0 ? -1 : 1;
        const pairRow = !!pair[0] && !!pair[1];
        const s = gateS(gate);
        const p = this.sampler.at(s);
        const half = (path.widths?.[p.seg] ?? path.width) / 2;
        const lane = pairRow ? Math.min(4.6, Math.max(2.1, half * 0.5)) : Math.min(3.4, Math.max(1.4, half * 0.38));
        const x = p.x + -p.dz * side * lane;
        const z = p.z + p.dx * side * lane;
        this.tokens.push(this.createToken(gate * 2 + li, key, gate, side, s, x, z));
      });
    });

    // Initialize shared animated motorsport gantry light materials (zero custom shaders!)
    for (let i = 0; i < 6; i++) {
      this.archChaseMats.push(new THREE.MeshBasicMaterial({ color: '#ff5f00', toneMapped: false }));
    }
    for (let i = 0; i < 5; i++) {
      this.archPodMats.push(new THREE.MeshBasicMaterial({ color: '#ff8a1f', toneMapped: false }));
    }
    for (let i = 0; i < 2; i++) {
      this.archBeaconMats.push(new THREE.MeshBasicMaterial({ color: '#ffaa22', toneMapped: false }));
    }

    this.buildArch(this.startS, 'ITEM DRIVE', 'COLLECT UPGRADES  •  Q TO DROP', physics);
    this.buildArch(
      this.itemDriveEndS,
      'ITEM DRIVE END',
      'INSURANCE POINT AHEAD',
      physics,
      path.itemDriveEnd
        ? {
            x: path.itemDriveEnd.x,
            z: path.itemDriveEnd.z,
            width: path.itemDriveEnd.width,
            dx: path.itemDriveEnd.dx,
            dz: path.itemDriveEnd.dz,
          }
        : undefined
    );
    this.buildInsurancePoint(this.insurancePointS, path.insurancePoint);
    // side-loop tokens on the loop's centre line, spread evenly
    this.branches.forEach((b, bi) => {
      const items = RUN_BRANCHES[b.side < 0 ? 'left' : 'right'];
      items.forEach((item, k) => {
        // default: right after the turn-off, so it can be seen from the main road before the fork
        const t = item.at ?? Math.min(0.85, 22 / b.sampler.length + k * 0.22);
        const q = b.sampler.at(b.sampler.length * t);
        const s = b.sFork + (b.sMerge - b.sFork) * t;
        const tk = this.createToken(100 + bi * 10 + k, item.key, 100 + bi, b.side, s, q.x, q.z);
        if (item.secret) {
          tk.secret = true;
          tk.beam.visible = false;
        }
        this.tokens.push(tk);
      });
    });

    if (fg) this.buildGateFinish(fg);
    else this.buildArch(this.endS, 'FINISH TO BOOK', 'SIXT  •  BLAU WEISS CITY', physics);
    this.cover = this.createToken(COVER_ID, 'pkg:2', -1, 1, 0, 0, 0);
    this.cover.root.scale.setScalar(COVER_SCALE);
    this.cover.label.center.set(0.5, 0.5);

    const ipSample = this.sampler.at(this.insurancePointS);
    const ipX = path.insurancePoint?.x ?? ipSample.x;
    const ipZ = path.insurancePoint?.z ?? ipSample.z;
    this.insurancePoint = this.createToken(INSURANCE_POINT_ID, 'pkg:3', -1, 1, this.insurancePointS, ipX, ipZ);
    this.insurancePoint.root.scale.setScalar(INSURANCE_POINT_SCALE);
    this.insurancePoint.label.center.set(0.5, 0.5);
    for (let i = 0; i < 4; i++) this.bursts.push(this.createBurst());
    this.group.visible = false;
    scene.add(this.group);
  }

  private createToken(id: number, key: string, gate: number, side: -1 | 1, s: number, x: number, z: number): UpsellToken {
    const kind: UpsellKind = key.startsWith('voucher') ? 'voucher' : key.startsWith('pkg') ? 'protection' : 'extra';
    const root = new THREE.Group();
    root.position.set(x, 0, z);
    const float = new THREE.Group();
    float.position.y = FLOAT_Y;
    root.add(float);

    const chip = new THREE.Mesh(this.chipGeo, [this.sideMats.get(kind)!, this.sideMats.get(kind)!, this.sideMats.get(kind)!]);
    chip.rotation.x = Math.PI / 2;
    float.add(chip);
    const halo = new THREE.Mesh(this.haloGeo, this.haloMats.get(kind)!);
    halo.name = 'halo';
    float.add(halo);

    const beam = new THREE.Mesh(this.beamGeo, this.beamMats.get(kind)!);
    beam.position.y = 3.5;
    beam.renderOrder = 2;
    root.add(beam);
    const ground = new THREE.Mesh(this.groundGeo, this.groundMats.get(kind)!);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0.04;
    ground.renderOrder = 1;
    root.add(ground);

    const label = new THREE.Sprite();
    label.position.y = FLOAT_Y + 1.75;
    label.scale.set(LABEL_W, LABEL_H, 1);
    // pushed towards its own side so the two signs of a gate do not overlap
    label.center.set(side < 0 ? 0.66 : 0.34, 0.5);
    label.renderOrder = 3;
    root.add(label);

    for (const o of [chip, halo, beam, ground, label]) o.castShadow = o.receiveShadow = false;
    this.group.add(root);
    return {
      id, key, gate, side, s, x, z, root, float, chip, halo, beam, ground, label,
      labelKey: '', phase: id * 1.7, available: false, state: 'hidden', anim: 0, reject: 0, inside: false, secret: false,
    };
  }

  /**
   * Motorsport SIXT-Orange & matte-carbon steel truss gantry with animated chasing LED pillars,
   * 5-pod F1 race light cluster, and alternating wing-tip strobe beacons (distinct from the Art-Deco park arches).
   */
  private buildArch(
    s: number,
    title: string,
    sub: string,
    physics?: PhysicsWorld,
    override?: { x: number; z: number; width?: number; dx?: number; dz?: number }
  ): void {
    const p = this.sampler.at(s);
    let ax = override?.x ?? p.x;
    let az = override?.z ?? p.z;
    let adx = override?.dx ?? p.dx;
    let adz = override?.dz ?? p.dz;

    const roadW = override?.width ?? this.path.widths?.[p.seg] ?? this.path.width;
    // both pylons (1.6 m footprint) must stand on the pavement, clear of every road edge including
    // junction mouths, so cars never drive into them: widen the arch a little and, if that is not
    // enough (gate right on a junction), slide it a few metres along the run
    const baseSpan = Math.max(15.2, roadW + 2.2);
    let span = baseSpan;
    const clearance = this.path.roadClearance;
    if (clearance) {
      const pylonsClear = (x: number, z: number, dx: number, dz: number, w: number) =>
        [-1, 1].every((sx) => clearance(x + dz * (w / 2) * sx, z - dx * (w / 2) * sx) >= 1.3);
      const shifts = override ? [0] : [0, 2, -2, 4, -4, 6, -6, 8, -8, 10, -10, 12, -12, 14, -14, 16, -16, 18, -18, 20, -20];
      search: for (const ds of shifts) {
        const q = ds === 0 ? { x: ax, z: az, dx: adx, dz: adz } : this.sampler.at(Math.min(this.sampler.length, Math.max(0, s + ds)));
        for (let w = baseSpan; w <= baseSpan + 4; w += 0.5) {
          if (pylonsClear(q.x, q.z, q.dx, q.dz, w)) {
            ax = q.x;
            az = q.z;
            adx = q.dx;
            adz = q.dz;
            span = w;
            break search;
          }
        }
      }
    }
    const yaw = Math.atan2(adx, adz);
    const halfSpan = span * 0.5;
    const height = 8.4;

    const arch = new THREE.Group();
    arch.position.set(ax, 0, az);
    arch.rotation.y = yaw;

    const carbonSteel = new THREE.MeshStandardMaterial({ color: '#151820', roughness: 0.45, metalness: 0.65 });
    const darkTrim = new THREE.MeshStandardMaterial({ color: '#242936', roughness: 0.5, metalness: 0.55 });
    const sixtOrange = new THREE.MeshStandardMaterial({
      color: '#ff640a',
      emissive: '#ff5500',
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.2,
    });

    // Local +X rotated by yaw = atan2(adx, adz) maps to world (adz, -adx)
    const rx = adz;
    const rz = -adx;

    // 1. Twin steel motorsport truss towers (no flags, sharp racing look)
    const strutGeo = new THREE.BoxGeometry(0.32, height, 0.32);
    const rungGeo = new THREE.BoxGeometry(1.1, 0.16, 0.24);
    const braceGeo = new THREE.BoxGeometry(1.45, 0.12, 0.16);
    const ledGeo = new THREE.BoxGeometry(0.16, 0.82, 0.46);
    const beaconGeo = new THREE.CylinderGeometry(0.22, 0.26, 0.34, 10);

    for (const sx of [-1, 1]) {
      const px = sx * halfSpan;

      // Heavy bolted dark footplate + orange safety plinth
      const foot = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.45, 1.5), carbonSteel);
      foot.position.set(px, 0.225, 0);
      foot.castShadow = true;
      arch.add(foot);
      const footTrim = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.14, 1.56), sixtOrange);
      footTrim.position.set(px, 0.52, 0);
      arch.add(footTrim);

      // Front & rear outer/inner truss legs (4 vertical steel posts per tower)
      for (const lx of [-0.46, 0.46]) {
        for (const lz of [-0.42, 0.42]) {
          const post = new THREE.Mesh(strutGeo, carbonSteel);
          post.position.set(px + lx, height * 0.5, lz);
          post.castShadow = true;
          arch.add(post);
        }
      }

      // Horizontal steel rungs + crisp SIXT-orange diagonal X-braces up the tower
      for (let tier = 0; tier < 4; tier++) {
        const ty = 1.45 + tier * 1.65;
        for (const lz of [-0.42, 0.42]) {
          const rung = new THREE.Mesh(rungGeo, darkTrim);
          rung.position.set(px, ty + 0.82, lz);
          arch.add(rung);
          const diag = new THREE.Mesh(braceGeo, sixtOrange);
          diag.position.set(px, ty, lz);
          diag.rotation.z = (tier % 2 === 0 ? 1 : -1) * 0.78;
          arch.add(diag);
        }
      }

      // 6 vertical animated chasing LED light segments facing the roadway
      for (let i = 0; i < 6; i++) {
        const led = new THREE.Mesh(ledGeo, this.archChaseMats[i]);
        led.position.set(px - sx * 0.62, 1.15 + i * 1.12, 0);
        arch.add(led);
      }

      // Aggressive cantilevered SIXT-orange racing wing-fin jutting outward from top corner
      const wing = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.42, 0.95), sixtOrange);
      wing.position.set(px + sx * 1.1, height + 0.28, 0);
      wing.rotation.z = sx * 0.26;
      arch.add(wing);

      // Blinking amber/orange marshal beacon atop each outer wing tip
      const beaconHood = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.16, 10), carbonSteel);
      beaconHood.position.set(px + sx * 1.8, height + 0.66, 0);
      arch.add(beaconHood);
      const beacon = new THREE.Mesh(beaconGeo, this.archBeaconMats[sx < 0 ? 0 : 1]);
      beacon.position.set(px + sx * 1.8, height + 0.9, 0);
      arch.add(beacon);

      // Sidewalk pylon collider (completely clear of the roadway)
      const wx = ax + rx * px;
      const wz = az + rz * px;
      physics?.addStaticBox(wx, height * 0.5, wz, 0.85, height * 0.5, 0.8, 0.5, 0.05, yaw);
    }

    // 2. Overhead matte-carbon steel gantry beam + SIXT-orange tubular truss rails (clearance > 6.6 m)
    const beamY = height - 0.6;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 1.8, 2.25, 1.1), carbonSteel);
    beam.position.set(0, beamY, 0);
    beam.castShadow = true;
    arch.add(beam);

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(span + 2.3, 0.26, 1.3), sixtOrange);
    topRail.position.set(0, beamY + 1.22, 0);
    arch.add(topRail);

    const botRail = new THREE.Mesh(new THREE.BoxGeometry(span + 1.7, 0.2, 1.26), sixtOrange);
    botRail.position.set(0, beamY - 1.2, 0);
    arch.add(botRail);

    // 3. F1 / Street-Race 5-Light Chasing Start-Pod Cluster mounted along the top crest (visible from BOTH sides!)
    const podBar = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.42, 0.85), carbonSteel);
    podBar.position.set(0, beamY + 1.68, 0);
    arch.add(podBar);
    const podHoodGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.95, 14);
    podHoodGeo.rotateX(Math.PI / 2);
    const podLensGeo = new THREE.CylinderGeometry(0.28, 0.28, 1.02, 14);
    podLensGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 5; i++) {
      const xOff = (i - 2) * 1.32;
      const hood = new THREE.Mesh(podHoodGeo, darkTrim);
      hood.position.set(xOff, beamY + 1.82, 0);
      arch.add(hood);
      const lens = new THREE.Mesh(podLensGeo, this.archPodMats[i]);
      lens.position.set(xOff, beamY + 1.82, 0);
      arch.add(lens);
    }

    // 4. Crisp double-sided SIXT Motorsport marquee board (below bloom threshold for sharp legibility)
    const tex = bannerTexture(title, sub);
    this.textures.push(tex);
    const bannerMat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color('#d0d2da') });
    const board = new THREE.Mesh(new THREE.BoxGeometry(Math.min(14.0, span - 1.2), 2.02, 1.22), [
      carbonSteel,
      carbonSteel,
      carbonSteel,
      carbonSteel,
      bannerMat,
      bannerMat,
    ]);
    board.position.set(0, beamY, 0);
    arch.add(board);

    // 5. Crisp SIXT-orange threshold racing stripe across the asphalt
    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(span - 1.8, 0.6),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ff6a00'),
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      })
    );
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.03;
    arch.add(line);

    this.group.add(arch);
  }

  /**
   * Level 4 Insurance Point landmark: twin dark-carbon poles with glowing protection-blue
   * waving flags ("INSURANCE POINT") and a crisp blue asphalt stripe flanking the big blue bubble.
   */
  private buildInsurancePoint(
    s: number,
    override?: { x: number; z: number; width?: number; dx?: number; dz?: number }
  ): void {
    const p = this.sampler.at(s);
    const ix = override?.x ?? p.x;
    const iz = override?.z ?? p.z;
    const idx = override?.dx ?? p.dx;
    const idz = override?.dz ?? p.dz;
    const yaw = Math.atan2(idx, idz);
    const roadW = override?.width ?? this.path.widths?.[p.seg] ?? this.path.width;
    const halfSpan = Math.max(7.2, roadW * 0.5 + 1.0);

    const g = new THREE.Group();
    g.position.set(ix, 0, iz);
    g.rotation.y = yaw;

    const poleMat = new THREE.MeshStandardMaterial({ color: '#151923', roughness: 0.4, metalness: 0.72 });
    const blueGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color('#2fd2ff').multiplyScalar(1.7), toneMapped: false });
    const flagTex = canvasTex(
      512,
      1024,
      (ctx) => {
        const grad = ctx.createLinearGradient(0, 0, 0, 1024);
        grad.addColorStop(0, '#0a2234');
        grad.addColorStop(0.5, '#0e324a');
        grad.addColorStop(1, '#081826');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 512, 1024);

        // Glowing cyan border & motorsport stripes
        ctx.strokeStyle = '#2fd2ff';
        ctx.lineWidth = 20;
        ctx.strokeRect(10, 10, 492, 1004);
        ctx.fillStyle = '#2fd2ff';
        ctx.fillRect(0, 0, 512, 26);
        ctx.fillRect(0, 998, 512, 26);

        // Shield icon at top
        ctx.save();
        ctx.translate(256, 220);
        ctx.beginPath();
        ctx.moveTo(0, -108);
        ctx.lineTo(94, -68);
        ctx.lineTo(84, 34);
        ctx.quadraticCurveTo(60, 96, 0, 128);
        ctx.quadraticCurveTo(-60, 96, -84, 34);
        ctx.lineTo(-94, -68);
        ctx.closePath();
        ctx.fillStyle = 'rgba(47, 210, 255, 0.22)';
        ctx.fill();
        ctx.lineWidth = 14;
        ctx.strokeStyle = '#2fd2ff';
        ctx.stroke();
        // Checkmark inside shield
        ctx.beginPath();
        ctx.moveTo(-36, 4);
        ctx.lineTo(-8, 34);
        ctx.lineTo(44, -28);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 18;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.restore();

        // Bold vertical-stacked label
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '900 84px Anton, Impact, sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText('SIXT', 256, 468);
        ctx.font = '800 72px Oswald, "Arial Narrow", sans-serif';
        ctx.fillStyle = '#2fd2ff';
        ctx.fillText('INSURANCE', 256, 596);
        ctx.font = '800 72px Oswald, "Arial Narrow", sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText('POINT', 256, 690);

        // Bottom accent bar
        ctx.fillStyle = 'rgba(47, 210, 255, 0.35)';
        ctx.fillRect(80, 775, 352, 8);
        ctx.font = '700 44px Oswald, "Arial Narrow", sans-serif';
        ctx.fillStyle = '#9beaff';
        ctx.fillText('COMPARE & SAVE', 256, 855);
      },
      true
    );
    this.textures.push(flagTex);
    const flagMat = new THREE.MeshBasicMaterial({
      map: flagTex,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const poleGeo = new THREE.CylinderGeometry(0.11, 0.14, 7.2, 10);
    const baseGeo = new THREE.CylinderGeometry(0.42, 0.5, 0.32, 12);
    const ringGeo = new THREE.TorusGeometry(0.24, 0.045, 8, 20);
    const armGeo = new THREE.BoxGeometry(1.65, 0.08, 0.08);
    const flagGeo = new THREE.PlaneGeometry(1.5, 3.0);

    for (const sx of [-1, 1]) {
      const px = sx * halfSpan;
      const base = new THREE.Mesh(baseGeo, poleMat);
      base.position.set(px, 0.16, 0);
      g.add(base);

      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(px, 3.6, 0);
      g.add(pole);

      const topRing = new THREE.Mesh(ringGeo, blueGlow);
      topRing.rotation.x = Math.PI / 2;
      topRing.position.set(px, 7.1, 0);
      g.add(topRing);

      const midRing = new THREE.Mesh(ringGeo, blueGlow);
      midRing.rotation.x = Math.PI / 2;
      midRing.position.set(px, 3.6, 0);
      g.add(midRing);

      // Horizontal banner arm extending inward toward the street
      const inward = -sx;
      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(px + inward * 0.82, 6.85, 0);
      g.add(arm);

      const flag = new THREE.Mesh(flagGeo, flagMat);
      flag.position.set(px + inward * 0.85, 5.25, 0);
      g.add(flag);
      this.insuranceFlags.push(flag);
    }

    // Crisp blue asphalt threshold line across the boulevard
    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(halfSpan * 2 - 1.2, 0.65),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#2fd2ff'),
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      })
    );
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.032;
    g.add(line);

    for (const o of g.children) o.castShadow = false;
    this.group.add(g);
  }

  /** Tidy, symmetrical chequered finish banners & giant chequered finish line on BOTH front and back of the Siegestor */
  private buildGateFinish(fg: NonNullable<UpsellRunPath['finishGate']>): void {
    const gate = new THREE.Group();
    gate.position.set(fg.x, 0, fg.z);
    gate.rotation.y = fg.yaw;
    // Clear of both south (+Z) and north (-Z) Corinthian columns
    const faceZ = fg.depth / 2 + 1.75;

    // 1. Tidy uniform chequered finish sign mounted symmetrically on BOTH front & back!
    const tex = gtaFinishBannerTexture();
    this.textures.push(tex);
    const bannerMat = new THREE.MeshBasicMaterial({
      map: tex,
      color: new THREE.Color('#c8cad2'),
    });
    const darkHousing = new THREE.MeshStandardMaterial({ color: '#15171d', roughness: 0.55, metalness: 0.35 });
    const neonOrange = new THREE.MeshStandardMaterial({ color: '#ff6a00', emissive: '#ff5f00', emissiveIntensity: 0.85, roughness: 0.3 });

    const bw = 17.6;
    const bh = 3.65;
    const by = 9.4;

    const backingGeo = new THREE.BoxGeometry(bw + 0.3, bh + 0.28, 0.32);
    const faceGeo = new THREE.PlaneGeometry(bw, bh);
    const railGeo = new THREE.BoxGeometry(bw + 0.32, 0.2, 0.4);
    const tieGeo = new THREE.BoxGeometry(0.24, 0.24, 1.9);

    for (const side of [1, -1]) {
      const z = side * faceZ;

      const backing = new THREE.Mesh(backingGeo, darkHousing);
      backing.position.set(0, by, z);
      gate.add(backing);

      const face = new THREE.Mesh(faceGeo, bannerMat);
      face.position.set(0, by, z + side * 0.17);
      if (side < 0) face.rotation.y = Math.PI;
      gate.add(face);

      // Flush SIXT-orange top & bottom frame rails (exact housing width — clean & tidy)
      const topRail = new THREE.Mesh(railGeo, neonOrange);
      topRail.position.set(0, by + bh / 2 + 0.18, z);
      gate.add(topRail);

      const botRail = new THREE.Mesh(railGeo, neonOrange);
      botRail.position.set(0, by - bh / 2 - 0.18, z);
      gate.add(botRail);

      for (const sx of [-1, 1]) {
        const tie = new THREE.Mesh(tieGeo, darkHousing);
        tie.position.set(sx * 7.4, by, z - side * 0.95);
        gate.add(tie);
      }
    }

    // 2. Crisp SIXT-orange glowing arch jambs on BOTH south & north entrances
    const jamb = new THREE.BoxGeometry(0.18, fg.height - 0.3, 0.18);
    for (const side of [1, -1]) {
      for (const sx of [-1, 1]) {
        const strip = new THREE.Mesh(jamb, neonOrange);
        strip.position.set(sx * (fg.width / 2 - 0.08), (fg.height - 0.3) / 2, side * (fg.depth / 2 + 0.1));
        gate.add(strip);
      }
    }

    // 3. Pure black-and-white chequered finish line on BOTH front & back + running straight through the center arch
    const chk = canvasTex(512, 128, (ctx) => {
      const cols = 16;
      const rows = 4;
      const cw = 512 / cols;
      const ch = 128 / rows;
      for (let x = 0; x < cols; x++) {
        for (let y = 0; y < rows; y++) {
          ctx.fillStyle = (x + y) % 2 ? '#12141a' : '#e8eaee';
          ctx.fillRect(x * cw, y * ch, cw, ch);
        }
      }
    });
    this.textures.push(chk);
    const chkMat = new THREE.MeshBasicMaterial({
      map: chk,
      color: new THREE.Color('#d2d4dc'),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });

    const lineGeo = new THREE.PlaneGeometry(16.4, 4.0);
    for (const side of [1, -1]) {
      const finishLine = new THREE.Mesh(lineGeo, chkMat);
      finishLine.rotation.x = -Math.PI / 2;
      finishLine.position.set(0, 0.035, side * (faceZ + 1.5));
      finishLine.renderOrder = 8;
      gate.add(finishLine);
    }

    // Matching chequered carpet cleanly connecting both lines right through the open center arch
    const archCarpet = new THREE.Mesh(new THREE.PlaneGeometry(fg.width - 0.2, fg.depth + 2.6), chkMat);
    archCarpet.rotation.x = -Math.PI / 2;
    archCarpet.position.set(0, 0.032, 0);
    archCarpet.renderOrder = 8;
    gate.add(archCarpet);

    for (const o of gate.children) o.castShadow = false;
    this.group.add(gate);
  }

  private createBurst(): Burst {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 0.95, 48),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })
    );
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    const sparks = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 0.32, map: this.sparkTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
    );
    ring.visible = sparks.visible = false;
    ring.frustumCulled = sparks.frustumCulled = false;
    this.group.add(ring, sparks);
    return { ring, sparks, vel: new Float32Array(SPARKS * 3), t: 0, active: false };
  }

  private fireBurst(token: UpsellToken, kind: UpsellKind | 'reject'): void {
    const b = this.bursts.find((x) => !x.active) ?? this.bursts[0];
    b.active = true;
    b.t = 0;
    const color = new THREE.Color(kind === 'reject' ? '#ff2a3a' : KIND_COLORS[kind]).multiplyScalar(2.4);
    (b.ring.material as THREE.MeshBasicMaterial).color.copy(color);
    (b.sparks.material as THREE.PointsMaterial).color.copy(color);
    const wx = token.x;
    const wy = token.float.position.y;
    const wz = token.z;
    b.ring.position.set(wx, wy, wz);
    const pos = b.sparks.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < SPARKS; i++) {
      pos.setXYZ(i, wx, wy, wz);
      const a = (i / SPARKS) * Math.PI * 2;
      const up = 2 + Math.random() * 3;
      const sp = 3 + Math.random() * 3;
      b.vel[i * 3] = Math.cos(a) * sp;
      b.vel[i * 3 + 1] = up;
      b.vel[i * 3 + 2] = Math.sin(a) * sp;
    }
    pos.needsUpdate = true;
    b.ring.visible = b.sparks.visible = true;
  }

  /** Item definitions of the car you sit in (live MCP prices and only the options its offer has) */
  /** isTaken: collected from this token, or the car already has this option (or a better one) */
  public setCatalog(catalog: Map<string, UpsellItemDef>, isTaken: (tokenId: number, key: string) => boolean): void {
    this.catalog = catalog;
    // Dynamically spawn road tokens for any live MCP add-ons not pre-placed in RUN_LAYOUT
    for (const [key, def] of catalog) {
      if (def.kind !== 'extra') continue;
      if (this.tokens.some((t) => t.key === key)) continue;
      const gate = this.nextDynamicGate++;
      const side: -1 | 1 = gate % 2 === 0 ? -1 : 1;
      const p = this.sampler.at(this.firstGateS);
      this.tokens.push(this.createToken(this.nextDynamicTokenId++, key, gate, side, this.firstGateS, p.x, p.z));
    }
    this.layoutForCatalog(catalog);
    for (const t of this.tokens) {
      const def = catalog.get(t.key);
      const wasAvailable = t.available;
      t.available = !!def && !isTaken(t.id, t.key) && !demoNoCover(def);
      if (def) this.applyDef(t, def);
      if (t.available && !wasAvailable && t.state !== 'collecting') {
        t.state = 'idle';
        t.anim = 0;
        // a dropped upgrade only re-arms once the car has driven away from it
        t.inside = true;
        t.float.scale.setScalar(1);
        t.beam.scale.set(1, 1, 1);
        t.ground.scale.setScalar(1);
      }
      // collected, not offered for this car (it may already have it built in) or no car: off the road
      if (!t.available && t.state === 'idle') t.state = 'hidden';
    }
  }

  /**
   * Evenly spaces all items available for the current car along the Ludwigstraße Item Drive
   * (Rheinbergerstraße -> behind LMU), so there are no duplicates and no empty gaps.
   * Keyed by catalog membership (not collection state) so items never shift mid-drive.
   */
  private layoutForCatalog(catalog: Map<string, UpsellItemDef>): void {
    if (!catalog.size) return;
    const activeByGate = new Map<number, UpsellToken[]>();
    for (const t of this.tokens) {
      if (!catalog.has(t.key) || demoNoCover(catalog.get(t.key))) continue;
      let list = activeByGate.get(t.gate);
      if (!list) activeByGate.set(t.gate, (list = []));
      list.push(t);
    }
    const gates = [...activeByGate.keys()].sort((a, b) => a - b);
    const sig = gates.map((g) => `${g}:${activeByGate.get(g)!.map((t) => t.key).join('+')}`).join('|');
    if (sig === this.layoutSig || !gates.length) return;
    this.layoutSig = sig;

    const n = gates.length;
    const span = this.lastGateS - this.firstGateS;
    const step = n > 1 ? span / (n - 1) : 0;

    gates.forEach((gate, idx) => {
      const row = activeByGate.get(gate)!;
      const s = n > 1 ? this.firstGateS + idx * step : this.firstGateS + span * 0.5;
      const p = this.sampler.at(s);
      const half = (this.path.widths?.[p.seg] ?? this.path.width) / 2;
      const isPair = row.length >= 2;
      row.forEach((tk, i) => {
        const side: -1 | 1 = isPair ? (i === 0 ? -1 : 1) : idx % 2 === 0 ? -1 : 1;
        const lane = isPair ? Math.min(4.6, Math.max(2.1, half * 0.5)) : Math.min(3.4, Math.max(1.4, half * 0.38));
        tk.s = s;
        tk.side = side;
        tk.x = p.x + -p.dz * side * lane;
        tk.z = p.z + p.dx * side * lane;
        tk.root.position.set(tk.x, 0, tk.z);
        tk.label.center.set(side < 0 ? 0.62 : 0.38, 0.5);
      });
    });
  }

  /** Demo mode: one item moves to the very end of the Item Drive (e.g. the pet pass for the "forgotten" dog) */
  public moveTokenToEnd(key: string): boolean {
    const t = this.tokens.find((tk) => tk.key === key && tk.gate >= 0 && tk.gate < 100);
    if (!t) return false;
    // after every layout gate and every dynamic gate (60+), before the side loops (100+)
    t.gate = LAST_GATE;
    this.layoutSig = '';
    this.layoutForCatalog(this.catalog);
    return true;
  }

  private applyDef(t: UpsellToken, def: UpsellItemDef, sub?: string, title?: string): void {
    const faceKey = `${def.kind}:${def.icon}:${def.value ?? ''}`;
    let face = this.faceMats.get(faceKey);
    if (!face) {
      const tex = chipFaceTexture(def);
      this.textures.push(tex);
      face = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: new THREE.Color(1.5, 1.5, 1.5) });
      this.faceMats.set(faceKey, face);
    }
    const side = this.sideMats.get(def.kind)!;
    t.chip.material = [side, face, face];
    // glow in the item's own colour (an add-on can turn out to be protection for this offer)
    t.halo.material = this.haloMats.get(def.kind)!;
    t.beam.material = this.beamMats.get(def.kind)!;
    t.ground.material = this.groundMats.get(def.kind)!;
    const shown = title ? { ...def, title } : def;
    this.setLabel(t, `${def.key}|${shown.title}|${def.priceLabel}|${sub ?? ''}`, () => labelTexture(shown, sub));
  }

  private setLabel(t: UpsellToken, labelKey: string, make: () => THREE.CanvasTexture): void {
    if (t.labelKey === labelKey) return;
    let mat = this.labelMats.get(labelKey);
    if (!mat) {
      const tex = make();
      this.textures.push(tex);
      mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
      this.labelMats.set(labelKey, mat);
    }
    t.label.material.dispose();
    t.label.material = mat.clone();
    t.labelKey = labelKey;
  }

  public setActive(active: boolean): void {
    this.group.visible = active;
  }

  /** Every token (for shader warm-up while the loading screen is still up) */
  public showAllForPrewarm(catalog: Map<string, UpsellItemDef>): void {
    this.setCatalog(catalog, () => false);
    this.group.visible = true;
  }

  /**
   * Animates the tokens and returns those the car drove into this frame.
   * car = null while on foot (the run is hidden then).
   */
  public update(
    dt: number,
    camera: THREE.Camera,
    car: THREE.Vector3 | null,
    carForward: THREE.Vector3 | null = null
  ): UpsellPickup[] {
    this.time += dt;
    const out: UpsellPickup[] = [];
    if (!this.group.visible) {
      this.finishFlying();
      return out;
    }
    const cam = camera.position;
    const t = this.time;

    // Animate motorsport gantry lights (upward pillar LED wave, 5-pod F1 race sequence, alternating beacons)
    for (let i = 0; i < this.archChaseMats.length; i++) {
      const wave = Math.max(0, Math.sin(t * 6.5 - i * 0.9));
      const boost = 0.28 + wave * wave * 1.45;
      this.archChaseMats[i].color.setRGB(boost, boost * 0.42, boost * 0.05);
    }
    const cycle = (t * 2.4) % 7; // 0..4 light up sequentially, 5..6 all flash bright!
    for (let i = 0; i < this.archPodMats.length; i++) {
      const lit = cycle >= 5 ? (Math.sin(t * 24) > 0 ? 1.85 : 0.45) : cycle >= i ? 1.65 : 0.16;
      const g = cycle >= 5 ? lit * 0.78 : lit * 0.48;
      this.archPodMats[i].color.setRGB(lit, g, lit * 0.06);
    }
    for (let i = 0; i < this.archBeaconMats.length; i++) {
      const flash = Math.sin(t * 9.0 + i * Math.PI) > 0.15 ? 1.85 : 0.22;
      this.archBeaconMats[i].color.setRGB(flash, flash * 0.58, flash * 0.08);
    }
    for (let i = 0; i < this.insuranceFlags.length; i++) {
      this.insuranceFlags[i].rotation.y = Math.sin(t * 2.4 + i * 1.4) * 0.14;
      this.insuranceFlags[i].rotation.z = Math.sin(t * 1.8 + i * 0.9) * 0.03;
    }

    this.updateFlying(dt, camera, car, carForward);
    for (const tk of [...this.tokens, this.cover, this.insurancePoint, ...this.flyPool]) {
      if (tk.state === 'hidden') {
        tk.root.visible = false;
        continue;
      }
      const dist = Math.hypot(tk.x - cam.x, tk.z - cam.z);
      tk.root.visible = dist < (tk.secret ? SECRET_VIEW_DIST : VIEW_DIST);
      if (!tk.root.visible) continue;

      if (tk.state === 'collecting') {
        tk.anim += dt / COLLECT_TIME;
        const a = Math.min(1, tk.anim);
        const pop = a < 0.25 ? 1 + a * 2.4 : 1.6 * (1 - (a - 0.25) / 0.75);
        tk.float.scale.setScalar(Math.max(0.001, pop));
        tk.float.position.y = FLOAT_Y + a * 2.2;
        tk.float.rotation.y += dt * 18;
        tk.beam.scale.set(Math.max(0.001, 1 - a), 1, Math.max(0.001, 1 - a));
        tk.ground.scale.setScalar(Math.max(0.001, 1 + a * 1.5));
        (tk.ground as THREE.Mesh).visible = a < 0.85;
        tk.label.visible = false;
        if (a >= 1) {
          tk.state = 'hidden';
          tk.root.visible = false;
          tk.ground.visible = true;
        }
        continue;
      }

      // idle: bob and spin
      if (tk === this.cover) {
        const on = this.coverBlink <= 0 || Math.sin(t * 16) > -0.2;
        tk.float.visible = tk.beam.visible = on;
      }
      const focused = tk.id === this.focusedTokenId;
      tk.float.position.y = FLOAT_Y + Math.sin(t * 2.2 + tk.phase) * 0.12 + (focused ? 0.14 : 0);
      tk.float.rotation.y = t * (focused ? 2.5 : 1.9) + tk.phase;
      const haloScale = focused ? 1.2 + Math.sin(t * 7) * 0.08 : 1;
      tk.halo.scale.setScalar(haloScale);
      const pulse = focused ? 1.2 + Math.sin(t * 7) * 0.07 : 1 + Math.sin(t * 4 + tk.phase) * 0.04;
      tk.ground.scale.setScalar(pulse);
      tk.label.visible = dist < (tk.secret ? SECRET_LABEL_DIST : LABEL_DIST);
      if (tk.label.visible) {
        // readable from far away: grows with distance, fades in at the edge of the range
        const grow = Math.min(LABEL_GROW, Math.max(1, dist / 30));
        tk.label.scale.set(LABEL_W * grow, LABEL_H * grow, 1);
        tk.label.position.y = FLOAT_Y + 1.75 + (grow - 1) * 1.1;
        tk.label.material.opacity = Math.min(1, ((tk.secret ? SECRET_LABEL_DIST : LABEL_DIST) - dist) / (tk.secret ? 8 : 30));
      }
      if (tk.reject > 0) {
        tk.reject -= dt;
        const shake = Math.sin(tk.reject * 60) * 0.08 * Math.max(0, tk.reject);
        tk.float.position.x = shake;
        if (tk.reject <= 0) {
          const def = this.catalog.get(tk.key);
          if (def) this.applyDef(tk, def, tk === this.cover ? this.coverSub : undefined);
          tk.float.position.x = 0;
        }
      }

      if (car && tk.gate !== FLY_GATE) {
        const d = Math.hypot(car.x - tk.x, car.z - tk.z);
        const r =
          tk === this.insurancePoint
            ? INSURANCE_POINT_RADIUS
            : tk === this.cover
              ? COVER_RADIUS
              : PICK_RADIUS;
        if (d < r && !tk.inside) {
          tk.inside = true;
          out.push({ token: tk });
        } else if (d > r + 1.5) {
          tk.inside = false;
        }
      }
    }

    for (const b of this.bursts) {
      if (!b.active) continue;
      b.t += dt;
      const a = b.t / BURST_TIME;
      if (a >= 1) {
        b.active = false;
        b.ring.visible = b.sparks.visible = false;
        continue;
      }
      b.ring.quaternion.copy(camera.quaternion);
      b.ring.scale.setScalar(1 + a * 3.2);
      (b.ring.material as THREE.MeshBasicMaterial).opacity = (1 - a) * (1 - a);
      const pos = b.sparks.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < SPARKS; i++) {
        b.vel[i * 3 + 1] -= 9 * dt;
        pos.setXYZ(i, pos.getX(i) + b.vel[i * 3] * dt, pos.getY(i) + b.vel[i * 3 + 1] * dt, pos.getZ(i) + b.vel[i * 3 + 2] * dt);
      }
      pos.needsUpdate = true;
      (b.sparks.material as THREE.PointsMaterial).opacity = 1 - a;
    }
    return out;
  }

  /**
   * Booked by voice: a token of this option appears on the road ahead and rushes at the car, so it
   * looks like driving through it. onHit fires at the moment of the pickup (sound, HUD).
   */
  public flyThrough(def: UpsellItemDef, onHit: () => void): void {
    let tk = this.flyPool.find((p) => p.state === 'hidden' && !this.flying.some((f) => f.token === p));
    if (!tk) {
      tk = this.createToken(9000 + this.flyPool.length, def.key, FLY_GATE, 1, 0, 0, 0);
      tk.label.center.set(0.5, 0.5);
      this.flyPool.push(tk);
    }
    tk.key = def.key;
    this.applyDef(tk, def);
    tk.state = 'idle';
    tk.anim = 0;
    tk.reject = 0;
    tk.float.scale.setScalar(0.001);
    tk.float.position.x = 0;
    tk.beam.scale.set(1, 1, 1);
    tk.ground.scale.setScalar(1);
    tk.ground.visible = true;
    tk.root.visible = false;
    // far away until the first update places it
    tk.x = tk.z = 1e6;
    this.flying.push({ token: tk, t: -FLY_STAGGER * this.flying.length, onHit });
  }

  private updateFlying(dt: number, camera: THREE.Camera, car: THREE.Vector3 | null, carForward: THREE.Vector3 | null): void {
    if (!this.flying.length) return;
    if (!car) {
      this.finishFlying();
      return;
    }
    const dir = this.flyDir;
    if (carForward) dir.copy(carForward);
    else camera.getWorldDirection(dir);
    dir.y = 0;
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    for (const f of this.flying) {
      f.t += dt / FLY_TIME;
      if (f.t < 0) continue;
      const tk = f.token;
      const a = Math.min(1, f.t);
      // eases in: it hangs ahead for a moment, then the car is through it
      const d = FLY_AHEAD * (1 - a * a);
      tk.x = car.x + dir.x * d;
      tk.z = car.z + dir.z * d;
      tk.root.position.set(tk.x, Math.max(0, car.y - 0.75), tk.z);
      tk.float.scale.setScalar(Math.min(1, a / 0.18) * (1 + a * 0.25));
      if (a >= 1) {
        tk.state = 'collecting';
        tk.anim = 0;
        this.fireBurst(tk, this.catalog.get(tk.key)?.kind ?? 'extra');
        f.onHit();
      }
    }
    this.flying = this.flying.filter((f) => f.t < 1);
  }

  /** The car is gone (left it, menu): whatever was still on its way counts as picked up */
  private finishFlying(): void {
    if (!this.flying.length) return;
    for (const f of this.flying) {
      f.token.state = 'hidden';
      f.token.root.visible = false;
      f.onHit();
    }
    this.flying = [];
  }

  /** Pickup accepted: the token pops and flies up */
  public collect(token: UpsellToken): void {
    const def = this.catalog.get(token.key);
    token.state = 'collecting';
    token.anim = 0;
    token.available = false;
    this.fireBurst(token, def?.kind ?? 'extra');
  }

  /** Pickup refused by a smart rule: red flash, the token stays */
  public reject(token: UpsellToken): void {
    token.reject = 0.6;
    const red = this.sideMats.get('reject')!;
    const mats = token.chip.material as THREE.Material[];
    token.chip.material = [red, mats[1], mats[2]];
    this.fireBurst(token, 'reject');
  }

  /* ------------------------------------------------------------ damage cover */

  private coverSub: string | undefined;

  /**
   * Puts the damage-cover token on the road at (x, z): a protection package (or a free claim when
   * the car is already insured) that repairs the car when you drive through it.
   */
  public placeCover(def: UpsellItemDef, x: number, z: number, sub: string, title?: string): void {
    const c = this.cover;
    const moved = Math.hypot(c.x - x, c.z - z) > 0.5;
    c.key = def.key;
    c.x = x;
    c.z = z;
    c.root.position.set(x, 0, z);
    this.coverSub = sub;
    if (c.reject <= 0) this.applyDef(c, def, sub, title);
    if (c.state !== 'idle' || moved) {
      if (c.state !== 'idle') {
        c.state = 'idle';
        c.anim = 0;
        c.float.scale.setScalar(1);
        c.beam.scale.set(1, 1, 1);
        c.ground.scale.setScalar(1);
        c.ground.visible = true;
      }
      c.inside = false;
    }
    c.available = true;
  }

  /** Takes the cover token off the road (car repaired, out of the car, ...) */
  public hideCover(): void {
    const c = this.cover;
    c.available = false;
    if (c.state === 'idle') c.state = 'hidden';
  }

  /** Shows/keeps the dedicated Level 4 blue Insurance Point bubble visible behind the Item Drive */
  public showInsurancePoint(def: UpsellItemDef, sub = 'COMPARE & SAVE'): void {
    const ip = this.insurancePoint;
    ip.key = def.key;
    this.applyDef(ip, def, sub, 'INSURANCE POINT');
    if (ip.state !== 'idle') {
      ip.state = 'idle';
      ip.anim = 0;
      ip.inside = false;
      ip.float.scale.setScalar(1);
      ip.beam.scale.set(1, 1, 1);
      ip.ground.scale.setScalar(1);
      ip.ground.visible = true;
    }
    ip.available = true;
  }

  /** Plays the blue pickup burst on the persistent Insurance Point without hiding it */
  public pulseInsurancePoint(): void {
    this.fireBurst(this.insurancePoint, 'protection');
  }

  public hideInsurancePoint(): void {
    const ip = this.insurancePoint;
    ip.available = false;
    if (ip.state === 'idle') ip.state = 'hidden';
  }

  /* -------------------------------------------------------------- navigation */

  /** Projects (x, z) into the invisible Item Drive box frame (along: 0 at Start Gate .. length at End Gate) */
  public projectItemBox(x: number, z: number): { along: number; lateral: number } {
    const b = this.itemDriveBox;
    const dx = x - b.x;
    const dz = z - b.z;
    return {
      along: dx * b.fx + dz * b.fz,
      lateral: dx * -b.fz + dz * b.fx,
    };
  }

  /** True strictly while (x, z) is physically inside the invisible Item Drive box (Start Gate -> End Gate) */
  public isInItemBox(x: number, z: number): boolean {
    const { along, lateral } = this.projectItemBox(x, z);
    const b = this.itemDriveBox;
    return along >= 0 && along <= b.length && Math.abs(lateral) <= b.halfWidth;
  }

  /**
   * True when (x, z) is past the Item Drive End Gate in the north finish-sprint corridor
   * (between the End Gate and past the Siegestor), never triggering from side streets or the parking lot.
   */
  public isPastItemBoxEnd(x: number, z: number): boolean {
    const { along, lateral } = this.projectItemBox(x, z);
    const b = this.itemDriveBox;
    return along > b.length && along <= b.length + 280 && Math.abs(lateral) <= Math.max(38, b.halfWidth + 16);
  }

  /** Where the run is relative to (x, z): progress along it and whether the car is on it */
  public locate(x: number, z: number): { s: number; onRun: boolean } {
    const pr = this.sampler.project(x, z);
    const onRun =
      this.isInItemBox(x, z) ||
      (pr.dist < Math.max(this.path.width, 15.6) / 2 + 6 && pr.s > this.startS - 25 && pr.s < this.endS + 5);
    if (onRun) return { s: pr.s, onRun };
    // driving one of the side loops still counts as being on the run
    for (const b of this.branches) {
      const bp = b.sampler.project(x, z);
      if (bp.dist < 9) return { s: b.sFork + (b.sMerge - b.sFork) * (bp.s / b.sampler.length), onRun: true };
    }
    return { s: pr.s, onRun };
  }

  /** Tokens still on the road for this car, in run order */
  public remaining(): UpsellToken[] {
    return this.tokens.filter((t) => t.available && t.state === 'idle' && !t.secret).sort((a, b) => a.s - b.s);
  }

  /** Point in front of the start arch where the route to the run ends */
  public entry(): { x: number; z: number } {
    const p = this.sampler.at(Math.max(0, this.startS - 12));
    return { x: p.x, z: p.z };
  }

  /** Path along the run from s0 to s1 (flat xz) */
  public pathBetween(s0: number, s1: number): number[] {
    return this.sampler.slice(s0, s1);
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
      }
      if (o instanceof THREE.Sprite) o.material.dispose();
    });
    for (const t of this.textures) t.dispose();
    for (const m of [this.sideMats, this.haloMats, this.beamMats, this.groundMats, this.faceMats, this.labelMats]) {
      for (const mat of m.values()) mat.dispose();
    }
  }
}
