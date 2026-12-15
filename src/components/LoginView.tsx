import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Bus,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

type AuthMode = 'LOGIN' | 'REGISTER' | 'FORGOT';
type ForgotStep = 'REQUEST' | 'VERIFY';

export function LoginView() {
  const { api, signInWithGoogle, loginWithPassword, error: authError } = useAuth();

  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Login state
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Registration state
  const [regName, setRegName] = useState('');
  const [regEnrolmentNo, setRegEnrolmentNo] = useState('');
  const [regProgram, setRegProgram] = useState('');
  const [regYear, setRegYear] = useState('1');
  const [regEmail, setRegEmail] = useState('');

  // Forgot password state
  const [forgotStep, setForgotStep] = useState<ForgotStep>('REQUEST');
  const [forgotLoginId, setForgotLoginId] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [devPreviewCode, setDevPreviewCode] = useState<string | null>(null);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setLocalError(null);
    setSuccessMessage(null);
    if (nextMode === 'FORGOT') {
      setForgotStep('REQUEST');
      setResetCode('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setDevPreviewCode(null);
    }
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSuccessMessage(null);

    if (!loginId.trim() || !password) {
      setLocalError('Enter your Enrolment No. (or Email) and password.');
      return;
    }

    setBusy(true);
    try {
      await loginWithPassword(loginId.trim(), password);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSuccessMessage(null);

    if (!regName.trim() || !regEnrolmentNo.trim() || !regProgram.trim() || !regEmail.trim()) {
      setLocalError('Please fill in Name, Enrolment No., Program, Year, and Email ID.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.registerStudent({
        name: regName.trim(),
        enrolmentNo: regEnrolmentNo.trim().toUpperCase(),
        program: regProgram.trim(),
        year: Number(regYear),
        email: regEmail.trim().toLowerCase(),
      });
      setSuccessMessage(res.message);
      setRegName('');
      setRegEnrolmentNo('');
      setRegProgram('');
      setRegYear('1');
      setRegEmail('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to submit registration.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotRequest = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSuccessMessage(null);
    setDevPreviewCode(null);

    if (!forgotLoginId.trim()) {
      setLocalError('Enter your Enrolment No. or registered Email ID.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.requestPasswordReset({ loginId: forgotLoginId.trim() });
      setMaskedEmail(res.maskedEmail);
      setForgotStep('VERIFY');
      if (res.devPreviewCode) {
        setDevPreviewCode(res.devPreviewCode);
      }
      setSuccessMessage(`Verification code sent to ${res.maskedEmail}.`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to send verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotReset = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSuccessMessage(null);

    if (!/^\d{6}$/.test(resetCode.trim())) {
      setLocalError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    if (resetNewPassword.length < 8) {
      setLocalError('New password must be at least 8 characters long.');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.resetPasswordWithCode({
        loginId: forgotLoginId.trim(),
        code: resetCode.trim(),
        newPassword: resetNewPassword,
      });
      setLoginId(forgotLoginId.trim());
      setPassword('');
      setMode('LOGIN');
      setSuccessMessage(res.message);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setBusy(false);
    }
  };

  const formatGoogleSignInError = (err: unknown): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    switch (code) {
      case 'auth/popup-blocked':
        return 'Sign-in popup was blocked by your browser. Please allow popups and try again.';
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return 'Google sign-in was cancelled before completing.';
      case 'auth/account-exists-with-different-credential':
        return 'An account already exists with the same email using a different sign-in method.';
      default:
        return err instanceof Error ? err.message : 'Google sign-in failed. Please try again.';
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setSuccessMessage(null);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setLocalError(formatGoogleSignInError(err));
    } finally {
      setBusy(false);
    }
  };

  const activeError = localError || authError;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-5 sm:px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <Bus className="w-5 h-5 text-teal-700" aria-hidden="true" />
            <span className="text-lg font-bold tracking-tight text-slate-900">UniBus</span>
          </div>
          <div className="hidden sm:block text-xs text-slate-500 whitespace-nowrap shrink-0">
            University Campus Transit · IST
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          <section className="lg:col-span-6 flex flex-col justify-center space-y-6 order-2 lg:order-1">
            <div className="space-y-3">
              <p className="text-xs font-medium text-teal-700">
                UniBus Campus Transit Portal
              </p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance">
                Enrolment ID &amp; password access for students, drivers, and admins.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                First-time students register with their Enrolment No. and academic details. Once the Transport Admin verifies fee payment and approves your ID, your temporary password is sent to your registered email.
              </p>
            </div>

            <div className="border-t border-slate-200 pt-6 space-y-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-teal-700 mt-1 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Fee-Verified Student IDs</h2>
                  <p className="text-sm text-slate-600">
                    Your Enrolment No. becomes your permanent UniBus Login ID after Admin verification.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <KeyRound className="w-4 h-4 text-teal-700 mt-1 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Mandatory First-Login Reset</h2>
                  <p className="text-sm text-slate-600">
                    Students reset their emailed temporary password on first sign-in and can recover access anytime via email verification.
                  </p>
                </div>
              </div>
            </div>
          </section>

          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between order-1 lg:order-2">
            <div className="space-y-5">
              {mode !== 'FORGOT' ? (
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => switchMode('LOGIN')}
                    className={`min-h-[42px] px-3 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 ${
                      mode === 'LOGIN'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Sign In</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => switchMode('REGISTER')}
                    className={`min-h-[42px] px-3 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 ${
                      mode === 'REGISTER'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Student Registration</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => switchMode('LOGIN')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:underline"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Back to Sign In</span>
                </button>
              )}

              <div>
                <h2 className="text-xl font-semibold text-slate-900">
                  {mode === 'LOGIN'
                    ? 'Sign in to UniBus'
                    : mode === 'REGISTER'
                      ? 'First-Time Student Registration'
                      : 'Reset Password'}
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  {mode === 'LOGIN'
                    ? 'Use your Enrolment No. (ID) and password to access your portal.'
                    : mode === 'REGISTER'
                      ? 'Submit your details for Admin fee verification and ID approval.'
                      : forgotStep === 'REQUEST'
                        ? 'Enter your Enrolment No. or registered Email ID to receive a verification code.'
                        : `Enter the 6-digit code sent to ${maskedEmail} and choose a new password.`}
                </p>
              </div>

              {activeError && (
                <div
                  role="alert"
                  className="border border-red-200 bg-red-50 text-red-800 rounded-xl px-4 py-3 text-sm"
                >
                  {activeError}
                </div>
              )}

              {successMessage && (
                <div
                  role="status"
                  className="border border-emerald-200 bg-emerald-50 text-emerald-800 rounded-xl px-4 py-3 text-sm flex items-start gap-2.5"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <p>{successMessage}</p>
                    {devPreviewCode && (
                      <p className="mt-1 font-mono text-xs bg-emerald-100 px-2 py-1 rounded inline-block">
                        Dev Email Preview Code: {devPreviewCode}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {mode === 'LOGIN' && (
                <form onSubmit={handleLoginSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="login-id" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Enrolment No. (ID) or Email
                    </label>
                    <input
                      id="login-id"
                      type="text"
                      autoComplete="username"
                      required
                      value={loginId}
                      onChange={(e) => setLoginId(e.target.value)}
                      placeholder="e.g. 24CSE101"
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-base sm:text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => switchMode('FORGOT')}
                        className="text-xs font-medium text-teal-700 hover:underline"
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full min-h-[44px] px-3.5 py-2.5 pr-11 text-base sm:text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-700"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[48px] py-3 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
                  >
                    {busy ? 'Signing in...' : 'Sign In'}
                  </button>
                </form>
              )}

              {mode === 'REGISTER' && (
                <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                  <div>
                    <label htmlFor="reg-name" className="block text-sm font-medium text-slate-700 mb-1">
                      Name
                    </label>
                    <input
                      id="reg-name"
                      type="text"
                      autoComplete="name"
                      required
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      placeholder="Ananya Reddy"
                      className="w-full min-h-[42px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-enrolment" className="block text-sm font-medium text-slate-700 mb-1">
                      Enrolment No. (becomes your Login ID)
                    </label>
                    <input
                      id="reg-enrolment"
                      type="text"
                      required
                      value={regEnrolmentNo}
                      onChange={(e) => setRegEnrolmentNo(e.target.value.toUpperCase())}
                      placeholder="24CSE101"
                      className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono uppercase border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="reg-program" className="block text-sm font-medium text-slate-700 mb-1">
                        Program
                      </label>
                      <input
                        id="reg-program"
                        type="text"
                        required
                        value={regProgram}
                        onChange={(e) => setRegProgram(e.target.value)}
                        placeholder="B.Tech CSE"
                        className="w-full min-h-[42px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-year" className="block text-sm font-medium text-slate-700 mb-1">
                        Year
                      </label>
                      <select
                        id="reg-year"
                        value={regYear}
                        onChange={(e) => setRegYear(e.target.value)}
                        className="w-full min-h-[42px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                      >
                        <option value="1">Year 1</option>
                        <option value="2">Year 2</option>
                        <option value="3">Year 3</option>
                        <option value="4">Year 4</option>
                        <option value="5">Year 5</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="reg-email" className="block text-sm font-medium text-slate-700 mb-1">
                      Email ID
                    </label>
                    <div className="relative">
                      <Mail
                        className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <input
                        id="reg-email"
                        type="email"
                        autoComplete="email"
                        required
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="student@university.edu.in"
                        className="w-full min-h-[42px] pl-10 pr-3.5 py-2 text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[46px] py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
                  >
                    {busy ? 'Submitting...' : 'Submit Registration'}
                  </button>
                </form>
              )}

              {mode === 'FORGOT' && forgotStep === 'REQUEST' && (
                <form onSubmit={handleForgotRequest} className="space-y-4">
                  <div>
                    <label htmlFor="forgot-id" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Enrolment No. (ID) or Email ID
                    </label>
                    <input
                      id="forgot-id"
                      type="text"
                      required
                      value={forgotLoginId}
                      onChange={(e) => setForgotLoginId(e.target.value)}
                      placeholder="e.g. 24CSE101"
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[46px] py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl transition-colors"
                  >
                    {busy ? 'Sending Code...' : 'Send Verification Code'}
                  </button>
                </form>
              )}

              {mode === 'FORGOT' && forgotStep === 'VERIFY' && (
                <form onSubmit={handleForgotReset} className="space-y-4">
                  <div>
                    <label htmlFor="reset-code" className="block text-sm font-medium text-slate-700 mb-1.5">
                      6-Digit Email Verification Code
                    </label>
                    <input
                      id="reset-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-base font-mono tracking-widest border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="reset-new-pw" className="block text-sm font-medium text-slate-700 mb-1.5">
                      New Password (min 8 characters)
                    </label>
                    <input
                      id="reset-new-pw"
                      type="password"
                      required
                      minLength={8}
                      value={resetNewPassword}
                      onChange={(e) => setResetNewPassword(e.target.value)}
                      placeholder="Enter new password"
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />
                  </div>

                  <div>
                    <label htmlFor="reset-confirm-pw" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Confirm New Password
                    </label>
                    <input
                      id="reset-confirm-pw"
                      type="password"
                      required
                      minLength={8}
                      value={resetConfirmPassword}
                      onChange={(e) => setResetConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[46px] py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-xl transition-colors"
                  >
                    {busy ? 'Resetting...' : 'Reset Password'}
                  </button>
                </form>
              )}

              {mode === 'LOGIN' && (
                <>
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center" aria-hidden="true">
                      <div className="w-full border-t border-slate-200" />
                    </div>
                    <div className="relative flex justify-center text-xs">
                      <span className="bg-white px-3 text-slate-500">admin sign-in</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleGoogleSignIn}
                    className="w-full min-h-[44px] py-2.5 px-4 text-sm font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
                  >
                    Continue with Google (Admin)
                  </button>
                </>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
