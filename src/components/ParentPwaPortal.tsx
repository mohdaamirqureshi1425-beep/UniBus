import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Bus,
  CalendarOff,
  History,
  MapPin,
  Play,
  RefreshCw,
  Star,
  Users,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  LiveTripRow,
  ParentAbsenceHistoryEntry,
  ParentBoardingHistoryEntry,
  ParentFacingBoardingStatus,
  ParentLinkedStudentStatus,
  RiderPreferences,
  RiderRouteOption,
} from '../lib/api.ts';
import {
  computeTripStopEtas,
  formatEtaDistance,
  formatIstShortTime,
} from '../lib/eta.ts';
import {
  loadLatestCachedTripByRoute,
  loadTripSnapshot,
  saveTripSnapshot,
} from '../lib/tripCache.ts';
import { LiveBusMap } from './LiveBusMap.tsx';
import { TripReplayModal } from './TripReplayModal.tsx';
import { EmptyState } from './EmptyState.tsx';
import { useI18n } from '../i18n/index.tsx';

type ParentTab = 'KIDS' | 'MAP' | 'HISTORY';

function getNameInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'S';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function parseParentSearchParams(): {
  tab: ParentTab | null;
  studentId: string | null;
  tripId: string | null;
} {
  if (typeof window === 'undefined') return { tab: null, studentId: null, tripId: null };
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get('tab')?.toUpperCase();
  const tab: ParentTab | null =
    rawTab === 'KIDS' || rawTab === 'MAP' || rawTab === 'HISTORY' ? rawTab : null;
  const studentId = params.get('studentId')?.trim() || null;
  const tripId = params.get('tripId')?.trim() || null;
  return { tab, studentId, tripId };
}

