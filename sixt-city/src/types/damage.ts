export type DamageZone =
  | 'frontLeft'
  | 'frontRight'
  | 'rearLeft'
  | 'rearRight'
  | 'leftSide'
  | 'rightSide'
  | 'roof'
  | 'engine';

export type DamageStage =
  | 'pristine'
  | 'scratched'
  | 'damaged'
  | 'smoking'
  | 'critical_fire'
  | 'wrecked';

export type DrivingRiskLevel = 'low' | 'moderate' | 'elevated' | 'high' | 'extreme';

export type ProtectionTierId = 'basic' | 'smart' | 'all_inclusive';

export type DrivingTelemetryEventType =
  | 'crash'
  | 'explosion'
  | 'drift'
  | 'speeding'
  | 'hard_brake'
  | 'harsh_accel'
  | 'off_road'
  | 'flip'
  | 'water_rescue'
  | 'repair';

export interface VehicleConditionSnapshot {
  vehicleId: string;
  displayName: string;
  /** 0..100 overall vehicle integrity percentage tracked continuously in the background */
  conditionPercent: number;
  stage: DamageStage;
  /** 0..100 localized damage percentage per vehicle zone */
  zones: Record<DamageZone, number>;
  crashCount: number;
  isSmoking: boolean;
  isBurning: boolean;
  isWrecked: boolean;
  estimatedRepairCostEur: number;
  lastImpactAt: number | null;
}

export interface DrivingTelemetryEvent {
  id: string;
  timestamp: number;
  type: DrivingTelemetryEventType;
  vehicleId: string | null;
  severity: number; // 0..1
  speedKmh: number;
  impactForce?: number;
  street?: string;
  detail?: string;
}

export interface DrivingStyleMetrics {
  distanceKm: number;
  drivingSeconds: number;
  topSpeedKmh: number;
  avgSpeedKmh: number;
  speedingSeconds: number;
  extremeSpeedSeconds: number;
  driftCount: number;
  driftSeconds: number;
  hardBrakeCount: number;
  harshAccelCount: number;
  offRoadSeconds: number;
  flipCount: number;
  waterRescueCount: number;
  crashCount: number;
  minorCrashCount: number;
  majorCrashCount: number;
  explosionsCount: number;
  totalImpactForce: number;
  maxImpactForce: number;
  totalEstimatedDamageEur: number;
}

export interface DrivingStyleSnapshot {
  sessionId: string;
  /** 0..100 driving safety & smoothness score (100 = flawless) */
  score: number;
  /** 0..100 computed insurance risk index (0 = minimal risk, 100 = extreme risk) */
  riskScore: number;
  riskLevel: DrivingRiskLevel;
  styleLabel: string;
  recommendedProtectionTier: ProtectionTierId;
  recommendedProtectionName: string;
  metrics: DrivingStyleMetrics;
  recentEvents: DrivingTelemetryEvent[];
  updatedAt: number;
}

export interface ProtectionTierOption {
  tierId: ProtectionTierId;
  name: string;
  stars: number;
  deductibleEur: number;
  estimatedDailyAddonEur: number;
  recommended: boolean;
  summary: string;
}

export interface ProtectionRecommendationResponse {
  sessionId: string;
  vehicleId: string | null;
  evaluatedAt: number;
  drivingStyleScore: number;
  riskScore: number;
  riskLevel: DrivingRiskLevel;
  styleLabel: string;
  vehicleConditionPercent: number | null;
  estimatedDamageExposureEur: number;
  recommendedTier: ProtectionTierId;
  recommendedPackageName: string;
  suggestedDeductibleEur: number;
  confidence: number;
  reasons: string[];
  tiers: ProtectionTierOption[];
  featureStatus: {
    mode: 'future_ready';
    autoApplyInBooking: false;
    note: string;
  };
}
