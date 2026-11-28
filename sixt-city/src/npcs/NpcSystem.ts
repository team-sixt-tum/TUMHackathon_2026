import * as THREE from 'three';
import { prefetchSharedGltf } from '../engine/gltfLoader';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { makeRng } from '../police/policeConfig';
import { VehicleController } from '../vehicles/VehicleController';
import { VehicleManager } from '../vehicles/VehicleManager';
import { GameMap, MAP_LABELS, SpawnPose } from '../world/GameMap';
import { EjectedDriverBehavior, EjectedPhase, EjectedTarget } from './carNpcBehavior';
import { NPC_EDGE_MARGIN, NPC_MODELS, NPC_PAIR_SHARE, npcSettings } from './npcConfig';
import {
  applyBumpBonePose,
  BumpBonePose,
  BumpStepResult,
  NpcBumpEvent,
  NpcBumpState,
  NpcSolidCollider,
  pickBumpLine,
  PlayerMotionSnapshot,
} from './npcBump';
import { NpcAvatar, NpcFactory, NpcLodLevel } from './npcFactory';
import { PedestrianNetwork, WalkEdge } from './PedestrianNetwork';
import { DynamicObstacle, PedestrianWalker } from './PedestrianWalker';

/**
 * Distance LOD thresholds (metres from active camera):
 * - < LOD_CLOSE_M:  full rigged mesh + 3D Munich accessories + castShadow + 60 Hz animation
 * - < LOD_MID_M:    rigged mesh, no accessories, no shadow, throttled 20 Hz animation
 * - < LOD_FAR_M:    ~90-tri outfit-colored proxy (0 bones, 0 skinning, 0 shadows)
 * - >= LOD_FAR_M:   culled (hidden, walker steps at 5 Hz in background)
 */
const LOD_CLOSE_M = 28;
const LOD_MID_M = 68;
const LOD_FAR_M = 160;
/** Hysteresis band (m) so NPCs never flicker at LOD boundaries */
const LOD_HYSTERESIS = 3.5;

/** Maximum number of carjacked ex-drivers kept alive simultaneously to protect FPS */
const MAX_ADOPTED_DRIVERS = 12;

interface ActiveNpc {
  walker: PedestrianWalker | null;
  avatar: NpcAvatar;
  bump: NpcBumpState;
  collider: NpcSolidCollider;
  groundY: number;
  groundTimer: number;
  simAccum: number;
  /** Active post-carjack mood/rejoin controller (undefined once they become a normal passant) */
  ejected?: EjectedDriverBehavior;
  /** The stolen vehicle this ex-driver glares at while angry */
  ejectedTargetVehicle?: VehicleController;
  /** True for NPCs pulled out of traffic cars (capped at MAX_ADOPTED_DRIVERS) */
  isAdoptedDriver?: boolean;
  partner?: {
    avatar: NpcAvatar;
    bump: NpcBumpState;
    collider: NpcSolidCollider;
    side: number;
    along: number;
    groundY: number;
  };
}

/**
 * Munich civilian NPC crowd system (mirrors src/police/PoliceSystem.ts):
 * - Builds a strictly building-free, water-free, carriageway-aware PedestrianNetwork from MunichMap
 * - Populates sidewalks, pedestrian zones (Marienplatz, Kaufingerstraße, Theatinerstraße),
 *   and park walkways (Hofgarten) with Mixamo-animated locals dressed in Munich outfits
 * - Uses 4-tier distance LOD + animation/simulation throttling so frame rate stays locked high
 */
export class NpcSystem {
  private readonly factory = new NpcFactory();
  private net: PedestrianNetwork | null = null;
  private readonly npcs: ActiveNpc[] = [];
  private readonly obstacles: DynamicObstacle[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly down = new THREE.Vector3(0, -1, 0);
  private playerPos: () => THREE.Vector3 | null = () => null;
  private playerMotion: () => PlayerMotionSnapshot | null = () => null;
  private onBumpCallback: ((ev: NpcBumpEvent) => void) | null = null;
  private extraObstacles: () => DynamicObstacle[] = () => [];
  private adoptedSeq = 0;

  // Optional debug-only 3D ground heatmap (?npcHeatmap=1 or __SIXT_CITY__.toggleNpcHeatmap())
  private heatmapMesh: THREE.Mesh | null = null;
  private heatmapCanvas: HTMLCanvasElement | null = null;
  private heatmapCtx: CanvasRenderingContext2D | null = null;
  private heatmapTex: THREE.CanvasTexture | null = null;
  private heatmapTimer = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    private readonly vehicles: VehicleManager
  ) {}

