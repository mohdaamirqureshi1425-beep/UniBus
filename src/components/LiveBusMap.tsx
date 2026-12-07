import { useEffect, useMemo, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
} from '@vis.gl/react-google-maps';
import { Bus, ExternalLink, MapPin, Navigation } from 'lucide-react';
import type { BusHealthAssessment, LiveTripRow } from '../lib/api.ts';
import {
  computeTripStopEtas,
  formatEtaDistance,
  formatIstShortTime,
  type StopEtaEstimate,
} from '../lib/eta.ts';
import type { CachedTripSnapshot } from '../lib/tripCache.ts';

const HYDERABAD_DEFAULT_CENTER = { lat: 17.385044, lng: 78.486671 };
const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

interface LiveBusMapProps {
  trip: LiveTripRow;
  highlightedStopId?: string | null;
  cachedSnapshot?: CachedTripSnapshot | null;
  isLocationOutdated?: boolean;
}

function healthBadgeStyle(health?: BusHealthAssessment): string {
  if (!health || health.status === 'OK') return 'bg-emerald-900/90 text-emerald-200 border-emerald-700';
  if (health.status === 'BATTERY_LOW' || health.status === 'GPS_STALE') {
    return 'bg-red-900/90 text-red-200 border-red-700';
  }
  return 'bg-amber-900/90 text-amber-200 border-amber-700';
}

type SelectedMarker =
  | { kind: 'BUS' }
  | { kind: 'STOP'; stop: StopEtaEstimate }
  | null;

