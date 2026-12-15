import { useState, type FormEvent } from 'react';
import { CheckCircle2, KeyRound, LogOut, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

export function StudentProfileSection() {
  const { session, changePassword, signOut } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!session) return null;

  const profile = session.studentProfile;
  const collegeInfo =
    session.roles.find((r) => r.collegeId === profile?.collegeId) ||
    session.colleges.find((c) => c.id === profile?.collegeId) ||
    session.colleges[0];

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!currentPassword) {
      setError('Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Password updated successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 shrink-0">
              <User className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">{session.user.fullName}</h2>
              <p className="text-xs font-mono text-slate-600">
                ID: {profile?.rollNumber || '—'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
                profile?.passStatus === 'ACTIVE'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Pass {profile?.passStatus ?? session.user.status}</span>
            </span>
          </div>
        </div>

        <dl className="divide-y divide-slate-100 text-sm">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-slate-500">Name</dt>
            <dd className="font-medium text-slate-900 text-right">{session.user.fullName}</dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-slate-500">Enrolment No. (ID)</dt>
            <dd className="font-mono font-semibold text-slate-900 text-right">
              {profile?.rollNumber || '—'}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-slate-500">Program</dt>
            <dd className="font-medium text-slate-900 text-right">
              {profile?.department || 'Not specified'}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-slate-500">Year</dt>
            <dd className="font-medium text-slate-900 text-right">
              {profile?.academicYear ? `Year ${profile.academicYear}` : 'Not specified'}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-slate-500">Email ID</dt>
            <dd className="font-medium text-slate-900 text-right break-all">
              {session.user.email || '—'}
            </dd>
          </div>
          {collegeInfo && (
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500">Campus</dt>
              <dd className="font-medium text-slate-900 text-right">
                {'collegeName' in collegeInfo ? collegeInfo.collegeName : collegeInfo.name}
              </dd>
            </div>
          )}
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-slate-500">Fee Verification</dt>
            <dd className="font-medium text-right">
              {profile?.feesPaid ? (
                <span className="text-emerald-700">Verified &amp; Paid</span>
              ) : (
                <span className="text-amber-700">Pending Verification</span>
              )}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-slate-500">Assigned Route &amp; Stop</dt>
            <dd className="font-medium text-slate-900 text-right">
              {profile?.routeCode
                ? `${profile.routeCode}${profile.stopName ? ` · ${profile.stopName}` : ''}`
                : 'Unassigned'}
            </dd>
          </div>
          {profile?.passValidUntil && (
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500">Pass Valid Until</dt>
              <dd className="font-mono text-slate-900 text-right">{profile.passValidUntil}</dd>
            </div>
          )}
        </dl>
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-teal-700" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900">Change Password</h3>
        </div>

        {error && (
          <div
            role="alert"
            className="border border-red-200 bg-red-50 text-red-800 rounded-xl px-4 py-2.5 text-sm"
          >
            {error}
          </div>
        )}

        {success && (
          <div
            role="status"
            className="border border-emerald-200 bg-emerald-50 text-emerald-800 rounded-xl px-4 py-2.5 text-sm flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <span>{success}</span>
          </div>
        )}

        <form onSubmit={handlePasswordChange} className="space-y-3">
          <div>
            <label htmlFor="profile-curr-pw" className="block text-xs font-medium text-slate-700 mb-1">
              Current Password
            </label>
            <input
              id="profile-curr-pw"
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full min-h-[42px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl bg-white"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="profile-new-pw" className="block text-xs font-medium text-slate-700 mb-1">
                New Password (min 8 chars)
              </label>
              <input
                id="profile-new-pw"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              />
            </div>
            <div>
              <label htmlFor="profile-conf-pw" className="block text-xs font-medium text-slate-700 mb-1">
                Confirm New Password
              </label>
              <input
                id="profile-conf-pw"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl transition-colors"
          >
            {busy ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      </section>

      <button
        type="button"
        onClick={signOut}
        className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-xl transition-colors"
      >
        <LogOut className="w-4 h-4" aria-hidden="true" />
        <span>Sign Out</span>
      </button>
    </div>
  );
}
