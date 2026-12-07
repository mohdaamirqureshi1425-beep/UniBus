export const APP_TIMEZONE = 'Asia/Kolkata' as const;
export const DEFAULT_LOCALE = 'en' as const;
export const SUPPORTED_LOCALES = ['en'] as const;
export const PLANNED_LOCALES = ['en', 'te', 'hi'] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type PlannedLocale = (typeof PLANNED_LOCALES)[number];

export interface ClientEnvConfig {
  timezone: typeof APP_TIMEZONE;
  defaultLocale: SupportedLocale;
  googleMapsApiKey: string;
  firebaseVapidKey: string;
  hasGoogleMapsKey: boolean;
  hasFcmVapidKey: boolean;
}

export function getClientEnvConfig(): ClientEnvConfig {
  const googleMapsApiKey =
    (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
  const firebaseVapidKey =
    (import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined)?.trim() || '';

  return {
    timezone: APP_TIMEZONE,
    defaultLocale: DEFAULT_LOCALE,
    googleMapsApiKey,
    firebaseVapidKey,
    hasGoogleMapsKey: Boolean(googleMapsApiKey),
    hasFcmVapidKey: Boolean(firebaseVapidKey),
  };
}