function formatIstFull(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatStatusLabel(status: ParentFacingBoardingStatus): string {
  switch (status) {
    case 'BOARDED':
      return 'BOARDED';
    case 'ALIGHTED':
      return 'ALIGHTED';
    case 'ABSENT_TODAY':
      return 'ABSENT TODAY';
    case 'NOT_BOARDED_YET':
      return 'TRIP ACTIVE · NOT BOARDED YET';
    case 'TRIP_NOT_STARTED':
      return 'TRIP NOT STARTED';
    case 'TRIP_COMPLETED_MISSED':
      return 'TRIP COMPLETED · NOT BOARDED';
  }
}

function statusTextClass(status: ParentFacingBoardingStatus): string {
  if (status === 'BOARDED' || status === 'ALIGHTED') return 'text-emerald-700';
  if (status === 'ABSENT_TODAY') return 'text-amber-700';
  if (status === 'TRIP_COMPLETED_MISSED') return 'text-red-700';
  return 'text-slate-800';
}

export function ParentPwaPortal() {
  const { api, session } = useAuth();
  const { t } = useI18n();
  const initialQuery = useMemo(() => parseParentSearchParams(), []);
  const [activeTab, setActiveTab] = useState<ParentTab>(initialQuery.tab ?? 'KIDS');

  const [serviceDate, setServiceDate] = useState('');
  const [students, setStudents] = useState<ParentLinkedStudentStatus[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState(initialQuery.studentId ?? '');
  const pendingDeepStudentIdRef = useRef<string | null>(initialQuery.studentId);
  const pendingDeepTripIdRef = useRef<string | null>(initialQuery.tripId);

  const [trips, setTrips] = useState<LiveTripRow[]>([]);
  const [selectedTripId, setSelectedTripId] = useState(initialQuery.tripId ?? '');
  const [liveFetchFailed, setLiveFetchFailed] = useState(false);
  const [replayTripId, setReplayTripId] = useState<string | null>(null);

  const [historyDays, setHistoryDays] = useState<7 | 14 | 30>(14);
  const [historyRows, setHistoryRows] = useState<ParentBoardingHistoryEntry[]>([]);
  const [absenceRows, setAbsenceRows] = useState<ParentAbsenceHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [prefs, setPrefs] = useState<RiderPreferences | null>(null);
  const [availableRoutes, setAvailableRoutes] = useState<RiderRouteOption[]>([]);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busyStudentId, setBusyStudentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Sync deep-link query params on browser navigation / notification tap
  useEffect(() => {
    const syncFromUrl = () => {
      const parsed = parseParentSearchParams();
      if (parsed.tab) setActiveTab(parsed.tab);
      if (parsed.studentId) {
        pendingDeepStudentIdRef.current = parsed.studentId;
        setSelectedStudentId(parsed.studentId);
      }
      if (parsed.tripId) {
        pendingDeepTripIdRef.current = parsed.tripId;
        setSelectedTripId(parsed.tripId);
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, []);

  const loadTodayData = useCallback(async () => {
    try {
      const [statusRes, liveOutcome, prefRes] = await Promise.all([
        api.getParentBoardingStatus(),
        api
          .listLiveTrips()
          .then((res) => ({ ok: true as const, res }))
          .catch(() => ({ ok: false as const, res: null })),
        api.getRiderPreferences().catch(() => null),
      ]);
      setServiceDate(statusRes.serviceDate);
      setStudents(statusRes.students);
      if (liveOutcome.ok) {
        setTrips(liveOutcome.res.trips);
        setLiveFetchFailed(false);
      } else {
        setLiveFetchFailed(true);
      }
      if (prefRes) {
        setPrefs(prefRes.preferences);
        setAvailableRoutes(prefRes.availableRoutes);
      }
      setError(null);
    } catch (err) {
      setLiveFetchFailed(true);
      setError(err instanceof Error ? err.message : 'Unable to load parent portal.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  const loadHistory = useCallback(
    async (studentFilterId?: string, days = historyDays) => {
      setHistoryLoading(true);
      try {
        const res = await api.getParentBoardingHistory({
          studentId: studentFilterId || undefined,
          days,
        });
        setHistoryRows(res.history);
        setAbsenceRows(res.absences);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load boarding history.');
      } finally {
        setHistoryLoading(false);
      }
    },
    [api, historyDays]
  );

  const [confirmAbsentStudentId, setConfirmAbsentStudentId] = useState<string | null>(null);

  useEffect(() => {
    void loadTodayData();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void loadTodayData();
    }, 15_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadTodayData();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [loadTodayData]);

  useEffect(() => {
    if (students.length === 0) return;
    const requested = pendingDeepStudentIdRef.current;
    if (requested && students.some((s) => s.student.id === requested)) {
      setSelectedStudentId(requested);
      pendingDeepStudentIdRef.current = null;
      return;
    }
    if (!students.some((s) => s.student.id === selectedStudentId)) {
      setSelectedStudentId(students[0].student.id);
    }
  }, [students, selectedStudentId]);

  useEffect(() => {
    if (activeTab === 'HISTORY') {
      void loadHistory(selectedStudentId || undefined, historyDays);
    }
  }, [activeTab, selectedStudentId, historyDays, loadHistory]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.student.id === selectedStudentId) ?? students[0] ?? null,
    [students, selectedStudentId]
  );

  // Match trip belonging to selected child's route or deep-linked trip
  useEffect(() => {
    if (trips.length === 0) return;
    const requestedTripId = pendingDeepTripIdRef.current;
    if (requestedTripId && trips.some((t) => t.id === requestedTripId)) {
      setSelectedTripId(requestedTripId);
      pendingDeepTripIdRef.current = null;
      return;
    }
    const childRouteId = selectedStudent?.student.assignedRoute?.id;
    const exists = trips.some((t) => t.id === selectedTripId);
    if (!exists || (childRouteId && !trips.some((t) => t.id === selectedTripId && t.routeId === childRouteId))) {
      const preferred =
        (childRouteId
          ? trips.find((t) => t.routeId === childRouteId && t.status === 'ACTIVE') ??
            trips.find((t) => t.routeId === childRouteId)
          : undefined) ??
        trips.find((t) => t.status === 'ACTIVE') ??
        trips[0];
      setSelectedTripId(preferred.id);
    }
  }, [trips, selectedTripId, selectedStudent?.student.assignedRoute?.id]);

  const selectedLiveTrip = useMemo(
    () => trips.find((t) => t.id === selectedTripId) ?? null,
    [trips, selectedTripId]
  );

  const cachedFallback = useMemo(() => {
    if (selectedLiveTrip) {
      return (
        loadTripSnapshot(selectedLiveTrip.id) ??
        loadLatestCachedTripByRoute(selectedLiveTrip.routeId)
      );
    }
    const childRouteId = selectedStudent?.student.assignedRoute?.id;
    const childTripId = selectedStudent?.trip?.id;
    return (
      (childTripId ? loadTripSnapshot(childTripId) : null) ??
      loadLatestCachedTripByRoute(childRouteId)
    );
  }, [selectedLiveTrip, selectedStudent?.student.assignedRoute?.id, selectedStudent?.trip?.id]);

  const effectiveTrip = selectedLiveTrip ?? cachedFallback?.trip ?? null;

  const etaSummary = useMemo(() => {
    if (!effectiveTrip) return { stops: [], nextStop: null, childStop: null };
    const computed = computeTripStopEtas(effectiveTrip);
    const childStopId = selectedStudent?.student.assignedStop?.id ?? null;
    const childStop = childStopId
      ? computed.stops.find((s) => s.stopId === childStopId) ?? null
      : null;
    return { ...computed, childStop };
  }, [effectiveTrip, selectedStudent?.student.assignedStop?.id]);

  const childEtaText = useMemo(() => {
    if (!etaSummary.childStop) return null;
    if (etaSummary.childStop.etaMinutes === null) return 'Scheduled';
    if (etaSummary.childStop.etaMinutes === 0) return 'Arriving / Passed';
    return `~${etaSummary.childStop.etaMinutes} min (${formatIstShortTime(etaSummary.childStop.estimatedArrivalAt)} IST)`;
  }, [etaSummary.childStop]);

  // Persist fresh LIVE snapshot for offline last-known fallback
  useEffect(() => {
    if (!selectedLiveTrip) return;
    if (
      selectedLiveTrip.telemetry.gpsFreshness.state === 'LIVE' &&
      selectedLiveTrip.telemetry.lat !== null &&
      selectedLiveTrip.telemetry.lng !== null
    ) {
      saveTripSnapshot(selectedLiveTrip, childEtaText);
    }
  }, [selectedLiveTrip, childEtaText]);

  const isLocationOutdated = Boolean(
    effectiveTrip &&
      (liveFetchFailed ||
        !selectedLiveTrip ||
        (effectiveTrip.status === 'ACTIVE' &&
          (effectiveTrip.telemetry.gpsFreshness.state !== 'LIVE' ||
            effectiveTrip.telemetry.health?.status === 'GPS_STALE')))
  );

  async function handleMarkAbsent(studentId: string) {
    setBusyStudentId(studentId);
    setConfirmAbsentStudentId(null);
    setError(null);
    try {
      await api.markStudentAbsentToday({ studentId, scope: 'BOTH', reason: 'Reported by parent' });
      await loadTodayData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark absent.');
    } finally {
      setBusyStudentId(null);
    }
  }

  async function handleCancelAbsence(studentId: string, absenceId: string) {
    setBusyStudentId(studentId);
    setError(null);
    try {
      await api.revokeStudentAbsence(absenceId);
      await loadTodayData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel absence.');
    } finally {
      setBusyStudentId(null);
    }
  }

  async function handleUpdatePreferences(patch: {
    favoriteRouteId?: string | null;
    stopAlarmEnabled?: boolean;
    stopAlarmLeadMinutes?: number;
  }) {
    setSavingPrefs(true);
    setError(null);
    try {
      const res = await api.updateRiderPreferences(patch);
      setPrefs(res.preferences);
      setAvailableRoutes(res.availableRoutes);
      await loadTodayData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update preferences.');
    } finally {
      setSavingPrefs(false);
    }
  }

  return (
    <div className="space-y-5 pb-24 md:pb-6 max-w-3xl">
      {/* Header Summary Strip */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500 truncate">
              Parent Transit Portal {serviceDate ? `· ${serviceDate}` : ''}
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 mt-0.5 truncate">
              {session?.user.fullName ?? 'Linked Students'}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadTodayData();
              if (activeTab === 'HISTORY') void loadHistory(selectedStudentId || undefined, historyDays);
            }}
            disabled={loading}
            aria-label="Refresh parent portal"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>

        {/* Verified Kids Switcher */}
        {students.length > 0 && (
          <div className="flex gap-2.5 overflow-x-auto pt-2 border-t border-slate-100">
            {students.map((entry) => {
              const active = entry.student.id === selectedStudent?.student.id;
              const unreadAlerts = entry.unreadAlertCount ?? 0;
              const hasAlert = Boolean(entry.hasActiveAlert || unreadAlerts > 0);
              return (
                <button
                  key={entry.student.id}
                  type="button"
                  title={entry.latestAlertTitle || undefined}
                  onClick={() => setSelectedStudentId(entry.student.id)}
                  className={`min-h-[52px] px-3 py-2 rounded-xl border text-left text-xs whitespace-nowrap shrink-0 transition-colors flex items-center gap-2.5 ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : hasAlert
                        ? 'bg-red-50/60 text-slate-900 border-red-200 hover:bg-red-50'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-8 h-8 rounded-full font-mono text-xs font-bold inline-flex items-center justify-center shrink-0 ${
                      active ? 'bg-teal-600 text-white' : 'bg-slate-200 text-slate-800'
                    }`}
                  >
                    {getNameInitials(entry.student.fullName)}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold flex items-center gap-1.5">
                      <span>{entry.student.fullName}</span>
                      {hasAlert && (
                        <span
                          className={`font-mono text-[10px] font-bold tabular-nums ${
                            active ? 'text-amber-300' : 'text-red-700'
                          }`}
                        >
                          · {unreadAlerts > 0 ? `${unreadAlerts} alert` : 'Alert'}
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-[11px] font-mono ${
                        active ? 'text-teal-300' : statusTextClass(entry.boardingStatus)
                      }`}
                    >
                      {entry.boardingStatus === 'BOARDED'
                        ? `BOARDED ${formatIstFull(entry.latestBoarding?.boardedAt)}${
                            entry.latestBoarding?.isBoardedLate ? ' · LATE' : ''
                          }`
                        : entry.boardingStatus}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selectedStudent?.hasActiveAlert && selectedStudent.latestAlertTitle && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold">Active Alert for {selectedStudent.student.fullName}</div>
              <div className="text-amber-900 mt-0.5">{selectedStudent.latestAlertTitle}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (selectedStudent.trip?.id) {
                setSelectedTripId(selectedStudent.trip.id);
              }
              setActiveTab('MAP');
            }}
            className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-white border border-amber-300 rounded-lg hover:bg-amber-100 shrink-0 whitespace-nowrap"
          >
            View Bus
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Desktop / Tablet inline tab switcher */}
      <div className="hidden md:flex items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('KIDS')}
          className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
            activeTab === 'KIDS'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Users className="w-4 h-4" aria-hidden="true" />
          <span>Linked Kids & Status</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('MAP')}
          className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
            activeTab === 'MAP'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <MapPin className="w-4 h-4" aria-hidden="true" />
          <span>Today&apos;s Bus & Map</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('HISTORY')}
          className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
            activeTab === 'HISTORY'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <History className="w-4 h-4" aria-hidden="true" />
          <span>Boarding History</span>
        </button>
      </div>

      {/* TAB 1: Linked Kids & Today Boarding Status */}
      {activeTab === 'KIDS' && (
        <section className="space-y-4">
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-500">
              Loading linked students boarding status...
            </div>
          ) : students.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t('empty.parentNoKidsTitle')}
              description={t('empty.parentNoKidsDesc')}
              actionLabel={t('empty.parentOpenOnboarding')}
              onAction={() => {
                if (typeof window !== 'undefined') {
                  window.history.pushState(null, '', '/onboarding');
                  window.dispatchEvent(new PopStateEvent('popstate'));
                }
              }}
            />
          ) : (
            students.map((entry) => {
              const isBusy = busyStudentId === entry.student.id;
              const isSelectedCard = entry.student.id === selectedStudent?.student.id;
              return (
                <article
                  key={entry.student.id}
                  className={`bg-white rounded-2xl p-4 sm:p-5 space-y-3 border ${
                    isSelectedCard ? 'border-slate-900' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-base font-semibold text-slate-900">
                        {entry.student.fullName}{' '}
                        <span className="font-mono text-xs text-slate-500">
                          ({entry.student.rollNumber})
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        {entry.relationship} ·{' '}
                        {entry.student.assignedRoute
                          ? `${entry.student.assignedRoute.code} (${entry.student.assignedStop?.name ?? 'Stop'})`
                          : 'Route unassigned'}
                      </div>
                    </div>
                    <div className={`text-xs font-mono font-semibold ${statusTextClass(entry.boardingStatus)}`}>
                      {formatStatusLabel(entry.boardingStatus)}
                      {entry.latestBoarding?.isBoardedLate ? ' · BOARDED LATE' : ''}
                    </div>
                  </div>

                  {entry.trip?.isSubstituteBus && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-medium">
                      Substitute Bus Running: {entry.trip.busFleetNumber} ({entry.trip.busPublicCode})
                      {entry.trip.substituteReason ? ` — ${entry.trip.substituteReason}` : ''}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
                    <div>
                      <div className="text-slate-500">Boarded At (IST)</div>
                      <div className="font-mono tabular-nums text-slate-900 font-medium mt-0.5">
                        {entry.latestBoarding
                          ? `${formatIstFull(entry.latestBoarding.boardedAt)} IST${
                              entry.latestBoarding.isBoardedLate ? ' (Late)' : ''
                            }`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Method / Proximity</div>
                      <div className="font-medium text-slate-900 mt-0.5">
                        {entry.latestBoarding
                          ? `${entry.latestBoarding.method}${
                              entry.latestBoarding.distanceToBusM !== null
                                ? ` · ${entry.latestBoarding.distanceToBusM}m`
                                : entry.latestBoarding.proximityVerified
                                  ? ' · Verified'
                                  : ''
                            }`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Bus</div>
                      <div className="font-mono text-slate-900 font-medium mt-0.5">
                        {entry.latestBoarding
                          ? `${entry.latestBoarding.busFleetNumber} (${entry.latestBoarding.busPublicCode})`
                          : entry.trip
                            ? `${entry.trip.busFleetNumber} (${entry.trip.busPublicCode})`
                            : '—'}
                      </div>
                    </div>
                  </div>

                  {entry.latestBoarding?.auditNotes && (
                    <div className="text-xs text-slate-600">
                      Driver note: <span className="font-medium">{entry.latestBoarding.auditNotes}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedStudentId(entry.student.id);
                          setActiveTab('MAP');
                        }}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-xl hover:bg-teal-100 whitespace-nowrap"
                      >
                        <Bus className="w-4 h-4" aria-hidden="true" />
                        <span>Track Bus & ETA</span>
                      </button>

                      {entry.trip && (
                        <button
                          type="button"
                          onClick={() => setReplayTripId(entry.trip!.id)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Replay Track</span>
                        </button>
                      )}
                    </div>

                    {entry.boardingStatus !== 'BOARDED' && (
                      <div>
                        {entry.absentToday && entry.activeAbsence ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleCancelAbsence(entry.student.id, entry.activeAbsence!.id)
                            }
                            className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-amber-950 bg-amber-50 border border-amber-300 rounded-xl hover:bg-amber-100 disabled:opacity-50"
                          >
                            {isBusy ? 'Updating...' : 'Cancel Absent Today'}
                          </button>
                        ) : confirmAbsentStudentId === entry.student.id ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMarkAbsent(entry.student.id)}
                              className="min-h-[44px] px-3 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-xl disabled:opacity-50"
                            >
                              {isBusy ? 'Saving...' : 'Confirm Absent'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmAbsentStudentId(null)}
                              className="min-h-[44px] px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmAbsentStudentId(entry.student.id)}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50 disabled:opacity-50"
                          >
                            <CalendarOff className="w-4 h-4" aria-hidden="true" />
                            <span>Mark Absent Today</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </section>
      )}

      {/* TAB 2: Live Bus Map, ETA, Stop Alarm & Favorite Route */}
      {activeTab === 'MAP' && (
        <div className="space-y-4">
          {!effectiveTrip ? (
            <EmptyState
              icon={Bus}
              title={t('empty.parentNoTripsTitle')}
              description={t('empty.parentNoTripsDesc')}
            />
          ) : (
            <>
              {trips.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {trips.map((trip) => {
                    const isActive = trip.id === effectiveTrip.id;
                    return (
                      <button
                        key={trip.id}
                        type="button"
                        onClick={() => setSelectedTripId(trip.id)}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <span className="font-mono font-semibold">{trip.routeCode}</span> · Bus{' '}
                        {trip.bus.fleetNumber} ({trip.status})
                      </button>
                    );
                  })}
                </div>
              )}

              <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      <span className="font-mono text-teal-700">{effectiveTrip.routeCode}</span> ·{' '}
                      {effectiveTrip.routeName}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      Bus {effectiveTrip.bus.fleetNumber} ({effectiveTrip.bus.publicCode}) ·{' '}
                      {effectiveTrip.status} · GPS {effectiveTrip.telemetry.gpsFreshness.state}
                      {effectiveTrip.telemetry.health && effectiveTrip.telemetry.health.status !== 'OK'
                        ? ` · ${effectiveTrip.telemetry.health.label}`
                        : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setReplayTripId(effectiveTrip.id)}
                      className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Replay</span>
                    </button>

                    <button
                      type="button"
                      disabled={savingPrefs}
                      onClick={() =>
                        void handleUpdatePreferences({
                          favoriteRouteId:
                            prefs?.favoriteRouteId === effectiveTrip.routeId
                              ? null
                              : effectiveTrip.routeId,
                        })
                      }
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 ${
                        prefs?.favoriteRouteId === effectiveTrip.routeId
                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <Star
                        className={`w-4 h-4 ${
                          prefs?.favoriteRouteId === effectiveTrip.routeId
                            ? 'fill-amber-500 text-amber-600'
                            : ''
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {prefs?.favoriteRouteId === effectiveTrip.routeId ? 'Favorited' : 'Favorite'}
                      </span>
                    </button>
                  </div>
                </div>

                {isLocationOutdated && (
                  <div
                    role="status"
                    className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1.5"
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      <WifiOff className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                      <span>Location may be outdated</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono tabular-nums text-[11px] text-amber-900">
                      <div>
                        Last Known:{' '}
                        {(effectiveTrip.telemetry.lat ?? cachedFallback?.trip.telemetry.lat) !== null &&
                        (effectiveTrip.telemetry.lng ?? cachedFallback?.trip.telemetry.lng) !== null
                          ? `${Number(effectiveTrip.telemetry.lat ?? cachedFallback?.trip.telemetry.lat).toFixed(5)}, ${Number(effectiveTrip.telemetry.lng ?? cachedFallback?.trip.telemetry.lng).toFixed(5)}`
                          : 'No GPS coordinates yet'}
                      </div>
                      <div>
                        Time:{' '}
                        {formatIstFull(
                          effectiveTrip.telemetry.lastGpsAt ??
                            cachedFallback?.trip.telemetry.lastGpsAt ??
                            cachedFallback?.cachedAt
                        )}{' '}
                        IST
                      </div>
                      <div>Last ETA: {cachedFallback?.lastEtaText ?? childEtaText ?? 'Unavailable'}</div>
                    </div>
                  </div>
                )}

                {etaSummary.childStop && (
                  <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-xs text-teal-950 flex items-center justify-between gap-2">
                    <span>
                      ETA to <strong>{etaSummary.childStop.stopName}</strong> (
                      {selectedStudent?.student.fullName})
                    </span>
                    <span className="font-mono font-bold tabular-nums">
                      {etaSummary.childStop.etaMinutes !== null
                        ? etaSummary.childStop.etaMinutes === 0
                          ? 'Arriving / Passed'
                          : `~${etaSummary.childStop.etaMinutes} min (${formatIstShortTime(etaSummary.childStop.estimatedArrivalAt)})`
                        : 'Scheduled'}
                    </span>
                  </div>
                )}

                <LiveBusMap
                  trip={effectiveTrip}
                  highlightedStopId={selectedStudent?.student.assignedStop?.id ?? null}
                  cachedSnapshot={cachedFallback}
                  isLocationOutdated={isLocationOutdated}
                />

                <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
                  {etaSummary.stops.map((stop) => {
                    const isChildStop = stop.stopId === selectedStudent?.student.assignedStop?.id;
                    return (
                      <div
                        key={stop.stopId}
                        className={`py-2.5 flex items-center justify-between gap-3 text-xs ${
                          isChildStop ? 'bg-amber-50/70 -mx-2 px-2 rounded-lg' : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">
                            <span className="font-mono text-slate-500 mr-1.5">#{stop.stopOrder}</span>
                            {stop.stopName}
                            {isChildStop && (
                              <span className="ml-1.5 text-amber-800 font-semibold">
                                (Assigned Stop)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {stop.distanceMeters !== null
                              ? `${formatEtaDistance(stop.distanceMeters)} away`
                              : stop.landmark || stop.stopCode}
                          </div>
                        </div>
                        <div className="font-mono tabular-nums text-slate-900 shrink-0">
                          {stop.etaMinutes !== null
                            ? stop.etaMinutes === 0
                              ? stop.status === 'PASSED'
                                ? 'Passed'
                                : 'Arriving'
                              : `~${stop.etaMinutes}m (${formatIstShortTime(stop.estimatedArrivalAt)})`
                            : `+${stop.offsetMinutesFromStart}m`}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}

          {/* Parent Stop Alarm & Favorite Route Preference */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <BellRing className="w-4 h-4 text-teal-700" aria-hidden="true" />
                  <span>Stop Arrival Alert & Favorite Route</span>
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Alert threshold before bus reaches child&apos;s stop
                </div>
              </div>
              <button
                type="button"
                disabled={savingPrefs || !prefs}
                onClick={() =>
                  void handleUpdatePreferences({
                    stopAlarmEnabled: !(prefs?.stopAlarmEnabled ?? true),
                  })
                }
                className={`min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-xl border ${
                  prefs?.stopAlarmEnabled
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-800 border-slate-300'
                }`}
              >
                {prefs?.stopAlarmEnabled ? 'Alarm On' : 'Alarm Off'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="grid grid-cols-4 gap-2">
                {[5, 10, 15, 20].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    disabled={savingPrefs || !prefs}
                    onClick={() => void handleUpdatePreferences({ stopAlarmLeadMinutes: mins })}
                    className={`min-h-[44px] font-mono tabular-nums text-xs font-semibold rounded-xl border ${
                      (prefs?.stopAlarmLeadMinutes ?? 10) === mins
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {mins}m
                  </button>
                ))}
              </div>
              <select
                aria-label="Favorite Route"
                disabled={savingPrefs}
                value={prefs?.favoriteRouteId ?? ''}
                onChange={(e) =>
                  void handleUpdatePreferences({
                    favoriteRouteId: e.target.value ? e.target.value : null,
                  })
                }
                className="min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
              >
                <option value="">No favorite route</option>
                {availableRoutes.map((route) => (
                  <option key={route.id} value={route.id}>
                    {route.code} · {route.name}
                  </option>
                ))}
              </select>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Parent Boarding & Absence History */}
      {activeTab === 'HISTORY' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Boarding History</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Verified scans, manual boardings, and reported absences for linked students.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {([7, 14, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setHistoryDays(d)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-mono font-semibold rounded-lg border ${
                    historyDays === d
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>
          </div>

          {historyLoading ? (
            <div className="py-4 text-sm text-slate-500">Loading history...</div>
          ) : historyRows.length === 0 && absenceRows.length === 0 ? (
            <EmptyState
              icon={History}
              title={t('empty.parentNoHistoryTitle')}
              description={t('empty.parentNoHistoryDesc')}
            />
          ) : (
            <div className="space-y-4">
              {historyRows.length > 0 && (
                <div className="divide-y divide-slate-100">
                  {historyRows.map((row) => (
                    <div key={row.id} className="py-3 space-y-1.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-slate-900">
                          {row.studentName}{' '}
                          <span className="font-mono text-slate-500">({row.studentRollNumber})</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-emerald-700">
                            {row.status}
                            {row.isBoardedLate ? ' · LATE' : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => setReplayTripId(row.tripId)}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 whitespace-nowrap"
                          >
                            <Play className="w-3 h-3" aria-hidden="true" />
                            <span>Replay Track</span>
                          </button>
                        </div>
                      </div>
                      <div className="text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                        <span className="font-mono">{row.serviceDate}</span>
                        <span>{formatIstFull(row.boardedAt)} IST</span>
                        <span>
                          {row.routeCode} ({row.direction === 'TO_CAMPUS' ? 'Morning' : 'Evening'})
                        </span>
                        <span className="font-mono">
                          Bus {row.busFleetNumber} ({row.busPublicCode})
                        </span>
                        <span>
                          {row.method}
                          {row.distanceToBusM !== null ? ` · ${row.distanceToBusM}m` : ''}
                        </span>
                      </div>
                      {row.auditNotes && (
                        <div className="text-slate-500">Note: {row.auditNotes}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {absenceRows.length > 0 && (
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-900">Reported Absences</div>
                  <div className="divide-y divide-slate-100">
                    {absenceRows.map((ab) => (
                      <div key={ab.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-semibold text-slate-900">{ab.studentName}</span> ·{' '}
                          <span className="font-mono tabular-nums">{ab.serviceDate}</span> ({ab.scope})
                          {ab.reason ? ` — ${ab.reason}` : ''}
                        </div>
                        <span
                          className={`font-mono font-semibold ${
                            ab.revokedAt ? 'text-slate-400' : 'text-amber-700'
                          }`}
                        >
                          {ab.revokedAt ? 'CANCELLED' : 'ABSENT'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Mobile Fixed Thumb Bottom Navigation */}
      <nav
        aria-label="Parent portal tabs"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-sm border-t border-slate-200 grid grid-cols-3 px-2 py-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] print:hidden"
      >
        <button
          type="button"
          onClick={() => setActiveTab('KIDS')}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
            activeTab === 'KIDS' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
          }`}
        >
          <Users className="w-5 h-5" aria-hidden="true" />
          <span>Kids Today</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('MAP')}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
            activeTab === 'MAP' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
          }`}
        >
          <MapPin className="w-5 h-5" aria-hidden="true" />
          <span>Bus & Map</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('HISTORY')}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
            activeTab === 'HISTORY' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
          }`}
        >
          <History className="w-5 h-5" aria-hidden="true" />
          <span>History</span>
        </button>
      </nav>

      {replayTripId && (
        <TripReplayModal tripId={replayTripId} onClose={() => setReplayTripId(null)} />
      )}
    </div>
  );
}
