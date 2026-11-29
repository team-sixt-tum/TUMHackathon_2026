import * as THREE from 'three';
import { DamageStage, DamageZone, VehicleConditionSnapshot } from '../types/damage';
import { VehicleConfig } from '../types/game';
import { BuiltVehicleVisuals } from './ProceduralVehicleBuilder';

export interface DamageImpactResult {
  appliedDamage: number;
  conditionPercent: number;
  previousStage: DamageStage;
  stage: DamageStage;
  zone: DamageZone;
  localHitPoint: THREE.Vector3;
  worldHitPoint: THREE.Vector3;
  severity: number; // 0..1
  triggeredFire: boolean;
  triggeredExplosion: boolean;
  glassShattered: boolean;
}

interface DeformableMeshRecord {
  mesh: THREE.Mesh;
  posAttr: THREE.BufferAttribute;
  origPositions: Float32Array;
  origNormals: Float32Array | null;
  meshToChassis: THREE.Matrix4;
  chassisToMesh: THREE.Matrix4;
  isGlass: boolean;
  cracked: boolean;
}

interface SavedMaterialState {
  material: THREE.MeshStandardMaterial;
  color: THREE.Color;
  emissive: THREE.Color;
  emissiveIntensity: number;
  emissiveMap: THREE.Texture | null;
  roughness: number;
  metalness: number;
  clearcoat: number;
  opacity: number;
  transparent: boolean;
  map: THREE.Texture | null;
  isGlass: boolean;
}

interface SavedBasicMaterialState {
  material: THREE.MeshBasicMaterial;
  color: THREE.Color;
  opacity: number;
  transparent: boolean;
  isGlass: boolean;
}

const CHARRED_COLOR = new THREE.Color('#171413');
const EMBER_COLOR = new THREE.Color('#ff3d00');
const SCUFF_COLOR = new THREE.Color('#2a292b');

let sharedCrackedGlassTex: THREE.CanvasTexture | null = null;

