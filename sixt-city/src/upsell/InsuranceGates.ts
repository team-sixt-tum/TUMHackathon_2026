import * as THREE from 'three';
import { InsuranceGateOption, InsuranceGateRequest } from './insuranceGateData';

/** Metres between the centres of two neighbouring gates, and how far ahead of the car they stand */
const SPACING = 6.4;
export const INSURANCE_GATE_AHEAD = 26;
const AHEAD = INSURANCE_GATE_AHEAD;
const PANEL_W = 4.9;
const PANEL_H = 6.2;
const PANEL_Y = 3.9;
/** width of the part of a gate that counts as "driven through" */
const HIT_HALF = 2.9;
const FADE_IN = 0.9;
const FADE_OUT = 0.8;
const MAX_SECONDS = 120;

const DISPLAY = "'Anton','Oswald',Impact,sans-serif";
const BODY = "'Oswald','Arial Narrow',sans-serif";

const euro = (v: number) => `€${Math.round(v).toLocaleString('de-DE')}`;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function star(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, filled: boolean): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
  if (filled) ctx.fill();
  else ctx.stroke();
}

/** The hologram on one gate: what the package costs and what the player would pay after a crash */
function drawCard(opt: InsuranceGateOption, index: number, req: InsuranceGateRequest): HTMLCanvasElement {
  const W = 768;
  const H = Math.round((W * PANEL_H) / PANEL_W);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const accent = opt.badge === 'best' ? '#ffb347' : opt.selectable ? '#38d4ff' : '#6d8aa0';
  const dim = opt.selectable ? 1 : 0.55;

  // glass
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, 'rgba(8,22,40,0.86)');
  bg.addColorStop(1, 'rgba(4,10,22,0.92)');
  ctx.fillStyle = bg;
  roundRect(ctx, 14, 14, W - 28, H - 28, 34);
  ctx.fill();
  // scan lines
  ctx.fillStyle = 'rgba(120,220,255,0.045)';
  for (let y = 24; y < H - 24; y += 6) ctx.fillRect(24, y, W - 48, 2);
  // border
  ctx.lineWidth = 7;
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.95 * dim;
  roundRect(ctx, 14, 14, W - 28, H - 28, 34);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const pad = 58;
  ctx.textBaseline = 'alphabetic';
  // stars + badge
  ctx.lineWidth = 4;
  for (let s = 0; s < 3; s++) {
    ctx.fillStyle = accent;
    ctx.strokeStyle = accent;
    star(ctx, pad + 22 + s * 58, 118, 25, s < opt.tier);
  }
  const badge = opt.badge === 'best' ? 'BEST FIT' : opt.badge === 'current' ? 'CURRENT' : opt.badge === 'included' ? 'INCLUDED' : '';
  if (badge) {
    ctx.font = `600 34px ${BODY}`;
    const bw = ctx.measureText(badge).width + 40;
    ctx.fillStyle = opt.badge === 'best' ? 'rgba(255,179,71,0.18)' : 'rgba(56,212,255,0.14)';
    roundRect(ctx, W - pad - bw, 82, bw, 58, 10);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    roundRect(ctx, W - pad - bw, 82, bw, 58, 10);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.fillText(badge, W - pad - bw + 20, 124);
  }

  // name + price
  ctx.fillStyle = `rgba(255,255,255,${0.55 + 0.45 * dim})`;
  ctx.font = `76px ${DISPLAY}`;
  ctx.fillText(opt.title.toUpperCase(), pad, 250);
  ctx.fillStyle = accent;
  ctx.font = `600 52px ${BODY}`;
  ctx.fillText(opt.price, pad, 322);

  // your drive
  const boxY = 372;
  const boxH = 300;
  const zero = opt.yourCost === 0;
  ctx.fillStyle = zero ? 'rgba(20,90,50,0.45)' : 'rgba(110,22,34,0.5)';
  roundRect(ctx, pad, boxY, W - pad * 2, boxH, 22);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = zero ? 'rgba(80,235,140,0.55)' : 'rgba(255,92,112,0.55)';
  roundRect(ctx, pad, boxY, W - pad * 2, boxH, 22);
  ctx.stroke();
  ctx.fillStyle = 'rgba(220,235,245,0.8)';
  ctx.font = `600 38px ${BODY}`;
  ctx.fillText(req.hasRealDamage ? 'YOUR DRIVE' : 'EXAMPLE CRASH', pad + 34, boxY + 66);
  ctx.fillStyle = zero ? '#52f08c' : '#ff6678';
  ctx.font = `158px ${DISPLAY}`;
  ctx.fillText(euro(opt.yourCost), pad + 30, boxY + 232);
  if (opt.savings > 0) {
    const t = `SAVE ${euro(opt.savings)}`;
    ctx.font = `600 36px ${BODY}`;
    const tw = ctx.measureText(t).width + 36;
    ctx.fillStyle = 'rgba(82,240,140,0.16)';
    roundRect(ctx, W - pad - 30 - tw, boxY + 30, tw, 54, 10);
    ctx.fill();
    ctx.strokeStyle = '#52f08c';
    ctx.lineWidth = 3;
    roundRect(ctx, W - pad - 30 - tw, boxY + 30, tw, 54, 10);
    ctx.stroke();
    ctx.fillStyle = '#52f08c';
    ctx.fillText(t, W - pad - 30 - tw + 18, boxY + 69);
  }

  // key / action
  const by = H - 232;
  ctx.fillStyle = opt.selectable ? accent : 'rgba(109,138,160,0.22)';
  ctx.globalAlpha = opt.selectable ? 1 : 0.8;
  roundRect(ctx, pad, by, W - pad * 2, 112, 20);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = opt.selectable ? '#03121f' : 'rgba(220,235,245,0.55)';
  ctx.font = `700 46px ${BODY}`;
  const label = opt.selectable ? `[${index + 1}]  ${req.actionLabel}` : opt.badge === 'current' ? 'YOUR PROTECTION' : 'ALREADY INCLUDED';
  const lw = ctx.measureText(label).width;
  ctx.fillText(label, (W - lw) / 2, by + 72);

  // drive-through hint
  if (opt.selectable) {
    ctx.fillStyle = 'rgba(190,225,245,0.62)';
    ctx.font = `500 30px ${BODY}`;
    const hint = 'OR DRIVE THROUGH';
    const hw = ctx.measureText(hint).width;
    ctx.fillText(hint, (W - hw) / 2, H - 82);
  }
  return canvas;
}

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.16)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Gate {
  option: InsuranceGateOption;
  group: THREE.Group;
  panelMat: THREE.MeshBasicMaterial;
  mats: THREE.Material[];
  baseOffset: number;
}

