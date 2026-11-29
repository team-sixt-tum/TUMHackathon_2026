import * as THREE from 'three';
import type { GameAudio } from '../audio/GameAudio';
import type { TrafficRoad } from '../police/TrafficNetwork';
import type { GameMap } from '../world/GameMap';
import {
  CoinPickupEvent,
  EURO_COIN_MAX_DISCOUNT_EUR,
  EURO_COIN_TOTAL,
  euroCoinStore,
} from './euroCoinStore';

export interface EuroCoin {
  id: number;
  x: number;
  z: number;
  /** true for Coin #0 placed right near the SIXT parking lot so players discover the mechanic */
  starter: boolean;
  root: THREE.Group;
  float: THREE.Group;
  mesh: THREE.Mesh;
  ground: THREE.Mesh;
  label: THREE.Sprite;
  phase: number;
  state: 'idle' | 'collecting' | 'collected';
  anim: number;
}

interface CandidatePoint {
  x: number;
  z: number;
  jitter: number;
}

const COIN_RADIUS = 0.56;
const COIN_THICKNESS = 0.105;
const FLOAT_Y = 1.15;
const PICK_RADIUS = 2.85;
const VIEW_DIST = 180;
const STARTER_VIEW_DIST = 220;
const LABEL_DIST = 34;
const STARTER_LABEL_DIST = 54;
const COLLECT_TIME = 0.28;

const fontsReady: Promise<unknown> =
  typeof document !== 'undefined' && document.fonts
    ? Promise.all([
        document.fonts.load('700 120px Oswald'),
        document.fonts.load('600 64px Oswald'),
      ]).catch(() => undefined)
    : Promise.resolve();

/** Deterministic PRNG (Mulberry32) seeded from map id so coin spots are stable per city */
function makeRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let s = h >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

function drawFivePointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number
): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