function getCrackedGlassTexture(): THREE.CanvasTexture {
  if (sharedCrackedGlassTex) return sharedCrackedGlassTex;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = 'rgba(190, 205, 220, 0.22)';
  ctx.fillRect(0, 0, size, size);

  const centers = [
    { x: size * 0.38, y: size * 0.44, r: 105 },
    { x: size * 0.7, y: size * 0.58, r: 78 },
  ];

  for (const c of centers) {
    // Radial spiderweb fracture lines
    ctx.strokeStyle = 'rgba(245, 250, 255, 0.85)';
    ctx.lineWidth = 1.6;
    const rays = 16;
    for (let i = 0; i < rays; i++) {
      const baseAngle = (i / rays) * Math.PI * 2 + (i % 3) * 0.08;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      let x = c.x;
      let y = c.y;
      for (let step = 1; step <= 5; step++) {
        const len = (c.r / 5) * (0.75 + ((i * 13 + step * 7) % 10) * 0.05);
        const jitter = (((i * 19 + step * 11) % 7) - 3) * 0.09;
        x += Math.cos(baseAngle + jitter) * len;
        y += Math.sin(baseAngle + jitter) * len;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Concentric web rings
    ctx.strokeStyle = 'rgba(225, 238, 250, 0.55)';
    ctx.lineWidth = 1.0;
    for (const ringR of [14, 28, 48, 72]) {
      if (ringR > c.r) continue;
      ctx.beginPath();
      for (let i = 0; i <= rays; i++) {
        const ang = (i / rays) * Math.PI * 2;
        const rr = ringR * (0.85 + ((i * 7 + ringR) % 5) * 0.07);
        const px = c.x + Math.cos(ang) * rr;
        const py = c.y + Math.sin(ang) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }

    // Impact shatter core
    const grad = ctx.createRadialGradient(c.x, c.y, 1, c.x, c.y, 24);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
    grad.addColorStop(0.5, 'rgba(220, 232, 242, 0.35)');
    grad.addColorStop(1, 'rgba(200, 215, 230, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(c.x, c.y, 24, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  sharedCrackedGlassTex = tex;
  return tex;
}

function createEmptyZones(): Record<DamageZone, number> {
  return {
    frontLeft: 0,
    frontRight: 0,
    rearLeft: 0,
    rearRight: 0,
    leftSide: 0,
    rightSide: 0,
    roof: 0,
    engine: 0,
  };
}

/**
 * Per-vehicle GTA 6 damage, mesh deformation, glass cracking, scorching,
 * critical engine fire burn-down, explosion wreck state, and clean repair.
 *
 * Works identically on every fleet car (both external GLBs and procedural vehicles).
 */
export class VehicleDamage {
  private readonly config: VehicleConfig;
  private readonly visuals: BuiltVehicleVisuals;

  /** 0..100 vehicle structural & mechanical condition percentage */
  private conditionPercent = 100;
  private stage: DamageStage = 'pristine';
  private zones: Record<DamageZone, number> = createEmptyZones();
  private crashCount = 0;
  private lastImpactAt: number | null = null;

  /** Fire countdown timer (seconds remaining until explosion while in critical_fire) */
  private fireBurnTimer = 0;
  /** Time since explosion for glowing ember cooldown & lingering flames */
  private postExplosionAge = 0;
  /** Visual scorch/char amount 0..1 */
  private charFactor = 0;
  private targetCharFactor = 0;
  /** Wheel bent camber/toe offsets per wheel index 0..3 */
  private readonly wheelBentAngles: [number, number, number, number] = [0, 0, 0, 0];

  /** Cooldown between expensive mesh vertex deformations so wall grinding stays 60 FPS */
  private lastDeformTimeMs = 0;

  // Lazily captured exterior/interior meshes & materials (zero startup memory/CPU cost)
  private captured = false;
  private readonly deformables: DeformableMeshRecord[] = [];
  private readonly savedMaterials: SavedMaterialState[] = [];
  private readonly savedBasicMaterials: SavedBasicMaterialState[] = [];

  // Reusable scratch math objects
  private readonly tempPt = new THREE.Vector3();
  private readonly tempOrig = new THREE.Vector3();
  private readonly tempDisp = new THREE.Vector3();
  private readonly tempLocalDir = new THREE.Vector3();
  private readonly tempSurfaceDir = new THREE.Vector3();
  private readonly tempPushDir = new THREE.Vector3();
  private readonly tempHitLocal = new THREE.Vector3();
  private readonly tempHitWorld = new THREE.Vector3();
  private readonly tempInvQuat = new THREE.Quaternion();

  constructor(config: VehicleConfig, visuals: BuiltVehicleVisuals) {
    this.config = config;
    this.visuals = visuals;
  }

  public getConditionPercent(): number {
    return this.conditionPercent;
  }

  public getStage(): DamageStage {
    return this.stage;
  }

  public isSmoking(): boolean {
    return (
      this.stage === 'smoking' ||
      this.stage === 'critical_fire' ||
      (this.stage === 'wrecked' && this.postExplosionAge < 28)
    );
  }

  public isBurning(): boolean {
    return this.stage === 'critical_fire' || (this.stage === 'wrecked' && this.postExplosionAge < 15);
  }

  public isWrecked(): boolean {
    return this.stage === 'wrecked';
  }

  public getPostExplosionAge(): number {
    return this.postExplosionAge;
  }

  public getWheelBend(index: number): number {
    return this.wheelBentAngles[index] ?? 0;
  }

  /** Engine power multiplier (1.0 pristine -> 0.65 heavily smoking -> 0 wrecked) */
  public getEngineHealthMultiplier(): number {
    if (this.stage === 'wrecked') return 0;
    if (this.conditionPercent > 65) return 1;
    return THREE.MathUtils.lerp(0.62, 1.0, Math.max(0, this.conditionPercent) / 65);
  }

  /** Subtle steering pull from asymmetric front-corner suspension damage */
  public getSteeringPullBias(): number {
    if (this.stage === 'wrecked') return 0;
    const diff = (this.zones.frontLeft - this.zones.frontRight) / 100;
    return THREE.MathUtils.clamp(diff * 0.06, -0.055, 0.055);
  }

  /** World position of the engine hood vent for smoke & flames */
  public getEngineWorldPosition(carPos: THREE.Vector3, carQuat: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
    const [, h, l] = this.config.chassisDimensions;
    return out
      .set(0, h * 0.28, l * 0.34)
      .applyQuaternion(carQuat)
      .add(carPos);
  }

  /** Realistic estimated repair cost in EUR scaled by vehicle tier & condition */
  public getEstimatedRepairCostEur(): number {
    const damageRatio = Math.max(0, (100 - this.conditionPercent) / 100);
    if (damageRatio <= 0.005) return 0;
    // Vehicle value proxy from daily rental rate (luxury BMWs cost far more to repair than compacts)
    const vehicleValueProxy = Math.max(24000, this.config.dailyPrice * 420);
    if (this.stage === 'wrecked') {
      return Math.round(vehicleValueProxy * 0.85);
    }
    const base = vehicleValueProxy * Math.pow(damageRatio, 1.35) * 0.48;
    return Math.round(Math.max(180, base) / 10) * 10;
  }

  public getSnapshot(): VehicleConditionSnapshot {
    return {
      vehicleId: this.config.id,
      displayName: this.config.displayName,
      conditionPercent: Math.round(this.conditionPercent * 10) / 10,
      stage: this.stage,
      zones: { ...this.zones },
      crashCount: this.crashCount,
      isSmoking: this.isSmoking(),
      isBurning: this.isBurning(),
      isWrecked: this.isWrecked(),
      estimatedRepairCostEur: this.getEstimatedRepairCostEur(),
      lastImpactAt: this.lastImpactAt,
    };
  }

  /**
   * Apply a physics collision impact (world-space velocity delta `dv = v_post - v_pre`).
   * Automatically computes impact surface point, zone, 3D mesh deformation, glass cracking,
   * fire ignition, and explosion triggering.
   */
  public applyImpact(
    impactDeltaWorld: THREE.Vector3,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    damageMultiplier = 1.0
  ): DamageImpactResult | null {
    const dv = impactDeltaWorld.length();
    if (dv < 1.45) return null;

    const prevStage = this.stage;
    // Transform velocity delta into car local space:
    // dvLocal points INWARD from the struck surface toward the car center.
    this.tempInvQuat.copy(carQuat).invert();
    this.tempLocalDir.copy(impactDeltaWorld).applyQuaternion(this.tempInvQuat);
    if (this.tempLocalDir.lengthSq() < 1e-5) {
      this.tempLocalDir.set(0, 0, -1);
    }
    this.tempPushDir.copy(this.tempLocalDir).normalize();
    this.tempSurfaceDir.copy(this.tempPushDir).negate();

    // Map surface normal direction onto the car's outer chassis box to find local hit point
    const [w, h, l] = this.config.chassisDimensions;
    const hw = w * 0.5;
    const hh = h * 0.52;
    const hl = l * 0.5;
    const absX = Math.abs(this.tempSurfaceDir.x);
    const absY = Math.abs(this.tempSurfaceDir.y);
    const absZ = Math.abs(this.tempSurfaceDir.z);

    // Project ray from chassis center onto bounding box
    const tx = absX > 0.01 ? hw / absX : 1e6;
    const ty = absY > 0.01 ? hh / absY : 1e6;
    const tz = absZ > 0.01 ? hl / absZ : 1e6;
    const tBox = Math.min(tx, ty, tz);

    this.tempHitLocal
      .copy(this.tempSurfaceDir)
      .multiplyScalar(tBox)
      .setY(THREE.MathUtils.clamp(this.tempSurfaceDir.y * tBox, -hh * 0.35, hh * 0.95));

    // Determine semantic damage zone
    const zone = this.classifyZone(this.tempHitLocal, hw, hh, hl);

    // Nonlinear damage curve tuned for visceral GTA 6 crashes:
    // 1.8 m/s -> ~3% fender bender, 6 m/s -> ~12%, 14 m/s -> ~38%, 23 m/s -> ~76%, 28+ m/s -> instant wreck
    const effectiveDv = Math.max(0, dv - 1.15);
    const rawDamage = (effectiveDv * 1.72 + effectiveDv * effectiveDv * 0.072) * damageMultiplier;
    const appliedDamage = THREE.MathUtils.clamp(rawDamage, 2.5, 100);
    const severity = THREE.MathUtils.clamp((dv - 1.35) / 21.0, 0.08, 1.0);

    // Even a wrecked car still visually crumples a bit if rammed again
    this.crashCount++;
    this.lastImpactAt = Date.now();

    const prevCondition = this.conditionPercent;
    if (this.stage !== 'wrecked') {
      this.conditionPercent = Math.max(0, this.conditionPercent - appliedDamage);
    }

    // Accumulate localized zone damage
    this.zones[zone] = Math.min(100, this.zones[zone] + appliedDamage * 1.35);
    if (zone === 'frontLeft' || zone === 'frontRight') {
      this.zones.engine = Math.min(100, this.zones.engine + appliedDamage * 1.15);
    } else {
      this.zones.engine = Math.min(100, this.zones.engine + appliedDamage * 0.45);
    }

    // Bend corresponding wheel slightly on heavy corner impacts
    if (severity > 0.32) {
      const bend = (severity - 0.25) * 0.22;
      if (zone === 'frontLeft') this.wheelBentAngles[0] = Math.min(0.24, this.wheelBentAngles[0] + bend);
      else if (zone === 'frontRight') this.wheelBentAngles[1] = Math.min(0.24, this.wheelBentAngles[1] + bend);
      else if (zone === 'rearLeft') this.wheelBentAngles[2] = Math.min(0.22, this.wheelBentAngles[2] + bend);
      else if (zone === 'rearRight') this.wheelBentAngles[3] = Math.min(0.22, this.wheelBentAngles[3] + bend);
    }

    // Perform real 3D mesh crumpling
    const glassShattered = this.deformMeshAt(this.tempHitLocal, this.tempPushDir, severity, zone);

    // Compute world-space impact point for sparks/debris
    this.tempHitWorld.copy(this.tempHitLocal).applyQuaternion(carQuat).add(carPos);

    // Stage transitions
    let triggeredFire = false;
    let triggeredExplosion = false;

    if (this.stage !== 'wrecked') {
      if (this.conditionPercent <= 0.1 || (prevStage === 'critical_fire' && dv > 7.5)) {
        triggeredExplosion = this.triggerExplosionInternal();
      } else {
        this.stage = this.computeStageFromCondition(this.conditionPercent);
        if (this.stage === 'critical_fire' && prevStage !== 'critical_fire') {
          triggeredFire = true;
          this.fireBurnTimer = 4.2 + Math.random() * 1.8;
          this.targetCharFactor = Math.max(this.targetCharFactor, 0.32);
        } else if (this.stage === 'smoking') {
          this.targetCharFactor = Math.max(this.targetCharFactor, 0.14);
        }
      }
    }

    // Subtle paint scuff darkening with cumulative damage
    if (this.stage !== 'wrecked' && prevCondition > this.conditionPercent) {
      this.updateScuffAndChar(0);
    }

    return {
      appliedDamage: Math.round(appliedDamage * 10) / 10,
      conditionPercent: Math.round(this.conditionPercent * 10) / 10,
      previousStage: prevStage,
      stage: this.stage,
      zone,
      localHitPoint: this.tempHitLocal.clone(),
      worldHitPoint: this.tempHitWorld.clone(),
      severity,
      triggeredFire,
      triggeredExplosion,
      glassShattered,
    };
  }

  /** Direct damage helper (used by chain-reaction blast waves or debug/test triggers) */
  public applyDirectDamage(
    amount: number,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    localDir = new THREE.Vector3(0, 0, -1)
  ): DamageImpactResult | null {
    const clamped = Math.max(1, amount);
    // Map desired damage amount to an equivalent velocity delta
    const equivDv = Math.min(34, 2.5 + Math.sqrt(clamped) * 2.4);
    const worldDelta = localDir.clone().normalize().applyQuaternion(carQuat).multiplyScalar(equivDv);
    return this.applyImpact(worldDelta, carPos, carQuat, clamped / Math.max(1, (equivDv - 1.6) * 1.65 + Math.pow(equivDv - 1.6, 2) * 0.068));
  }

  /** Immediately detonate this vehicle (debug / catastrophic hit / burn-down completion) */
  public triggerExplosion(carPos: THREE.Vector3, carQuat: THREE.Quaternion): DamageImpactResult | null {
    if (this.stage === 'wrecked') return null;
    const prevStage = this.stage;
    const applied = this.conditionPercent;
    this.triggerExplosionInternal();
    const engineWorld = this.getEngineWorldPosition(carPos, carQuat, new THREE.Vector3());
    return {
      appliedDamage: Math.round(applied * 10) / 10,
      conditionPercent: 0,
      previousStage: prevStage,
      stage: 'wrecked',
      zone: 'engine',
      localHitPoint: new THREE.Vector3(0, 0.2, this.config.chassisDimensions[2] * 0.32),
      worldHitPoint: engineWorld,
      severity: 1,
      triggeredFire: false,
      triggeredExplosion: true,
      glassShattered: true,
    };
  }

  /**
   * Per-frame update: handles critical engine fire burn-down to explosion,
   * smooth material charring, and cooling embers after detonation.
   * Returns `true` on the exact frame the fire causes the car to explode!
   */
  public update(dt: number): boolean {
    let explodedNow = false;

    if (this.stage === 'critical_fire') {
      this.fireBurnTimer -= dt;
      // Drain remaining condition smoothly toward 0 while on fire
      const drainRate = Math.max(1.8, this.conditionPercent / Math.max(0.25, this.fireBurnTimer + 0.2));
      this.conditionPercent = Math.max(0.5, this.conditionPercent - drainRate * dt);
      this.targetCharFactor = THREE.MathUtils.clamp(0.28 + (1 - this.conditionPercent / 15) * 0.35, 0.28, 0.62);

      if (this.fireBurnTimer <= 0) {
        explodedNow = this.triggerExplosionInternal();
      }
    } else if (this.stage === 'wrecked') {
      this.postExplosionAge += dt;
    }

    if (
      this.captured &&
      (Math.abs(this.charFactor - this.targetCharFactor) > 0.002 ||
        this.stage === 'wrecked' ||
        this.stage === 'critical_fire')
    ) {
      this.updateScuffAndChar(dt);
    }

    return explodedNow;
  }

  /** Current scorch & glowing ember intensity for syncing shared cabin overlays (cluster / navi) */
  public getVisualHeatState(): { scorch: number; emberGlow: number; isWrecked: boolean } {
    return {
      scorch: this.charFactor,
      emberGlow: this.computeEmberGlow(),
      isWrecked: this.stage === 'wrecked',
    };
  }

  private computeEmberGlow(): number {
    if (this.stage === 'wrecked' && this.postExplosionAge < 13) {
      const cool = Math.max(0, 1 - this.postExplosionAge / 13);
      return cool * cool * (1.35 + 0.45 * Math.sin(this.postExplosionAge * 9.5));
    }
    if (this.stage === 'critical_fire') {
      return 0.25 + 0.15 * Math.sin(performance.now() * 0.015);
    }
    return 0;
  }

  /** Full SIXT Roadside Assistance repair — restores vertices, glass, paint, wheels & 100% condition */
  public repair(): void {
    this.conditionPercent = 100;
    this.stage = 'pristine';
    this.zones = createEmptyZones();
    this.fireBurnTimer = 0;
    this.postExplosionAge = 0;
    this.charFactor = 0;
    this.targetCharFactor = 0;
    this.wheelBentAngles.fill(0);

    if (!this.captured) return;

    for (const rec of this.deformables) {
      const arr = rec.posAttr.array as Float32Array;
      arr.set(rec.origPositions);
      rec.posAttr.needsUpdate = true;

      if (rec.origNormals) {
        const normAttr = rec.mesh.geometry.attributes.normal as THREE.BufferAttribute | undefined;
        if (normAttr && normAttr.array instanceof Float32Array && normAttr.array.length === rec.origNormals.length) {
          normAttr.array.set(rec.origNormals);
          normAttr.needsUpdate = true;
        }
      }
      rec.mesh.geometry.computeBoundingSphere();
      rec.cracked = false;
    }

    for (const s of this.savedMaterials) {
      s.material.color.copy(s.color);
      s.material.emissive.copy(s.emissive);
      s.material.emissiveIntensity = s.emissiveIntensity;
      s.material.emissiveMap = s.emissiveMap;
      s.material.roughness = s.roughness;
      s.material.metalness = s.metalness;
      s.material.opacity = s.opacity;
      s.material.transparent = s.transparent;
      s.material.map = s.map;
      if (s.material instanceof THREE.MeshPhysicalMaterial) {
        s.material.clearcoat = s.clearcoat;
      }
      s.material.needsUpdate = true;
    }

    for (const s of this.savedBasicMaterials) {
      s.material.color.copy(s.color);
      s.material.opacity = s.opacity;
      s.material.transparent = s.transparent;
      s.material.needsUpdate = true;
    }
  }

  private triggerExplosionInternal(): boolean {
    if (this.stage === 'wrecked') return false;
    this.conditionPercent = 0;
    this.stage = 'wrecked';
    this.fireBurnTimer = 0;
    this.postExplosionAge = 0;
    this.targetCharFactor = 1.0;
    this.charFactor = Math.max(this.charFactor, 0.78);

    for (const k of Object.keys(this.zones) as DamageZone[]) {
      this.zones[k] = Math.max(this.zones[k], 85);
    }
    this.zones.engine = 100;

    // Splay wheels like a blown-out GTA wreck
    this.wheelBentAngles[0] = 0.26;
    this.wheelBentAngles[1] = -0.22;
    this.wheelBentAngles[2] = -0.18;
    this.wheelBentAngles[3] = 0.24;

    // Dramatic explosive blast warp across hood, fenders, and roof!
    this.applyExplosiveBlastDeformation();
    this.crackAllGlass();
    this.updateScuffAndChar(0);
    return true;
  }

  private computeStageFromCondition(pct: number): DamageStage {
    if (pct <= 0) return 'wrecked';
    if (pct <= 18) return 'critical_fire';
    if (pct <= 42) return 'smoking';
    if (pct <= 70) return 'damaged';
    if (pct < 92) return 'scratched';
    return 'pristine';
  }

  private classifyZone(hitLocal: THREE.Vector3, hw: number, hh: number, hl: number): DamageZone {
    if (hitLocal.y > hh * 0.72) return 'roof';
    if (hitLocal.z > hl * 0.42) return hitLocal.x < 0 ? 'frontLeft' : 'frontRight';
    if (hitLocal.z < -hl * 0.42) return hitLocal.x < 0 ? 'rearLeft' : 'rearRight';
    return hitLocal.x < 0 ? 'leftSide' : 'rightSide';
  }

  /** Lazily snapshots all exterior body meshes (for deformation) and car-owned exterior + interior materials (for charring/ember glow) on the first impact */
  private ensureCaptured(): void {
    if (this.captured) return;
    this.captured = true;

    const root = this.visuals.root;
    root.updateMatrixWorld(true);
    const invRoot = root.matrixWorld.clone().invert();

    const wheelSet = new Set<THREE.Object3D>();
    for (const w of this.visuals.wheelNodes) wheelSet.add(w);
    const interiorSet = new Set<THREE.Object3D>();
    if (this.visuals.steeringWheelNode) interiorSet.add(this.visuals.steeringWheelNode);
    for (const p of this.visuals.interiorParts ?? []) interiorSet.add(p);

    /** Parts excluded from BOTH vertex deformation and material charring (wheels, shadow proxy, shared overlays, passengers, stickers) */
    const isExcludedFromDamage = (obj: THREE.Object3D): boolean => {
      for (let p: THREE.Object3D | null = obj; p && p !== root; p = p.parent) {
        if (wheelSet.has(p) || p === this.visuals.shadowProxy) return true;
        if (p.userData.isSticker) return true;
        if (
          p.name.startsWith('WheelPivot_') ||
          p.name.startsWith('WheelSpin_') ||
          p.name === 'ShadowProxy' ||
          p.name === 'CabinInstruments' ||
          p.name === 'DashboardItemDriveNavi' ||
          p.name.startsWith('VehicleUpgrades_') ||
          p.name === 'VehicleStickers' ||
          p.name === 'PoliceCrew' ||
          p.name === 'TrafficDriverSeat'
        ) {
          return true;
        }
      }
      return false;
    };

    /** Car-owned cabin/steering parts: excluded from vertex crumpling so cockpit stays intact, but STILL captured for charring & red ember glow */
    const isExcludedFromDeform = (obj: THREE.Object3D): boolean => {
      for (let p: THREE.Object3D | null = obj; p && p !== root; p = p.parent) {
        if (interiorSet.has(p) || p.userData.interior) return true;
        if (
          p.name.includes('SteeringWheel') ||
          p.name === 'RealSteeringColumnTilt' ||
          p.name === 'RealSteeringWheelPivot'
        ) {
          return true;
        }
      }
      return false;
    };

    const seenMaterials = new Set<THREE.Material>();

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.SkinnedMesh) return;
      if (isExcludedFromDamage(obj)) return;

      const skipDeform = isExcludedFromDeform(obj);
      // Skip hidden non-interior helper/leftover meshes, but always capture car-owned interior & steering-wheel materials even if LOD-hidden while parked
      if (!obj.visible && !skipDeform) return;

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      let isGlass = false;
      for (const m of mats) {
        if (!m) continue;
        const mName = (m.name || '').toLowerCase();
        const matGlass =
          m.transparent ||
          mName.includes('glass') ||
          mName.includes('window') ||
          mName.includes('windshield');
        if (matGlass) isGlass = true;

        if (m instanceof THREE.MeshStandardMaterial && !seenMaterials.has(m)) {
          seenMaterials.add(m);
          this.savedMaterials.push({
            material: m,
            color: m.color.clone(),
            emissive: m.emissive.clone(),
            emissiveIntensity: m.emissiveIntensity,
            emissiveMap: m.emissiveMap,
            roughness: m.roughness,
            metalness: m.metalness,
            clearcoat: m instanceof THREE.MeshPhysicalMaterial ? m.clearcoat : 0,
            opacity: m.opacity,
            transparent: m.transparent,
            map: m.map,
            isGlass: matGlass,
          });
        } else if (m instanceof THREE.MeshBasicMaterial && !seenMaterials.has(m)) {
          seenMaterials.add(m);
          this.savedBasicMaterials.push({
            material: m,
            color: m.color.clone(),
            opacity: m.opacity,
            transparent: m.transparent,
            isGlass: matGlass,
          });
        }
      }

      if (skipDeform) return;

      if (obj.userData.sharedGeometry && obj.geometry) {
        obj.geometry = (obj.geometry as THREE.BufferGeometry).clone();
        obj.userData.sharedGeometry = false;
      }

      const geo = obj.geometry as THREE.BufferGeometry;
      const rawPos = geo?.attributes.position;
      if (!rawPos || rawPos.count < 3) return;

      // Ensure non-interleaved Float32Array position buffer so deformation works on every GLB
      let posAttr: THREE.BufferAttribute;
      if (
        (rawPos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ||
        !(rawPos.array instanceof Float32Array)
      ) {
        const unpacked = new Float32Array(rawPos.count * 3);
        for (let i = 0; i < rawPos.count; i++) {
          unpacked[i * 3] = rawPos.getX(i);
          unpacked[i * 3 + 1] = rawPos.getY(i);
          unpacked[i * 3 + 2] = rawPos.getZ(i);
        }
        posAttr = new THREE.BufferAttribute(unpacked, 3);
        geo.setAttribute('position', posAttr);
      } else {
        posAttr = rawPos as THREE.BufferAttribute;
      }

      // Ensure normal buffer is also writable Float32Array if present
      let origNormals: Float32Array | null = null;
      const rawNorm = geo.attributes.normal;
      if (rawNorm && rawNorm.count === rawPos.count) {
        if (
          (rawNorm as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ||
          !(rawNorm.array instanceof Float32Array)
        ) {
          const unpackedN = new Float32Array(rawNorm.count * 3);
          for (let i = 0; i < rawNorm.count; i++) {
            unpackedN[i * 3] = rawNorm.getX(i);
            unpackedN[i * 3 + 1] = rawNorm.getY(i);
            unpackedN[i * 3 + 2] = rawNorm.getZ(i);
          }
          geo.setAttribute('normal', new THREE.BufferAttribute(unpackedN, 3));
          origNormals = new Float32Array(unpackedN);
        } else {
          origNormals = new Float32Array(rawNorm.array as Float32Array);
        }
      }

      const meshToChassis = new THREE.Matrix4().multiplyMatrices(invRoot, obj.matrixWorld);
      const chassisToMesh = meshToChassis.clone().invert();

      this.deformables.push({
        mesh: obj,
        posAttr,
        origPositions: new Float32Array(posAttr.array as Float32Array),
        origNormals,
        meshToChassis,
        chassisToMesh,
        isGlass,
        cracked: false,
      });
    });
  }

  /**
   * Real 3D vertex crumpling in chassis space.
   * Uses deterministic spatial crinkle keyed to original chassis coordinates so split-normal
   * GLB seams never tear open!
   */
  private deformMeshAt(
    hitLocal: THREE.Vector3,
    pushDir: THREE.Vector3,
    severity: number,
    zone: DamageZone
  ): boolean {
    const now = performance.now();
    if (now - this.lastDeformTimeMs < 85 && severity < 0.75) {
      return false;
    }
    this.lastDeformTimeMs = now;
    this.ensureCaptured();

    const [, h, l] = this.config.chassisDimensions;
    const radius = THREE.MathUtils.clamp(0.68 + severity * 0.92, 0.68, 1.6);
    const radiusSq = radius * radius;
    const maxDepth = THREE.MathUtils.clamp(0.1 + severity * 0.38, 0.1, 0.48);
    const maxTotalDisp = 0.52;
    const isFrontHit = zone === 'frontLeft' || zone === 'frontRight';
    const isRearHit = zone === 'rearLeft' || zone === 'rearRight';

    // Cockpit eye protection box so first-person view never gets occluded by mangled metal
    const [ex, ey, ez] = this.config.cockpitEyeOffset;
    let glassShattered = false;

    for (const rec of this.deformables) {
      const arr = rec.posAttr.array as Float32Array;
      const orig = rec.origPositions;
      const count = rec.posAttr.count;
      let modified = false;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        // Original position in chassis space (used for deterministic seamless crinkle & max-depth clamping)
        this.tempOrig.set(orig[i3], orig[i3 + 1], orig[i3 + 2]).applyMatrix4(rec.meshToChassis);
        // Current position in chassis space
        this.tempPt.set(arr[i3], arr[i3 + 1], arr[i3 + 2]).applyMatrix4(rec.meshToChassis);

        const dx = this.tempPt.x - hitLocal.x;
        const dy = this.tempPt.y - hitLocal.y;
        const dz = this.tempPt.z - hitLocal.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq >= radiusSq) continue;

        const d = Math.sqrt(dSq);
        const falloff = 1 - d / radius;
        const smooth = falloff * falloff;

        // Deterministic organic sheet-metal crumple (identical for co-located split-normal vertices!)
        const ox = this.tempOrig.x;
        const oy = this.tempOrig.y;
        const oz = this.tempOrig.z;
        const crinkle =
          Math.sin(ox * 16.5 + oy * 11.3 + oz * 13.7) *
          Math.cos(ox * 8.9 - oy * 14.1 + oz * 17.2);
        const depth = smooth * maxDepth * (0.82 + 0.36 * crinkle);

        this.tempDisp.copy(pushDir).multiplyScalar(depth);

        // Iconic GTA hood/trunk upward buckle when front or rear is smashed inward
        if ((isFrontHit && oz > l * 0.12 && oy > -h * 0.1) || (isRearHit && oz < -l * 0.16 && oy > -h * 0.1)) {
          this.tempDisp.y += smooth * maxDepth * 0.34 * (0.6 + 0.5 * Math.abs(crinkle));
        }
        // Subtle lateral fold crease
        this.tempDisp.x += Math.sign(ox || 1) * smooth * maxDepth * 0.1 * crinkle;

        // Protect driver cockpit head volume from aggressive intrusion
        const distToEye = Math.hypot(this.tempOrig.x - ex, this.tempOrig.y - ey, this.tempOrig.z - ez);
        if (distToEye < 0.62) {
          this.tempDisp.multiplyScalar(THREE.MathUtils.clamp((distToEye - 0.25) / 0.37, 0.08, 1));
        }

        this.tempPt.add(this.tempDisp);

        // Clamp cumulative displacement from original shape so meshes stay chunky & solid, never inside-out
        const totDx = this.tempPt.x - this.tempOrig.x;
        const totDy = this.tempPt.y - this.tempOrig.y;
        const totDz = this.tempPt.z - this.tempOrig.z;
        const totLen = Math.hypot(totDx, totDy, totDz);
        if (totLen > maxTotalDisp) {
          const s = maxTotalDisp / totLen;
          this.tempPt.set(
            this.tempOrig.x + totDx * s,
            this.tempOrig.y + totDy * s,
            this.tempOrig.z + totDz * s
          );
        }

        // Write back in mesh local space
        this.tempPt.applyMatrix4(rec.chassisToMesh);
        arr[i3] = this.tempPt.x;
        arr[i3 + 1] = this.tempPt.y;
        arr[i3 + 2] = this.tempPt.z;
        modified = true;

        if (rec.isGlass && !rec.cracked && severity > 0.26) {
          rec.cracked = true;
          glassShattered = true;
          this.applyCrackToGlassMesh(rec.mesh);
        }
      }

      if (modified) {
        rec.posAttr.needsUpdate = true;
        if (rec.mesh.geometry.attributes.normal) {
          rec.mesh.geometry.computeVertexNormals();
        }
        rec.mesh.geometry.computeBoundingSphere();
      }
    }

    // If severity is high, crack front/nearest glass even if vertices were slightly outside impact radius
    if (!glassShattered && severity > 0.45 && this.conditionPercent < 72) {
      for (const rec of this.deformables) {
        if (rec.isGlass && !rec.cracked) {
          rec.cracked = true;
          glassShattered = true;
          this.applyCrackToGlassMesh(rec.mesh);
          break;
        }
      }
    }

    return glassShattered;
  }

  /** Dramatic outward/upward blast deformation across the entire chassis on explosion */
  private applyExplosiveBlastDeformation(): void {
    this.ensureCaptured();
    const [, h, l] = this.config.chassisDimensions;
    const blastOrigin = new THREE.Vector3(0, -0.05, l * 0.26);

    for (const rec of this.deformables) {
      const arr = rec.posAttr.array as Float32Array;
      const orig = rec.origPositions;
      const count = rec.posAttr.count;

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        this.tempOrig.set(orig[i3], orig[i3 + 1], orig[i3 + 2]).applyMatrix4(rec.meshToChassis);
        this.tempPt.set(arr[i3], arr[i3 + 1], arr[i3 + 2]).applyMatrix4(rec.meshToChassis);

        const ox = this.tempOrig.x;
        const oy = this.tempOrig.y;
        const oz = this.tempOrig.z;
        const dist = this.tempOrig.distanceTo(blastOrigin);
        const blastFalloff = THREE.MathUtils.clamp(1 - dist / (l * 0.85), 0.15, 1.0);
        const warp =
          Math.sin(ox * 13.1 + oz * 9.7) * Math.cos(oy * 14.3 - oz * 11.1);

        // Pop hood upward, buckle fenders & warp panels
        if (oz > l * 0.12 && oy > 0) {
          this.tempPt.y += blastFalloff * (0.14 + 0.12 * Math.abs(warp));
          this.tempPt.z -= blastFalloff * 0.08;
        } else if (oy > h * 0.35) {
          // Slight roof cave-in / ripple
          this.tempPt.y -= blastFalloff * (0.04 + 0.06 * warp);
        }
        this.tempPt.x += Math.sign(ox || 1) * blastFalloff * 0.07 * warp;

        // Clamp total displacement
        const totDx = this.tempPt.x - ox;
        const totDy = this.tempPt.y - oy;
        const totDz = this.tempPt.z - oz;
        const totLen = Math.hypot(totDx, totDy, totDz);
        if (totLen > 0.5) {
          const s = 0.5 / totLen;
          this.tempPt.set(ox + totDx * s, oy + totDy * s, oz + totDz * s);
        }

        this.tempPt.applyMatrix4(rec.chassisToMesh);
        arr[i3] = this.tempPt.x;
        arr[i3 + 1] = this.tempPt.y;
        arr[i3 + 2] = this.tempPt.z;
      }

      rec.posAttr.needsUpdate = true;
      if (rec.mesh.geometry.attributes.normal) {
        rec.mesh.geometry.computeVertexNormals();
      }
      rec.mesh.geometry.computeBoundingSphere();
    }
  }

  private applyCrackToGlassMesh(mesh: THREE.Mesh): void {
    const tex = getCrackedGlassTexture();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (m instanceof THREE.MeshStandardMaterial) {
        m.map = tex;
        m.transparent = true;
        m.opacity = Math.max(m.opacity, 0.52);
        m.roughness = Math.max(m.roughness, 0.42);
        m.needsUpdate = true;
      }
    }
  }

  private crackAllGlass(): void {
    for (const rec of this.deformables) {
      if (rec.isGlass && !rec.cracked) {
        rec.cracked = true;
        this.applyCrackToGlassMesh(rec.mesh);
      }
    }
  }

  private updateScuffAndChar(dt: number): void {
    if (dt > 0) {
      this.charFactor += (this.targetCharFactor - this.charFactor) * Math.min(1, 2.8 * dt);
    }

    const wear = THREE.MathUtils.clamp((100 - this.conditionPercent) / 100, 0, 1);
    const scorch = this.charFactor;

    // Hot glowing ember pulse right after explosion (cools down over ~12s)
    const emberGlow = this.computeEmberGlow();

    for (const s of this.savedMaterials) {
      if (s.isGlass) {
        if (scorch > 0.5) {
          s.material.color.copy(s.color).lerp(CHARRED_COLOR, scorch * 0.85);
          s.material.opacity = Math.max(s.material.opacity, 0.68);
          s.material.roughness = Math.max(s.material.roughness, 0.8);
        }
        continue;
      }

      // Subtle wear scuffing + heavy fire charring
      s.material.color.copy(s.color).lerp(SCUFF_COLOR, wear * 0.22).lerp(CHARRED_COLOR, scorch * 0.9);
      s.material.roughness = THREE.MathUtils.lerp(s.roughness, 0.94, Math.min(1, wear * 0.25 + scorch * 0.85));
      s.material.metalness = THREE.MathUtils.lerp(s.metalness, 0.12, scorch * 0.85);
      if (s.material instanceof THREE.MeshPhysicalMaterial) {
        s.material.clearcoat = THREE.MathUtils.lerp(s.clearcoat, 0, Math.min(1, wear * 0.35 + scorch));
      }

      if (emberGlow > 0.01) {
        // Clear dark button/dashboard emissiveMaps during ember glow so the whole surface glows uniformly red
        if (s.emissiveMap && s.material.emissiveMap !== null) {
          s.material.emissiveMap = null;
          s.material.needsUpdate = true;
        }
        s.material.emissive.copy(s.emissive).lerp(EMBER_COLOR, Math.min(1, emberGlow));
        s.material.emissiveIntensity = Math.max(s.emissiveIntensity, emberGlow * 0.65);
      } else {
        if (s.emissiveMap && s.material.emissiveMap !== s.emissiveMap) {
          s.material.emissiveMap = s.emissiveMap;
          s.material.needsUpdate = true;
        }
        s.material.emissive.copy(s.emissive);
        s.material.emissiveIntensity = scorch > 0.7 ? 0 : s.emissiveIntensity;
      }
    }

    for (const s of this.savedBasicMaterials) {
      if (s.isGlass) {
        if (scorch > 0.5) {
          s.material.color.copy(s.color).lerp(CHARRED_COLOR, scorch * 0.85);
          s.material.opacity = Math.max(s.material.opacity, 0.68);
        }
        continue;
      }
      s.material.color.copy(s.color).lerp(SCUFF_COLOR, wear * 0.22).lerp(CHARRED_COLOR, scorch * 0.9);
      if (emberGlow > 0.01) {
        s.material.color.lerp(EMBER_COLOR, Math.min(0.85, emberGlow * 0.55));
      }
    }
  }
}
