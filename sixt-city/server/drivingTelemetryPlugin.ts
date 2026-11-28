import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

interface DamageZonesPayload {
  frontLeft: number;
  frontRight: number;
  rearLeft: number;
  rearRight: number;
  leftSide: number;
  rightSide: number;
  roof: number;
  engine: number;
}

interface VehicleConditionRecord {
  vehicleId: string;
  displayName: string;
  conditionPercent: number;
  stage: string;
  zones: DamageZonesPayload;
  crashCount: number;
  isSmoking: boolean;
  isBurning: boolean;
  isWrecked: boolean;
  estimatedRepairCostEur: number;
  lastImpactAt: number | null;
  updatedAt: number;
}

interface DrivingTelemetryEventRecord {
  id: string;
  timestamp: number;
  type: string;
  vehicleId: string | null;
  severity: number;
  speedKmh: number;
  impactForce?: number;
  street?: string;
  detail?: string;
}

interface DrivingStyleMetricsRecord {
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

interface DrivingStyleRecord {
  sessionId: string;
  score: number;
  riskScore: number;
  riskLevel: 'low' | 'moderate' | 'elevated' | 'high' | 'extreme';
  styleLabel: string;
  recommendedProtectionTier: 'basic' | 'smart' | 'all_inclusive';
  recommendedProtectionName: string;
  metrics: DrivingStyleMetricsRecord;
  recentEvents: DrivingTelemetryEventRecord[];
  updatedAt: number;
}

interface TelemetrySessionRecord {
  sessionId: string;
  mapId: string;
  startedAt: number;
  updatedAt: number;
  drivingStyle: DrivingStyleRecord;
  events: DrivingTelemetryEventRecord[];
}

function createDefaultMetrics(): DrivingStyleMetricsRecord {
  return {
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
}

function createDefaultDrivingStyle(sessionId: string): DrivingStyleRecord {
  return {
    sessionId,
    score: 96,
    riskScore: 4,
    riskLevel: 'low',
    styleLabel: 'Smooth Cruiser',
    recommendedProtectionTier: 'basic',
    recommendedProtectionName: 'Basic Protection',
    metrics: createDefaultMetrics(),
    recentEvents: [],
    updatedAt: Date.now(),
  };
}

function computeProtectionRecommendation(
  sessionId: string,
  style: DrivingStyleRecord,
  vehicle: VehicleConditionRecord | null,
  dailyPriceEur = 120
) {
  const m = style.metrics ?? createDefaultMetrics();
  const score = Math.max(0, Math.min(100, Math.round(style.score ?? 96)));
  const riskScore = Math.max(0, Math.min(100, Math.round(style.riskScore ?? 100 - score)));
  const condPct = vehicle ? Math.max(0, Math.min(100, vehicle.conditionPercent)) : null;

  // Combine behavioral risk with observed vehicle wear/damage
  const conditionRiskBoost = condPct !== null ? Math.round((100 - condPct) * 0.35) : 0;
  const effectiveRisk = Math.min(100, riskScore + conditionRiskBoost);

  let recommendedTier: 'basic' | 'smart' | 'all_inclusive' = 'basic';
  let recommendedPackageName = 'Basic Protection';
  let suggestedDeductibleEur = 950;

  if (
    effectiveRisk >= 56 ||
    m.majorCrashCount >= 1 ||
    m.explosionsCount >= 1 ||
    (condPct !== null && condPct < 45)
  ) {
    recommendedTier = 'all_inclusive';
    recommendedPackageName = 'All-Inclusive Protection';
    suggestedDeductibleEur = 0;
  } else if (
    effectiveRisk >= 24 ||
    m.crashCount >= 1 ||
    m.driftCount >= 3 ||
    m.speedingSeconds >= 12 ||
    (condPct !== null && condPct < 85)
  ) {
    recommendedTier = 'smart';
    recommendedPackageName = 'Smart Protection';
    suggestedDeductibleEur = 350;
  }

  const reasons: string[] = [];
  if (m.explosionsCount > 0) {
    reasons.push(`Total-loss explosion event recorded (${m.explosionsCount}x) — zero-deductible full coverage strongly advised.`);
  }
  if (m.majorCrashCount > 0) {
    reasons.push(`${m.majorCrashCount} major high-impact collision(s) detected (peak Δv ${m.maxImpactForce.toFixed(1)} m/s).`);
  } else if (m.crashCount > 0) {
    reasons.push(`${m.crashCount} collision event(s) logged during the test drive.`);
  }
  if (condPct !== null && condPct < 98) {
    reasons.push(`Current vehicle condition dropped to ${condPct.toFixed(0)}% (est. €${vehicle?.estimatedRepairCostEur ?? 0} repair exposure).`);
  }
  if (m.extremeSpeedSeconds > 2) {
    reasons.push(`High-speed driving above 120 km/h detected (top speed ${m.topSpeedKmh} km/h).`);
  } else if (m.speedingSeconds > 8) {
    reasons.push(`Frequent urban speeding (${m.speedingSeconds.toFixed(0)}s above 75 km/h).`);
  }
  if (m.driftCount >= 2) {
    reasons.push(`Spirited cornering / drifting detected (${m.driftCount} slides, ${m.driftSeconds.toFixed(1)}s).`);
  }
  if (m.offRoadSeconds > 5) {
    reasons.push(`Off-road / curb excursions recorded (${m.offRoadSeconds.toFixed(0)}s).`);
  }
  if (reasons.length === 0) {
    reasons.push(`Clean, controlled driving profile (${score}/100 safety score) — Basic coverage matches your driving style.`);
  }

  const rateScale = Math.max(0.75, Math.min(2.1, dailyPriceEur / 120));
  const tiers = [
    {
      tierId: 'basic' as const,
      name: 'Basic Protection',
      stars: 1,
      deductibleEur: 950,
      estimatedDailyAddonEur: Math.round(14 * rateScale),
      recommended: recommendedTier === 'basic',
      summary: 'Standard collision damage waiver with €950 deductible — ideal for smooth city cruising.',
    },
    {
      tierId: 'smart' as const,
      name: 'Smart Protection',
      stars: 2,
      deductibleEur: 350,
      estimatedDailyAddonEur: Math.round(29 * rateScale),
      recommended: recommendedTier === 'smart',
      summary: 'Reduced €350 deductible plus tire & windshield coverage for spirited urban driving.',
    },
    {
      tierId: 'all_inclusive' as const,
      name: 'All-Inclusive Protection',
      stars: 3,
      deductibleEur: 0,
      estimatedDailyAddonEur: Math.round(49 * rateScale),
      recommended: recommendedTier === 'all_inclusive',
      summary: '€0 deductible full body, glass, tire & total-loss protection for maximum peace of mind.',
    },
  ];

  const dataMaturity = Math.min(1, (m.drivingSeconds + m.crashCount * 15 + m.driftCount * 5) / 35);
  const confidence = Math.round((0.55 + dataMaturity * 0.43) * 100) / 100;

  return {
    sessionId,
    vehicleId: vehicle?.vehicleId ?? null,
    evaluatedAt: Date.now(),
    drivingStyleScore: score,
    riskScore: effectiveRisk,
    riskLevel: style.riskLevel ?? (effectiveRisk >= 80 ? 'extreme' : effectiveRisk >= 60 ? 'high' : effectiveRisk >= 40 ? 'elevated' : effectiveRisk >= 20 ? 'moderate' : 'low'),
    styleLabel: style.styleLabel ?? 'Smooth Cruiser',
    vehicleConditionPercent: condPct,
    estimatedDamageExposureEur: Math.max(vehicle?.estimatedRepairCostEur ?? 0, m.totalEstimatedDamageEur ?? 0),
    recommendedTier,
    recommendedPackageName,
    suggestedDeductibleEur,
    confidence,
    reasons,
    tiers,
    featureStatus: {
      mode: 'future_ready' as const,
      autoApplyInBooking: false as const,
      note: 'Driving-style protection recommendation API ready for future checkout integration.',
    },
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Future-ready Driving Telemetry & Dynamic Protection Recommendation API plugin.
 * Mounts on both Vite dev server and preview server under:
 *   POST /api/telemetry/session
 *   GET  /api/telemetry/sessions
 *   POST /api/telemetry/events
 *   POST /api/telemetry/vehicle-state
 *   GET  /api/telemetry/vehicles
 *   GET  /api/telemetry/vehicles/:vehicleId
 *   GET  /api/telemetry/driving-style
 *   GET  /api/telemetry/driving-style/:sessionId
 *   GET  /api/protection/recommendation
 *   POST /api/protection/evaluate
 */
export function drivingTelemetryPlugin(): Plugin {
  const sessions = new Map<string, TelemetrySessionRecord>();
  const vehiclesById = new Map<string, VehicleConditionRecord>();
  let latestSessionId: string | null = null;

  const ensureSession = (sessionId: string, mapId = 'munich'): TelemetrySessionRecord => {
    let rec = sessions.get(sessionId);
    if (!rec) {
      const now = Date.now();
      rec = {
        sessionId,
        mapId,
        startedAt: now,
        updatedAt: now,
        drivingStyle: createDefaultDrivingStyle(sessionId),
        events: [],
      };
      sessions.set(sessionId, rec);
    }
    latestSessionId = sessionId;
    return rec;
  };

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void
  ): Promise<void> => {
    const rawUrl = req.url ?? '';
    const parsedUrl = new URL(rawUrl, 'http://localhost');
    const pathname = parsedUrl.pathname;

    if (!pathname.startsWith('/api/telemetry') && !pathname.startsWith('/api/protection')) {
      next();
      return;
    }

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.end();
      return;
    }

    try {
      // --- POST /api/telemetry/session
      if (pathname === '/api/telemetry/session') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'Method Not Allowed. Use POST.' });
          return;
        }
        const text = await readBody(req);
        const body = text ? (JSON.parse(text) as { sessionId?: string; mapId?: string; vehicles?: VehicleConditionRecord[] }) : {};
        const sessionId =
          typeof body.sessionId === 'string' && body.sessionId.trim()
            ? body.sessionId.trim()
            : `sess-${Date.now().toString(36)}`;
        const session = ensureSession(sessionId, typeof body.mapId === 'string' ? body.mapId : 'munich');
        if (Array.isArray(body.vehicles)) {
          const now = Date.now();
          for (const v of body.vehicles) {
            if (v && typeof v.vehicleId === 'string') {
              vehiclesById.set(v.vehicleId, { ...v, updatedAt: now });
            }
          }
        }
        sendJson(res, 201, {
          ok: true,
          sessionId: session.sessionId,
          mapId: session.mapId,
          startedAt: session.startedAt,
          trackedVehiclesCount: vehiclesById.size,
        });
        return;
      }

