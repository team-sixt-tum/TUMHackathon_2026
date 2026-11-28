import * as THREE from 'three';

/** Flat ring / polyline: [x0, z0, x1, z1, ...] */
export type Ring = number[];

export function hash(n: number): number {
  let h = Math.imul(n | 0, 2654435761) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

export function ringArea(a: Ring): number {
  let s = 0;
  for (let i = 0, n = a.length; i < n; i += 2) {
    const j = (i + 2) % n;
    s += a[i] * a[j + 1] - a[j] * a[i + 1];
  }
  return s / 2;
}

export function ringPerimeter(a: Ring): number {
  let s = 0;
  for (let i = 0, n = a.length; i < n; i += 2) {
    const j = (i + 2) % n;
    s += Math.hypot(a[j] - a[i], a[j + 1] - a[i + 1]);
  }
  return s;
}

export function ringCentroid(a: Ring): [number, number] {
  let x = 0;
  let z = 0;
  for (let i = 0; i < a.length; i += 2) {
    x += a[i];
    z += a[i + 1];
  }
  const n = a.length / 2;
  return [x / n, z / n];
}

export function inPoly(x: number, z: number, a: Ring): boolean {
  let c = false;
  for (let i = 0, n = a.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = a[i];
    const zi = a[i + 1];
    const xj = a[j];
    const zj = a[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

const toV2 = (a: Ring): THREE.Vector2[] => {
  const o: THREE.Vector2[] = [];
  for (let i = 0; i < a.length; i += 2) o.push(new THREE.Vector2(a[i], a[i + 1]));
  return o;
};

/** Triangulate a polygon with holes */
export function triangulate(outer: Ring, holes?: Ring[]): { all: THREE.Vector2[]; tris: number[][] } {
  const c = toV2(outer);
  const hs = (holes ?? []).map(toV2);
  let tris: number[][];
  try {
    tris = THREE.ShapeUtils.triangulateShape(c, hs);
  } catch {
    tris = [];
  }
  return { all: c.concat(...hs), tris };
}

/** Offset a ring towards its inside (d > 0); null if the result degenerates. */
export function insetRing(ring: Ring, d: number, inwardSign: number): Ring | null {
  const n = ring.length / 2;
  const out: Ring = new Array(ring.length);
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n;
    const q = (i + 1) % n;
    const ax = ring[i * 2] - ring[p * 2];
    const az = ring[i * 2 + 1] - ring[p * 2 + 1];
    const bx = ring[q * 2] - ring[i * 2];
    const bz = ring[q * 2 + 1] - ring[i * 2 + 1];
    const al = Math.hypot(ax, az) || 1;
    const bl = Math.hypot(bx, bz) || 1;
    const n1x = (-az / al) * inwardSign;
    const n1z = (ax / al) * inwardSign;
    const n2x = (-bz / bl) * inwardSign;
    const n2z = (bx / bl) * inwardSign;
    let mx = n1x + n2x;
    let mz = n1z + n2z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-4) {
      mx = n1x;
      mz = n1z;
    } else {
      mx /= ml;
      mz /= ml;
    }
    const cos = Math.max(0.42, mx * n1x + mz * n1z);
    out[i * 2] = ring[i * 2] + (mx * d) / cos;
    out[i * 2 + 1] = ring[i * 2 + 1] + (mz * d) / cos;
  }
  for (let i = 0; i < n; i++) {
    const q = (i + 1) % n;
    const ox = ring[q * 2] - ring[i * 2];
    const oz = ring[q * 2 + 1] - ring[i * 2 + 1];
    const nx = out[q * 2] - out[i * 2];
    const nz = out[q * 2 + 1] - out[i * 2 + 1];
    if (ox * nx + oz * nz < 0) return null;
  }
  return out;
}

/** Growable non-indexed mesh buffer with optional per-vertex facade data (wuv) */
export class Geo {
  public n = 0;
  private cap = 3000;
  private pos = new Float32Array(this.cap * 3);
  private nor = new Float32Array(this.cap * 3);
  private col = new Float32Array(this.cap * 3);
  private wuv: Float32Array | null;

  constructor(withWuv: boolean) {
    this.wuv = withWuv ? new Float32Array(this.cap * 4) : null;
  }

  private grow(): void {
    this.cap *= 2;
    const g = (a: Float32Array, s: number) => {
      const b = new Float32Array(this.cap * s);
      b.set(a);
      return b;
    };
    this.pos = g(this.pos, 3);
    this.nor = g(this.nor, 3);
    this.col = g(this.col, 3);
    if (this.wuv) this.wuv = g(this.wuv, 4);
  }

  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: THREE.Color, u = 0, vv = 0, s = 0, k = 0): void {
    if (this.n >= this.cap) this.grow();
    const i = this.n * 3;
    this.pos[i] = x;
    this.pos[i + 1] = y;
    this.pos[i + 2] = z;
    this.nor[i] = nx;
    this.nor[i + 1] = ny;
    this.nor[i + 2] = nz;
    this.col[i] = c.r;
    this.col[i + 1] = c.g;
    this.col[i + 2] = c.b;
    if (this.wuv) {
      const j = this.n * 4;
      this.wuv[j] = u;
      this.wuv[j + 1] = vv;
      this.wuv[j + 2] = s;
      this.wuv[j + 3] = k;
    }
    this.n++;
  }

  /** Triangle with automatic normal; winding flipped so the normal agrees with the hint */
  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    c: THREE.Color, hx: number, hy: number, hz: number
  ): void {
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l;
    ny /= l;
    nz /= l;
    if (nx * hx + ny * hy + nz * hz < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
      this.v(ax, ay, az, nx, ny, nz, c);
      this.v(cx, cy, cz, nx, ny, nz, c);
      this.v(bx, by, bz, nx, ny, nz, c);
    } else {
      this.v(ax, ay, az, nx, ny, nz, c);
      this.v(bx, by, bz, nx, ny, nz, c);
      this.v(cx, cy, cz, nx, ny, nz, c);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, this.n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, this.n * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, this.n * 3), 3));
    if (this.wuv) g.setAttribute('wuv', new THREE.BufferAttribute(this.wuv.slice(0, this.n * 4), 4));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** Flat (y = const) layer: position + colour + planar uv */
