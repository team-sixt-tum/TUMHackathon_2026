import * as THREE from 'three';
import { VehicleController } from './VehicleController';

const MAX_SMOKE = 210;
const MAX_FIRE = 120;
const MAX_SPARKS = 140;
const MAX_DEBRIS = 54;
const MAX_SHOCKWAVES = 6;
const MAX_FIRE_LIGHTS = 4;

interface SmokeParticle {
  sprite: THREE.Sprite;
  active: boolean;
  age: number;
  maxAge: number;
  vel: THREE.Vector3;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  rotSpeed: number;
  drag: number;
  riseAccel: number;
}

interface FireParticle {
  sprite: THREE.Sprite;
  active: boolean;
  age: number;
  maxAge: number;
  vel: THREE.Vector3;
  startScale: number;
  endScale: number;
  peakOpacity: number;
  rotSpeed: number;
  isExplosion: boolean;
}

interface SparkParticle {
  sprite: THREE.Sprite;
  active: boolean;
  age: number;
  maxAge: number;
  vel: THREE.Vector3;
  baseScale: number;
  gravity: number;
  isEmber: boolean;
}

interface DebrisChunk {
  mesh: THREE.Mesh;
  active: boolean;
  age: number;
  maxAge: number;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  floorY: number;
}

interface ShockwaveRing {
  ring: THREE.Mesh;
  flash: THREE.Mesh;
  active: boolean;
  age: number;
  maxAge: number;
  maxRadius: number;
}

function createSmokeTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Multi-lobe turbulent volumetric puff (far more realistic than a plain circle)
  const blobs = [
    { x: 64, y: 64, r: 44, a: 0.55 },
    { x: 48, y: 56, r: 34, a: 0.42 },
    { x: 80, y: 58, r: 32, a: 0.40 },
    { x: 56, y: 78, r: 30, a: 0.36 },
    { x: 74, y: 74, r: 32, a: 0.35 },
    { x: 64, y: 46, r: 28, a: 0.32 },
  ];
  for (const b of blobs) {
    const g = ctx.createRadialGradient(b.x, b.y, 2, b.x, b.y, b.r);
    g.addColorStop(0, `rgba(255,255,255,${b.a})`);
    g.addColorStop(0.55, `rgba(235,235,235,${b.a * 0.45})`);
    g.addColorStop(1, 'rgba(220,220,220,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFireTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Hot white-yellow core fading through vivid orange to crimson edges
  const main = ctx.createRadialGradient(64, 68, 4, 64, 64, 58);
  main.addColorStop(0, 'rgba(255,255,235,1)');
  main.addColorStop(0.22, 'rgba(255,215,95,0.95)');
  main.addColorStop(0.52, 'rgba(255,105,18,0.68)');
  main.addColorStop(0.8, 'rgba(185,28,5,0.22)');
  main.addColorStop(1, 'rgba(80,0,0,0)');
  ctx.fillStyle = main;
  ctx.fillRect(0, 0, size, size);

  // Flame lick lobes for organic silhouette
  for (const [x, y, r] of [
    [52, 48, 26],
    [76, 52, 24],
    [64, 38, 22],
  ]) {
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, 'rgba(255,220,110,0.75)');
    g.addColorStop(0.55, 'rgba(255,90,12,0.35)');
    g.addColorStop(1, 'rgba(255,40,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSparkTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 28);
  g.addColorStop(0, 'rgba(255,255,245,1)');
  g.addColorStop(0.3, 'rgba(255,210,110,0.95)');
  g.addColorStop(0.7, 'rgba(255,110,20,0.4)');
  g.addColorStop(1, 'rgba(255,60,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShockwaveTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 34, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,180,80,0)');
  g.addColorStop(0.55, 'rgba(255,205,120,0.28)');
  g.addColorStop(0.8, 'rgba(255,240,200,0.95)');
  g.addColorStop(0.92, 'rgba(255,130,40,0.55)');
  g.addColorStop(1, 'rgba(255,80,10,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Pooled GTA 6-style vehicle damage VFX manager covering the entire fleet:
 * - Impact sparks, metallic debris chunks & glass shards
 * - Multi-stage engine smoke (radiator steam -> dark engine smoke -> thick black fire plume)
 * - Flickering HDR engine hood flames & rising glowing embers
 * - Multi-layered explosion fireballs, blinding flash, ground shockwave ring, mushroom smoke column
 * - Pooled dynamic fire/explosion PointLights (pre-added to scene so zero shader stalls)
 */
export class DamageEffects {
  public readonly group = new THREE.Group();

  private readonly smokeTex: THREE.CanvasTexture;
  private readonly fireTex: THREE.CanvasTexture;
  private readonly sparkTex: THREE.CanvasTexture;
  private readonly shockwaveTex: THREE.CanvasTexture;

  private readonly smokes: SmokeParticle[] = [];
  private readonly fires: FireParticle[] = [];
  private readonly sparks: SparkParticle[] = [];
  private readonly debris: DebrisChunk[] = [];
  private readonly shockwaves: ShockwaveRing[] = [];
  private readonly fireLights: THREE.PointLight[] = [];

  private smokeCursor = 0;
  private fireCursor = 0;
  private sparkCursor = 0;
  private debrisCursor = 0;
  private shockwaveCursor = 0;

  private readonly emitterAccum = new WeakMap<VehicleController, { smoke: number; fire: number; ember: number }>();
  private readonly explosionLightBursts: Array<{ pos: THREE.Vector3; age: number; maxAge: number }> = [];

  // Scratch vectors
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEnginePos = new THREE.Vector3();
  private readonly tmpVel = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();

  constructor() {
    this.group.name = 'DamageEffects';

    this.smokeTex = createSmokeTexture();
    this.fireTex = createFireTexture();
    this.sparkTex = createSparkTexture();
    this.shockwaveTex = createShockwaveTexture();

    // --- Smoke pool
    for (let i = 0; i < MAX_SMOKE; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.smokeTex,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          color: 0x222224,
        })
      );
      sprite.visible = false;
      sprite.renderOrder = 9;
      this.group.add(sprite);
      this.smokes.push({
        sprite,
        active: false,
        age: 0,
        maxAge: 1,
        vel: new THREE.Vector3(),
        startScale: 0.6,
        endScale: 3.5,
        baseOpacity: 0.55,
        rotSpeed: 0,
        drag: 1.4,
        riseAccel: 0.6,
      });
    }

    // --- Additive HDR Fire pool (blooms cleanly under UnrealBloomPass!)
    for (let i = 0; i < MAX_FIRE; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.fireTex,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          color: new THREE.Color(1.9, 1.35, 0.7),
          toneMapped: false,
        })
      );
      sprite.visible = false;
      sprite.renderOrder = 11;
      this.group.add(sprite);
      this.fires.push({
        sprite,
        active: false,
        age: 0,
        maxAge: 0.5,
        vel: new THREE.Vector3(),
        startScale: 0.6,
        endScale: 1.8,
        peakOpacity: 0.9,
        rotSpeed: 0,
        isExplosion: false,
      });
    }

    // --- Sparks & floating embers pool
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.sparkTex,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          color: new THREE.Color(2.4, 1.5, 0.5),
          toneMapped: false,
        })
      );
      sprite.visible = false;
      sprite.renderOrder = 12;
      this.group.add(sprite);
      this.sparks.push({
        sprite,
        active: false,
        age: 0,
        maxAge: 0.6,
        vel: new THREE.Vector3(),
        baseScale: 0.25,
        gravity: 14,
        isEmber: false,
      });
    }

    // --- Tumbling 3D metallic/charred wreckage debris chunks
    const debrisGeo = new THREE.BoxGeometry(0.16, 0.05, 0.22);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: '#202226',
      roughness: 0.62,
      metalness: 0.55,
    });
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const mesh = new THREE.Mesh(debrisGeo, debrisMat);
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.group.add(mesh);
      this.debris.push({
        mesh,
        active: false,
        age: 0,
        maxAge: 2.5,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        floorY: 0.04,
      });
    }

    // --- Explosion shockwave rings & HDR flash spheres
    const ringGeo = new THREE.PlaneGeometry(2, 2);
    ringGeo.rotateX(-Math.PI / 2);
    const flashGeo = new THREE.SphereGeometry(1, 16, 12);
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          map: this.shockwaveTex,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          toneMapped: false,
        })
      );
      ring.visible = false;
      ring.renderOrder = 10;
      this.group.add(ring);

      const flash = new THREE.Mesh(
        flashGeo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(3.5, 2.2, 1.0),
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
        })
      );
      flash.visible = false;
      flash.renderOrder = 13;
      this.group.add(flash);

      this.shockwaves.push({
        ring,
        flash,
        active: false,
        age: 0,
        maxAge: 0.55,
        maxRadius: 11,
      });
    }

    // --- Pre-allocated dynamic fire/explosion lights (always in scene -> zero shader stalls)
    for (let i = 0; i < MAX_FIRE_LIGHTS; i++) {
      const light = new THREE.PointLight('#ff6a1a', 0, 22, 1.6);
      light.castShadow = false;
      this.group.add(light);
      this.fireLights.push(light);
    }
  }

  /** Burst metallic sparks & tumbling paint/glass debris right from a 3D crash point */
  public spawnImpactBurst(worldPos: THREE.Vector3, severity: number, glassShattered: boolean): void {
    const sparkCount = Math.round(10 + severity * 26);
    for (let i = 0; i < sparkCount; i++) {
      const p = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      p.active = true;
      p.isEmber = false;
      p.age = 0;
      p.maxAge = 0.28 + Math.random() * 0.42;
      p.gravity = 15.5;
      p.baseScale = 0.14 + Math.random() * 0.18 * (0.6 + severity);
      p.sprite.position.set(
        worldPos.x + (Math.random() - 0.5) * 0.45,
        worldPos.y + (Math.random() - 0.3) * 0.35,
        worldPos.z + (Math.random() - 0.5) * 0.45
      );
      const angle = Math.random() * Math.PI * 2;
      const spd = (2.5 + Math.random() * 7.5) * (0.6 + severity);
      p.vel.set(Math.cos(angle) * spd, 2.2 + Math.random() * 5.2 * severity, Math.sin(angle) * spd);
      p.sprite.material.color.setRGB(2.6, 1.6 + Math.random() * 0.7, 0.45);
      p.sprite.material.opacity = 1;
      p.sprite.scale.set(p.baseScale, p.baseScale, 1);
      p.sprite.visible = true;
    }

    // Tumbling metallic/glass debris chunks on moderate+ crashes
    if (severity > 0.24) {
      const chunkCount = Math.round(3 + severity * 9 + (glassShattered ? 4 : 0));
      for (let i = 0; i < chunkCount; i++) {
        const d = this.debris[this.debrisCursor];
        this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS;
        d.active = true;
        d.age = 0;
        d.maxAge = 1.6 + Math.random() * 1.4;
        d.floorY = Math.max(0.05, worldPos.y - 0.65);
        d.mesh.position.set(
          worldPos.x + (Math.random() - 0.5) * 0.5,
          worldPos.y + 0.1 + Math.random() * 0.35,
          worldPos.z + (Math.random() - 0.5) * 0.5
        );
        const s = 0.55 + Math.random() * 1.1;
        d.mesh.scale.set(s, s * (0.5 + Math.random() * 0.8), s * (0.8 + Math.random() * 0.8));
        const ang = Math.random() * Math.PI * 2;
        const spd = (2 + Math.random() * 6.5) * (0.65 + severity);
        d.vel.set(Math.cos(ang) * spd, 2.5 + Math.random() * 4.5, Math.sin(ang) * spd);
        d.rotVel.set(
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 14
        );
        d.mesh.visible = true;
      }
    }

    // Quick dust/steam puff on impact
    const puffCount = Math.round(2 + severity * 4);
    for (let i = 0; i < puffCount; i++) {
      this.spawnSmoke(
        worldPos.x + (Math.random() - 0.5) * 0.5,
        worldPos.y + 0.15,
        worldPos.z + (Math.random() - 0.5) * 0.5,
        (Math.random() - 0.5) * 2.2,
        0.9 + Math.random() * 1.2,
        (Math.random() - 0.5) * 2.2,
        0.65,
        2.6,
        0.95 + Math.random() * 0.6,
        0.38,
        0x8b8d92,
        0.5
      );
    }
  }

  /**
   * Full cinematic GTA 6 car explosion!
   * Blinding flash + expanding shockwave + multi-layer roaring fireball + towering mushroom black smoke + flying fiery debris!
   */
  public spawnExplosion(worldPos: THREE.Vector3): void {
    // 1. Shockwave ring + blinding flash sphere
    const sw = this.shockwaves[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % MAX_SHOCKWAVES;
    sw.active = true;
    sw.age = 0;
    sw.maxAge = 0.65;
    sw.maxRadius = 13.5;
    sw.ring.position.set(worldPos.x, Math.max(0.14, worldPos.y - 0.4), worldPos.z);
    sw.ring.scale.setScalar(0.5);
    sw.ring.visible = true;
    sw.flash.position.set(worldPos.x, worldPos.y + 0.5, worldPos.z);
    sw.flash.scale.setScalar(0.8);
    sw.flash.visible = true;

    // 2. Dynamic HDR explosion light burst
    this.explosionLightBursts.push({ pos: worldPos.clone().add(new THREE.Vector3(0, 1.4, 0)), age: 0, maxAge: 1.45 });

    // 3. Multi-layered roaring fireball core
    for (let i = 0; i < 34; i++) {
      const f = this.fires[this.fireCursor];
      this.fireCursor = (this.fireCursor + 1) % MAX_FIRE;
      f.active = true;
      f.isExplosion = true;
      f.age = 0;
      f.maxAge = 0.55 + Math.random() * 0.95;
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 1.3;
      f.sprite.position.set(
        worldPos.x + Math.cos(ang) * rad,
        worldPos.y + 0.15 + Math.random() * 0.85,
        worldPos.z + Math.sin(ang) * rad
      );
      const radialSpd = 1.8 + Math.random() * 6.2;
      f.vel.set(
        Math.cos(ang) * radialSpd,
        2.6 + Math.random() * 6.8,
        Math.sin(ang) * radialSpd
      );
      f.startScale = 1.4 + Math.random() * 1.4;
      f.endScale = 4.5 + Math.random() * 3.8;
      f.peakOpacity = 0.98;
      f.rotSpeed = (Math.random() - 0.5) * 3.2;
      f.sprite.material.rotation = Math.random() * Math.PI * 2;
      f.sprite.material.color.setRGB(2.4, 1.45 + Math.random() * 0.5, 0.55);
      f.sprite.visible = true;
    }

    // 4. Towering billowing black mushroom smoke cloud
    for (let i = 0; i < 36; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 1.8;
      const spd = 1.4 + Math.random() * 4.5;
      const dark = i % 3 === 0 ? 0x262120 : 0x141416;
      this.spawnSmoke(
        worldPos.x + Math.cos(ang) * rad,
        worldPos.y + 0.5 + Math.random() * 1.4,
        worldPos.z + Math.sin(ang) * rad,
        Math.cos(ang) * spd,
        3.2 + Math.random() * 5.8,
        Math.sin(ang) * spd,
        2.0 + Math.random() * 1.4,
        7.8 + Math.random() * 5.5,
        2.6 + Math.random() * 2.8,
        0.72,
        dark,
        1.1
      );
    }

    // 5. Shower of hot glowing embers & blast sparks
    for (let i = 0; i < 48; i++) {
      const p = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      const isEmber = i > 20;
      p.active = true;
      p.isEmber = isEmber;
      p.age = 0;
      p.maxAge = isEmber ? 1.4 + Math.random() * 2.2 : 0.45 + Math.random() * 0.65;
      p.gravity = isEmber ? 1.8 : 13.5;
      p.baseScale = isEmber ? 0.16 + Math.random() * 0.18 : 0.25 + Math.random() * 0.28;
      p.sprite.position.set(
        worldPos.x + (Math.random() - 0.5) * 1.6,
        worldPos.y + 0.4 + Math.random() * 1.1,
        worldPos.z + (Math.random() - 0.5) * 1.6
      );
      const ang = Math.random() * Math.PI * 2;
      const spd = isEmber ? 1.5 + Math.random() * 5.5 : 5 + Math.random() * 13;
      p.vel.set(
        Math.cos(ang) * spd,
        isEmber ? 4 + Math.random() * 7.5 : 4.5 + Math.random() * 9.5,
        Math.sin(ang) * spd
      );
      p.sprite.material.color.setRGB(2.8, 1.5 + Math.random() * 0.8, 0.35);
      p.sprite.material.opacity = 1;
      p.sprite.scale.set(p.baseScale, p.baseScale, 1);
      p.sprite.visible = true;
    }

    // 6. Flying wreckage chunks
    for (let i = 0; i < 20; i++) {
      const d = this.debris[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS;
      d.active = true;
      d.age = 0;
      d.maxAge = 2.4 + Math.random() * 1.8;
      d.floorY = Math.max(0.06, worldPos.y - 0.6);
      d.mesh.position.set(
        worldPos.x + (Math.random() - 0.5) * 1.5,
        worldPos.y + 0.5 + Math.random() * 0.8,
        worldPos.z + (Math.random() - 0.5) * 1.5
      );
      const s = 0.8 + Math.random() * 1.6;
      d.mesh.scale.set(s, s * 0.55, s * 1.2);
      const ang = Math.random() * Math.PI * 2;
      const spd = 4.5 + Math.random() * 11;
      d.vel.set(Math.cos(ang) * spd, 6.5 + Math.random() * 8.5, Math.sin(ang) * spd);
      d.rotVel.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
      d.mesh.visible = true;
    }
  }

  /** Per-frame update across ALL vehicles in the fleet + particle simulation */
  public update(dt: number, vehicles: VehicleController[], viewerPos: THREE.Vector3): { nearestFireIntensity: number } {
    const lightCandidates: Array<{ pos: THREE.Vector3; intensity: number; distSq: number }> = [];

    // 1. Emit continuous smoke, engine flames & embers for every damaged/burning/wrecked car
    for (const v of vehicles) {
      const dmg = v.damage;
      const stage = dmg.getStage();
      if (stage === 'pristine' || stage === 'scratched') continue;

      v.getPosition(this.tmpPos);
      const distSq = this.tmpPos.distanceToSquared(viewerPos);
      // Skip distant off-screen smoke beyond 190m for performance
      if (distSq > 190 * 190) continue;

      v.getQuaternion(this.tmpQuat);
      v.getLinearVelocity(this.tmpVel);
      dmg.getEngineWorldPosition(this.tmpPos, this.tmpQuat, this.tmpEnginePos);

      let acc = this.emitterAccum.get(v);
      if (!acc) {
        acc = { smoke: 0, fire: 0, ember: 0 };
        this.emitterAccum.set(v, acc);
      }

      const speed = this.tmpVel.length();
      const postAge = dmg.getPostExplosionAge();

      // --- Engine Smoke (damaged light steam -> smoking thick grey/black -> burning/wrecked dense black plume)
      let smokeRate = 0;
      let smokeColor = 0xd6d8dc;
      let smokeOpacity = 0.3;
      let smokeStart = 0.45;
      let smokeEnd = 2.4;
      let smokeLife = 1.6;

      if (stage === 'damaged' && dmg.getConditionPercent() < 60) {
        // Light wispy white radiator steam
        smokeRate = 5.5;
        smokeColor = 0xe2e6ec;
        smokeOpacity = 0.24;
        smokeStart = 0.35;
        smokeEnd = 1.9;
        smokeLife = 1.3;
      } else if (stage === 'smoking') {
        // Thick billowing grey-black engine smoke
        smokeRate = 13 + Math.min(8, speed * 0.4);
        smokeColor = dmg.getConditionPercent() < 28 ? 0x26262a : 0x52555c;
        smokeOpacity = 0.48;
        smokeStart = 0.55;
        smokeEnd = 3.6;
        smokeLife = 2.1;
      } else if (stage === 'critical_fire') {
        smokeRate = 20;
        smokeColor = 0x171719;
        smokeOpacity = 0.64;
        smokeStart = 0.8;
        smokeEnd = 4.6;
        smokeLife = 2.6;
      } else if (stage === 'wrecked' && postAge < 32) {
        const fade = THREE.MathUtils.clamp(1 - postAge / 32, 0.12, 1);
        smokeRate = 14 * fade;
        smokeColor = 0x151517;
        smokeOpacity = 0.58 * fade;
        smokeStart = 0.9;
        smokeEnd = 5.2;
        smokeLife = 3.0;
      }

      if (smokeRate > 0) {
        acc.smoke += dt * smokeRate;
        while (acc.smoke >= 1) {
          acc.smoke -= 1;
          const jitterX = (Math.random() - 0.5) * 0.65;
          const jitterZ = (Math.random() - 0.5) * 0.65;
          this.spawnSmoke(
            this.tmpEnginePos.x + jitterX,
            this.tmpEnginePos.y + 0.12,
            this.tmpEnginePos.z + jitterZ,
            this.tmpVel.x * 0.28 + (Math.random() - 0.5) * 0.85,
            1.4 + Math.random() * 1.4,
            this.tmpVel.z * 0.28 + (Math.random() - 0.5) * 0.85,
            smokeStart,
            smokeEnd,
            smokeLife * (0.8 + Math.random() * 0.4),
            smokeOpacity,
            smokeColor,
            0.85
          );
        }
      }

      // --- Engine / Wreck Fire
      if (dmg.isBurning()) {
        const wreckFade = stage === 'wrecked' ? THREE.MathUtils.clamp(1 - postAge / 15, 0, 1) : 1;
        const fireRate = (stage === 'critical_fire' ? 28 : 22) * wreckFade;
        acc.fire += dt * fireRate;
        while (acc.fire >= 1) {
          acc.fire -= 1;
          const f = this.fires[this.fireCursor];
          this.fireCursor = (this.fireCursor + 1) % MAX_FIRE;
          f.active = true;
          f.isExplosion = false;
          f.age = 0;
          f.maxAge = 0.32 + Math.random() * 0.34;
          const spread = stage === 'wrecked' ? 1.15 : 0.62;
          const anchor = stage === 'wrecked' ? this.tmpPos : this.tmpEnginePos;
          f.sprite.position.set(
            anchor.x + (Math.random() - 0.5) * spread,
            anchor.y + 0.18 + Math.random() * 0.25,
            anchor.z + (Math.random() - 0.5) * spread
          );
          f.vel.set(
            this.tmpVel.x * 0.35 + (Math.random() - 0.5) * 0.7,
            1.9 + Math.random() * 2.1,
            this.tmpVel.z * 0.35 + (Math.random() - 0.5) * 0.7
          );
          f.startScale = (0.7 + Math.random() * 0.65) * (0.55 + 0.45 * wreckFade);
          f.endScale = (1.6 + Math.random() * 1.1) * (0.55 + 0.45 * wreckFade);
          f.peakOpacity = 0.9 * wreckFade;
          f.rotSpeed = (Math.random() - 0.5) * 2.8;
          f.sprite.material.rotation = Math.random() * Math.PI * 2;
          f.sprite.material.color.setRGB(2.2, 1.35 + Math.random() * 0.4, 0.45);
          f.sprite.visible = true;
        }

        // Rising embers
        acc.ember += dt * 11 * wreckFade;
        while (acc.ember >= 1) {
          acc.ember -= 1;
          const p = this.sparks[this.sparkCursor];
          this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
          p.active = true;
          p.isEmber = true;
          p.age = 0;
          p.maxAge = 0.8 + Math.random() * 1.2;
          p.gravity = -1.2; // buoyant embers drift up!
          p.baseScale = 0.11 + Math.random() * 0.12;
          p.sprite.position.set(
            this.tmpEnginePos.x + (Math.random() - 0.5) * 0.8,
            this.tmpEnginePos.y + 0.25,
            this.tmpEnginePos.z + (Math.random() - 0.5) * 0.8
          );
          p.vel.set(
            this.tmpVel.x * 0.2 + (Math.random() - 0.5) * 1.4,
            1.8 + Math.random() * 2.4,
            this.tmpVel.z * 0.2 + (Math.random() - 0.5) * 1.4
          );
          p.sprite.material.color.setRGB(2.8, 1.35, 0.25);
          p.sprite.visible = true;
        }

        // Dynamic flickering fire light candidate
        const flicker = 0.75 + 0.35 * Math.sin(performance.now() * 0.025 + distSq) + Math.random() * 0.2;
        lightCandidates.push({
          pos: this.tmpEnginePos.clone().add(new THREE.Vector3(0, 0.75, 0)),
          intensity: (stage === 'critical_fire' ? 14 : 18 * wreckFade) * flicker,
          distSq,
        });
      }
    }

    // 2. Explosion flash light bursts
    for (let i = this.explosionLightBursts.length - 1; i >= 0; i--) {
      const b = this.explosionLightBursts[i];
      b.age += dt;
      if (b.age >= b.maxAge) {
        this.explosionLightBursts.splice(i, 1);
        continue;
      }
      const k = 1 - b.age / b.maxAge;
      lightCandidates.push({
        pos: b.pos,
        intensity: 85 * k * k,
        distSq: b.pos.distanceToSquared(viewerPos) * 0.25, // prioritize explosions
      });
    }

    // Assign nearest/brightest fire lights to pooled PointLights
    lightCandidates.sort((a, b) => a.distSq - b.distSq);
    let nearestFireIntensity = 0;
    for (let i = 0; i < MAX_FIRE_LIGHTS; i++) {
      const light = this.fireLights[i];
      const cand = lightCandidates[i];
      if (cand && cand.intensity > 0.2) {
        light.position.copy(cand.pos);
        light.intensity = cand.intensity;
        if (i === 0) {
          const dist = Math.sqrt(cand.pos.distanceToSquared(viewerPos));
          nearestFireIntensity = THREE.MathUtils.clamp((1 - dist / 28) * Math.min(1, cand.intensity / 14), 0, 1);
        }
      } else {
        light.intensity = 0;
      }
    }

    // 3. Step smoke sprites
    for (const p of this.smokes) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const t = p.age / p.maxAge;
      const damp = Math.exp(-p.drag * dt);
      p.vel.x *= damp;
      p.vel.z *= damp;
      p.vel.y += p.riseAccel * dt;
      p.sprite.position.addScaledVector(p.vel, dt);
      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.pow(t, 0.72));
      p.sprite.scale.set(scale, scale, 1);
      p.sprite.material.rotation += p.rotSpeed * dt;
      const fadeIn = Math.min(1, t * 7);
      const fadeOut = Math.pow(1 - t, 1.35);
      p.sprite.material.opacity = p.baseOpacity * fadeIn * fadeOut;
    }

    // 4. Step fire sprites
    for (const f of this.fires) {
      if (!f.active) continue;
      f.age += dt;
      if (f.age >= f.maxAge) {
        f.active = false;
        f.sprite.visible = false;
        continue;
      }
      const t = f.age / f.maxAge;
      const damp = Math.exp(-(f.isExplosion ? 2.6 : 1.5) * dt);
      f.vel.x *= damp;
      f.vel.z *= damp;
      if (!f.isExplosion) f.vel.y += 1.4 * dt;
      f.sprite.position.addScaledVector(f.vel, dt);
      const scale = THREE.MathUtils.lerp(f.startScale, f.endScale, Math.pow(t, 0.65));
      f.sprite.scale.set(scale, scale * (f.isExplosion ? 1.0 : 1.25), 1);
      f.sprite.material.rotation += f.rotSpeed * dt;
      // Shift color from blazing yellow-white -> orange -> deep red as flame dies
      this.tmpColor.setRGB(
        THREE.MathUtils.lerp(2.5, 1.1, t),
        THREE.MathUtils.lerp(1.6, 0.22, t),
        THREE.MathUtils.lerp(0.65, 0.04, t)
      );
      f.sprite.material.color.copy(this.tmpColor);
      f.sprite.material.opacity = f.peakOpacity * Math.min(1, t * 9) * Math.pow(1 - t, 1.25);
    }

    // 5. Step sparks & embers
    for (const p of this.sparks) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const t = p.age / p.maxAge;
      p.vel.y -= p.gravity * dt;
      if (p.isEmber) {
        p.vel.x += (Math.random() - 0.5) * 2.2 * dt;
        p.vel.z += (Math.random() - 0.5) * 2.2 * dt;
      }
      p.sprite.position.addScaledVector(p.vel, dt);
      if (!p.isEmber && p.sprite.position.y < 0.08 && p.vel.y < 0) {
        p.sprite.position.y = 0.08;
        p.vel.y = -p.vel.y * 0.42;
        p.vel.x *= 0.72;
        p.vel.z *= 0.72;
      }
      const scale = p.baseScale * (1 - t * 0.65);
      p.sprite.scale.set(scale, scale, 1);
      p.sprite.material.opacity = Math.pow(1 - t, 1.1);
    }

    // 6. Step tumbling 3D debris chunks
    for (const d of this.debris) {
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.maxAge) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      d.vel.y -= 17.5 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.rotation.x += d.rotVel.x * dt;
      d.mesh.rotation.y += d.rotVel.y * dt;
      d.mesh.rotation.z += d.rotVel.z * dt;
      if (d.mesh.position.y < d.floorY && d.vel.y < 0) {
        d.mesh.position.y = d.floorY;
        d.vel.y = -d.vel.y * 0.35;
        d.vel.x *= 0.62;
        d.vel.z *= 0.62;
        d.rotVel.multiplyScalar(0.55);
      }
      if (d.age > d.maxAge * 0.75) {
        const shrink = Math.max(0.01, 1 - (d.age - d.maxAge * 0.75) / (d.maxAge * 0.25));
        d.mesh.scale.multiplyScalar(Math.pow(shrink, dt * 4));
      }
    }

    // 7. Step shockwaves & flash spheres
    for (const sw of this.shockwaves) {
      if (!sw.active) continue;
      sw.age += dt;
      if (sw.age >= sw.maxAge) {
        sw.active = false;
        sw.ring.visible = false;
        sw.flash.visible = false;
        continue;
      }
      const t = sw.age / sw.maxAge;
      const ringRadius = THREE.MathUtils.lerp(0.8, sw.maxRadius, 1 - Math.pow(1 - t, 3));
      sw.ring.scale.setScalar(ringRadius);
      (sw.ring.material as THREE.MeshBasicMaterial).opacity = Math.pow(1 - t, 1.6) * 0.9;

      // Blinding flash expands & vanishes in first 0.24s
      const ft = Math.min(1, sw.age / 0.24);
      if (ft < 1) {
        sw.flash.visible = true;
        sw.flash.scale.setScalar(THREE.MathUtils.lerp(0.9, 4.8, ft));
        (sw.flash.material as THREE.MeshBasicMaterial).opacity = Math.pow(1 - ft, 2) * 0.95;
      } else {
        sw.flash.visible = false;
      }
    }

    return { nearestFireIntensity };
  }

  private spawnSmoke(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    startScale: number,
    endScale: number,
    maxAge: number,
    baseOpacity: number,
    colorHex: number,
    riseAccel: number
  ): void {
    const p = this.smokes[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;
    p.active = true;
    p.age = 0;
    p.maxAge = maxAge;
    p.vel.set(vx, vy, vz);
    p.startScale = startScale;
    p.endScale = endScale;
    p.baseOpacity = baseOpacity;
    p.rotSpeed = (Math.random() - 0.5) * 1.1;
    p.drag = 1.25;
    p.riseAccel = riseAccel;
    p.sprite.position.set(x, y, z);
    p.sprite.material.color.setHex(colorHex);
    p.sprite.material.rotation = Math.random() * Math.PI * 2;
    p.sprite.material.opacity = 0;
    p.sprite.scale.set(startScale, startScale, 1);
    p.sprite.visible = true;
  }

  public dispose(): void {
    for (const p of this.smokes) p.sprite.material.dispose();
    for (const f of this.fires) f.sprite.material.dispose();
    for (const s of this.sparks) s.sprite.material.dispose();
    if (this.debris.length > 0) {
      this.debris[0].mesh.geometry.dispose();
      (this.debris[0].mesh.material as THREE.Material).dispose();
    }
    for (const sw of this.shockwaves) {
      sw.ring.geometry.dispose();
      (sw.ring.material as THREE.Material).dispose();
      sw.flash.geometry.dispose();
      (sw.flash.material as THREE.Material).dispose();
    }
    this.smokeTex.dispose();
    this.fireTex.dispose();
    this.sparkTex.dispose();
    this.shockwaveTex.dispose();
  }
}
