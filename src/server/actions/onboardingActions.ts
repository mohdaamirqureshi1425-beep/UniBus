import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  colleges,
  driverProfiles,
  parentLinks,
  routes,
  routeStops,
  stops,
  studentProfiles,
  users,
} from '../../db/schema.ts';
import { toIstDateString } from '../../domain/invariants.ts';
import { normalizePhoneE164 } from '../../lib/phone.ts';
import { AppError } from '../errors.ts';
import { getSessionContextAction } from './authActions.ts';

export async function getCollegeCatalogAction(collegeId: string) {
  try {
    const [college] = await db
      .select()
      .from(colleges)
      .where(and(eq(colleges.id, collegeId), eq(colleges.isActive, true)))
      .limit(1);

    if (!college) {
      throw new AppError(404, 'COLLEGE_NOT_FOUND', 'College not found.');
    }

    const collegeRoutes = await db
      .select({
        id: routes.id,
        code: routes.code,
        name: routes.name,
        direction: routes.direction,
      })
      .from(routes)
      .where(and(eq(routes.collegeId, collegeId), eq(routes.isActive, true)))
      .orderBy(asc(routes.code));

    const collegeStops = await db
      .select({
        id: stops.id,
        code: stops.code,
        name: stops.name,
        landmark: stops.landmark,
      })
      .from(stops)
      .where(and(eq(stops.collegeId, collegeId), eq(stops.isActive, true)))
      .orderBy(asc(stops.name));

    const mappings = await db
      .select({
        routeId: routeStops.routeId,
        stopId: routeStops.stopId,
        stopOrder: routeStops.stopOrder,
        offsetMinutesFromStart: routeStops.offsetMinutesFromStart,
      })
      .from(routeStops)
      .innerJoin(routes, eq(routeStops.routeId, routes.id))
      .where(eq(routes.collegeId, collegeId))
      .orderBy(asc(routeStops.stopOrder));

    return {
      college: {
        id: college.id,
        code: college.code,
        name: college.name,
        timezone: college.timezone,
      },
      routes: collegeRoutes,
      stops: collegeStops,
      routeStops: mappings,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Catalog fetch error:', error);
    throw new AppError(500, 'CATALOG_FAILED', 'Failed to fetch college routes and stops.', {
      cause: error,
    });
  }
}

export async function applyStudentOnboardingAction(
  userId: string,
  input: {
    collegeId: string;
    fullName: string;
    rollNumber: string;
    department?: string;
    academicYear?: number;
    assignedRouteId?: string | null;
    assignedStopId?: string | null;
  }
) {
  const rollNumber = input.rollNumber.trim().toUpperCase();
  const fullName = input.fullName.trim();
  if (!fullName || !rollNumber) {
    throw new AppError(400, 'INVALID_INPUT', 'Full name and roll number are required.');
  }

  try {
    if (input.assignedRouteId && input.assignedStopId) {
      const mapping = await db
        .select({ id: routeStops.id })
        .from(routeStops)
        .where(
          and(
            eq(routeStops.routeId, input.assignedRouteId),
            eq(routeStops.stopId, input.assignedStopId)
          )
        )
        .limit(1);
      if (mapping.length === 0) {
        throw new AppError(400, 'STOP_NOT_ON_ROUTE', 'Selected stop does not belong to the chosen route.');
      }
    }

    await db.transaction(async (tx) => {
      const [currentUser] = await tx
        .select({ role: users.role, status: users.status })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      await tx
        .update(users)
        .set({
          fullName,
          ...(currentUser && currentUser.role !== 'ADMIN' && currentUser.status !== 'APPROVED'
            ? { role: 'STUDENT' as const, status: 'PENDING' as const }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      const existing = await tx
        .select({ id: studentProfiles.id })
        .from(studentProfiles)
        .where(eq(studentProfiles.userId, userId))
        .limit(1);

      if (existing.length > 0) {
        await tx
          .update(studentProfiles)
          .set({
            collegeId: input.collegeId,
            rollNumber,
            department: input.department?.trim() || null,
            academicYear: input.academicYear ?? null,
            assignedRouteId: input.assignedRouteId || null,
            assignedStopId: input.assignedStopId || null,
            approvalStatus: 'PENDING',
            passStatus: 'SUSPENDED',
            reviewNotes: null,
            reviewedByUserId: null,
            reviewedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(studentProfiles.id, existing[0].id));
      } else {
        await tx.insert(studentProfiles).values({
          userId,
          collegeId: input.collegeId,
          rollNumber,
          department: input.department?.trim() || null,
          academicYear: input.academicYear ?? null,
          assignedRouteId: input.assignedRouteId || null,
          assignedStopId: input.assignedStopId || null,
          passStatus: 'SUSPENDED',
          approvalStatus: 'PENDING',
        });
      }
    });

    return await getSessionContextAction(userId);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Student onboarding error:', error);
    throw new AppError(400, 'STUDENT_APPLY_FAILED', 'Could not submit student onboarding request.', {
      cause: error,
    });
  }
}

export async function applyDriverOnboardingAction(
  userId: string,
  input: {
    collegeId: string;
    fullName: string;
    employeeCode: string;
    licenseNumber: string;
    licenseExpiryDate: string;
    badgeNumber?: string;
  }
) {
  const fullName = input.fullName.trim();
  const employeeCode = input.employeeCode.trim().toUpperCase();
  const licenseNumber = input.licenseNumber.trim().toUpperCase();
  const licenseExpiryDate = input.licenseExpiryDate.trim();

  if (!fullName || !employeeCode || !licenseNumber || !/^\d{4}-\d{2}-\d{2}$/.test(licenseExpiryDate)) {
    throw new AppError(
      400,
      'INVALID_INPUT',
      'Full name, employee code, license number, and valid expiry date (YYYY-MM-DD) are required.'
    );
  }

  if (licenseExpiryDate < toIstDateString()) {
    throw new AppError(400, 'LICENSE_EXPIRED', 'Driver license expiry date cannot be in the past.');
  }

  try {
    await db.transaction(async (tx) => {
      const [currentUser] = await tx
        .select({ role: users.role, status: users.status })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      await tx
        .update(users)
        .set({
          fullName,
          ...(currentUser && currentUser.role !== 'ADMIN' && currentUser.status !== 'APPROVED'
            ? { role: 'DRIVER' as const, status: 'PENDING' as const }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      const existing = await tx
        .select({ id: driverProfiles.id })
        .from(driverProfiles)
        .where(eq(driverProfiles.userId, userId))
        .limit(1);

      if (existing.length > 0) {
        await tx
          .update(driverProfiles)
          .set({
            collegeId: input.collegeId,
            employeeCode,
            licenseNumber,
            licenseExpiryDate,
            badgeNumber: input.badgeNumber?.trim() || null,
            status: 'ON_LEAVE',
            approvalStatus: 'PENDING',
            reviewNotes: null,
            reviewedByUserId: null,
            reviewedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(driverProfiles.id, existing[0].id));
      } else {
        await tx.insert(driverProfiles).values({
          userId,
          collegeId: input.collegeId,
          employeeCode,
          licenseNumber,
          licenseExpiryDate,
          badgeNumber: input.badgeNumber?.trim() || null,
          status: 'ON_LEAVE',
          approvalStatus: 'PENDING',
        });
      }
    });

    return await getSessionContextAction(userId);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Driver onboarding error:', error);
    throw new AppError(400, 'DRIVER_APPLY_FAILED', 'Could not submit driver onboarding request.', {
      cause: error,
    });
  }
}

export async function applyParentLinkAction(
  userId: string,
  input: {
    collegeId: string;
    fullName: string;
    studentRollNumber?: string;
    studentPhone?: string;
    relationship: 'MOTHER' | 'FATHER' | 'GUARDIAN';
  }
) {
  const fullName = input.fullName.trim();
  const rollNumber = input.studentRollNumber?.trim().toUpperCase();
  const normalizedPhone = input.studentPhone ? normalizePhoneE164(input.studentPhone) : null;

  if (!fullName || (!rollNumber && !normalizedPhone)) {
    throw new AppError(
      400,
      'INVALID_INPUT',
      'Parent name and either student roll number or student mobile number are required.'
    );
  }

  try {
    let targetStudentId: string | null = null;

    if (rollNumber) {
      const found = await db
        .select({ id: studentProfiles.id })
        .from(studentProfiles)
        .where(
          and(
            eq(studentProfiles.collegeId, input.collegeId),
            eq(studentProfiles.rollNumber, rollNumber)
          )
        )
        .limit(1);
      targetStudentId = found[0]?.id ?? null;
    } else if (normalizedPhone) {
      const found = await db
        .select({ id: studentProfiles.id })
        .from(studentProfiles)
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .where(
          and(
            eq(studentProfiles.collegeId, input.collegeId),
            eq(users.phoneE164, normalizedPhone)
          )
        )
        .limit(1);
      targetStudentId = found[0]?.id ?? null;
    }

    if (!targetStudentId) {
      throw new AppError(
        404,
        'STUDENT_NOT_FOUND',
        'No student profile matched that roll number or mobile number in the selected college.'
      );
    }

    await db.transaction(async (tx) => {
      const [currentUser] = await tx
        .select({ role: users.role, status: users.status })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      await tx
        .update(users)
        .set({
          fullName,
          ...(currentUser && currentUser.role !== 'ADMIN' && currentUser.status !== 'APPROVED'
            ? { role: 'PARENT' as const, status: 'PENDING' as const }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      await tx
        .insert(parentLinks)
        .values({
          parentUserId: userId,
          studentId: targetStudentId!,
          relationship: input.relationship,
          verificationStatus: 'PENDING',
        })
        .onConflictDoUpdate({
          target: [parentLinks.parentUserId, parentLinks.studentId],
          set: {
            relationship: input.relationship,
            verificationStatus: 'PENDING',
            reviewNotes: null,
            reviewedByUserId: null,
            reviewedAt: null,
            updatedAt: new Date(),
          },
        });
    });

    return await getSessionContextAction(userId);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Parent link request error:', error);
    throw new AppError(400, 'PARENT_APPLY_FAILED', 'Could not submit parent-student link request.', {
      cause: error,
    });
  }
}
