import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import { ApiClient, type SessionContext } from '../lib/api.ts';
import { auth, firebaseSignOut, googleAuthProvider } from '../lib/firebase.ts';

export type SignupRoleIntent = 'STUDENT' | 'DRIVER' | 'PARENT';

interface AuthContextValue {
  session: SessionContext | null;
  loading: boolean;
  error: string | null;
  api: ApiClient;
  signInWithGoogle: () => Promise<SessionContext>;
  loginWithPassword: (loginId: string, password: string) => Promise<SessionContext>;
  changePassword: (currentPassword: string | undefined, newPassword: string) => Promise<SessionContext>;
  completeFirebaseSignIn: (options?: {
    signupRole?: SignupRoleIntent;
    fullName?: string;
  }) => Promise<SessionContext>;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const signingInRef = useRef(false);

  const getBearerToken = useCallback(async (): Promise<string | null> => {
    const currentUser = auth.currentUser;
    if (currentUser) {
      return await currentUser.getIdToken();
    }
    return null;
  }, []);

  const api = useMemo(() => new ApiClient(getBearerToken), [getBearerToken]);

  const refreshSession = useCallback(async () => {
    setError(null);
    try {
      const context = await api.getMe();
      setSession(context);
    } catch (err) {
      setSession(null);
      if (auth.currentUser) {
        setError(err instanceof Error ? err.message : 'Unable to verify session');
      }
    }
  }, [api]);

  useEffect(() => {
    let mounted = true;

    const hydrate = async () => {
      try {
        const context = await api.getMe();
        if (mounted) {
          setSession(context);
          setError(null);
        }
      } catch {
        if (mounted) {
          setSession(null);
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };

    void hydrate();

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!mounted || signingInRef.current) return;
      if (!fbUser) return;

      try {
        const context = await api.getMe();
        if (mounted) {
          setSession(context);
          setError(null);
        }
      } catch {
        // Session cookie or user sync may occur via completeFirebaseSignIn
      }
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [api]);

  const completeFirebaseSignIn = useCallback(
    async (options?: { signupRole?: SignupRoleIntent; fullName?: string }) => {
      setError(null);
      signingInRef.current = true;
      try {
        const currentUser = auth.currentUser;
        if (!currentUser) {
          throw new Error('Firebase authentication is not active.');
        }
        const idToken = await currentUser.getIdToken(true);
        const context = await api.createSession({
          idToken,
          signupRole: options?.signupRole,
          fullName: options?.fullName,
        });
        setSession(context);
        return context;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to establish session';
        setError(msg);
        throw err;
      } finally {
        signingInRef.current = false;
      }
    },
    [api]
  );

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    signingInRef.current = true;
    try {
      const credential = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await credential.user.getIdToken();
      const context = await api.createSession({ idToken });
      setSession(context);
      return context;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed';
      setError(msg);
      throw err;
    } finally {
      signingInRef.current = false;
    }
  }, [api]);

  const loginWithPassword = useCallback(
    async (loginId: string, password: string) => {
      setError(null);
      try {
        const context = await api.loginWithPassword({ loginId, password });
        setSession(context);
        return context;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sign-in failed';
        setError(msg);
        throw err;
      }
    },
    [api]
  );

  const changePassword = useCallback(
    async (currentPassword: string | undefined, newPassword: string) => {
      setError(null);
      try {
        const context = await api.changePassword({ currentPassword, newPassword });
        setSession(context);
        return context;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update password';
        setError(msg);
        throw err;
      }
    },
    [api]
  );

  const signOut = useCallback(async () => {
    setError(null);
    try {
      await api.logout();
    } catch {
      // Proceed with local sign out even if network request fails
    }
    if (auth.currentUser) {
      await firebaseSignOut(auth);
    }
    setSession(null);
  }, [api]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      loading,
      error,
      api,
      signInWithGoogle,
      loginWithPassword,
      changePassword,
      completeFirebaseSignIn,
      refreshSession,
      signOut,
    }),
    [
      session,
      loading,
      error,
      api,
      signInWithGoogle,
      loginWithPassword,
      changePassword,
      completeFirebaseSignIn,
      refreshSession,
      signOut,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
