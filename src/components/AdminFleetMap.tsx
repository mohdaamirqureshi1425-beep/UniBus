import { useEffect, useMemo, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
} from '@vis.gl/react-google-maps';
import { Bus, ExternalLink, MapPin } from 'lucide-react';
import type { AdminFleetTripItem } from '../lib/api.ts';

const HYDERABAD_DEFAULT_CENTER = { lat: 17.385044, lng: 78.486671 };
const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

interface AdminFleetMapProps {
  campus: {
    code: string;
    name: string;
    campusLat: number;
    campusLng: number;
  };
  trips: AdminFleetTripItem[];
  selectedTripId: string | null;
  onSelectTrip: (tripId: string) => void;
}

function getBusMarkerBg(trip: AdminFleetTripItem): string {
  if (trip.openIncidents > 0) return '#dc2626';
  if (trip.status === 'ACTIVE') {
    const h = trip.telemetry.health?.status;
    if (h === 'GPS_STALE' || h === 'BATTERY_LOW') return '#dc2626';
    if (h === 'GPS_WEAK' || trip.telemetry.gpsFreshness.state !== 'LIVE') return '#d97706';
    return '#0f766e';
  }
  if (trip.status === 'COMPLETED') return '#334155';
  return '#64748b';
}

function getShortHealthTag(trip: AdminFleetTripItem): string | null {
  if (trip.status !== 'ACTIVE' || !trip.telemetry.health) return null;
  if (trip.telemetry.health.status === 'OK') return null;
  if (trip.telemetry.health.status === 'BATTERY_LOW') {
    return trip.telemetry.batteryLevel !== null && trip.telemetry.batteryLevel !== undefined
      ? `BAT ${trip.telemetry.batteryLevel}%`
      : 'LOW BAT';
  }
  if (trip.telemetry.health.status === 'GPS_STALE') return 'STALE';
  if (trip.telemetry.health.status === 'GPS_WEAK') return 'WEAK';
  return null;
}

