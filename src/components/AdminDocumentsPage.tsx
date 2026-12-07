import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  BellRing,
  ExternalLink,
  FileWarning,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  AdminDocumentExpiryRow,
  AdminDocumentType,
  AdminDocumentsResponse,
} from '../lib/api.ts';

const DOCUMENT_TYPE_OPTIONS: Array<{
  value: AdminDocumentType;
  label: string;
  targetKind: 'BUS' | 'DRIVER';
}> = [
  { value: 'FITNESS_CERTIFICATE', label: 'Bus Fitness Certificate (FC)', targetKind: 'BUS' },
  { value: 'INSURANCE', label: 'Bus Insurance Policy', targetKind: 'BUS' },
  { value: 'PUC', label: 'Pollution Under Control (PUC)', targetKind: 'BUS' },
  { value: 'PERMIT', label: 'Stage / Contract Carriage Permit', targetKind: 'BUS' },
  { value: 'ROAD_TAX', label: 'Quarterly Road Tax', targetKind: 'BUS' },
  { value: 'DRIVER_LICENSE', label: 'Driver Heavy Vehicle License', targetKind: 'DRIVER' },
  { value: 'DRIVER_BADGE', label: 'Driver PSV Badge', targetKind: 'DRIVER' },
];

function formatDocTypeLabel(docType: AdminDocumentType): string {
  return docType.replace(/_/g, ' ');
}

