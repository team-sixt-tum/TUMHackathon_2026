import * as THREE from 'three';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import {
  applyBumpBonePose,
  BumpStepResult,
  NpcBumpEvent,
  NpcBumpState,
  NpcSolidCollider,
  pickBumpLine,
  PlayerMotionSnapshot,
} from '../npcs/npcBump';
import { Officer, OfficerFactory } from './officers';
import { Lane, offsetPolyline, TrafficNetwork } from './TrafficNetwork';

/** walking pace (m/s), a little varied per pair */
const WALK_SPEED = 1.3;
/** sidewalk centre: this far beyond the kerb (m) */
const SIDEWALK_INSET = 1.7;
/** how far the two walk apart (m, side by side) */
const PAIR_SPACING = 0.85;

/**
 * Two officers walking side by side along the pavement next to the right-hand lane. At junctions
 * they mostly follow the block (turn right) or cross the side street; the path ahead is planned
 * like the patrol cars' (same lane graph, so they never walk into a dead end or off the map).
 */
export class FootPatrol {
  private px: number[] = [];
  private cum: number[] = [];
  private s = 0;
  private lane: Lane;
  private yaw = 0;
  private speed = 0;
  private readonly cruise: number;
  private readonly groundY = [0, 0];
  private readonly bumps: [NpcBumpState, NpcBumpState] = [new NpcBumpState(), new NpcBumpState()];
  private readonly colliders: [NpcSolidCollider, NpcSolidCollider];
  private groundTimer = 0;
  /** animation time not yet applied to the mixers (far officers are animated every 4th frame) */
  private mixerDebt = 0;
  private mixerFrame = 0;
  private readonly tmp = new THREE.Vector3();
  private readonly down = new THREE.Vector3(0, -1, 0);
  private static sidewalkCache = new Map<number, number[]>();

  constructor(
    private readonly net: TrafficNetwork,
    private readonly rng: () => number,
    startLane: Lane,
    private readonly officers: [Officer, Officer],
    private readonly physics: PhysicsWorld
  ) {
    this.lane = startLane;
    this.cruise = WALK_SPEED * (0.9 + rng() * 0.2);
    this.appendLane(startLane, 0.35);
    this.extend();
    const [x, z, dx, dz] = this.sample(this.s);
    this.yaw = Math.atan2(dx, dz);
    for (const o of this.officers) o.root.rotation.order = 'YXZ';
    this.colliders = [
      new NpcSolidCollider(physics, x, 0, z),
      new NpcSolidCollider(physics, x, 0, z),
    ];
    this.place(0, x, z, dx, dz, null);
  }

  public get roots(): THREE.Object3D[] {
    return this.officers.map((o) => o.root);
  }

  private sidewalk(lane: Lane): number[] {
    let line = FootPatrol.sidewalkCache.get(lane.id);
    if (!line) {
      line = offsetPolyline(lane.pts, Math.max(1.2, lane.kerb - lane.offset + SIDEWALK_INSET));
      FootPatrol.sidewalkCache.set(lane.id, line);
    }
    return line;
  }

  /** appends the pavement next to a lane, trimmed short of both junctions */
  private appendLane(lane: Lane, startFraction = 0): void {
    const line = this.sidewalk(lane);
    let len = 0;
    for (let i = 2; i < line.length; i += 2) len += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
    const trim = Math.min(lane.kerb + 3, len * 0.3);
    const from = Math.max(trim, len * startFraction);
    const to = len - trim;
    let acc = 0;
    for (let i = 0; i < line.length - 2; i += 2) {
      const ax = line[i], az = line[i + 1], bx = line[i + 2], bz = line[i + 3];
      const seg = Math.hypot(bx - ax, bz - az);
      if (seg < 1e-6) continue;
      const a = acc, b = acc + seg;
      if (b >= from && a <= to) {
        const t0 = Math.max(0, (from - a) / seg);
        const t1 = Math.min(1, (to - a) / seg);
        if (a <= from) this.push(ax + (bx - ax) * t0, az + (bz - az) * t0);
        this.push(ax + (bx - ax) * t1, az + (bz - az) * t1);
      }
      acc = b;
    }
  }

  private push(x: number, z: number): void {
    const n = this.px.length;
    if (n >= 2) {
      const d = Math.hypot(x - this.px[n - 2], z - this.px[n - 1]);
      if (d < 0.5) return;
      this.cum.push(this.cum[this.cum.length - 1] + d);
    } else {
      this.cum.push(0);
    }
    this.px.push(x, z);
  }

  private extend(): void {
    let guard = 0;
    while (this.cum[this.cum.length - 1] - this.s < 60 && guard++ < 10) {
      const cur = this.lane;
      const options = this.net.out[cur.to].map((id) => this.net.lanes[id]).filter((l) => l.id !== cur.reverse);
      const list = options.length > 0 ? options : this.net.out[cur.to].map((id) => this.net.lanes[id]);
      // end direction of the current lane vs start of each option: walkers like to keep right
      const ex = cur.pts[cur.pts.length - 2] - cur.pts[cur.pts.length - 4];
      const ez = cur.pts[cur.pts.length - 1] - cur.pts[cur.pts.length - 3];
      let total = 0;
      const weights = list.map((l) => {
        const sx = l.pts[2] - l.pts[0], sz = l.pts[3] - l.pts[1];
        const cross = ex * sz - ez * sx;
        const dot = ex * sx + ez * sz;
        const w = dot > 0 && Math.abs(cross) < Math.abs(dot) * 0.4 ? 2 : cross < 0 ? 3 : 1;
        total += w;
        return w;
      });
      let r = this.rng() * total;
      let next = list[list.length - 1];
      for (let i = 0; i < list.length; i++) {
        r -= weights[i];
        if (r <= 0) {
          next = list[i];
          break;
        }
      }
      this.appendLane(next);
      this.lane = next;
    }
    // drop the walked part
    let drop = 0;
    while (drop + 1 < this.cum.length && this.cum[drop + 1] < this.s - 10) drop++;
    if (drop > 30) {
      const base = this.cum[drop];
      this.px.splice(0, drop * 2);
      this.cum.splice(0, drop);
      for (let i = 0; i < this.cum.length; i++) this.cum[i] -= base;
      this.s -= base;
    }
  }

