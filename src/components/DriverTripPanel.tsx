import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Bus,
  CheckCircle2,
  Clock,
  LocateFixed,
  Lock,
  Megaphone,
  Navigation,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  Sun,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useI18n } from '../i18n/index.tsx';
import type {
  DriverAssignedTripRow,
  DriverIncidentRow,
  DriverIncidentType,
  DriverTripRosterResponse,
  GpsFreshnessState,
} from '../lib/api.ts';
import { EmptyState } from './EmptyState.tsx';

type DriverTab = 'DRIVE' | 'ROSTER' | 'ALERTS';
type RosterFilter = 'ALL' | 'EXPECTED' | 'BOARDED' | 'ABSENT_TODAY';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

function formatIstTime(iso: string | null | undefined): string {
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

function formatIstShort(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getFreshnessColorClass(state: GpsFreshnessState): string {
  if (state === 'LIVE') return 'text-emerald-700';
  if (state === 'STALE') return 'text-amber-700';
  if (state === 'OFFLINE') return 'text-red-700';
  return 'text-slate-600';
}

interface BatteryManagerLike {
  level: number;
  charging: boolean;
}

async function readDeviceBattery(): Promise<{
  batteryLevel: number | null;
  batteryCharging: boolean | null;
}> {
  if (typeof navigator === 'undefined') {
    return { batteryLevel: null, batteryCharging: null };
  }
  try {
    const getBattery = (
      navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> }
    ).getBattery;
    if (typeof getBattery !== 'function') {
      return { batteryLevel: null, batteryCharging: null };
    }
    const bat = await getBattery.call(navigator);
    const levelPct =
      typeof bat.level === 'number' && Number.isFinite(bat.level)
        ? Math.min(100, Math.max(0, Math.round(bat.level * 100)))
        : null;
    return {
      batteryLevel: levelPct,
      batteryCharging: typeof bat.charging === 'boolean' ? bat.charging : null,
    };
  } catch {
    return { batteryLevel: null, batteryCharging: null };
  }
}

function readBrowserPosition(): Promise<{
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  locationAgeSec: number;
}> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Device geolocation API is unavailable in this browser.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const ageSec = Math.min(
          86400,
          Math.max(0, Math.round((Date.now() - pos.timestamp) / 1000))
        );
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM:
            typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
              ? pos.coords.accuracy
              : null,
          speedMps:
            typeof pos.coords.speed === 'number' &&
            Number.isFinite(pos.coords.speed) &&
            pos.coords.speed >= 0
              ? pos.coords.speed
              : null,
          headingDeg:
            typeof pos.coords.heading === 'number' &&
            Number.isFinite(pos.coords.heading) &&
            pos.coords.heading >= 0 &&
            pos.coords.heading <= 360
              ? pos.coords.heading
              : null,
          locationAgeSec: ageSec,
        });
      },
      (geoErr) => {
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          reject(new Error('Location permission denied. Enable phone GPS access to stream location.'));
        } else if (geoErr.code === geoErr.POSITION_UNAVAILABLE) {
          reject(new Error('Phone GPS position is temporarily unavailable.'));
        } else if (geoErr.code === geoErr.TIMEOUT) {
          reject(new Error('GPS fix timed out. Try again outdoors or check phone location settings.'));
        } else {
          reject(new Error(geoErr.message || 'Unable to read device GPS location.'));
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 5000,
      }
    );
  });
}

const DELAY_PRESETS = [5, 10, 15, 20, 30] as const;

const BROADCAST_TEMPLATES = [
  {
    label: 'Heavy Traffic',
    title: 'Bus running slow in traffic',
    body: 'Encountering heavy traffic on the corridor. Bus is moving slowly; please wait at your stop.',
  },
  {
    label: 'Leaving in 5m',
    title: 'Leaving in 5 minutes',
    body: 'Bus is preparing to depart shortly. Please move to the boarding point now.',
  },
  {
    label: 'Parking Shifted',
    title: 'Temporary boarding bay update',
    body: 'Bus is parked slightly ahead of the regular bay due to congestion. Look for the fleet number.',
  },
] as const;

const INCIDENT_TYPES: Array<{ value: DriverIncidentType; label: string }> = [
  { value: 'SOS', label: 'SOS Emergency' },
  { value: 'BREAKDOWN', label: 'Mechanical Breakdown' },
  { value: 'ACCIDENT', label: 'Road Accident' },
  { value: 'TRAFFIC_DELAY', label: 'Severe Corridor Block' },
  { value: 'MEDICAL', label: 'Medical Assistance' },
  { value: 'OTHER', label: 'Other Incident' },
];

