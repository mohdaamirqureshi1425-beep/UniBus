import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellRing,
  Bus,
  CalendarOff,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  MapPin,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Star,
  User,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  BoardScanResponse,
  LiveTripRow,
  ParentFacingBoardingStatus,
  RiderPreferences,
  RiderRouteOption,
  StudentBoardingSnapshot,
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
import { EmptyState } from './EmptyState.tsx';
import { StudentProfileSection } from './StudentProfileSection.tsx';
import { useI18n } from '../i18n/index.tsx';

type StudentTab = 'TODAY' | 'BOARD' | 'PREFS' | 'PROFILE';

function formatIstFull(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatBoardingStatusLabel(status: ParentFacingBoardingStatus): string {
  switch (status) {
    case 'BOARDED':
      return 'Boarded';
    case 'ALIGHTED':
      return 'Alighted';
    case 'ABSENT_TODAY':
      return 'Absent Today';
    case 'NOT_BOARDED_YET':
      return 'Trip Active · Not Boarded Yet';
    case 'TRIP_NOT_STARTED':
      return 'Trip Not Started';
    case 'TRIP_COMPLETED_MISSED':
      return 'Trip Completed · Not Boarded';
  }
}

function getOptionalBrowserGps(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 4500, maximumAge: 15000 }
    );
  });
}

