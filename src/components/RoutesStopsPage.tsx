import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Edit2, ListOrdered, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  AdminBusRow,
  AdminDriverOption,
  AdminRouteRow,
  AdminStopRow,
} from '../lib/api.ts';

type SubTab = 'ROUTES' | 'STOPS';

interface DraftSequenceItem {
  stopId: string;
  stopCode: string;
  stopName: string;
  offsetMinutesFromStart: number;
  isPickupAllowed: boolean;
  isDropAllowed: boolean;
}

export function RoutesStopsPage({ collegeId }: { collegeId: string }) {
  const { api } = useAuth();
  const [subTab, setSubTab] = useState<SubTab>('ROUTES');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [routes, setRoutes] = useState<AdminRouteRow[]>([]);
  const [stops, setStops] = useState<AdminStopRow[]>([]);
  const [buses, setBuses] = useState<AdminBusRow[]>([]);
  const [drivers, setDrivers] = useState<AdminDriverOption[]>([]);

  // Route form state
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [routeCode, setRouteCode] = useState('');
  const [routeName, setRouteName] = useState('');
  const [routeDirection, setRouteDirection] = useState<'TO_CAMPUS' | 'FROM_CAMPUS'>('TO_CAMPUS');
  const [defaultBusId, setDefaultBusId] = useState('');
  const [defaultDriverId, setDefaultDriverId] = useState('');
  const [graceOverrideInput, setGraceOverrideInput] = useState('');

  // Stop form state
  const [editingStopId, setEditingStopId] = useState<string | null>(null);
  const [stopCode, setStopCode] = useState('');
  const [stopName, setStopName] = useState('');
  const [stopLandmark, setStopLandmark] = useState('');
  const [stopLat, setStopLat] = useState('17.440100');
  const [stopLng, setStopLng] = useState('78.348900');
  const [stopRadius, setStopRadius] = useState('100');

  // Sequence modal state
  const [seqRoute, setSeqRoute] = useState<AdminRouteRow | null>(null);
  const [seqItems, setSeqItems] = useState<DraftSequenceItem[]>([]);
  const [addStopId, setAddStopId] = useState('');

  const loadAll = useCallback(async () => {
    if (!collegeId) return;
    setLoading(true);
    setError(null);
    try {
      const [rRes, sRes, bRes, dRes] = await Promise.all([
        api.listRoutes(collegeId),
        api.listStops(collegeId),
        api.listBuses(collegeId),
        api.listAdminDrivers(collegeId),
      ]);
      setRoutes(rRes.routes);
      setStops(sRes.stops);
      setBuses(bRes.buses);
      setDrivers(dRes.drivers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load routes and stops');
    } finally {
      setLoading(false);
    }
  }, [api, collegeId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const resetRouteForm = () => {
    setEditingRouteId(null);
    setRouteCode('');
    setRouteName('');
    setRouteDirection('TO_CAMPUS');
    setDefaultBusId('');
    setDefaultDriverId('');
    setGraceOverrideInput('');
  };

  const resetStopForm = () => {
    setEditingStopId(null);
    setStopCode('');
    setStopName('');
    setStopLandmark('');
    setStopLat('17.440100');
    setStopLng('78.348900');
    setStopRadius('100');
  };

  const handleSaveRoute = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const parsedGrace = graceOverrideInput.trim()
        ? Math.min(60, Math.max(1, Math.round(Number(graceOverrideInput.trim()))))
        : null;
      if (editingRouteId) {
        await api.updateRoute(editingRouteId, {
          collegeId,
          code: routeCode,
          name: routeName,
          direction: routeDirection,
          defaultBusId: defaultBusId || null,
          defaultDriverId: defaultDriverId || null,
          boardingGraceMinutesOverride: Number.isFinite(parsedGrace as number) ? parsedGrace : null,
        });
      } else {
        await api.createRoute({
          collegeId,
          code: routeCode,
          name: routeName,
          direction: routeDirection,
          defaultBusId: defaultBusId || null,
          defaultDriverId: defaultDriverId || null,
          boardingGraceMinutesOverride: Number.isFinite(parsedGrace as number) ? parsedGrace : null,
        });
      }
      resetRouteForm();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save route');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRoute = async (routeId: string) => {
    if (!window.confirm('Delete this route? This may affect linked stops and schedules.')) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteRoute(collegeId, routeId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete route');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveStop = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payload = {
        collegeId,
        code: stopCode,
        name: stopName,
        landmark: stopLandmark.trim() || null,
        latitude: Number(stopLat),
        longitude: Number(stopLng),
        geofenceRadiusM: Number(stopRadius) || 100,
      };
      if (editingStopId) {
        await api.updateStop(editingStopId, payload);
      } else {
        await api.createStop(payload);
      }
      resetStopForm();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save stop');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteStop = async (stopId: string) => {
    if (!window.confirm('Delete this boarding stop?')) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteStop(collegeId, stopId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete stop');
    } finally {
      setBusy(false);
    }
  };

  const openSequenceEditor = (route: AdminRouteRow) => {
    setSeqRoute(route);
    setSeqItems(
      route.stops.map((s) => ({
        stopId: s.stopId,
        stopCode: s.stopCode,
        stopName: s.stopName,
        offsetMinutesFromStart: s.offsetMinutesFromStart,
        isPickupAllowed: s.isPickupAllowed,
        isDropAllowed: s.isDropAllowed,
      }))
    );
    setAddStopId('');
  };

  const handleAddStopToSequence = () => {
    if (!addStopId) return;
    if (seqItems.some((item) => item.stopId === addStopId)) return;
    const stop = stops.find((s) => s.id === addStopId);
    if (!stop) return;
    const lastOffset = seqItems[seqItems.length - 1]?.offsetMinutesFromStart ?? -10;
    setSeqItems([
      ...seqItems,
      {
        stopId: stop.id,
        stopCode: stop.code,
        stopName: stop.name,
        offsetMinutesFromStart: Math.max(0, lastOffset + 10),
        isPickupAllowed: true,
        isDropAllowed: true,
      },
    ]);
    setAddStopId('');
  };

  const moveSeqItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= seqItems.length) return;
    const next = [...seqItems];
    const [removed] = next.splice(index, 1);
    next.splice(target, 0, removed);
    setSeqItems(next);
  };

  const handleSaveSequence = async () => {
    if (!seqRoute) return;
    setBusy(true);
    setError(null);
    try {
      await api.setRouteStopsSequence(seqRoute.id, {
        collegeId,
        stops: seqItems.map((item) => ({
          stopId: item.stopId,
          offsetMinutesFromStart: item.offsetMinutesFromStart,
          isPickupAllowed: item.isPickupAllowed,
          isDropAllowed: item.isDropAllowed,
        })),
      });
      setSeqRoute(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save route stop sequence');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Routes & Stops</h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage Hyderabad bus routes, boarding stops, and ordered stop sequences with offsets.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('ROUTES')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'ROUTES'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Routes ({routes.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('STOPS')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'STOPS'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Stops Master ({stops.length})
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="border border-red-200 bg-red-50 text-red-800 rounded-lg px-4 py-3 text-sm">
          {error}
        </div>
      )}

      {subTab === 'ROUTES' ? (
        <div className="space-y-6">
          {/* Route Create/Edit Form */}
          <form
            onSubmit={handleSaveRoute}
            className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-4 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Route Code</label>
              <input
                type="text"
                required
                value={routeCode}
                onChange={(e) => setRouteCode(e.target.value)}
                placeholder="R01-KPHB"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Route Name</label>
              <input
                type="text"
                required
                value={routeName}
                onChange={(e) => setRouteName(e.target.value)}
                placeholder="KPHB Colony to CBIT Campus"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Direction</label>
              <select
                value={routeDirection}
                onChange={(e) => setRouteDirection(e.target.value as 'TO_CAMPUS' | 'FROM_CAMPUS')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="TO_CAMPUS">To Campus</option>
                <option value="FROM_CAMPUS">From Campus</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default Bus</label>
              <select
                value={defaultBusId}
                onChange={(e) => setDefaultBusId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">None</option>
                {buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.fleetNumber} ({b.publicCode})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Grace Override (min)
              </label>
              <input
                type="number"
                min={1}
                max={60}
                value={graceOverrideInput}
                onChange={(e) => setGraceOverrideInput(e.target.value)}
                placeholder="Default"
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>{editingRouteId ? 'Update' : 'Add Route'}</span>
              </button>
              {editingRouteId && (
                <button
                  type="button"
                  onClick={resetRouteForm}
                  className="px-3 py-2 text-xs font-medium text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          {/* Routes Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-6 space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
                ))}
              </div>
            ) : routes.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No routes configured yet. Add a route above or import via CSV.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Code</th>
                      <th className="py-3 px-4">Route & Direction</th>
                      <th className="py-3 px-4">Stop Sequence</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {routes.map((route) => (
                      <tr key={route.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {route.code}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{route.name}</div>
                          <div className="text-xs text-slate-500">
                            {route.direction === 'TO_CAMPUS' ? 'Morning · To Campus' : 'Evening · From Campus'}
                            {route.isActive ? ' · Active' : ' · Inactive'}
                            {route.boardingGraceMinutesOverride != null
                              ? ` · Grace ${route.boardingGraceMinutesOverride}m`
                              : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {route.stops.length > 0 ? (
                            <span className="tabular-nums">
                              {route.stops.map((s) => `${s.stopOrder}. ${s.stopCode} (+${s.offsetMinutesFromStart}m)`).join(' → ')}
                            </span>
                          ) : (
                            <span className="text-slate-400">No stops assigned</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => openSequenceEditor(route)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md"
                          >
                            <ListOrdered className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Sequence</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRouteId(route.id);
                              setRouteCode(route.code);
                              setRouteName(route.name);
                              setRouteDirection(route.direction);
                              setDefaultBusId(route.defaultBusId ?? '');
                              setDefaultDriverId(route.defaultDriverId ?? '');
                              setGraceOverrideInput(
                                route.boardingGraceMinutesOverride != null
                                  ? String(route.boardingGraceMinutesOverride)
                                  : ''
                              );
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md"
                          >
                            <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteRoute(route.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Stop Create/Edit Form */}
          <form
            onSubmit={handleSaveStop}
            className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-4 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Stop Code</label>
              <input
                type="text"
                required
                value={stopCode}
                onChange={(e) => setStopCode(e.target.value)}
                placeholder="KPHB"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Stop Name</label>
              <input
                type="text"
                required
                value={stopName}
                onChange={(e) => setStopName(e.target.value)}
                placeholder="KPHB Metro Gate"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Latitude</label>
              <input
                type="number"
                step="0.000001"
                required
                value={stopLat}
                onChange={(e) => setStopLat(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Longitude</label>
              <input
                type="number"
                step="0.000001"
                required
                value={stopLng}
                onChange={(e) => setStopLng(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Landmark</label>
              <input
                type="text"
                value={stopLandmark}
                onChange={(e) => setStopLandmark(e.target.value)}
                placeholder="Near Metro Pillar"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>{editingStopId ? 'Update' : 'Add Stop'}</span>
              </button>
              {editingStopId && (
                <button
                  type="button"
                  onClick={resetStopForm}
                  className="px-3 py-2 text-xs font-medium text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          {/* Stops Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {stops.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No boarding stops defined yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Code</th>
                      <th className="py-3 px-4">Stop & Landmark</th>
                      <th className="py-3 px-4">Coordinates</th>
                      <th className="py-3 px-4 text-right">Radius (m)</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stops.map((stop) => (
                      <tr key={stop.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                          {stop.code}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{stop.name}</div>
                          {stop.landmark && <div className="text-xs text-slate-500">{stop.landmark}</div>}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums">
                          {stop.latitude}, {stop.longitude}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-700">
                          {stop.geofenceRadiusM}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStopId(stop.id);
                              setStopCode(stop.code);
                              setStopName(stop.name);
                              setStopLandmark(stop.landmark ?? '');
                              setStopLat(stop.latitude);
                              setStopLng(stop.longitude);
                              setStopRadius(String(stop.geofenceRadiusM));
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md"
                          >
                            <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteStop(stop.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* RouteStop Sequence Editor Modal */}
      {seqRoute && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-5 shadow-lg max-h-[90vh] flex flex-col">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Route Stop Sequence · {seqRoute.code}
                </h2>
                <p className="text-sm text-slate-500">{seqRoute.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setSeqRoute(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close sequence editor"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={addStopId}
                onChange={(e) => setAddStopId(e.target.value)}
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select stop to append...</option>
                {stops
                  .filter((s) => !seqItems.some((item) => item.stopId === s.id))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                onClick={handleAddStopToSequence}
                disabled={!addStopId}
                className="px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg whitespace-nowrap"
              >
                Append Stop
              </button>
            </div>

            <div className="flex-1 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {seqItems.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No stops in this sequence yet. Append stops above.
                </div>
              ) : (
                seqItems.map((item, idx) => (
                  <div key={item.stopId} className="p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums w-6">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 truncate">
                          {item.stopCode} — {item.stopName}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-xs text-slate-600">
                        <span>Offset (min):</span>
                        <input
                          type="number"
                          min={0}
                          value={item.offsetMinutesFromStart}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setSeqItems(
                              seqItems.map((it, i) =>
                                i === idx ? { ...it, offsetMinutesFromStart: val } : it
                              )
                            );
                          }}
                          className="w-16 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
                        />
                      </label>

                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveSeqItem(idx, -1)}
                        className="p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30 rounded"
                        aria-label="Move stop up"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === seqItems.length - 1}
                        onClick={() => moveSeqItem(idx, 1)}
                        className="p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30 rounded"
                        aria-label="Move stop down"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSeqItems(seqItems.filter((_, i) => i !== idx))}
                        className="p-1 text-red-600 hover:bg-red-50 rounded"
                        aria-label="Remove stop"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSeqRoute(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveSequence}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
              >
                {busy ? 'Saving...' : 'Save Sequence'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
