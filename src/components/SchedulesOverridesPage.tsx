import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowRightLeft, CalendarClock, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { toIstDateString } from '../domain/invariants.ts';
import type {
  AdminBusRow,
  AdminDriverOption,
  AdminRouteRow,
  AdminScheduleRow,
  AdminTripRow,
  CalendarOverrideRow,
} from '../lib/api.ts';

type SubTab = 'DISPATCH' | 'SCHEDULES' | 'OVERRIDES';

const WEEKDAYS = [
  { num: 1, label: 'Mon' },
  { num: 2, label: 'Tue' },
  { num: 3, label: 'Wed' },
  { num: 4, label: 'Thu' },
  { num: 5, label: 'Fri' },
  { num: 6, label: 'Sat' },
  { num: 7, label: 'Sun' },
];

export function SchedulesOverridesPage({ collegeId }: { collegeId: string }) {
  const { api } = useAuth();
  const [subTab, setSubTab] = useState<SubTab>('DISPATCH');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [routes, setRoutes] = useState<AdminRouteRow[]>([]);
  const [buses, setBuses] = useState<AdminBusRow[]>([]);
  const [drivers, setDrivers] = useState<AdminDriverOption[]>([]);
  const [schedules, setSchedules] = useState<AdminScheduleRow[]>([]);
  const [overrides, setOverrides] = useState<CalendarOverrideRow[]>([]);

  const [serviceDate, setServiceDate] = useState(() => toIstDateString());
  const [dailyTrips, setDailyTrips] = useState<AdminTripRow[]>([]);
  const [dateOverrides, setDateOverrides] = useState<CalendarOverrideRow[]>([]);

  // Schedule form state
  const [schedRouteId, setSchedRouteId] = useState('');
  const [schedBusId, setSchedBusId] = useState('');
  const [schedDriverId, setSchedDriverId] = useState('');
  const [schedDirection, setSchedDirection] = useState<'TO_CAMPUS' | 'FROM_CAMPUS'>('TO_CAMPUS');
  const [schedTime, setSchedTime] = useState('07:30');
  const [schedDays, setSchedDays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [schedFrom, setSchedFrom] = useState(() => toIstDateString());

  // Override form state
  const [ovDate, setOvDate] = useState(() => toIstDateString());
  const [ovType, setOvType] = useState<'HOLIDAY' | 'EXAM_SPECIAL' | 'MODIFIED_TIMING'>('HOLIDAY');
  const [ovTitle, setOvTitle] = useState('');
  const [ovRouteId, setOvRouteId] = useState('');
  const [ovTimeIst, setOvTimeIst] = useState('');
  const [ovSubBusId, setOvSubBusId] = useState('');

  // Substitute bus modal state
  const [subTrip, setSubTrip] = useState<AdminTripRow | null>(null);
  const [subBusId, setSubBusId] = useState('');
  const [subDriverId, setSubDriverId] = useState('');
  const [subReason, setSubReason] = useState('');

  const loadAll = useCallback(async () => {
    if (!collegeId) return;
    setLoading(true);
    setError(null);
    try {
      const [rRes, bRes, dRes, sRes, oRes, tRes] = await Promise.all([
        api.listRoutes(collegeId),
        api.listBuses(collegeId),
        api.listAdminDrivers(collegeId),
        api.listSchedules(collegeId),
        api.listOverrides(collegeId),
        api.listTripsForDate(collegeId, serviceDate),
      ]);
      setRoutes(rRes.routes);
      setBuses(bRes.buses);
      setDrivers(dRes.drivers);
      setSchedules(sRes.schedules);
      setOverrides(oRes.overrides);
      setDailyTrips(tRes.trips);
      setDateOverrides(tRes.overrides);

      setSchedRouteId((prev) => prev || rRes.routes[0]?.id || '');
      setSchedBusId((prev) => prev || bRes.buses[0]?.id || '');
      setSchedDriverId((prev) => prev || dRes.drivers[0]?.id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load schedules & overrides');
    } finally {
      setLoading(false);
    }
  }, [api, collegeId, serviceDate]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleGenerateTrips = async () => {
    setBusy(true);
    setError(null);
    setBanner(null);
    try {
      const res = await api.generateTripsForDate(collegeId, serviceDate);
      if (res.skippedReason) {
        setBanner(res.skippedReason);
      } else {
        setBanner(`Generated ${res.generatedCount} trip(s) for ${res.serviceDate}.`);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate daily trips');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSchedule = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createSchedule({
        collegeId,
        routeId: schedRouteId,
        busId: schedBusId,
        driverId: schedDriverId,
        direction: schedDirection,
        departureTimeIst: schedTime,
        activeDays: schedDays,
        effectiveFrom: schedFrom,
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create schedule');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSchedule = async (scheduleId: string) => {
    if (!window.confirm('Delete this recurring schedule?')) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteSchedule(collegeId, scheduleId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete schedule');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateOverride = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createOverride({
        collegeId,
        serviceDate: ovDate,
        overrideType: ovType,
        title: ovTitle,
        routeId: ovRouteId || null,
        overrideDepartureTimeIst: ovTimeIst || null,
        substituteBusId: ovSubBusId || null,
      });
      setOvTitle('');
      setOvTimeIst('');
      setOvSubBusId('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create override');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOverride = async (overrideId: string) => {
    if (!window.confirm('Delete this calendar override?')) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteOverride(collegeId, overrideId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete override');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignSubstitute = async (e: FormEvent) => {
    e.preventDefault();
    if (!subTrip) return;
    setBusy(true);
    setError(null);
    try {
      await api.assignSubstituteBus(subTrip.id, {
        collegeId,
        actualBusId: subBusId,
        substituteReason: subReason.trim() || undefined,
        actualDriverId: subDriverId || undefined,
      });
      setSubTrip(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign substitute bus');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Schedules, Overrides & Substitute Buses
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Configure IST timetables, holiday/exam calendar overrides, and substitute-bus assignments.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('DISPATCH')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'DISPATCH'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Daily Trips ({dailyTrips.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('SCHEDULES')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'SCHEDULES'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Schedules ({schedules.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('OVERRIDES')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'OVERRIDES'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Holiday / Exam ({overrides.length})
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="border border-red-200 bg-red-50 text-red-800 rounded-lg px-4 py-3 text-sm">
          {error}
        </div>
      )}
      {banner && (
        <div className="border border-teal-200 bg-teal-50 text-teal-900 rounded-lg px-4 py-3 text-sm">
          {banner}
        </div>
      )}

      {subTab === 'DISPATCH' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <label htmlFor="dispatch-date" className="text-sm font-medium text-slate-700">
                Service Date (IST)
              </label>
              <input
                id="dispatch-date"
                type="date"
                value={serviceDate}
                onChange={(e) => setServiceDate(e.target.value)}
                className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={handleGenerateTrips}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
            >
              <CalendarClock className="w-4 h-4" aria-hidden="true" />
              <span>Generate Trips from Schedules</span>
            </button>
          </div>

          {dateOverrides.length > 0 && (
            <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 text-xs text-amber-900 space-y-1">
              <div className="font-semibold">Calendar Overrides Active on {serviceDate}</div>
              {dateOverrides.map((ov) => (
                <div key={ov.id}>
                  {ov.overrideType} · {ov.title}
                  {ov.overrideDepartureTimeIst ? ` · Departs ${ov.overrideDepartureTimeIst} IST` : ''}
                </div>
              ))}
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-6 space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
                ))}
              </div>
            ) : dailyTrips.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No trips scheduled for {serviceDate}. Create a recurring schedule and click Generate Trips.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Departure (IST)</th>
                      <th className="py-3 px-4">Route</th>
                      <th className="py-3 px-4">Planned Bus</th>
                      <th className="py-3 px-4">Actual Assigned Bus</th>
                      <th className="py-3 px-4">Driver</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Substitute</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dailyTrips.map((trip) => (
                      <tr key={trip.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
                          {new Date(trip.scheduledStartAt).toLocaleTimeString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false,
                          })}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">
                            {trip.routeCode} · {trip.routeName}
                          </div>
                          <div className="text-xs text-slate-500">{trip.direction}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600">
                          {trip.plannedBus?.fleetNumber ?? '—'} ({trip.plannedBus?.publicCode ?? '—'})
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <div className="font-mono font-semibold text-slate-900">
                            {trip.actualBus?.fleetNumber ?? '—'} ({trip.actualBus?.publicCode ?? '—'})
                          </div>
                          {trip.isSubstituteBus && (
                            <div className="text-amber-700 font-medium">
                              Substitute{trip.substituteReason ? ` · ${trip.substituteReason}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          {trip.actualDriver?.fullName ?? '—'}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-700">{trip.status}</td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={trip.status === 'COMPLETED' || trip.status === 'CANCELLED'}
                            onClick={() => {
                              setSubTrip(trip);
                              setSubBusId(trip.actualBusId);
                              setSubDriverId(trip.actualDriverId);
                              setSubReason(trip.substituteReason ?? '');
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-md"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Assign Substitute</span>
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

      {subTab === 'SCHEDULES' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateSchedule}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Route</label>
                <select
                  required
                  value={schedRouteId}
                  onChange={(e) => setSchedRouteId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select route</option>
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Planned Bus</label>
                <select
                  required
                  value={schedBusId}
                  onChange={(e) => setSchedBusId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select bus</option>
                  {buses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.fleetNumber} ({b.publicCode})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Driver</label>
                <select
                  required
                  value={schedDriverId}
                  onChange={(e) => setSchedDriverId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select approved driver</option>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.fullName} ({d.employeeCode})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Departure (IST)
                </label>
                <input
                  type="time"
                  required
                  value={schedTime}
                  onChange={(e) => setSchedTime(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Direction</label>
                <select
                  value={schedDirection}
                  onChange={(e) =>
                    setSchedDirection(e.target.value as 'TO_CAMPUS' | 'FROM_CAMPUS')
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TO_CAMPUS">To Campus</option>
                  <option value="FROM_CAMPUS">From Campus</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-600 mr-1">Active Days:</span>
                {WEEKDAYS.map((day) => {
                  const selected = schedDays.includes(day.num);
                  return (
                    <button
                      key={day.num}
                      type="button"
                      onClick={() =>
                        setSchedDays(
                          selected
                            ? schedDays.filter((d) => d !== day.num)
                            : [...schedDays, day.num].sort()
                        )
                      }
                      className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                        selected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <span>Effective From:</span>
                  <input
                    type="date"
                    required
                    value={schedFrom}
                    onChange={(e) => setSchedFrom(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy || !schedRouteId || !schedBusId || !schedDriverId}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Create Schedule</span>
                </button>
              </div>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {schedules.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No schedules configured. Add a route, bus, and approved driver first, then create a schedule above.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">IST Time</th>
                      <th className="py-3 px-4">Route</th>
                      <th className="py-3 px-4">Bus & Driver</th>
                      <th className="py-3 px-4">Days</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {schedules.map((sched) => (
                      <tr key={sched.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4 font-mono text-xs font-semibold tabular-nums text-slate-900">
                          {sched.departureTimeIst}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">
                            {sched.routeCode} · {sched.routeName}
                          </div>
                          <div className="text-xs text-slate-500">{sched.direction}</div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          <span className="font-mono font-medium">
                            {sched.busFleetNumber} ({sched.busPublicCode})
                          </span>
                          {' · '}
                          <span>{sched.driverName}</span>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono text-slate-600">
                          {sched.activeDays
                            .map((d) => WEEKDAYS.find((w) => w.num === d)?.label ?? d)
                            .join(', ')}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteSchedule(sched.id)}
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

      {subTab === 'OVERRIDES' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateOverride}
            className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date (IST)</label>
              <input
                type="date"
                required
                value={ovDate}
                onChange={(e) => setOvDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Override Type</label>
              <select
                value={ovType}
                onChange={(e) =>
                  setOvType(e.target.value as 'HOLIDAY' | 'EXAM_SPECIAL' | 'MODIFIED_TIMING')
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="HOLIDAY">Holiday (No Buses)</option>
                <option value="EXAM_SPECIAL">Exam Special</option>
                <option value="MODIFIED_TIMING">Modified Timing</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Title / Reason</label>
              <input
                type="text"
                required
                value={ovTitle}
                onChange={(e) => setOvTitle(e.target.value)}
                placeholder="Bonalu Holiday / Mid-Sem Exam 10:00 AM"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Scope (Route optional)
              </label>
              <select
                value={ovRouteId}
                onChange={(e) => setOvRouteId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All College Routes</option>
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New IST Time (optional)
              </label>
              <input
                type="time"
                disabled={ovType === 'HOLIDAY'}
                value={ovTimeIst}
                onChange={(e) => setOvTimeIst(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg disabled:bg-slate-100"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-6 flex items-center justify-end pt-1">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Save Override</span>
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {overrides.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No holiday or exam calendar overrides scheduled.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Service Date</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Title</th>
                      <th className="py-3 px-4">Scope & Time</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overrides.map((ov) => (
                      <tr key={ov.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-900">
                          {ov.serviceDate}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-700">
                          {ov.overrideType}
                        </td>
                        <td className="py-3 px-4 text-sm font-medium text-slate-900">{ov.title}</td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {ov.routeCode ? `Route ${ov.routeCode}` : 'College-wide'}
                          {ov.overrideDepartureTimeIst
                            ? ` · Departure ${ov.overrideDepartureTimeIst} IST`
                            : ''}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteOverride(ov.id)}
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

      {/* Substitute Bus Assignment Modal */}
      {subTrip && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleAssignSubstitute}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-lg"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Assign Substitute Bus · {subTrip.routeCode}
                </h2>
                <p className="text-xs text-slate-500">
                  Planned: {subTrip.plannedBus?.fleetNumber} ({subTrip.plannedBus?.publicCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubTrip(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Actual Bus for This Trip
              </label>
              <select
                required
                value={subBusId}
                onChange={(e) => setSubBusId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {buses
                  .filter((b) => b.isActive && b.status === 'OPERATIONAL')
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.fleetNumber} ({b.publicCode}) — {b.registrationNo}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Driver (optional change)
              </label>
              <select
                value={subDriverId}
                onChange={(e) => setSubDriverId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.employeeCode})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Reason for Substitution
              </label>
              <input
                type="text"
                value={subReason}
                onChange={(e) => setSubReason(e.target.value)}
                placeholder="Scheduled maintenance / tyre puncture"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSubTrip(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
              >
                {busy ? 'Saving...' : 'Save Assignment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