/** Authentic bimetallic 1-Euro coin face: gold outer ring with 12 stars + silver inner core + bold 1 € */
function createEuroCoinFaceTexture(): THREE.CanvasTexture {
  const S = 512;
  const cx = S / 2;
  const cy = S / 2;
  return canvasTex(
    S,
    S,
    (ctx) => {
      ctx.clearRect(0, 0, S, S);

      // Outer gold/brass ring
      const goldGrad = ctx.createLinearGradient(0, 0, S, S);
      goldGrad.addColorStop(0, '#fff0a0');
      goldGrad.addColorStop(0.26, '#f6c744');
      goldGrad.addColorStop(0.54, '#d99a1e');
      goldGrad.addColorStop(0.78, '#f9d45c');
      goldGrad.addColorStop(1, '#b57b12');
      ctx.fillStyle = goldGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, S * 0.495, 0, Math.PI * 2);
      ctx.fill();

      // Subtle beveled outer coin lip
      ctx.strokeStyle = 'rgba(255, 250, 220, 0.72)';
      ctx.lineWidth = S * 0.022;
      ctx.beginPath();
      ctx.arc(cx, cy, S * 0.472, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(120, 74, 8, 0.55)';
      ctx.lineWidth = S * 0.01;
      ctx.beginPath();
      ctx.arc(cx, cy, S * 0.452, 0, Math.PI * 2);
      ctx.stroke();

      // 12 European stars around the golden ring
      const starRingR = S * 0.398;
      for (let i = 0; i < 12; i++) {
        const angle = (i / 12) * Math.PI * 2 - Math.PI / 2;
        const sx = cx + Math.cos(angle) * starRingR;
        const sy = cy + Math.sin(angle) * starRingR;
        ctx.fillStyle = 'rgba(130, 82, 10, 0.55)';
        drawFivePointStar(ctx, sx + 1.5, sy + 2, S * 0.024, S * 0.01);
        ctx.fillStyle = '#fff5be';
        drawFivePointStar(ctx, sx, sy, S * 0.023, S * 0.0095);
      }

      // Inner brushed silver/nickel core
      const silverR = S * 0.332;
      const silverGrad = ctx.createLinearGradient(cx - silverR, cy - silverR, cx + silverR, cy + silverR);
      silverGrad.addColorStop(0, '#ffffff');
      silverGrad.addColorStop(0.28, '#e3e8ef');
      silverGrad.addColorStop(0.55, '#bac4d2');
      silverGrad.addColorStop(0.82, '#e6ecf3');
      silverGrad.addColorStop(1, '#9ea9b8');
      ctx.fillStyle = silverGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, silverR, 0, Math.PI * 2);
      ctx.fill();

      // Crisp bimetallic seam between gold ring & silver disc
      ctx.strokeStyle = 'rgba(90, 62, 16, 0.65)';
      ctx.lineWidth = S * 0.014;
      ctx.beginPath();
      ctx.arc(cx, cy, silverR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = S * 0.007;
      ctx.beginPath();
      ctx.arc(cx, cy, silverR - S * 0.012, 0, Math.PI * 2);
      ctx.stroke();

      // Subtle diagonal metallic specular band across silver core
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, silverR - 3, 0, Math.PI * 2);
      ctx.clip();
      const gloss = ctx.createLinearGradient(cx - silverR, cy - silverR * 0.6, cx + silverR * 0.6, cy + silverR);
      gloss.addColorStop(0, 'rgba(255,255,255,0)');
      gloss.addColorStop(0.42, 'rgba(255,255,255,0.28)');
      gloss.addColorStop(0.52, 'rgba(255,255,255,0)');
      ctx.fillStyle = gloss;
      ctx.fillRect(cx - silverR, cy - silverR, silverR * 2, silverR * 2);
      ctx.restore();

      // Bold embossed "1 €" emblem
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${Math.round(S * 0.34)}px Oswald, "Arial Narrow", sans-serif`;
      const glyph = '1€';
      // Emboss shadow
      ctx.fillStyle = 'rgba(72, 52, 14, 0.55)';
      ctx.fillText(glyph, cx + 4, cy + 7);
      // Emboss highlight
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.fillText(glyph, cx - 2.5, cy - 3);
      // Warm metallic gold-bronze face
      const txtGrad = ctx.createLinearGradient(cx, cy - S * 0.16, cx, cy + S * 0.16);
      txtGrad.addColorStop(0, '#9c660e');
      txtGrad.addColorStop(0.45, '#d4961a');
      txtGrad.addColorStop(1, '#7a4d09');
      ctx.fillStyle = txtGrad;
      ctx.fillText(glyph, cx, cy + 2);
      ctx.restore();
    },
    true
  );
}

function createGroundTexture(): THREE.CanvasTexture {
  return canvasTex(128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,220,100,0.65)');
    g.addColorStop(0.5, 'rgba(255,195,55,0.22)');
    g.addColorStop(0.82, 'rgba(255,185,40,0.06)');
    g.addColorStop(1, 'rgba(255,185,40,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(255, 232, 138, 0.92)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(64, 64, 48, 0, Math.PI * 2);
    ctx.stroke();
  });
}

function createCoinLabelTexture(title: string, subtitle: string): THREE.CanvasTexture {
  const W = 768;
  const H = 200;
  return canvasTex(
    W,
    H,
    (ctx) => {
      ctx.fillStyle = 'rgba(10, 12, 16, 0.8)';
      ctx.beginPath();
      const r = 28;
      ctx.moveTo(12 + r, 16);
      ctx.arcTo(W - 12, 16, W - 12, H - 16, r);
      ctx.arcTo(W - 12, H - 16, 12, H - 16, r);
      ctx.arcTo(12, H - 16, 12, 16, r);
      ctx.arcTo(12, 16, W - 12, 16, r);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#ffd23f';
      ctx.fillRect(42, H - 26, W - 84, 7);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 76px Oswald, "Arial Narrow", sans-serif`;
      ctx.fillText(title, W / 2, 98);

      ctx.fillStyle = '#ffd23f';
      ctx.font = `600 46px Oswald, "Arial Narrow", sans-serif`;
      ctx.fillText(subtitle, W / 2, 156);
    },
    true
  );
}

