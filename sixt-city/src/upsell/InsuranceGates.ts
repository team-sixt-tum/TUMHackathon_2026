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
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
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

const CYAN = '#2fd2ff';
const ORANGE = '#ff5f00';
const GREEN = '#34d399';
const SAVINGS_GREEN = '#7be3a6';
const TEXT = 'rgba(255,255,255,0.94)';
const GREY = 'rgba(255,255,255,0.66)';

const CARD_W = 768;
const CARD_H = Math.round((CARD_W * PANEL_H) / PANEL_W);
const CARD_BLEED = 36;

const CONFIRM_W = 512;
const CONFIRM_H = 104;
const CONFIRM_BLEED = 24;

function spaced(ctx: CanvasRenderingContext2D, px: number): void {
  (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`;
}

/**
 * The game's HUD glass card (.fx-level-hud.insurance):
 * subtle dark drop shadow, clean dark vertical glass gradient,
 * hairline perimeter border, and a crisp top accent line curving into the top corners.
 */
function glass(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  r: number,
  accent: string,
  topBar = 7
): void {
  // 1. Clean outer dark drop shadow (clipped strictly outside the translucent card)
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.shadowColor = 'rgba(0,0,0,0.36)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  roundRect(ctx, 0, 0, w, h, r);
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.globalCompositeOperation = 'destination-out';
  roundRect(ctx, 0, 0, w, h, r);
  ctx.fill();
  ctx.restore();

  // 2. Clean dark translucent vertical glass fill (matches .fx-level-hud)
  ctx.save();
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, 'rgba(8,10,14,0.68)');
  bg.addColorStop(1, 'rgba(8,10,14,0.5)');
  ctx.fillStyle = bg;
  roundRect(ctx, 0, 0, w, h, r);
  ctx.fill();

  // 3. Hairline perimeter border (var(--fx-line))
  ctx.clip();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  roundRect(ctx, 1.5, 1.5, w - 3, h - 3, Math.max(0, r - 1.5));
  ctx.stroke();
  ctx.restore();

  // 4. Crisp top accent line matching CSS `border-top: 2px solid <accent>; border-radius: 10px`
  ctx.save();
  ctx.beginPath();
  ctx.arc(r, r, r, Math.PI, Math.PI * 1.5, false);
  ctx.lineTo(w - r, 0);
  ctx.arc(w - r, r, r, Math.PI * 1.5, Math.PI * 2, false);
  ctx.ellipse(w - r, r, r, Math.max(1, r - topBar), 0, 0, -Math.PI / 2, true);
  ctx.lineTo(r, topBar);
  ctx.ellipse(r, r, r, Math.max(1, r - topBar), 0, -Math.PI / 2, -Math.PI, true);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.restore();
}

/** Dot + letter-spaced label (the "• INSURANCE POINT" line of the HUD card) */
function eyebrow(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.arc(x + 11, y - 13, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.font = `600 42px ${BODY}`;
  spaced(ctx, 7);
  ctx.fillStyle = color;
  ctx.fillText(label, x + 40, y);
  spaced(ctx, 0);
}

/** Tier as crisp stars, matching .ins-card-stars */
function stars(ctx: CanvasRenderingContext2D, filled: number, total: number, right: number, cy: number, color: string): void {
  const r = 21;
  const step = 54;
  for (let i = 0; i < total; i++) {
    const cx = right - r - (total - 1 - i) * step;
    const active = i < filled;
    ctx.save();
    if (active) {
      ctx.fillStyle = color;
      star(ctx, cx, cy, r, true);
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 3.5;
      ctx.lineJoin = 'round';
      star(ctx, cx, cy, r - 1.5, false);
    }
    ctx.restore();
  }
}

/** One package: little text, lots of room. Same look as the HUD level / insurance card */
function drawCard(opt: InsuranceGateOption, index: number, req: InsuranceGateRequest): HTMLCanvasElement {
  void index;
  const W = CARD_W;
  const H = CARD_H;
  const canvas = document.createElement('canvas');
  canvas.width = W + CARD_BLEED * 2;
  canvas.height = H + CARD_BLEED * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(CARD_BLEED, CARD_BLEED);

  const best = opt.badge === 'best';
  const current = opt.badge === 'current';
  const topAccent = best ? ORANGE : CYAN;
  const eyebrowColor = best ? ORANGE : current ? GREEN : CYAN;
  const starColor = best ? ORANGE : current ? GREEN : CYAN;

  glass(ctx, W, H, 28, topAccent, 7);

  const pad = 68;
  const inner = W - pad * 2;
  ctx.textBaseline = 'alphabetic';

  // eyebrow + tier stars
  const tag = best ? 'BEST FIT' : current ? 'YOUR CURRENT' : 'PROTECTION';
  eyebrow(ctx, tag, pad, 114, eyebrowColor);
  if (opt.tier > 0) stars(ctx, opt.tier, 3, W - pad, 100, starColor);

  // name + price
  const name = opt.title.toUpperCase();
  fit(ctx, name, inner, 114, DISPLAY);
  text(ctx, name, pad, 254, TEXT);
  fit(ctx, opt.price, inner, 58, BODY, '500');
  spaced(ctx, 3);
  text(ctx, opt.price.toUpperCase(), pad, 330, GREY);
  spaced(ctx, 0);

  // the one number that matters
  const zero = opt.yourCost === 0;
  const tierCosts = req.options.filter((o) => o.tier > 0).map((o) => o.yourCost);
  const minTierCost = tierCosts.length ? Math.min(...tierCosts) : 0;
  const isMinLuxuryCap = opt.tier > 0 && opt.yourCost > 0 && opt.yourCost === minTierCost;

  ctx.font = `500 44px ${BODY}`;
  spaced(ctx, 4);
  text(ctx, req.hasRealDamage ? 'YOU WOULD PAY' : 'A CRASH COSTS YOU', pad, 474, GREY);
  spaced(ctx, 0);
  if (isMinLuxuryCap) {
    ctx.font = `500 30px ${BODY}`;
    spaced(ctx, 3);
    text(ctx, 'MIN. DEDUCTIBLE FOR THIS CAR', pad, 520, 'rgba(255,255,255,0.52)');
    spaced(ctx, 0);
  }
  const val = euro(opt.yourCost);
  fit(ctx, val, inner, 174, DISPLAY);
  text(ctx, val, pad, 712, zero ? SAVINGS_GREEN : TEXT);
  if (opt.savings > 0) {
    ctx.font = `600 50px ${BODY}`;
    spaced(ctx, 2);
    text(ctx, `SAVES ${euro(opt.savings)}`, pad, 792, SAVINGS_GREEN);
    spaced(ctx, 0);
  }

  // subtle hairline divider before features (matches .fx-car-actions / .ins-card)
  ctx.fillStyle = 'rgba(255,255,255,0.11)';
  ctx.fillRect(pad, 840, inner, 2);

  // up to 3 features, highlighting what is added compared to the tier below
  const prevOpt = opt.tier >= 2 ? req.options.find((o) => o.tier === opt.tier - 1) : undefined;
  const prevSet = new Set((prevOpt?.features ?? []).map((f) => f.trim().toLowerCase()));
  const cleanFeatures = opt.features.filter(Boolean);
  const added = prevOpt ? cleanFeatures.filter((f) => !prevSet.has(f.trim().toLowerCase())) : [];
  const base = prevOpt ? cleanFeatures.filter((f) => prevSet.has(f.trim().toLowerCase())) : cleanFeatures;
  const shown: Array<{ label: string; extra: boolean }> = [
    ...base.slice(0, Math.max(0, 3 - added.length)).map((label) => ({ label, extra: false })),
    ...added.slice(0, 3).map((label) => ({ label, extra: true })),
  ];

  let fy = 900;
  for (const item of shown) {
    const labelColor = item.extra ? topAccent : 'rgba(255,255,255,0.86)';
    if (item.extra) {
      ctx.font = `700 40px ${BODY}`;
      text(ctx, '+', pad, fy, topAccent);
    } else {
      ctx.fillStyle = opt.tier > 0 ? topAccent : 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      ctx.arc(pad + 8, fy - 12, 6.5, 0, Math.PI * 2);
      ctx.fill();
    }
    let t = item.label;
    const size = fit(ctx, t, inner - 38, 40, BODY, item.extra ? '600' : '500');
    while (size <= 24 && ctx.measureText(t).width > inner - 38 && t.length > 6) {
      t = t.slice(0, -2);
      if (ctx.measureText(`${t}…`).width <= inner - 38) {
        t = `${t}…`;
        break;
      }
    }
    text(ctx, t, pad + 34, fy, labelColor);
    fy += 54;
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

interface Gate {
  option: InsuranceGateOption;
  group: THREE.Group;
  panel: THREE.Mesh;
  frame: THREE.Mesh;
  panelMat: THREE.MeshBasicMaterial;
  frameMat: THREE.MeshBasicMaterial;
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

/** Crisp, matte selection border overlay (no neon glow) faded in on the active card */
function selectionFrameTexture(accent: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = CARD_W + CARD_BLEED * 2;
  c.height = CARD_H + CARD_BLEED * 2;
  const ctx = c.getContext('2d')!;
  ctx.translate(CARD_BLEED, CARD_BLEED);

  const r = 28;
  const strokeW = 6;
  ctx.lineWidth = strokeW;
  ctx.strokeStyle = accent;
  roundRect(ctx, strokeW / 2, strokeW / 2, CARD_W - strokeW, CARD_H - strokeW, Math.max(0, r - strokeW / 2));
  ctx.stroke();

  // Slightly bolder top bar on the active card
  const topBar = 11;
  ctx.beginPath();
  ctx.arc(r, r, r, Math.PI, Math.PI * 1.5, false);
  ctx.lineTo(CARD_W - r, 0);
  ctx.arc(CARD_W - r, r, r, Math.PI * 1.5, Math.PI * 2, false);
  ctx.ellipse(CARD_W - r, r, r, Math.max(1, r - topBar), 0, 0, -Math.PI / 2, true);
  ctx.lineTo(r, topBar);
  ctx.ellipse(r, r, r, Math.max(1, r - topBar), 0, -Math.PI / 2, -Math.PI, true);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function confirmTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = CONFIRM_W + CONFIRM_BLEED * 2;
  c.height = CONFIRM_H + CONFIRM_BLEED * 2;
  const ctx = c.getContext('2d')!;
  ctx.translate(CONFIRM_BLEED, CONFIRM_BLEED);

  glass(ctx, CONFIRM_W, CONFIRM_H, 22, CYAN, 6);

  const keyLabel = 'ENTER';
  const actionLabel = 'CONFIRM';
  ctx.textBaseline = 'middle';

  ctx.font = `600 34px ${BODY}`;
  spaced(ctx, 3);
  const keyTextW = ctx.measureText(keyLabel).width;
  const keyPadX = 24;
  const keyBoxW = keyTextW + keyPadX * 2;
  const keyBoxH = 54;

  ctx.font = `600 38px ${BODY}`;
  spaced(ctx, 6);
  const actionW = ctx.measureText(actionLabel).width;

  const gap = 24;
  const startX = (CONFIRM_W - (keyBoxW + gap + actionW)) / 2;
  const centerY = CONFIRM_H / 2 + 2;
  const keyBoxY = centerY - keyBoxH / 2;

  // <kbd> keycap matching .ins-task kbd
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  roundRect(ctx, startX, keyBoxY, keyBoxW, keyBoxH, 12);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.38)';
  roundRect(ctx, startX, keyBoxY, keyBoxW, keyBoxH, 12);
  ctx.stroke();
  ctx.restore();

  ctx.font = `600 34px ${BODY}`;
  spaced(ctx, 3);
  ctx.fillStyle = TEXT;
  ctx.fillText(keyLabel, startX + keyPadX, centerY + 1);

  ctx.font = `600 38px ${BODY}`;
  spaced(ctx, 6);
  text(ctx, actionLabel, startX + keyBoxW + gap, centerY + 1, CYAN);
  spaced(ctx, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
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

    const confirmTex = confirmTexture();
    const cyanFrameTex = selectionFrameTexture(CYAN);
    const orangeFrameTex = selectionFrameTexture(ORANGE);
    this.textures.push(confirmTex, cyanFrameTex, orangeFrameTex);
    const n = request.options.length;
    request.options.forEach((option, i) => {
      const frameTex = option.badge === 'best' ? orangeFrameTex : cyanFrameTex;
      this.gates.push(this.buildGate(option, i, (i - (n - 1) / 2) * SPACING, confirmTex, frameTex));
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

  private buildGate(
    option: InsuranceGateOption,
    index: number,
    offset: number,
    confirmTex: THREE.Texture,
    frameTex: THREE.Texture
  ): Gate {
    const g = new THREE.Group();
    const mats: THREE.Material[] = [];

    const tex = new THREE.CanvasTexture(drawCard(option, index, this.request));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.textures.push(tex);
    const panelMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false });
    mats.push(panelMat);
    const panelGeo = new THREE.PlaneGeometry(
      PANEL_W * ((CARD_W + CARD_BLEED * 2) / CARD_W),
      PANEL_H * ((CARD_H + CARD_BLEED * 2) / CARD_H)
    );
    this.geoms.push(panelGeo);
    const panel = new THREE.Mesh(panelGeo, panelMat);
    panel.position.y = PANEL_Y;
    panel.renderOrder = 20;
    g.add(panel);

    const frameMat = new THREE.MeshBasicMaterial({ map: frameTex, transparent: true, opacity: 0, depthWrite: false, depthTest: false, toneMapped: false });
    mats.push(frameMat);
    const frame = new THREE.Mesh(panelGeo, frameMat);
    frame.position.set(0, PANEL_Y, 0.01);
    frame.renderOrder = 21;
    g.add(frame);

    // "Enter" tag under the highlighted card
    const confirmMat = new THREE.MeshBasicMaterial({ map: confirmTex, transparent: true, opacity: 0, depthWrite: false, depthTest: false, toneMapped: false });
    mats.push(confirmMat);
    const confirmGeo = new THREE.PlaneGeometry(
      2.65 * ((CONFIRM_W + CONFIRM_BLEED * 2) / CONFIRM_W),
      0.54 * ((CONFIRM_H + CONFIRM_BLEED * 2) / CONFIRM_H)
    );
    this.geoms.push(confirmGeo);
    const confirm = new THREE.Mesh(confirmGeo, confirmMat);
    confirm.position.set(0, PANEL_Y - PANEL_H / 2 - 0.56, 0.02);
    confirm.renderOrder = 26;
    g.add(confirm);

    // a shallow arc: the outer cards stand a little further back and turn towards the middle
    const k = offset / SPACING;
    const baseZ = -Math.abs(k) * 1.1;
    const baseYaw = -k * 0.2;
    g.position.set(offset, 0, baseZ);
    g.rotation.y = baseYaw;
    this.group.add(g);
    return { option, group: g, panel, frame, panelMat, frameMat, confirmMat, mats, baseOffset: offset, baseZ, baseYaw, hot: 0 };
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
      gate.hot += ((isSel ? 1 : 0) - gate.hot) * Math.min(1, dt * 8);
      const fade = leaving ? (chosen ? 1 - Math.max(0, outT - 0.4) / 0.6 : 1 - Math.min(1, outT * 2)) : 1;
      const alpha = easeIn * Math.max(0, fade);
      const bob = Math.sin(this.time * 1.5 + i * 1.7) * 0.06;
      const sc = (0.9 + 0.1 * easeIn) * (0.95 + 0.17 * gate.hot) * (chosen ? 1 + Math.sin(Math.min(1, outT * 3) * Math.PI) * 0.1 : 1);
      gate.group.scale.setScalar(sc);
      // outer selected cards nudge slightly inward and step cleanly in front of all neighbours
      gate.group.position.x = gate.baseOffset * (1 - 0.06 * gate.hot);
      gate.group.position.y = bob + 0.24 * gate.hot - PANEL_Y * (sc - 1);
      gate.group.position.z = gate.baseZ * (1 - gate.hot) + 1.2 * gate.hot;
      gate.group.rotation.y = gate.baseYaw * (1 - gate.hot);
      gate.panel.renderOrder = isSel ? 24 : 20;
      gate.frame.renderOrder = isSel ? 25 : 21;
      // unselected cards dim cleanly so the selected card is immediately unmistakable
      gate.panelMat.opacity = alpha * (0.58 + 0.42 * gate.hot);
      gate.panelMat.color.setScalar(0.76 + 0.24 * gate.hot);
      gate.frameMat.opacity = alpha * gate.hot;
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
