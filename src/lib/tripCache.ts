import type { LiveTripRow } from './api.ts';

export interface CachedTripSnapshot {
  tripId: string;
  cachedAt: string;
  lastEtaText: string | null;
  trip: LiveTripRow;
}

const STORAGE_PREFIX = 'hyduni_trip_cache:';

export function saveTripSnapshot(trip: LiveTripRow, lastEtaText: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload: CachedTripSnapshot = {
      tripId: trip.id,
      cachedAt: new Date().toISOString(),
      lastEtaText,
      trip,
    };
    window.localStorage.setItem(`${STORAGE_PREFIX}${trip.id}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private-browsing write failures
  }
}

export function loadTripSnapshot(tripId: string): CachedTripSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage || !tripId) return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${tripId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedTripSnapshot;
    if (!parsed || typeof parsed.tripId !== 'string' || !parsed.trip) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function loadLatestCachedTripByRoute(routeId?: string | null): CachedTripSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    let newest: CachedTripSnapshot | null = null;
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as CachedTripSnapshot;
      if (!parsed || !parsed.trip) continue;
      if (routeId && parsed.trip.routeId !== routeId) continue;
      if (!newest || Date.parse(parsed.cachedAt) > Date.parse(newest.cachedAt)) {
        newest = parsed;
      }
    }
    return newest;
  } catch {
    return null;
  }
}

export function clearTripSnapshot(tripId: string): void {
  if (typeof window === 'undefined' || !window.localStorage || !tripId) return;
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${tripId}`);
  } catch {
    // Ignore storage errors
  }
}
