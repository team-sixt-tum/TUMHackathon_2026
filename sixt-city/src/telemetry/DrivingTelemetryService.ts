import {
  DrivingStyleSnapshot,
  DrivingTelemetryEvent,
  ProtectionRecommendationResponse,
  VehicleConditionSnapshot,
} from '../types/damage';

const TELEMETRY_BASE = '/api/telemetry';
const PROTECTION_BASE = '/api/protection';

/**
 * Lightweight background client syncing driving style telemetry and per-vehicle
 * condition percentages (0..100%) to the future-ready protection backend endpoints.
 * Never throws into the game loop when offline.
 */
export class DrivingTelemetryService {
  private readonly sessionId: string;
  private initialized = false;
  private syncInFlight = false;

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  public async initSession(mapId: string, vehicles: VehicleConditionSnapshot[]): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    try {
      await fetch(`${TELEMETRY_BASE}/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: this.sessionId,
          mapId,
          startedAt: Date.now(),
          vehicles,
        }),
      });
    } catch {
      // Offline / static host: keep running purely client-side without interrupting gameplay
    }
  }

  public async syncTelemetry(
    drivingStyle: DrivingStyleSnapshot,
    events: DrivingTelemetryEvent[],
    vehicles: VehicleConditionSnapshot[],
    force = false
  ): Promise<void> {
    if (this.syncInFlight && !force) return;
    this.syncInFlight = true;
    try {
      await Promise.all([
        fetch(`${TELEMETRY_BASE}/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: this.sessionId,
            drivingStyle,
            events,
          }),
          keepalive: true,
        }),
        fetch(`${TELEMETRY_BASE}/vehicle-state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: this.sessionId,
            vehicles,
          }),
          keepalive: true,
        }),
      ]);
    } catch {
      // Silent fail-safe so background sync never disrupts 3D driving
    } finally {
      this.syncInFlight = false;
    }
  }

  /**
   * Future-ready endpoint call: fetch a tailored SIXT protection recommendation
   * derived from the user's tracked driving style and vehicle condition percentage.
   */
  public async fetchProtectionRecommendation(
    vehicleId?: string
  ): Promise<ProtectionRecommendationResponse | null> {
    try {
      const qs = new URLSearchParams({ sessionId: this.sessionId });
      if (vehicleId) qs.set('vehicleId', vehicleId);
      const res = await fetch(`${PROTECTION_BASE}/recommendation?${qs.toString()}`);
      if (!res.ok) return null;
      return (await res.json()) as ProtectionRecommendationResponse;
    } catch {
      return null;
    }
  }

  /**
   * Future-ready endpoint call: evaluate protection tier & risk quote for any
   * driving style profile + vehicle condition payload.
   */
  public async evaluateProtection(payload: {
    drivingStyle: DrivingStyleSnapshot;
    vehicle?: VehicleConditionSnapshot | null;
    dailyPriceEur?: number;
  }): Promise<ProtectionRecommendationResponse | null> {
    try {
      const res = await fetch(`${PROTECTION_BASE}/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: this.sessionId,
          ...payload,
        }),
      });
      if (!res.ok) return null;
      return (await res.json()) as ProtectionRecommendationResponse;
    } catch {
      return null;
    }
  }
}