  public setPlayerSource(fn: () => THREE.Vector3 | null): void {
    this.playerPos = fn;
  }

  public setPlayerMotionSource(fn: () => PlayerMotionSnapshot | null): void {
    this.playerMotion = fn;
  }

  public setOnBump(fn: (ev: NpcBumpEvent) => void): void {
    this.onBumpCallback = fn;
  }

  public setExtraObstacleSource(fn: () => DynamicObstacle[]): void {
    this.extraObstacles = fn;
  }

  /** Kick off network downloads for all 4 NPC base GLBs so they overlap with fleet loading */
  public static prefetchAssets(): void {
    for (const spec of NPC_MODELS) prefetchSharedGltf(spec.url);
  }

  public getRoots(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const n of this.npcs) {
      out.push(n.avatar.root);
      if (n.partner) out.push(n.partner.avatar.root);
    }
    return out;
  }

  /** One representative root per unique NPC template (4 instead of 40) for fast GPU shader/geometry prewarm */
  public getPrewarmRoots(): THREE.Object3D[] {
    const seen = new Set<string>();
    const out: THREE.Object3D[] = [];
    for (const n of this.npcs) {
      if (!seen.has(n.avatar.modelId)) {
        seen.add(n.avatar.modelId);
        out.push(n.avatar.root);
      }
      if (n.partner && !seen.has(n.partner.avatar.modelId)) {
        seen.add(n.partner.avatar.modelId);
        out.push(n.partner.avatar.root);
      }
      if (seen.size >= NPC_MODELS.length) break;
    }
    return out;
  }

  /** Shared NPC model factory so TrafficSystem can dress car drivers with zero duplicate GLB loads */
  public getFactory(): NpcFactory {
    return this.factory;
  }

  /** Positions of all walking NPCs so patrol cars brake cleanly for them */
  public getObstaclePositions(): Array<{ x: number; z: number }> {
    const out: Array<{ x: number; z: number }> = [];
    for (const n of this.npcs) {
      if (n.walker) {
        const p = n.walker.getPose();
        out.push({ x: p.x, z: p.z });
      } else if (n.ejected) {
        out.push({ x: n.ejected.x, z: n.ejected.z });
      }
      if (n.partner) out.push({ x: n.partner.avatar.root.position.x, z: n.partner.avatar.root.position.z });
    }
    return out;
  }

  public getInfo(): Record<string, number> {
    let lod0 = 0, lod1 = 0, lod2 = 0, lod3 = 0;
    const countLod = (a: NpcAvatar) => {
      if (a.lod === 0) lod0++;
      else if (a.lod === 1) lod1++;
      else if (a.lod === 2) lod2++;
      else lod3++;
    };
    for (const n of this.npcs) {
      countLod(n.avatar);
      if (n.partner) countLod(n.partner.avatar);
    }
    const stats = this.net?.getStats() ?? { nodes: 0, edges: 0, crosswalks: 0, pedestrianEdges: 0, sidewalkEdges: 0 };
    return {
      npcs: lod0 + lod1 + lod2 + lod3,
      walkers: this.npcs.length,
      templates: this.factory.templateCount,
      lod0Close: lod0,
      lod1Mid: lod1,
      lod2Proxy: lod2,
      lod3Culled: lod3,
      ...stats,
    };
  }

  public getNpcs(): Array<{ x: number; z: number; yaw: number; speed: number; model: string; outfit: string; kind: string; lod: number }> {
    return this.npcs.map((n) => {
      if (n.walker) {
        const p = n.walker.getPose();
        return {
          x: +p.x.toFixed(1),
          z: +p.z.toFixed(1),
          yaw: +p.yaw.toFixed(2),
          speed: +p.speed.toFixed(2),
          model: n.avatar.modelId,
          outfit: n.avatar.outfitId,
          kind: p.edgeKind,
          lod: n.avatar.lod,
        };
      }
      const ej = n.ejected!;
      return {
        x: +ej.x.toFixed(1),
        z: +ej.z.toFixed(1),
        yaw: +ej.yaw.toFixed(2),
        speed: 0,
        model: n.avatar.modelId,
        outfit: n.avatar.outfitId,
        kind: `ejected:${ej.phase}`,
        lod: n.avatar.lod,
      };
    });
  }

  /** Diagnostics for carjacked Trachten drivers (tracks angry -> calming -> rejoining -> normal passant) */
  public getAdoptedDrivers(): Array<{
    model: string;
    outfit: string;
    phase: EjectedPhase | 'passant';
    x: number;
    z: number;
    lod: number;
  }> {
    const out: Array<{
      model: string;
      outfit: string;
      phase: EjectedPhase | 'passant';
      x: number;
      z: number;
      lod: number;
    }> = [];
    for (const n of this.npcs) {
      if (!n.isAdoptedDriver) continue;
      const x = n.ejected ? n.ejected.x : n.walker?.getPose().x ?? n.avatar.root.position.x;
      const z = n.ejected ? n.ejected.z : n.walker?.getPose().z ?? n.avatar.root.position.z;
      out.push({
        model: n.avatar.modelId,
        outfit: n.avatar.outfitId,
        phase: n.ejected ? n.ejected.phase : 'passant',
        x: +x.toFixed(1),
        z: +z.toFixed(1),
        lod: n.avatar.lod,
      });
    }
    return out;
  }

  /**
   * Adopts a Trachten NPC pulled out of a traffic car: they stumble onto the street, react angrily
   * toward the stolen vehicle, calm down after a few seconds, walk onto the nearest sidewalk, and
   * seamlessly live on as a normal Munich pedestrian on the PedestrianNetwork.
   */
  public adoptEjectedDriver(params: {
    avatar: NpcAvatar;
    x: number;
    y: number;
    z: number;
    yaw: number;
    pushVelX: number;
    pushVelZ: number;
    targetVehicle: VehicleController;
  }): void {
    // Cap adopted ex-drivers so performance stays bounded even after many carjackings
    const adopted = this.npcs.filter((n) => n.isAdoptedDriver);
    if (adopted.length >= MAX_ADOPTED_DRIVERS) {
      const player = this.playerPos();
      let victim = adopted.find((n) => n.avatar.lod === 3 && !n.ejected);
      if (!victim) {
        let bestDist = -1;
        for (const cand of adopted) {
          if (cand.ejected) continue;
          const pos = cand.avatar.root.position;
          const d = player ? Math.hypot(pos.x - player.x, pos.z - player.z) : 0;
          if (d > bestDist) {
            bestDist = d;
            victim = cand;
          }
        }
      }
      victim ??= adopted[0];
      if (victim) {
        victim.collider.dispose();
        this.scene.remove(victim.avatar.root);
        const idx = this.npcs.indexOf(victim);
        if (idx >= 0) this.npcs.splice(idx, 1);
      }
    }

    const { avatar, x, y, z, yaw, pushVelX, pushVelZ, targetVehicle } = params;
    avatar.root.scale.setScalar(1);
    avatar.root.rotation.order = 'YXZ';
    avatar.root.position.set(x, y, z);
    avatar.root.rotation.set(0, yaw, 0);
    avatar.root.visible = true;
    avatar.lod = 0;
    avatar.detailGroup.visible = true;
    avatar.proxyGroup.visible = false;
    for (const m of avatar.detailMeshes) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    for (const acc of avatar.accessories) acc.visible = true;
    if (avatar.root.parent !== this.scene) {
      this.scene.add(avatar.root);
    }

    const rng = makeRng(7717 + ++this.adoptedSeq * 131);
    const ejected = new EjectedDriverBehavior(x, z, yaw, pushVelX, pushVelZ, rng);
    const entry: ActiveNpc = {
      walker: null,
      avatar,
      bump: new NpcBumpState(),
      collider: new NpcSolidCollider(this.physics, x, y, z),
      groundY: y,
      groundTimer: 0.1,
      simAccum: 0,
      ejected,
      ejectedTargetVehicle: targetVehicle,
      isAdoptedDriver: true,
    };
    this.npcs.push(entry);
  }

  public async init(
    map: GameMap,
    playerSpawn: SpawnPose,
    onProgress?: (stage: string) => void,
    ensureForCarNpcs = false
  ): Promise<void> {
    if (!map.getPedestrianData) return;
    const { count, seed, heatmap } = npcSettings();
    if (count <= 0 && !ensureForCarNpcs) return;

    const city = MAP_LABELS[map.id].city;
    onProgress?.(`Building ${city} walkways`);
    const pedData = map.getPedestrianData(NPC_EDGE_MARGIN);
    this.net = new PedestrianNetwork(pedData);
    if (this.net.edges.length === 0) return;

    onProgress?.(`Dressing ${city} locals`);
    await this.factory.load();
    if (!this.factory.ready) return;

    if (count > 0) {
      const rng = makeRng(seed);
      this.spawnCrowd(count, playerSpawn, rng, seed);
    }

    if (heatmap) this.setHeatmapVisible(true);
  }

  private spawnCrowd(targetCount: number, spawn: SpawnPose, rng: () => number, seed: number): void {
    const net = this.net!;
    const eligible = net.edges.filter((e) => e.kind !== 'crosswalk' && e.kind !== 'connector' && e.length >= 2.0);
    if (eligible.length === 0) return;

    const midDist = (e: WalkEdge) => {
      const mx = (net.nodeX[e.from] + net.nodeX[e.to]) * 0.5;
      const mz = (net.nodeZ[e.from] + net.nodeZ[e.to]) * 0.5;
      return Math.hypot(mx - spawn.x, mz - spawn.z);
    };

    const nearPool = eligible.filter((e) => {
      const d = midDist(e);
      return d >= 10 && d <= 95;
    });
    const midPool = eligible.filter((e) => {
      const d = midDist(e);
      return d >= 60 && d <= 360;
    });
    const pedZonePool = eligible.filter((e) => e.kind === 'pedestrian');

    const used: Array<[number, number]> = [];
    let spawnedPeople = 0;
    let variantCursor = 0;

    const nearTarget = Math.min(8, Math.ceil(targetCount * 0.22));
    const pedTarget = Math.min(12, Math.ceil(targetCount * 0.3));

    for (let attempt = 0; attempt < targetCount * 25 && spawnedPeople < targetCount; attempt++) {
      let pool = eligible;
      let minGap = 24;
      if (spawnedPeople < nearTarget && nearPool.length > 0) {
        pool = nearPool;
        minGap = 11;
      } else if (spawnedPeople < nearTarget + pedTarget && pedZonePool.length > 0) {
        pool = pedZonePool;
        minGap = 16;
      } else if (midPool.length > 0 && rng() < 0.7) {
        pool = midPool;
        minGap = 20;
      }

      const edge = pool[Math.floor(rng() * pool.length)];
      const frac = 0.2 + rng() * 0.6;
      const x = net.nodeX[edge.from] + (net.nodeX[edge.to] - net.nodeX[edge.from]) * frac;
      const z = net.nodeZ[edge.from] + (net.nodeZ[edge.to] - net.nodeZ[edge.from]) * frac;

      if (used.some(([ux, uz]) => Math.hypot(ux - x, uz - z) < minGap)) continue;

      const avatar = this.factory.create(variantCursor++, rng);
      if (!avatar) break;

      const walker = new PedestrianWalker(net, makeRng(seed * 3571 + spawnedPeople * 97 + 13), edge, frac);
      const pose = walker.getPose();
      avatar.root.rotation.order = 'YXZ';
      avatar.root.position.set(pose.x, 0, pose.z);
      avatar.root.rotation.y = pose.yaw;
      this.scene.add(avatar.root);

      const entry: ActiveNpc = {
        walker,
        avatar,
        bump: new NpcBumpState(),
        collider: new NpcSolidCollider(this.physics, pose.x, 0, pose.z),
        groundY: 0,
        groundTimer: rng() * 0.35,
        simAccum: 0,
      };
      spawnedPeople++;

      if (spawnedPeople < targetCount && rng() < NPC_PAIR_SHARE) {
        const partnerAvatar = this.factory.create(variantCursor++, rng);
        if (partnerAvatar) {
          partnerAvatar.root.rotation.order = 'YXZ';
          entry.partner = {
            avatar: partnerAvatar,
            bump: new NpcBumpState(),
            collider: new NpcSolidCollider(this.physics, pose.x, 0, pose.z),
            side: rng() < 0.5 ? 0.68 : -0.68,
            along: -0.18 + rng() * 0.36,
            groundY: 0,
          };
          this.placePartner(entry, pose, 0, null, true);
          this.scene.add(partnerAvatar.root);
          spawnedPeople++;
        }
      }

      this.npcs.push(entry);
      used.push([x, z]);
    }
  }

  private placePartner(
    n: ActiveNpc,
    pose: { x: number; z: number; yaw: number; onCrosswalk: boolean },
    dt: number,
    motion: PlayerMotionSnapshot | null,
    solidActive: boolean
  ): BumpStepResult | null {
    const p = n.partner;
    if (!p || !this.net) return null;
    const fx = Math.sin(pose.yaw);
    const fz = Math.cos(pose.yaw);
    const rx = -fz;
    const rz = fx;
    let px = pose.x + rx * p.side + fx * p.along;
    let pz = pose.z + rz * p.side + fz * p.along;
    if (!this.net.isWalkablePoint(px, pz, pose.onCrosswalk)) {
      px = pose.x - rx * p.side + fx * p.along;
      pz = pose.z - rz * p.side + fz * p.along;
      if (!this.net.isWalkablePoint(px, pz, pose.onCrosswalk)) {
        px = pose.x - fx * 0.85;
        pz = pose.z - fz * 0.85;
        if (!this.net.isWalkablePoint(px, pz, pose.onCrosswalk)) {
          px = pose.x;
          pz = pose.z;
        }
      }
    }
    const res = p.bump.step(dt, px, pz, p.groundY, pose.yaw, solidActive ? motion : null, (wx, wz) =>
      this.net ? this.net.isWalkablePoint(wx, wz, pose.onCrosswalk) : true
    );
    // Keep root upright so footsteps look natural; upper-body recoil is applied to skeleton bones
    p.avatar.root.position.set(res.x, p.groundY, res.z);
    p.avatar.root.rotation.order = 'YXZ';
    p.avatar.root.rotation.set(0, res.yaw, 0);
    p.collider.sync(res.x, p.groundY, res.z, solidActive);
    if (res.bumped && this.onBumpCallback) {
      this.onBumpCallback({ speaker: 'PEDESTRIAN', line: pickBumpLine(), strength: res.strength });
    }
    return res;
  }

  private pickLod(dist: number, current: NpcLodLevel): NpcLodLevel {
    const h = LOD_HYSTERESIS;
    if (current === 0) {
      if (dist > LOD_FAR_M + h) return 3;
      if (dist > LOD_MID_M + h) return 2;
      if (dist > LOD_CLOSE_M + h) return 1;
      return 0;
    }
    if (current === 1) {
      if (dist < LOD_CLOSE_M - h) return 0;
      if (dist > LOD_FAR_M + h) return 3;
      if (dist > LOD_MID_M + h) return 2;
      return 1;
    }
    if (current === 2) {
      if (dist < LOD_CLOSE_M - h) return 0;
      if (dist < LOD_MID_M - h) return 1;
      if (dist > LOD_FAR_M + h) return 3;
      return 2;
    }
    // current === 3
    if (dist < LOD_CLOSE_M - h) return 0;
    if (dist < LOD_MID_M - h) return 1;
    if (dist < LOD_FAR_M - h) return 2;
    return 3;
  }

  private animateAvatar(avatar: NpcAvatar, speed: number, dt: number, bonePose?: BumpBonePose, forceFullRate = false): void {
    if (avatar.lod === 3) return;
    if (avatar.lod === 2) {
      NpcFactory.updateProxyWalk(avatar, Math.abs(speed), dt);
      return;
    }
    if (avatar.lod === 0 || forceFullRate) {
      // Full 60 Hz skeletal animation when close or actively stumbling
      NpcFactory.setGait(avatar, speed);
      avatar.mixer.update(dt);
      if (bonePose) applyBumpBonePose(avatar.bones, bonePose);
      return;
    }
    // LOD 1 (mid-range): throttle skeletal skinning to ~20 Hz (saves ~66% CPU skinning!)
    avatar.animAccum += dt;
    if (avatar.animAccum >= 0.05) {
      NpcFactory.setGait(avatar, speed);
      avatar.mixer.update(avatar.animAccum);
      if (bonePose) applyBumpBonePose(avatar.bones, bonePose);
      avatar.animAccum = 0;
    }
  }

  /**
   * Per rendered frame:
   * - Updates distance-based 4-tier LOD from camera position
   * - Throttles off-screen/far simulation and mid-range skeletal skinning
   */
  public update(dt: number, cameraPos?: THREE.Vector3): void {
    if (this.npcs.length === 0) return;

    const player = this.playerPos();
    const motion = this.playerMotion();
    const refPos = cameraPos ?? player;

    const obs = this.obstacles;
    obs.length = 0;
    if (player) obs.push({ x: player.x, z: player.z, r: 0.55, isVehicle: false });
    for (const v of this.vehicles.vehicles) {
      const pos = v.getPosition(this.tmp);
      obs.push({ x: pos.x, z: pos.z, r: 2.2, isVehicle: true });
    }
    for (const eo of this.extraObstacles()) obs.push(eo);
    for (const n of this.npcs) {
      if (n.walker) {
        const p = n.walker.getPose();
        obs.push({ x: p.x, z: p.z, r: 0.42, isVehicle: false });
      } else if (n.ejected) {
        obs.push({ x: n.ejected.x, z: n.ejected.z, r: 0.42, isVehicle: false });
      }
    }

    for (const n of this.npcs) {
      // Handle carjacked Trachten drivers in their angry -> calming -> rejoining sidewalk arc
      if (n.ejected) {
        const dist = refPos ? Math.hypot(n.ejected.x - refPos.x, n.ejected.z - refPos.z) : 0;
        const nextLod = this.pickLod(dist, n.avatar.lod);
        NpcFactory.setLod(n.avatar, nextLod);

        let target: EjectedTarget | null = null;
        if (n.ejectedTargetVehicle) {
          const vp = n.ejectedTargetVehicle.getPosition(this.tmp);
          target = { x: vp.x, z: vp.z, speedMs: n.ejectedTargetVehicle.getSpeedMs() };
        } else if (player) {
          target = { x: player.x, z: player.z, speedMs: 0 };
        }

        const res = n.ejected.step(dt, target, this.net, obs);
        if (res.shoutNow && this.onBumpCallback) {
          this.onBumpCallback({ speaker: 'PEDESTRIAN', line: pickBumpLine(), strength: 0.9 });
        }

        if (res.joinedSpot && this.net) {
          // Seamlessly transition into a normal Munich passant strolling on the PedestrianNetwork!
          const walker = new PedestrianWalker(
            this.net,
            makeRng(9187 + ++this.adoptedSeq * 257),
            res.joinedSpot.edge,
            res.joinedSpot.fraction
          );
          n.walker = walker;
          n.ejected = undefined;
          n.ejectedTargetVehicle = undefined;
          n.bump.offsetX = 0;
          n.bump.offsetZ = 0;
          n.bump.velX = 0;
          n.bump.velZ = 0;
          n.bump.staggerTimer = 0;
          n.bump.yawOffset = 0;
        } else {
          const solidActive = nextLod <= 1;
          n.avatar.root.position.set(res.x, n.groundY, res.z);
          n.avatar.root.rotation.order = 'YXZ';
          n.avatar.root.rotation.set(0, res.yaw, 0);
          n.collider.sync(res.x, n.groundY, res.z, solidActive);

          if (nextLod === 0 || nextLod === 1) {
            NpcFactory.setGait(n.avatar, res.gaitSpeed);
            n.avatar.mixer.update(dt);
            n.ejected.applyBonePose(n.avatar);
            n.groundTimer -= dt;
            if (n.groundTimer <= 0) {
              n.groundTimer = 0.25;
              this.tmp.set(res.x, 3, res.z);
              const hit = this.physics.raycastWorld(this.tmp, this.down, 6);
              if (hit && hit.point.y < 1.2) n.groundY = hit.point.y;
            }
          } else if (nextLod === 2) {
            NpcFactory.updateProxyWalk(n.avatar, Math.abs(res.gaitSpeed), dt);
          }
          continue;
        }
      }

      if (!n.walker) continue;
      const prevPose = n.walker.getPose();
      const dist = refPos ? Math.hypot(prevPose.x - refPos.x, prevPose.z - refPos.z) : 0;
      const nextLod = this.pickLod(dist, n.avatar.lod);
      NpcFactory.setLod(n.avatar, nextLod);
      if (n.partner) NpcFactory.setLod(n.partner.avatar, nextLod);

      // LOD 3 (beyond 160 m): advance walker coarsely at 5 Hz in background, zero GPU/animation cost
      if (nextLod === 3) {
        n.collider.sync(prevPose.x, n.groundY, prevPose.z, false);
        if (n.partner) n.partner.collider.sync(prevPose.x, n.partner.groundY, prevPose.z, false);
        n.simAccum += dt;
        if (n.simAccum >= 0.2) {
          n.walker.update(n.simAccum, []);
          n.simAccum = 0;
        }
        continue;
      }

      // Catch up any accumulated distant sim delta smoothly when entering view
      const stepDt = dt + n.simAccum;
      n.simAccum = 0;
      const anyStaggered = n.bump.isStaggered || Boolean(n.partner?.bump.isStaggered);
      const pose = anyStaggered ? prevPose : n.walker.update(stepDt, nextLod <= 1 ? obs : []);
      const solidActive = nextLod <= 1;

      const bumpRes = n.bump.step(dt, pose.x, pose.z, n.groundY, pose.yaw, solidActive ? motion : null, (wx, wz) =>
        this.net ? this.net.isWalkablePoint(wx, wz, pose.onCrosswalk) : true
      );
      // Keep root upright so feet stay planted and take real steps away from the player
      n.avatar.root.position.set(bumpRes.x, n.groundY, bumpRes.z);
      n.avatar.root.rotation.order = 'YXZ';
      n.avatar.root.rotation.set(0, bumpRes.yaw, 0);
      n.collider.sync(bumpRes.x, n.groundY, bumpRes.z, solidActive);
      if (bumpRes.bumped && this.onBumpCallback) {
        this.onBumpCallback({ speaker: 'PEDESTRIAN', line: pickBumpLine(), strength: bumpRes.strength });
      }
      const mainGait = bumpRes.staggered ? bumpRes.gaitSpeed : anyStaggered ? 0 : pose.speed;
      this.animateAvatar(n.avatar, mainGait, dt, bumpRes.bonePose, bumpRes.staggered);

      if (n.partner) {
        const partnerRes = this.placePartner(n, pose, dt, motion, solidActive);
        const partnerGait = partnerRes?.staggered ? partnerRes.gaitSpeed : anyStaggered ? 0 : pose.speed;
        this.animateAvatar(
          n.partner.avatar,
          partnerGait,
          dt,
          partnerRes?.bonePose,
          Boolean(partnerRes?.staggered)
        );
      }

      // Physics ground raycast only needed for close/mid visible rigged NPCs
      if (nextLod <= 1) {
        n.groundTimer -= dt;
        if (n.groundTimer <= 0) {
          n.groundTimer = nextLod === 0 ? 0.35 : 0.9;
          this.tmp.set(pose.x, 3, pose.z);
          const hit = this.physics.raycastWorld(this.tmp, this.down, 6);
          if (hit && hit.point.y < 1.2) n.groundY = hit.point.y;
          if (n.partner) n.partner.groundY = n.groundY;
        }
      }
    }

    if (this.heatmapMesh?.visible && this.heatmapCtx && this.heatmapTex && this.net) {
      this.heatmapTimer -= dt;
      if (this.heatmapTimer <= 0) {
        this.heatmapTimer = 0.12;
        const b = this.net.input.bounds;
        const w = this.heatmapCanvas!.width;
        const h = this.heatmapCanvas!.height;
        const ctx = this.heatmapCtx;
        for (const n of this.npcs) {
          const px = n.walker ? n.walker.getPose().x : n.ejected?.x ?? 0;
          const pz = n.walker ? n.walker.getPose().z : n.ejected?.z ?? 0;
          const onCrosswalk = n.walker ? n.walker.getPose().onCrosswalk : false;
          const u = ((px - b.minX) / (b.maxX - b.minX)) * w;
          const v = ((pz - b.minZ) / (b.maxZ - b.minZ)) * h;
          ctx.fillStyle = onCrosswalk ? 'rgba(0, 220, 255, 0.45)' : 'rgba(255, 95, 0, 0.35)';
          ctx.beginPath();
          ctx.arc(u, v, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
        this.heatmapTex.needsUpdate = true;
      }
    }
  }

  public setHeatmapVisible(visible: boolean): boolean {
    if (!this.net) return false;
    if (!this.heatmapMesh && visible) {
      const b = this.net.input.bounds;
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = Math.max(512, Math.round((1024 * (b.maxZ - b.minZ)) / Math.max(1, b.maxX - b.minX)));
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.lineWidth = 1.2;
      for (const e of this.net.edges) {
        if (e.from > e.to) continue;
        const x0 = ((this.net.nodeX[e.from] - b.minX) / (b.maxX - b.minX)) * canvas.width;
        const z0 = ((this.net.nodeZ[e.from] - b.minZ) / (b.maxZ - b.minZ)) * canvas.height;
        const x1 = ((this.net.nodeX[e.to] - b.minX) / (b.maxX - b.minX)) * canvas.width;
        const z1 = ((this.net.nodeZ[e.to] - b.minZ) / (b.maxZ - b.minZ)) * canvas.height;
        ctx.strokeStyle =
          e.kind === 'crosswalk'
            ? 'rgba(0, 230, 255, 0.55)'
            : e.kind === 'pedestrian'
              ? 'rgba(80, 255, 130, 0.45)'
              : 'rgba(255, 210, 80, 0.35)';
        ctx.beginPath();
        ctx.moveTo(x0, z0);
        ctx.lineTo(x1, z1);
        ctx.stroke();
      }

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const geo = new THREE.PlaneGeometry(b.maxX - b.minX, b.maxZ - b.minZ);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((b.minX + b.maxX) * 0.5, 0.14, (b.minZ + b.maxZ) * 0.5);
      mesh.renderOrder = 25;
      this.scene.add(mesh);
      this.heatmapMesh = mesh;
      this.heatmapCanvas = canvas;
      this.heatmapCtx = ctx;
      this.heatmapTex = tex;
    }
    if (this.heatmapMesh) this.heatmapMesh.visible = visible;
    return this.heatmapMesh?.visible ?? false;
  }

  public toggleHeatmap(): boolean {
    return this.setHeatmapVisible(!(this.heatmapMesh?.visible ?? false));
  }

  public simulate(seconds = 300, count = 40, seed = 2026): Record<string, number> {
    const net = this.net;
    if (!net) return {};
    const rng = makeRng(seed);
    const pool = net.edges.filter((e) => e.kind !== 'crosswalk' && e.length >= 2.0);
    if (pool.length === 0) return {};

    const walkers = Array.from({ length: count }, (_, i) =>
      new PedestrianWalker(net, makeRng(seed + i * 53), pool[Math.floor(rng() * pool.length)], 0.5)
    );

    const dt = 0.1;
    let totalDist = 0;
    let buildingHits = 0;
    let waterHits = 0;
    let jaywalkHits = 0;
    let keepClearHits = 0;
    let suddenFlips = 0;
    let maxYawRateDeg = 0;
    let stuckSamples = 0;
    let totalSamples = 0;

    const prev = walkers.map((w) => w.getPose());
    const obs: DynamicObstacle[] = [];

    for (let t = 0; t < seconds; t += dt) {
      obs.length = 0;
      for (const w of walkers) {
        const p = w.getPose();
        obs.push({ x: p.x, z: p.z, r: 0.42 });
      }
      walkers.forEach((w, i) => {
        const p = w.update(dt, obs);
        totalDist += Math.hypot(p.x - prev[i].x, p.z - prev[i].z);
        let dy = p.yaw - prev[i].yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        const yawRateDeg = (Math.abs(dy) / dt) * (180 / Math.PI);
        if (yawRateDeg > maxYawRateDeg) maxYawRateDeg = yawRateDeg;
        if (Math.abs(dy) > 1.8) suddenFlips++;
        if (p.speed < 0.05) stuckSamples++;
        totalSamples++;

        if (!net.input.isClearOfBuildings(p.x, p.z, 0.45)) buildingHits++;
        if (net.input.isInWater(p.x, p.z)) waterHits++;
        if (!p.onCrosswalk && net.input.isOnCarriageway(p.x, p.z, 0.25)) jaywalkHits++;
        for (const kc of net.input.keepClear) {
          if (Math.hypot(p.x - kc.x, p.z - kc.z) < kc.r - 0.1) keepClearHits++;
        }
        prev[i] = p;
      });
    }

    return {
      seconds,
      count,
      km: +(totalDist / 1000).toFixed(2),
      avgSpeedMs: +(totalDist / Math.max(1, seconds * count)).toFixed(2),
      buildingHits,
      waterHits,
      jaywalkHits,
      keepClearHits,
      suddenFlips,
      maxYawRateDegS: +maxYawRateDeg.toFixed(1),
      idleSharePct: +((stuckSamples / Math.max(1, totalSamples)) * 100).toFixed(1),
    };
  }

  public dispose(): void {
    for (const n of this.npcs) {
      n.collider.dispose();
      this.scene.remove(n.avatar.root);
      if (n.partner) {
        n.partner.collider.dispose();
        this.scene.remove(n.partner.avatar.root);
      }
    }
    this.npcs.length = 0;
    if (this.heatmapMesh) {
      this.scene.remove(this.heatmapMesh);
      this.heatmapMesh.geometry.dispose();
      (this.heatmapMesh.material as THREE.MeshBasicMaterial).dispose();
      this.heatmapTex?.dispose();
      this.heatmapMesh = null;
    }
  }
}
