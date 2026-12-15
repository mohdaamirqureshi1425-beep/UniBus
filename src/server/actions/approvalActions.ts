import { and, desc, eq, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  boardingRecords,
  colleges,
  driverProfiles,
  incidents,
  parentLinks,
  roles,
  routes,
  routeStops,
  schedules,
  stops,
  studentAbsences,
  studentProfiles,
  trips,
  userRoles,
  users,
} from '../../db/schema.ts';
import { generateTemporaryPassword, hashPassword } from '../auth/password.ts';
import { AppError } from '../errors.ts';
import { sendStudentApprovalEmail, type EmailDeliveryResult } from '../notifications/emailService.ts';

async function grantCollegeRole(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
  roleCode: 'STUDENT' | 'DRIVER' | 'PARENT',
  collegeId: string
) {
  const [roleRow] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, roleCode)).limit(1);
  if (!roleRow) {
    throw new AppError(500, 'ROLE_MISSING', `Role ${roleCode} is not configured.`);
  }
  await tx
    .insert(userRoles)
    .values({ userId, roleId: roleRow.id, collegeId })
    .onConflictDoNothing();

  const [userRow] = await tx
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  await tx
    .update(users)
    .set({
      role: userRow?.role === 'ADMIN' ? 'ADMIN' : roleCode,
      status: 'APPROVED',
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));
}

