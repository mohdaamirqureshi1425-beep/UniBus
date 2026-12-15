import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  colleges,
  driverProfiles,
  parentLinks,
  passwordResetTokens,
  roles,
  routes,
  stops,
  studentProfiles,
  userRoles,
  users,
} from '../../db/schema.ts';
import { adminAuth } from '../../lib/firebase-admin.ts';
import { maskContactTarget, normalizeEmail } from '../../lib/phone.ts';
import {
  generateVerificationCode,
  hashPassword,
  hashVerificationCode,
  verifyPassword,
  verifyVerificationCode,
} from '../auth/password.ts';
import {
  type AuthenticatedUser,
  type SignupRoleValue,
  countAdminUsers,
  signSessionCookieToken,
  syncFirebaseAuthenticatedUser,
} from '../auth/session.ts';
import { AppError } from '../errors.ts';
import { sendPasswordResetCodeEmail } from '../notifications/emailService.ts';
import { ensureBaselineSeed } from '../seed.ts';

export async function createSessionFromIdTokenAction(input: {
  idToken: string;
  signupRole?: SignupRoleValue;
  fullName?: string;
}) {
  const token = input.idToken?.trim();
  if (!token) {
    throw new AppError(400, 'MISSING_ID_TOKEN', 'Firebase ID token is required.');
  }

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch {
    throw new AppError(401, 'INVALID_FIREBASE_TOKEN', 'Invalid or expired Firebase authentication token.');
  }

  const { userId } = await syncFirebaseAuthenticatedUser({
    uid: decoded.uid,
    phoneNumber: decoded.phone_number,
    email: decoded.email,
    emailVerified: decoded.email_verified,
    name: decoded.name,
    signupRole: input.signupRole,
    fullName: input.fullName,
  });

  const context = await getSessionContextAction(userId);
  const sessionToken = signSessionCookieToken(userId, decoded.uid);

  return {
    sessionToken,
    context,
  };
}

export async function getSessionContextAction(userId: string) {
  await ensureBaselineSeed();

  try {
    const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!userRow) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Account not found.');
    }

    const userRoleRows = await db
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

    const [studentProfile] = await db
      .select({
        id: studentProfiles.id,
        collegeId: studentProfiles.collegeId,
        rollNumber: studentProfiles.rollNumber,
        department: studentProfiles.department,
        academicYear: studentProfiles.academicYear,
        assignedRouteId: studentProfiles.assignedRouteId,
        assignedStopId: studentProfiles.assignedStopId,
        passStatus: studentProfiles.passStatus,
        passValidUntil: studentProfiles.passValidUntil,
        feesPaid: studentProfiles.feesPaid,
        approvalStatus: studentProfiles.approvalStatus,
        reviewNotes: studentProfiles.reviewNotes,
        routeCode: routes.code,
        routeName: routes.name,
        stopCode: stops.code,
        stopName: stops.name,
      })
      .from(studentProfiles)
      .leftJoin(routes, eq(studentProfiles.assignedRouteId, routes.id))
      .leftJoin(stops, eq(studentProfiles.assignedStopId, stops.id))
      .where(eq(studentProfiles.userId, userId))
      .limit(1);

    const [driverProfile] = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, userId))
      .limit(1);

    const myParentLinks = await db
      .select({
        id: parentLinks.id,
        relationship: parentLinks.relationship,
        verificationStatus: parentLinks.verificationStatus,
        reviewNotes: parentLinks.reviewNotes,
        studentId: studentProfiles.id,
        studentRollNumber: studentProfiles.rollNumber,
        studentName: users.fullName,
      })
      .from(parentLinks)
      .innerJoin(studentProfiles, eq(parentLinks.studentId, studentProfiles.id))
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .where(eq(parentLinks.parentUserId, userId));

    const activeColleges = await db
      .select({
        id: colleges.id,
        code: colleges.code,
        name: colleges.name,
        timezone: colleges.timezone,
      })
      .from(colleges)
      .where(eq(colleges.isActive, true));

    const adminCount = await countAdminUsers();

    return {
      user: {
        id: userRow.id,
        firebaseUid: userRow.firebaseUid,
        phoneE164: userRow.phoneE164,
        email: userRow.email,
        fullName: userRow.fullName,
        role: userRow.role,
        status: userRow.status,
        mustResetPassword: userRow.mustResetPassword,
        preferredLocale: userRow.preferredLocale,
      },
      roles: userRoleRows,
      studentProfile: studentProfile ?? null,
      driverProfile: driverProfile ?? null,
      parentLinks: myParentLinks,
      colleges: activeColleges,
      canClaimInitialAdmin: adminCount === 0,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Session context error:', error);
    throw new AppError(500, 'SESSION_LOAD_FAILED', 'Failed to load user session.', { cause: error });
  }
}

