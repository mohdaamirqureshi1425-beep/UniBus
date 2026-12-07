import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { CsvImportLogRow, CsvImportSummary } from '../lib/api.ts';
import {
  parseCsvText,
  SAMPLE_ROUTE_STOPS_CSV,
  SAMPLE_STUDENTS_CSV,
} from '../lib/csv.ts';

type ImportMode = 'STUDENTS_ASSIGNMENTS' | 'ROUTE_STOPS';

export function CsvImportPage({ collegeId }: { collegeId: string }) {
  const { api } = useAuth();

  const [mode, setMode] = useState<ImportMode>('ROUTE_STOPS');
  const [fileName, setFileName] = useState('route-stops.csv');
  const [csvText, setCsvText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<CsvImportSummary | null>(null);
  const [logs, setLogs] = useState<CsvImportLogRow[]>([]);

  const loadLogs = useCallback(async () => {
    if (!collegeId) return;
    try {
      const res = await api.listImportLogs(collegeId);
      setLogs(res.logs);
    } catch {
      // Ignore silent log fetch errors
    }
  }, [api, collegeId]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const parsedPreview = useMemo(() => parseCsvText(csvText), [csvText]);

  const handleModeChange = (nextMode: ImportMode) => {
    setMode(nextMode);
    setSummary(null);
    setError(null);
    setCsvText('');
    if (nextMode === 'ROUTE_STOPS') {
      setFileName('hyderabad-routes-stops.csv');
    } else {
      setFileName('students-route-assignments.csv');
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFileName(file.name);
    setSummary(null);
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.onerror = () => {
      setError('Failed to read the selected CSV file.');
    };
    reader.readAsText(file);
  };

  const handleDownloadSample = () => {
    const content = mode === 'ROUTE_STOPS' ? SAMPLE_ROUTE_STOPS_CSV : SAMPLE_STUDENTS_CSV;
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = mode === 'ROUTE_STOPS' ? 'sample_route_stops.csv' : 'sample_students_assignments.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async () => {
    if (!csvText.trim()) {
      setError('Upload or paste CSV content before importing.');
      return;
    }
    if (!window.confirm(`Import ${parsedPreview.rows.length} CSV row(s) into the live database?`)) {
      return;
    }
    setBusy(true);
    setError(null);
    setSummary(null);
    try {
      const res =
        mode === 'ROUTE_STOPS'
          ? await api.importRouteStopsCsv({ collegeId, fileName, csvText })
          : await api.importStudentsCsv({ collegeId, fileName, csvText });
      setSummary(res);
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV import failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Bulk CSV Import</h1>
          <p className="text-sm text-slate-600 mt-1">
            Import Hyderabad route/stop masters first, then bulk-onboard students with route and stop assignments.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadSample}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Download CSV Template</span>
        </button>
      </div>

      {/* Mode Selector + Upload Surface */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => handleModeChange('ROUTE_STOPS')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'ROUTE_STOPS'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1. Routes & Stops Master
            </button>
            <button
              type="button"
              onClick={() => handleModeChange('STUDENTS_ASSIGNMENTS')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'STUDENTS_ASSIGNMENTS'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              2. Students & Stop Assignments
            </button>
          </div>

          <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap shrink-0">
            <FileSpreadsheet className="w-4 h-4 text-teal-700" aria-hidden="true" />
            <span>Choose .CSV File</span>
            <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="sr-only" />
          </label>
        </div>

        <div>
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
            <span>
              CSV Content · <span className="font-mono text-slate-700">{fileName}</span>
            </span>
            <span className="tabular-nums">
              {parsedPreview.rows.length} data row{parsedPreview.rows.length === 1 ? '' : 's'} detected
            </span>
          </div>
          <textarea
            rows={7}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg bg-slate-50 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
          />
        </div>

        {/* Live Preview Table (First 5 rows) */}
        {parsedPreview.headers.length > 0 && parsedPreview.rows.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-600">
              Preview (showing up to 5 of {parsedPreview.rows.length} rows)
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    {parsedPreview.headers.map((header) => (
                      <th key={header} className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {parsedPreview.rows.slice(0, 5).map((row) => (
                    <tr key={row.rowNumber}>
                      {parsedPreview.headers.map((header) => (
                        <td key={header} className="py-2 px-3 text-slate-700 whitespace-nowrap">
                          {row.data[header] || '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="border border-red-200 bg-red-50 text-red-800 rounded-lg px-4 py-3 text-sm">
            {error}
          </div>
        )}

        {summary && (
          <div className="border border-slate-200 bg-slate-50 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
              <span className="font-semibold text-slate-900">Import Completed ({summary.fileName})</span>
              <div className="flex items-center gap-4 text-xs tabular-nums">
                <span>Total: <strong>{summary.totalRows}</strong></span>
                <span className="text-emerald-700">Created: <strong>{summary.createdCount}</strong></span>
                <span className="text-teal-700">Updated: <strong>{summary.updatedCount}</strong></span>
                <span className={summary.errorCount > 0 ? 'text-red-700' : 'text-slate-600'}>
                  Errors: <strong>{summary.errorCount}</strong>
                </span>
              </div>
            </div>
            {summary.errors.length > 0 && (
              <ul className="divide-y divide-slate-200 text-xs text-red-800 bg-white border border-red-200 rounded-md">
                {summary.errors.map((errItem, idx) => (
                  <li key={`${errItem.rowNumber}-${idx}`} className="px-3 py-2">
                    <span className="font-mono font-semibold">Row {errItem.rowNumber}</span> (
                    {errItem.identifier}): {errItem.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex items-center justify-end">
          <button
            type="button"
            disabled={busy || parsedPreview.rows.length === 0}
            onClick={handleImport}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4" aria-hidden="true" />
            <span>
              {busy
                ? 'Importing...'
                : mode === 'ROUTE_STOPS'
                  ? 'Import Routes & Stops'
                  : 'Import Students & Assignments'}
            </span>
          </button>
        </div>
      </section>

      {/* Recent Import Audit Log */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Recent CSV Import History</h2>
        </div>
        {logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No CSV imports recorded yet for this college.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">File</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Uploaded By</th>
                  <th className="py-3 px-4 text-right">Rows</th>
                  <th className="py-3 px-4 text-right">Created</th>
                  <th className="py-3 px-4 text-right">Updated</th>
                  <th className="py-3 px-4 text-right">Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-4 font-mono text-xs text-slate-900">{log.fileName}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {log.importType === 'ROUTE_STOPS' ? 'Routes & Stops' : 'Students & Assignments'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">{log.uploadedByName}</td>
                    <td className="py-3 px-4 text-xs text-right font-mono tabular-nums">{log.totalRows}</td>
                    <td className="py-3 px-4 text-xs text-right font-mono tabular-nums text-emerald-700">
                      {log.createdCount}
                    </td>
                    <td className="py-3 px-4 text-xs text-right font-mono tabular-nums text-teal-700">
                      {log.updatedCount}
                    </td>
                    <td className="py-3 px-4 text-xs text-right font-mono tabular-nums text-red-700">
                      {log.errorCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
