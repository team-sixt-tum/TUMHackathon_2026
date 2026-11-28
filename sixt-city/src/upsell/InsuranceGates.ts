import * as THREE from 'three';
import { InsuranceGateOption, InsuranceGateRequest } from './insuranceGateData';

/** Metres between the centres of two neighbouring cards, and how far ahead of the car they hover */
const SPACING = 5.3;
const PANEL_W = 4.7;
const PANEL_H = 6.7;
/** height of the card centre above the middle of the screen (metres at card distance) */
const PANEL_Y = 0.15;
const FADE_IN = 0.8;
const FADE_OUT = 0.7;
/** seconds before a key counts: the offer is read first */
const READ_TIME = 1.0;
const MAX_SECONDS = 45;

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

/** Shrinks a font until the text fits `maxW` (never above `px`) and returns the size used */
function fit(ctx: CanvasRenderingContext2D, text: string, maxW: number, px: number, family: string, weight = ''): number {
  let size = px;
  ctx.font = `${weight} ${size}px ${family}`.trim();
  while (size > 20 && ctx.measureText(text).width > maxW) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${family}`.trim();
  }
  return size;
}

/** The hologram on one card: what the package costs and what the player would pay after a crash */
function drawCard(opt: InsuranceGateOption, index: number, req: InsuranceGateRequest): HTMLCanvasElement {
  const W = 768;
  const H = Math.round((W * PANEL_H) / PANEL_W);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const accent = opt.badge === 'best' ? '#ffb347' : opt.selectable ? '#38d4ff' : '#6d8aa0';
  const dim = opt.selectable ? 1 : 0.6;

  // glass: almost opaque so the street behind never fights the text
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, 'rgba(7,20,38,0.98)');
  bg.addColorStop(1, 'rgba(3,9,20,0.99)');
  ctx.fillStyle = bg;
  roundRect(ctx, 14, 14, W - 28, H - 28, 34);
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = accent;
  ctx.globalAlpha = dim;
  roundRect(ctx, 14, 14, W - 28, H - 28, 34);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const pad = 50;
  const inner = W - pad * 2;
  ctx.textBaseline = 'alphabetic';

  // stars + badge
  ctx.lineWidth = 5;
  for (let st = 0; st < 3; st++) {
    ctx.fillStyle = accent;
    ctx.strokeStyle = accent;
    star(ctx, pad + 28 + st * 64, 104, 28, st < opt.tier);
  }
  const badge = opt.badge === 'best' ? 'BEST FIT' : opt.badge === 'current' ? 'CURRENT' : opt.badge === 'included' ? 'INCLUDED' : '';
  if (badge) {
    ctx.font = `700 38px ${BODY}`;
    const bw = ctx.measureText(badge).width + 44;
    ctx.fillStyle = opt.badge === 'best' ? 'rgba(255,179,71,0.22)' : 'rgba(56,212,255,0.16)';
    roundRect(ctx, W - pad - bw, 66, bw, 66, 12);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    roundRect(ctx, W - pad - bw, 66, bw, 66, 12);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.fillText(badge, W - pad - bw + 22, 114);
  }

  // name + price
  const name = opt.title.toUpperCase();
  fit(ctx, name, inner, 104, DISPLAY);
  ctx.fillStyle = '#ffffff';
  ctx.globalAlpha = 0.6 + 0.4 * dim;
  ctx.fillText(name, pad, 250);
  ctx.globalAlpha = 1;
  fit(ctx, opt.price, inner, 70, BODY, '700');
  ctx.fillStyle = accent;
  ctx.fillText(opt.price, pad, 328);

  // what a crash costs with this package
  const boxY = 356;
  const boxH = 310;
  const zero = opt.yourCost === 0;
  ctx.fillStyle = zero ? 'rgba(18,92,52,0.6)' : 'rgba(120,22,36,0.62)';
  roundRect(ctx, pad, boxY, inner, boxH, 24);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = zero ? 'rgba(90,240,150,0.75)' : 'rgba(255,100,120,0.75)';
  roundRect(ctx, pad, boxY, inner, boxH, 24);
  ctx.stroke();
  ctx.fillStyle = '#e4f1fa';
  ctx.font = `700 46px ${BODY}`;
  ctx.fillText(req.hasRealDamage ? 'YOUR DRIVE' : 'EXAMPLE CRASH', pad + 32, boxY + 72);
  const val = euro(opt.yourCost);
  fit(ctx, val, inner - 64, 190, DISPLAY);
  ctx.fillStyle = zero ? '#5cf596' : '#ff7083';
  ctx.fillText(val, pad + 30, boxY + 212);
  if (opt.savings > 0) {
    const t = `SAVE ${euro(opt.savings)}`;
    ctx.font = `700 44px ${BODY}`;
    const tw = ctx.measureText(t).width + 40;
    ctx.fillStyle = 'rgba(92,245,150,0.2)';
    roundRect(ctx, pad + 32, boxY + boxH - 84, tw, 60, 12);
    ctx.fill();
    ctx.strokeStyle = '#5cf596';
    ctx.lineWidth = 4;
    roundRect(ctx, pad + 32, boxY + boxH - 84, tw, 60, 12);
    ctx.stroke();
    ctx.fillStyle = '#5cf596';
    ctx.fillText(t, pad + 52, boxY + boxH - 42);
  }
  if (req.currentCostEur !== opt.yourCost) {
    ctx.fillStyle = 'rgba(228,241,250,0.8)';
    ctx.font = `600 40px ${BODY}`;
    const t = `TODAY ${euro(req.currentCostEur)}`;
    ctx.fillText(t, W - pad - 32 - ctx.measureText(t).width, boxY + boxH - 42);
  }

  // what is covered: the first few points, one line each
  const feats = opt.features.filter(Boolean).slice(0, 3);
  let fy = boxY + boxH + 62;
  for (const f of feats) {
    ctx.fillStyle = zero || opt.tier > 1 ? '#5cf596' : accent;
    ctx.font = `700 40px ${BODY}`;
    ctx.fillText('✓', pad + 6, fy);
    let text = f;
    let size = fit(ctx, text, inner - 70, 38, BODY, '500');
    while (size <= 28 && ctx.measureText(text).width > inner - 70 && text.length > 6) {
      text = text.slice(0, -2);
      ctx.font = `500 ${size}px ${BODY}`;
      if (ctx.measureText(`${text}…`).width <= inner - 70) {
        text = `${text}…`;
        break;
      }
    }
    ctx.fillStyle = 'rgba(228,241,250,0.92)';
    ctx.fillText(text, pad + 58, fy);
    fy += 54;
  }

  // key / action
  const by = H - 196;
  ctx.fillStyle = opt.selectable ? accent : 'rgba(109,138,160,0.25)';
  roundRect(ctx, pad, by, inner, 128, 24);
  ctx.fill();
  ctx.fillStyle = opt.selectable ? '#02101c' : 'rgba(228,241,250,0.7)';
  const label = opt.selectable ? `${req.actionLabel.replace('SELECT', 'CHOOSE')}` : opt.badge === 'current' ? 'YOUR PROTECTION' : 'ALREADY INCLUDED';
  fit(ctx, label, inner - 40, 60, BODY, '700');
  const lw = ctx.measureText(label).width;
  ctx.fillText(label, (W - lw) / 2, by + 86);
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
  glowMat: THREE.MeshBasicMaterial;
  confirmMat: THREE.MeshBasicMaterial;
  mats: THREE.Material[];
  baseOffset: number;
  /** resting depth (side cards stand further back) and turn towards the middle */
  baseZ: number;
  baseYaw: number;
  /** 0..1 eased "this one is highlighted" */
  hot: number;
}

export interface InsuranceGateUpdate {
  /** the package the player confirmed (once) */
  picked: string | null;
  /** the picker is over (confirmed, skipped or timed out) */
  done: boolean;
}

function confirmTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(4,14,28,0.78)';
  roundRect(ctx, 4, 4, 504, 88, 44);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#38d4ff';
  roundRect(ctx, 4, 4, 504, 88, 44);
  ctx.stroke();
  ctx.fillStyle = '#38d4ff';
  ctx.font = `700 44px ${BODY}`;
  const t = 'ENTER  ·  CONFIRM';
  ctx.fillText(t, (512 - ctx.measureText(t).width) / 2, 63);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * The insurance choice as part of the world: three holographic cards hover above the road ahead
 * of the car (they follow it, so they are always on the way) while the game runs a little slower.
 * Read first; then 1-3 highlights a package and Enter confirms it.
 */
export class InsuranceGates {
  private readonly group = new THREE.Group();
  private readonly gates: Gate[] = [];
  private readonly geoms: THREE.BufferGeometry[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly fwd = new THREE.Vector3();
  private placed = false;
  private time = 0;
  private selected = -1;
  private confirmedIndex: number | null = null;
  private doneAt = 0;
  private finished = false;
  private disposed = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly request: InsuranceGateRequest,
    camera: THREE.PerspectiveCamera
  ) {
    this.group.name = 'InsuranceGates';

    const glowTex = glowTexture();
    const confirmTex = confirmTexture();
    this.textures.push(glowTex, confirmTex);
    const n = request.options.length;
    request.options.forEach((option, i) => {
      this.gates.push(this.buildGate(option, i, (i - (n - 1) / 2) * SPACING, glowTex, confirmTex));
    });
    // start on the package the numbers recommend, so Enter alone is a sensible answer
    const best = this.gates.findIndex((g) => g.option.badge === 'best');
    this.selected = best >= 0 ? best : this.gates.findIndex((g) => g.option.selectable);
    this.scene.add(this.group);
    this.update(0, camera);
  }

  private buildGate(option: InsuranceGateOption, index: number, offset: number, glowTex: THREE.Texture, confirmTex: THREE.Texture): Gate {
    const g = new THREE.Group();
    const mats: THREE.Material[] = [];
    const accent = option.badge === 'best' ? new THREE.Color('#ffb347') : option.selectable ? new THREE.Color('#38d4ff') : new THREE.Color('#6d8aa0');

    const tex = new THREE.CanvasTexture(drawCard(option, index, this.request));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.textures.push(tex);
    const panelMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false });
    mats.push(panelMat);
    const panelGeo = new THREE.PlaneGeometry(PANEL_W, PANEL_H);
    this.geoms.push(panelGeo);
    const panel = new THREE.Mesh(panelGeo, panelMat);
    panel.position.y = PANEL_Y;
    panel.renderOrder = 20;
    g.add(panel);

    const glowMat = new THREE.MeshBasicMaterial({ map: glowTex, color: accent.clone().multiplyScalar(2.6), transparent: true, opacity: 0.3, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false });
    mats.push(glowMat);
    const glowGeo = new THREE.PlaneGeometry(PANEL_W * 1.6, PANEL_H * 1.4);
    this.geoms.push(glowGeo);
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.set(0, PANEL_Y, -0.08);
    glow.renderOrder = 19;
    g.add(glow);

    // "Enter" tag under the highlighted card
    const confirmMat = new THREE.MeshBasicMaterial({ map: confirmTex, transparent: true, opacity: 0, depthWrite: false, depthTest: false, toneMapped: false });
    mats.push(confirmMat);
    const confirmGeo = new THREE.PlaneGeometry(2.6, 0.49);
    this.geoms.push(confirmGeo);
    const confirm = new THREE.Mesh(confirmGeo, confirmMat);
    confirm.position.set(0, PANEL_Y - PANEL_H / 2 - 0.55, 0.02);
    confirm.renderOrder = 22;
    g.add(confirm);

    // a shallow arc: the outer cards stand a little further back and turn towards the middle
    const k = offset / SPACING;
    const baseZ = -Math.abs(k) * 1.1;
    const baseYaw = -k * 0.2;
    g.position.set(offset, 0, baseZ);
    g.rotation.y = baseYaw;
    this.group.add(g);
    return { option, group: g, panelMat, glowMat, confirmMat, mats, baseOffset: offset, baseZ, baseYaw, hot: 0 };
  }

  /** Highlight a package (1-3). Ignored while the offer is still being read */
  public select(index: number): boolean {
    if (this.finished || this.confirmedIndex !== null || this.time < READ_TIME) return false;
    const gate = this.gates[index];
    if (!gate || !gate.option.selectable) return false;
    this.selected = index;
    return true;
  }

  /** Arrow keys / A D: highlight the next selectable package to the left (-1) or right (+1) */
  public move(dir: number): boolean {
    if (this.finished || this.confirmedIndex !== null || this.time < READ_TIME) return false;
    for (let i = this.selected + dir; i >= 0 && i < this.gates.length; i += dir) {
      if (this.gates[i].option.selectable) {
        this.selected = i;
        return true;
      }
    }
    return false;
  }

  /** Enter: take the highlighted package. Returns its key */
  public confirm(): string | null {
    if (this.finished || this.confirmedIndex !== null || this.time < READ_TIME) return null;
    const gate = this.gates[this.selected];
    if (!gate || !gate.option.selectable) return null;
    this.confirmedIndex = this.selected;
    this.doneAt = this.time;
    return gate.option.key;
  }

  /** Dismiss without choosing */
  public skip(): void {
    if (this.confirmedIndex === null && !this.finished) {
      this.finished = true;
      this.doneAt = this.time;
    }
  }

  /** Slow-motion should ease off as soon as the player has decided */
  public isDeciding(): boolean {
    return !this.finished && this.confirmedIndex === null;
  }

  /**
   * The cards hang in front of the camera in a shallow arc, at a distance where all three fit
   * whatever the screen shape, and turn with the view a moment late so they feel placed in the
   * world. (They are drawn in their own pass on top of it: a tree or a wall can never cover them.)
   */
  private placeInView(camera: THREE.PerspectiveCamera, dt: number): void {
    const halfV = Math.tan((camera.fov * Math.PI) / 360);
    const halfH = halfV * camera.aspect;
    const n = this.gates.length;
    const spanW = (n - 1) * SPACING + PANEL_W * 1.2;
    const spanH = PANEL_H * 1.2;
    // the cards take up about 60 % of the width / 56 % of the height: the world stays visible
    const dist = Math.max(spanW / 2 / (halfH * 0.6), spanH / 2 / (halfV * 0.56), 9);
    if (!this.placed) {
      this.group.quaternion.copy(camera.quaternion);
      this.placed = true;
    } else {
      // the cards turn with the view a moment late: they hang in the world, not on the glass
      this.group.quaternion.slerp(camera.quaternion, Math.min(1, dt * 4.5));
    }
    this.fwd.set(0, 0, -1).applyQuaternion(this.group.quaternion);
    this.group.position.copy(camera.position).addScaledVector(this.fwd, dist);
  }

  public update(dt: number, camera: THREE.PerspectiveCamera): InsuranceGateUpdate {
    this.time += dt;
    const picked: string | null = null;
    this.placeInView(camera, dt);

    if (!this.finished && this.confirmedIndex === null && this.time > MAX_SECONDS) this.skip();

    const intro = Math.min(1, this.time / FADE_IN);
    const easeIn = 1 - Math.pow(1 - intro, 3);
    const leaving = this.finished || this.confirmedIndex !== null;
    const outT = leaving ? Math.min(1, (this.time - this.doneAt) / FADE_OUT) : 0;

        this.gates.forEach((gate, i) => {
      const chosen = this.confirmedIndex === i;
      const isSel = this.selected === i && !this.finished;
      gate.hot += ((isSel ? 1 : 0) - gate.hot) * Math.min(1, dt * 7);
      const fade = leaving ? (chosen ? 1 - Math.max(0, outT - 0.4) / 0.6 : 1 - Math.min(1, outT * 2)) : 1;
      const alpha = easeIn * Math.max(0, fade);
      const bob = Math.sin(this.time * 1.5 + i * 1.7) * 0.06;
      const sc = (0.9 + 0.1 * easeIn) * (1 + 0.18 * gate.hot) * (chosen ? 1 + Math.sin(Math.min(1, outT * 3) * Math.PI) * 0.1 : 1);
      gate.group.scale.setScalar(sc);
      // scale about the card centre, not the road: the highlighted card grows in place
      gate.group.position.y = bob - PANEL_Y * (sc - 1);
      // the highlighted card steps towards the car so it is drawn over its neighbours
      gate.group.position.z = gate.baseZ + 1.0 * gate.hot;
      gate.group.rotation.y = gate.baseYaw * (1 - 0.85 * gate.hot);
      gate.panelMat.opacity = alpha * (0.93 + 0.07 * gate.hot);
      gate.glowMat.opacity = alpha * (0.12 + 0.55 * gate.hot);
      gate.confirmMat.opacity = alpha * gate.hot * (this.time > READ_TIME ? 1 : 0);
    });

    const done = leaving && this.time - this.doneAt > FADE_OUT;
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