export function StudentPwaPortal() {
  const { api, session } = useAuth();
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<StudentTab>(() => {
    if (typeof window !== 'undefined') {
      const code = new URLSearchParams(window.location.search).get('code');
      if (code) return 'BOARD';
    }
    return 'TODAY';
  });

  const [snapshot, setSnapshot] = useState<(StudentBoardingSnapshot & { serviceDate: string }) | null>(
    null
  );
  const [trips, setTrips] = useState<LiveTripRow[]>([]);
  const [selectedTripId, setSelectedTripId] = useState<string>('');
  const [scope, setScope] = useState('');
  const [prefs, setPrefs] = useState<RiderPreferences | null>(null);
  const [availableRoutes, setAvailableRoutes] = useState<RiderRouteOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [liveFetchFailed, setLiveFetchFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Boarding state
  const [codeInput, setCodeInput] = useState('');
  const [qrVersionInput, setQrVersionInput] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<BoardScanResponse | null>(null);

  // Camera QR Scanner state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Absence & Preferences state
  const [absenceScope, setAbsenceScope] = useState<'BOTH' | 'TO_CAMPUS' | 'FROM_CAMPUS'>('BOTH');
  const [absenceReason, setAbsenceReason] = useState('');
  const [savingAbsence, setSavingAbsence] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsFeedback, setPrefsFeedback] = useState<string | null>(null);

  // Fusion consent
  const [fusionConsent, setFusionConsent] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);

  // Stop alarm trigger tracking (once per trip in current view session)
  const [dismissedAlarmTripId, setDismissedAlarmTripId] = useState<string | null>(null);
  const notifiedAlarmTripsRef = useRef<string[]>([]);

  const loadAll = useCallback(async () => {
    try {
      const [statusRes, liveOutcome, prefRes] = await Promise.all([
        api.getStudentBoardingStatus().catch(() => null),
        api
          .listLiveTrips()
          .then((res) => ({ ok: true as const, res }))
          .catch(() => ({ ok: false as const, res: null })),
        api.getRiderPreferences().catch(() => null),
      ]);

      if (statusRes) setSnapshot(statusRes);
      if (liveOutcome.ok) {
        setTrips(liveOutcome.res.trips);
        setScope(liveOutcome.res.scope);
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
      setError(err instanceof Error ? err.message : 'Unable to refresh bus portal.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadAll();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void loadAll();
    }, 15_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadAll();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [loadAll]);

  useEffect(() => {
    api
      .getStudentFusionConsent()
      .then((res) => setFusionConsent(res.consent))
      .catch(() => {
        // Ignore when pass/profile is pending
      });
  }, [api]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const v = params.get('v');
    if (code) {
      setCodeInput(code.trim().toUpperCase());
      if (v) setQrVersionInput(v.trim());
    }
  }, []);

  useEffect(() => {
    if (trips.length === 0) {
      if (selectedTripId) setSelectedTripId('');
      return;
    }
    const stillExists = trips.some((t) => t.id === selectedTripId);
    if (!stillExists) {
      const preferred =
        trips.find((t) => t.status === 'ACTIVE') ??
        trips.find((t) => t.status === 'SCHEDULED') ??
        trips[0];
      setSelectedTripId(preferred.id);
    }
  }, [trips, selectedTripId]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => {
    if (activeTab !== 'BOARD' && cameraOpen) {
      stopCamera();
    }
  }, [activeTab, cameraOpen, stopCamera]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  async function startQrCamera() {
    setCameraError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraError('Camera access is unavailable in this browser. Enter the Bus Short Code below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);

      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      }, 60);
    } catch {
      setCameraError('Camera permission denied or no camera found. Use Bus Short Code below.');
    }
  }

  const submitBoardScan = useCallback(
    async (rawCode: string, rawVersion?: string) => {
      const trimmedCode = rawCode.trim();
      if (!trimmedCode) return;
      setScanning(true);
      setError(null);
      setScanResult(null);

      try {
        const gps = await getOptionalBrowserGps();
        const parsedV = rawVersion?.trim() ? Number(rawVersion.trim()) : null;
        const res = await api.boardScan({
          codeOrPayload: trimmedCode,
          qrVersion: parsedV !== null && Number.isFinite(parsedV) ? parsedV : null,
          studentLat: gps?.lat ?? null,
          studentLng: gps?.lng ?? null,
        });
        setScanResult(res);
        await loadAll();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Boarding scan rejected.');
      } finally {
        setScanning(false);
      }
    },
    [api, loadAll]
  );

  // Continuous QR frame detection using native BarcodeDetector when available
  useEffect(() => {
    if (!cameraOpen) return;
    const BarcodeDetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;

    if (!BarcodeDetectorCtor) {
      setCameraError(
        'In-browser QR auto-detection is unavailable on this device. Enter the Bus Short Code below.'
      );
      stopCamera();
      return;
    }

    const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
    const interval = window.setInterval(async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      try {
        const codes = await detector.detect(video);
        const raw = codes[0]?.rawValue?.trim();
        if (raw) {
          let extractedCode = raw;
          let extractedVersion = '';
          try {
            const parsedUrl = new URL(raw, window.location.origin);
            const urlCode = parsedUrl.searchParams.get('code');
            const urlV = parsedUrl.searchParams.get('v');
            if (urlCode) extractedCode = urlCode.trim().toUpperCase();
            if (urlV) extractedVersion = urlV.trim();
          } catch {
            // Raw value is a short code, not a URL
          }
          setCodeInput(extractedCode);
          if (extractedVersion) setQrVersionInput(extractedVersion);
          stopCamera();
          void submitBoardScan(extractedCode, extractedVersion);
        }
      } catch {
        // Ignore transient video frame errors
      }
    }, 450);

    return () => window.clearInterval(interval);
  }, [cameraOpen, stopCamera, submitBoardScan]);

  const selectedLiveTrip = useMemo(
    () => trips.find((t) => t.id === selectedTripId) ?? trips[0] ?? null,
    [trips, selectedTripId]
  );

  const assignedRouteId =
    snapshot?.student.assignedRoute?.id ?? session?.studentProfile?.assignedRouteId ?? null;

  const cachedFallback = useMemo(() => {
    if (selectedLiveTrip) {
      return (
        loadTripSnapshot(selectedLiveTrip.id) ??
        loadLatestCachedTripByRoute(selectedLiveTrip.routeId)
      );
    }
    const snapshotTripId = snapshot?.trip?.id;
    return (
      (snapshotTripId ? loadTripSnapshot(snapshotTripId) : null) ??
      loadLatestCachedTripByRoute(assignedRouteId)
    );
  }, [selectedLiveTrip, snapshot?.trip?.id, assignedRouteId]);

  const effectiveTrip = selectedLiveTrip ?? cachedFallback?.trip ?? null;

  const assignedStopId =
    snapshot?.student.assignedStop?.id ?? session?.studentProfile?.assignedStopId ?? null;

  const etaSummary = useMemo(() => {
    if (!effectiveTrip) return { stops: [], nextStop: null, myStop: null };
    const computed = computeTripStopEtas(effectiveTrip);
    const myStop = assignedStopId
      ? computed.stops.find((s) => s.stopId === assignedStopId) ?? null
      : null;
    return { ...computed, myStop };
  }, [effectiveTrip, assignedStopId]);

  const targetStop = etaSummary.myStop ?? etaSummary.nextStop;

  const lastEtaSummaryText = useMemo(() => {
    if (!effectiveTrip || !targetStop || targetStop.etaMinutes === null) {
      return effectiveTrip?.status === 'COMPLETED' ? 'Trip Completed' : null;
    }
    return targetStop.etaMinutes === 0
      ? 'Arriving now'
      : `~${targetStop.etaMinutes} min (${formatIstShortTime(targetStop.estimatedArrivalAt)} IST)`;
  }, [effectiveTrip, targetStop]);

  // Cache live trip snapshot while fresh GPS is available
  useEffect(() => {
    if (!selectedLiveTrip) return;
    if (
      selectedLiveTrip.telemetry.gpsFreshness.state === 'LIVE' &&
      selectedLiveTrip.telemetry.lat !== null &&
      selectedLiveTrip.telemetry.lng !== null
    ) {
      saveTripSnapshot(selectedLiveTrip, lastEtaSummaryText);
    }
  }, [selectedLiveTrip, lastEtaSummaryText]);

  const isLocationOutdated = Boolean(
    effectiveTrip &&
      (liveFetchFailed ||
        !selectedLiveTrip ||
        (effectiveTrip.status === 'ACTIVE' &&
          (effectiveTrip.telemetry.gpsFreshness.state !== 'LIVE' ||
            effectiveTrip.telemetry.health?.status === 'GPS_STALE')))
  );

  // Trigger Stop Arrival Alarm banner/notification when ETA hits user's threshold
  const stopAlarmTriggered = useMemo(() => {
    if (!prefs?.stopAlarmEnabled || !selectedLiveTrip || selectedLiveTrip.status !== 'ACTIVE') {
      return false;
    }
    if (snapshot?.boardingStatus === 'BOARDED') return false;
    if (!targetStop || targetStop.etaMinutes === null) return false;
    if (targetStop.status === 'PASSED') return false;
    return targetStop.etaMinutes <= prefs.stopAlarmLeadMinutes;
  }, [prefs, selectedLiveTrip, snapshot?.boardingStatus, targetStop]);

  const selectedTrip = effectiveTrip;

  useEffect(() => {
    if (!stopAlarmTriggered || !selectedTrip) return;
    if (notifiedAlarmTripsRef.current.includes(selectedTrip.id)) return;
    notifiedAlarmTripsRef.current.push(selectedTrip.id);

    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        const alarmStop = etaSummary.myStop ?? etaSummary.nextStop;
        new Notification(`Bus ${selectedTrip.bus.fleetNumber} arriving soon`, {
          body: alarmStop
            ? `${alarmStop.stopName} in ~${alarmStop.etaMinutes ?? 0} min`
            : `Route ${selectedTrip.routeCode} approaching your stop.`,
        });
      } catch {
        // Ignore OS/browser notification restrictions
      }
    }
  }, [stopAlarmTriggered, selectedTrip, etaSummary]);

  async function handleBoardSubmit(e: FormEvent) {
    e.preventDefault();
    await submitBoardScan(codeInput, qrVersionInput);
  }

  async function handleMarkAbsent(e: FormEvent) {
    e.preventDefault();
    setSavingAbsence(true);
    setError(null);
    try {
      await api.markStudentAbsentToday({
        scope: absenceScope,
        reason: absenceReason.trim() || undefined,
      });
      setAbsenceReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark absent today.');
    } finally {
      setSavingAbsence(false);
    }
  }

  async function handleRevokeAbsence(absenceId: string) {
    setSavingAbsence(true);
    setError(null);
    try {
      await api.revokeStudentAbsence(absenceId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel absence.');
    } finally {
      setSavingAbsence(false);
    }
  }

  async function handleUpdatePreferences(patch: {
    favoriteRouteId?: string | null;
    stopAlarmEnabled?: boolean;
    stopAlarmLeadMinutes?: number;
  }) {
    setSavingPrefs(true);
    setPrefsFeedback(null);
    setError(null);
    try {
      const res = await api.updateRiderPreferences(patch);
      setPrefs(res.preferences);
      setAvailableRoutes(res.availableRoutes);
      setPrefsFeedback('Preferences saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save preferences.');
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleToggleFavoriteRoute(routeId: string) {
    const nextId = prefs?.favoriteRouteId === routeId ? null : routeId;
    await handleUpdatePreferences({ favoriteRouteId: nextId });
  }

  async function toggleFusionConsent() {
    setSavingConsent(true);
    try {
      const res = await api.setStudentFusionConsent(!fusionConsent);
      setFusionConsent(res.consent);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update location fusion preference.');
    } finally {
      setSavingConsent(false);
    }
  }

  const showAlarmBanner =
    stopAlarmTriggered && selectedTrip && dismissedAlarmTripId !== selectedTrip.id;

  return (
    <div className="space-y-5 pb-24 md:pb-6 max-w-3xl">
      {/* Compact Identity & Boarding Status Strip */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500 truncate">
              {session?.studentProfile?.rollNumber ?? 'Student'} ·{' '}
              {snapshot?.student.assignedRoute
                ? `${snapshot.student.assignedRoute.code} (${snapshot.student.assignedStop?.name ?? 'Stop'})`
                : 'Route unassigned'}
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 mt-0.5 truncate">
              {session?.user.fullName ?? 'Student Bus Pass'}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            aria-label="Refresh bus status"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 text-xs">
          <div>
            <div className="text-slate-500">Boarding Today</div>
            <div
              className={`font-semibold mt-0.5 ${
                snapshot?.boardingStatus === 'BOARDED'
                  ? 'text-emerald-700'
                  : snapshot?.boardingStatus === 'ABSENT_TODAY'
                    ? 'text-amber-700'
                    : 'text-slate-900'
              }`}
            >
              {snapshot ? formatBoardingStatusLabel(snapshot.boardingStatus) : 'Checking...'}
              {snapshot?.latestBoarding?.isBoardedLate ? ' (Late)' : ''}
            </div>
          </div>
          <div>
            <div className="text-slate-500">
              {etaSummary.myStop ? 'ETA to Your Stop' : 'Next Stop ETA'}
            </div>
            <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {selectedTrip && targetStop && targetStop.etaMinutes !== null
                ? targetStop.etaMinutes === 0
                  ? 'Arriving now'
                  : `~${targetStop.etaMinutes} min (${formatIstShortTime(targetStop.estimatedArrivalAt)})`
                : selectedTrip?.status === 'COMPLETED'
                  ? 'Trip Completed'
                  : 'Awaiting trip'}
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <div className="text-slate-500">Bus & Code</div>
            <div className="font-mono font-semibold text-slate-900 mt-0.5">
              {selectedTrip
                ? `${selectedTrip.bus.fleetNumber} · ${selectedTrip.bus.publicCode}`
                : snapshot?.trip
                  ? `${snapshot.trip.busFleetNumber} · ${snapshot.trip.busPublicCode}`
                  : '—'}
            </div>
          </div>
        </div>
      </section>

      {showAlarmBanner && selectedTrip && (
        <div
          role="alert"
          className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2.5">
            <BellRing className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold">
                Stop Arrival Alarm: Bus {selectedTrip.bus.fleetNumber} is ~{targetStop?.etaMinutes} min away
              </div>
              <div className="text-amber-900 mt-0.5">
                {targetStop?.stopName} ({formatIstShortTime(targetStop?.estimatedArrivalAt)} IST)
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDismissedAlarmTripId(selectedTrip.id)}
            className="min-h-[40px] px-3 py-1.5 font-semibold bg-white border border-amber-300 rounded-xl hover:bg-amber-100 shrink-0"
          >
            Dismiss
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
          onClick={() => setActiveTab('TODAY')}
          className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
            activeTab === 'TODAY'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Bus className="w-4 h-4" aria-hidden="true" />
          <span>Today&apos;s Bus & Map</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('BOARD')}
          className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
            activeTab === 'BOARD'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <QrCode className="w-4 h-4" aria-hidden="true" />
          <span>Scan & Short Code</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('PREFS')}
          className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
            activeTab === 'PREFS'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <BellRing className="w-4 h-4" aria-hidden="true" />
          <span>Absent, Alarm & Favorite</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('PROFILE')}
          className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-colors ${
            activeTab === 'PROFILE'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <User className="w-4 h-4" aria-hidden="true" />
          <span>Profile</span>
        </button>
      </div>

      {/* TAB 1: Today's Bus, ETA & Map */}
      {activeTab === 'TODAY' && (
        <div className="space-y-4">
          {!selectedTrip ? (
            <EmptyState
              icon={Bus}
              title={t('empty.studentNoTripsTitle')}
              description={
                scope === 'STUDENT_NO_ROUTE_ASSIGNED'
                  ? t('empty.studentNoTripsNoRouteDesc')
                  : t('empty.studentNoTripsDefaultDesc')
              }
              actionLabel={
                scope === 'STUDENT_NO_ROUTE_ASSIGNED'
                  ? t('empty.studentOpenPreferences')
                  : undefined
              }
              onAction={
                scope === 'STUDENT_NO_ROUTE_ASSIGNED'
                  ? () => setActiveTab('PREFS')
                  : undefined
              }
            />
          ) : (
            <>
              {trips.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {trips.map((trip) => {
                    const isActive = trip.id === selectedTrip?.id;
                    return (
                      <button
                        key={trip.id}
                        type="button"
                        onClick={() => setSelectedTripId(trip.id)}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                          isActive
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <span className="font-mono font-semibold">{trip.routeCode}</span>
                        <span>· {trip.direction === 'TO_CAMPUS' ? 'Morning' : 'Evening'}</span>
                        <span className="font-mono opacity-80">({trip.status})</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedTrip && (
                <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-teal-700">
                          {selectedTrip.routeCode}
                        </span>
                        <span className="text-sm font-semibold text-slate-900">
                          {selectedTrip.routeName}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {selectedTrip.direction === 'TO_CAMPUS' ? 'To Campus' : 'From Campus'} ·
                        Departs {formatIstShortTime(selectedTrip.scheduledStartAt)} IST · Status{' '}
                        <strong className="text-slate-800">{selectedTrip.status}</strong>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={savingPrefs}
                      onClick={() => void handleToggleFavoriteRoute(selectedTrip.routeId)}
                      aria-label={
                        prefs?.favoriteRouteId === selectedTrip.routeId
                          ? 'Remove favorite route'
                          : 'Mark as favorite route'
                      }
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 ${
                        prefs?.favoriteRouteId === selectedTrip.routeId
                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Star
                        className={`w-4 h-4 ${
                          prefs?.favoriteRouteId === selectedTrip.routeId ? 'fill-amber-500 text-amber-600' : ''
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {prefs?.favoriteRouteId === selectedTrip.routeId ? 'Favorited' : 'Favorite'}
                      </span>
                    </button>
                  </div>

                  {selectedTrip.isSubstituteBus && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-medium">
                      Substitute Bus Running: {selectedTrip.bus.fleetNumber} (
                      {selectedTrip.bus.publicCode})
                      {selectedTrip.substituteReason ? ` — ${selectedTrip.substituteReason}` : ''}
                    </div>
                  )}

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
                          {(selectedTrip.telemetry.lat ?? cachedFallback?.trip.telemetry.lat) !== null &&
                          (selectedTrip.telemetry.lng ?? cachedFallback?.trip.telemetry.lng) !== null
                            ? `${Number(selectedTrip.telemetry.lat ?? cachedFallback?.trip.telemetry.lat).toFixed(5)}, ${Number(selectedTrip.telemetry.lng ?? cachedFallback?.trip.telemetry.lng).toFixed(5)}`
                            : 'No GPS coordinates yet'}
                        </div>
                        <div>
                          Time:{' '}
                          {formatIstFull(
                            selectedTrip.telemetry.lastGpsAt ??
                              cachedFallback?.trip.telemetry.lastGpsAt ??
                              cachedFallback?.cachedAt
                          )}{' '}
                          IST
                        </div>
                        <div>
                          Last ETA: {cachedFallback?.lastEtaText ?? lastEtaSummaryText ?? 'Unavailable'}
                        </div>
                      </div>
                    </div>
                  )}

                  <LiveBusMap
                    trip={selectedTrip}
                    highlightedStopId={assignedStopId}
                    cachedSnapshot={cachedFallback}
                    isLocationOutdated={isLocationOutdated}
                  />

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs pt-1">
                    <div>
                      <span className="text-slate-500">Driver GPS: </span>
                      <span
                        className={`font-semibold tabular-nums ${
                          selectedTrip.telemetry.gpsFreshness.state === 'LIVE'
                            ? 'text-emerald-700'
                            : selectedTrip.telemetry.gpsFreshness.state === 'STALE'
                              ? 'text-amber-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {selectedTrip.telemetry.gpsFreshness.state}
                        {selectedTrip.telemetry.gpsFreshness.ageSeconds !== null
                          ? ` (${selectedTrip.telemetry.gpsFreshness.ageSeconds}s)`
                          : ''}
                      </span>
                      {selectedTrip.telemetry.health &&
                        selectedTrip.telemetry.health.status !== 'OK' && (
                          <div className="text-[11px] font-medium text-amber-800 mt-0.5">
                            {selectedTrip.telemetry.health.label}
                          </div>
                        )}
                    </div>
                    <div className="font-mono tabular-nums text-slate-700">
                      Speed:{' '}
                      {selectedTrip.telemetry.speedMps !== null
                        ? `${(selectedTrip.telemetry.speedMps * 3.6).toFixed(0)} km/h`
                        : '—'}
                    </div>
                    <div className="col-span-2 sm:col-span-1 text-slate-700">
                      Driver: {selectedTrip.driver.name}
                    </div>
                  </div>

                  {/* Ordered Stops & Live ETA */}
                  <div className="border-t border-slate-100 pt-3 space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
                      <span>Route Stops & ETA</span>
                      <span className="text-slate-500 font-normal">
                        {etaSummary.stops.length} stops
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {etaSummary.stops.map((stop) => {
                        const isMine = stop.stopId === assignedStopId;
                        return (
                          <div
                            key={stop.stopId}
                            className={`py-2.5 flex items-center justify-between gap-3 text-xs ${
                              isMine ? 'bg-amber-50/70 -mx-2 px-2 rounded-lg' : ''
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`w-6 h-6 rounded-full font-mono text-[11px] font-semibold inline-flex items-center justify-center shrink-0 ${
                                  stop.status === 'PASSED' || stop.status === 'COMPLETED'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : stop.status === 'APPROACHING'
                                      ? 'bg-teal-700 text-white'
                                      : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {stop.stopOrder}
                              </span>
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 truncate">
                                  {stop.stopName}
                                  {isMine && (
                                    <span className="ml-1.5 text-amber-800 font-semibold">
                                      (Your Stop)
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {stop.landmark || stop.stopCode}
                                  {stop.distanceMeters !== null
                                    ? ` · ${formatEtaDistance(stop.distanceMeters)}`
                                    : ''}
                                </div>
                              </div>
                            </div>
                            <div className="font-mono tabular-nums text-right shrink-0">
                              {stop.status === 'PASSED' ? (
                                <span className="text-slate-400">Passed</span>
                              ) : stop.status === 'COMPLETED' ? (
                                <span className="text-slate-500">Reached</span>
                              ) : stop.etaMinutes !== null ? (
                                <div>
                                  <div className="font-semibold text-slate-900">
                                    {stop.etaMinutes === 0 ? 'Arriving' : `~${stop.etaMinutes}m`}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {formatIstShortTime(stop.estimatedArrivalAt)}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-500">+{stop.offsetMinutesFromStart}m</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: Scan to Board + Short Code */}
      {activeTab === 'BOARD' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Scan Bus QR or Enter Short Code
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Scan the permanent printed sticker inside the bus or enter its short code.
              </p>
            </div>
            <button
              type="button"
              onClick={() => (cameraOpen ? stopCamera() : void startQrCamera())}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-slate-300 text-slate-800 hover:bg-slate-50 shrink-0"
            >
              {cameraOpen ? (
                <>
                  <CameraOff className="w-4 h-4" aria-hidden="true" />
                  <span>Close Camera</span>
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4 text-teal-700" aria-hidden="true" />
                  <span>Scan QR</span>
                </>
              )}
            </button>
          </div>

          {cameraOpen && (
            <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800 relative">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-56 object-cover"
              />
              <div className="p-2.5 text-[11px] text-slate-300 text-center">
                Point rear camera at the printed UniBus QR sticker.
              </div>
            </div>
          )}

          {cameraError && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {cameraError}
            </div>
          )}

          {scanResult && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                <span>
                  Boarded Bus {scanResult.bus.fleetNumber} ({scanResult.trip.routeCode}) at{' '}
                  <span className="font-mono tabular-nums">
                    {formatIstFull(scanResult.boardingRecord.boardedAt)} IST
                  </span>
                </span>
              </div>
              <div className="text-emerald-900 flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Proximity: {scanResult.proximity.status}
                  {scanResult.proximity.distanceToBusM !== null
                    ? ` (${scanResult.proximity.distanceToBusM}m)`
                    : ''}
                </span>
                <span className="tabular-nums">
                  Seats: {scanResult.capacity.boardedCount} / {scanResult.capacity.capacity}
                </span>
              </div>
              {scanResult.boardingRecord.isBoardedLate && (
                <div className="font-medium text-amber-900">
                  Recorded as boarded after your stop window (parents notified).
                </div>
              )}
              {scanResult.autoRevokedAbsence && (
                <div className="font-medium">Today&apos;s absence automatically cancelled.</div>
              )}
            </div>
          )}

          <form onSubmit={handleBoardSubmit} className="space-y-3">
            <div>
              <label htmlFor="pwa-board-code" className="block text-xs font-medium text-slate-700 mb-1">
                Bus Short Code or Scanned QR Link
              </label>
              <input
                id="pwa-board-code"
                type="text"
                required
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                placeholder="e.g. BUS01"
                className="w-full min-h-[48px] px-3.5 py-2.5 text-base font-mono uppercase border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label htmlFor="pwa-qr-version" className="block text-xs font-medium text-slate-700 mb-1">
                Sticker QR Version (optional)
              </label>
              <input
                id="pwa-qr-version"
                type="number"
                min={1}
                value={qrVersionInput}
                onChange={(e) => setQrVersionInput(e.target.value)}
                placeholder="Auto-filled when scanning QR"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <button
              type="submit"
              disabled={scanning || !codeInput.trim()}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl disabled:opacity-50"
            >
              <QrCode className="w-4 h-4" aria-hidden="true" />
              <span>{scanning ? 'Validating Boarding...' : 'Confirm Boarding'}</span>
            </button>
          </form>
        </section>
      )}

      {/* TAB 3: Absent Today, Stop Alarm, Favorite Route & Location Fusion */}
      {activeTab === 'PREFS' && (
        <div className="space-y-4">
          {/* Absent Today */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Absent Today</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Let your driver and parent know if you are not taking the bus.
                </p>
              </div>
              <CalendarOff className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
            </div>

            {snapshot?.activeAbsence ? (
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs">
                <div>
                  <div className="font-semibold text-amber-950">
                    Marked Absent ({snapshot.activeAbsence.scope}) for {snapshot.serviceDate}
                  </div>
                  {snapshot.activeAbsence.reason && (
                    <div className="text-amber-900 mt-0.5">{snapshot.activeAbsence.reason}</div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={savingAbsence}
                  onClick={() => void handleRevokeAbsence(snapshot.activeAbsence!.id)}
                  className="min-h-[44px] px-4 py-2 text-xs font-semibold text-amber-950 bg-white border border-amber-300 rounded-xl hover:bg-amber-100 disabled:opacity-60"
                >
                  {savingAbsence ? 'Updating...' : 'Cancel Absence'}
                </button>
              </div>
            ) : (
              <form onSubmit={handleMarkAbsent} className="space-y-3">
                <div>
                  <label htmlFor="pwa-absence-scope" className="block text-xs font-medium text-slate-700 mb-1">
                    Trip Scope
                  </label>
                  <select
                    id="pwa-absence-scope"
                    value={absenceScope}
                    onChange={(e) =>
                      setAbsenceScope(e.target.value as 'BOTH' | 'TO_CAMPUS' | 'FROM_CAMPUS')
                    }
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="BOTH">Both Trips (All Day)</option>
                    <option value="TO_CAMPUS">Morning (To Campus)</option>
                    <option value="FROM_CAMPUS">Evening (From Campus)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pwa-absence-reason" className="block text-xs font-medium text-slate-700 mb-1">
                    Reason (optional)
                  </label>
                  <input
                    id="pwa-absence-reason"
                    type="text"
                    maxLength={200}
                    value={absenceReason}
                    onChange={(e) => setAbsenceReason(e.target.value)}
                    placeholder="e.g. On leave / Exam completed"
                    className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingAbsence}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-xl disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>{savingAbsence ? 'Saving...' : 'Mark Absent Today'}</span>
                </button>
              </form>
            )}
          </section>

          {/* Stop Arrival Alarm & Favorite Route */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Stop Alarm & Favorite Route
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Trigger arrival alerts before your bus reaches your stop and pin an alternate route.
                </p>
              </div>
              <Clock className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
            </div>

            {prefsFeedback && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                {prefsFeedback}
              </div>
            )}

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">Stop Arrival Alarm</div>
                  <div className="text-xs text-slate-500">
                    Alert when active trip ETA reaches your threshold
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
                  className={`min-h-[44px] px-4 py-2 text-xs font-semibold rounded-xl border ${
                    prefs?.stopAlarmEnabled
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-800 border-slate-300'
                  }`}
                >
                  {prefs?.stopAlarmEnabled ? 'Alarm On' : 'Alarm Off'}
                </button>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-700 mb-2">
                  Alert Before Stop Arrival
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {[5, 10, 15, 20].map((mins) => {
                    const selected = (prefs?.stopAlarmLeadMinutes ?? 10) === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        disabled={savingPrefs || !prefs}
                        onClick={() => void handleUpdatePreferences({ stopAlarmLeadMinutes: mins })}
                        className={`min-h-[44px] font-mono tabular-nums text-xs font-semibold rounded-xl border ${
                          selected
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {mins}m
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <label htmlFor="favorite-route-select" className="block text-xs font-medium text-slate-700 mb-1">
                  Favorite Route (Tracked Alongside Assigned Route)
                </label>
                <div className="flex gap-2">
                  <select
                    id="favorite-route-select"
                    disabled={savingPrefs}
                    value={prefs?.favoriteRouteId ?? ''}
                    onChange={(e) =>
                      void handleUpdatePreferences({
                        favoriteRouteId: e.target.value ? e.target.value : null,
                      })
                    }
                    className="flex-1 min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="">None selected</option>
                    {availableRoutes.map((route) => (
                      <option key={route.id} value={route.id}>
                        {route.code} · {route.name} (
                        {route.direction === 'TO_CAMPUS' ? 'Morning' : 'Evening'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </section>

          {/* Optional Location Fusion Consent */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                <span>Location Fusion Opt-In</span>
              </div>
              <p className="text-xs text-slate-500">
                Help keep map ETAs live strictly while you are BOARDED and driver GPS drops.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void toggleFusionConsent()}
              disabled={savingConsent}
              className={`min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-xl border shrink-0 ${
                fusionConsent
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-800 border-slate-300'
              }`}
            >
              {savingConsent ? 'Saving...' : fusionConsent ? 'Opted In' : 'Opt In'}
            </button>
          </section>
        </div>
      )}

      {/* TAB 4: Student Profile */}
      {activeTab === 'PROFILE' && <StudentProfileSection />}

      {/* Mobile Fixed Thumb Bottom Navigation (hidden on md+) */}
      <nav
        aria-label="Student portal tabs"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-sm border-t border-slate-200 grid grid-cols-4 px-2 py-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] print:hidden"
      >
        <button
          type="button"
          onClick={() => setActiveTab('TODAY')}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
            activeTab === 'TODAY' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
          }`}
        >
          <Bus className="w-5 h-5" aria-hidden="true" />
          <span>Today & Map</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('BOARD')}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
            activeTab === 'BOARD' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
          }`}
        >
          <QrCode className="w-5 h-5" aria-hidden="true" />
          <span>Scan / Code</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('PREFS')}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
            activeTab === 'PREFS' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
          }`}
        >
          <BellRing className="w-5 h-5" aria-hidden="true" />
          <span>Preferences</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('PROFILE')}
          className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
            activeTab === 'PROFILE' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
          }`}
        >
          <User className="w-5 h-5" aria-hidden="true" />
          <span>Profile</span>
        </button>
      </nav>
    </div>
  );
}
