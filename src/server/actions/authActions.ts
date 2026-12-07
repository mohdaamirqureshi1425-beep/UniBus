import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  colleges,
  driverProfiles,
  parentLinks,
  roles,
  routes,
  stops,
  studentProfiles,
  userRoles,
  users,
} from '../../db/schema.ts';
import { adminAuth } from '../../lib/firebase-admin.ts';
import {
  type AuthenticatedUser,
  type SignupRoleValue,
  countAdminUsers,
  signSessionCookieToken,
  syncFirebaseAuthenticatedUser,
} from '../auth/session.ts';
import { AppError } from '../errors.ts';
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