export interface InsuranceGateUpdate {
  /** a package was chosen (by driving through its gate or with its key) */
  picked: string | null;
  /** the picker is over (chosen, passed between the gates or timed out) */
  done: boolean;
}

/**
 * The insurance choice as part of the world: one holographic gate per package stands across the
 * road ahead while the game runs in slow motion. Steer through a gate (or press its number) to
 * pick that package. Built from plain meshes so it glows through the scene's bloom.
 */
export class InsuranceGates {
  private readonly group = new THREE.Group();
  private readonly gates: Gate[] = [];
  private readonly geoms: THREE.BufferGeometry[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly fx: number;
  private readonly fz: number;
  private readonly rx: number;
  private readonly rz: number;
  private readonly bx: number;
  private readonly bz: number;
  private time = 0;
  private prevAlong = -AHEAD;
  private pickedIndex: number | null = null;
  private pickedAt = 0;
  private finished = false;
  private disposed = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly request: InsuranceGateRequest,
    origin: { x: number; z: number },
    forward: { x: number; z: number },
    groundY: number
  ) {
    const len = Math.hypot(forward.x, forward.z) || 1;
    this.fx = forward.x / len;
    this.fz = forward.z / len;
    // right-hand side of the driving direction
    this.rx = -this.fz;
    this.rz = this.fx;
    this.bx = origin.x + this.fx * AHEAD;
    this.bz = origin.z + this.fz * AHEAD;
    this.group.position.y = groundY;
    this.group.name = 'InsuranceGates';

    const glowTex = glowTexture();
    this.textures.push(glowTex);
    const n = request.options.length;
    request.options.forEach((option, i) => {
      const offset = (i - (n - 1) / 2) * SPACING;
      this.gates.push(this.buildGate(option, i, offset, glowTex));
    });
    this.scene.add(this.group);
    this.update(0, origin.x, origin.z);
  }

