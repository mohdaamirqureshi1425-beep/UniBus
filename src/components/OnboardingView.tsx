import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { CollegeCatalog } from '../lib/api.ts';

type OnboardingTab = 'STUDENT' | 'DRIVER' | 'PARENT';

export function OnboardingView() {
  const { session, api, refreshSession } = useAuth();
  const [tab, setTab] = useState<OnboardingTab>('STUDENT');
  const [collegeId, setCollegeId] = useState(session?.colleges[0]?.id ?? '');
  const [catalog, setCatalog] = useState<CollegeCatalog | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Student fields
  const [studentName, setStudentName] = useState(session?.user.fullName ?? '');
  const [rollNumber, setRollNumber] = useState(session?.studentProfile?.rollNumber ?? '');
  const [department, setDepartment] = useState(session?.studentProfile?.department ?? '');
  const [academicYear, setAcademicYear] = useState(
    session?.studentProfile?.academicYear ? String(session.studentProfile.academicYear) : '2'
  );
  const [routeId, setRouteId] = useState(session?.studentProfile?.assignedRouteId ?? '');
  const [stopId, setStopId] = useState(session?.studentProfile?.assignedStopId ?? '');

  // Driver fields
  const [driverName, setDriverName] = useState(session?.user.fullName ?? '');
  const [employeeCode, setEmployeeCode] = useState(session?.driverProfile?.employeeCode ?? '');
  const [licenseNumber, setLicenseNumber] = useState(session?.driverProfile?.licenseNumber ?? '');
  const [licenseExpiryDate, setLicenseExpiryDate] = useState(
    session?.driverProfile?.licenseExpiryDate ?? ''
  );
  const [badgeNumber, setBadgeNumber] = useState(session?.driverProfile?.badgeNumber ?? '');

  // Parent fields
  const [parentName, setParentName] = useState(session?.user.fullName ?? '');
  const [studentRollNumber, setStudentRollNumber] = useState('');
  const [studentPhone, setStudentPhone] = useState('');
  const [relationship, setRelationship] = useState<'MOTHER' | 'FATHER' | 'GUARDIAN'>('FATHER');

  useEffect(() => {
    if (!collegeId && session?.colleges[0]?.id) {
      setCollegeId(session.colleges[0].id);
    }
  }, [collegeId, session]);

  useEffect(() => {
    if (!collegeId) return;
    let active = true;
    api
      .getCollegeCatalog(collegeId)
      .then((data) => {
        if (active) setCatalog(data);
      })
      .catch((err) => {
        if (active) {
          setCatalog(null);
          setError(err instanceof Error ? err.message : 'Unable to load college routes and stops.');
        }
      });
    return () => {
      active = false;
    };
  }, [api, collegeId]);

  const filteredStops = useMemo(() => {
    if (!catalog) return [];
    if (!routeId) return catalog.stops;
    const stopIdsOnRoute = new Set(
      catalog.routeStops.filter((rs) => rs.routeId === routeId).map((rs) => rs.stopId)
    );
    return catalog.stops.filter((s) => stopIdsOnRoute.has(s.id));
  }, [catalog, routeId]);

  const handleClaimAdmin = async () => {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await api.claimInitialAdmin(collegeId || undefined);
      await refreshSession();
      setMessage('Transport Admin access activated for this workspace.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to claim admin access');
    } finally {
      setBusy(false);
    }
  };

  const handleStudentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await api.applyStudent({
        collegeId,
        fullName: studentName,
        rollNumber,
        department,
        academicYear: Number(academicYear) || undefined,
        assignedRouteId: routeId || null,
        assignedStopId: stopId || null,
      });
      await refreshSession();
      setMessage('Student onboarding request submitted for Transport Admin approval.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDriverSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const todayIso = new Date().toISOString().slice(0, 10);
    if (!licenseExpiryDate || licenseExpiryDate <= todayIso) {
      setError('Driving license expiry date must be in the future.');
      return;
    }
    setBusy(true);
    try {
      await api.applyDriver({
        collegeId,
        fullName: driverName,
        employeeCode,
        licenseNumber,
        licenseExpiryDate,
        badgeNumber,
      });
      await refreshSession();
      setMessage('Driver onboarding request submitted for Transport Admin approval.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setBusy(false);
    }
  };

  const handleParentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!studentRollNumber.trim() && !studentPhone.trim()) {
      setError('Please enter either the student roll number or student mobile number.');
      return;
    }
    setBusy(true);
    try {
      await api.applyParent({
        collegeId,
        fullName: parentName,
        studentRollNumber: studentRollNumber.trim() || undefined,
        studentPhone: studentPhone.trim() || undefined,
        relationship,
      });
      await refreshSession();
      setMessage('Parent–student link request submitted for Transport Admin verification.');
      setStudentRollNumber('');
      setStudentPhone('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setBusy(false);
    }
  };

  if (!session) return null;

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Onboarding & Access Status
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Submit your student pass, driver verification, or parent–student link for college admin approval.
        </p>
      </div>

      {session.canClaimInitialAdmin && (
        <div className="bg-white border border-amber-300 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                First-Run Transport Admin Setup
              </h2>
              <p className="text-sm text-slate-600 mt-0.5">
                No Transport Admin exists yet. Claim initial admin access to review onboarding approvals and import CSV rosters.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleClaimAdmin}
            className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Claim Admin Access
          </button>
        </div>
      )}

      {/* Current Role & Profile Summary */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Current Profile & Approvals</h2>
        <div className="divide-y divide-slate-100 text-sm">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-slate-500">Signed-in Account</span>
            <span className="font-medium text-slate-900">
              {session.user.fullName}
              {session.user.phoneE164 ? ` · ${session.user.phoneE164}` : ''}
              {session.user.email ? ` · ${session.user.email}` : ''}
            </span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <span className="text-slate-500">Active RBAC Roles</span>
            <span className="font-medium text-slate-900">
              {session.roles.length > 0
                ? session.roles.map((r) => `${r.roleCode} (${r.collegeCode})`).join(' · ')
                : 'None granted yet (awaiting approval)'}
            </span>
          </div>
          {session.studentProfile && (
            <div className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-slate-500">
                Student Application ({session.studentProfile.rollNumber})
              </span>
              <span className="font-medium text-slate-900">
                {session.studentProfile.approvalStatus} · Pass {session.studentProfile.passStatus}
                {session.studentProfile.routeCode
                  ? ` · ${session.studentProfile.routeCode}/${session.studentProfile.stopCode ?? 'Unassigned'}`
                  : ''}
              </span>
            </div>
          )}
          {session.driverProfile && (
            <div className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-slate-500">
                Driver Application ({session.driverProfile.employeeCode})
              </span>
              <span className="font-medium text-slate-900">
                {session.driverProfile.approvalStatus} · {session.driverProfile.status}
              </span>
            </div>
          )}
          {session.parentLinks.map((link) => (
            <div key={link.id} className="py-2.5 flex items-center justify-between gap-4">
              <span className="text-slate-500">
                Parent Link ({link.studentName} · {link.studentRollNumber})
              </span>
              <span className="font-medium text-slate-900">
                {link.relationship} · {link.verificationStatus}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Onboarding Application Form */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['STUDENT', 'DRIVER', 'PARENT'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setTab(item);
                  setError(null);
                  setMessage(null);
                }}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  tab === item
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item === 'STUDENT'
                  ? 'Student Pass'
                  : item === 'DRIVER'
                    ? 'Driver Profile'
                    : 'Parent Link'}
              </button>
            ))}
          </div>

          <div className="w-full sm:w-64">
            <select
              aria-label="Select College"
              value={collegeId}
              onChange={(e) => setCollegeId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
            >
              {session.colleges.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {message && (
          <div className="border border-emerald-200 bg-emerald-50 text-emerald-900 rounded-lg px-4 py-3 text-sm">
            {message}
          </div>
        )}
        {error && (
          <div role="alert" className="border border-red-200 bg-red-50 text-red-800 rounded-lg px-4 py-3 text-sm">
            {error}
          </div>
        )}

        {tab === 'STUDENT' && (
          <form onSubmit={handleStudentSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Roll Number</label>
              <input
                type="text"
                required
                value={rollNumber}
                onChange={(e) => setRollNumber(e.target.value)}
                placeholder="22CE101"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Department</label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="CSE"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Academic Year</label>
              <select
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="1">Year 1</option>
                <option value="2">Year 2</option>
                <option value="3">Year 3</option>
                <option value="4">Year 4</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Preferred Route (optional)
              </label>
              <select
                value={routeId}
                onChange={(e) => {
                  setRouteId(e.target.value);
                  setStopId('');
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Assign during approval</option>
                {(catalog?.routes ?? []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Boarding Stop (optional)
              </label>
              <select
                value={stopId}
                onChange={(e) => setStopId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Assign during approval</option>
                {filteredStops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {busy ? 'Submitting...' : 'Submit Student Application'}
              </button>
            </div>
          </form>
        )}

        {tab === 'DRIVER' && (
          <form onSubmit={handleDriverSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Employee Code</label>
              <input
                type="text"
                required
                value={employeeCode}
                onChange={(e) => setEmployeeCode(e.target.value)}
                placeholder="DRV-104"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Driving License Number
              </label>
              <input
                type="text"
                required
                value={licenseNumber}
                onChange={(e) => setLicenseNumber(e.target.value)}
                placeholder="TS0920190012345"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                License Expiry Date
              </label>
              <input
                type="date"
                required
                min={new Date().toISOString().slice(0, 10)}
                value={licenseExpiryDate}
                onChange={(e) => setLicenseExpiryDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Badge Number (optional)
              </label>
              <input
                type="text"
                value={badgeNumber}
                onChange={(e) => setBadgeNumber(e.target.value)}
                placeholder="HYD-PSV-442"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {busy ? 'Submitting...' : 'Submit Driver Verification'}
              </button>
            </div>
          </form>
        )}

        {tab === 'PARENT' && (
          <form onSubmit={handleParentSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Parent / Guardian Name</label>
              <input
                type="text"
                required
                value={parentName}
                onChange={(e) => setParentName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Relationship</label>
              <select
                value={relationship}
                onChange={(e) =>
                  setRelationship(e.target.value as 'MOTHER' | 'FATHER' | 'GUARDIAN')
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="FATHER">Father</option>
                <option value="MOTHER">Mother</option>
                <option value="GUARDIAN">Guardian</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Student Roll Number
              </label>
              <input
                type="text"
                value={studentRollNumber}
                onChange={(e) => setStudentRollNumber(e.target.value)}
                placeholder="22CE101"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Or Student Mobile (+91)
              </label>
              <input
                type="tel"
                value={studentPhone}
                onChange={(e) => setStudentPhone(e.target.value)}
                placeholder="9848011223"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {busy ? 'Submitting...' : 'Request Parent–Student Link'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
