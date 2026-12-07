import { haversineDistanceMeters } from './invariants.ts';

export const DRIVER_PING_MIN_INTERVAL_SECONDS = 15;
export const DRIVER_PING_MAX_INTERVAL_SECONDS = 30;
export const DRIVER_PING_RECOMMENDED_SECONDS = 20;

export const GPS_STALE_THRESHOLD_SECONDS = 90;
export const GPS_OFFLINE_THRESHOLD_SECONDS = 180;

export type GpsFreshnessState = 'NO_SIGNAL' | 'LIVE' | 'STALE' | 'OFFLINE';

export type BusHealthStatus = 'OK' | 'GPS_WEAK' | 'GPS_STALE' | 'BATTERY_LOW';

export const HEALTH_STALE_THRESHOLD_SECONDS = 120;
export const HEALTH_WEAK_ACCURACY_METERS = 100;
export const HEALTH_LOW_BATTERY_PERCENT = 15;

export interface BusHealthInput {
  lastGpsAt: Date | string | null | undefined;
  accuracyM?: number | null;
  locationAgeSec?: number | null;
  batteryLevel?: number | null;
  batteryCharging?: boolean | null;
  now?: Date;
}

export interface BusHealthAssessment {
  status: BusHealthStatus;
  ageSeconds: number | null;
  accuracyM: number | null;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  label: string;
}

export function deriveBusHealthStatus(input: BusHealthInput): BusHealthAssessment {
  const now = input.now ?? new Date();
  let ageFromLastGps: number | null = null;
  if (input.lastGpsAt) {
    const lastMs =
      typeof input.lastGpsAt === 'string' ? Date.parse(input.lastGpsAt) : input.lastGpsAt.getTime();
    if (!Number.isNaN(lastMs)) {
      ageFromLastGps = Math.max(0, Math.round((now.getTime() - lastMs) / 1000));
    }
  }

  const reportedAge =
    typeof input.locationAgeSec === 'number' && Number.isFinite(input.locationAgeSec)
      ? Math.max(0, Math.round(input.locationAgeSec))
      : null;
  const ageSeconds =
    ageFromLastGps !== null || reportedAge !== null
      ? Math.max(ageFromLastGps ?? 0, reportedAge ?? 0)
      : null;

  const accuracyM =
    typeof input.accuracyM === 'number' && Number.isFinite(input.accuracyM)
      ? Math.round(input.accuracyM)
      : null;

  const batteryLevel =
    typeof input.batteryLevel === 'number' && Number.isFinite(input.batteryLevel)
      ? Math.max(0, Math.min(100, Math.round(input.batteryLevel)))
      : null;
  const batteryCharging =
    typeof input.batteryCharging === 'boolean' ? input.batteryCharging : null;

  if (!input.lastGpsAt || ageSeconds === null || ageSeconds > HEALTH_STALE_THRESHOLD_SECONDS) {
    return {
      status: 'GPS_STALE',
      ageSeconds,
      accuracyM,
      batteryLevel,
      batteryCharging,
      label: ageSeconds !== null ? `GPS Stale (${ageSeconds}s)` : 'GPS Stale',
    };
  }

  if (
    batteryLevel !== null &&
    batteryLevel < HEALTH_LOW_BATTERY_PERCENT &&
    batteryCharging !== true
  ) {
    return {
      status: 'BATTERY_LOW',
      ageSeconds,
      accuracyM,
      batteryLevel,
      batteryCharging,
      label: `Battery ${batteryLevel}%`,
    };
  }

  if (accuracyM === null || accuracyM > HEALTH_WEAK_ACCURACY_METERS) {
    return {
      status: 'GPS_WEAK',
      ageSeconds,
      accuracyM,
      batteryLevel,
      batteryCharging,
      label: accuracyM !== null ? `GPS Weak (±${accuracyM}m)` : 'GPS Weak',
    };
  }

  return {
    status: 'OK',
    ageSeconds,
    accuracyM,
    batteryLevel,
    batteryCharging,
    label: batteryLevel !== null ? `Healthy · ${batteryLevel}%` : 'Healthy',
  };
}

export interface GpsFreshnessAssessment {
  state: GpsFreshnessState;
  ageSeconds: number | null;
  isStale: boolean;
  staleThresholdSeconds: number;
  offlineThresholdSeconds: number;
  message: string;
}

