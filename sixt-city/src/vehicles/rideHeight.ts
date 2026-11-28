import { VehicleConfig } from '../types/game';

const GRAVITY = 9.81;

/**
 * Suspension length of a car standing still on level ground. The raycast vehicle's spring force
 * is stiffness * compression * chassis mass per wheel, so the sag under the car's own weight is
 * g / (4 * stiffness) whatever the car weighs.
 */
export function staticSuspensionLength(config: VehicleConfig): number {
  const p = config.physics;
  const sag = GRAVITY / (4 * Math.max(1, p.suspensionStiffness));
  return Math.max(p.suspensionRestLength - p.maxSuspensionTravel, p.suspensionRestLength - sag);
}

/** Bottom of the tyres in chassis space while the car stands still: where the road is */
export function restingWheelBottomY(config: VehicleConfig): number {
  return config.wheelPositions[0][1] - staticSuspensionLength(config) - config.physics.wheelRadius;
}

/** Height of the chassis origin above the road while the car stands still */
export function restingRideHeight(config: VehicleConfig): number {
  return -restingWheelBottomY(config);
}