export async function claimInitialAdminAction(authUser: AuthenticatedUser, collegeId?: string) {
  await ensureBaselineSeed();

  try {
    await db.transaction(async (tx) => {
      const existingAdmins = await tx
        .select({ id: userRoles.id })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(eq(roles.code, 'ADMIN'))
        .limit(1);

      if (existingAdmins.length > 0) {
        throw new AppError(
          409,
          'ADMIN_ALREADY_CLAIMED',
          'A Transport Admin has already been configured for this workspace.'
        );
      }

      const [adminRole] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.code, 'ADMIN'))
        .limit(1);

      if (!adminRole) {
        throw new AppError(500, 'ROLE_MISSING', 'ADMIN role definition not found.');
      }

      let targetCollegeId = collegeId;
      if (!targetCollegeId) {
        const [defaultCollege] = await tx
          .select({ id: colleges.id })
          .from(colleges)
          .where(eq(colleges.isActive, true))
          .limit(1);
        if (!defaultCollege) {
          throw new AppError(404, 'COLLEGE_MISSING', 'No active college configured.');
        }
        targetCollegeId = defaultCollege.id;
      }

      await tx
        .insert(userRoles)
        .values({
          userId: authUser.id,
          roleId: adminRole.id,
          collegeId: targetCollegeId,
        })
        .onConflictDoNothing();

      await tx
        .update(users)
        .set({
          role: 'ADMIN',
          status: 'APPROVED',
          updatedAt: new Date(),
        })
        .where(eq(users.id, authUser.id));
    });

    return await getSessionContextAction(authUser.id);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Claim initial admin failed:', error);
    throw new AppError(500, 'ADMIN_CLAIM_FAILED', 'Failed to claim initial Transport Admin role.', {
      cause: error,
    });
  }
}

export async function registerStudentAction(input: {
  name: string;
  enrolmentNo: string;
  program: string;
  year: number;
  email: string;
  collegeId?: string;
}) {
  await ensureBaselineSeed();

  const fullName = input.name?.trim();
  const enrolmentNo = input.enrolmentNo?.trim().toUpperCase();
  const program = input.program?.trim();
  const email = normalizeEmail(input.email);
  const year = Number(input.year);

  if (!fullName || !enrolmentNo || !program || !email || !Number.isInteger(year) || year < 1 || year > 8) {
    throw new AppError(
      400,
      'INVALID_INPUT',
      'Name, Enrolment No., Program, valid Year (1-8), and Email ID are required.'
    );
  }

  let targetCollegeId = input.collegeId?.trim();
  if (!targetCollegeId) {
    const [defaultCollege] = await db
      .select({ id: colleges.id })
      .from(colleges)
      .where(eq(colleges.isActive, true))
      .limit(1);
    if (!defaultCollege) {
      throw new AppError(404, 'COLLEGE_MISSING', 'No active college configured.');
    }
    targetCollegeId = defaultCollege.id;
  }

  const [existingEmailUser] = await db
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existingEmailUser) {
    throw new AppError(
      409,
      'EMAIL_EXISTS',
      existingEmailUser.status === 'PENDING'
        ? 'An account with this Email ID is already registered and pending Admin approval.'
        : 'An account with this Email ID already exists. Sign in with your Enrolment No. and password.'
    );
  }

  const [existingStudent] = await db
    .select({ id: studentProfiles.id, approvalStatus: studentProfiles.approvalStatus })
    .from(studentProfiles)
    .where(and(eq(studentProfiles.collegeId, targetCollegeId), eq(studentProfiles.rollNumber, enrolmentNo)))
    .limit(1);

  if (existingStudent) {
    throw new AppError(
      409,
      'ENROLMENT_EXISTS',
      existingStudent.approvalStatus === 'PENDING'
        ? 'This Enrolment No. is already registered and awaiting Admin fee verification.'
        : 'This Enrolment No. is already registered. Please sign in with your password.'
    );
  }

  try {
    await db.transaction(async (tx) => {
      const [insertedUser] = await tx
        .insert(users)
        .values({
          fullName,
          email,
          role: 'STUDENT',
          status: 'PENDING',
          mustResetPassword: false,
        })
        .returning({ id: users.id });

      await tx.insert(studentProfiles).values({
        userId: insertedUser.id,
        collegeId: targetCollegeId!,
        rollNumber: enrolmentNo,
        department: program,
        academicYear: year,
        passStatus: 'SUSPENDED',
        approvalStatus: 'PENDING',
        feesPaid: false,
      });
    });

    return {
      ok: true,
      enrolmentNo,
      email,
      message:
        'Registration submitted! Your ID will be activated once the Admin verifies fee payment and approves your account. Your temporary password will be sent to your email.',
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Student registration error:', error);
    throw new AppError(500, 'REGISTRATION_FAILED', 'Failed to register student account.', {
      cause: error,
    });
  }
}

