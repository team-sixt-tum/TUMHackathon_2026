import {
  DrivingRiskLevel,
  DrivingStyleMetrics,
  DrivingStyleSnapshot,
  DrivingTelemetryEvent,
  DrivingTelemetryEventType,
  ProtectionTierId,
} from '../types/damage';
import { VehicleController } from '../vehicles/VehicleController';

const MAX_RECENT_EVENTS = 40;
const CITY_SPEED_LIMIT_KMH = 75;
const EXTREME_SPEED_KMH = 120;

export interface ProtectionTierSummary {
  tierId: ProtectionTierId;
  name: string;
}

export function classifyRiskLevel(riskScore: number): DrivingRiskLevel {
  if (riskScore < 20) return 'low';
  if (riskScore < 40) return 'moderate';
  if (riskScore < 62) return 'elevated';
  if (riskScore < 82) return 'high';
  return 'extreme';
}

export function classifyStyleLabel(score: number, metrics: DrivingStyleMetrics): string {
  if (metrics.explosionsCount > 0 || score < 24) return 'GTA Menace';
  if (score < 46) return 'Adrenaline Junkie';
  if (score < 68) return 'Spirited Driver';
  if (score < 86) return 'Confident Driver';
  return 'Smooth Cruiser';
}

export function recommendProtectionForRisk(riskScore: number, metrics: DrivingStyleMetrics): ProtectionTierSummary {
  if (riskScore >= 58 || metrics.majorCrashCount >= 1 || metrics.explosionsCount >= 1) {
    return { tierId: 'all_inclusive', name: 'All-Inclusive Protection' };
  }
  if (riskScore >= 24 || metrics.crashCount >= 1 || metrics.driftCount >= 3 || metrics.speedingSeconds >= 12) {
    return { tierId: 'smart', name: 'Smart Protection' };
  }
  return { tierId: 'basic', name: 'Basic Protection' };
}

/**
 * Continuously tracks the player's driving style across all vehicles in a session:
 * speed discipline, drifting, harsh braking/launches, off-road excursions, collisions,
 * and explosions. Produces live scores and future-ready SIXT protection risk signals.
 */
export class DrivingStyleTracker {
  public readonly sessionId: string;

  private score = 96;
  private readonly metrics: DrivingStyleMetrics = {
    distanceKm: 0,
    drivingSeconds: 0,
    topSpeedKmh: 0,
    avgSpeedKmh: 0,
    speedingSeconds: 0,
    extremeSpeedSeconds: 0,
    driftCount: 0,
    driftSeconds: 0,
    hardBrakeCount: 0,
    harshAccelCount: 0,
    offRoadSeconds: 0,
    flipCount: 0,
    waterRescueCount: 0,
    crashCount: 0,
    minorCrashCount: 0,
    majorCrashCount: 0,
    explosionsCount: 0,
    totalImpactForce: 0,
    maxImpactForce: 0,
    totalEstimatedDamageEur: 0,
  };

  private readonly recentEvents: DrivingTelemetryEvent[] = [];
  private readonly pendingOutbox: DrivingTelemetryEvent[] = [];
  private eventSeq = 0;

  // Cooldown / edge-detection trackers so continuous maneuvers count once cleanly
  private wasDrifting = false;
  private hardBrakeCooldown = 0;
  private harshAccelCooldown = 0;
  private speedingEventCooldown = 0;
  private offRoadEventCooldown = 0;
  private speedSampleAccum = 0;
  private speedSampleTime = 0;
  private cleanDrivingStreakSec = 0;
  private pastRepairedDamageEur = 0;
  private updatedAt = Date.now();

