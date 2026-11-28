import * as THREE from 'three';
import { InsuranceGateOption, InsuranceGateRequest } from './insuranceGateData';

/** Metres between the centres of two neighbouring cards, and how far ahead of the car they hover */
const SPACING = 6.0;
const PANEL_W = 4.7;
const PANEL_H = 6.7;
/** height of the card centre above the middle of the screen (metres at card distance) */
const PANEL_Y = 0;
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

const ORANGE = '#ff6a1f';
const GREEN = '#7be3a6';
const RED = '#ff7a6e';
const GREY = 'rgba(255,255,255,0.62)';

function spaced(ctx: CanvasRenderingContext2D, px: number): void {
  (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`;
}

/** The game's level-card glass: dark, soft corners, a hairline edge */
function glass(ctx: CanvasRenderingContext2D, W: number, H: number, r: number): void {
  // the same translucent glass as the card at the top of the screen
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, 'rgba(8,10,14,0.68)');
  bg.addColorStop(1, 'rgba(8,10,14,0.5)');
  ctx.fillStyle = bg;
  roundRect(ctx, 6, 6, W - 12, H - 12, r);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  roundRect(ctx, 6, 6, W - 12, H - 12, r);
  ctx.stroke();
}

/** Orange dot + letter-spaced label (the "LEVEL 2" line of the level card) */
function eyebrow(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x + 10, y - 13, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `600 44px ${BODY}`;
  spaced(ctx, 6);
  ctx.fillStyle = color;
  ctx.fillText(label, x + 40, y);
  spaced(ctx, 0);
}

/** Tier as progress pills, like the level card's */
function pills(ctx: CanvasRenderingContext2D, filled: number, total: number, right: number, y: number, color: string): void {
  const w = 52;
  const gap = 12;
  for (let i = 0; i < total; i++) {
    const x = right - (total - i) * w - (total - 1 - i) * gap;
    ctx.fillStyle = i < filled ? color : 'rgba(255,255,255,0.2)';
    roundRect(ctx, x, y, w, 12, 6);
    ctx.fill();
  }
}

/** One package: little text, lots of room. Same look as the level card */
function drawCard(opt: InsuranceGateOption, index: number, req: InsuranceGateRequest): HTMLCanvasElement {
  void index;
  const W = 768;
  const H = Math.round((W * PANEL_H) / PANEL_W);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const best = opt.badge === 'best';
  const current = opt.badge === 'current';
  glass(ctx, W, H, 30);

  const pad = 70;
  const inner = W - pad * 2;
  ctx.textBaseline = 'alphabetic';

  // eyebrow + tier pills
  const tag = best ? 'BEST FIT' : current ? 'YOUR CURRENT' : 'PROTECTION';
  eyebrow(ctx, tag, pad, 112, best ? ORANGE : current ? GREEN : 'rgba(255,255,255,0.7)');
  if (opt.tier > 0) pills(ctx, opt.tier, 3, W - pad, 94, best ? ORANGE : 'rgba(255,255,255,0.85)');

  // name + price
  const name = opt.title.toUpperCase();
  fit(ctx, name, inner, 116, DISPLAY);
  text(ctx, name, pad, 256, '#f3f5f2');
  fit(ctx, opt.price, inner, 60, BODY, '500');
  spaced(ctx, 3);
  text(ctx, opt.price.toUpperCase(), pad, 332, GREY);
  spaced(ctx, 0);

  // the one number that matters
  const zero = opt.yourCost === 0;
  ctx.font = `500 46px ${BODY}`;
  spaced(ctx, 4);
  text(ctx, req.hasRealDamage ? 'YOU WOULD PAY' : 'A CRASH COSTS YOU', pad, 484, GREY);
  spaced(ctx, 0);
  const val = euro(opt.yourCost);
  fit(ctx, val, inner, 176, DISPLAY);
  text(ctx, val, pad, 728, zero ? GREEN : '#f3f5f2');
  if (opt.savings > 0) {
    ctx.font = `600 52px ${BODY}`;
    spaced(ctx, 2);
    text(ctx, `SAVES ${euro(opt.savings)}`, pad, 812, GREEN);
    spaced(ctx, 0);
  }

  // at most two useful points
  let fy = 916;
  for (const f of opt.features.filter(Boolean).slice(0, 2)) {
    ctx.fillStyle = best ? ORANGE : 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.arc(pad + 8, fy - 13, 8, 0, Math.PI * 2);
    ctx.fill();
    let t = f;
    let size = fit(ctx, t, inner - 40, 44, BODY, '500');
    while (size <= 26 && ctx.measureText(t).width > inner - 40 && t.length > 6) {
      t = t.slice(0, -2);
      if (ctx.measureText(`${t}…`).width <= inner - 40) {
        t = `${t}…`;
        break;
      }
    }
    text(ctx, t, pad + 34, fy, 'rgba(255,255,255,0.86)');
    fy += 64;
  }

  return canvas;
}

/** Text with a soft dark edge so it stays readable over a bright street */
function text(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, color: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = color;
  ctx.fillText(t, x, y);
  ctx.restore();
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
  glass(ctx, 512, 96, 30);
  ctx.font = `600 38px ${BODY}`;
  spaced(ctx, 6);
  ctx.fillStyle = ORANGE;
  const t = 'ENTER · CONFIRM';
  ctx.fillText(t, (512 - ctx.measureText(t).width) / 2, 64);
  spaced(ctx, 0);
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
  private readonly mats: THREE.Material[] = [];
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
    this.selected =
      best >= 0 ? best : this.gates.findIndex((g) => g.option.selectable && g.option.tier > 0) >= 0
        ? this.gates.findIndex((g) => g.option.selectable && g.option.tier > 0)
        : this.gates.findIndex((g) => g.option.selectable);
    this.scene.add(this.group);
    this.update(0, camera);
  }

  private buildGate(option: InsuranceGateOption, index: number, offset: number, glowTex: THREE.Texture, confirmTex: THREE.Texture): Gate {
    const g = new THREE.Group();
    const mats: THREE.Material[] = [];
    const accent = option.badge === 'best' ? new THREE.Color('#ff5f00') : new THREE.Color('#ffffff');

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

    const glowMat = new THREE.MeshBasicMaterial({ map: glowTex, color: accent.clone().multiplyScalar(option.badge === 'best' ? 2.2 : 0.9), transparent: true, opacity: 0.3, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false });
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
    const spanW = (n - 1) * SPACING + PANEL_W * 1.15;
    const spanH = PANEL_H * 1.2;
    // the cards take up about 60 % of the width / 56 % of the height: the world stays visible
    const dist = Math.max(spanW / 2 / (halfH * (n > 3 ? 0.74 : 0.6)), spanH / 2 / (halfV * 0.56), 9);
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
      gate.panelMat.opacity = alpha * (0.94 + 0.06 * gate.hot);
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
    for (const m of this.mats) m.dispose();
    for (const geo of this.geoms) geo.dispose();
    for (const t of this.textures) t.dispose();
  }
}