async function resolveUserByLoginId(loginId: string) {
  const clean = loginId.trim();
  if (!clean) return null;

  const upperCode = clean.toUpperCase();
  const [studentMatch] = await db
    .select({
      user: users,
      studentProfile: studentProfiles,
    })
    .from(studentProfiles)
    .innerJoin(users, eq(studentProfiles.userId, users.id))
    .where(eq(studentProfiles.rollNumber, upperCode))
    .limit(1);

  if (studentMatch) {
    return {
      user: studentMatch.user,
      studentProfile: studentMatch.studentProfile,
    };
  }

  const normalizedEmail = normalizeEmail(clean);
  if (normalizedEmail) {
    const [emailUser] = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
    if (emailUser) {
      const [profile] = await db
        .select()
        .from(studentProfiles)
        .where(eq(studentProfiles.userId, emailUser.id))
        .limit(1);
      return {
        user: emailUser,
        studentProfile: profile ?? null,
      };
    }
  }

  return null;
}

export async function loginWithPasswordAction(input: { loginId: string; password: string }) {
  await ensureBaselineSeed();

  const loginId = input.loginId?.trim();
  const password = input.password;

  if (!loginId || !password) {
    throw new AppError(400, 'INVALID_CREDENTIALS', 'Enrolment No. (or Email) and password are required.');
  }

  const match = await resolveUserByLoginId(loginId);
  if (!match) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid Enrolment No. / Email or password.');
  }

  const { user, studentProfile } = match;

  if (!user.isActive || user.status === 'SUSPENDED') {
    throw new AppError(
      403,
      'ACCOUNT_SUSPENDED',
      'Your account has been suspended. Contact your college transport administrator.'
    );
  }

  if (studentProfile?.approvalStatus === 'REJECTED') {
    throw new AppError(
      403,
      'REGISTRATION_REJECTED',
      'Your student registration was rejected. Contact your college Transport Admin.'
    );
  }

  if (user.status === 'PENDING' || (studentProfile && studentProfile.approvalStatus !== 'APPROVED')) {
    throw new AppError(
      403,
      'PENDING_APPROVAL',
      'Your registration is pending Admin fee verification and approval. Check your email once approved.'
    );
  }

  if (!user.passwordHash || !verifyPassword(password, user.passwordHash)) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid Enrolment No. / Email or password.');
  }

  await db
    .update(users)
    .set({ lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, user.id));

  const context = await getSessionContextAction(user.id);
  const sessionToken = signSessionCookieToken(user.id, user.firebaseUid);

  return {
    sessionToken,
    context,
  };
}

export async function changePasswordAction(
  userId: string,
  input: { currentPassword?: string; newPassword: string }
) {
  const newPassword = input.newPassword ?? '';
  if (newPassword.length < 8) {
    throw new AppError(400, 'WEAK_PASSWORD', 'New password must be at least 8 characters long.');
  }

  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!userRow) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Account not found.');
  }

  if (!userRow.mustResetPassword) {
    if (!input.currentPassword || !verifyPassword(input.currentPassword, userRow.passwordHash)) {
      throw new AppError(401, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect.');
    }
  } else if (input.currentPassword && userRow.passwordHash) {
    if (!verifyPassword(input.currentPassword, userRow.passwordHash)) {
      throw new AppError(401, 'INVALID_CURRENT_PASSWORD', 'Temporary password is incorrect.');
    }
  }

  await db
    .update(users)
    .set({
      passwordHash: hashPassword(newPassword),
      mustResetPassword: false,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));

  return await getSessionContextAction(userId);
}

