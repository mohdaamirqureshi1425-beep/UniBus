import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CalendarOff,
  CheckCircle2,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  BoardScanResponse,
  ParentFacingBoardingStatus,
  StudentBoardingSnapshot,
} from '../lib/api.ts';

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

export function StudentBoardingPanel() {
  const { api } = useAuth();

  const [snapshot, setSnapshot] = useState<(StudentBoardingSnapshot & { serviceDate: string }) | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [codeInput, setCodeInput] = useState('');
  const [qrVersionInput, setQrVersionInput] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<BoardScanResponse | null>(null);

  const [absenceScope, setAbsenceScope] = useState<'BOTH' | 'TO_CAMPUS' | 'FROM_CAMPUS'>('BOTH');
  const [absenceReason, setAbsenceReason] = useState('');
  const [savingAbsence, setSavingAbsence] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.getStudentBoardingStatus();
      setSnapshot(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load boarding status.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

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

  async function handleBoardSubmit(e: FormEvent) {
    e.preventDefault();
    if (!codeInput.trim()) return;
    setScanning(true);
    setError(null);
    setScanResult(null);

    try {
      const gps = await getOptionalBrowserGps();
      const parsedV = qrVersionInput.trim() ? Number(qrVersionInput.trim()) : null;
      const res = await api.boardScan({
        codeOrPayload: codeInput.trim(),
        qrVersion: parsedV !== null && Number.isFinite(parsedV) ? parsedV : null,
        studentLat: gps?.lat ?? null,
        studentLng: gps?.lng ?? null,
      });
      setScanResult(res);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Boarding scan rejected.');
    } finally {
      setScanning(false);
    }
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
      await loadStatus();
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
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel absence.');
    } finally {
      setSavingAbsence(false);
    }
  }

  const statusTextColor =
    snapshot?.boardingStatus === 'BOARDED'
      ? 'text-emerald-700'
      : snapshot?.boardingStatus === 'ABSENT_TODAY'
        ? 'text-amber-700'
        : 'text-slate-900';

  return (
    <div className="space-y-6">
      {/* Board Bus Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Board Bus via Permanent QR / Short Code
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Enter the bus short code (or paste QR link). Soft proximity is recorded from your phone GPS when available.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        {snapshot && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs">
            <div>
              <div className="text-slate-500">Today's Boarding Status</div>
              <div className={`font-semibold mt-0.5 ${statusTextColor}`}>
                {formatBoardingStatusLabel(snapshot.boardingStatus)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Trip / Bus</div>
              <div className="font-medium text-slate-900 mt-0.5">
                {snapshot.trip
                  ? `${snapshot.trip.routeCode} · Bus ${snapshot.trip.busFleetNumber} (${snapshot.trip.status})`
                  : 'No trip scheduled today'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Last Boarding Record</div>
              <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                {snapshot.latestBoarding
                  ? `${snapshot.latestBoarding.method} · ${formatIstTime(snapshot.latestBoarding.boardedAt)} IST`
                  : 'None today'}
              </div>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {scanResult && (
          <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>
                Boarded Bus {scanResult.bus.fleetNumber} ({scanResult.trip.routeCode}) at{' '}
                <span className="font-mono tabular-nums">
                  {formatIstTime(scanResult.boardingRecord.boardedAt)} IST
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
                Occupancy: {scanResult.capacity.boardedCount} / {scanResult.capacity.capacity}
              </span>
              {scanResult.autoRevokedAbsence && <span>Today's absence automatically cleared.</span>}
            </div>
            {scanResult.proximity.softWarning && (
              <div className="text-amber-800 font-medium">{scanResult.proximity.softWarning}</div>
            )}
            {scanResult.capacity.capacityWarning && (
              <div className="text-amber-800 font-medium">
                Bus seated capacity reached ({scanResult.capacity.boardedCount}/{scanResult.capacity.capacity}).
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleBoardSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-6">
            <label htmlFor="board-code-input" className="block text-xs font-medium text-slate-700 mb-1">
              Bus Short Code or Scanned QR URL
            </label>
            <input
              id="board-code-input"
              type="text"
              required
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="e.g. CBIT01 or /board?code=CBIT01&v=1"
              className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
          <div className="sm:col-span-3">
            <label htmlFor="board-qr-version" className="block text-xs font-medium text-slate-700 mb-1">
              QR Version (optional)
            </label>
            <input
              id="board-qr-version"
              type="number"
              min={1}
              value={qrVersionInput}
              onChange={(e) => setQrVersionInput(e.target.value)}
              placeholder="e.g. 1"
              className="w-full min-h-[44px] px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={scanning || !codeInput.trim()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              <QrCode className="w-4 h-4" aria-hidden="true" />
              <span>{scanning ? 'Validating...' : 'Confirm Boarding'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Absent Today Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Absent Today</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Notify your route driver and parents if you are not taking the bus today.
            </p>
          </div>
          <CalendarOff className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
        </div>

        {snapshot?.activeAbsence ? (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-amber-950">
                Marked Absent ({snapshot.activeAbsence.scope}) for {snapshot.serviceDate}
              </div>
              {snapshot.activeAbsence.reason && (
                <div className="text-amber-900">Reason: {snapshot.activeAbsence.reason}</div>
              )}
            </div>
            <button
              type="button"
              disabled={savingAbsence}
              onClick={() => void handleRevokeAbsence(snapshot.activeAbsence!.id)}
              className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 disabled:opacity-60"
            >
              {savingAbsence ? 'Updating...' : 'Cancel Absence'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleMarkAbsent} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-4">
              <label htmlFor="absence-scope" className="block text-xs font-medium text-slate-700 mb-1">
                Trip Scope
              </label>
              <select
                id="absence-scope"
                value={absenceScope}
                onChange={(e) =>
                  setAbsenceScope(e.target.value as 'BOTH' | 'TO_CAMPUS' | 'FROM_CAMPUS')
                }
                className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="BOTH">Both Trips (All Day)</option>
                <option value="TO_CAMPUS">Morning (To Campus)</option>
                <option value="FROM_CAMPUS">Evening (From Campus)</option>
              </select>
            </div>
            <div className="sm:col-span-5">
              <label htmlFor="absence-reason" className="block text-xs font-medium text-slate-700 mb-1">
                Reason (optional)
              </label>
              <input
                id="absence-reason"
                type="text"
                maxLength={200}
                value={absenceReason}
                onChange={(e) => setAbsenceReason(e.target.value)}
                placeholder="e.g. On leave / Exam completed"
                className="w-full min-h-[44px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-3">
              <button
                type="submit"
                disabled={savingAbsence}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>{savingAbsence ? 'Saving...' : 'Mark Absent Today'}</span>
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
