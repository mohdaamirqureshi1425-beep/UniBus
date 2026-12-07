import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bus, KeyRound, Phone, ShieldCheck } from 'lucide-react';
import { useAuth, type SignupRoleIntent } from '../context/AuthContext.tsx';
import {
  createPhoneRecaptcha,
  signInWithPhoneNumber,
  type ConfirmationResult,
  type RecaptchaVerifier,
} from '../lib/firebase.ts';
import { maskContactTarget, normalizePhoneE164 } from '../lib/phone.ts';

function formatFirebasePhoneError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-phone-number':
      return 'Enter a valid 10-digit Indian mobile number (e.g. 9848011223) or E.164 number (+919848011223).';
    case 'auth/missing-phone-number':
      return 'Enter your mobile number before requesting an OTP.';
    case 'auth/too-many-requests':
    case 'auth/quota-exceeded':
      return 'Too many OTP requests right now. Please wait a few minutes before trying again.';
    case 'auth/invalid-verification-code':
      return 'Incorrect 6-digit OTP. Check the SMS message and try again.';
    case 'auth/code-expired':
      return 'This OTP code has expired. Request a new code to continue.';
    case 'auth/captcha-check-failed':
      return 'reCAPTCHA verification failed. Please retry sending the OTP.';
    case 'auth/operation-not-allowed':
      return 'Phone authentication is not enabled yet in Firebase Console. Enable Phone sign-in provider to continue.';
    case 'auth/network-request-failed':
      return 'Network connection error while contacting Firebase. Check your connection and retry.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Firebase Auth. Add it under Firebase Authentication → Settings → Authorized domains.';
    default:
      return err instanceof Error ? err.message : 'Unable to complete phone authentication.';
  }
}

