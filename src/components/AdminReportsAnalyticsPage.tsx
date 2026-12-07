import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileText, Play, RefreshCw, Search } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  AdminReportsResponse,
  AttendanceExportRow,
  AttendanceRouteDaySummary,
} from '../lib/api.ts';
import {
  downloadCsvReport,
  downloadPdfReport,
  type ReportColumn,
} from '../lib/exportReport.ts';
import { TripReplayModal } from './TripReplayModal.tsx';

function getTodayIstString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getDefaultFromDateIst(toIst: string): string {
  const ms = Date.parse(`${toIst}T00:00:00Z`);
  return new Date(ms - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

type ReportTab = 'ATTENDANCE' | 'DELAYS' | 'NO_SHOWS';

export function AdminReportsAnalyticsPage({ collegeId }: { collegeId: string }) {
  const { api } = useAuth();
  const initialTo = useMemo(() => getTodayIstString(), []);
  const [fromDate, setFromDate] = useState(() => getDefaultFromDateIst(initialTo));
  const [toDate, setToDate] = useState(initialTo);
  const [routeId, setRouteId] = useState('');
  const [reportTab, setReportTab] = useState<ReportTab>('ATTENDANCE');
  const [searchQuery, setSearchQuery] = useState('');

  const [data, setData] = useState<AdminReportsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exportingAttendance, setExportingAttendance] = useState(false);
  const [replayTripId, setReplayTripId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    if (!collegeId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminReports(collegeId, {
        fromDate,
        toDate,
        routeId: routeId || undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reports and analytics.');
    } finally {
      setLoading(false);
    }
  }, [api, collegeId, fromDate, toDate, routeId]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const q = searchQuery.trim().toLowerCase();

  const filteredAttendance = useMemo(
    () =>
      (data?.reports.attendance ?? []).filter(
        (r) =>
          !q ||
          r.routeCode.toLowerCase().includes(q) ||
          r.routeName.toLowerCase().includes(q) ||
          r.busFleetNumber.toLowerCase().includes(q) ||
          r.driverName.toLowerCase().includes(q)
      ),
    [data, q]
  );

  const filteredDelays = useMemo(
    () =>
      (data?.reports.delays ?? []).filter(
        (r) =>
          !q ||
          r.routeCode.toLowerCase().includes(q) ||
          r.busFleetNumber.toLowerCase().includes(q) ||
          r.driverName.toLowerCase().includes(q) ||
          r.reason.toLowerCase().includes(q)
      ),
    [data, q]
  );

  const filteredNoShows = useMemo(
    () =>
      (data?.reports.noShows ?? []).filter(
        (r) =>
          !q ||
          r.routeCode.toLowerCase().includes(q) ||
          r.rollNumber.toLowerCase().includes(q) ||
          r.studentName.toLowerCase().includes(q) ||
          (r.stopName ?? '').toLowerCase().includes(q)
      ),
    [data, q]
  );

  function handleExport(format: 'CSV' | 'PDF') {
    if (!data) return;
    const rangeTag = `${data.filters.fromDate}_to_${data.filters.toDate}`;
    const summaryLines = [
      `On-Time Rate: ${data.analytics.onTime.onTimeRatePct}% (${data.analytics.onTime.onTimeTrips}/${data.analytics.onTime.totalEvaluatedTrips} trips, avg delay ${data.analytics.onTime.avgDelayMinutes}m)`,
      `Fleet Occupancy: ${data.analytics.occupancy.avgOccupancyPct}% (${data.analytics.occupancy.totalBoarded}/${data.analytics.occupancy.totalCapacitySeats} seats) | Peak Route: ${data.analytics.occupancy.peakRouteCode ?? 'N/A'}`,
    ];

    if (reportTab === 'ATTENDANCE') {
      type Row = AdminReportsResponse['reports']['attendance'][number];
      const columns: ReportColumn<Row>[] = [
        { header: 'Date', widthWeight: 1.1, value: (r) => r.serviceDate },
        { header: 'Route', widthWeight: 1.1, value: (r) => `${r.routeCode} (${r.direction === 'TO_CAMPUS' ? 'In' : 'Out'})` },
        { header: 'Bus', widthWeight: 0.9, value: (r) => r.busFleetNumber },
        { header: 'Driver', widthWeight: 1.3, value: (r) => r.driverName },
        { header: 'Expected', widthWeight: 0.8, value: (r) => r.expectedStudents },
        { header: 'Boarded', widthWeight: 0.8, value: (r) => r.boardedCount },
        { header: 'Absent', widthWeight: 0.7, value: (r) => r.absentCount },
        { header: 'No-Show', widthWeight: 0.8, value: (r) => r.noShowCount },
        { header: 'Occ %', widthWeight: 0.7, value: (r) => `${r.occupancyPct}%` },
        { header: 'QR/Code/Man', widthWeight: 1.1, value: (r) => `${r.qrCount}/${r.shortCodeCount}/${r.manualCount}` },
      ];
      if (format === 'CSV') {
        downloadCsvReport(`hyduni-attendance-${rangeTag}.csv`, columns, filteredAttendance);
      } else {
        downloadPdfReport({
          filename: `hyduni-attendance-${rangeTag}.pdf`,
          title: 'HydUni Bus — Attendance & Occupancy Report',
          subtitle: `Service Window: ${data.filters.fromDate} to ${data.filters.toDate} (IST)`,
          summaryLines,
          columns,
          rows: filteredAttendance,
        });
      }
      return;
    }

    if (reportTab === 'DELAYS') {
      type Row = AdminReportsResponse['reports']['delays'][number];
      const columns: ReportColumn<Row>[] = [
        { header: 'Date', widthWeight: 1.0, value: (r) => r.serviceDate },
        { header: 'Route', widthWeight: 1.0, value: (r) => r.routeCode },
        { header: 'Bus', widthWeight: 0.8, value: (r) => r.busFleetNumber },
        { header: 'Driver', widthWeight: 1.3, value: (r) => r.driverName },
        { header: 'Sched IST', widthWeight: 0.9, value: (r) => r.scheduledStartIst },
        { header: 'Actual IST', widthWeight: 0.9, value: (r) => r.actualStartIst ?? 'Not started' },
        { header: 'Delay (m)', widthWeight: 0.8, value: (r) => `${r.delayMinutes}m` },
        { header: 'Reason / Incident', widthWeight: 2.3, value: (r) => r.reason },
      ];
      if (format === 'CSV') {
        downloadCsvReport(`hyduni-delays-${rangeTag}.csv`, columns, filteredDelays);
      } else {
        downloadPdfReport({
          filename: `hyduni-delays-${rangeTag}.pdf`,
          title: 'HydUni Bus — Trip Delay & Incident Report',
          subtitle: `Service Window: ${data.filters.fromDate} to ${data.filters.toDate} (IST)`,
          summaryLines,
          columns,
          rows: filteredDelays,
        });
      }
      return;
    }

    type Row = AdminReportsResponse['reports']['noShows'][number];
    const columns: ReportColumn<Row>[] = [
      { header: 'Date', widthWeight: 1.0, value: (r) => r.serviceDate },
      { header: 'Route', widthWeight: 1.0, value: (r) => r.routeCode },
      { header: 'Dir', widthWeight: 0.8, value: (r) => (r.direction === 'TO_CAMPUS' ? 'Inbound' : 'Outbound') },
      { header: 'Roll No', widthWeight: 1.1, value: (r) => r.rollNumber },
      { header: 'Student Name', widthWeight: 1.6, value: (r) => r.studentName },
      { header: 'Phone', widthWeight: 1.2, value: (r) => r.phoneE164 ?? '-' },
      { header: 'Assigned Stop', widthWeight: 1.6, value: (r) => r.stopName ?? '-' },
    ];
    if (format === 'CSV') {
      downloadCsvReport(`hyduni-noshows-${rangeTag}.csv`, columns, filteredNoShows);
    } else {
      downloadPdfReport({
        filename: `hyduni-noshows-${rangeTag}.pdf`,
        title: 'HydUni Bus — Student No-Show Report',
        subtitle: `Service Window: ${data.filters.fromDate} to ${data.filters.toDate} (IST)`,
        summaryLines,
        columns,
        rows: filteredNoShows,
      });
    }
  }

  async function handleCollegeAttendanceExport(format: 'CSV' | 'PDF_SUMMARY') {
    if (!collegeId) return;
    setExportingAttendance(true);
    setError(null);
    try {
      const res = await api.exportAdminAttendance(collegeId, {
        fromDate,
        toDate,
        routeId: routeId || undefined,
      });
      const rangeTag = `${res.filters.fromDate}_to_${res.filters.toDate}`;

      if (format === 'CSV') {
        const columns: ReportColumn<AttendanceExportRow>[] = [
          { header: 'date', value: (r) => r.date },
          { header: 'route_name', value: (r) => r.route_name },
          { header: 'bus_number', value: (r) => r.bus_number },
          { header: 'trip_direction', value: (r) => r.trip_direction },
          { header: 'student_name', value: (r) => r.student_name },
          { header: 'roll_or_id', value: (r) => r.roll_or_id },
          { header: 'stop_name', value: (r) => r.stop_name },
          { header: 'boarded', value: (r) => r.boarded },
          { header: 'boarded_at', value: (r) => r.boarded_at },
          { header: 'method', value: (r) => r.method },
          { header: 'late', value: (r) => r.late },
        ];
        downloadCsvReport(`hyduni-college-attendance-${rangeTag}.csv`, columns, res.rows);
      } else {
        const totalExpected = res.summaryByRouteDay.reduce((s, r) => s + r.expected, 0);
        const totalBoarded = res.summaryByRouteDay.reduce((s, r) => s + r.boarded, 0);
        const totalLate = res.summaryByRouteDay.reduce((s, r) => s + r.late, 0);
        const totalMissed = res.summaryByRouteDay.reduce((s, r) => s + r.missed, 0);

        const columns: ReportColumn<AttendanceRouteDaySummary>[] = [
          { header: 'Date', widthWeight: 1.0, value: (r) => r.date },
          { header: 'Route', widthWeight: 1.8, value: (r) => `${r.routeCode} - ${r.routeName}` },
          { header: 'Bus', widthWeight: 0.9, value: (r) => r.busNumber },
          { header: 'Expected', widthWeight: 0.7, value: (r) => r.expected },
          { header: 'Boarded', widthWeight: 0.7, value: (r) => r.boarded },
          { header: 'Late', widthWeight: 0.6, value: (r) => r.late },
          { header: 'Missed', widthWeight: 0.7, value: (r) => r.missed },
        ];
        downloadPdfReport({
          filename: `hyduni-attendance-summary-${rangeTag}.pdf`,
          title: 'HydUni Bus — Route-Day Attendance Summary',
          subtitle: `Service Window: ${res.filters.fromDate} to ${res.filters.toDate} (IST)`,
          summaryLines: [
            `Totals across ${res.summaryByRouteDay.length} route-day records: Expected ${totalExpected} | Boarded ${totalBoarded} (Late ${totalLate}) | Missed ${totalMissed}`,
          ],
          columns,
          rows: res.summaryByRouteDay,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export college attendance.');
    } finally {
      setExportingAttendance(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Reports & Analytics
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            On-time performance, bus occupancy, delay hotspots, and exportable attendance, delay, and no-show logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!data}
            onClick={() => handleExport('CSV')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 rounded-lg disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            disabled={!data}
            onClick={() => handleExport('PDF')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
          />
        </div>
        <div className="min-w-[180px]">
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Route</label>
          <select
            value={routeId}
            onChange={(e) => setRouteId(e.target.value)}
            className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All Routes</option>
            {(data?.filters.routes ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} — {r.name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => void loadReports()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Apply</span>
        </button>

        <div className="ml-auto flex flex-wrap items-center gap-2 pt-2 sm:pt-0">
          <button
            type="button"
            disabled={exportingAttendance}
            onClick={() => void handleCollegeAttendanceExport('CSV')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{exportingAttendance ? 'Exporting...' : 'College Attendance CSV'}</span>
          </button>
          <button
            type="button"
            disabled={exportingAttendance}
            onClick={() => void handleCollegeAttendanceExport('PDF_SUMMARY')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50 whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Route Summary PDF</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-xl px-4 py-3">
          {error}
        </div>
      )}

      {/* 3 Analytics Widgets */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Widget 1: On-Time Performance */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-baseline justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">On-Time Performance</h2>
            <span className="text-2xl font-bold font-mono tabular-nums text-teal-700">
              {data ? `${data.analytics.onTime.onTimeRatePct}%` : '—'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
            <div>
              <div className="text-slate-500 font-sans">On Time</div>
              <div className="font-semibold text-slate-900">
                {data?.analytics.onTime.onTimeTrips ?? 0}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-sans">Delayed</div>
              <div className="font-semibold text-amber-700">
                {data?.analytics.onTime.delayedTrips ?? 0}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-sans">Avg Delay</div>
              <div className="font-semibold text-slate-900">
                {data?.analytics.onTime.avgDelayMinutes ?? 0}m
              </div>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            {(data?.analytics.onTime.byRoute ?? []).slice(0, 5).map((r) => (
              <div key={r.routeCode} className="space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span className="font-medium text-slate-800">{r.routeCode}</span>
                  <span className="text-slate-600">
                    {r.onTimeRatePct}% ({r.onTimeTrips}/{r.evaluatedTrips})
                  </span>
                </div>
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-teal-600 rounded-full"
                    style={{ width: `${Math.min(100, Math.max(4, r.onTimeRatePct))}%` }}
                  />
                </div>
              </div>
            ))}
            {(data?.analytics.onTime.byRoute ?? []).length === 0 && (
              <div className="text-xs text-slate-500">No evaluated trips in this window.</div>
            )}
          </div>
        </section>

        {/* Widget 2: Fleet Occupancy */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-baseline justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Occupancy Rate</h2>
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
              {data?.analytics.occupancy.avgOccupancyPct ?? 0}%
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
            <div>
              <div className="text-slate-500 font-sans">Boarded</div>
              <div className="font-semibold text-slate-900">
                {data?.analytics.occupancy.totalBoarded ?? 0}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-sans">Seats</div>
              <div className="font-semibold text-slate-900">
                {data?.analytics.occupancy.totalCapacitySeats ?? 0}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-sans">Peak Route</div>
              <div className="font-semibold text-teal-700">
                {data?.analytics.occupancy.peakRouteCode ?? '--'}
              </div>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            {(data?.analytics.occupancy.byRoute ?? []).slice(0, 5).map((r) => (
              <div key={r.routeId} className="space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span className="font-medium text-slate-800">{r.routeCode}</span>
                  <span className="text-slate-600">
                    {r.occupancyPct}% ({r.boardedTotal}/{r.capacityTotal})
                  </span>
                </div>
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      r.occupancyPct > 100
                        ? 'bg-red-600'
                        : r.occupancyPct >= 85
                          ? 'bg-amber-600'
                          : 'bg-slate-800'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(4, r.occupancyPct))}%` }}
                  />
                </div>
              </div>
            ))}
            {(data?.analytics.occupancy.byRoute ?? []).length === 0 && (
              <div className="text-xs text-slate-500">No active/completed trip boardings yet.</div>
            )}
          </div>
        </section>

        {/* Widget 3: Delay Hotspots */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-baseline justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Delay Hotspots</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {(data?.analytics.delayHotspots.routes.length ?? 0)} routes ·{' '}
              {(data?.analytics.delayHotspots.stops.length ?? 0)} stops
            </span>
          </div>

          <div className="divide-y divide-slate-100 text-xs">
            {(data?.analytics.delayHotspots.routes ?? []).slice(0, 4).map((r) => (
              <div key={r.routeId} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono font-semibold text-slate-900">{r.routeCode}</div>
                  <div className="text-slate-500 truncate">{r.routeName}</div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="text-amber-700 font-semibold">
                    {r.delayedTrips} delayed · {r.avgDelayMinutes}m avg
                  </div>
                  <div className="text-slate-500">
                    {r.incidentCount} incidents · {r.delayAlertCount} alerts
                  </div>
                </div>
              </div>
            ))}

            {(data?.analytics.delayHotspots.stops ?? []).slice(0, 3).map((s) => (
              <div key={s.stopId} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">
                    Stop: {s.stopName}
                  </div>
                  <div className="font-mono text-slate-500">
                    {s.stopCode}
                    {s.routeCode ? ` · ${s.routeCode}` : ''}
                  </div>
                </div>
                <div className="font-mono tabular-nums text-red-700 font-semibold shrink-0">
                  {s.delayAlerts} alert(s)
                </div>
              </div>
            ))}

            {(data?.analytics.delayHotspots.routes ?? []).length === 0 &&
              (data?.analytics.delayHotspots.stops ?? []).length === 0 && (
                <div className="py-4 text-slate-500">
                  No delay hotspots recorded for this range.
                </div>
              )}
          </div>
        </section>
      </div>

      {/* Reports Tabs & Exportable Tables */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setReportTab('ATTENDANCE')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                reportTab === 'ATTENDANCE'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Attendance ({filteredAttendance.length})
            </button>
            <button
              type="button"
              onClick={() => setReportTab('DELAYS')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                reportTab === 'DELAYS'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Delays ({filteredDelays.length})
            </button>
            <button
              type="button"
              onClick={() => setReportTab('NO_SHOWS')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                reportTab === 'NO_SHOWS'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              No-Shows ({filteredNoShows.length})
            </button>
          </div>

          <div className="relative min-w-[210px]">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              placeholder="Filter rows..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          {reportTab === 'ATTENDANCE' && (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2.5 px-4 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Route</th>
                  <th className="py-2.5 px-3 font-semibold">Bus & Driver</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Expected</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Boarded</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Absent</th>
                  <th className="py-2.5 px-3 font-semibold text-right">No-Show</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Occupancy</th>
                  <th className="py-2.5 px-3 font-semibold text-right">QR / Code / Man</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Track</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAttendance.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-slate-500">
                      No trip attendance records found for this range.
                    </td>
                  </tr>
                ) : (
                  filteredAttendance.map((r) => (
                    <tr key={r.tripId} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">
                        {r.serviceDate}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="font-mono font-semibold text-slate-900">{r.routeCode}</span>{' '}
                        <span className="text-slate-500">
                          {r.direction === 'TO_CAMPUS' ? 'In' : 'Out'} · {r.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">
                        <span className="font-mono">{r.busFleetNumber}</span> · {r.driverName}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {r.expectedStudents}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-teal-700">
                        {r.boardedCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {r.absentCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                        {r.noShowCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {r.occupancyPct}% ({r.capacity})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {r.qrCount} / {r.shortCodeCount} / {r.manualCount}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setReplayTripId(r.tripId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          <span>Replay</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {reportTab === 'DELAYS' && (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2.5 px-4 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Route</th>
                  <th className="py-2.5 px-3 font-semibold">Bus & Driver</th>
                  <th className="py-2.5 px-3 font-semibold">Sched IST</th>
                  <th className="py-2.5 px-3 font-semibold">Actual IST</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Delay</th>
                  <th className="py-2.5 px-4 font-semibold">Reason / Incident</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDelays.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No delayed trips recorded in this date range.
                    </td>
                  </tr>
                ) : (
                  filteredDelays.map((r) => (
                    <tr key={r.tripId} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">
                        {r.serviceDate}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                        {r.routeCode}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">
                        <span className="font-mono">{r.busFleetNumber}</span> · {r.driverName}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">{r.scheduledStartIst}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">
                        {r.actualStartIst ?? 'Not started'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-amber-700">
                        +{r.delayMinutes} min
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 max-w-[320px]">{r.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {reportTab === 'NO_SHOWS' && (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2.5 px-4 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Route</th>
                  <th className="py-2.5 px-3 font-semibold">Roll Number</th>
                  <th className="py-2.5 px-3 font-semibold">Student</th>
                  <th className="py-2.5 px-3 font-semibold">Phone</th>
                  <th className="py-2.5 px-4 font-semibold">Assigned Stop</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredNoShows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No unexcused student no-shows for this filter.
                    </td>
                  </tr>
                ) : (
                  filteredNoShows.map((r, idx) => (
                    <tr key={`${r.tripId}-${r.rollNumber}-${idx}`} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">
                        {r.serviceDate}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                        {r.routeCode} ({r.direction === 'TO_CAMPUS' ? 'In' : 'Out'})
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-800">{r.rollNumber}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">{r.studentName}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                        {r.phoneE164 ?? '--'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{r.stopName ?? '--'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {replayTripId && (
        <TripReplayModal tripId={replayTripId} onClose={() => setReplayTripId(null)} />
      )}
    </div>
  );
}