  private buildGate(option: InsuranceGateOption, index: number, offset: number, glowTex: THREE.Texture): Gate {
    const g = new THREE.Group();
    const mats: THREE.Material[] = [];
    const accent = option.badge === 'best' ? new THREE.Color('#ffb347') : option.selectable ? new THREE.Color('#38d4ff') : new THREE.Color('#6d8aa0');
    const hot = accent.clone().multiplyScalar(option.selectable ? 3.2 : 1.1);

    const tex = new THREE.CanvasTexture(drawCard(option, index, this.request));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.textures.push(tex);
    const panelMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    mats.push(panelMat);
    const panelGeo = new THREE.PlaneGeometry(PANEL_W, PANEL_H);
    this.geoms.push(panelGeo);
    const panel = new THREE.Mesh(panelGeo, panelMat);
    panel.position.y = PANEL_Y;
    panel.renderOrder = 20;
    g.add(panel);

    // soft light behind the card
    const glowMat = new THREE.MeshBasicMaterial({ map: glowTex, color: hot, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    mats.push(glowMat);
    const glowGeo = new THREE.PlaneGeometry(PANEL_W * 1.7, PANEL_H * 1.45);
    this.geoms.push(glowGeo);
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.set(0, PANEL_Y, -0.08);
    glow.renderOrder = 19;
    g.add(glow);

    // frame: two posts, a top bar and a line on the road to drive over
    const frameMat = new THREE.MeshBasicMaterial({ color: hot, transparent: true, toneMapped: false, depthWrite: false });
    mats.push(frameMat);
    const post = new THREE.BoxGeometry(0.1, PANEL_Y * 2 + 0.6, 0.1);
    const bar = new THREE.BoxGeometry(PANEL_W + 0.3, 0.1, 0.1);
    const strip = new THREE.PlaneGeometry(PANEL_W + 0.5, 0.7);
    this.geoms.push(post, bar, strip);
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(post, frameMat);
      p.position.set(sx * (PANEL_W / 2 + 0.1), PANEL_Y + 0.05, 0);
      p.renderOrder = 21;
      g.add(p);
    }
    const top = new THREE.Mesh(bar, frameMat);
    top.position.set(0, PANEL_Y * 2 + 0.3, 0);
    top.renderOrder = 21;
    g.add(top);
    const stripMat = new THREE.MeshBasicMaterial({ color: hot, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    mats.push(stripMat);
    const floor = new THREE.Mesh(strip, stripMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.06;
    floor.renderOrder = 18;
    g.add(floor);

    g.position.set(this.bx + this.rx * offset, 0, this.bz + this.rz * offset);
    // the card faces the car that drives towards it
    g.rotation.y = Math.atan2(-this.fx, -this.fz);
    g.userData.frame = frameMat;
    g.userData.strip = stripMat;
    g.userData.glow = glowMat;
    this.group.add(g);
    return { option, group: g, panelMat, mats, baseOffset: offset };
  }

  /** Key shortcut: gate 0..n-1. Returns the package key when that gate can be picked */
  public pick(index: number): string | null {
    if (this.finished || this.pickedIndex !== null) return null;
    const gate = this.gates[index];
    if (!gate || !gate.option.selectable) return null;
    this.pickedIndex = index;
    this.pickedAt = this.time;
    return gate.option.key;
  }

  /** Dismiss without choosing */
  public skip(): void {
    if (this.pickedIndex === null && !this.finished) this.beginFinish();
  }

  private beginFinish(): void {
    this.finished = true;
    this.pickedAt = this.time;
  }

  public update(dt: number, carX: number, carZ: number): InsuranceGateUpdate {
    this.time += dt;
    let picked: string | null = null;

    if (!this.finished && this.pickedIndex === null) {
      const dx = carX - this.bx;
      const dz = carZ - this.bz;
      const along = dx * this.fx + dz * this.fz;
      if (this.prevAlong < 0 && along >= 0) {
        const lateral = dx * this.rx + dz * this.rz;
        const gate = this.gates.find((g) => Math.abs(lateral - g.baseOffset) < HIT_HALF);
        if (gate && gate.option.selectable) {
          this.pickedIndex = this.gates.indexOf(gate);
          this.pickedAt = this.time;
          picked = gate.option.key;
        } else {
          this.beginFinish();
        }
      }
      this.prevAlong = along;
      if (along > 55 || this.time > MAX_SECONDS) this.beginFinish();
    }

    const intro = Math.min(1, this.time / FADE_IN);
    const easeIn = 1 - Math.pow(1 - intro, 3);
    const leaving = this.pickedIndex !== null || this.finished;
    const outT = leaving ? Math.min(1, (this.time - this.pickedAt) / FADE_OUT) : 0;

    this.gates.forEach((gate, i) => {
      const chosen = this.pickedIndex === i;
      // chosen gate flares up and stays a moment, the rest fade out at once
      const fade = leaving ? (chosen ? 1 - Math.max(0, outT - 0.35) / 0.65 : 1 - Math.min(1, outT * 2.2)) : 1;
      const alpha = easeIn * Math.max(0, fade);
      const bob = Math.sin(this.time * 1.6 + i * 1.7) * 0.07;
      const flicker = 0.94 + Math.sin(this.time * 23 + i * 5) * 0.025 + Math.sin(this.time * 7.3 + i) * 0.03;
      const pulse = chosen ? 1 + Math.sin(Math.min(1, outT * 3) * Math.PI) * 0.12 : 1;
      gate.group.scale.set(pulse, (0.55 + 0.45 * easeIn) * pulse, pulse);
      gate.group.position.y = bob * easeIn;
      gate.panelMat.opacity = alpha * (chosen ? 1 : flicker);
      const frame = gate.group.userData.frame as THREE.MeshBasicMaterial;
      const strip = gate.group.userData.strip as THREE.MeshBasicMaterial;
      const glow = gate.group.userData.glow as THREE.MeshBasicMaterial;
      frame.opacity = alpha;
      strip.opacity = alpha * (0.45 + 0.2 * Math.sin(this.time * 3 + i));
      glow.opacity = alpha * (chosen ? 0.9 : 0.45);
    });

    const done = leaving && this.time - this.pickedAt > FADE_OUT;
    return { picked, done };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.group);
    for (const g of this.gates) for (const m of g.mats) m.dispose();
    for (const geo of this.geoms) geo.dispose();
    for (const t of this.textures) t.dispose();
  }
}