  constructor(sessionId?: string) {
    this.sessionId =
      sessionId ?? `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  /** Called every frame while driving an active vehicle */
  public update(
    dt: number,
    vehicle: VehicleController | null,
    context: { isOnRoad: boolean; street: string }
  ): void {
    if (!vehicle) {
      this.wasDrifting = false;
      return;
    }

    if (this.hardBrakeCooldown > 0) this.hardBrakeCooldown -= dt;
    if (this.harshAccelCooldown > 0) this.harshAccelCooldown -= dt;
    if (this.speedingEventCooldown > 0) this.speedingEventCooldown -= dt;
    if (this.offRoadEventCooldown > 0) this.offRoadEventCooldown -= dt;

    const telemetry = vehicle.getTelemetry();
    const speedKmh = telemetry.speedKmh;
    const speedMs = vehicle.getSpeedMs();
    const accel = vehicle.getSmoothedAcceleration();
    const vehicleId = vehicle.config.id;

    if (speedMs > 0.6) {
      this.metrics.drivingSeconds += dt;
      this.metrics.distanceKm += (speedMs * dt) / 1000;
      this.speedSampleAccum += speedKmh * dt;
      this.speedSampleTime += dt;
      this.metrics.avgSpeedKmh = this.speedSampleTime > 0 ? this.speedSampleAccum / this.speedSampleTime : 0;
      if (speedKmh > this.metrics.topSpeedKmh) {
        this.metrics.topSpeedKmh = speedKmh;
      }
    }

    let isRiskyFrame = false;

    // 1. Speeding & extreme speed
    if (speedKmh > CITY_SPEED_LIMIT_KMH) {
      isRiskyFrame = true;
      this.metrics.speedingSeconds += dt;
      this.adjustScore(-0.55 * dt);
      if (speedKmh > EXTREME_SPEED_KMH) {
        this.metrics.extremeSpeedSeconds += dt;
        this.adjustScore(-1.25 * dt);
        if (this.speedingEventCooldown <= 0) {
          this.speedingEventCooldown = 6;
          this.pushEvent('speeding', vehicleId, Math.min(1, (speedKmh - 90) / 80), speedKmh, {
            street: context.street,
            detail: `Extreme speed ${speedKmh} km/h`,
          });
        }
      }
    }

    // 2. Drifting
    if (telemetry.isDrifting) {
      isRiskyFrame = true;
      this.metrics.driftSeconds += dt;
      this.adjustScore(-0.85 * dt);
      if (!this.wasDrifting) {
        this.metrics.driftCount++;
        this.pushEvent('drift', vehicleId, Math.min(1, speedKmh / 110), speedKmh, {
          street: context.street,
          detail: `Power slide at ${speedKmh} km/h`,
        });
      }
      this.wasDrifting = true;
    } else {
      this.wasDrifting = false;
    }

    // 3. Hard braking
    if (accel.long < -11.5 && speedKmh > 28 && this.hardBrakeCooldown <= 0) {
      isRiskyFrame = true;
      this.hardBrakeCooldown = 2.8;
      this.metrics.hardBrakeCount++;
      this.adjustScore(-1.6);
      this.pushEvent('hard_brake', vehicleId, Math.min(1, Math.abs(accel.long) / 22), speedKmh, {
        street: context.street,
        detail: `Emergency braking (${Math.round(accel.long)} m/s²)`,
      });
    }

    // 4. Harsh launch / wheelspin burnout
    if (vehicle.getTireSlip() > 0.65 && speedKmh < 38 && vehicle.getThrottle() > 0.8 && this.harshAccelCooldown <= 0) {
      isRiskyFrame = true;
      this.harshAccelCooldown = 3.5;
      this.metrics.harshAccelCount++;
      this.adjustScore(-1.2);
      this.pushEvent('harsh_accel', vehicleId, vehicle.getTireSlip(), speedKmh, {
        street: context.street,
        detail: 'High-slip burnout launch',
      });
    }

    // 5. Off-road driving
    if (!context.isOnRoad && speedKmh > 18) {
      isRiskyFrame = true;
      this.metrics.offRoadSeconds += dt;
      this.adjustScore(-0.45 * dt);
      if (this.offRoadEventCooldown <= 0) {
        this.offRoadEventCooldown = 7;
        this.pushEvent('off_road', vehicleId, Math.min(1, speedKmh / 90), speedKmh, {
          street: context.street,
          detail: `Off-road driving at ${speedKmh} km/h`,
        });
      }
    }

    // Clean, controlled city cruising gently recovers driving style score (capped at 100)
    if (!isRiskyFrame && speedKmh > 10 && speedKmh <= CITY_SPEED_LIMIT_KMH && !vehicle.damage.isWrecked()) {
      this.cleanDrivingStreakSec += dt;
      if (this.cleanDrivingStreakSec > 3.5) {
        this.adjustScore(0.35 * dt);
      }
    } else if (isRiskyFrame) {
      this.cleanDrivingStreakSec = 0;
    }

    this.updatedAt = Date.now();
  }

  public recordCrash(opts: {
    vehicleId: string;
    impactForce: number;
    appliedDamage: number;
    severity: number;
    speedKmh: number;
    zone: string;
    street: string;
  }): void {
    this.metrics.crashCount++;
    this.metrics.totalImpactForce += opts.impactForce;
    if (opts.impactForce > this.metrics.maxImpactForce) {
      this.metrics.maxImpactForce = opts.impactForce;
    }

    const isMajor = opts.severity >= 0.42 || opts.appliedDamage >= 22;
    if (isMajor) this.metrics.majorCrashCount++;
    else this.metrics.minorCrashCount++;

    const penalty = isMajor ? 8 + opts.severity * 14 : 3.5 + opts.severity * 6;
    this.adjustScore(-penalty);
    this.cleanDrivingStreakSec = 0;

    this.pushEvent('crash', opts.vehicleId, opts.severity, opts.speedKmh, {
      impactForce: Math.round(opts.impactForce * 10) / 10,
      street: opts.street,
      detail: `${isMajor ? 'Major' : 'Minor'} ${opts.zone} collision (-${Math.round(opts.appliedDamage)}% condition)`,
    });
  }

  public recordExplosion(opts: { vehicleId: string; speedKmh: number; street: string }): void {
    this.metrics.explosionsCount++;
    this.adjustScore(-26);
    this.cleanDrivingStreakSec = 0;
    this.pushEvent('explosion', opts.vehicleId, 1.0, opts.speedKmh, {
      street: opts.street,
      detail: 'Catastrophic vehicle explosion (total loss)',
    });
  }

  public recordFlip(vehicleId: string, street: string): void {
    this.metrics.flipCount++;
    this.adjustScore(-9);
    this.pushEvent('flip', vehicleId, 0.85, 0, {
      street,
      detail: 'Vehicle rollover / roof flip',
    });
  }

  public recordWaterRescue(vehicleId: string, street: string): void {
    this.metrics.waterRescueCount++;
    this.adjustScore(-14);
    this.pushEvent('water_rescue', vehicleId, 0.9, 0, {
      street,
      detail: 'Water immersion roadside rescue',
    });
  }

  public recordRepair(vehicleId: string, street: string, repairedCostEur = 0): void {
    if (repairedCostEur > 0) {
      this.pastRepairedDamageEur += Math.round(repairedCostEur);
    }
    this.pushEvent('repair', vehicleId, 0, 0, {
      street,
      detail: 'SIXT Roadside Assistance repair / vehicle replacement',
    });
  }

  public syncFleetEstimatedDamage(totalRepairCostEur: number): void {
    this.metrics.totalEstimatedDamageEur = Math.round(this.pastRepairedDamageEur + totalRepairCostEur);
  }

  public drainPendingEvents(): DrivingTelemetryEvent[] {
    if (this.pendingOutbox.length === 0) return [];
    return this.pendingOutbox.splice(0, this.pendingOutbox.length);
  }

  public getSnapshot(): DrivingStyleSnapshot {
    const score = Math.round(this.score);
    const riskScore = Math.max(0, Math.min(100, 100 - score));
    const riskLevel = classifyRiskLevel(riskScore);
    const styleLabel = classifyStyleLabel(score, this.metrics);
    const rec = recommendProtectionForRisk(riskScore, this.metrics);

    return {
      sessionId: this.sessionId,
      score,
      riskScore,
      riskLevel,
      styleLabel,
      recommendedProtectionTier: rec.tierId,
      recommendedProtectionName: rec.name,
      metrics: {
        ...this.metrics,
        distanceKm: Math.round(this.metrics.distanceKm * 1000) / 1000,
        drivingSeconds: Math.round(this.metrics.drivingSeconds * 10) / 10,
        topSpeedKmh: Math.round(this.metrics.topSpeedKmh),
        avgSpeedKmh: Math.round(this.metrics.avgSpeedKmh),
        speedingSeconds: Math.round(this.metrics.speedingSeconds * 10) / 10,
        extremeSpeedSeconds: Math.round(this.metrics.extremeSpeedSeconds * 10) / 10,
        driftSeconds: Math.round(this.metrics.driftSeconds * 10) / 10,
        offRoadSeconds: Math.round(this.metrics.offRoadSeconds * 10) / 10,
        totalImpactForce: Math.round(this.metrics.totalImpactForce * 10) / 10,
        maxImpactForce: Math.round(this.metrics.maxImpactForce * 10) / 10,
      },
      recentEvents: this.recentEvents.slice(0, 12),
      updatedAt: this.updatedAt,
    };
  }

  private adjustScore(delta: number): void {
    this.score = Math.max(0, Math.min(100, this.score + delta));
    this.updatedAt = Date.now();
  }

  private pushEvent(
    type: DrivingTelemetryEventType,
    vehicleId: string | null,
    severity: number,
    speedKmh: number,
    extra: { impactForce?: number; street?: string; detail?: string }
  ): void {
    const ev: DrivingTelemetryEvent = {
      id: `evt-${++this.eventSeq}`,
      timestamp: Date.now(),
      type,
      vehicleId,
      severity: Math.round(Math.max(0, Math.min(1, severity)) * 100) / 100,
      speedKmh: Math.round(speedKmh),
      ...extra,
    };
    this.recentEvents.unshift(ev);
    if (this.recentEvents.length > MAX_RECENT_EVENTS) {
      this.recentEvents.length = MAX_RECENT_EVENTS;
    }
    this.pendingOutbox.push(ev);
    if (this.pendingOutbox.length > 80) {
      this.pendingOutbox.splice(0, this.pendingOutbox.length - 80);
    }
    this.updatedAt = ev.timestamp;
  }
}