export function evaluateGpsFreshness(
  lastGpsAt: Date | string | null | undefined,
  now: Date = new Date()
): GpsFreshnessAssessment {
  if (!lastGpsAt) {
    return {
      state: 'NO_SIGNAL',
      ageSeconds: null,
      isStale: true,
      staleThresholdSeconds: GPS_STALE_THRESHOLD_SECONDS,
      offlineThresholdSeconds: GPS_OFFLINE_THRESHOLD_SECONDS,
      message: 'Waiting for first GPS ping from driver phone.',
    };
  }

  const lastMs = typeof lastGpsAt === 'string' ? Date.parse(lastGpsAt) : lastGpsAt.getTime();
  if (Number.isNaN(lastMs)) {
    return {
      state: 'NO_SIGNAL',
      ageSeconds: null,
      isStale: true,
      staleThresholdSeconds: GPS_STALE_THRESHOLD_SECONDS,
      offlineThresholdSeconds: GPS_OFFLINE_THRESHOLD_SECONDS,
      message: 'Driver GPS timestamp unavailable.',
    };
  }

  const ageSeconds = Math.max(0, Math.round((now.getTime() - lastMs) / 1000));

  if (ageSeconds > GPS_OFFLINE_THRESHOLD_SECONDS) {
    return {
      state: 'OFFLINE',
      ageSeconds,
      isStale: true,
      staleThresholdSeconds: GPS_STALE_THRESHOLD_SECONDS,
      offlineThresholdSeconds: GPS_OFFLINE_THRESHOLD_SECONDS,
      message: `Driver GPS offline (${ageSeconds}s since last ping).`,
    };
  }

  if (ageSeconds > GPS_STALE_THRESHOLD_SECONDS) {
    return {
      state: 'STALE',
      ageSeconds,
      isStale: true,
      staleThresholdSeconds: GPS_STALE_THRESHOLD_SECONDS,
      offlineThresholdSeconds: GPS_OFFLINE_THRESHOLD_SECONDS,
      message: `Driver GPS stale (${ageSeconds}s since last ping).`,
    };
  }

  return {
    state: 'LIVE',
    ageSeconds,
    isStale: false,
    staleThresholdSeconds: GPS_STALE_THRESHOLD_SECONDS,
    offlineThresholdSeconds: GPS_OFFLINE_THRESHOLD_SECONDS,
    message: ageSeconds <= 5 ? 'Live GPS just updated.' : `Live GPS updated ${ageSeconds}s ago.`,
  };
}

export interface StopPoint {
  stopOrder: number;
  stopId: string;
  stopName: string;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
}

export function estimateNearestRouteStop(
  lat: number,
  lng: number,
  orderedStops: readonly StopPoint[]
): {
  nearestStopOrder: number | null;
  nearestStopName: string | null;
  distanceM: number | null;
  insideGeofence: boolean;
} {
  if (orderedStops.length === 0) {
    return {
      nearestStopOrder: null,
      nearestStopName: null,
      distanceM: null,
      insideGeofence: false,
    };
  }

  let best: StopPoint = orderedStops[0];
  let bestDistance = haversineDistanceMeters(
    { lat, lng },
    { lat: best.latitude, lng: best.longitude }
  );

  for (let i = 1; i < orderedStops.length; i++) {
    const candidate = orderedStops[i];
    const dist = haversineDistanceMeters(
      { lat, lng },
      { lat: candidate.latitude, lng: candidate.longitude }
    );
    if (dist < bestDistance) {
      best = candidate;
      bestDistance = dist;
    }
  }

  return {
    nearestStopOrder: best.stopOrder,
    nearestStopName: best.stopName,
    distanceM: bestDistance,
    insideGeofence: bestDistance <= best.geofenceRadiusM,
  };
}

export interface StudentFusionStubInput {
  tripId: string;
  studentId: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps: number | null;
  capturedAt: string;
  driverGpsFreshness: GpsFreshnessAssessment;
}

export interface StudentFusionStubResult {
  accepted: true;
  fused: false;
  mode: 'STUB_NOT_APPLIED';
  primarySource: 'DRIVER_GPS';
  eligibleForFallback: boolean;
  reason: string;
  sample: {
    tripId: string;
    studentId: string;
    lat: number;
    lng: number;
    accuracyM: number | null;
    capturedAt: string;
  };
}

/**
 * Stubbed student location fusion pipeline.
 * Production implementation can aggregate consented, boarded-only rider GPS samples
 * strictly when driver phone GPS enters STALE or OFFLINE state.
 */
export function fuseStudentLocationStub(
  input: StudentFusionStubInput
): StudentFusionStubResult {
  const eligibleForFallback = input.driverGpsFreshness.isStale;
  return {
    accepted: true,
    fused: false,
    mode: 'STUB_NOT_APPLIED',
    primarySource: 'DRIVER_GPS',
    eligibleForFallback,
    reason: eligibleForFallback
      ? 'Driver GPS is stale; sample accepted by stubbed fusion interface for future fallback weighting.'
      : 'Driver GPS is currently live; student sample recorded in stub mode without overriding driver telemetry.',
    sample: {
      tripId: input.tripId,
      studentId: input.studentId,
      lat: input.lat,
      lng: input.lng,
      accuracyM: input.accuracyM,
      capturedAt: input.capturedAt,
    },
  };
}