  private sample(s: number): [number, number, number, number] {
    let i = 0;
    while (i < this.cum.length - 2 && this.cum[i + 1] < s) i++;
    const ax = this.px[i * 2], az = this.px[i * 2 + 1];
    const bx = this.px[i * 2 + 2] ?? ax, bz = this.px[i * 2 + 3] ?? az;
    const seg = Math.max(1e-6, this.cum[i + 1] - this.cum[i]);
    const t = Math.min(1, Math.max(0, (s - this.cum[i]) / seg));
    return [ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / seg, (bz - az) / seg];
  }

  /** dt in seconds; player position/motion for yielding and 360° solid bumping */
  public update(
    dt: number,
    player: THREE.Vector3 | null,
    playerMotion?: PlayerMotionSnapshot | null,
    onBump?: (ev: NpcBumpEvent) => void
  ): void {
    this.extend();
    const [x, z] = this.sample(this.s);
    const anyStaggered = this.bumps[0].isStaggered || this.bumps[1].isStaggered;
    // someone right in front (the player) or an officer was just bumped: stop and wait
    let target = anyStaggered ? 0 : this.cruise;
    if (player && !anyStaggered) {
      const rx = player.x - x, rz = player.z - z;
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      const along = rx * fx + rz * fz;
      const side = Math.abs(rx * fz - rz * fx);
      if (along > 0 && along < 2.2 && side < 1.6) target = 0;
    }
    this.speed += Math.max(-3.5 * dt, Math.min(1.2 * dt, target - this.speed));
    this.s += this.speed * dt;
    // look a step ahead for the heading, turn at a human rate
    const [nx, nz, dx, dz] = this.sample(this.s);
    const [ax, az] = this.sample(this.s + 1.2);
    const want = Math.atan2(ax - nx, az - nz);
    let d = want - this.yaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    if (!anyStaggered) {
      this.yaw += Math.max(-2.8 * dt, Math.min(2.8 * dt, d));
    }
    const bumpResults = this.place(dt, nx, nz, dx, dz, playerMotion ?? null, onBump);
    // far from the player (a few pixels tall at most) the skeletons only advance every 4th frame,
    // with the summed time, so the animation clock stays exactly the same
    this.mixerDebt += dt;
    const far = !anyStaggered && player !== null && Math.hypot(player.x - nx, player.z - nz) > 90;
    if (!far || ++this.mixerFrame % 4 === 0) {
      const step = this.mixerDebt;
      this.mixerDebt = 0;
      this.officers.forEach((o, i) => {
        const br = bumpResults[i];
        const gait = br.staggered ? br.gaitSpeed : anyStaggered ? 0 : this.speed;
        OfficerFactory.setGait(o, gait);
        o.mixer.update(step);
        applyBumpBonePose(o.bones, br.bonePose);
      });
    }
    // keep feet on the pavement (kerbs are raised a little)
    this.groundTimer -= dt;
    if (this.groundTimer <= 0) {
      this.groundTimer = 0.4;
      this.officers.forEach((o, i) => {
        this.tmp.set(o.root.position.x, 3, o.root.position.z);
        const hit = this.physics.raycastWorld(this.tmp, this.down, 6);
        if (hit && hit.point.y < 1.2) this.groundY[i] = hit.point.y;
      });
    }
  }

  private place(
    dt: number,
    x: number,
    z: number,
    dx: number,
    dz: number,
    playerMotion: PlayerMotionSnapshot | null,
    onBump?: (ev: NpcBumpEvent) => void
  ): BumpStepResult[] {
    // right of the walking direction = away from the road
    const rx = -dz, rz = dx;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const spots: Array<[number, number]> = [[-PAIR_SPACING / 2, 0.1], [PAIR_SPACING / 2, -0.15]];
    const results: BumpStepResult[] = [];
    this.officers.forEach((o, i) => {
      const [side, along] = spots[i];
      const baseX = x + rx * side + fx * along;
      const baseZ = z + rz * side + fz * along;
      const res = this.bumps[i].step(dt, baseX, baseZ, this.groundY[i], this.yaw, playerMotion);
      results.push(res);
      // Keep root upright so feet stay planted and step naturally — recoil is applied to spine/arms/head bones
      o.root.position.set(res.x, this.groundY[i], res.z);
      o.root.rotation.order = 'YXZ';
      o.root.rotation.set(0, res.yaw, 0);
      this.colliders[i].sync(res.x, this.groundY[i], res.z, true);
      if (res.bumped && onBump) {
        onBump({ speaker: 'POLIZEI', line: pickBumpLine(this.rng), strength: res.strength });
      }
    });
    return results;
  }

  public dispose(): void {
    for (const c of this.colliders) c.dispose();
    for (const o of this.officers) {
      o.mixer.stopAllAction();
      o.root.traverse((obj) => {
        if (obj instanceof THREE.SkinnedMesh) obj.skeleton.dispose();
      });
    }
  }
}
