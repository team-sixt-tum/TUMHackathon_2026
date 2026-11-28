import * as THREE from 'three';
import { VehicleController } from './VehicleController';

const SKID_SEGMENTS = 1400;
const SMOKE_PUFFS = 128;
const REAR_WHEELS = [2, 3] as const;

interface SmokePuff {
  sprite: THREE.Sprite;
  life: number;
  max: number;
  vel: THREE.Vector3;
  /** size / opacity multiplier (staged burnouts lay thicker smoke) */
  boost: number;
}

/** Rear-tyre state for one frame, from the physics car or from a scripted scene */
export interface TireFxSource {
  slip: number;
  speed: number;
  /** half the tyre tread width */
  halfWidth: number;
  velocity: THREE.Vector3;
  /** ground contact of the rear-left / rear-right tyre, null while airborne */
  contacts: [THREE.Vector3 | null, THREE.Vector3 | null];
  /** > 1 for thicker, longer-lived smoke */
  smokeBoost?: number;
}

/**
 * Skid marks (ring buffer of ground quads) and tyre smoke for the driven car.
 * Fed every frame from the vehicle's rear wheel contact points and slip telemetry.
 */
export class TireEffects {
  public readonly group = new THREE.Group();

  private readonly skidPositions = new Float32Array(SKID_SEGMENTS * 18);
  private readonly skidMesh: THREE.Mesh;
  private skidIndex = 0;
  private skidTotal = 0;
  private readonly lastMark: Array<THREE.Vector3 | null> = [null, null];

  private readonly smoke: SmokePuff[] = [];
  private readonly smokeTexture: THREE.CanvasTexture;
  private smokeIndex = 0;
  private smokeAccumulator = 0;

  constructor() {
    this.group.name = 'TireEffects';

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.skidPositions, 3));
    this.skidMesh = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: 0x0b0b0d,
        transparent: true,
        opacity: 0.72,
        // quad winding depends on travel direction, so render both faces
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;
    this.group.add(this.skidMesh);

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    this.smokeTexture = new THREE.CanvasTexture(canvas);

    for (let i = 0; i < SMOKE_PUFFS; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.smokeTexture,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          color: 0xf0e4e0,
        })
      );
      sprite.visible = false;
      sprite.renderOrder = 8;
      this.group.add(sprite);
      this.smoke.push({ sprite, life: 0, max: 1, vel: new THREE.Vector3(), boost: 1 });
    }
  }

  private readonly srcContacts = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly srcVelocity = new THREE.Vector3();
  private readonly src: TireFxSource = {
    slip: 0,
    speed: 0,
    halfWidth: 0.1,
    velocity: this.srcVelocity,
    contacts: [null, null],
  };

  public update(dt: number, vehicle: VehicleController | null): void {
    if (!vehicle) {
      this.updateFromSource(dt, null);
      return;
    }
    const src = this.src;
    src.slip = vehicle.getTireSlip();
    src.speed = vehicle.getSpeedMs();
    src.halfWidth = vehicle.config.physics.wheelWidth * 0.55;
    vehicle.getLinearVelocity(this.srcVelocity);
    REAR_WHEELS.forEach((wheel, k) => {
      src.contacts[k] = vehicle.getWheelContactPoint(wheel, this.srcContacts[k]) ? this.srcContacts[k] : null;
    });
    this.updateFromSource(dt, src);
  }

  /** Same effects, driven by explicit tyre state (cutscenes move the car without physics) */
  public updateFromSource(dt: number, src: TireFxSource | null): void {
    const slip = src ? src.slip : 0;
    const slipping = src !== null && slip > 0.25 && src.speed > 1.2;
    const halfWidth = src ? src.halfWidth : 0.1;
    const boost = src?.smokeBoost ?? 1;

    // --- skid marks
    let marksChanged = false;
    for (let k = 0; k < 2; k++) {
      const p = src ? src.contacts[k] : null;
      if (!slipping || !p) {
        this.lastMark[k] = null;
        continue;
      }
      const last = this.lastMark[k];
      if (!last) {
        this.lastMark[k] = p.clone();
        continue;
      }
      if (last.distanceToSquared(p) < 0.09) continue;
      const dx = p.x - last.x;
      const dz = p.z - last.z;
      const l = Math.hypot(dx, dz) || 1;
      const nx = (-dz / l) * halfWidth;
      const nz = (dx / l) * halfWidth;
      const y0 = last.y + 0.02;
      const y1 = p.y + 0.02;
      const quad = [
        last.x + nx, y0, last.z + nz,
        last.x - nx, y0, last.z - nz,
        p.x + nx, y1, p.z + nz,
        last.x - nx, y0, last.z - nz,
        p.x - nx, y1, p.z - nz,
        p.x + nx, y1, p.z + nz,
      ];
      this.skidPositions.set(quad, this.skidIndex * 18);
      this.skidIndex = (this.skidIndex + 1) % SKID_SEGMENTS;
      this.skidTotal++;
      last.copy(p);
      marksChanged = true;
    }
    if (marksChanged) {
      (this.skidMesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // --- smoke
    if (slipping && src) {
      this.smokeAccumulator += dt * 26 * THREE.MathUtils.clamp(slip, 0.3, 1.2) * boost;
    }
    while (this.smokeAccumulator > 1 && src) {
      this.smokeAccumulator -= 1;
      const contact = src.contacts[Math.floor(Math.random() * 2)];
      if (!contact) continue;
      const puff = this.smoke[this.smokeIndex];
      this.smokeIndex = (this.smokeIndex + 1) % this.smoke.length;
      const vel = puff.vel.copy(src.velocity);
      puff.sprite.position.copy(contact).setY(contact.y + 0.25);
      puff.life = puff.max = (0.9 + Math.random() * 0.7) * (1 + (boost - 1) * 0.6);
      puff.boost = boost;
      vel.multiplyScalar(0.25);
      vel.x += Math.random() - 0.5;
      vel.z += Math.random() - 0.5;
      vel.y = 0.7 + Math.random() * 0.8;
      puff.sprite.visible = true;
      puff.sprite.material.rotation = Math.random() * Math.PI * 2;
    }
    if (!slipping) this.smokeAccumulator = 0;

    for (const puff of this.smoke) {
      if (puff.life <= 0) continue;
      puff.life -= dt;
      if (puff.life <= 0) {
        puff.sprite.visible = false;
        continue;
      }
      const t = 1 - puff.life / puff.max;
      puff.sprite.position.addScaledVector(puff.vel, dt);
      const drag = 1 - 1.5 * dt;
      puff.vel.x *= drag;
      puff.vel.z *= drag;
      const grow = 1 + (puff.boost - 1) * 0.5;
      const scale = (0.7 + t * 3.2) * grow;
      puff.sprite.scale.set(scale, scale, 1);
      puff.sprite.material.opacity = Math.min(0.5, 0.34 * grow) * (1 - t) * Math.min(1, t * 8);
    }
  }

  /** Number of skid-mark segments laid so far (debug / tests) */
  public getSkidSegmentCount(): number {
    return this.skidTotal;
  }

  /** First vertices of the most recent skid segment (debug / tests) */
  public getLastSkidSample(): number[] {
    const i = ((this.skidIndex - 1 + SKID_SEGMENTS) % SKID_SEGMENTS) * 18;
    return Array.from(this.skidPositions.slice(i, i + 9));
  }

  public dispose(): void {
    this.skidMesh.geometry.dispose();
    (this.skidMesh.material as THREE.Material).dispose();
    for (const puff of this.smoke) puff.sprite.material.dispose();
    this.smokeTexture.dispose();
  }
}