export class Flat {
  private readonly p: number[] = [];
  private readonly c: number[] = [];

  constructor(private readonly tile: number) {}

  tri(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, col: THREE.Color): void {
    // upward facing (counter-clockwise seen from +y)
    const cr = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (cr > 0) this.p.push(ax, az, cx, cz, bx, bz);
    else this.p.push(ax, az, bx, bz, cx, cz);
    for (let i = 0; i < 3; i++) this.c.push(col.r, col.g, col.b);
  }

  poly(outer: Ring, holes: Ring[] | undefined, col: THREE.Color): void {
    const { all, tris } = triangulate(outer, holes);
    for (const t of tris) {
      this.tri(all[t[0]].x, all[t[0]].y, all[t[1]].x, all[t[1]].y, all[t[2]].x, all[t[2]].y, col);
    }
  }

  disc(x: number, z: number, r: number, col: THREE.Color, seg = 10): void {
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const b = ((i + 1) / seg) * Math.PI * 2;
      this.tri(x, z, x + Math.cos(a) * r, z + Math.sin(a) * r, x + Math.cos(b) * r, z + Math.sin(b) * r, col);
    }
  }

  /** Polyline ribbon with mitred joints and optional lateral offset */
  ribbon(pts: Ring, width: number, col: THREE.Color, offset = 0, caps = true): void {
    const n = pts.length / 2;
    if (n < 2) return;
    const hw = width / 2;
    let plx = 0;
    let plz = 0;
    let prx = 0;
    let prz = 0;
    for (let i = 0; i < n; i++) {
      const x = pts[i * 2];
      const z = pts[i * 2 + 1];
      let d1x = 0;
      let d1z = 0;
      let d2x = 0;
      let d2z = 0;
      if (i > 0) {
        d1x = x - pts[i * 2 - 2];
        d1z = z - pts[i * 2 - 1];
        const l = Math.hypot(d1x, d1z) || 1;
        d1x /= l;
        d1z /= l;
      }
      if (i < n - 1) {
        d2x = pts[i * 2 + 2] - x;
        d2z = pts[i * 2 + 3] - z;
        const l = Math.hypot(d2x, d2z) || 1;
        d2x /= l;
        d2z /= l;
      }
      if (i === 0) {
        d1x = d2x;
        d1z = d2z;
      }
      if (i === n - 1) {
        d2x = d1x;
        d2z = d1z;
      }
      let nx = -(d1z + d2z);
      let nz = d1x + d2x;
      const nl = Math.hypot(nx, nz);
      if (nl < 1e-5) {
        nx = -d1z;
        nz = d1x;
      } else {
        nx /= nl;
        nz /= nl;
      }
      const cos = Math.max(0.5, nx * -d1z + nz * d1x);
      const m = 1 / cos;
      const cx = x + nx * offset * m;
      const cz = z + nz * offset * m;
      const lx = cx + nx * hw * m;
      const lz = cz + nz * hw * m;
      const rx = cx - nx * hw * m;
      const rz = cz - nz * hw * m;
      if (i > 0) {
        this.tri(plx, plz, prx, prz, lx, lz, col);
        this.tri(prx, prz, rx, rz, lx, lz, col);
      }
      if (caps && (i === 0 || i === n - 1) && width > 1.2) this.disc(cx, cz, hw, col, 8);
      plx = lx;
      plz = lz;
      prx = rx;
      prz = rz;
    }
  }

  /** Dashed line along a polyline */
  dashes(pts: Ring, width: number, col: THREE.Color, offset: number, dash: number, gap: number): void {
    const n = pts.length / 2;
    let carry = 0;
    for (let i = 0; i < n - 1; i++) {
      const x0 = pts[i * 2];
      const z0 = pts[i * 2 + 1];
      const x1 = pts[i * 2 + 2];
      const z1 = pts[i * 2 + 3];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.01) continue;
      const dx = (x1 - x0) / len;
      const dz = (z1 - z0) / len;
      const nx = -dz;
      const nz = dx;
      let t = carry;
      while (t < len) {
        const a = Math.max(0, t);
        const b = Math.min(len, t + dash);
        if (b - a > 0.3) {
          const ax = x0 + dx * a + nx * offset;
          const az = z0 + dz * a + nz * offset;
          const bx = x0 + dx * b + nx * offset;
          const bz = z0 + dz * b + nz * offset;
          const w = width / 2;
          this.tri(ax + nx * w, az + nz * w, ax - nx * w, az - nz * w, bx + nx * w, bz + nz * w, col);
          this.tri(ax - nx * w, az - nz * w, bx - nx * w, bz - nz * w, bx + nx * w, bz + nz * w, col);
        }
        t += dash + gap;
      }
      carry = t - len;
      if (carry > dash + gap) carry = 0;
    }
  }

  mesh(material: THREE.Material, order: number, y = 0): THREE.Mesh {
    const n = this.p.length / 2;
    const pos = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const nor = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = this.p[i * 2];
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = this.p[i * 2 + 1];
      nor[i * 3 + 1] = 1;
      uv[i * 2] = this.p[i * 2] / this.tile;
      uv[i * 2 + 1] = this.p[i * 2 + 1] / this.tile;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.c), 3));
    const m = new THREE.Mesh(g, material);
    m.renderOrder = order;
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    return m;
  }
}

