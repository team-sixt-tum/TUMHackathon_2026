import * as THREE from 'three';
import { VehicleController } from './VehicleController';

const SKID_SEGMENTS = 1400;
const SMOKE_PUFFS = 64;
const REAR_WHEELS = [2, 3] as const;

interface SmokePuff {
  sprite: THREE.Sprite;
  life: number;
  max: number;
  vel: THREE.Vector3;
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

  private readonly contact = new THREE.Vector3();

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
      this.smoke.push({ sprite, life: 0, max: 1, vel: new THREE.Vector3() });
    }
  }

  public update(dt: number, vehicle: VehicleController | null): void {
    const slip = vehicle ? vehicle.getTireSlip() : 0;
    const speed = vehicle ? vehicle.getSpeedMs() : 0;
    const slipping = vehicle !== null && slip > 0.25 && speed > 1.2;
    const halfWidth = vehicle ? vehicle.config.physics.wheelWidth * 0.55 : 0.1;

    // --- skid marks
    let marksChanged = false;
    REAR_WHEELS.forEach((wheel, k) => {
      const grounded = vehicle !== null && vehicle.getWheelContactPoint(wheel, this.contact);
      if (!slipping || !grounded) {
        this.lastMark[k] = null;
        return;
      }
      const last = this.lastMark[k];
      if (!last) {
        this.lastMark[k] = this.contact.clone();
        return;
      }
      if (last.distanceToSquared(this.contact) < 0.09) return;
      const p = this.contact;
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
    });
    if (marksChanged) {
      (this.skidMesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // --- smoke
    if (slipping && vehicle) {
      this.smokeAccumulator += dt * 26 * THREE.MathUtils.clamp(slip, 0.3, 1.2);
    }
    while (this.smokeAccumulator > 1 && vehicle) {
      this.smokeAccumulator -= 1;
      const wheel = REAR_WHEELS[Math.floor(Math.random() * REAR_WHEELS.length)];
      if (!vehicle.getWheelContactPoint(wheel, this.contact)) continue;
      const puff = this.smoke[this.smokeIndex];
      this.smokeIndex = (this.smokeIndex + 1) % this.smoke.length;
      const vel = vehicle.getLinearVelocity(puff.vel);
      puff.sprite.position.copy(this.contact).setY(this.contact.y + 0.25);
      puff.life = puff.max = 0.9 + Math.random() * 0.7;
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
      const scale = 0.7 + t * 3.2;
      puff.sprite.scale.set(scale, scale, 1);
      puff.sprite.material.opacity = 0.34 * (1 - t) * Math.min(1, t * 8);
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
