import { useCallback, useEffect, useState } from 'react';
import { CalendarOff, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { ParentFacingBoardingStatus, ParentLinkedStudentStatus } from '../lib/api.ts';

function formatIstTime(iso: string | null | undefined): string {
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
      return 'NOT BOARDED YET (TRIP ACTIVE)';
    case 'TRIP_NOT_STARTED':
      return 'TRIP NOT STARTED';
    case 'TRIP_COMPLETED_MISSED':
      return 'TRIP COMPLETED (NOT BOARDED)';
  }
}

function statusTextClass(status: ParentFacingBoardingStatus): string {
  if (status === 'BOARDED' || status === 'ALIGHTED') return 'text-emerald-700';
  if (status === 'ABSENT_TODAY') return 'text-amber-700';
  if (status === 'TRIP_COMPLETED_MISSED') return 'text-red-700';
  return 'text-slate-800';
}

export function ParentBoardingPanel() {
  const { api } = useAuth();
  const [serviceDate, setServiceDate] = useState('');
  const [students, setStudents] = useState<ParentLinkedStudentStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyStudentId, setBusyStudentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.getParentBoardingStatus();
      setServiceDate(res.serviceDate);
      setStudents(res.students);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load boarding status.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadStatus();
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadStatus]);

  async function handleMarkAbsent(studentId: string) {
    setBusyStudentId(studentId);
    setError(null);
    try {
      await api.markStudentAbsentToday({ studentId, scope: 'BOTH', reason: 'Reported by parent' });
      await loadStatus();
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
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel absence.');
    } finally {
      setBusyStudentId(null);
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Student Boarding Status {serviceDate ? `· ${serviceDate}` : ''}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Verified boarding method, timestamps (IST), bus assignment, and absent-today status.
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

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-4 text-sm text-slate-500">Loading student boarding status...</div>
      ) : students.length === 0 ? (
        <div className="py-4 text-sm text-slate-600">
          No verified student links yet. Once the college Transport Admin verifies your link, boarding status appears here.
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {students.map((entry) => {
            const isBusy = busyStudentId === entry.student.id;
            return (
              <div key={entry.student.id} className="py-4 space-y-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {entry.student.fullName}{' '}
                      <span className="font-mono text-xs text-slate-500">
                        ({entry.student.rollNumber})
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {entry.relationship} ·{' '}
                      {entry.student.assignedRoute
                        ? `${entry.student.assignedRoute.code} (${entry.student.assignedStop?.name ?? 'Assigned stop'})`
                        : 'Route unassigned'}
                    </div>
                  </div>
                  <div className={`text-xs font-mono font-semibold ${statusTextClass(entry.boardingStatus)}`}>
                    {formatStatusLabel(entry.boardingStatus)}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
                  <div>
                    <div className="text-slate-500">Boarded At (IST)</div>
                    <div className="font-mono tabular-nums text-slate-900 mt-0.5">
                      {entry.latestBoarding
                        ? `${formatIstTime(entry.latestBoarding.boardedAt)} IST`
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
                    <div className="text-slate-500">Assigned Bus</div>
                    <div className="font-mono text-slate-900 mt-0.5">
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
                    Audit note: <span className="font-medium">{entry.latestBoarding.auditNotes}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-600">
                    {entry.absentToday && entry.activeAbsence
                      ? `Absent today (${entry.activeAbsence.scope})${
                          entry.activeAbsence.reason ? ` — ${entry.activeAbsence.reason}` : ''
                        }`
                      : 'Attendance expected today'}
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
                          className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 disabled:opacity-50"
                        >
                          {isBusy ? 'Updating...' : 'Cancel Absent Today'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMarkAbsent(entry.student.id)}
                          className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                        >
                          <CalendarOff className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{isBusy ? 'Saving...' : 'Mark Absent Today'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