export async function listApprovalsAction(
  collegeId: string,
  filterStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'
) {
  try {
    const statusFilter = filterStatus && filterStatus !== 'ALL' ? filterStatus : undefined;

    const studentRows = await db
      .select({
        id: studentProfiles.id,
        userId: studentProfiles.userId,
        fullName: users.fullName,
        phoneE164: users.phoneE164,
        email: users.email,
        rollNumber: studentProfiles.rollNumber,
        department: studentProfiles.department,
        academicYear: studentProfiles.academicYear,
        assignedRouteId: studentProfiles.assignedRouteId,
        assignedStopId: studentProfiles.assignedStopId,
        routeCode: routes.code,
        routeName: routes.name,
        stopCode: stops.code,
        stopName: stops.name,
        passStatus: studentProfiles.passStatus,
        passValidUntil: studentProfiles.passValidUntil,
        feesPaid: studentProfiles.feesPaid,
        approvalStatus: studentProfiles.approvalStatus,
        reviewNotes: studentProfiles.reviewNotes,
        reviewedAt: studentProfiles.reviewedAt,
        createdAt: studentProfiles.createdAt,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(routes, eq(studentProfiles.assignedRouteId, routes.id))
      .leftJoin(stops, eq(studentProfiles.assignedStopId, stops.id))
      .where(
        statusFilter
          ? and(
              eq(studentProfiles.collegeId, collegeId),
              eq(studentProfiles.approvalStatus, statusFilter)
            )
          : eq(studentProfiles.collegeId, collegeId)
      )
      .orderBy(desc(studentProfiles.createdAt));

    const driverRows = await db
      .select({
        id: driverProfiles.id,
        userId: driverProfiles.userId,
        fullName: users.fullName,
        phoneE164: users.phoneE164,
        email: users.email,
        employeeCode: driverProfiles.employeeCode,
        licenseNumber: driverProfiles.licenseNumber,
        licenseExpiryDate: driverProfiles.licenseExpiryDate,
        badgeNumber: driverProfiles.badgeNumber,
        status: driverProfiles.status,
        approvalStatus: driverProfiles.approvalStatus,
        reviewNotes: driverProfiles.reviewNotes,
        reviewedAt: driverProfiles.reviewedAt,
        createdAt: driverProfiles.createdAt,
      })
      .from(driverProfiles)
      .innerJoin(users, eq(driverProfiles.userId, users.id))
      .where(
        statusFilter
          ? and(
              eq(driverProfiles.collegeId, collegeId),
              eq(driverProfiles.approvalStatus, statusFilter)
            )
          : eq(driverProfiles.collegeId, collegeId)
      )
      .orderBy(desc(driverProfiles.createdAt));

    const parentVerificationFilter =
      statusFilter === 'APPROVED'
        ? 'VERIFIED'
        : statusFilter === 'REJECTED'
          ? 'REVOKED'
          : statusFilter === 'PENDING'
            ? 'PENDING'
            : undefined;

    const rawParentRows = await db
      .select({
        id: parentLinks.id,
        parentUserId: parentLinks.parentUserId,
        studentId: parentLinks.studentId,
        relationship: parentLinks.relationship,
        verificationStatus: parentLinks.verificationStatus,
        reviewNotes: parentLinks.reviewNotes,
        reviewedAt: parentLinks.reviewedAt,
        createdAt: parentLinks.createdAt,
        parentName: users.fullName,
        parentPhone: users.phoneE164,
        parentEmail: users.email,
        studentRollNumber: studentProfiles.rollNumber,
        studentUserId: studentProfiles.userId,
      })
      .from(parentLinks)
      .innerJoin(users, eq(parentLinks.parentUserId, users.id))
      .innerJoin(studentProfiles, eq(parentLinks.studentId, studentProfiles.id))
      .where(
        parentVerificationFilter
          ? and(
              eq(studentProfiles.collegeId, collegeId),
              eq(parentLinks.verificationStatus, parentVerificationFilter)
            )
          : eq(studentProfiles.collegeId, collegeId)
      )
      .orderBy(desc(parentLinks.createdAt));

    // Resolve student user names cleanly
    const studentUserIds = Array.from(new Set(rawParentRows.map((r) => r.studentUserId)));
    const studentNameMap = new Map<string, string>();
    for (const sId of studentUserIds) {
      const [u] = await db
        .select({ id: users.id, fullName: users.fullName })
        .from(users)
        .where(eq(users.id, sId))
        .limit(1);
      if (u) studentNameMap.set(u.id, u.fullName);
    }

    const parentLinkRows = rawParentRows.map((row) => ({
      ...row,
      studentName: studentNameMap.get(row.studentUserId) ?? 'Student',
    }));

    return {
      students: studentRows,
      drivers: driverRows,
      parentLinks: parentLinkRows,
    };
  } catch (error) {
    console.error('List approvals failed:', error);
    throw new AppError(500, 'LIST_APPROVALS_FAILED', 'Failed to load onboarding approvals.', {
      cause: error,
    });
  }
}

export async function reviewStudentApprovalAction(
  adminUserId: string,
  collegeId: string,
  studentId: string,
  input: {
    decision: 'APPROVE' | 'REJECT';
    feesPaid?: boolean;
    assignedRouteId?: string | null;
    assignedStopId?: string | null;
    passValidUntil?: string | null;
    reviewNotes?: string | null;
  }
) {
  try {
    const [existing] = await db
      .select()
      .from(studentProfiles)
      .where(and(eq(studentProfiles.id, studentId), eq(studentProfiles.collegeId, collegeId)))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student profile not found for this college.');
    }

    const approved = input.decision === 'APPROVE';
    const nextFeesPaid = input.feesPaid !== undefined ? input.feesPaid : existing.feesPaid;
    if (approved && !nextFeesPaid) {
      throw new AppError(
        400,
        'FEES_NOT_VERIFIED',
        'Confirm that student fees have been paid before approving this ID.'
      );
    }

    const targetRouteId =
      input.assignedRouteId !== undefined ? input.assignedRouteId : existing.assignedRouteId;
    const targetStopId =
      input.assignedStopId !== undefined ? input.assignedStopId : existing.assignedStopId;

    if (targetRouteId && targetStopId) {
      const mapping = await db
        .select({ id: routeStops.id })
        .from(routeStops)
        .where(and(eq(routeStops.routeId, targetRouteId), eq(routeStops.stopId, targetStopId)))
        .limit(1);
      if (mapping.length === 0) {
        throw new AppError(400, 'STOP_NOT_ON_ROUTE', 'Assigned stop does not belong to assigned route.');
      }
    }

    const [studentUser] = await db
      .select({ id: users.id, fullName: users.fullName, email: users.email })
      .from(users)
      .where(eq(users.id, existing.userId))
      .limit(1);

    const [collegeRow] = await db
      .select({ name: colleges.name })
      .from(colleges)
      .where(eq(colleges.id, collegeId))
      .limit(1);

    const tempPassword = approved ? generateTemporaryPassword() : null;

    await db.transaction(async (tx) => {
      await tx
        .update(studentProfiles)
        .set({
          approvalStatus: approved ? 'APPROVED' : 'REJECTED',
          passStatus: approved ? 'ACTIVE' : 'SUSPENDED',
          feesPaid: nextFeesPaid,
          assignedRouteId: targetRouteId || null,
          assignedStopId: targetStopId || null,
          passValidUntil:
            input.passValidUntil !== undefined ? input.passValidUntil : existing.passValidUntil,
          reviewNotes: input.reviewNotes?.trim() || null,
          reviewedByUserId: adminUserId,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(studentProfiles.id, studentId));

      if (approved) {
        await grantCollegeRole(tx, existing.userId, 'STUDENT', collegeId);
        if (tempPassword) {
          await tx
            .update(users)
            .set({
              passwordHash: hashPassword(tempPassword),
              mustResetPassword: true,
              updatedAt: new Date(),
            })
            .where(eq(users.id, existing.userId));
        }
      }
    });

    let emailDelivery: EmailDeliveryResult | null = null;
    if (approved && tempPassword && studentUser?.email) {
      emailDelivery = await sendStudentApprovalEmail({
        to: studentUser.email,
        fullName: studentUser.fullName,
        enrolmentNo: existing.rollNumber,
        temporaryPassword: tempPassword,
        collegeName: collegeRow?.name,
      });
    }

    return {
      ok: true,
      id: studentId,
      approvalStatus: approved ? 'APPROVED' : 'REJECTED',
      enrolmentNo: existing.rollNumber,
      emailDelivery,
      ...(approved &&
      tempPassword &&
      process.env.NODE_ENV !== 'production' &&
      (!emailDelivery || !emailDelivery.sent)
        ? { devTemporaryPassword: tempPassword }
        : {}),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Review student failed:', error);
    throw new AppError(500, 'REVIEW_STUDENT_FAILED', 'Failed to update student approval.', {
      cause: error,
    });
  }
}

export async function reviewDriverApprovalAction(
  adminUserId: string,
  collegeId: string,
  driverId: string,
  input: {
    decision: 'APPROVE' | 'REJECT';
    reviewNotes?: string | null;
  }
) {
  try {
    const [existing] = await db
      .select()
      .from(driverProfiles)
      .where(and(eq(driverProfiles.id, driverId), eq(driverProfiles.collegeId, collegeId)))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'DRIVER_NOT_FOUND', 'Driver profile not found for this college.');
    }

    const approved = input.decision === 'APPROVE';

    await db.transaction(async (tx) => {
      await tx
        .update(driverProfiles)
        .set({
          approvalStatus: approved ? 'APPROVED' : 'REJECTED',
          status: approved ? 'ACTIVE' : 'SUSPENDED',
          reviewNotes: input.reviewNotes?.trim() || null,
          reviewedByUserId: adminUserId,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(driverProfiles.id, driverId));

      if (approved) {
        await grantCollegeRole(tx, existing.userId, 'DRIVER', collegeId);
      }
    });

    return { ok: true, id: driverId, approvalStatus: approved ? 'APPROVED' : 'REJECTED' };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Review driver failed:', error);
    throw new AppError(500, 'REVIEW_DRIVER_FAILED', 'Failed to update driver approval.', {
      cause: error,
    });
  }
}

export async function reviewParentLinkAction(
  adminUserId: string,
  collegeId: string,
  linkId: string,
  input: {
    decision: 'VERIFY' | 'REVOKE';
    reviewNotes?: string | null;
  }
) {
  try {
    const [existing] = await db
      .select({
        id: parentLinks.id,
        parentUserId: parentLinks.parentUserId,
        studentCollegeId: studentProfiles.collegeId,
      })
      .from(parentLinks)
      .innerJoin(studentProfiles, eq(parentLinks.studentId, studentProfiles.id))
      .where(and(eq(parentLinks.id, linkId), eq(studentProfiles.collegeId, collegeId)))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'PARENT_LINK_NOT_FOUND', 'Parent-student link not found.');
    }

    const verified = input.decision === 'VERIFY';

    await db.transaction(async (tx) => {
      await tx
        .update(parentLinks)
        .set({
          verificationStatus: verified ? 'VERIFIED' : 'REVOKED',
          reviewNotes: input.reviewNotes?.trim() || null,
          reviewedByUserId: adminUserId,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(parentLinks.id, linkId));

      if (verified) {
        await grantCollegeRole(tx, existing.parentUserId, 'PARENT', collegeId);
      }
    });

    return { ok: true, id: linkId, verificationStatus: verified ? 'VERIFIED' : 'REVOKED' };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Review parent link failed:', error);
    throw new AppError(500, 'REVIEW_PARENT_FAILED', 'Failed to update parent link verification.', {
      cause: error,
    });
  }
}

export async function deleteStudentAccountAction(
  adminUserId: string,
  collegeId: string,
  studentId: string
) {
  try {
    const [existing] = await db
      .select({
        id: studentProfiles.id,
        userId: studentProfiles.userId,
        rollNumber: studentProfiles.rollNumber,
      })
      .from(studentProfiles)
      .where(and(eq(studentProfiles.id, studentId), eq(studentProfiles.collegeId, collegeId)))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student profile not found for this college.');
    }

    const [targetUser] = await db
      .select({ id: users.id, role: users.role, fullName: users.fullName })
      .from(users)
      .where(eq(users.id, existing.userId))
      .limit(1);

    if (targetUser?.role === 'ADMIN') {
      throw new AppError(403, 'CANNOT_DELETE_ADMIN', 'Cannot delete an Administrator account.');
    }

    await db.transaction(async (tx) => {
      await tx.delete(boardingRecords).where(eq(boardingRecords.studentId, existing.id));
      await tx
        .update(boardingRecords)
        .set({ recordedByUserId: adminUserId })
        .where(eq(boardingRecords.recordedByUserId, existing.userId));

      await tx.delete(studentAbsences).where(eq(studentAbsences.studentId, existing.id));
      await tx
        .update(studentAbsences)
        .set({ reportedByUserId: adminUserId })
        .where(eq(studentAbsences.reportedByUserId, existing.userId));

      await tx
        .update(incidents)
        .set({ reportedByUserId: adminUserId })
        .where(eq(incidents.reportedByUserId, existing.userId));

      await tx.delete(studentProfiles).where(eq(studentProfiles.id, existing.id));

      const [otherDriver] = await tx
        .select({ id: driverProfiles.id })
        .from(driverProfiles)
        .where(eq(driverProfiles.userId, existing.userId))
        .limit(1);

      if (!otherDriver) {
        await tx.delete(users).where(eq(users.id, existing.userId));
      }
    });

    return {
      ok: true,
      id: studentId,
      rollNumber: existing.rollNumber,
      fullName: targetUser?.fullName ?? existing.rollNumber,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Delete student failed:', error);
    throw new AppError(500, 'DELETE_STUDENT_FAILED', 'Failed to permanently delete student ID.', {
      cause: error,
    });
  }
}

export async function deleteDriverAccountAction(
  adminUserId: string,
  collegeId: string,
  driverId: string
) {
  try {
    const [existing] = await db
      .select({
        id: driverProfiles.id,
        userId: driverProfiles.userId,
        employeeCode: driverProfiles.employeeCode,
      })
      .from(driverProfiles)
      .where(and(eq(driverProfiles.id, driverId), eq(driverProfiles.collegeId, collegeId)))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'DRIVER_NOT_FOUND', 'Driver profile not found for this college.');
    }

    const [targetUser] = await db
      .select({ id: users.id, role: users.role, fullName: users.fullName })
      .from(users)
      .where(eq(users.id, existing.userId))
      .limit(1);

    if (targetUser?.role === 'ADMIN') {
      throw new AppError(403, 'CANNOT_DELETE_ADMIN', 'Cannot delete an Administrator account.');
    }

    const [assignedSchedule] = await db
      .select({ id: schedules.id })
      .from(schedules)
      .where(eq(schedules.driverId, existing.id))
      .limit(1);

    const [assignedTrip] = await db
      .select({ id: trips.id })
      .from(trips)
      .where(or(eq(trips.plannedDriverId, existing.id), eq(trips.actualDriverId, existing.id)))
      .limit(1);

    if (assignedSchedule || assignedTrip) {
      throw new AppError(
        409,
        'DRIVER_IN_USE',
        'Cannot permanently delete this driver because they are assigned to existing schedules or trips. Reassign or remove those schedules/trips first.'
      );
    }

    await db.transaction(async (tx) => {
      await tx
        .update(boardingRecords)
        .set({ recordedByUserId: adminUserId })
        .where(eq(boardingRecords.recordedByUserId, existing.userId));

      await tx
        .update(studentAbsences)
        .set({ reportedByUserId: adminUserId })
        .where(eq(studentAbsences.reportedByUserId, existing.userId));

      await tx
        .update(incidents)
        .set({ reportedByUserId: adminUserId })
        .where(eq(incidents.reportedByUserId, existing.userId));

      await tx.delete(driverProfiles).where(eq(driverProfiles.id, existing.id));

      const [otherStudent] = await tx
        .select({ id: studentProfiles.id })
        .from(studentProfiles)
        .where(eq(studentProfiles.userId, existing.userId))
        .limit(1);

      if (!otherStudent) {
        await tx.delete(users).where(eq(users.id, existing.userId));
      }
    });

    return {
      ok: true,
      id: driverId,
      employeeCode: existing.employeeCode,
      fullName: targetUser?.fullName ?? existing.employeeCode,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Delete driver failed:', error);
    throw new AppError(500, 'DELETE_DRIVER_FAILED', 'Failed to permanently delete driver ID.', {
      cause: error,
    });
  }
}