export function canvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeat = true
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Fill with a base colour and random grey specks; returns the seeded RNG for further drawing */
export function speckle(
  ctx: CanvasRenderingContext2D,
  s: number,
  base: string,
  amount: number,
  count: number,
  sizeMax = 2
): () => number {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, s, s);
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < count; i++) {
    const v = Math.floor(128 + (rnd() - 0.5) * amount);
    ctx.fillStyle = `rgba(${v},${v},${v},${0.1 + rnd() * 0.18})`;
    const r = 0.5 + rnd() * sizeMax;
    ctx.fillRect(rnd() * s, rnd() * s, r, r);
  }
  return rnd;
}

const tmpColor = new THREE.Color();

/** OSM colour tag -> toned-down THREE.Color (or the fallback) */
export function parseColor(str: string | undefined, fallback: THREE.Color | null): THREE.Color | null {
  if (!str) return fallback;
  let s = String(str).trim().toLowerCase().replace(/\s|_/g, '');
  if (/^[0-9a-f]{6}$/.test(s)) s = '#' + s;
  if (s.startsWith('#') && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s)) return fallback;
  if (!s.startsWith('#') && (THREE.Color.NAMES as Record<string, number>)[s] === undefined) return fallback;
  tmpColor.set(s);
  const out = tmpColor.clone();
  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);
  out.setHSL(hsl.h, Math.min(hsl.s, 0.55), Math.min(0.9, Math.max(0.16, hsl.l)));
  return out;
}