export function DriverTripPanel() {
  const { api } = useAuth();
  const { t } = useI18n();

  const [activeTab, setActiveTab] = useState<DriverTab>('DRIVE');
  const [trips, setTrips] = useState<DriverAssignedTripRow[]>([]);
  const [selectedTripId, setSelectedTripId] = useState<string>('');
  const [serviceDate, setServiceDate] = useState('');
  const [pingIntervalSeconds, setPingIntervalSeconds] = useState(20);
  const [loading, setLoading] = useState(true);
  const [actionTripId, setActionTripId] = useState<string | null>(null);
  const [confirmCompleteTripId, setConfirmCompleteTripId] = useState<string | null>(null);

  const [pinging, setPinging] = useState(false);
  const [autoPingEnabled, setAutoPingEnabled] = useState(true);

  const [error, setError] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Optional Keep-Awake (Screen Wake Lock API)
  const wakeLockSupported =
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    typeof (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } }).wakeLock?.request === 'function';
  const [keepAwakeWanted, setKeepAwakeWanted] = useState(false);
  const [keepAwakeActive, setKeepAwakeActive] = useState(false);
  const [keepAwakeMessage, setKeepAwakeMessage] = useState<string | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  // Next-stop controls
  const [notifyNextStopRiders, setNotifyNextStopRiders] = useState(true);
  const [advancingStop, setAdvancingStop] = useState(false);
  const [jumpStopOrder, setJumpStopOrder] = useState<string>('');

  // Roster & manual board state
  const [rosterData, setRosterData] = useState<Record<string, DriverTripRosterResponse>>({});
  const [loadingRosterId, setLoadingRosterId] = useState<string | null>(null);
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>('ALL');
  const [rosterSearch, setRosterSearch] = useState('');
  const [manualRollNumber, setManualRollNumber] = useState('');
  const [manualAuditNotes, setManualAuditNotes] = useState('');
  const [manualSubmitting, setManualSubmitting] = useState(false);

  // Mark Delay state
  const [delayMinutes, setDelayMinutes] = useState(10);
  const [delayStopId, setDelayStopId] = useState('');
  const [delayReason, setDelayReason] = useState('');
  const [sendingDelay, setSendingDelay] = useState(false);

  // Broadcast state
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  // SOS & Incidents state
  const [sosType, setSosType] = useState<DriverIncidentType>('SOS');
  const [sosSeverity, setSosSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('CRITICAL');
  const [sosDescription, setSosDescription] = useState('');
  const [sosArmed, setSosArmed] = useState(false);
  const [sendingSos, setSendingSos] = useState(false);
  const [incidentsByTrip, setIncidentsByTrip] = useState<Record<string, DriverIncidentRow[]>>({});
  const [loadingIncidentsTripId, setLoadingIncidentsTripId] = useState<string | null>(null);
  const [resolvingIncidentId, setResolvingIncidentId] = useState<string | null>(null);

  const inFlightPingRef = useRef(false);

  const loadRoster = useCallback(
    async (tripId: string) => {
      setLoadingRosterId(tripId);
      try {
        const res = await api.getDriverTripRoster(tripId);
        setRosterData((prev) => ({ ...prev, [tripId]: res }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load trip roster.');
      } finally {
        setLoadingRosterId((curr) => (curr === tripId ? null : curr));
      }
    },
    [api]
  );

  const loadIncidents = useCallback(
    async (tripId: string) => {
      setLoadingIncidentsTripId(tripId);
      try {
        const res = await api.listDriverTripIncidents(tripId);
        setIncidentsByTrip((prev) => ({ ...prev, [tripId]: res.incidents }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load trip incidents.');
      } finally {
        setLoadingIncidentsTripId((curr) => (curr === tripId ? null : curr));
      }
    },
    [api]
  );

  const loadTrips = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listDriverTrips();
      setTrips(res.trips);
      setServiceDate(res.serviceDate);
      setPingIntervalSeconds(res.pingPolicy.recommendedIntervalSeconds);

      setSelectedTripId((prev) => {
        if (prev && res.trips.some((t) => t.id === prev)) {
          return prev;
        }
        const preferred =
          res.trips.find((t) => t.status === 'ACTIVE') ??
          res.trips.find((t) => t.status === 'SCHEDULED') ??
          res.trips[0];
        return preferred ? preferred.id : '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load assigned trips.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadTrips();
  }, [loadTrips]);

  const activeTrip = useMemo(
    () => trips.find((t) => t.status === 'ACTIVE') ?? null,
    [trips]
  );

  const selectedTrip = useMemo(() => {
    if (!trips.length) return null;
    return trips.find((t) => t.id === selectedTripId) ?? activeTrip ?? trips[0];
  }, [trips, selectedTripId, activeTrip]);

  useEffect(() => {
    if (!selectedTrip) return;
    setJumpStopOrder(String(selectedTrip.telemetry.currentStopOrder || ''));
    setDelayStopId('');
    setSosArmed(false);
    setConfirmCompleteTripId(null);
  }, [selectedTrip?.id, selectedTrip?.telemetry.currentStopOrder]);

  useEffect(() => {
    if (!selectedTrip) return;
    if (activeTab === 'ROSTER' || !rosterData[selectedTrip.id]) {
      void loadRoster(selectedTrip.id);
    }
    if (activeTab === 'ALERTS' || !incidentsByTrip[selectedTrip.id]) {
      void loadIncidents(selectedTrip.id);
    }
  }, [selectedTrip?.id, activeTab, loadRoster, loadIncidents]);

  // Screen Wake Lock lifecycle (optional keep-awake while driving)
  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // Ignore release errors
      }
      wakeLockRef.current = null;
    }
    setKeepAwakeActive(false);
  }, []);

  const acquireWakeLock = useCallback(async () => {
    if (!wakeLockSupported) {
      setKeepAwakeActive(false);
      setKeepAwakeMessage('Keep-awake is not supported on this browser.');
      return;
    }
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return;
    }
    try {
      const wakeLockApi = (
        navigator as Navigator & {
          wakeLock: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
        }
      ).wakeLock;
      const sentinel = await wakeLockApi.request('screen');
      wakeLockRef.current = sentinel;
      setKeepAwakeActive(true);
      setKeepAwakeMessage(null);
      sentinel.addEventListener?.('release', () => {
        wakeLockRef.current = null;
        setKeepAwakeActive(false);
      });
    } catch (err) {
      setKeepAwakeActive(false);
      setKeepAwakeMessage(
        err instanceof Error
          ? `Keep-awake unavailable: ${err.message}`
          : 'Screen keep-awake blocked by device battery settings.'
      );
    }
  }, [wakeLockSupported]);

  useEffect(() => {
    if (!keepAwakeWanted) {
      void releaseWakeLock();
      return;
    }

    void acquireWakeLock();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && keepAwakeWanted && !wakeLockRef.current) {
        void acquireWakeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [keepAwakeWanted, acquireWakeLock, releaseWakeLock]);

  useEffect(() => {
    return () => {
      void releaseWakeLock();
    };
  }, [releaseWakeLock]);

  const sendSinglePing = useCallback(
    async (tripId: string) => {
      if (inFlightPingRef.current) return;
      inFlightPingRef.current = true;
      setPinging(true);
      setGpsError(null);

      try {
        const [coords, battery] = await Promise.all([
          readBrowserPosition(),
          readDeviceBattery(),
        ]);
        const res = await api.sendDriverLocationPing(tripId, {
          ...coords,
          batteryLevel: battery.batteryLevel,
          batteryCharging: battery.batteryCharging,
          capturedAt: new Date().toISOString(),
        });

        setTrips((prev) =>
          prev.map((item) =>
            item.id === tripId
              ? {
                  ...item,
                  telemetry: {
                    ...item.telemetry,
                    lat: coords.lat,
                    lng: coords.lng,
                    accuracyM: coords.accuracyM !== null ? Math.round(coords.accuracyM) : null,
                    speedMps: coords.speedMps,
                    headingDeg: coords.headingDeg !== null ? Math.round(coords.headingDeg) : null,
                    lastGpsAt: new Date().toISOString(),
                    batteryLevel: battery.batteryLevel,
                    batteryCharging: battery.batteryCharging,
                    locationAgeSec: coords.locationAgeSec,
                    health: res.health ?? item.telemetry.health,
                    currentStopOrder: res.currentStopOrder,
                    gpsFreshness: res.gpsFreshness,
                  },
                }
              : item
          )
        );
        setStatusNotice(
          `GPS ping sent (${res.gpsFreshness.state}${
            res.health && res.health.status !== 'OK' ? ` · ${res.health.status}` : ''
          }).`
        );
      } catch (err) {
        setGpsError(err instanceof Error ? err.message : 'Failed to transmit GPS ping.');
      } finally {
        inFlightPingRef.current = false;
        setPinging(false);
      }
    },
    [api]
  );

  useEffect(() => {
    if (!activeTrip || !autoPingEnabled) return;

    const intervalMs = Math.min(30_000, Math.max(15_000, pingIntervalSeconds * 1000));
    const timer = window.setInterval(() => {
      void sendSinglePing(activeTrip.id);
    }, intervalMs);

    return () => {
      window.clearInterval(timer);
    };
  }, [activeTrip, autoPingEnabled, pingIntervalSeconds, sendSinglePing]);

  async function handleStartTrip(tripId: string) {
    setActionTripId(tripId);
    setError(null);
    setGpsError(null);
    setStatusNotice(null);

    let initialGps:
      | {
          lat: number;
          lng: number;
          accuracyM?: number | null;
          speedMps?: number | null;
          headingDeg?: number | null;
        }
      | undefined;

    try {
      initialGps = await readBrowserPosition();
    } catch (geoErr) {
      setGpsError(
        geoErr instanceof Error
          ? `${geoErr.message} Trip started without initial GPS fix.`
          : 'Trip started without initial GPS fix.'
      );
    }

    try {
      await api.startDriverTrip(tripId, initialGps);
      setAutoPingEnabled(true);
      setSelectedTripId(tripId);
      setStatusNotice('Trip is now ACTIVE. Phone GPS pings run automatically.');
      await loadTrips();
      await loadRoster(tripId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start trip.');
    } finally {
      setActionTripId(null);
    }
  }

  async function handleCompleteTrip(tripId: string) {
    setActionTripId(tripId);
    setError(null);
    setStatusNotice(null);

    try {
      await api.completeDriverTrip(tripId);
      setAutoPingEnabled(false);
      setConfirmCompleteTripId(null);
      if (keepAwakeWanted) {
        setKeepAwakeWanted(false);
      }
      setStatusNotice('Trip marked COMPLETED. GPS streaming stopped.');
      await loadTrips();
      await loadRoster(tripId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete trip.');
    } finally {
      setActionTripId(null);
    }
  }

  async function handleAdvanceNextStop(tripId: string, explicitStopOrder?: number) {
    setAdvancingStop(true);
    setError(null);
    setStatusNotice(null);

    try {
      const res = await api.advanceDriverNextStop(tripId, {
        ...(explicitStopOrder !== undefined ? { stopOrder: explicitStopOrder } : {}),
        notifyNextStopRiders,
      });

      setTrips((prev) =>
        prev.map((item) =>
          item.id === tripId
            ? {
                ...item,
                telemetry: {
                  ...item.telemetry,
                  currentStopOrder: res.currentStopOrder,
                },
              }
            : item
        )
      );

      setStatusNotice(
        res.nextStop
          ? `Reached #${res.currentStop.stopOrder} ${res.currentStop.stopName}. Next stop: #${res.nextStop.stopOrder} ${res.nextStop.stopName}.`
          : `Reached final stop #${res.currentStop.stopOrder} ${res.currentStop.stopName}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update stop progress.');
    } finally {
      setAdvancingStop(false);
    }
  }

  async function handleManualBoard(
    tripId: string,
    target: { studentId?: string; rollNumber?: string },
    explicitNotes?: string
  ) {
    const notes = (explicitNotes ?? manualAuditNotes).trim();
    if (notes.length < 3) {
      setError('Enter an audit reason (at least 3 characters) for manual boarding.');
      return;
    }

    setManualSubmitting(true);
    setError(null);
    setStatusNotice(null);
    try {
      const res = await api.manualDriverMarkBoarded(tripId, {
        ...target,
        auditNotes: notes,
      });
      setManualRollNumber('');
      setManualAuditNotes('');
      setStatusNotice(
        `Student marked boarded (${res.boardedCount}/${res.capacity})${
          res.capacityWarning ? ' — capacity warning' : ''
        }.`
      );
      await loadRoster(tripId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manual boarding failed.');
    } finally {
      setManualSubmitting(false);
    }
  }

  async function handleMarkDelay(e: FormEvent) {
    e.preventDefault();
    if (!selectedTrip) return;

    const mins = Math.min(240, Math.max(1, Math.round(Number(delayMinutes) || 0)));
    setSendingDelay(true);
    setError(null);
    setStatusNotice(null);

    try {
      const res = await api.dispatchNotificationEvent({
        event: 'delay',
        tripId: selectedTrip.id,
        routeId: selectedTrip.routeId,
        ...(delayStopId ? { stopId: delayStopId } : {}),
        delayMinutes: mins,
        ...(delayReason.trim() ? { reason: delayReason.trim() } : {}),
        priority: mins >= 20 ? 'HIGH' : 'NORMAL',
      });
      setDelayReason('');
      setStatusNotice(
        `Delay notice (+${mins} min) queued for ${res.total} route riders (${res.sentCount} pushed).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send delay alert.');
    } finally {
      setSendingDelay(false);
    }
  }

  async function handleSendBroadcast(e: FormEvent) {
    e.preventDefault();
    if (!selectedTrip) return;

    const title = broadcastTitle.trim();
    const body = broadcastBody.trim();
    if (title.length < 2 || body.length < 3) {
      setError('Enter both a short broadcast title and message.');
      return;
    }

    setSendingBroadcast(true);
    setError(null);
    setStatusNotice(null);

    try {
      const res = await api.dispatchNotificationEvent({
        event: 'broadcast',
        tripId: selectedTrip.id,
        routeId: selectedTrip.routeId,
        audience: 'ROUTE',
        title,
        body,
      });
      setBroadcastTitle('');
      setBroadcastBody('');
      setStatusNotice(
        `Broadcast sent to ${res.total} route recipients (${res.sentCount} push deliveries).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send route broadcast.');
    } finally {
      setSendingBroadcast(false);
    }
  }

  async function handleTriggerSos() {
    if (!selectedTrip) return;

    const cleanDescription = sosDescription.trim();
    if (cleanDescription.length < 3) {
      setError('Describe the emergency or breakdown (at least 3 characters) before sending SOS.');
      return;
    }

    setSendingSos(true);
    setError(null);
    setStatusNotice(null);

    let liveCoords: { lat: number; lng: number } | null = null;
    let usedStaleCoords = false;
    try {
      const pos = await readBrowserPosition();
      liveCoords = { lat: pos.lat, lng: pos.lng };
    } catch {
      if (selectedTrip.telemetry.lat !== null && selectedTrip.telemetry.lng !== null) {
        liveCoords = { lat: selectedTrip.telemetry.lat, lng: selectedTrip.telemetry.lng };
        usedStaleCoords = true;
      }
    }

    try {
      const res = await api.triggerDriverSos(selectedTrip.id, {
        type: sosType,
        severity: sosSeverity,
        description: cleanDescription,
        ...(liveCoords ? { lat: liveCoords.lat, lng: liveCoords.lng } : {}),
      });
      setSosDescription('');
      setSosArmed(false);
      setStatusNotice(
        `CRITICAL ${res.incident.type} logged and alerted ${res.notifiedTotal} recipients (${res.sentCount} pushed).${
          usedStaleCoords ? ' Sent using last-known GPS coordinates (live GPS unavailable).' : ''
        }`
      );
      await loadIncidents(selectedTrip.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to trigger SOS alert.');
    } finally {
      setSendingSos(false);
    }
  }

  async function handleResolveIncident(incidentId: string) {
    if (!selectedTrip) return;
    setResolvingIncidentId(incidentId);
    setError(null);
    try {
      await api.resolveDriverIncident(incidentId, 'Resolved by driver from cab console');
      setStatusNotice('Incident marked as resolved.');
      await loadIncidents(selectedTrip.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve incident.');
    } finally {
      setResolvingIncidentId(null);
    }
  }

  const selectedRoster = selectedTrip ? rosterData[selectedTrip.id] : undefined;
  const selectedIncidents = selectedTrip ? incidentsByTrip[selectedTrip.id] ?? [] : [];

  const filteredRoster = useMemo(() => {
    if (!selectedRoster) return [];
    const q = rosterSearch.trim().toLowerCase();
    return selectedRoster.roster.filter((student) => {
      if (rosterFilter !== 'ALL' && student.rosterStatus !== rosterFilter) {
        return false;
      }
      if (!q) return true;
      return (
        student.fullName.toLowerCase().includes(q) ||
        student.rollNumber.toLowerCase().includes(q) ||
        (student.stopName ?? '').toLowerCase().includes(q)
      );
    });
  }, [selectedRoster, rosterFilter, rosterSearch]);

  const currentStopObj = useMemo(() => {
    if (!selectedTrip) return null;
    return (
      selectedTrip.stops.find((s) => s.stopOrder === selectedTrip.telemetry.currentStopOrder) ?? null
    );
  }, [selectedTrip]);

  const nextStopObj = useMemo(() => {
    if (!selectedTrip) return null;
    const currentOrder = selectedTrip.telemetry.currentStopOrder ?? 0;
    return selectedTrip.stops.find((s) => s.stopOrder > currentOrder) ?? null;
  }, [selectedTrip]);

  const openIncidentCount = useMemo(
    () => selectedIncidents.filter((inc) => inc.status === 'OPEN').length,
    [selectedIncidents]
  );

  return (
    <div className="space-y-4 pb-24 md:pb-6">
      {/* Top Duty Header & Trip Switcher */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Cab Operations {serviceDate ? `· ${serviceDate}` : ''}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Driver phone GPS every{' '}
              <span className="font-mono tabular-nums">{pingIntervalSeconds}s</span> (15–30s window)
              while trip is active.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setKeepAwakeWanted((prev) => !prev)}
              disabled={!wakeLockSupported}
              aria-pressed={keepAwakeWanted}
              className={`min-h-[44px] inline-flex items-center gap-2 px-3 py-2 text-xs font-medium border rounded-xl transition-colors ${
                keepAwakeWanted && keepAwakeActive
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              } disabled:opacity-50`}
            >
              <Sun className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {!wakeLockSupported
                  ? 'Keep-Awake Unsupported'
                  : keepAwakeWanted && keepAwakeActive
                    ? 'Screen Awake: ON'
                    : 'Keep Screen Awake'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void loadTrips()}
              disabled={loading}
              className="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {keepAwakeMessage && (
          <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
            {keepAwakeMessage}
          </div>
        )}

        {trips.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {trips.map((trip) => {
              const selected = selectedTrip?.id === trip.id;
              return (
                <button
                  key={trip.id}
                  type="button"
                  onClick={() => setSelectedTripId(trip.id)}
                  className={`min-h-[44px] shrink-0 px-3.5 py-2 text-left rounded-xl border transition-colors ${
                    selected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <div className="text-xs font-mono font-semibold">
                    {trip.routeCode} · {trip.bus.fleetNumber}
                  </div>
                  <div
                    className={`text-[11px] tabular-nums ${
                      selected ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {trip.status} · {formatIstShort(trip.scheduledStartAt)} IST
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Desktop Inline Tab Switcher */}
        {selectedTrip && (
          <div className="hidden md:grid grid-cols-3 gap-2 pt-1 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setActiveTab('DRIVE')}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl border ${
                activeTab === 'DRIVE'
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Navigation className="w-4 h-4" aria-hidden="true" />
              <span>Trip & Next Stop</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ROSTER')}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl border ${
                activeTab === 'ROSTER'
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Users className="w-4 h-4" aria-hidden="true" />
              <span>
                Roster & Manual Board
                {selectedRoster
                  ? ` (${selectedRoster.summary.boardedCount}/${selectedRoster.summary.expectedCount})`
                  : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ALERTS')}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl border ${
                activeTab === 'ALERTS'
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <ShieldAlert className="w-4 h-4" aria-hidden="true" />
              <span>
                Delay, Broadcast & SOS{openIncidentCount > 0 ? ` (${openIncidentCount})` : ''}
              </span>
            </button>
          </div>
        )}
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {gpsError && (
        <div
          role="status"
          className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{gpsError}</span>
        </div>
      )}

      {statusNotice && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      )}

      {loading ? (
        <section className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-500">
          Loading assigned duty trips...
        </section>
      ) : !selectedTrip ? (
        <EmptyState
          icon={Bus}
          title={t('empty.driverNoTripsTitle')}
          description={t('empty.driverNoTripsDesc', { serviceDate: serviceDate || 'today' })}
        />
      ) : (
        <>
          {/* Selected Trip Summary Strip */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                  <span className="font-mono text-teal-700">{selectedTrip.routeCode}</span>
                  <span>·</span>
                  <span>{selectedTrip.routeName}</span>
                </div>
                <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    Bus{' '}
                    <strong className="font-mono text-slate-900">
                      {selectedTrip.bus.fleetNumber}
                    </strong>{' '}
                    (<span className="font-mono">{selectedTrip.bus.publicCode}</span>)
                  </span>
                  <span>
                    {selectedTrip.direction === 'TO_CAMPUS' ? 'To Campus' : 'From Campus'}
                  </span>
                  <span className="tabular-nums">
                    Scheduled {formatIstShort(selectedTrip.scheduledStartAt)} IST
                  </span>
                </div>
                {selectedTrip.isSubstituteBus && (
                  <div className="text-xs text-amber-800 font-medium">
                    Substitute Bus Assigned
                    {selectedTrip.substituteReason ? ` — ${selectedTrip.substituteReason}` : ''}
                  </div>
                )}
              </div>

              <div className="text-right">
                <div className="text-xs font-mono font-semibold text-slate-900">
                  {selectedTrip.status}
                </div>
                {selectedTrip.status === 'ACTIVE' && (
                  <div
                    className={`text-xs font-medium mt-0.5 tabular-nums ${getFreshnessColorClass(
                      selectedTrip.telemetry.gpsFreshness.state
                    )}`}
                  >
                    GPS: {selectedTrip.telemetry.gpsFreshness.state}
                    {selectedTrip.telemetry.gpsFreshness.ageSeconds !== null
                      ? ` (${selectedTrip.telemetry.gpsFreshness.ageSeconds}s)`
                      : ''}
                  </div>
                )}
              </div>
            </div>

            {selectedTrip.status === 'SCHEDULED' && (
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-600">
                  Boarding remains blocked until you start this trip.
                </span>
                <button
                  type="button"
                  onClick={() => void handleStartTrip(selectedTrip.id)}
                  disabled={
                    actionTripId === selectedTrip.id ||
                    Boolean(activeTrip && activeTrip.id !== selectedTrip.id)
                  }
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl disabled:opacity-50 w-full sm:w-auto"
                >
                  <Play className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {actionTripId === selectedTrip.id
                      ? 'Starting Trip...'
                      : activeTrip && activeTrip.id !== selectedTrip.id
                        ? 'Finish Active Trip First'
                        : 'Start Trip'}
                  </span>
                </button>
              </div>
            )}

            {selectedTrip.status === 'COMPLETED' && (
              <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 tabular-nums">
                Started {formatIstTime(selectedTrip.startedAt)} IST · Completed{' '}
                {formatIstTime(selectedTrip.completedAt)} IST
              </div>
            )}
          </section>

          {/* TAB 1: DRIVE, GPS TELEMETRY, NEXT-STOP STEPPER, END TRIP */}
          {activeTab === 'DRIVE' && (
            <div className="space-y-4">
              {selectedTrip.status === 'ACTIVE' ? (
                <>
                  {/* Next-Stop Progression Card */}
                  <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
                    <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          Stop Progression
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          {selectedTrip.stops.length > 0
                            ? `Stop ${selectedTrip.telemetry.currentStopOrder || 0} of ${selectedTrip.stops.length}`
                            : 'No route stops configured'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('ALERTS')}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 rounded-xl"
                      >
                        <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                        <span>SOS / Delay</span>
                      </button>
                    </div>

                    {selectedTrip.stops.length > 0 ? (
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                              Current / Last Reached
                            </div>
                            <div className="text-sm font-semibold text-slate-900 mt-1">
                              {currentStopObj
                                ? `#${currentStopObj.stopOrder} ${currentStopObj.stopName}`
                                : 'Trip Origin (Before Stop #1)'}
                            </div>
                            {currentStopObj && (
                              <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                                {currentStopObj.stopCode} · +{currentStopObj.offsetMinutesFromStart}m
                              </div>
                            )}
                          </div>

                          <div className="p-3.5 rounded-xl bg-teal-50/70 border border-teal-200">
                            <div className="text-[11px] font-medium uppercase tracking-wide text-teal-800">
                              Upcoming Next Stop
                            </div>
                            <div className="text-sm font-semibold text-slate-900 mt-1">
                              {nextStopObj
                                ? `#${nextStopObj.stopOrder} ${nextStopObj.stopName}`
                                : 'Final Stop Reached'}
                            </div>
                            {nextStopObj && (
                              <div className="text-xs text-teal-800 font-mono tabular-nums mt-0.5">
                                {nextStopObj.stopCode} · +{nextStopObj.offsetMinutesFromStart}m
                              </div>
                            )}
                          </div>
                        </div>

                        <label className="flex items-center gap-2.5 text-xs text-slate-700 min-h-[44px] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={notifyNextStopRiders}
                            onChange={(e) => setNotifyNextStopRiders(e.target.checked)}
                            className="w-4 h-4 rounded border-slate-300 text-teal-700"
                          />
                          <span>
                            Send stop-arrival alarm to riders waiting at the upcoming stop
                          </span>
                        </label>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                          <button
                            type="button"
                            disabled={advancingStop || !nextStopObj}
                            onClick={() => void handleAdvanceNextStop(selectedTrip.id)}
                            className="sm:col-span-7 min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl disabled:opacity-50"
                          >
                            <ArrowRight className="w-4 h-4" aria-hidden="true" />
                            <span>
                              {advancingStop
                                ? 'Updating Stop...'
                                : nextStopObj
                                  ? `Mark Reached: #${nextStopObj.stopOrder} ${nextStopObj.stopName}`
                                  : 'Final Stop Reached'}
                            </span>
                          </button>

                          <div className="sm:col-span-5 flex gap-2">
                            <select
                              aria-label="Jump to specific stop"
                              value={jumpStopOrder}
                              onChange={(e) => setJumpStopOrder(e.target.value)}
                              className="flex-1 min-h-[48px] px-2.5 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                            >
                              <option value="">Select stop...</option>
                              {selectedTrip.stops.map((stop) => (
                                <option key={stop.stopId} value={String(stop.stopOrder)}>
                                  #{stop.stopOrder} {stop.stopName}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={advancingStop || !jumpStopOrder}
                              onClick={() => {
                                const parsed = Number(jumpStopOrder);
                                if (Number.isInteger(parsed) && parsed > 0) {
                                  void handleAdvanceNextStop(selectedTrip.id, parsed);
                                }
                              }}
                              className="min-h-[48px] px-3.5 py-2 text-xs font-semibold text-slate-800 border border-slate-300 bg-white hover:bg-slate-50 rounded-xl disabled:opacity-50"
                            >
                              Set
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-500">
                        No route stops found for this route. Ask Admin to configure route stops.
                      </div>
                    )}
                  </section>

                  {/* Phone GPS Telemetry Card */}
                  <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <h3 className="text-sm font-semibold text-slate-900">Driver Phone GPS</h3>
                      <div className="flex items-center gap-2 text-xs font-mono font-semibold tabular-nums">
                        {selectedTrip.telemetry.health && (
                          <span
                            className={`px-2 py-0.5 rounded-md border ${
                              selectedTrip.telemetry.health.status === 'OK'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : selectedTrip.telemetry.health.status === 'GPS_WEAK'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-red-50 text-red-800 border-red-200'
                            }`}
                          >
                            {selectedTrip.telemetry.health.status}
                          </span>
                        )}
                        <span
                          className={getFreshnessColorClass(
                            selectedTrip.telemetry.gpsFreshness.state
                          )}
                        >
                          {selectedTrip.telemetry.gpsFreshness.state}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <div className="text-slate-500">Coordinates</div>
                        <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                          {selectedTrip.telemetry.lat !== null && selectedTrip.telemetry.lng !== null
                            ? `${selectedTrip.telemetry.lat.toFixed(5)}, ${selectedTrip.telemetry.lng.toFixed(5)}`
                            : 'Awaiting GPS fix'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Last Ping (IST)</div>
                        <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                          {formatIstTime(selectedTrip.telemetry.lastGpsAt)}
                          {selectedTrip.telemetry.accuracyM !== null
                            ? ` · ±${selectedTrip.telemetry.accuracyM}m`
                            : ''}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Speed</div>
                        <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                          {selectedTrip.telemetry.speedMps !== null
                            ? `${Math.round(selectedTrip.telemetry.speedMps * 3.6)} km/h`
                            : '-- km/h'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Phone Battery</div>
                        <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                          {selectedTrip.telemetry.batteryLevel !== null &&
                          selectedTrip.telemetry.batteryLevel !== undefined
                            ? `${selectedTrip.telemetry.batteryLevel}%${
                                selectedTrip.telemetry.batteryCharging ? ' (Charging)' : ''
                              }`
                            : 'Unavailable'}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => void sendSinglePing(selectedTrip.id)}
                        disabled={pinging}
                        className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl disabled:opacity-60"
                      >
                        <LocateFixed className="w-4 h-4" aria-hidden="true" />
                        <span>{pinging ? 'Sending GPS...' : 'Send GPS Ping Now'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setAutoPingEnabled((prev) => !prev)}
                        className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-xl"
                      >
                        {autoPingEnabled ? (
                          <>
                            <Pause className="w-4 h-4" aria-hidden="true" />
                            <span>Pause Auto-Ping ({pingIntervalSeconds}s)</span>
                          </>
                        ) : (
                          <>
                            <Navigation className="w-4 h-4" aria-hidden="true" />
                            <span>Resume Auto-Ping ({pingIntervalSeconds}s)</span>
                          </>
                        )}
                      </button>
                    </div>
                  </section>

                  {/* End Trip Safety Confirmation */}
                  <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">Complete Trip</h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Stops GPS pings and notifies boarded riders that the trip has reached.
                        </p>
                      </div>

                      {confirmCompleteTripId === selectedTrip.id ? (
                        <div className="flex items-center gap-2 w-full sm:w-auto">
                          <button
                            type="button"
                            onClick={() => setConfirmCompleteTripId(null)}
                            className="flex-1 sm:flex-none min-h-[44px] px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCompleteTrip(selectedTrip.id)}
                            disabled={actionTripId === selectedTrip.id}
                            className="flex-1 sm:flex-none min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl disabled:opacity-60"
                          >
                            <Square className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {actionTripId === selectedTrip.id ? 'Completing...' : 'Confirm End Trip'}
                            </span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCompleteTripId(selectedTrip.id)}
                          className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-900 border border-slate-300 bg-white hover:bg-slate-50 rounded-xl"
                        >
                          <Square className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>End Trip</span>
                        </button>
                      )}
                    </div>
                  </section>
                </>
              ) : (
                <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
                  <div className="text-sm font-semibold text-slate-900">Route Stops Overview</div>
                  {selectedTrip.stops.length === 0 ? (
                    <div className="text-xs text-slate-500">No stops configured on this route.</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {selectedTrip.stops.map((stop) => (
                        <div
                          key={stop.stopId}
                          className="py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <span className="font-mono font-semibold text-slate-700">
                              #{stop.stopOrder}
                            </span>{' '}
                            <span className="font-medium text-slate-900">{stop.stopName}</span>
                          </div>
                          <span className="font-mono tabular-nums text-slate-500">
                            +{stop.offsetMinutesFromStart}m
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {/* TAB 2: ROSTER & MANUAL BOARDING */}
          {activeTab === 'ROSTER' && (
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Trip Roster ({selectedTrip.routeCode})
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {selectedRoster?.summary.enforceCapacityHardStop
                      ? 'Capacity hard-stop is enabled by college policy.'
                      : 'Soft capacity warning mode active.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void loadRoster(selectedTrip.id)}
                  disabled={loadingRosterId === selectedTrip.id}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-teal-700 border border-teal-200 rounded-xl hover:bg-teal-50 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      loadingRosterId === selectedTrip.id ? 'animate-spin' : ''
                    }`}
                    aria-hidden="true"
                  />
                  <span>{loadingRosterId === selectedTrip.id ? 'Refreshing...' : 'Refresh'}</span>
                </button>
              </div>

              {selectedRoster && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Expected</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {selectedRoster.summary.expectedCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                    <div className="text-emerald-800">Boarded</div>
                    <div className="text-base font-bold font-mono tabular-nums text-emerald-900 mt-0.5">
                      {selectedRoster.summary.boardedCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                    <div className="text-amber-800">Absent</div>
                    <div className="text-base font-bold font-mono tabular-nums text-amber-900 mt-0.5">
                      {selectedRoster.summary.absentCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Seats Used</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {selectedRoster.summary.boardedCount}/{selectedRoster.summary.capacity}
                    </div>
                  </div>
                </div>
              )}

              {/* Manual Roll Number Override (only when trip is ACTIVE) */}
              {selectedTrip.status === 'ACTIVE' && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900">
                    Manual Boarding by Roll Number (Audited)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                    <div className="sm:col-span-4">
                      <label
                        htmlFor="manual-roll-input"
                        className="block text-[11px] font-medium text-slate-600 mb-1"
                      >
                        Roll Number
                      </label>
                      <input
                        id="manual-roll-input"
                        type="text"
                        value={manualRollNumber}
                        onChange={(e) => setManualRollNumber(e.target.value)}
                        placeholder="e.g. 22CBIT101"
                        className="w-full min-h-[44px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl bg-white"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <label
                        htmlFor="manual-audit-input"
                        className="block text-[11px] font-medium text-slate-600 mb-1"
                      >
                        Audit Reason (used for manual actions)
                      </label>
                      <input
                        id="manual-audit-input"
                        type="text"
                        value={manualAuditNotes}
                        onChange={(e) => setManualAuditNotes(e.target.value)}
                        placeholder="e.g. Phone battery dead / QR sticker unreadable"
                        className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="button"
                        disabled={manualSubmitting || !manualRollNumber.trim()}
                        onClick={() =>
                          void handleManualBoard(selectedTrip.id, {
                            rollNumber: manualRollNumber.trim(),
                          })
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl disabled:opacity-50"
                      >
                        {manualSubmitting ? 'Marking...' : 'Manual Board'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Search & Status Filter */}
              <div className="space-y-2.5">
                <div className="relative">
                  <Search
                    className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                    placeholder="Search student name, roll number, or stop..."
                    aria-label="Search roster"
                    className="w-full min-h-[44px] pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                  />
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { key: 'ALL', label: 'All' },
                      { key: 'EXPECTED', label: 'Expected' },
                      { key: 'BOARDED', label: 'Boarded' },
                      { key: 'ABSENT_TODAY', label: 'Absent' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setRosterFilter(item.key)}
                      className={`min-h-[44px] px-2 py-2 text-xs font-semibold rounded-xl border ${
                        rosterFilter === item.key
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {!selectedRoster ? (
                <div className="py-4 text-xs text-slate-500">Loading trip roster...</div>
              ) : filteredRoster.length === 0 ? (
                <div className="py-4 text-xs text-slate-500">
                  No riders match the current filter.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredRoster.map((student) => (
                    <div
                      key={student.studentId}
                      className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900">
                          <span className="font-mono">{student.rollNumber}</span> ·{' '}
                          {student.fullName}
                          {student.isFallbackRider ? ' (Fallback)' : ''}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          {student.stopName ?? 'No stop'}
                          {student.boarding
                            ? ` · ${student.boarding.method}${
                                student.boarding.distanceToBusM !== null
                                  ? ` (${student.boarding.distanceToBusM}m)`
                                  : ''
                              } · ${formatIstShort(student.boarding.boardedAt)} IST`
                            : student.absence
                              ? ` · Absent (${student.absence.scope})`
                              : ''}
                        </div>
                        {student.boarding?.auditNotes && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Audit: {student.boarding.auditNotes}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span
                          className={`font-mono font-semibold ${
                            student.rosterStatus === 'BOARDED'
                              ? 'text-emerald-700'
                              : student.rosterStatus === 'ABSENT_TODAY'
                                ? 'text-amber-700'
                                : 'text-slate-700'
                          }`}
                        >
                          {student.rosterStatus}
                        </span>

                        {selectedTrip.status === 'ACTIVE' && student.rosterStatus !== 'BOARDED' && (
                          <button
                            type="button"
                            disabled={manualSubmitting}
                            onClick={() =>
                              void handleManualBoard(
                                selectedTrip.id,
                                { studentId: student.studentId },
                                manualAuditNotes.trim() || 'Driver manual check-in on bus'
                              )
                            }
                            className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-xl hover:bg-teal-100 disabled:opacity-50"
                          >
                            Mark Boarded
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TAB 3: MARK DELAY, ROUTE BROADCAST & SOS EMERGENCY */}
          {activeTab === 'ALERTS' && (
            <div className="space-y-4">
              {/* Mark Delay */}
              <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Mark Delay</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Notify riders on {selectedTrip.routeCode} about route or stop delay.
                    </p>
                  </div>
                  <Clock className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                </div>

                <form onSubmit={(e) => void handleMarkDelay(e)} className="space-y-3">
                  <div>
                    <div className="text-xs font-medium text-slate-700 mb-1.5">
                      Quick Delay Duration (Minutes)
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {DELAY_PRESETS.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setDelayMinutes(mins)}
                          className={`min-h-[44px] font-mono tabular-nums text-xs font-semibold rounded-xl border ${
                            delayMinutes === mins
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          +{mins}m
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="delay-minutes-input"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Delay Minutes
                      </label>
                      <input
                        id="delay-minutes-input"
                        type="number"
                        min={1}
                        max={240}
                        value={delayMinutes}
                        onChange={(e) => setDelayMinutes(Number(e.target.value))}
                        className="w-full min-h-[44px] px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-xl"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="delay-stop-select"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Affected Stop (Optional)
                      </label>
                      <select
                        id="delay-stop-select"
                        value={delayStopId}
                        onChange={(e) => setDelayStopId(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                      >
                        <option value="">Entire Route ({selectedTrip.routeCode})</option>
                        {selectedTrip.stops.map((stop) => (
                          <option key={stop.stopId} value={stop.stopId}>
                            #{stop.stopOrder} {stop.stopName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="delay-reason-input"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Reason (Optional)
                    </label>
                    <input
                      id="delay-reason-input"
                      type="text"
                      value={delayReason}
                      onChange={(e) => setDelayReason(e.target.value)}
                      placeholder="e.g. Waterlogging near Madhapur junction"
                      className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-xl"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={sendingDelay}
                    className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl disabled:opacity-50"
                  >
                    <Bell className="w-4 h-4" aria-hidden="true" />
                    <span>{sendingDelay ? 'Sending Delay Alert...' : 'Send Delay Alert'}</span>
                  </button>
                </form>
              </section>

              {/* Broadcast to Route */}
              <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Route Broadcast</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Push an announcement to students and parents assigned to {selectedTrip.routeCode}.
                    </p>
                  </div>
                  <Megaphone className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                </div>

                <div className="flex flex-wrap gap-2">
                  {BROADCAST_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => {
                        setBroadcastTitle(tpl.title);
                        setBroadcastBody(tpl.body);
                      }}
                      className="min-h-[44px] px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>

                <form onSubmit={(e) => void handleSendBroadcast(e)} className="space-y-3">
                  <div>
                    <label
                      htmlFor="broadcast-title-input"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Title
                    </label>
                    <input
                      id="broadcast-title-input"
                      type="text"
                      value={broadcastTitle}
                      onChange={(e) => setBroadcastTitle(e.target.value)}
                      placeholder="e.g. Bus waiting at main gate"
                      maxLength={140}
                      className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-xl"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="broadcast-body-input"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Message
                    </label>
                    <textarea
                      id="broadcast-body-input"
                      rows={3}
                      value={broadcastBody}
                      onChange={(e) => setBroadcastBody(e.target.value)}
                      placeholder="Write a clear message for riders and parents..."
                      maxLength={500}
                      className="w-full px-3 py-2.5 text-xs border border-slate-300 rounded-xl"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={sendingBroadcast}
                    className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl disabled:opacity-50"
                  >
                    <Megaphone className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {sendingBroadcast ? 'Sending Broadcast...' : 'Broadcast to Route'}
                    </span>
                  </button>
                </form>
              </section>

              {/* SOS Emergency & Breakdown */}
              <section className="bg-white border border-red-200 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-red-100 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-red-900">SOS & Incident Alert</h3>
                    <p className="text-xs text-red-700 mt-0.5">
                      Logs an incident with GPS coordinates and pushes a critical alert to Transport
                      Admin, route students, and parents (bypasses quiet hours).
                    </p>
                  </div>
                  <ShieldAlert className="w-5 h-5 text-red-700 shrink-0" aria-hidden="true" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="sos-type-select"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Incident Type
                    </label>
                    <select
                      id="sos-type-select"
                      value={sosType}
                      onChange={(e) => {
                        setSosType(e.target.value as DriverIncidentType);
                        setSosArmed(false);
                      }}
                      className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                    >
                      {INCIDENT_TYPES.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="sos-severity-select"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Severity
                    </label>
                    <select
                      id="sos-severity-select"
                      value={sosSeverity}
                      onChange={(e) => {
                        setSosSeverity(
                          e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
                        );
                        setSosArmed(false);
                      }}
                      className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                    >
                      <option value="CRITICAL">CRITICAL (Immediate SOS)</option>
                      <option value="HIGH">HIGH (Breakdown / Urgent)</option>
                      <option value="MEDIUM">MEDIUM</option>
                      <option value="LOW">LOW</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="sos-desc-input"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Incident Details
                  </label>
                  <textarea
                    id="sos-desc-input"
                    rows={2}
                    value={sosDescription}
                    onChange={(e) => {
                      setSosDescription(e.target.value);
                      if (sosArmed) setSosArmed(false);
                    }}
                    placeholder="e.g. Tire puncture near Jubilee Hills checkpost, requesting backup bus"
                    maxLength={1000}
                    className="w-full px-3 py-2.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>

                {!sosArmed ? (
                  <button
                    type="button"
                    disabled={sosDescription.trim().length < 3}
                    onClick={() => setSosArmed(true)}
                    className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-red-800 bg-red-50 border border-red-300 hover:bg-red-100 rounded-xl disabled:opacity-50"
                  >
                    <Lock className="w-4 h-4" aria-hidden="true" />
                    <span>Arm Critical SOS Alert</span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSosArmed(false)}
                      disabled={sendingSos}
                      className="min-h-[48px] px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={sendingSos}
                      onClick={() => void handleTriggerSos()}
                      className="flex-1 sm:flex-none min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-xl disabled:opacity-60"
                    >
                      <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {sendingSos ? 'Sending Critical SOS...' : 'Confirm & Send SOS Now'}
                      </span>
                    </button>
                  </div>
                )}

                {/* Trip Incident Log */}
                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Trip Incidents ({selectedIncidents.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadIncidents(selectedTrip.id)}
                      disabled={loadingIncidentsTripId === selectedTrip.id}
                      className="text-xs font-medium text-teal-700 hover:text-teal-800"
                    >
                      {loadingIncidentsTripId === selectedTrip.id ? 'Refreshing...' : 'Refresh'}
                    </button>
                  </div>

                  {selectedIncidents.length === 0 ? (
                    <div className="text-xs text-slate-500">No SOS incidents logged for this trip.</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {selectedIncidents.map((inc) => (
                        <div
                          key={inc.id}
                          className="py-2.5 flex flex-wrap items-start justify-between gap-3 text-xs"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="font-semibold text-slate-900">
                              <span
                                className={`font-mono ${
                                  inc.status === 'OPEN' ? 'text-red-700' : 'text-emerald-700'
                                }`}
                              >
                                {inc.status}
                              </span>{' '}
                              · {inc.type} ({inc.severity})
                            </div>
                            <div className="text-slate-700">{inc.description}</div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                              Logged {formatIstTime(inc.createdAt)} IST
                              {inc.latitude && inc.longitude
                                ? ` · ${inc.latitude}, ${inc.longitude}`
                                : ''}
                            </div>
                          </div>

                          {inc.status !== 'RESOLVED' && (
                            <button
                              type="button"
                              disabled={resolvingIncidentId === inc.id}
                              onClick={() => void handleResolveIncident(inc.id)}
                              className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100 disabled:opacity-50 shrink-0"
                            >
                              {resolvingIncidentId === inc.id ? 'Resolving...' : 'Mark Resolved'}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
        </>
      )}

      {/* Mobile Fixed Thumb Navigation Bar */}
      {selectedTrip && (
        <nav
          aria-label="Driver cab controls"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-sm border-t border-slate-200 grid grid-cols-3 px-2 py-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] print:hidden"
        >
          <button
            type="button"
            onClick={() => setActiveTab('DRIVE')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
              activeTab === 'DRIVE' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
            }`}
          >
            <Navigation className="w-5 h-5" aria-hidden="true" />
            <span>Drive & Stops</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ROSTER')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
              activeTab === 'ROSTER' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
            }`}
          >
            <Users className="w-5 h-5" aria-hidden="true" />
            <span>Roster</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ALERTS')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
              activeTab === 'ALERTS' ? 'text-teal-700 bg-teal-50/70' : 'text-slate-600'
            }`}
          >
            <ShieldAlert className="w-5 h-5" aria-hidden="true" />
            <span>
              Alerts / SOS{openIncidentCount > 0 ? ` (${openIncidentCount})` : ''}
            </span>
          </button>
        </nav>
      )}
    </div>
  );
}