function FleetSvgFallback({
  campus,
  trips,
  selectedTripId,
  onSelectTrip,
}: AdminFleetMapProps) {
  const positionedTrips = useMemo(
    () =>
      trips.map((trip) => {
        if (trip.telemetry.lat !== null && trip.telemetry.lng !== null) {
          return { trip, lat: trip.telemetry.lat, lng: trip.telemetry.lng, isFallbackPin: false };
        }
        const firstStop = trip.stops[0];
        return {
          trip,
          lat: firstStop?.latitude ?? campus.campusLat,
          lng: firstStop?.longitude ?? campus.campusLng,
          isFallbackPin: true,
        };
      }),
    [trips, campus]
  );

  const selectedTrip = trips.find((t) => t.id === selectedTripId) ?? trips[0] ?? null;

  const geometry = useMemo(() => {
    const pts: Array<{ lat: number; lng: number }> = [
      { lat: campus.campusLat, lng: campus.campusLng },
      ...positionedTrips.map((p) => ({ lat: p.lat, lng: p.lng })),
      ...(selectedTrip?.stops.map((s) => ({ lat: s.latitude, lng: s.longitude })) ?? []),
    ];

    const lats = pts.map((p) => p.lat);
    const lngs = pts.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latSpan = Math.max(maxLat - minLat, 0.015);
    const lngSpan = Math.max(maxLng - minLng, 0.015);

    const project = (lat: number, lng: number) => ({
      x: 48 + ((lng - minLng) / lngSpan) * 544,
      y: 34 + (1 - (lat - minLat) / latSpan) * 212,
    });

    return {
      campusPt: project(campus.campusLat, campus.campusLng),
      busPts: positionedTrips.map((p) => ({
        ...p,
        ...project(p.lat, p.lng),
      })),
      selectedPolyline:
        selectedTrip && selectedTrip.stops.length > 0
          ? selectedTrip.stops
              .map((s) => {
                const pt = project(s.latitude, s.longitude);
                return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
              })
              .join(' ')
          : '',
    };
  }, [campus, positionedTrips, selectedTrip]);

  const mapsUrl =
    selectedTrip && selectedTrip.telemetry.lat !== null && selectedTrip.telemetry.lng !== null
      ? `https://www.google.com/maps/search/?api=1&query=${selectedTrip.telemetry.lat},${selectedTrip.telemetry.lng}`
      : `https://www.google.com/maps/search/?api=1&query=${campus.campusLat},${campus.campusLng}`;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-900 text-slate-100 overflow-hidden">
      <div className="relative h-80 sm:h-96 w-full bg-[radial-gradient(circle_at_top,_rgba(20,184,166,0.16),_transparent_68%)]">
        <svg
          viewBox="0 0 640 280"
          className="w-full h-full"
          role="img"
          aria-label={`Fleet map overview for ${campus.code}`}
        >
          <defs>
            <pattern id="admin-fleet-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path
                d="M 32 0 L 0 0 0 32"
                fill="none"
                stroke="rgba(148,163,184,0.12)"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="640" height="280" fill="url(#admin-fleet-grid)" />

          {geometry.selectedPolyline && (
            <polyline
              fill="none"
              stroke="rgba(45, 212, 191, 0.45)"
              strokeWidth="2.5"
              strokeDasharray="5 4"
              points={geometry.selectedPolyline}
            />
          )}

          {/* Campus hub */}
          <g transform={`translate(${geometry.campusPt.x}, ${geometry.campusPt.y})`}>
            <rect
              x="-14"
              y="-14"
              width="28"
              height="28"
              rx="6"
              fill="#0f172a"
              stroke="#e2e8f0"
              strokeWidth="1.5"
            />
            <text
              textAnchor="middle"
              dy="3.5"
              fontSize="8"
              fontWeight="700"
              fill="#f8fafc"
              style={{ fontFamily: 'JetBrains Mono, monospace' }}
            >
              {campus.code.slice(0, 4)}
            </text>
          </g>

          {/* Fleet markers */}
          {geometry.busPts.map(({ trip, x, y, isFallbackPin }) => {
            const isSelected = trip.id === selectedTrip?.id;
            const fill = getBusMarkerBg(trip);
            return (
              <g
                key={trip.id}
                transform={`translate(${x}, ${y})`}
                onClick={() => onSelectTrip(trip.id)}
                className="cursor-pointer"
              >
                {isSelected && <circle r="19" fill="rgba(255,255,255,0.18)" />}
                <circle
                  r={isSelected ? 13 : 11}
                  fill={fill}
                  stroke={isSelected ? '#ffffff' : '#cbd5e1'}
                  strokeWidth={isSelected ? 2.5 : 1.5}
                  strokeDasharray={isFallbackPin ? '3 2' : undefined}
                />
                <text
                  textAnchor="middle"
                  dy="3.5"
                  fontSize="7.5"
                  fontWeight="700"
                  fill="#ffffff"
                  style={{ fontFamily: 'JetBrains Mono, monospace' }}
                >
                  {trip.bus.fleetNumber.replace(/[^A-Za-z0-9]/g, '').slice(-4) || 'BUS'}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          <div className="bg-slate-950/85 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-200">
            {campus.code} Fleet Corridor · {trips.length} trips
          </div>
          <a
            href={mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="pointer-events-auto inline-flex items-center gap-1 bg-slate-950/85 hover:bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-teal-300"
          >
            <MapPin className="w-3 h-3" aria-hidden="true" />
            <span>Open Selected in Maps</span>
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      <div className="bg-slate-950 border-t border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        {selectedTrip ? (
          <>
            <div className="min-w-0">
              <span className="font-mono font-semibold text-teal-400">
                {selectedTrip.routeCode}
              </span>{' '}
              <span className="text-white font-medium">
                Bus {selectedTrip.bus.fleetNumber} ({selectedTrip.bus.publicCode})
              </span>{' '}
              <span className="text-slate-400">
                · {selectedTrip.driver.name} · {selectedTrip.status}
              </span>
            </div>
            <div className="font-mono tabular-nums text-slate-300">
              {selectedTrip.boardedCount}/{selectedTrip.bus.capacity} boarded · GPS{' '}
              {selectedTrip.telemetry.gpsFreshness.state}
              {selectedTrip.telemetry.health ? ` · ${selectedTrip.telemetry.health.status}` : ''}
              {selectedTrip.telemetry.batteryLevel !== null &&
              selectedTrip.telemetry.batteryLevel !== undefined
                ? ` · ${selectedTrip.telemetry.batteryLevel}%`
                : ''}
            </div>
          </>
        ) : (
          <span className="text-slate-400">No trips scheduled for this date.</span>
        )}
      </div>
    </div>
  );
}

export function AdminFleetMap(props: AdminFleetMapProps) {
  const { campus, trips, selectedTripId, onSelectTrip } = props;
  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
  const [mapsAuthFailed, setMapsAuthFailed] = useState(false);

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

  const selectedTrip = useMemo(
    () => trips.find((t) => t.id === selectedTripId) ?? null,
    [trips, selectedTripId]
  );

  const center = useMemo(() => {
    if (selectedTrip && selectedTrip.telemetry.lat !== null && selectedTrip.telemetry.lng !== null) {
      return { lat: selectedTrip.telemetry.lat, lng: selectedTrip.telemetry.lng };
    }
    const firstGpsTrip = trips.find(
      (t) => t.telemetry.lat !== null && t.telemetry.lng !== null
    );
    if (firstGpsTrip && firstGpsTrip.telemetry.lat !== null && firstGpsTrip.telemetry.lng !== null) {
      return { lat: firstGpsTrip.telemetry.lat, lng: firstGpsTrip.telemetry.lng };
    }
    if (Number.isFinite(campus.campusLat) && Number.isFinite(campus.campusLng)) {
      return { lat: campus.campusLat, lng: campus.campusLng };
    }
    return HYDERABAD_DEFAULT_CENTER;
  }, [selectedTrip, trips, campus.campusLat, campus.campusLng]);

  if (!mapsApiKey || mapsAuthFailed) {
    return <FleetSvgFallback {...props} />;
  }

  return (
    <div className="h-80 sm:h-96 w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
      <APIProvider apiKey={mapsApiKey} region="IN" language="en">
        <GoogleMap
          mapId="DEMO_MAP_ID"
          internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
          defaultCenter={center}
          defaultZoom={12}
          gestureHandling="greedy"
          mapTypeControl={false}
          streetViewControl={false}
          fullscreenControl={true}
          className="w-full h-full"
        >
          {/* Campus Marker */}
          <AdvancedMarker
            position={{ lat: campus.campusLat, lng: campus.campusLng }}
            title={`${campus.code} — ${campus.name}`}
          >
            <Pin background="#0f172a" borderColor="#ffffff" glyphColor="#ffffff" glyphText="HQ" />
          </AdvancedMarker>

          {/* Selected Trip Stops */}
          {selectedTrip?.stops.map((stop) => (
            <AdvancedMarker
              key={stop.stopId}
              position={{ lat: stop.latitude, lng: stop.longitude }}
              title={`#${stop.stopOrder} ${stop.stopName}`}
            >
              <Pin
                background="#475569"
                borderColor="#ffffff"
                glyphColor="#ffffff"
                glyphText={String(stop.stopOrder)}
              />
            </AdvancedMarker>
          ))}

          {/* Fleet Bus Markers */}
          {trips.map((trip) => {
            const lat = trip.telemetry.lat ?? trip.stops[0]?.latitude ?? null;
            const lng = trip.telemetry.lng ?? trip.stops[0]?.longitude ?? null;
            if (lat === null || lng === null) return null;

            const isSelected = trip.id === selectedTripId;
            const bgColor = getBusMarkerBg(trip);
            const hasLiveCoords = trip.telemetry.lat !== null && trip.telemetry.lng !== null;
            const healthTag = getShortHealthTag(trip);

            return (
              <AdvancedMarker
                key={trip.id}
                position={{ lat, lng }}
                title={`Bus ${trip.bus.fleetNumber} · ${trip.routeCode} (${trip.status})`}
                onClick={() => onSelectTrip(trip.id)}
              >
                <div
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg text-white border-2 text-[11px] font-mono font-semibold shadow-sm ${
                    isSelected ? 'border-slate-950 ring-2 ring-teal-400' : 'border-white'
                  }`}
                  style={{ backgroundColor: bgColor }}
                >
                  <Bus className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>{trip.bus.fleetNumber}</span>
                  {healthTag && (
                    <span className="px-1 py-0.5 rounded bg-black/30 text-[9px] leading-none">
                      {healthTag}
                    </span>
                  )}
                  {!hasLiveCoords && <span className="opacity-75">*</span>}
                </div>
              </AdvancedMarker>
            );
          })}

          {selectedTrip && (selectedTrip.telemetry.lat ?? selectedTrip.stops[0]?.latitude) !== undefined && (
            <InfoWindow
              position={{
                lat: selectedTrip.telemetry.lat ?? selectedTrip.stops[0].latitude,
                lng: selectedTrip.telemetry.lng ?? selectedTrip.stops[0].longitude,
              }}
              onCloseClick={() => onSelectTrip('')}
            >
              <div className="text-xs text-slate-900 space-y-1 p-0.5 max-w-[240px]">
                <div className="font-semibold">
                  {selectedTrip.routeCode} · Bus {selectedTrip.bus.fleetNumber}
                </div>
                <div className="text-slate-600">
                  {selectedTrip.driver.name} ({selectedTrip.driver.employeeCode})
                </div>
                <div className="font-mono tabular-nums text-slate-700">
                  {selectedTrip.status} · {selectedTrip.boardedCount}/{selectedTrip.bus.capacity} boarded
                </div>
                <div className="font-mono tabular-nums text-slate-600">
                  GPS: {selectedTrip.telemetry.gpsFreshness.state}
                  {selectedTrip.telemetry.gpsFreshness.ageSeconds !== null
                    ? ` (${selectedTrip.telemetry.gpsFreshness.ageSeconds}s ago)`
                    : ''}
                  {selectedTrip.telemetry.speedMps !== null
                    ? ` · ${(selectedTrip.telemetry.speedMps * 3.6).toFixed(0)} km/h`
                    : ''}
                </div>
                {selectedTrip.telemetry.health && (
                  <div className="font-mono tabular-nums text-slate-800">
                    Health: {selectedTrip.telemetry.health.label}
                  </div>
                )}
              </div>
            </InfoWindow>
          )}
        </GoogleMap>
      </APIProvider>
    </div>
  );
}
