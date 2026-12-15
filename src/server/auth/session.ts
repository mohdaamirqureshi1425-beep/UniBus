import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { colleges, roles, userRoles, users } from '../../db/schema.ts';
import { adminAuth } from '../../lib/firebase-admin.ts';
import { normalizeEmail, normalizePhoneE164 } from '../../lib/phone.ts';
import { AppError } from '../errors.ts';
import { ensureBaselineSeed } from '../seed.ts';

declare global {
  var _hyduniSessionSecret: string | undefined;
}

export const SESSION_COOKIE_NAME = 'hyduni_session';
const TOKEN_PREFIX = 'hyduni.v1.';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export type RoleCodeValue = 'ADMIN' | 'DRIVER' | 'STUDENT' | 'PARENT';
export type UserStatusValue = 'PENDING' | 'APPROVED' | 'SUSPENDED';
export type SignupRoleValue = 'STUDENT' | 'DRIVER' | 'PARENT';

export interface AuthenticatedRole {
  roleCode: RoleCodeValue;
  collegeId: string;
  collegeCode: string;
  collegeName: string;
}

export interface AuthenticatedUser {
  id: string;
  firebaseUid: string | null;
  phoneE164: string | null;
  email: string | null;
  fullName: string;
  role: RoleCodeValue;
  status: UserStatusValue;
  mustResetPassword: boolean;
  preferredLocale: 'en' | 'te' | 'hi';
  authMethod: 'session_cookie' | 'firebase_bearer';
  roles: AuthenticatedRole[];
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

interface SessionTokenPayload {
  sub: string;
  uid: string;
  iat: number;
  exp: number;
}

function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (!global._hyduniSessionSecret) {
    if (process.env.NODE_ENV === 'production') {
      console.error(
        'WARNING: SESSION_SECRET is missing or shorter than 16 characters in production. Using an ephemeral in-memory secret; sessions will reset on restart.'
      );
    }
    global._hyduniSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return global._hyduniSessionSecret;
}

export function signSessionCookieToken(userId: string, firebaseUid?: string | null): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionTokenPayload = {
    sub: userId,
    uid: firebaseUid || userId,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${TOKEN_PREFIX}${encodedPayload}.${signature}`;
}

export function verifySessionCookieToken(token: string): SessionTokenPayload | null {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const rest = token.slice(TOKEN_PREFIX.length);
  const dotIndex = rest.indexOf('.');
  if (dotIndex <= 0) return null;

  const encodedPayload = rest.slice(0, dotIndex);
  const providedSig = rest.slice(dotIndex + 1);
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as SessionTokenPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed.sub || !parsed.uid || typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function shouldUseCrossSiteCookie(): boolean {
  const appUrl = process.env.APP_URL?.trim() || '';
  return process.env.NODE_ENV === 'production' || appUrl.startsWith('https://');
}

export function setSessionCookie(res: Response, token: string): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    `Max-Age=${SESSION_TTL_SECONDS}`,
    'Path=/',
    'HttpOnly',
    ...(shouldUseCrossSiteCookie()
      ? ['Secure', 'SameSite=None', 'Partitioned']
      : ['SameSite=Lax']),
  ];
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'Path=/',
    'HttpOnly',
    ...(shouldUseCrossSiteCookie()
      ? ['Secure', 'SameSite=None', 'Partitioned']
      : ['SameSite=Lax']),
  ];
  res.append('Set-Cookie', parts.join('; '));
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(rawVal);
    } catch {
      result[name] = rawVal;
    }
  }
  return result;
}

function passesCsrfCheck(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const origin = req.headers.origin;
  const hostHeader =
    (typeof req.headers['x-forwarded-host'] === 'string' &&
      req.headers['x-forwarded-host'].split(',')[0].trim()) ||
    req.headers.host;

  if (origin) {
    if (!hostHeader) return false;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return originHost === hostHeader.toLowerCase();
    } catch {
      return false;
    }
  }

  const xRequestedWith = req.headers['x-requested-with'];
  if (typeof xRequestedWith === 'string' && xRequestedWith.toLowerCase() === 'xmlhttprequest') {
    return true;
  }

  return false;
}

async function loadUserRoles(userId: string): Promise<AuthenticatedRole[]> {
  try {
    const rows = await db
      .select({
        roleCode: roles.code,
        collegeId: colleges.id,
        collegeCode: colleges.code,
        collegeName: colleges.name,
      })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .innerJoin(colleges, eq(userRoles.collegeId, colleges.id))
      .where(eq(userRoles.userId, userId));

    return rows.map((row) => ({
      roleCode: row.roleCode,
      collegeId: row.collegeId,
      collegeCode: row.collegeCode,
      collegeName: row.collegeName,
    }));
  } catch (error) {
    console.error('Failed to load user roles:', error);
    throw new AppError(500, 'DB_ERROR', 'Failed to load user access permissions.', { cause: error });
  }
}

export async function syncFirebaseAuthenticatedUser(params: {
  uid: string;
  phoneNumber?: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  signupRole?: SignupRoleValue;
  fullName?: string;
}): Promise<{ userId: string }> {
  await ensureBaselineSeed();

  const normalizedPhone = params.phoneNumber ? normalizePhoneE164(params.phoneNumber) : null;
  const normalizedEmail = params.email ? normalizeEmail(params.email) : null;

  if (!normalizedPhone && !normalizedEmail) {
    throw new AppError(
      400,
      'MISSING_IDENTITY',
      'Firebase token must include a verified phone number or email address.'
    );
  }

  const requestedRole: SignupRoleValue =
    params.signupRole === 'DRIVER' || params.signupRole === 'PARENT' ? params.signupRole : 'STUDENT';

  const displayName =
    params.fullName?.trim() ||
    params.name?.trim() ||
    (normalizedPhone ? `User ${normalizedPhone.slice(-4)}` : normalizedEmail!.split('@')[0]);

  const configuredAdminEmail = (process.env.INITIAL_ADMIN_EMAIL || '')
    .trim()
    .toLowerCase();
  const configuredAdminPhone = process.env.INITIAL_ADMIN_PHONE
    ? normalizePhoneE164(process.env.INITIAL_ADMIN_PHONE)
    : null;

  const matchesAdminEmail =
    Boolean(configuredAdminEmail) &&
    Boolean(params.emailVerified) &&
    Boolean(normalizedEmail) &&
    normalizedEmail === configuredAdminEmail;
  const matchesAdminPhone =
    Boolean(configuredAdminPhone) &&
    Boolean(normalizedPhone) &&
    normalizedPhone === configuredAdminPhone;

  try {
    let existingUser = (
      await db.select().from(users).where(eq(users.firebaseUid, params.uid)).limit(1)
    )[0];

    if (!existingUser && normalizedPhone) {
      existingUser = (
        await db.select().from(users).where(eq(users.phoneE164, normalizedPhone)).limit(1)
      )[0];
    }

    if (!existingUser && normalizedEmail && params.emailVerified) {
      existingUser = (
        await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1)
      )[0];
    }

    const adminCount = await countAdminUsers();
    const shouldBootstrapAdmin = (matchesAdminEmail || matchesAdminPhone) && adminCount === 0;

    let userId: string;

    if (existingUser) {
      if (!existingUser.isActive || existingUser.status === 'SUSPENDED') {
        throw new AppError(
          403,
          'ACCOUNT_SUSPENDED',
          'Your account has been suspended. Contact your college transport administrator.'
        );
      }

      userId = existingUser.id;
      const nextFullName =
        params.fullName?.trim() ||
        (existingUser.fullName.startsWith('User ') && params.name?.trim()
          ? params.name.trim()
          : existingUser.fullName);

      await db
        .update(users)
        .set({
          firebaseUid: params.uid,
          phoneE164: normalizedPhone ?? existingUser.phoneE164,
          email: normalizedEmail ?? existingUser.email,
          fullName: nextFullName,
          ...(shouldBootstrapAdmin ? { role: 'ADMIN', status: 'APPROVED' } : {}),
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
    } else {
      const initialRole: RoleCodeValue = shouldBootstrapAdmin ? 'ADMIN' : requestedRole;
      const initialStatus: UserStatusValue = shouldBootstrapAdmin ? 'APPROVED' : 'PENDING';

      const [inserted] = await db
        .insert(users)
        .values({
          firebaseUid: params.uid,
          phoneE164: normalizedPhone,
          email: normalizedEmail,
          fullName: displayName,
          role: initialRole,
          status: initialStatus,
          lastLoginAt: new Date(),
        })
        .returning({ id: users.id });

      userId = inserted.id;
    }

    if (shouldBootstrapAdmin) {
      const [adminRole] = await db
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.code, 'ADMIN'))
        .limit(1);
      const [defaultCollege] = await db
        .select({ id: colleges.id })
        .from(colleges)
        .limit(1);

      if (adminRole && defaultCollege) {
        await db
          .insert(userRoles)
          .values({
            userId,
            roleId: adminRole.id,
            collegeId: defaultCollege.id,
          })
          .onConflictDoNothing();
      }
    }

    return { userId };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Failed to sync Firebase user:', error);
    throw new AppError(500, 'DB_ERROR', 'Failed to synchronize authenticated account.', {
      cause: error,
    });
  }
}

function hasRequiredRoleAccess(
  authUser: AuthenticatedUser,
  allowedRoles: RoleCodeValue[],
  requestedCollegeId?: string
): { allowed: boolean; reason?: string } {
  const matchingCollegeRoles = authUser.roles.filter((r) => allowedRoles.includes(r.roleCode));

  if (matchingCollegeRoles.length > 0) {
    if (requestedCollegeId) {
      const hasCollegeScope = matchingCollegeRoles.some((r) => r.collegeId === requestedCollegeId);
      if (!hasCollegeScope) {
        return { allowed: false, reason: 'Forbidden: You do not have access to this college tenant' };
      }
    }
    return { allowed: true };
  }

  if (authUser.status === 'APPROVED' && allowedRoles.includes(authUser.role)) {
    if (requestedCollegeId) {
      return { allowed: false, reason: 'Forbidden: You do not have access to this college tenant' };
    }
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: `Forbidden: Requires approved [${allowedRoles.join(', ')}] role`,
  };
}

export function requireAuth(requiredRole?: RoleCodeValue | RoleCodeValue[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim() || '';

    if (!bearerToken && !cookieToken) {
      return res.status(401).json({ error: 'Unauthorized: Authentication required' });
    }

    // Protect cookie-authenticated state-changing endpoints against CSRF
    if (!bearerToken && cookieToken && !passesCsrfCheck(req)) {
      return res.status(403).json({ error: 'Forbidden: Invalid request origin or missing CSRF header' });
    }

    try {
      let userId: string | null = null;
      let authMethod: 'session_cookie' | 'firebase_bearer' = 'session_cookie';

      if (bearerToken) {
        if (bearerToken.startsWith(TOKEN_PREFIX)) {
          return res.status(401).json({ error: 'Unauthorized: Bearer token must be a Firebase ID token' });
        }
        const decoded = await adminAuth.verifyIdToken(bearerToken);
        const synced = await syncFirebaseAuthenticatedUser({
          uid: decoded.uid,
          phoneNumber: decoded.phone_number,
          email: decoded.email,
          emailVerified: decoded.email_verified,
          name: decoded.name,
        });
        userId = synced.userId;
        authMethod = 'firebase_bearer';
      } else if (cookieToken) {
        const payload = verifySessionCookieToken(cookieToken);
        if (!payload) {
          clearSessionCookie(res);
          return res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
        }
        userId = payload.sub;
        authMethod = 'session_cookie';
      }

      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized: Unable to resolve account' });
      }

      const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!user || !user.isActive) {
        return res.status(401).json({ error: 'Unauthorized: Account disabled or not found' });
      }

      if (user.status === 'SUSPENDED') {
        return res.status(403).json({ error: 'Forbidden: Account has been suspended' });
      }

      const userRoleList = await loadUserRoles(user.id);

      const authUser: AuthenticatedUser = {
        id: user.id,
        firebaseUid: user.firebaseUid,
        phoneE164: user.phoneE164,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        status: user.status,
        mustResetPassword: user.mustResetPassword,
        preferredLocale: user.preferredLocale,
        authMethod,
        roles: userRoleList,
      };

      req.authUser = authUser;

      const passwordResetExemptPaths = new Set(['/auth/me', '/auth/logout', '/auth/change-password']);
      if (authUser.mustResetPassword && !passwordResetExemptPaths.has(req.path)) {
        return res.status(403).json({
          error: 'Password reset required before accessing UniBus.',
          code: 'PASSWORD_RESET_REQUIRED',
        });
      }

      if (requiredRole) {
        const allowedRoles = Array.isArray(requiredRole) ? requiredRole : [requiredRole];
        const requestedCollegeId =
          (req.params.collegeId as string | undefined) ||
          (req.query.collegeId as string | undefined) ||
          (req.body?.collegeId as string | undefined);

        const check = hasRequiredRoleAccess(authUser, allowedRoles, requestedCollegeId);
        if (!check.allowed) {
          return res.status(403).json({ error: check.reason || 'Forbidden' });
        }
      }

      return next();
    } catch (error) {
      if (error instanceof AppError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code });
      }
      console.error('Authentication error:', error);
      return res.status(401).json({ error: 'Unauthorized: Invalid authentication credentials' });
    }
  };
}

export function requireRole(allowedRoles: RoleCodeValue[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const authUser = req.authUser;
    if (!authUser) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const requestedCollegeId =
      (req.params.collegeId as string | undefined) ||
      (req.query.collegeId as string | undefined) ||
      (req.body?.collegeId as string | undefined);

    const check = hasRequiredRoleAccess(authUser, allowedRoles, requestedCollegeId);
    if (!check.allowed) {
      return res.status(403).json({ error: check.reason || 'Forbidden' });
    }

    return next();
  };
}

export async function countAdminUsers(): Promise<number> {
  try {
    const result = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(and(eq(roles.code, 'ADMIN')));
    return result[0]?.count ?? 0;
  } catch (error) {
    console.error('Failed to count admin users:', error);
    throw new AppError(500, 'DB_ERROR', 'Failed to verify admin setup state.', { cause: error });
  }
}
