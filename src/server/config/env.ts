import { HYD_TIMEZONE } from '../../domain/invariants.ts';

export interface ServerEnvSummary {
  nodeEnv: string;
  port: number;
  appUrl: string | null;
  timezone: string;
  databaseConfigured: boolean;
  sessionSecretConfigured: boolean;
  firebaseAdminConfigured: boolean;
  fcmPushReady: boolean;
  initialAdminConfigured: boolean;
}

export function getServerEnvConfig(): ServerEnvSummary {
  const hasSqlCreds =
    Boolean(process.env.DATABASE_URL?.trim()) ||
    Boolean(
      process.env.SQL_HOST?.trim() &&
        process.env.SQL_DB_NAME?.trim() &&
        process.env.SQL_USER?.trim() &&
        process.env.SQL_PASSWORD !== undefined
    );

  const hasFirebaseAdmin = Boolean(
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL?.trim() &&
      process.env.FIREBASE_ADMIN_PRIVATE_KEY?.trim()
  );

  const hasAdc = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim());
  const rawPort = Number(process.env.PORT);
  const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 3000;
  const sessionSecret = process.env.SESSION_SECRET?.trim() || '';

  return {
    nodeEnv: process.env.NODE_ENV?.trim() || 'development',
    port,
    appUrl: process.env.APP_URL?.trim() || null,
    timezone: HYD_TIMEZONE,
    databaseConfigured: hasSqlCreds,
    sessionSecretConfigured: sessionSecret.length >= 16,
    firebaseAdminConfigured: hasFirebaseAdmin || hasAdc,
    fcmPushReady: hasFirebaseAdmin || hasAdc,
    initialAdminConfigured: Boolean(
      process.env.INITIAL_ADMIN_EMAIL?.trim() || process.env.INITIAL_ADMIN_PHONE?.trim()
    ),
  };
}