export async function forgotPasswordRequestAction(input: { loginId: string }) {
  await ensureBaselineSeed();
  const loginId = input.loginId?.trim();
  if (!loginId) {
    throw new AppError(400, 'INVALID_INPUT', 'Enter your Enrolment No. or registered Email ID.');
  }

  const match = await resolveUserByLoginId(loginId);
  if (!match || !match.user.email) {
    throw new AppError(
      404,
      'ACCOUNT_NOT_FOUND',
      'No approved account with a registered email address was found for that ID.'
    );
  }

  const { user, studentProfile } = match;
  const userEmail = user.email;
  if (!userEmail) {
    throw new AppError(
      404,
      'ACCOUNT_NOT_FOUND',
      'No approved account with a registered email address was found for that ID.'
    );
  }
  if (!user.isActive || user.status === 'SUSPENDED') {
    throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Account is suspended.');
  }
  if (user.status !== 'APPROVED') {
    throw new AppError(
      400,
      'ACCOUNT_NOT_APPROVED',
      'Your account is still pending Admin approval. Wait for your approval email first.'
    );
  }

  const code = generateVerificationCode();
  const { hash, salt } = hashVerificationCode(code);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  await db.insert(passwordResetTokens).values({
    userId: user.id,
    codeHash: hash,
    salt,
    expiresAt,
  });

  const emailDelivery = await sendPasswordResetCodeEmail({
    to: userEmail,
    fullName: user.fullName,
    enrolmentNo: studentProfile?.rollNumber ?? null,
    code,
  });

  return {
    ok: true,
    maskedEmail: maskContactTarget('EMAIL', userEmail),
    emailDelivery,
    ...(process.env.NODE_ENV !== 'production' && !emailDelivery.sent ? { devPreviewCode: code } : {}),
  };
}

export async function forgotPasswordResetAction(input: {
  loginId: string;
  code: string;
  newPassword: string;
}) {
  const loginId = input.loginId?.trim();
  const code = input.code?.trim();
  const newPassword = input.newPassword ?? '';

  if (!loginId || !/^\d{6}$/.test(code || '')) {
    throw new AppError(400, 'INVALID_INPUT', 'Enrolment No. / Email and 6-digit verification code are required.');
  }
  if (newPassword.length < 8) {
    throw new AppError(400, 'WEAK_PASSWORD', 'New password must be at least 8 characters long.');
  }

  const match = await resolveUserByLoginId(loginId);
  if (!match) {
    throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'Account not found.');
  }

  const [tokenRow] = await db
    .select()
    .from(passwordResetTokens)
    .where(and(eq(passwordResetTokens.userId, match.user.id), isNull(passwordResetTokens.consumedAt)))
    .orderBy(desc(passwordResetTokens.createdAt))
    .limit(1);

  if (!tokenRow) {
    throw new AppError(400, 'RESET_CODE_MISSING', 'No active password reset code found. Request a new code.');
  }

  if (tokenRow.expiresAt.getTime() <= Date.now()) {
    throw new AppError(400, 'RESET_CODE_EXPIRED', 'This verification code has expired. Request a new code.');
  }

  if (tokenRow.attempts >= tokenRow.maxAttempts) {
    throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many failed attempts. Request a new verification code.');
  }

  const valid = verifyVerificationCode(code, tokenRow.salt, tokenRow.codeHash);
  if (!valid) {
    await db
      .update(passwordResetTokens)
      .set({ attempts: tokenRow.attempts + 1 })
      .where(eq(passwordResetTokens.id, tokenRow.id));
    throw new AppError(400, 'INVALID_RESET_CODE', 'Incorrect 6-digit verification code.');
  }

  await db.transaction(async (tx) => {
    await tx
      .update(passwordResetTokens)
      .set({ consumedAt: new Date() })
      .where(eq(passwordResetTokens.id, tokenRow.id));

    await tx
      .update(users)
      .set({
        passwordHash: hashPassword(newPassword),
        mustResetPassword: false,
        updatedAt: new Date(),
      })
      .where(eq(users.id, match.user.id));
  });

  return {
    ok: true,
    message: 'Password has been reset successfully. You can now sign in with your new password.',
  };
}
