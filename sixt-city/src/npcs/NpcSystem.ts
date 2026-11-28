import * as THREE from 'three';
import { prefetchSharedGltf } from '../engine/gltfLoader';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { makeRng } from '../police/policeConfig';
import { VehicleManager } from '../vehicles/VehicleManager';
import { GameMap, SpawnPose } from '../world/GameMap';
import { NPC_EDGE_MARGIN, NPC_MODELS, NPC_PAIR_SHARE, npcSettings } from './npcConfig';
import { NpcAvatar, NpcFactory } from './npcFactory';
import { PedestrianNetwork, WalkEdge } from './PedestrianNetwork';
import { DynamicObstacle, PedestrianWalker } from './PedestrianWalker';

interface ActiveNpc {
  walker: PedestrianWalker;
  avatar: NpcAvatar;
  groundY: number;
  groundTimer: number;
  /** Optional partner walking slightly beside this leader (when spawned as a pair) */
  partner?: {
    avatar: NpcAvatar;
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
 * - Provides a simulation & live 3D heatmap overlay to verify movement quality
 */
export class NpcSystem {
  private readonly factory = new NpcFactory();
  private net: PedestrianNetwork | null = null;
  private readonly npcs: ActiveNpc[] = [];
  private readonly obstacles: DynamicObstacle[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly down = new THREE.Vector3(0, -1, 0);
  private playerPos: () => THREE.Vector3 | null = () => null;
  private extraObstacles: () => DynamicObstacle[] = () => [];

  // Optional in-game live movement heatmap overlay (?npcHeatmap=1 or __SIXT_CITY__.toggleNpcHeatmap())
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

  /** Positions of all walking NPCs so patrol cars brake cleanly for them */
  public getObstaclePositions(): Array<{ x: number; z: number }> {
    const out: Array<{ x: number; z: number }> = [];
    for (const n of this.npcs) {
      out.push({ x: n.avatar.root.position.x, z: n.avatar.root.position.z });
      if (n.partner) out.push({ x: n.partner.avatar.root.position.x, z: n.partner.avatar.root.position.z });
    }
    return out;
  }

  public getInfo(): Record<string, number> {
    const totalPeople = this.npcs.reduce((acc, n) => acc + (n.partner ? 2 : 1), 0);
    const stats = this.net?.getStats() ?? { nodes: 0, edges: 0, crosswalks: 0, pedestrianEdges: 0, sidewalkEdges: 0 };
    return {
      npcs: totalPeople,
      walkers: this.npcs.length,
      templates: this.factory.templateCount,
      ...stats,
    };
  }

  public getNpcs(): Array<{ x: number; z: number; yaw: number; speed: number; model: string; outfit: string; kind: string }> {
    return this.npcs.map((n) => {
      const p = n.walker.getPose();
      return {
        x: +p.x.toFixed(1),
        z: +p.z.toFixed(1),
        yaw: +p.yaw.toFixed(2),
        speed: +p.speed.toFixed(2),
        model: n.avatar.modelId,
        outfit: n.avatar.outfitId,
        kind: p.edgeKind,
      };
    });
  }

  public async init(map: GameMap, playerSpawn: SpawnPose, onProgress?: (stage: string) => void): Promise<void> {
    if (!map.getPedestrianData) return;
    const { count, seed, heatmap } = npcSettings();
    if (count <= 0) return;

    onProgress?.('Building Munich walkways');
    const pedData = map.getPedestrianData(NPC_EDGE_MARGIN);
    this.net = new PedestrianNetwork(pedData);
    if (this.net.edges.length === 0) return;

    onProgress?.('Dressing Munich locals');
    await this.factory.load();
    if (!this.factory.ready) return;

    const rng = makeRng(seed);
    this.spawnCrowd(count, playerSpawn, rng, seed);

    if (heatmap) this.setHeatmapVisible(true);
  }

  private spawnCrowd(targetCount: number, spawn: SpawnPose, rng: () => number, seed: number): void {
    const net = this.net!;
    // Spawn on clean non-crosswalk edges (sidewalks, pedestrian zones, park paths)
    const eligible = net.edges.filter((e) => e.kind !== 'crosswalk' && e.kind !== 'connector' && e.length >= 2.0);
    if (eligible.length === 0) return;

    const midDist = (e: WalkEdge) => {
      const mx = (net.nodeX[e.from] + net.nodeX[e.to]) * 0.5;
      const mz = (net.nodeZ[e.from] + net.nodeZ[e.to]) * 0.5;
      return Math.hypot(mx - spawn.x, mz - spawn.z);
    };

    // Tiered spawn pools: lively crowd right around SIXT / Ludwigstraße + Odeonsplatz / Marienplatz / Altstadt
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

    // Guarantee at least 6 visible locals strolling right around Ludwigstraße / SIXT station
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
      avatar.root.position.set(pose.x, 0, pose.z);
      avatar.root.rotation.y = pose.yaw;
      this.scene.add(avatar.root);

      const entry: ActiveNpc = {
        walker,
        avatar,
        groundY: 0,
        groundTimer: rng() * 0.35,
      };
      spawnedPeople++;

      // Optionally pair up with a friend/partner walking slightly side-by-side if space allows
      if (spawnedPeople < targetCount && rng() < NPC_PAIR_SHARE) {
        const partnerAvatar = this.factory.create(variantCursor++, rng);
        if (partnerAvatar) {
          entry.partner = {
            avatar: partnerAvatar,
            side: rng() < 0.5 ? 0.68 : -0.68,
            along: -0.18 + rng() * 0.36,
            groundY: 0,
          };
          this.placePartner(entry, pose);
          this.scene.add(partnerAvatar.root);
          spawnedPeople++;
        }
      }

      this.npcs.push(entry);
      used.push([x, z]);
    }
  }

  private placePartner(n: ActiveNpc, pose: { x: number; z: number; yaw: number; onCrosswalk: boolean }): void {
    const p = n.partner;
    if (!p || !this.net) return;
    const fx = Math.sin(pose.yaw);
    const fz = Math.cos(pose.yaw);
    const rx = -fz;
    const rz = fx;
    // Try side-by-side first; if tight sidewalk near a wall/kerb, tuck cleanly single-file behind!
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
    p.avatar.root.position.set(px, p.groundY, pz);
    p.avatar.root.rotation.y = pose.yaw;
  }

  /** Per rendered frame: advance walkers, blend walk/idle animation, update optional live heatmap */
  public update(dt: number): void {
    if (this.npcs.length === 0) return;

    // Collect dynamic obstacles once per frame
    const obs = this.obstacles;
    obs.length = 0;
    const player = this.playerPos();
    if (player) obs.push({ x: player.x, z: player.z, r: 0.55, isVehicle: false });
    for (const v of this.vehicles.vehicles) {
      const pos = v.getPosition(this.tmp);
      obs.push({ x: pos.x, z: pos.z, r: 2.2, isVehicle: true });
    }
    for (const eo of this.extraObstacles()) obs.push(eo);
    for (const n of this.npcs) {
      const p = n.walker.getPose();
      obs.push({ x: p.x, z: p.z, r: 0.42, isVehicle: false });
    }

    for (const n of this.npcs) {
      const pose = n.walker.update(dt, obs);
      n.avatar.root.position.set(pose.x, n.groundY, pose.z);
      n.avatar.root.rotation.y = pose.yaw;

      // Distance culling on skeletal animation updates: always animate within 115 m of player
      const near = !player || Math.hypot(pose.x - player.x, pose.z - player.z) < 115;
      if (near) {
        NpcFactory.setGait(n.avatar, pose.speed);
        n.avatar.mixer.update(dt);
      }

      if (n.partner) {
        this.placePartner(n, pose);
        if (near) {
          NpcFactory.setGait(n.partner.avatar, pose.speed);
          n.partner.avatar.mixer.update(dt);
        }
      }

      n.groundTimer -= dt;
      if (n.groundTimer <= 0) {
        n.groundTimer = 0.45;
        if (near) {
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
          const p = n.walker.getPose();
          const u = ((p.x - b.minX) / (b.maxX - b.minX)) * w;
          const v = ((p.z - b.minZ) / (b.maxZ - b.minZ)) * h;
          ctx.fillStyle = p.onCrosswalk ? 'rgba(0, 220, 255, 0.45)' : 'rgba(255, 95, 0, 0.35)';
          ctx.beginPath();
          ctx.arc(u, v, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
        this.heatmapTex.needsUpdate = true;
      }
    }
  }

  /** Toggles an in-game 3D ground-plane heatmap showing where NPCs walk in real time */
  public setHeatmapVisible(visible: boolean): boolean {
    if (!this.net) return false;
    if (!this.heatmapMesh && visible) {
      const b = this.net.input.bounds;
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = Math.max(512, Math.round((1024 * (b.maxZ - b.minZ)) / Math.max(1, b.maxX - b.minX)));
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Draw network edges faintly so paths are immediately legible on the ground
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

  /**
   * Debug / automated verification (mirrors PoliceSystem.simulate):
   * Simulates `count` pedestrians for `seconds` of game time and audits every step for
   * building clipping, water intrusions, non-crosswalk asphalt intrusions, yaw flips, and stuck time.
   */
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
      this.scene.remove(n.avatar.root);
      if (n.partner) this.scene.remove(n.partner.avatar.root);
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