      // --- GET /api/telemetry/sessions
      if (pathname === '/api/telemetry/sessions') {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'Method Not Allowed. Use GET.' });
          return;
        }
        const list = Array.from(sessions.values()).map((s) => ({
          sessionId: s.sessionId,
          mapId: s.mapId,
          startedAt: s.startedAt,
          updatedAt: s.updatedAt,
          score: s.drivingStyle.score,
          riskLevel: s.drivingStyle.riskLevel,
          styleLabel: s.drivingStyle.styleLabel,
          recommendedProtectionTier: s.drivingStyle.recommendedProtectionTier,
          eventsCount: s.events.length,
        }));
        sendJson(res, 200, { latestSessionId, sessions: list });
        return;
      }

      // --- POST /api/telemetry/events
      if (pathname === '/api/telemetry/events') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'Method Not Allowed. Use POST.' });
          return;
        }
        const text = await readBody(req);
        const body = JSON.parse(text || '{}') as {
          sessionId?: string;
          drivingStyle?: DrivingStyleRecord;
          events?: DrivingTelemetryEventRecord[];
        };
        const sessionId = body.sessionId || latestSessionId || `sess-${Date.now().toString(36)}`;
        const session = ensureSession(sessionId);
        if (body.drivingStyle) {
          session.drivingStyle = {
            ...session.drivingStyle,
            ...body.drivingStyle,
            sessionId,
            updatedAt: Date.now(),
          };
        }
        if (Array.isArray(body.events) && body.events.length > 0) {
          session.events.push(...body.events);
          if (session.events.length > 500) {
            session.events.splice(0, session.events.length - 500);
          }
        }
        session.updatedAt = Date.now();
        sendJson(res, 200, {
          ok: true,
          sessionId,
          ingestedEvents: Array.isArray(body.events) ? body.events.length : 0,
          totalEvents: session.events.length,
          drivingStyleScore: session.drivingStyle.score,
          riskLevel: session.drivingStyle.riskLevel,
        });
        return;
      }

      // --- POST /api/telemetry/vehicle-state
      if (pathname === '/api/telemetry/vehicle-state') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'Method Not Allowed. Use POST.' });
          return;
        }
        const text = await readBody(req);
        const body = JSON.parse(text || '{}') as {
          sessionId?: string;
          vehicle?: VehicleConditionRecord;
          vehicles?: VehicleConditionRecord[];
        };
        if (body.sessionId) ensureSession(body.sessionId);
        const items = Array.isArray(body.vehicles)
          ? body.vehicles
          : body.vehicle
            ? [body.vehicle]
            : [];
        const now = Date.now();
        for (const v of items) {
          if (!v || typeof v.vehicleId !== 'string') continue;
          vehiclesById.set(v.vehicleId, {
            ...v,
            conditionPercent: Math.max(0, Math.min(100, Number(v.conditionPercent ?? 100))),
            updatedAt: now,
          });
        }
        sendJson(res, 200, {
          ok: true,
          updatedCount: items.length,
          trackedVehiclesCount: vehiclesById.size,
        });
        return;
      }

      // --- GET /api/telemetry/vehicles and /api/telemetry/vehicles/:vehicleId
      if (pathname === '/api/telemetry/vehicles' || pathname.startsWith('/api/telemetry/vehicles/')) {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'Method Not Allowed. Use GET.' });
          return;
        }
        if (pathname === '/api/telemetry/vehicles') {
          const all = Array.from(vehiclesById.values());
          const avgConditionPercent =
            all.length > 0
              ? Math.round((all.reduce((sum, v) => sum + v.conditionPercent, 0) / all.length) * 10) / 10
              : 100;
          sendJson(res, 200, {
            count: all.length,
            averageConditionPercent: avgConditionPercent,
            wreckedCount: all.filter((v) => v.isWrecked).length,
            vehicles: all,
          });
          return;
        }
        const vehicleId = decodeURIComponent(pathname.slice('/api/telemetry/vehicles/'.length));
        const found = vehiclesById.get(vehicleId);
        if (!found) {
          sendJson(res, 404, { error: `Vehicle '${vehicleId}' not found in telemetry store.` });
          return;
        }
        sendJson(res, 200, found);
        return;
      }

      // --- GET /api/telemetry/driving-style and /api/telemetry/driving-style/:sessionId
      if (
        pathname === '/api/telemetry/driving-style' ||
        pathname.startsWith('/api/telemetry/driving-style/')
      ) {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'Method Not Allowed. Use GET.' });
          return;
        }
        const rawParam =
          pathname.length > '/api/telemetry/driving-style'.length
            ? decodeURIComponent(pathname.slice('/api/telemetry/driving-style/'.length))
            : parsedUrl.searchParams.get('sessionId') || latestSessionId;

        const session = rawParam ? sessions.get(rawParam) : latestSessionId ? sessions.get(latestSessionId) : undefined;
        if (!session) {
          const fallbackId = rawParam || 'default-session';
          sendJson(res, 200, {
            ...createDefaultDrivingStyle(fallbackId),
            fleetVehicles: Array.from(vehiclesById.values()),
          });
          return;
        }
        sendJson(res, 200, {
          ...session.drivingStyle,
          totalLoggedEvents: session.events.length,
          fleetVehicles: Array.from(vehiclesById.values()),
        });
        return;
      }

      // --- GET /api/protection/recommendation?sessionId=...&vehicleId=...
      if (pathname === '/api/protection/recommendation') {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'Method Not Allowed. Use GET.' });
          return;
        }
        const requestedSession = parsedUrl.searchParams.get('sessionId') || latestSessionId || 'default-session';
        const requestedVehicle = parsedUrl.searchParams.get('vehicleId');
        const session = sessions.get(requestedSession);
        const style = session ? session.drivingStyle : createDefaultDrivingStyle(requestedSession);
        const vehicle = requestedVehicle ? vehiclesById.get(requestedVehicle) ?? null : null;
        const dailyPrice = Number(parsedUrl.searchParams.get('dailyPriceEur') || 120);

        sendJson(
          res,
          200,
          computeProtectionRecommendation(requestedSession, style, vehicle, Number.isFinite(dailyPrice) ? dailyPrice : 120)
        );
        return;
      }

      // --- POST /api/protection/evaluate
      if (pathname === '/api/protection/evaluate') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'Method Not Allowed. Use POST.' });
          return;
        }
        const text = await readBody(req);
        const body = JSON.parse(text || '{}') as {
          sessionId?: string;
          drivingStyle?: DrivingStyleRecord;
          vehicle?: VehicleConditionRecord | null;
          vehicleId?: string;
          dailyPriceEur?: number;
        };
        const sessionId = body.sessionId || latestSessionId || `eval-${Date.now().toString(36)}`;
        const storedSession = sessions.get(sessionId);
        const style = body.drivingStyle ?? storedSession?.drivingStyle ?? createDefaultDrivingStyle(sessionId);
        const vehicle =
          body.vehicle ?? (body.vehicleId ? vehiclesById.get(body.vehicleId) ?? null : null);
        const dailyPrice = typeof body.dailyPriceEur === 'number' ? body.dailyPriceEur : 120;

        sendJson(res, 200, computeProtectionRecommendation(sessionId, style, vehicle, dailyPrice));
        return;
      }

      sendJson(res, 404, { error: `Unknown telemetry/protection endpoint: ${pathname}` });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Invalid telemetry request payload',
      });
    }
  };

  return {
    name: 'sixt-driving-telemetry-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => void handleRequest(req, res, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => void handleRequest(req, res, next));
    },
  };
}
