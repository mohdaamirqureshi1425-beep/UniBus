import { useEffect, useMemo, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import { Bus, Clock, Pause, Play, RotateCcw, Users, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { LiveStopPoint, TripTrackBoarding, TripTrackPoint, TripTrackResponse } from '../lib/api.ts';

const HYDERABAD_DEFAULT_CENTER = { lat: 17.385044, lng: 78.486671 };
const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function formatIstTime(iso: string | null | undefined): string {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatIstShort(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

interface GoogleMapsNamespace {
  maps?: {
    Polyline?: new (opts: {
      path: Array<{ lat: number; lng: number }>;
      geodesic?: boolean;
      strokeColor?: string;
      strokeOpacity?: number;
      strokeWeight?: number;
      map: unknown;
    }) => { setMap: (m: unknown) => void };
    LatLngBounds?: new () => { extend: (pt: { lat: number; lng: number }) => void };
  };
}

function TrackPolylineOverlay({ points }: { points: TripTrackPoint[] }) {
  const map = useMap();

  useEffect(() => {
    const g = (window as unknown as { google?: GoogleMapsNamespace }).google;
    if (!map || !g?.maps?.Polyline || points.length === 0) {
      return;
    }

    const path = points.map((p) => ({ lat: p.lat, lng: p.lng }));
    const polyline = new g.maps.Polyline({
      path,
      geodesic: true,
      strokeColor: '#0f766e',
      strokeOpacity: 0.9,
      strokeWeight: 4,
      map,
    });

    if (path.length >= 2 && g.maps.LatLngBounds) {
      const bounds = new g.maps.LatLngBounds();
      for (const pt of path) {
        bounds.extend(pt);
      }
      map.fitBounds(bounds as unknown as Parameters<typeof map.fitBounds>[0], 42);
    }

    return () => {
      polyline.setMap(null);
    };
  }, [map, points]);

  return null;
}

function ReplaySvgFallback({
  stops,
  points,
  activePoint,
  boardings,
}: {
  stops: LiveStopPoint[];
  points: TripTrackPoint[];
  activePoint: TripTrackPoint | null;
  boardings: TripTrackBoarding[];
}) {
  const geometry = useMemo(() => {
    const coords: Array<{ lat: number; lng: number }> = [
      ...stops.map((s) => ({ lat: s.latitude, lng: s.longitude })),
      ...points.map((p) => ({ lat: p.lat, lng: p.lng })),
    ];
    if (coords.length === 0) {
      return {
        pathPoints: '',
        traveledPoints: '',
        stopPts: [] as Array<{ stop: LiveStopPoint; x: number; y: number }>,
        activePos: null as { x: number; y: number } | null,
      };
    }

    const lats = coords.map((c) => c.lat);
    const lngs = coords.map((c) => c.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latSpan = Math.max(maxLat - minLat, 0.01);
    const lngSpan = Math.max(maxLng - minLng, 0.01);

    const project = (lat: number, lng: number) => ({
      x: 42 + ((lng - minLng) / lngSpan) * 436,
      y: 26 + (1 - (lat - minLat) / latSpan) * 188,
    });

    const activeIdx = activePoint ? points.findIndex((p) => p.id === activePoint.id) : -1;
    const projectedAll = points.map((p) => project(p.lat, p.lng));
    const pathPoints = projectedAll.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
    const traveledPoints =
      activeIdx >= 0
        ? projectedAll
            .slice(0, activeIdx + 1)
            .map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
            .join(' ')
        : '';

    return {
      pathPoints,
      traveledPoints,
      stopPts: stops.map((stop) => ({ stop, ...project(stop.latitude, stop.longitude) })),
      activePos: activePoint ? project(activePoint.lat, activePoint.lng) : null,
    };
  }, [stops, points, activePoint]);

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-900 overflow-hidden">
      <div className="h-64 sm:h-72 w-full bg-[radial-gradient(circle_at_top,_rgba(20,184,166,0.16),_transparent_68%)]">
        <svg viewBox="0 0 520 240" className="w-full h-full" role="img" aria-label="Trip track replay path">
          <defs>
            <pattern id="replay-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path
                d="M 32 0 L 0 0 0 32"
                fill="none"
                stroke="rgba(148,163,184,0.12)"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="520" height="240" fill="url(#replay-grid)" />

          {geometry.pathPoints && (
            <polyline
              fill="none"
              stroke="rgba(148,163,184,0.45)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={geometry.pathPoints}
            />
          )}

          {geometry.traveledPoints && (
            <polyline
              fill="none"
              stroke="#14b8a6"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={geometry.traveledPoints}
            />
          )}

          {geometry.stopPts.map(({ stop, x, y }) => (
            <g key={stop.stopId} transform={`translate(${x}, ${y})`}>
              <circle r="8" fill="#1e293b" stroke="#5eead4" strokeWidth="1.75" />
              <text
                textAnchor="middle"
                dy="3"
                fontSize="8"
                fontWeight="700"
                fill="#ffffff"
                style={{ fontFamily: 'JetBrains Mono, monospace' }}
              >
                {stop.stopOrder}
              </text>
            </g>
          ))}

          {geometry.activePos && (
            <g transform={`translate(${geometry.activePos.x}, ${geometry.activePos.y})`}>
              <circle r="14" fill="rgba(20, 184, 166, 0.28)" />
              <circle r="9" fill="#0f766e" stroke="#ffffff" strokeWidth="2.5" />
              <text
                textAnchor="middle"
                dy="3"
                fontSize="7"
                fontWeight="700"
                fill="#ffffff"
                style={{ fontFamily: 'JetBrains Mono, monospace' }}
              >
                BUS
              </text>
            </g>
          )}
        </svg>
      </div>
      <div className="bg-slate-950 border-t border-slate-800 px-3 py-2 text-[11px] font-mono text-slate-300 flex items-center justify-between gap-2">
        <span>{points.length} GPS breadcrumbs</span>
        <span>{boardings.length} boarding event(s)</span>
      </div>
    </div>
  );
}

export function TripReplayModal({
  tripId,
  onClose,
}: {
  tripId: string;
  onClose: () => void;
}) {
  const { api } = useAuth();
  const [data, setData] = useState<TripTrackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const [selectedStop, setSelectedStop] = useState<LiveStopPoint | null>(null);
  const [mapsAuthFailed, setMapsAuthFailed] = useState(false);

  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPlaying(false);
    setCursor(0);

    api
      .getTripTrack(tripId)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setCursor(res.points.length > 0 ? 0 : 0);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load trip track history.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [api, tripId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !mapsApiKey) return;
    const win = window as Window & { gm_authFailure?: () => void };
    const previous = win.gm_authFailure;
    win.gm_authFailure = () => {
      setMapsAuthFailed(true);
      if (typeof previous === 'function') previous();
    };
    return () => {
      win.gm_authFailure = previous;
    };
  }, [mapsApiKey]);

  const points = data?.points ?? [];
  const activePoint = points[cursor] ?? points[points.length - 1] ?? null;

  useEffect(() => {
    if (!playing || points.length <= 1) return;
    const stepMs = Math.max(120, Math.round(650 / speed));
    const timer = window.setInterval(() => {
      setCursor((prev) => {
        if (prev >= points.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [playing, speed, points.length]);

  const mapCenter = useMemo(() => {
    if (activePoint) return { lat: activePoint.lat, lng: activePoint.lng };
    if (points.length > 0) return { lat: points[0].lat, lng: points[0].lng };
    if (data?.stops[0]) return { lat: data.stops[0].latitude, lng: data.stops[0].longitude };
    return HYDERABAD_DEFAULT_CENTER;
  }, [activePoint, points, data?.stops]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Trip GPS replay"
    >
      <div className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-xl">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-4 sm:px-5 py-3.5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-mono font-semibold text-teal-700">
              {data ? `${data.trip.routeCode} · Bus ${data.trip.busFleetNumber}` : 'Trip Track Replay'}
            </div>
            <h2 className="text-base font-bold text-slate-900 truncate">
              {data ? `${data.trip.routeName} (${data.trip.serviceDate})` : 'Loading track...'}
            </h2>
            {data && (
              <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {data.trip.direction === 'TO_CAMPUS' ? 'Morning Inbound' : 'Evening Outbound'} ·{' '}
                {data.trip.status} · Driver: {data.trip.driverName}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close trip replay"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Loading GPS breadcrumbs and boarding timestamps...
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          ) : data ? (
            <>
              {/* Map View */}
              {!mapsApiKey || mapsAuthFailed ? (
                <ReplaySvgFallback
                  stops={data.stops}
                  points={points}
                  activePoint={activePoint}
                  boardings={data.boardings}
                />
              ) : (
                <div className="h-64 sm:h-80 w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <APIProvider apiKey={mapsApiKey} region="IN" language="en">
                    <GoogleMap
                      mapId="DEMO_MAP_ID"
                      internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
                      defaultCenter={mapCenter}
                      defaultZoom={13}
                      gestureHandling="greedy"
                      mapTypeControl={false}
                      streetViewControl={false}
                      fullscreenControl={true}
                      className="w-full h-full"
                    >
                      <TrackPolylineOverlay points={points} />

                      {data.stops.map((stop) => (
                        <AdvancedMarker
                          key={stop.stopId}
                          position={{ lat: stop.latitude, lng: stop.longitude }}
                          title={`#${stop.stopOrder} ${stop.stopName}`}
                          onClick={() => setSelectedStop(stop)}
                        >
                          <Pin
                            background="#334155"
                            borderColor="#ffffff"
                            glyphColor="#ffffff"
                            glyphText={String(stop.stopOrder)}
                          />
                        </AdvancedMarker>
                      ))}

                      {activePoint && (
                        <AdvancedMarker
                          position={{ lat: activePoint.lat, lng: activePoint.lng }}
                          title={`${data.trip.busFleetNumber} at ${formatIstTime(activePoint.capturedAt)}`}
                        >
                          <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-teal-700 text-white border-2 border-white shadow-md text-[11px] font-mono font-semibold">
                            <Bus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{data.trip.busFleetNumber}</span>
                          </div>
                        </AdvancedMarker>
                      )}

                      {selectedStop && (
                        <InfoWindow
                          position={{ lat: selectedStop.latitude, lng: selectedStop.longitude }}
                          onCloseClick={() => setSelectedStop(null)}
                        >
                          <div className="text-xs text-slate-900 p-0.5 space-y-0.5">
                            <div className="font-semibold">
                              #{selectedStop.stopOrder} {selectedStop.stopName}
                            </div>
                            <div className="font-mono text-slate-600">
                              Scheduled offset: +{selectedStop.offsetMinutesFromStart}m
                            </div>
                          </div>
                        </InfoWindow>
                      )}
                    </GoogleMap>
                  </APIProvider>
                </div>
              )}

              {/* Scrubber & Playback Controls */}
              <section className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                {points.length === 0 ? (
                  <div className="text-xs text-slate-600 text-center py-2">
                    No GPS breadcrumbs recorded for this trip yet.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (cursor >= points.length - 1) setCursor(0);
                            setPlaying((p) => !p);
                          }}
                          disabled={points.length <= 1}
                          className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-50"
                        >
                          {playing ? (
                            <>
                              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Pause</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Play</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setPlaying(false);
                            setCursor(0);
                          }}
                          aria-label="Reset replay to start"
                          className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Reset</span>
                        </button>

                        <div className="inline-flex border border-slate-300 rounded-xl overflow-hidden bg-white">
                          {([1, 2, 4] as const).map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setSpeed(s)}
                              className={`min-h-[40px] px-2.5 text-xs font-mono font-semibold ${
                                speed === s ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {s}x
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="font-mono tabular-nums text-slate-700">
                        {activePoint ? (
                          <span>
                            {formatIstTime(activePoint.capturedAt)} IST ·{' '}
                            {activePoint.speedMps !== null
                              ? `${Math.round(activePoint.speedMps * 3.6)} km/h`
                              : '-- km/h'}
                            {activePoint.batteryLevel !== null ? ` · ${activePoint.batteryLevel}%` : ''}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <input
                        type="range"
                        aria-label="Trip timeline scrubber"
                        min={0}
                        max={Math.max(0, points.length - 1)}
                        value={cursor}
                        onChange={(e) => {
                          setPlaying(false);
                          setCursor(Number(e.target.value));
                        }}
                        className="w-full accent-teal-700 cursor-pointer"
                      />
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                        <span>Start: {formatIstShort(points[0]?.capturedAt)} IST</span>
                        <span>
                          Point {cursor + 1} / {points.length}
                        </span>
                        <span>End: {formatIstShort(points[points.length - 1]?.capturedAt)} IST</span>
                      </div>
                    </div>
                  </>
                )}
              </section>

              {/* Stop Markers & Boarding Timestamps */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <section className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Clock className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                    <span>Route Stops ({data.stops.length})</span>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-52 overflow-y-auto">
                    {data.stops.map((stop) => (
                      <div key={stop.stopId} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-800 truncate">
                          <span className="font-mono text-slate-500 mr-1">#{stop.stopOrder}</span>
                          {stop.stopName}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 shrink-0">
                          +{stop.offsetMinutesFromStart}m
                        </span>
                      </div>
                    ))}
                    {data.stops.length === 0 && (
                      <div className="py-2 text-xs text-slate-500">No stops configured.</div>
                    )}
                  </div>
                </section>

                <section className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Users className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                    <span>Boardings ({data.boardings.length})</span>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-52 overflow-y-auto">
                    {data.boardings.map((b) => (
                      <div key={b.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">
                            {b.studentName}{' '}
                            <span className="font-mono text-slate-500">({b.rollNumber})</span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {b.stopName ?? 'Stop n/a'} · {b.method}
                            {b.isBoardedLate ? ' · Boarded Late' : ''}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-slate-700 shrink-0">
                          {formatIstShort(b.boardedAt)} IST
                        </span>
                      </div>
                    ))}
                    {data.boardings.length === 0 && (
                      <div className="py-2 text-xs text-slate-500">No boardings visible on this trip.</div>
                    )}
                  </div>
                </section>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