/** CylinderGeometry with upright, unmirrored UVs on both circular coin caps when rotated X = PI/2 */
function createUprightCoinGeometry(radius: number, thickness: number, segments: number): THREE.CylinderGeometry {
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

function polylineLength(pts: number[]): number {
  let len = 0;
  for (let i = 0; i < pts.length - 2; i += 2) {
    len += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
  }
  return len;
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 <= 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function distToPolyline(px: number, pz: number, pts: number[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const d = distToSegment(px, pz, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Hidden 1-Euro coins scattered across the entire map:
 * - 1 obvious starter coin right outside the SIXT parking lot so players discover the reward immediately
 * - 24 hidden coins spread uniformly across all drivable streets/districts of the city
 * - Collectible only while driving a car; each coin grants €1 booking discount, capped at €5 max.
 */
export class EuroCoinSystem {
  public readonly group = new THREE.Group();
  public readonly coins: EuroCoin[] = [];

  private readonly audio: GameAudio;
  private readonly onCollect?: (event: CoinPickupEvent) => void;

  private readonly coinGeo = createUprightCoinGeometry(COIN_RADIUS, COIN_THICKNESS, 40);
  private readonly groundGeo = new THREE.PlaneGeometry(1.9, 1.9);

  private readonly faceTex = createEuroCoinFaceTexture();
  private readonly groundTex = createGroundTexture();
  private readonly starterLabelTex = createCoinLabelTexture('1 € COIN', 'DRIVE OVER · −1 € DISCOUNT');
  private readonly normalLabelTex = createCoinLabelTexture('1 € COIN', '−1 € BOOKING DISCOUNT');

  private readonly rimMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffd23f').multiplyScalar(1.75),
    toneMapped: false,
  });
  private readonly faceMat: THREE.MeshBasicMaterial;
  private readonly groundMat: THREE.MeshBasicMaterial;

  private time = 0;

  constructor(
    parent: THREE.Object3D,
    map: GameMap,
    audio: GameAudio,
    onCollect?: (event: CoinPickupEvent) => void
  ) {
    this.audio = audio;
    this.onCollect = onCollect;
    this.group.name = 'EuroCoins';

    this.faceMat = new THREE.MeshBasicMaterial({
      map: this.faceTex,
      color: new THREE.Color(1.32, 1.32, 1.32),
      toneMapped: false,
    });
    this.groundMat = new THREE.MeshBasicMaterial({
      map: this.groundTex,
      color: new THREE.Color('#ffd23f').multiplyScalar(1.05),
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });

    const placements = this.computePlacements(map, EURO_COIN_TOTAL);
    euroCoinStore.reset(placements.length);

    placements.forEach((p, idx) => {
      this.coins.push(this.createCoin(idx, p.x, p.z, p.starter));
    });

    parent.add(this.group);
  }

  private createCoin(id: number, x: number, z: number, starter: boolean): EuroCoin {
    const root = new THREE.Group();
    root.position.set(x, 0, z);

    const float = new THREE.Group();
    float.position.y = FLOAT_Y;
    root.add(float);

    const mesh = new THREE.Mesh(this.coinGeo, [this.rimMat, this.faceMat, this.faceMat]);
    mesh.rotation.x = Math.PI / 2;
    float.add(mesh);

    const ground = new THREE.Mesh(this.groundGeo, this.groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0.045;
    ground.renderOrder = 1;
    root.add(ground);

    const labelMat = new THREE.SpriteMaterial({
      map: starter ? this.starterLabelTex : this.normalLabelTex,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      opacity: 0,
    });
    const label = new THREE.Sprite(labelMat);
    label.position.y = FLOAT_Y + 1.25;
    label.scale.set(3.0, 0.78, 1);
    label.renderOrder = 3;
    label.visible = false;
    root.add(label);

    for (const o of [mesh, ground, label]) {
      o.castShadow = false;
      o.receiveShadow = false;
    }

    this.group.add(root);
    return {
      id,
      x,
      z,
      starter,
      root,
      float,
      mesh,
      ground,
      label,
      phase: id * 1.37,
      state: 'idle',
      anim: 0,
    };
  }

  private computePlacements(map: GameMap, totalCount: number): Array<{ x: number; z: number; starter: boolean }> {
    const rng = makeRng(`euro-coins:${map.id}`);
    const spawns = map.vehicleSpawns;
    const lotCenter = spawns.length
      ? {
          x: spawns.reduce((s, v) => s + v.x, 0) / spawns.length,
          z: spawns.reduce((s, v) => s + v.z, 0) / spawns.length,
        }
      : { x: map.playerSpawn.x, z: map.playerSpawn.z };

    const isClearOfParkedCars = (x: number, z: number, minDist = 8.5): boolean => {
      for (const v of spawns) {
        if (Math.hypot(x - v.x, z - v.z) < minDist) return false;
      }
      return true;
    };

    const isValidDriveSpot = (x: number, z: number): boolean =>
      map.isOnRoadSurface(x, z) && !map.isInWater(x, 0, z);

    // 1. Place Coin #0: obvious starter coin right outside the parking lot in the natural drive-out direction
    const starterSpot = this.findStarterSpot(map, lotCenter, isValidDriveSpot, isClearOfParkedCars);
    const selected: Array<{ x: number; z: number; starter: boolean }> = [];
    if (starterSpot) {
      selected.push({ x: starterSpot.x, z: starterSpot.z, starter: true });
    }

    // Build Item Drive exclusion zone so coins reward exploring outside the Item Drive
    const itemDriveExclusion = this.buildItemDriveExcluder(map);

    // 2. Sample drivable road candidates across the entire map
    const roads: TrafficRoad[] = map.getTrafficRoads?.(28) ?? [];
    const strictCandidates: CandidatePoint[] = [];
    const relaxedCandidates: CandidatePoint[] = [];

    const addCandidate = (list: CandidatePoint[], x: number, z: number) => {
      // Keep candidates spaced at least 16m apart for clean & fast sampling
      for (let i = list.length - 1; i >= Math.max(0, list.length - 28); i--) {
        if (Math.hypot(list[i].x - x, list[i].z - z) < 16) return;
      }
      list.push({ x, z, jitter: 0.88 + 0.24 * rng() });
    };

    for (const road of roads) {
      const p = road.p;
      if (p.length < 4) continue;
      if (polylineLength(p) < 18) continue;

      const laneOff = Math.min(2.0, road.w * 0.22);
      const laneSide = rng() < 0.5 ? 1 : -1;

      for (let i = 0; i < p.length - 2; i += 2) {
        const ax = p[i];
        const az = p[i + 1];
        const bx = p[i + 2];
        const bz = p[i + 3];
        const segLen = Math.hypot(bx - ax, bz - az);
        if (segLen < 2) continue;
        const dx = (bx - ax) / segLen;
        const dz = (bz - az) / segLen;
        const rx = -dz;
        const rz = dx;

        const steps = Math.max(1, Math.floor(segLen / 14));
        for (let k = 0; k < steps; k++) {
          const t = (k + 0.5) / steps;
          const cx = ax + (bx - ax) * t;
          const cz = az + (bz - az) * t;

          // Prefer right-hand lane so coins avoid center islands/tram medians; fallback to centerline
          let px = cx + rx * laneSide * laneOff;
          let pz = cz + rz * laneSide * laneOff;
          if (!isValidDriveSpot(px, pz)) {
            px = cx;
            pz = cz;
            if (!isValidDriveSpot(px, pz)) continue;
          }
          if (!isClearOfParkedCars(px, pz, 10)) continue;

          const distFromLot = Math.hypot(px - lotCenter.x, pz - lotCenter.z);
          const distFromStarter = starterSpot ? Math.hypot(px - starterSpot.x, pz - starterSpot.z) : Infinity;

          if (distFromLot >= 65 && distFromStarter >= 70 && !itemDriveExclusion(px, pz)) {
            addCandidate(strictCandidates, px, pz);
          } else if (distFromLot >= 38 && distFromStarter >= 38) {
            addCandidate(relaxedCandidates, px, pz);
          }
        }
      }
    }

    // 3. Deterministic Farthest-Point Sampling across the map for uniform, organic coverage
    const pickWithFps = (pool: CandidatePoint[], needed: number) => {
      if (!pool.length || needed <= 0) return;
      const used = new Uint8Array(pool.length);
      const minDistSq = new Float64Array(pool.length);
      minDistSq.fill(Infinity);

      const updateDistances = (sx: number, sz: number) => {
        for (let i = 0; i < pool.length; i++) {
          if (used[i]) continue;
          const dx = pool[i].x - sx;
          const dz = pool[i].z - sz;
          const d2 = dx * dx + dz * dz;
          if (d2 < minDistSq[i]) minDistSq[i] = d2;
        }
      };

      for (const s of selected) updateDistances(s.x, s.z);

      for (let pick = 0; pick < needed; pick++) {
        let bestIdx = -1;
        let bestScore = -1;
        for (let i = 0; i < pool.length; i++) {
          if (used[i]) continue;
          const d = Math.sqrt(minDistSq[i]);
          const score = d * pool[i].jitter;
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
        if (bestIdx < 0) break;
        used[bestIdx] = 1;
        const chosen = pool[bestIdx];
        selected.push({ x: chosen.x, z: chosen.z, starter: selected.length === 0 });
        updateDistances(chosen.x, chosen.z);
      }
    };

    pickWithFps(strictCandidates, totalCount - selected.length);
    if (selected.length < totalCount) {
      pickWithFps(relaxedCandidates, totalCount - selected.length);
    }

    return selected;
  }

  private findStarterSpot(
    map: GameMap,
    lotCenter: { x: number; z: number },
    isValidDriveSpot: (x: number, z: number) => boolean,
    isClearOfParkedCars: (x: number, z: number, minDist?: number) => boolean
  ): { x: number; z: number } | null {
    // Munich: place the obvious starter coin among the trees on the lawn beside the King Ludwig I. statue
    if (map.id === 'munich') {
      return { x: -235.8, z: -275.8 };
    }

    // Drive-out heading: toward the Item Drive start if present, else first parked car's heading
    let fwdX = 0;
    let fwdZ = -1;
    if (map.upsellRun?.itemDriveStart) {
      const dx = map.upsellRun.itemDriveStart.x - lotCenter.x;
      const dz = map.upsellRun.itemDriveStart.z - lotCenter.z;
      const len = Math.hypot(dx, dz);
      if (len > 1) {
        fwdX = dx / len;
        fwdZ = dz / len;
      }
    } else if (map.vehicleSpawns.length > 0) {
      const yaw = map.vehicleSpawns[0].yaw;
      fwdX = Math.sin(yaw);
      fwdZ = Math.cos(yaw);
    } else {
      fwdX = Math.sin(map.playerSpawn.yaw);
      fwdZ = Math.cos(map.playerSpawn.yaw);
    }

    // Measure how far forward the parking lot's parked cars extend along the exit direction
    let maxCarAlong = 20;
    for (const v of map.vehicleSpawns) {
      const along = (v.x - lotCenter.x) * fwdX + (v.z - lotCenter.z) * fwdZ;
      if (along > maxCarAlong) maxCarAlong = along;
    }

    // 1) Try roadPointAhead a bit further past the exit of the parking lot
    if (map.roadPointAhead) {
      for (const extra of [24, 30, 36, 18, 42, 48]) {
        const dist = maxCarAlong + extra;
        const pt = map.roadPointAhead(lotCenter.x, lotCenter.z, fwdX, fwdZ, dist, 60);
        if (pt && isValidDriveSpot(pt.x, pt.z) && isClearOfParkedCars(pt.x, pt.z, 8.5)) {
          return { x: pt.x, z: pt.z };
        }
      }
    }

    // 2) Direct search forward along the street from the lot center
    for (let dist = maxCarAlong + 10; dist <= maxCarAlong + 46; dist += 2) {
      const x = lotCenter.x + fwdX * dist;
      const z = lotCenter.z + fwdZ * dist;
      if (isValidDriveSpot(x, z) && isClearOfParkedCars(x, z, 8.5)) {
        return { x, z };
      }
    }

    // 3) Fallback: nearest valid drivable road point outside the parked row
    const roads = map.getTrafficRoads?.(24) ?? [];
    let best: { x: number; z: number } | null = null;
    let bestDist = Infinity;
    for (const r of roads) {
      for (let i = 0; i < r.p.length; i += 2) {
        const x = r.p[i];
        const z = r.p[i + 1];
        const d = Math.hypot(x - lotCenter.x, z - lotCenter.z);
        if (d >= 26 && d < bestDist && isValidDriveSpot(x, z) && isClearOfParkedCars(x, z, 8.5)) {
          bestDist = d;
          best = { x, z };
        }
      }
    }
    return best;
  }

  private buildItemDriveExcluder(map: GameMap): (x: number, z: number) => boolean {
    const run = map.upsellRun;
    if (!run) return () => false;

    const start = run.itemDriveStart;
    const end = run.itemDriveEnd;
    const fg = run.finishGate;
    const ip = run.insurancePoint;

    let box: { x: number; z: number; fx: number; fz: number; len: number; halfW: number } | null = null;
    if (start && end) {
      const dx = end.x - start.x;
      const dz = end.z - start.z;
      const len = Math.hypot(dx, dz);
      if (len > 1) {
        box = { x: start.x, z: start.z, fx: dx / len, fz: dz / len, len, halfW: Math.max(24, run.width * 0.5 + 14) };
      }
    }

    return (x: number, z: number) => {
      if (box) {
        const dx = x - box.x;
        const dz = z - box.z;
        const along = dx * box.fx + dz * box.fz;
        const lateral = Math.abs(dx * -box.fz + dz * box.fx);
        if (along >= -18 && along <= box.len + 26 && lateral <= box.halfW) return true;
      } else if (distToPolyline(x, z, run.pts) < Math.max(20, run.width * 0.5 + 10)) {
        return true;
      }
      if (fg && Math.hypot(x - fg.x, z - fg.z) < 22) return true;
      if (ip && Math.hypot(x - ip.x, z - ip.z) < 20) return true;
      return false;
    };
  }

  /**
   * Animates all coins in view (always visible on foot and in car) and collects them when a
   * driven car (`carPos !== null`) passes through them.
   */
  public update(dt: number, camera: THREE.Camera, carPos: THREE.Vector3 | null): void {
    this.time += dt;
    const t = this.time;
    const cam = camera.position;

    for (const c of this.coins) {
      if (c.state === 'collected') {
        c.root.visible = false;
        continue;
      }

      const dist = Math.hypot(c.x - cam.x, c.z - cam.z);
      const maxView = c.starter ? STARTER_VIEW_DIST : VIEW_DIST;
      if (c.state === 'idle' && dist > maxView) {
        c.root.visible = false;
        continue;
      }
      c.root.visible = true;

      if (c.state === 'collecting') {
        c.anim += dt / COLLECT_TIME;
        const a = Math.min(1, c.anim);
        const s = Math.max(0.001, 1 - a);
        c.float.scale.setScalar(s);
        c.float.position.y = FLOAT_Y + a * 0.9;
        c.float.rotation.y += dt * 4.5;
        c.ground.visible = false;
        c.label.visible = false;
        if (a >= 1) {
          c.state = 'collected';
          c.root.visible = false;
        }
        continue;
      }

      // Simple idle animation: steady spin + subtle hover
      c.float.position.y = FLOAT_Y + Math.sin(t * 2.0 + c.phase) * 0.08;
      c.float.rotation.y = t * 1.8 + c.phase;

      // Subtle close-range floating label (wider range for the starter coin near the parking lot)
      const labelRange = c.starter ? STARTER_LABEL_DIST : LABEL_DIST;
      if (dist < labelRange) {
        c.label.visible = true;
        const fade = Math.min(1, (labelRange - dist) / 12);
        (c.label.material as THREE.SpriteMaterial).opacity = fade * 0.92;
      } else {
        c.label.visible = false;
      }

      // Vehicle-only collection!
      if (carPos) {
        const d = Math.hypot(carPos.x - c.x, carPos.z - c.z);
        if (d < PICK_RADIUS) {
          c.state = 'collecting';
          c.anim = 0;
          const ev = euroCoinStore.collect(c.id);
          if (ev) {
            this.audio.pickup(ev.reachedCap ? 'protection' : 'voucher');
            this.onCollect?.(ev);
          }
        }
      }
    }
  }

  /** Debug summary of all placed coins */
  public getDebugCoins(): Array<{ id: number; x: number; z: number; starter: boolean; state: EuroCoin['state'] }> {
    return this.coins.map((c) => ({
      id: c.id,
      x: Number(c.x.toFixed(1)),
      z: Number(c.z.toFixed(1)),
      starter: c.starter,
      state: c.state,
    }));
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.coinGeo.dispose();
    this.groundGeo.dispose();
    this.faceTex.dispose();
    this.groundTex.dispose();
    this.starterLabelTex.dispose();
    this.normalLabelTex.dispose();
    this.rimMat.dispose();
    this.faceMat.dispose();
    this.groundMat.dispose();
    for (const c of this.coins) {
      (c.label.material as THREE.SpriteMaterial).dispose();
    }
  }
}

export { EURO_COIN_MAX_DISCOUNT_EUR };