function formatIstDateTime(iso: string | null): string {
  if (!iso) return 'Never';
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

export function AdminDocumentsPage({ collegeId }: { collegeId: string }) {
  const { api } = useAuth();
  const [data, setData] = useState<AdminDocumentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'EXPIRED' | 'EXPIRING_SOON' | 'VALID'>(
    'ALL'
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [remindingAll, setRemindingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [targetKind, setTargetKind] = useState<'BUS' | 'DRIVER'>('BUS');
  const [busId, setBusId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [documentType, setDocumentType] = useState<AdminDocumentType>('FITNESS_CERTIFICATE');
  const [documentNumber, setDocumentNumber] = useState('');
  const [issuedDate, setIssuedDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [alertBeforeDays, setAlertBeforeDays] = useState('30');
  const [documentUrl, setDocumentUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const loadDocuments = useCallback(async () => {
    if (!collegeId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAdminDocuments(collegeId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load compliance documents.');
    } finally {
      setLoading(false);
    }
  }, [api, collegeId]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  function resetForm() {
    setEditingId(null);
    setTargetKind('BUS');
    setBusId('');
    setDriverId('');
    setDocumentType('FITNESS_CERTIFICATE');
    setDocumentNumber('');
    setIssuedDate('');
    setExpiryDate('');
    setAlertBeforeDays('30');
    setDocumentUrl('');
  }

  function startEdit(doc: AdminDocumentExpiryRow) {
    setEditingId(doc.id);
    setTargetKind(doc.targetKind);
    setBusId(doc.busId ?? '');
    setDriverId(doc.driverId ?? '');
    setDocumentType(doc.documentType);
    setDocumentNumber(doc.documentNumber ?? '');
    setIssuedDate(doc.issuedDate ?? '');
    setExpiryDate(doc.expiryDate);
    setAlertBeforeDays(String(doc.alertBeforeDays));
    setDocumentUrl(doc.documentUrl ?? '');
  }

  function prefillDriverLicense(item: AdminDocumentsResponse['untrackedDriverLicenses'][number]) {
    setEditingId(null);
    setTargetKind('DRIVER');
    setDriverId(item.driverId);
    setBusId('');
    setDocumentType('DRIVER_LICENSE');
    setDocumentNumber(item.licenseNumber);
    setIssuedDate('');
    setExpiryDate(item.expiryDate);
    setAlertBeforeDays('30');
    setDocumentUrl('');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        collegeId,
        busId: targetKind === 'BUS' ? busId : null,
        driverId: targetKind === 'DRIVER' ? driverId : null,
        documentType,
        documentNumber: documentNumber.trim() || null,
        issuedDate: issuedDate.trim() || null,
        expiryDate,
        alertBeforeDays: Number(alertBeforeDays) || 30,
        documentUrl: documentUrl.trim() || null,
      };
      if (editingId) {
        await api.updateAdminDocument(editingId, payload);
        setNotice('Document compliance record updated.');
      } else {
        await api.createAdminDocument(payload);
        setNotice('Document expiry reminder added.');
      }
      resetForm();
      await loadDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save document.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSendReminder(docId: string) {
    setBusyId(docId);
    setError(null);
    setNotice(null);
    try {
      const res = await api.remindSingleAdminDocument(collegeId, docId);
      setNotice(
        `Sent ${res.sentCount} push reminder(s) (${res.totalNotifications} targeted, ${res.suppressedCount} suppressed).`
      );
      await loadDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to dispatch reminder.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRemindAllDue() {
    if (!window.confirm('Send push reminders for all due/expiring compliance documents?')) {
      return;
    }
    setRemindingAll(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.remindDueAdminDocuments(collegeId);
      if (res.targetedDocs === 0) {
        setNotice('No expired or expiring-soon documents needed a fresh reminder right now.');
      } else {
        setNotice(
          `Dispatched reminders for ${res.targetedDocs} due document(s): ${res.sentCount} push sent, ${res.suppressedCount} suppressed.`
        );
      }
      await loadDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch reminder dispatch failed.');
    } finally {
      setRemindingAll(false);
    }
  }

  async function handleDelete(docId: string) {
    if (!window.confirm('Delete this compliance document record?')) {
      return;
    }
    setBusyId(docId);
    setError(null);
    setNotice(null);
    try {
      await api.deleteAdminDocument(collegeId, docId);
      setNotice('Document removed.');
      await loadDocuments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete document.');
    } finally {
      setBusyId(null);
    }
  }

  const visibleDocs = (data?.documents ?? []).filter(
    (d) => statusFilter === 'ALL' || d.status === statusFilter
  );

  const filteredTypeOptions = DOCUMENT_TYPE_OPTIONS.filter(
    (opt) => opt.targetKind === targetKind
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Document Expiry Reminders
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track bus fitness, insurance, PUC, permits, and driver license renewals with FCM push reminders.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRemindAllDue()}
            disabled={remindingAll}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
          >
            <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{remindingAll ? 'Sending...' : 'Send Due Reminders'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadDocuments()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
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

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Tracked Documents</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {data?.summary.total ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Expired</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-700">
            {data?.summary.expiredCount ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Expiring Soon</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700">
            {data?.summary.expiringSoonCount ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Valid</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {data?.summary.validCount ?? 0}
          </div>
        </div>
      </div>

      {/* Untracked Driver Licenses Warning Strip */}
      {data &&
        data.untrackedDriverLicenses.filter((d) => d.status !== 'VALID').length > 0 && (
          <section className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <FileWarning className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              <span>
                Driver licenses from approved profiles needing expiry tracking
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {data.untrackedDriverLicenses
                .filter((d) => d.status !== 'VALID')
                .map((drv) => (
                  <button
                    key={drv.driverId}
                    type="button"
                    onClick={() => prefillDriverLicense(drv)}
                    className="px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg text-amber-950 hover:bg-amber-100 font-mono tabular-nums"
                  >
                    + Track {drv.fullName} ({drv.expiryDate} · {drv.daysRemaining}d)
                  </button>
                ))}
            </div>
          </section>
        )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Add / Edit Document Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4 self-start"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-teal-700" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900">
                {editingId ? 'Update Document' : 'Add Compliance Document'}
              </h2>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Cancel
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setTargetKind('BUS');
                setDriverId('');
                setDocumentType('FITNESS_CERTIFICATE');
              }}
              className={`py-2 text-xs font-semibold rounded-lg border ${
                targetKind === 'BUS'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              Bus Vehicle
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetKind('DRIVER');
                setBusId('');
                setDocumentType('DRIVER_LICENSE');
              }}
              className={`py-2 text-xs font-semibold rounded-lg border ${
                targetKind === 'DRIVER'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              Driver Staff
            </button>
          </div>

          {targetKind === 'BUS' ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bus</label>
              <select
                required
                value={busId}
                onChange={(e) => setBusId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select bus...</option>
                {(data?.buses ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.fleetNumber} — {b.registrationNo}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Driver</label>
              <select
                required
                value={driverId}
                onChange={(e) => setDriverId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select driver...</option>
                {(data?.drivers ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.employeeCode})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Document Type</label>
            <select
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value as AdminDocumentType)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {filteredTypeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Document / Policy Number
            </label>
            <input
              type="text"
              maxLength={80}
              value={documentNumber}
              onChange={(e) => setDocumentNumber(e.target.value)}
              placeholder="e.g. TS09FC2026-4412"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Issued Date</label>
              <input
                type="date"
                value={issuedDate}
                onChange={(e) => setIssuedDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date *</label>
              <input
                type="date"
                required
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Alert Lead (Days)
              </label>
              <input
                type="number"
                min={1}
                max={180}
                value={alertBeforeDays}
                onChange={(e) => setAlertBeforeDays(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Copy URL (Optional)
              </label>
              <input
                type="url"
                value={documentUrl}
                onChange={(e) => setDocumentUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
          >
            {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Compliance Record'}
          </button>
        </form>

        {/* Documents Table */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Compliance Registry</h2>
            <div className="flex items-center gap-1.5">
              {(['ALL', 'EXPIRED', 'EXPIRING_SOON', 'VALID'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-lg ${
                    statusFilter === status
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {status === 'ALL'
                    ? 'All'
                    : status === 'EXPIRING_SOON'
                      ? 'Expiring Soon'
                      : status[0] + status.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2.5 px-4 font-semibold">Target & Document</th>
                  <th className="py-2.5 px-3 font-semibold">Expiry Date</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold">Last Reminder</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleDocs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No documents tracked for this filter.
                    </td>
                  </tr>
                ) : (
                  visibleDocs.map((doc) => (
                    <tr key={doc.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">
                          {formatDocTypeLabel(doc.documentType)}
                        </div>
                        <div className="text-slate-600">
                          {doc.targetLabel}
                          {doc.documentNumber ? ` · #${doc.documentNumber}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-800">
                        <div>{doc.expiryDate}</div>
                        <div className="text-slate-500">
                          {doc.daysRemaining < 0
                            ? `${Math.abs(doc.daysRemaining)}d overdue`
                            : `${doc.daysRemaining}d left`}{' '}
                          (lead {doc.alertBeforeDays}d)
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-semibold">
                        <span
                          className={
                            doc.status === 'EXPIRED'
                              ? 'text-red-700'
                              : doc.status === 'EXPIRING_SOON'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }
                        >
                          {doc.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                        {formatIstDateTime(doc.lastAlertSentAt)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {doc.documentUrl && (
                            <a
                              href={doc.documentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 text-slate-600 hover:text-teal-700"
                              title="Open document URL"
                            >
                              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={busyId === doc.id}
                            onClick={() => void handleSendReminder(doc.id)}
                            className="px-2 py-1 text-[11px] font-medium border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50"
                          >
                            Remind
                          </button>
                          <button
                            type="button"
                            onClick={() => startEdit(doc)}
                            className="px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-slate-900"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={busyId === doc.id}
                            onClick={() => void handleDelete(doc.id)}
                            className="p-1 text-slate-400 hover:text-red-700"
                            aria-label="Delete document"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