function CorridorFallbackMap({
  trip,
  stopsWithEta,
  highlightedStopId,
  busLatLng,
  isGreyedOut,
}: {
  trip: LiveTripRow;
  stopsWithEta: StopEtaEstimate[];
  highlightedStopId?: string | null;
  busLatLng: { lat: number; lng: number } | null;
  isGreyedOut: boolean;
}) {
  const [selectedStopId, setSelectedStopId] = useState<string | null>(
    highlightedStopId ?? stopsWithEta[0]?.stopId ?? null
  );

  const hasBusGps = busLatLng !== null;

  const geometry = useMemo(() => {
    const points: Array<{ lat: number; lng: number }> = stopsWithEta.map((s) => ({
      lat: s.latitude,
      lng: s.longitude,
    }));
    if (busLatLng) {
      points.push(busLatLng);
    }
    if (points.length === 0) {
      return {
        busPos: null as { x: number; y: number } | null,
        stopCoords: [] as Array<{ stop: StopEtaEstimate; x: number; y: number }>,
        polylinePoints: '',
      };
    }

    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latSpan = Math.max(maxLat - minLat, 0.008);
    const lngSpan = Math.max(maxLng - minLng, 0.008);

    const project = (lat: number, lng: number) => ({
      x: 44 + ((lng - minLng) / lngSpan) * 312,
      y: 26 + (1 - (lat - minLat) / latSpan) * 168,
    });

    const stopCoords = stopsWithEta.map((stop) => ({
      stop,
      ...project(stop.latitude, stop.longitude),
    }));

    const busPos = busLatLng ? project(busLatLng.lat, busLatLng.lng) : null;

    const polylinePoints = stopCoords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

    return { busPos, stopCoords, polylinePoints };
  }, [stopsWithEta, busLatLng]);

  const activeStop =
    stopsWithEta.find((s) => s.stopId === selectedStopId) ??
    stopsWithEta.find((s) => s.stopId === highlightedStopId) ??
    stopsWithEta[0] ??
    null;

  const googleMapsUrl = busLatLng
    ? `https://www.google.com/maps/search/?api=1&query=${busLatLng.lat},${busLatLng.lng}`
    : activeStop
      ? `https://www.google.com/maps/search/?api=1&query=${activeStop.latitude},${activeStop.longitude}`
      : null;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-900 text-slate-100 overflow-hidden">
      <div className="relative h-64 sm:h-72 w-full bg-[radial-gradient(circle_at_top,_rgba(20,184,166,0.16),_transparent_65%)]">
        <svg
          viewBox="0 0 400 220"
          className="w-full h-full"
          role="img"
          aria-label={`Route corridor map for ${trip.routeCode}`}
        >
          <defs>
            <pattern id="corridor-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path
                d="M 32 0 L 0 0 0 32"
                fill="none"
                stroke="rgba(148,163,184,0.12)"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="400" height="220" fill="url(#corridor-grid)" />

          {geometry.polylinePoints && (
            <polyline
              fill="none"
              stroke="#14b8a6"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={trip.status === 'ACTIVE' ? undefined : '6 5'}
              points={geometry.polylinePoints}
            />
          )}

          {geometry.stopCoords.map(({ stop, x, y }) => {
            const isHighlighted = stop.stopId === highlightedStopId;
            const isSelected = stop.stopId === activeStop?.stopId;
            const isPassed = stop.status === 'PASSED' || stop.status === 'COMPLETED';
            return (
              <g
                key={stop.stopId}
                transform={`translate(${x}, ${y})`}
                onClick={() => setSelectedStopId(stop.stopId)}
                className="cursor-pointer"
              >
                <circle
                  r={isHighlighted || isSelected ? 11 : 8}
                  fill={isHighlighted ? '#f59e0b' : isPassed ? '#0f766e' : '#1e293b'}
                  stroke={isSelected ? '#ffffff' : '#5eead4'}
                  strokeWidth={isSelected ? 2.5 : 1.75}
                />
                <text
                  textAnchor="middle"
                  dy="3.5"
                  fontSize="9"
                  fontWeight="700"
                  fill="#ffffff"
                  style={{ fontFamily: 'JetBrains Mono, monospace' }}
                >
                  {stop.stopOrder}
                </text>
              </g>
            );
          })}

          {geometry.busPos && (
            <g transform={`translate(${geometry.busPos.x}, ${geometry.busPos.y})`}>
              <circle
                r="15"
                fill={isGreyedOut ? 'rgba(148, 163, 184, 0.25)' : 'rgba(20, 184, 166, 0.25)'}
              />
              <circle
                r="10"
                fill={isGreyedOut ? '#64748b' : '#0f766e'}
                stroke="#ffffff"
                strokeWidth="2.5"
                strokeDasharray={isGreyedOut ? '3 2' : undefined}
              />
              <text
                textAnchor="middle"
                dy="3"
                fontSize="8"
                fontWeight="700"
                fill="#ffffff"
                style={{ fontFamily: 'JetBrains Mono, monospace' }}
              >
                BUS
              </text>
            </g>
          )}
        </svg>

        <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="bg-slate-950/85 backdrop-blur-sm border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-200">
              {trip.routeCode} · Bus {trip.bus.fleetNumber}
              {isGreyedOut && hasBusGps ? ' · Last known' : ''}
            </div>
            {trip.telemetry.health && trip.telemetry.health.status !== 'OK' && (
              <div
                className={`border rounded-lg px-2 py-1 text-[10px] font-mono font-semibold ${healthBadgeStyle(
                  trip.telemetry.health
                )}`}
              >
                {trip.telemetry.health.status}
              </div>
            )}
          </div>
          {googleMapsUrl && (
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="pointer-events-auto inline-flex items-center gap-1 bg-slate-950/85 hover:bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-teal-300"
            >
              <Navigation className="w-3 h-3" aria-hidden="true" />
              <span>Open Maps</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>

      <div className="bg-slate-950 border-t border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="min-w-0">
          {activeStop ? (
            <div className="truncate">
              <span className="font-mono text-teal-400">#{activeStop.stopOrder}</span>{' '}
              <span className="font-semibold text-white">{activeStop.stopName}</span>
              {activeStop.stopId === highlightedStopId && (
                <span className="ml-2 text-amber-300 font-medium">(Your Stop)</span>
              )}
            </div>
          ) : (
            <span className="text-slate-400">No stops configured on this route yet.</span>
          )}
        </div>
        {activeStop && (
          <div className="font-mono tabular-nums text-slate-300">
            {activeStop.etaMinutes !== null
              ? activeStop.etaMinutes === 0
                ? 'At stop / Passed'
                : `~${activeStop.etaMinutes} min (${formatIstShortTime(activeStop.estimatedArrivalAt)} IST)`
              : `${activeStop.latitude.toFixed(4)}, ${activeStop.longitude.toFixed(4)}`}
          </div>
        )}
      </div>
    </div>
  );
}

export function LiveBusMap({
  trip,
  highlightedStopId,
  cachedSnapshot,
  isLocationOutdated = false,
}: LiveBusMapProps) {
  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
  const [mapsAuthFailed, setMapsAuthFailed] = useState(false);
  const [selectedMarker, setSelectedMarker] = useState<SelectedMarker>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !mapsApiKey) return;
    const win = window as Window & { gm_authFailure?: () => void };
    const previousHandler = win.gm_authFailure;
    win.gm_authFailure = () => {
      setMapsAuthFailed(true);
      if (typeof previousHandler === 'function') {
        previousHandler();
      }
    };
    return () => {
      win.gm_authFailure = previousHandler;
    };
  }, [mapsApiKey]);

  const { stops: stopsWithEta } = useMemo(() => computeTripStopEtas(trip), [trip]);

  const hasDirectCoords = trip.telemetry.lat !== null && trip.telemetry.lng !== null;
  const cachedLat = cachedSnapshot?.trip.telemetry.lat ?? null;
  const cachedLng = cachedSnapshot?.trip.telemetry.lng ?? null;

  const busLatLng = useMemo(() => {
    if (hasDirectCoords && trip.telemetry.lat !== null && trip.telemetry.lng !== null) {
      return { lat: trip.telemetry.lat, lng: trip.telemetry.lng };
    }
    if (cachedLat !== null && cachedLng !== null) {
      return { lat: cachedLat, lng: cachedLng };
    }
    return null;
  }, [hasDirectCoords, trip.telemetry.lat, trip.telemetry.lng, cachedLat, cachedLng]);

  const isGreyedOut =
    isLocationOutdated ||
    !hasDirectCoords ||
    trip.telemetry.gpsFreshness.isStale ||
    trip.telemetry.health?.status === 'GPS_STALE';

  const center = useMemo(() => {
    if (busLatLng) return busLatLng;
    const myStop = highlightedStopId
      ? stopsWithEta.find((s) => s.stopId === highlightedStopId)
      : undefined;
    if (myStop) {
      return { lat: myStop.latitude, lng: myStop.longitude };
    }
    if (stopsWithEta.length > 0) {
      return { lat: stopsWithEta[0].latitude, lng: stopsWithEta[0].longitude };
    }
    return HYDERABAD_DEFAULT_CENTER;
  }, [busLatLng, stopsWithEta, highlightedStopId]);

  if (!mapsApiKey || mapsAuthFailed) {
    return (
      <CorridorFallbackMap
        trip={trip}
        stopsWithEta={stopsWithEta}
        highlightedStopId={highlightedStopId}
        busLatLng={busLatLng}
        isGreyedOut={isGreyedOut}
      />
    );
  }

  return (
    <div className="space-y-2">
      <div className="h-64 sm:h-80 w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
        <APIProvider apiKey={mapsApiKey} region="IN" language="en">
          <GoogleMap
            mapId="DEMO_MAP_ID"
            internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
            defaultCenter={center}
            defaultZoom={13}
            gestureHandling="greedy"
            mapTypeControl={false}
            streetViewControl={false}
            fullscreenControl={true}
            className="w-full h-full"
          >
            {stopsWithEta.map((stop) => {
              const isHighlighted = stop.stopId === highlightedStopId;
              const isPassed = stop.status === 'PASSED' || stop.status === 'COMPLETED';
              return (
                <AdvancedMarker
                  key={stop.stopId}
                  position={{ lat: stop.latitude, lng: stop.longitude }}
                  title={`#${stop.stopOrder} ${stop.stopName}`}
                  onClick={() => setSelectedMarker({ kind: 'STOP', stop })}
                >
                  <Pin
                    background={isHighlighted ? '#d97706' : isPassed ? '#64748b' : '#0f766e'}
                    borderColor="#ffffff"
                    glyphColor="#ffffff"
                    glyphText={String(stop.stopOrder)}
                  />
                </AdvancedMarker>
              );
            })}

            {busLatLng && (
              <AdvancedMarker
                position={busLatLng}
                title={`Bus ${trip.bus.fleetNumber} (${trip.routeCode})${
                  isGreyedOut ? ' · Last known' : ''
                }`}
                onClick={() => setSelectedMarker({ kind: 'BUS' })}
              >
                <div
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-full border-2 border-white shadow-md text-[11px] font-mono font-semibold ${
                    isGreyedOut
                      ? 'bg-slate-500 text-slate-100 opacity-85'
                      : 'bg-slate-900 text-white'
                  }`}
                >
                  <Bus
                    className={`w-3.5 h-3.5 ${isGreyedOut ? 'text-slate-200' : 'text-teal-300'}`}
                    aria-hidden="true"
                  />
                  <span>{trip.bus.fleetNumber}</span>
                  {trip.telemetry.health && trip.telemetry.health.status !== 'OK' && (
                    <span className="text-[10px] text-amber-300">
                      · {trip.telemetry.health.status}
                    </span>
                  )}
                </div>
              </AdvancedMarker>
            )}

            {selectedMarker?.kind === 'BUS' && busLatLng && (
              <InfoWindow position={busLatLng} onCloseClick={() => setSelectedMarker(null)}>
                <div className="text-xs text-slate-900 space-y-1 p-0.5">
                  <div className="font-semibold">
                    Bus {trip.bus.fleetNumber} ({trip.bus.publicCode})
                    {isGreyedOut ? ' · Last known' : ''}
                  </div>
                  <div className="text-slate-600">
                    {trip.routeCode} · {trip.telemetry.gpsFreshness.state}
                    {trip.telemetry.gpsFreshness.ageSeconds !== null
                      ? ` (${trip.telemetry.gpsFreshness.ageSeconds}s ago)`
                      : ''}
                  </div>
                  {trip.telemetry.health && (
                    <div className="font-mono text-slate-700">
                      Health: {trip.telemetry.health.label}
                    </div>
                  )}
                  {trip.telemetry.speedMps !== null && (
                    <div className="font-mono tabular-nums text-slate-700">
                      Speed: {(trip.telemetry.speedMps * 3.6).toFixed(0)} km/h
                    </div>
                  )}
                </div>
              </InfoWindow>
            )}

            {selectedMarker?.kind === 'STOP' && (
              <InfoWindow
                position={{
                  lat: selectedMarker.stop.latitude,
                  lng: selectedMarker.stop.longitude,
                }}
                onCloseClick={() => setSelectedMarker(null)}
              >
                <div className="text-xs text-slate-900 space-y-1 p-0.5">
                  <div className="font-semibold flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                    <span>
                      #{selectedMarker.stop.stopOrder} {selectedMarker.stop.stopName}
                    </span>
                  </div>
                  <div className="text-slate-600 font-mono tabular-nums">
                    {selectedMarker.stop.etaMinutes !== null
                      ? selectedMarker.stop.etaMinutes === 0
                        ? 'At stop / Passed'
                        : `ETA ~${selectedMarker.stop.etaMinutes} min · ${formatIstShortTime(selectedMarker.stop.estimatedArrivalAt)} IST`
                      : `Offset +${selectedMarker.stop.offsetMinutesFromStart}m`}
                    {selectedMarker.stop.distanceMeters !== null
                      ? ` · ${formatEtaDistance(selectedMarker.stop.distanceMeters)}`
                      : ''}
                  </div>
                </div>
              </InfoWindow>
            )}
          </GoogleMap>
        </APIProvider>
      </div>
    </div>
  );
}
