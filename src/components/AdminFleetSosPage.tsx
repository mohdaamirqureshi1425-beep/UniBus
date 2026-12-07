import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Megaphone,
  Play,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  AdminBroadcastHistoryItem,
  AdminFleetOverviewResponse,
  AdminIncidentsResponse,
  AdminRouteRow,
  DispatchNotificationResponse,
  NotificationPriority,
} from '../lib/api.ts';
import { AdminFleetMap } from './AdminFleetMap.tsx';
import { TripReplayModal } from './TripReplayModal.tsx';

function getTodayIstString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatIstDateTime(iso: string | null): string {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatIstTime(iso: string | null): string {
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

export function AdminFleetMapPage({
  collegeId,
  onOpenSosInbox,
}: {
  collegeId: string;
  onOpenSosInbox: () => void;
}) {
  const { api } = useAuth();
  const [serviceDate, setServiceDate] = useState(getTodayIstString);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SCHEDULED' | 'COMPLETED'>(
    'ALL'
  );
  const [overview, setOverview] = useState<AdminFleetOverviewResponse | null>(null);
  const [selectedTripId, setSelectedTripId] = useState<string>('');
  const [replayTripId, setReplayTripId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadFleet = useCallback(async () => {
    if (!collegeId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminFleetOverview(collegeId, serviceDate);
      setOverview(res);
      setSelectedTripId((prev) => {
        if (prev && res.trips.some((t) => t.id === prev)) return prev;
        return res.trips.find((t) => t.status === 'ACTIVE')?.id ?? res.trips[0]?.id ?? '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load fleet overview.');
    } finally {
      setLoading(false);
    }
  }, [api, collegeId, serviceDate]);

  useEffect(() => {
    void loadFleet();
  }, [loadFleet]);

  useEffect(() => {
    if (!collegeId) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void loadFleet();
    }, 20_000);
    return () => clearInterval(timer);
  }, [collegeId, loadFleet]);

  const visibleTrips = (overview?.trips ?? []).filter(
    (t) => statusFilter === 'ALL' || t.status === statusFilter
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Live Fleet Map</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Driver phone GPS positions, occupancy, and live telemetry across active routes (IST).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="Service date"
            value={serviceDate}
            onChange={(e) => setServiceDate(e.target.value)}
            className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white text-slate-800"
          />
          <button
            type="button"
            onClick={() => void loadFleet()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {overview && overview.summary.openIncidentsCount > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-red-900">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-semibold tabular-nums">
                {overview.summary.openIncidentsCount}
              </span>{' '}
              open or acknowledged SOS incident(s) require attention.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSosInbox}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
          >
            Open SOS Inbox
          </button>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-xl px-4 py-3">
          {error}
        </div>
      )}

      {/* Flat KPI strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Active Trips</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {overview?.summary.activeTrips ?? 0}
            <span className="text-sm font-normal text-slate-500">
              {' '}
              / {overview?.summary.totalTrips ?? 0}
            </span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Live Phone GPS</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-teal-700">
            {overview?.summary.liveGpsCount ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Stale / Offline GPS</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700">
            {overview?.summary.staleOrOfflineCount ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Health Alerts</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-800">
            {overview?.summary.healthAlertCount ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Open SOS / Incidents</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-700">
            {overview?.summary.openIncidentsCount ?? 0}
          </div>
        </div>
      </div>

      {/* Multi-Bus Map */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span className="font-semibold text-slate-900 text-sm">
            {overview?.college.code ?? 'Campus'} Fleet Positions
          </span>
          <span className="font-mono">
            Teal = Live GPS · Amber = Stale · Red = Open SOS · Slate = Scheduled
          </span>
        </div>

        {overview ? (
          <AdminFleetMap
            campus={overview.college}
            trips={visibleTrips}
            selectedTripId={selectedTripId || null}
            onSelectTrip={setSelectedTripId}
          />
        ) : (
          <div className="h-80 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-sm text-slate-500">
            Loading fleet map...
          </div>
        )}
      </section>

      {/* Fleet Trips Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">Trips on {serviceDate}</h2>
          <div className="flex items-center gap-1.5">
            {(['ALL', 'ACTIVE', 'SCHEDULED', 'COMPLETED'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors ${
                  statusFilter === status
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {status === 'ALL' ? 'All' : status[0] + status.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="py-2.5 px-4 font-semibold">Route</th>
                <th className="py-2.5 px-3 font-semibold">Bus</th>
                <th className="py-2.5 px-3 font-semibold">Driver</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold">GPS & Health</th>
                <th className="py-2.5 px-3 font-semibold text-right">Boarded</th>
                <th className="py-2.5 px-3 font-semibold text-right">Departure</th>
                <th className="py-2.5 px-4 font-semibold text-right">Track</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleTrips.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    No trips found for the selected filter and date.
                  </td>
                </tr>
              ) : (
                visibleTrips.map((trip) => {
                  const isSelected = trip.id === selectedTripId;
                  return (
                    <tr
                      key={trip.id}
                      onClick={() => setSelectedTripId(trip.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-slate-900">
                          {trip.routeCode} · {trip.direction === 'TO_CAMPUS' ? 'Inbound' : 'Outbound'}
                        </div>
                        <div className="text-slate-500 truncate max-w-[180px]">{trip.routeName}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-800">
                        {trip.bus.fleetNumber} · {trip.bus.publicCode}
                        {trip.isSubstituteBus && (
                          <div className="text-amber-700 font-sans">Substitute</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">
                        <div>{trip.driver.name}</div>
                        <div className="font-mono text-slate-500">{trip.driver.employeeCode}</div>
                      </td>
                      <td className="py-2.5 px-3 font-medium">
                        <span
                          className={
                            trip.status === 'ACTIVE'
                              ? 'text-teal-700'
                              : trip.status === 'COMPLETED'
                                ? 'text-slate-600'
                                : 'text-slate-800'
                          }
                        >
                          {trip.status}
                        </span>
                        {trip.openIncidents > 0 && (
                          <div className="text-red-700 font-semibold">
                            {trip.openIncidents} SOS Open
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                        <span
                          className={
                            trip.telemetry.gpsFreshness.state === 'LIVE'
                              ? 'text-emerald-700'
                              : trip.telemetry.gpsFreshness.state === 'STALE'
                                ? 'text-amber-700'
                                : 'text-slate-500'
                          }
                        >
                          {trip.telemetry.gpsFreshness.state}
                        </span>
                        {trip.telemetry.gpsFreshness.ageSeconds !== null &&
                          ` · ${trip.telemetry.gpsFreshness.ageSeconds}s`}
                        {trip.telemetry.health && (
                          <div
                            className={`font-sans text-[11px] font-semibold ${
                              trip.telemetry.health.status === 'OK'
                                ? 'text-emerald-700'
                                : trip.telemetry.health.severity === 'critical'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {trip.telemetry.health.status}
                            {trip.telemetry.batteryLevel !== null &&
                            trip.telemetry.batteryLevel !== undefined
                              ? ` · Bat ${trip.telemetry.batteryLevel}%`
                              : ''}
                          </div>
                        )}
                        {trip.currentStopName && (
                          <div className="font-sans text-slate-500 truncate max-w-[150px]">
                            At: {trip.currentStopName}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {trip.boardedCount} / {trip.bus.capacity}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {formatIstTime(trip.scheduledStartAt)} IST
                        {trip.startedAt && (
                          <div className="text-slate-500">Act {formatIstTime(trip.startedAt)}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setReplayTripId(trip.id);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          <span>Replay</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {replayTripId && (
        <TripReplayModal tripId={replayTripId} onClose={() => setReplayTripId(null)} />
      )}
    </div>
  );
}

export function AdminSosBroadcastsPage({ collegeId }: { collegeId: string }) {
  const { api } = useAuth();
  const [subTab, setSubTab] = useState<'SOS' | 'BROADCASTS'>('SOS');

  // SOS Inbox state
  const [incidentFilter, setIncidentFilter] = useState<'ALL' | 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'>(
    'ALL'
  );
  const [incidentsData, setIncidentsData] = useState<AdminIncidentsResponse | null>(null);
  const [loadingIncidents, setLoadingIncidents] = useState(true);
  const [busyIncidentId, setBusyIncidentId] = useState<string | null>(null);
  const [resolutionNotesById, setResolutionNotesById] = useState<Record<string, string>>({});

  // Broadcasts state
  const [routes, setRoutes] = useState<AdminRouteRow[]>([]);
  const [history, setHistory] = useState<AdminBroadcastHistoryItem[]>([]);
  const [audience, setAudience] = useState<
    'ALL_COLLEGE' | 'ROUTE' | 'STUDENTS' | 'PARENTS' | 'DRIVERS'
  >('ALL_COLLEGE');
  const [routeId, setRouteId] = useState('');
  const [priority, setPriority] = useState<NotificationPriority>('HIGH');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [bypassQuietHours, setBypassQuietHours] = useState(true);
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [dispatchResult, setDispatchResult] = useState<DispatchNotificationResponse | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadIncidents = useCallback(async () => {
    if (!collegeId) return;
    setLoadingIncidents(true);
    try {
      const res = await api.listAdminIncidents(
        collegeId,
        incidentFilter === 'ALL' ? undefined : { status: incidentFilter }
      );
      setIncidentsData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load SOS inbox.');
    } finally {
      setLoadingIncidents(false);
    }
  }, [api, collegeId, incidentFilter]);

  const loadBroadcasts = useCallback(async () => {
    if (!collegeId) return;
    try {
      const [routesRes, histRes] = await Promise.all([
        api.listRoutes(collegeId),
        api.listAdminBroadcastHistory(collegeId, 25),
      ]);
      setRoutes(routesRes.routes);
      setHistory(histRes.history);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load broadcast history.');
    }
  }, [api, collegeId]);

  useEffect(() => {
    void loadIncidents();
  }, [loadIncidents]);

  useEffect(() => {
    void loadBroadcasts();
  }, [loadBroadcasts]);

  async function handleAcknowledge(incidentId: string) {
    setBusyIncidentId(incidentId);
    setError(null);
    setNotice(null);
    try {
      await api.acknowledgeAdminIncident(collegeId, incidentId);
      setNotice('Incident acknowledged.');
      await loadIncidents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to acknowledge incident.');
    } finally {
      setBusyIncidentId(null);
    }
  }

  async function handleCloseIncident(incidentId: string, falseAlarm: boolean) {
    if (
      !window.confirm(
        falseAlarm ? 'Mark this SOS incident as a false alarm?' : 'Mark this SOS incident as resolved?'
      )
    ) {
      return;
    }
    setBusyIncidentId(incidentId);
    setError(null);
    setNotice(null);
    try {
      await api.resolveAdminIncident(collegeId, incidentId, {
        falseAlarm,
        resolutionNotes: resolutionNotesById[incidentId] || undefined,
      });
      setNotice(falseAlarm ? 'Marked as false alarm.' : 'Incident resolved.');
      await loadIncidents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update incident.');
    } finally {
      setBusyIncidentId(null);
    }
  }

  async function handleSendBroadcast(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !body.trim()) {
      setError('Broadcast title and message are required.');
      return;
    }
    if (audience === 'ROUTE' && !routeId) {
      setError('Select a route for route-specific broadcast.');
      return;
    }
    if (!window.confirm(`Send ${priority} broadcast to ${audience}?`)) {
      return;
    }
    setSendingBroadcast(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.dispatchNotificationEvent({
        collegeId,
        event: 'broadcast',
        audience,
        routeId: audience === 'ROUTE' ? routeId : null,
        priority,
        title: title.trim(),
        body: body.trim(),
        bypassQuietHours,
      });
      setDispatchResult(res);
      setTitle('');
      setBody('');
      setNotice(`Broadcast dispatched to ${res.total} recipient(s).`);
      await loadBroadcasts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Broadcast dispatch failed.');
    } finally {
      setSendingBroadcast(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            SOS Inbox & Broadcasts
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Triage live driver SOS alerts and send push broadcasts to routes or campus audiences.
          </p>
        </div>

        <div className="inline-flex border border-slate-200 bg-white rounded-lg p-1 gap-1">
          <button
            type="button"
            onClick={() => setSubTab('SOS')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              subTab === 'SOS' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            SOS Inbox ({incidentsData?.summary.openCount ?? 0} open)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('BROADCASTS')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              subTab === 'BROADCASTS'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Broadcasts
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-xl px-4 py-3">
          {error}
        </div>
      )}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm rounded-xl px-4 py-3">
          {notice}
        </div>
      )}

      {subTab === 'SOS' ? (
        <div className="space-y-5">
          {/* SOS KPI strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Open Alerts</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-700">
                {incidentsData?.summary.openCount ?? 0}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Critical Unclosed</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-800">
                {incidentsData?.summary.criticalOpenCount ?? 0}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Acknowledged</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700">
                {incidentsData?.summary.acknowledgedCount ?? 0}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-medium text-slate-500">Resolved / Closed</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {incidentsData?.summary.resolvedCount ?? 0}
              </div>
            </div>
          </div>

          {/* Filter & Refresh */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(['ALL', 'OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setIncidentFilter(status)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg ${
                      incidentFilter === status
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {status === 'ALL' ? 'All' : status[0] + status.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void loadIncidents()}
                disabled={loadingIncidents}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingIncidents ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>

            <div className="divide-y divide-slate-200">
              {!incidentsData || incidentsData.incidents.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No SOS or incident reports match this filter.
                </div>
              ) : (
                incidentsData.incidents.map((inc) => {
                  const isClosed = inc.status === 'RESOLVED' || inc.status === 'FALSE_ALARM';
                  const mapsLink =
                    inc.latitude !== null && inc.longitude !== null
                      ? `https://www.google.com/maps/search/?api=1&query=${inc.latitude},${inc.longitude}`
                      : null;

                  return (
                    <div key={inc.id} className="p-4 sm:p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                            <span
                              className={
                                inc.severity === 'CRITICAL'
                                  ? 'text-red-700'
                                  : inc.severity === 'HIGH'
                                    ? 'text-amber-700'
                                    : 'text-slate-700'
                              }
                            >
                              {inc.type} · {inc.severity}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span
                              className={
                                inc.status === 'OPEN'
                                  ? 'text-red-700'
                                  : inc.status === 'ACKNOWLEDGED'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }
                            >
                              {inc.status}
                            </span>
                            {inc.routeCode && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span className="font-mono text-slate-800">{inc.routeCode}</span>
                              </>
                            )}
                            {inc.busFleetNumber && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span className="font-mono text-slate-700">
                                  Bus {inc.busFleetNumber}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-sm text-slate-900">{inc.description}</p>
                          <div className="text-xs text-slate-500 font-mono tabular-nums">
                            Reported by {inc.reportedBy.fullName}
                            {inc.reportedBy.phoneE164 ? ` (${inc.reportedBy.phoneE164})` : ''} ·{' '}
                            {formatIstDateTime(inc.createdAt)} IST
                          </div>
                        </div>

                        {mapsLink && (
                          <a
                            href={mapsLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 border border-teal-200 bg-teal-50 rounded-lg hover:bg-teal-100 shrink-0"
                          >
                            <span>View GPS Pin</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>

                      {(inc.acknowledgedAt || inc.resolvedAt || inc.resolutionNotes) && (
                        <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 space-y-0.5">
                          {inc.acknowledgedAt && (
                            <div>
                              Acknowledged by {inc.acknowledgedByName ?? 'Admin'} at{' '}
                              <span className="font-mono">{formatIstDateTime(inc.acknowledgedAt)}</span>
                            </div>
                          )}
                          {inc.resolvedAt && (
                            <div>
                              Closed by {inc.resolvedByName ?? 'Admin'} at{' '}
                              <span className="font-mono">{formatIstDateTime(inc.resolvedAt)}</span>
                            </div>
                          )}
                          {inc.resolutionNotes && (
                            <div className="text-slate-800">Notes: {inc.resolutionNotes}</div>
                          )}
                        </div>
                      )}

                      {!isClosed && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            placeholder="Resolution / dispatch notes (optional)"
                            value={resolutionNotesById[inc.id] ?? ''}
                            onChange={(e) =>
                              setResolutionNotesById((prev) => ({
                                ...prev,
                                [inc.id]: e.target.value,
                              }))
                            }
                            className="flex-1 min-w-[200px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                          {inc.status === 'OPEN' && (
                            <button
                              type="button"
                              disabled={busyIncidentId === inc.id}
                              onClick={() => void handleAcknowledge(inc.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-amber-300 bg-amber-50 text-amber-900 rounded-lg hover:bg-amber-100 disabled:opacity-50"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Acknowledge</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyIncidentId === inc.id}
                            onClick={() => void handleCloseIncident(inc.id, false)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Resolve</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyIncidentId === inc.id}
                            onClick={() => void handleCloseIncident(inc.id, true)}
                            className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                          >
                            False Alarm
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Broadcast Composer */}
          <form
            onSubmit={handleSendBroadcast}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 self-start"
          >
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Megaphone className="w-4 h-4 text-teal-700" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900">Send Push Broadcast</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Audience</label>
                <select
                  value={audience}
                  onChange={(e) =>
                    setAudience(
                      e.target.value as
                        | 'ALL_COLLEGE'
                        | 'ROUTE'
                        | 'STUDENTS'
                        | 'PARENTS'
                        | 'DRIVERS'
                    )
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ALL_COLLEGE">All College Users</option>
                  <option value="ROUTE">Specific Route Riders & Parents</option>
                  <option value="STUDENTS">All Students</option>
                  <option value="PARENTS">All Parents</option>
                  <option value="DRIVERS">All Drivers</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as NotificationPriority)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">High</option>
                  <option value="CRITICAL">Critical Emergency</option>
                </select>
              </div>
            </div>

            {audience === 'ROUTE' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Route</label>
                <select
                  value={routeId}
                  onChange={(e) => setRouteId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select route...</option>
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {r.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
              <input
                type="text"
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Exam Special Buses Departing at 16:30 IST"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Message</label>
              <textarea
                rows={4}
                maxLength={500}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write clear instructions for students, parents, or drivers..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={bypassQuietHours}
                onChange={(e) => setBypassQuietHours(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Bypass recipient quiet hours for urgent delivery</span>
            </label>

            <button
              type="submit"
              disabled={sendingBroadcast}
              className="w-full min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
            >
              {sendingBroadcast ? 'Dispatching FCM Broadcast...' : 'Send Broadcast Now'}
            </button>

            {dispatchResult && (
              <div className="text-xs font-mono tabular-nums text-slate-600 border-t border-slate-100 pt-3">
                Targeted {dispatchResult.total} · Sent {dispatchResult.sentCount} · Suppressed{' '}
                {dispatchResult.suppressedCount} · Failed {dispatchResult.failedCount}
              </div>
            )}
          </form>

          {/* Broadcast History */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Recent Dispatch Log</h2>
              <button
                type="button"
                onClick={() => void loadBroadcasts()}
                className="text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Refresh
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {history.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No broadcasts or operational push batches dispatched yet.
                </div>
              ) : (
                history.map((item) => (
                  <div key={item.batchKey} className="p-4 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">{item.title}</span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {formatIstDateTime(item.createdAt)} IST
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{item.body}</p>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500">
                      {item.eventType}
                      {item.routeCode ? ` · Route ${item.routeCode}` : ' · Campus-wide'} ·{' '}
                      {item.totalRecipients} targeted · {item.sentCount} sent ·{' '}
                      {item.suppressedCount} suppressed
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
