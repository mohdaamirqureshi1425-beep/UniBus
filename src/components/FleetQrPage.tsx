import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Edit2, Plus, Printer, QrCode, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { AdminBusRow, CollegeBoardingPolicy, PrintableQrCard } from '../lib/api.ts';

export function FleetQrPage({ collegeId }: { collegeId: string }) {
  const { api } = useAuth();

  const [buses, setBuses] = useState<AdminBusRow[]>([]);
  const [qrCards, setQrCards] = useState<PrintableQrCard[]>([]);
  const [generatedAtIst, setGeneratedAtIst] = useState('');
  const [showPrintSheet, setShowPrintSheet] = useState(false);
  const [policy, setPolicy] = useState<CollegeBoardingPolicy | null>(null);
  const [graceMinutesInput, setGraceMinutesInput] = useState('10');
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Bus form state
  const [editingBusId, setEditingBusId] = useState<string | null>(null);
  const [registrationNo, setRegistrationNo] = useState('');
  const [fleetNumber, setFleetNumber] = useState('');
  const [publicCode, setPublicCode] = useState('');
  const [capacity, setCapacity] = useState('50');
  const [status, setStatus] = useState<'OPERATIONAL' | 'MAINTENANCE' | 'RETIRED'>('OPERATIONAL');

  const loadBuses = useCallback(async () => {
    if (!collegeId) return;
    setLoading(true);
    setError(null);
    try {
      const [busesRes, policyRes] = await Promise.all([
        api.listBuses(collegeId),
        api.getAdminBoardingPolicy(collegeId),
      ]);
      setBuses(busesRes.buses);
      setPolicy(policyRes.policy);
      setGraceMinutesInput(String(policyRes.policy.defaultBoardingGraceMinutes ?? 10));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load buses');
    } finally {
      setLoading(false);
    }
  }, [api, collegeId]);

  useEffect(() => {
    loadBuses();
  }, [loadBuses]);

  const handleTogglePolicy = async (patch: {
    enforceCapacityHardStop?: boolean;
    requireBoardingProximity?: boolean;
    defaultBoardingGraceMinutes?: number;
  }) => {
    if (!collegeId) return;
    setSavingPolicy(true);
    setError(null);
    try {
      const res = await api.updateAdminBoardingPolicy({
        collegeId,
        ...patch,
      });
      setPolicy(res.policy);
      setGraceMinutesInput(String(res.policy.defaultBoardingGraceMinutes ?? 10));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update boarding policy');
    } finally {
      setSavingPolicy(false);
    }
  };

  const resetForm = () => {
    setEditingBusId(null);
    setRegistrationNo('');
    setFleetNumber('');
    setPublicCode('');
    setCapacity('50');
    setStatus('OPERATIONAL');
  };

  const handleSaveBus = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (editingBusId) {
        await api.updateBus(editingBusId, {
          collegeId,
          registrationNo,
          fleetNumber,
          publicCode,
          capacity: Number(capacity),
          status,
        });
      } else {
        await api.createBus({
          collegeId,
          registrationNo,
          fleetNumber,
          publicCode,
          capacity: Number(capacity),
          status,
        });
      }
      resetForm();
      await loadBuses();
      if (showPrintSheet) {
        const sheet = await api.getPrintableQrSheet(collegeId);
        setQrCards(sheet.cards);
        setGeneratedAtIst(sheet.generatedAtIst);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save bus');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBus = async (busId: string) => {
    if (!window.confirm('Delete this bus from the fleet? This action cannot be undone.')) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.deleteBus(collegeId, busId);
      await loadBuses();
      if (showPrintSheet) {
        const sheet = await api.getPrintableQrSheet(collegeId);
        setQrCards(sheet.cards);
        setGeneratedAtIst(sheet.generatedAtIst);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete bus');
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateQr = async (busId: string) => {
    if (
      !window.confirm(
        'Rotate QR version for this bus? All previously printed QR stickers for this bus will stop working immediately.'
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.regenerateBusQr(collegeId, busId);
      await loadBuses();
      if (showPrintSheet) {
        const sheet = await api.getPrintableQrSheet(collegeId);
        setQrCards(sheet.cards);
        setGeneratedAtIst(sheet.generatedAtIst);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate QR version');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenQrSheet = async (busId?: string) => {
    setBusy(true);
    setError(null);
    try {
      const sheet = await api.getPrintableQrSheet(collegeId, busId);
      setQrCards(sheet.cards);
      setGeneratedAtIst(sheet.generatedAtIst);
      setShowPrintSheet(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load printable QR sheet');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Buses & Permanent QR Stickers
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage fleet buses, permanent short codes, QR version revocation, and printable windshield stickers.
          </p>
        </div>

        <button
          type="button"
          disabled={busy || buses.length === 0}
          onClick={() => handleOpenQrSheet()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
        >
          <QrCode className="w-4 h-4" aria-hidden="true" />
          <span>{showPrintSheet ? 'Refresh Printable Sheet' : 'Open Printable QR Sheet'}</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="border border-red-200 bg-red-50 text-red-800 rounded-lg px-4 py-3 text-sm print:hidden">
          {error}
        </div>
      )}

      {policy && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 print:hidden">
          <div className="text-xs space-y-0.5">
            <div className="font-semibold text-slate-900">Campus Boarding Guardrails</div>
            <div className="text-slate-500">
              Soft GPS proximity radius:{' '}
              <span className="font-mono tabular-nums">{policy.defaultProximityRadiusM}m</span> ·
              Capacity hard-stop:{' '}
              <span className="font-mono font-semibold text-slate-800">
                {policy.enforceCapacityHardStop ? 'ENABLED' : 'SOFT WARNING'}
              </span>{' '}
              · Boarding grace:{' '}
              <span className="font-mono tabular-nums font-semibold text-slate-800">
                {policy.defaultBoardingGraceMinutes} min
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <label htmlFor="college-grace-min" className="text-xs text-slate-600 whitespace-nowrap">
                Grace (min):
              </label>
              <input
                id="college-grace-min"
                type="number"
                min={1}
                max={60}
                value={graceMinutesInput}
                onChange={(e) => setGraceMinutesInput(e.target.value)}
                className="w-16 min-h-[40px] px-2.5 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                disabled={savingPolicy}
                onClick={() => {
                  const parsed = Math.min(60, Math.max(1, Math.round(Number(graceMinutesInput) || 10)));
                  void handleTogglePolicy({ defaultBoardingGraceMinutes: parsed });
                }}
                className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-60"
              >
                Save Grace
              </button>
            </div>

            <button
              type="button"
              disabled={savingPolicy}
              onClick={() =>
                void handleTogglePolicy({
                  enforceCapacityHardStop: !policy.enforceCapacityHardStop,
                })
              }
              className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                policy.enforceCapacityHardStop
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              } disabled:opacity-60`}
            >
              Capacity Hard-Stop: {policy.enforceCapacityHardStop ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              disabled={savingPolicy}
              onClick={() =>
                void handleTogglePolicy({
                  requireBoardingProximity: !policy.requireBoardingProximity,
                })
              }
              className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                policy.requireBoardingProximity
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              } disabled:opacity-60`}
            >
              Strict Proximity: {policy.requireBoardingProximity ? 'ON' : 'SOFT'}
            </button>
          </div>
        </div>
      )}

      {/* Bus Create / Edit Form */}
      <form
        onSubmit={handleSaveBus}
        className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 items-end print:hidden"
      >
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Registration No</label>
          <input
            type="text"
            required
            value={registrationNo}
            onChange={(e) => setRegistrationNo(e.target.value)}
            placeholder="TS09UC1234"
            className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Fleet Number</label>
          <input
            type="text"
            required
            value={fleetNumber}
            onChange={(e) => setFleetNumber(e.target.value)}
            placeholder="BUS-01"
            className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Permanent Public Code
          </label>
          <input
            type="text"
            required
            value={publicCode}
            onChange={(e) => setPublicCode(e.target.value)}
            placeholder="CBIT01"
            className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Capacity</label>
          <input
            type="number"
            min={1}
            required
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
            className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as 'OPERATIONAL' | 'MAINTENANCE' | 'RETIRED')}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="OPERATIONAL">Operational</option>
            <option value="MAINTENANCE">Maintenance</option>
            <option value="RETIRED">Retired</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={busy}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{editingBusId ? 'Update' : 'Add Bus'}</span>
          </button>
          {editingBusId && (
            <button
              type="button"
              onClick={resetForm}
              className="px-3 py-2 text-xs font-medium text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {/* Buses Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : buses.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No buses registered yet. Add your first bus above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Fleet No</th>
                  <th className="py-3 px-4">Registration</th>
                  <th className="py-3 px-4">Public Short Code</th>
                  <th className="py-3 px-4 text-right">QR Version</th>
                  <th className="py-3 px-4 text-right">Seats</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {buses.map((bus) => (
                  <tr key={bus.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                      {bus.fleetNumber}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700">
                      {bus.registrationNo}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-teal-800">
                      {bus.publicCode}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-900">
                      v{bus.qrVersion}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-right tabular-nums text-slate-700">
                      {bus.capacity}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={`font-medium ${
                          bus.status === 'OPERATIONAL'
                            ? 'text-emerald-700'
                            : bus.status === 'MAINTENANCE'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {bus.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleOpenQrSheet(bus.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md"
                      >
                        <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>QR Card</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRegenerateQr(bus.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-md"
                        title="Increment qr_version to invalidate old printed stickers"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Rotate QR v{bus.qrVersion + 1}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBusId(bus.id);
                          setRegistrationNo(bus.registrationNo);
                          setFleetNumber(bus.fleetNumber);
                          setPublicCode(bus.publicCode);
                          setCapacity(String(bus.capacity));
                          setStatus(bus.status);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md"
                      >
                        <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteBus(bus.id)}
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

      {/* Printable Bus QR Sheet */}
      {showPrintSheet && qrCards.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Printable Bus QR Sheet</h2>
              <p className="text-xs text-slate-500">
                Generated {generatedAtIst} (IST) · Print and laminate inside bus entrance
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowPrintSheet(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Close Sheet
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                <span>Print Stickers</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {qrCards.map((card) => (
              <div
                key={card.busId}
                className="border border-slate-300 rounded-xl p-5 flex items-center gap-5 bg-white break-inside-avoid"
              >
                <img
                  src={`data:image/svg+xml;utf8,${encodeURIComponent(card.qrSvg)}`}
                  alt={`QR sticker for bus ${card.fleetNumber} (${card.publicCode})`}
                  className="w-36 h-36 shrink-0 border border-slate-200 rounded-lg p-1.5 bg-white"
                />
                <div className="min-w-0 space-y-1.5">
                  <div className="text-xs font-medium text-slate-500">
                    {card.collegeCode} · HydUni Bus Boarding
                  </div>
                  <div className="text-xl font-bold text-slate-900">
                    {card.fleetNumber}
                  </div>
                  <div className="text-xs font-mono text-slate-600">
                    Reg: {card.registrationNo} · Seats: {card.capacity}
                  </div>
                  <div className="pt-1 border-t border-slate-200">
                    <div className="text-xs text-slate-500">Short Boarding Code</div>
                    <div className="text-2xl font-mono font-bold tracking-wider text-teal-800 tabular-nums">
                      {card.shortCode}
                    </div>
                    <div className="text-xs font-mono text-slate-500 tabular-nums">
                      Sticker Version: v{card.qrVersion}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
