import type { LiveStopPoint, LiveTripRow } from './api.ts';

const EARTH_RADIUS_M = 6_371_000;
// Average Hyderabad arterial/campus shuttle speed (~25 km/h = 6.94 m/s) when stationary or unknown
const DEFAULT_CITY_SPEED_MPS = 6.94;

export interface StopEtaEstimate {
  stopId: string;
  stopOrder: number;
  stopCode: string;
  stopName: string;
  landmark: string | null;
  latitude: number;
  longitude: number;
  offsetMinutesFromStart: number;
  status: 'PASSED' | 'APPROACHING' | 'UPCOMING' | 'SCHEDULED' | 'COMPLETED';
  etaMinutes: number | null;
  estimatedArrivalAt: string | null;
  distanceMeters: number | null;
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

export function formatIstShortTime(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '--:--';
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatEtaDistance(meters: number | null): string {
  if (meters === null || !Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function computeTripStopEtas(
  trip: LiveTripRow,
  nowMs = Date.now()
): {
  stops: StopEtaEstimate[];
  nextStop: StopEtaEstimate | null;
} {
  const orderedStops: LiveStopPoint[] = [...trip.stops].sort((a, b) => a.stopOrder - b.stopOrder);
  const scheduledStartMs = new Date(trip.scheduledStartAt).getTime();
  const hasGps =
    trip.status === 'ACTIVE' &&
    trip.telemetry.lat !== null &&
    trip.telemetry.lng !== null &&
    !trip.telemetry.gpsFreshness.isStale;

  const activeSpeedMps =
    trip.telemetry.speedMps !== null && trip.telemetry.speedMps > 2.2
      ? Math.min(trip.telemetry.speedMps, 18)
      : DEFAULT_CITY_SPEED_MPS;

  const currentOrder = trip.telemetry.currentStopOrder || 0;

  // Estimate nearest upcoming stop from live GPS if available
  let effectiveOrder = currentOrder;
  if (hasGps && trip.telemetry.lat !== null && trip.telemetry.lng !== null && orderedStops.length > 0) {
    let bestStopOrder = currentOrder;
    let bestDist = Infinity;
    for (const s of orderedStops) {
      const d = haversineDistanceMeters(
        trip.telemetry.lat,
        trip.telemetry.lng,
        s.latitude,
        s.longitude
      );
      if (d < bestDist && s.stopOrder >= Math.max(1, currentOrder - 1)) {
        bestDist = d;
        bestStopOrder = s.stopOrder;
      }
    }
    if (bestDist <= 450 && bestStopOrder > effectiveOrder) {
      effectiveOrder = bestStopOrder;
    }
  }

  let nextStop: StopEtaEstimate | null = null;
  let cumulativeRouteMeters = 0;

  const estimates: StopEtaEstimate[] = orderedStops.map((stop, idx) => {
    const scheduledStopMs = Number.isFinite(scheduledStartMs)
      ? scheduledStartMs + stop.offsetMinutesFromStart * 60_000
      : null;

    if (trip.status === 'COMPLETED') {
      return {
        ...stop,
        status: 'COMPLETED',
        etaMinutes: 0,
        estimatedArrivalAt: trip.completedAt ?? (scheduledStopMs ? new Date(scheduledStopMs).toISOString() : null),
        distanceMeters: null,
      };
    }

    if (trip.status === 'SCHEDULED' || trip.status === 'CANCELLED') {
      const minsUntil =
        scheduledStopMs !== null ? Math.max(0, Math.round((scheduledStopMs - nowMs) / 60_000)) : null;
      const item: StopEtaEstimate = {
        ...stop,
        status: 'SCHEDULED',
        etaMinutes: trip.status === 'CANCELLED' ? null : minsUntil,
        estimatedArrivalAt: scheduledStopMs ? new Date(scheduledStopMs).toISOString() : null,
        distanceMeters: null,
      };
      if (!nextStop && trip.status === 'SCHEDULED') {
        nextStop = item;
      }
      return item;
    }

    // ACTIVE trip
    if (stop.stopOrder < effectiveOrder) {
      return {
        ...stop,
        status: 'PASSED',
        etaMinutes: 0,
        estimatedArrivalAt: null,
        distanceMeters:
          trip.telemetry.lat !== null && trip.telemetry.lng !== null
            ? Math.round(
                haversineDistanceMeters(
                  trip.telemetry.lat,
                  trip.telemetry.lng,
                  stop.latitude,
                  stop.longitude
                )
              )
            : null,
      };
    }

    let directDistM: number | null = null;
    if (trip.telemetry.lat !== null && trip.telemetry.lng !== null) {
      directDistM = haversineDistanceMeters(
        trip.telemetry.lat,
        trip.telemetry.lng,
        stop.latitude,
        stop.longitude
      );
    }

    let etaMinutes: number | null = null;
    if (hasGps && directDistM !== null) {
      // Accumulate leg-by-leg distance after the first upcoming stop for realistic corridor ETA
      if (!nextStop) {
        cumulativeRouteMeters = directDistM;
      } else if (idx > 0) {
        const prev = orderedStops[idx - 1];
        cumulativeRouteMeters += haversineDistanceMeters(
          prev.latitude,
          prev.longitude,
          stop.latitude,
          stop.longitude
        );
      }
      // Road factor 1.25x over straight-line Haversine + 1 min dwell per preceding upcoming stop
      const stopsAheadCount = Math.max(0, stop.stopOrder - Math.max(1, effectiveOrder));
      const travelSeconds = (cumulativeRouteMeters * 1.25) / activeSpeedMps + stopsAheadCount * 50;
      etaMinutes = directDistM <= Math.max(80, stop.geofenceRadiusM) ? 0 : Math.max(1, Math.round(travelSeconds / 60));
    } else if (scheduledStopMs !== null) {
      etaMinutes = Math.max(0, Math.round((scheduledStopMs - nowMs) / 60_000));
    }

    const estimatedArrivalAt =
      etaMinutes !== null ? new Date(nowMs + etaMinutes * 60_000).toISOString() : null;

    const status: StopEtaEstimate['status'] = !nextStop ? 'APPROACHING' : 'UPCOMING';
    const item: StopEtaEstimate = {
      ...stop,
      status,
      etaMinutes,
      estimatedArrivalAt,
      distanceMeters: directDistM !== null ? Math.round(directDistM) : null,
    };
    if (!nextStop) {
      nextStop = item;
    }
    return item;
  });

  return { stops: estimates, nextStop };
}