export function LoginView() {
  const { signInWithGoogle, completeFirebaseSignIn, error: authError } = useAuth();

  const [signupRole, setSignupRole] = useState<SignupRoleIntent>('STUDENT');
  const [phoneInput, setPhoneInput] = useState('');
  const [normalizedPhone, setNormalizedPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [step, setStep] = useState<'PHONE' | 'OTP'>('PHONE');
  const [busy, setBusy] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);

  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const confirmationRef = useRef<ConfirmationResult | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    return () => {
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore cleanup errors
        }
        recaptchaRef.current = null;
      }
    };
  }, []);

  const resetRecaptcha = () => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // ignore clear error
      }
      recaptchaRef.current = null;
    }
  };

  const sendOtpToPhone = async (phoneE164: string) => {
    resetRecaptcha();
    const verifier = createPhoneRecaptcha('recaptcha-container', 'invisible');
    recaptchaRef.current = verifier;
    const confirmation = await signInWithPhoneNumber(
      (await import('../lib/firebase.ts')).auth,
      phoneE164,
      verifier
    );
    confirmationRef.current = confirmation;
  };

  const handleSendOtp = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const e164 = normalizePhoneE164(phoneInput);
    if (!e164) {
      setLocalError('Enter a valid 10-digit Indian mobile number (+91XXXXXXXXXX).');
      return;
    }

    setBusy(true);
    try {
      await sendOtpToPhone(e164);
      setNormalizedPhone(e164);
      setOtpCode('');
      setStep('OTP');
      setResendCooldown(30);
    } catch (err) {
      resetRecaptcha();
      setLocalError(formatFirebasePhoneError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (busy || resendCooldown > 0 || !normalizedPhone) return;
    setLocalError(null);
    setBusy(true);
    try {
      await sendOtpToPhone(normalizedPhone);
      setResendCooldown(30);
    } catch (err) {
      resetRecaptcha();
      setLocalError(formatFirebasePhoneError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const cleanCode = otpCode.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setLocalError('Enter the 6-digit OTP sent via SMS.');
      return;
    }

    if (!confirmationRef.current) {
      setLocalError('OTP session expired. Request a new code.');
      setStep('PHONE');
      return;
    }

    setBusy(true);
    try {
      await confirmationRef.current.confirm(cleanCode);
      await completeFirebaseSignIn({
        signupRole,
        fullName: fullName.trim() || undefined,
      });
    } catch (err) {
      setLocalError(formatFirebasePhoneError(err));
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
            <span className="text-lg font-bold tracking-tight text-slate-900">HydUni Bus</span>
          </div>
          <div className="hidden sm:block text-xs text-slate-500 whitespace-nowrap shrink-0">
            Hyderabad Campus Transit · IST
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          <section className="lg:col-span-6 flex flex-col justify-center space-y-6 order-2 lg:order-1">
            <div className="space-y-3">
              <p className="text-xs font-medium text-teal-700">
                Hyderabad University Transit Portal
              </p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance">
                Mobile OTP access for students, drivers, parents, and admins.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                Sign in with your Indian mobile number (+91) verified via Firebase SMS OTP. New accounts enter pending review until your college Transport Admin approves your profile.
              </p>
            </div>

            <div className="border-t border-slate-200 pt-6 space-y-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-teal-700 mt-1 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Server-Verified Sessions</h2>
                  <p className="text-sm text-slate-600">
                    Firebase ID tokens are verified server-side and linked to your campus role and approval status.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <KeyRound className="w-4 h-4 text-teal-700 mt-1 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Role-Gated Campus Portals</h2>
                  <p className="text-sm text-slate-600">
                    Approved accounts route directly to Admin, Driver, Student, or Parent views.
                  </p>
                </div>
              </div>
            </div>
          </section>

          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between order-1 lg:order-2">
            <div className="space-y-6">
              <div>
                <h2 className="text-xl font-semibold text-slate-900">Sign in with Mobile OTP</h2>
                <p className="text-sm text-slate-500 mt-1">
                  Enter your mobile number to receive a 6-digit SMS verification code.
                </p>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-600 mb-2">
                  Account role (for first-time sign-in)
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
                  {(
                    [
                      { id: 'STUDENT', label: 'Student' },
                      { id: 'DRIVER', label: 'Driver' },
                      { id: 'PARENT', label: 'Parent' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={busy || step === 'OTP'}
                      onClick={() => setSignupRole(item.id)}
                      className={`min-h-[44px] px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        signupRole === item.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      } disabled:opacity-70`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {activeError && (
                <div
                  role="alert"
                  className="border border-red-200 bg-red-50 text-red-800 rounded-xl px-4 py-3 text-sm"
                >
                  {activeError}
                </div>
              )}

              <div id="recaptcha-container" />

              {step === 'PHONE' ? (
                <form onSubmit={handleSendOtp} className="space-y-4">
                  <div>
                    <label
                      htmlFor="phone-input"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Mobile Number (+91)
                    </label>
                    <div className="flex items-stretch">
                      <span className="inline-flex items-center gap-1.5 px-3.5 text-sm font-mono text-slate-600 bg-slate-100 border border-r-0 border-slate-300 rounded-l-xl shrink-0">
                        <Phone className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                        +91
                      </span>
                      <input
                        id="phone-input"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        required
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        placeholder="9848011223"
                        className="w-full min-h-[44px] px-3.5 py-2.5 text-base sm:text-sm font-mono border border-slate-300 rounded-r-xl bg-white text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                      />
                    </div>
                    <p className="text-xs text-slate-500 mt-1.5">
                      Stored in E.164 format (+91XXXXXXXXXX).
                    </p>
                  </div>

                  <div>
                    <label htmlFor="full-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Full Name (optional for returning users)
                    </label>
                    <input
                      id="full-name"
                      type="text"
                      autoComplete="name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Ananya Reddy"
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-base sm:text-sm border border-slate-300 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[48px] py-3 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
                  >
                    {busy ? 'Sending OTP...' : 'Send OTP'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div className="flex items-center justify-between gap-3 text-sm text-slate-600">
                    <span>
                      Code sent to{' '}
                      <span className="font-mono font-medium text-slate-900 tabular-nums">
                        {maskContactTarget('PHONE', normalizedPhone)}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={busy || resendCooldown > 0}
                      onClick={handleResendOtp}
                      className="text-xs font-medium text-teal-700 hover:underline disabled:text-slate-400 disabled:no-underline whitespace-nowrap shrink-0"
                    >
                      {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                    </button>
                  </div>

                  <div>
                    <label htmlFor="otp-code" className="block text-sm font-medium text-slate-700 mb-1.5">
                      6-Digit SMS OTP
                    </label>
                    <input
                      id="otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="w-full min-h-[48px] px-3.5 py-2.5 text-lg font-mono tracking-widest border border-slate-300 rounded-xl bg-white text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setStep('PHONE');
                        setOtpCode('');
                        setLocalError(null);
                        resetRecaptcha();
                      }}
                      className="min-h-[48px] px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 rounded-xl hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      Change Number
                    </button>
                    <button
                      type="submit"
                      disabled={busy || otpCode.length !== 6}
                      className="flex-1 min-h-[48px] py-2.5 px-4 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
                    >
                      {busy ? 'Verifying...' : 'Verify & Sign In'}
                    </button>
                  </div>
                </form>
              )}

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
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
