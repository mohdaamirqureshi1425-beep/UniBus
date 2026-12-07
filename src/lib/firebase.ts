import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut as firebaseSignOut,
  type ConfirmationResult,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const resolvedConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || firebaseConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || firebaseConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || firebaseConfig.projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || firebaseConfig.storageBucket,
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseConfig.messagingSenderId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || firebaseConfig.appId,
};

const app = getApps().length ? getApps()[0] : initializeApp(resolvedConfig);

export const auth = getAuth(app);
auth.useDeviceLanguage();

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export function createPhoneRecaptcha(
  containerOrId: string | HTMLElement,
  size: 'invisible' | 'normal' = 'invisible'
): RecaptchaVerifier {
  return new RecaptchaVerifier(auth, containerOrId, { size });
}

export async function requestBrowserFcmToken(): Promise<{
  token: string | null;
  reason?: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { token: null, reason: 'Browser notifications are not supported here.' };
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
  if (permission !== 'granted') {
    return { token: null, reason: 'Notification permission was not granted.' };
  }

  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
  if (!vapidKey) {
    return {
      token: null,
      reason: 'VITE_FIREBASE_VAPID_KEY is not configured; browser push token cannot be minted yet.',
    };
  }

  const { isSupported, getMessaging, getToken } = await import('firebase/messaging');
  const supported = await isSupported();
  if (!supported) {
    return { token: null, reason: 'Firebase Cloud Messaging is not supported in this browser.' };
  }

  const messaging = getMessaging(app);
  const token = await getToken(messaging, { vapidKey });
  if (!token) {
    return { token: null, reason: 'No FCM registration token was returned by the browser.' };
  }
  return { token };
}

export {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  firebaseSignOut,
  type ConfirmationResult,
};
