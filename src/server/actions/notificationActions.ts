import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  boardingRecords,
  buses,
  colleges,
  driverProfiles,
  notifications,
  parentLinks,
  routeStops,
  routes,
  stops,
  studentAbsences,
  studentProfiles,
  trips,
  userRoles,
  users,
} from '../../db/schema.ts';
import {
  computeStopBoardingWindow,
  resolveBoardingGraceMinutes,
  shouldFireNotBoardedAlert,
} from '../../domain/boardingWindow.ts';
import { AbsenceScope, TripDirection } from '../../domain/enums.ts';
import { isStudentMarkedAbsentForTrip, toIstDateString } from '../../domain/invariants.ts';
import {
  NOTIFICATION_EVENT_TYPES,
  buildEventNotificationCopy,
  isValidIstHm,
  type NotificationEventType,
  type NotificationPriority,
} from '../../domain/notifications.ts';
import type { AuthenticatedUser } from '../auth/session.ts';
import { AppError } from '../errors.ts';
import { notificationService } from '../notifications/notificationService.ts';
import type { NotificationMessage } from '../notifications/types.ts';

function isAdminForCollege(authUser: AuthenticatedUser, collegeId: string): boolean {
  return (
    authUser.roles.some((r) => r.roleCode === 'ADMIN' && r.collegeId === collegeId) ||
    (authUser.role === 'ADMIN' && authUser.status === 'APPROVED')
  );
}

// ---------------------------------------------------------------------------
// User Inbox, FCM Token & Quiet Hours Preferences
// ---------------------------------------------------------------------------

export async function listUserNotificationsAction(userId: string) {
  try {
    const [[prefs], items] = await Promise.all([
      db
        .select({
          pushEnabled: users.pushEnabled,
          fcmToken: users.fcmToken,
          quietHoursEnabled: users.quietHoursEnabled,
          quietHoursStartIst: users.quietHoursStartIst,
          quietHoursEndIst: users.quietHoursEndIst,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1),
      db
        .select({
          id: notifications.id,
          tripId: notifications.tripId,
          routeId: notifications.routeId,
          stopId: notifications.stopId,
          type: notifications.type,
          eventType: notifications.eventType,
          channel: notifications.channel,
          title: notifications.title,
          body: notifications.body,
          dataPayload: notifications.dataPayload,
          deliveryStatus: notifications.deliveryStatus,
          suppressedReason: notifications.suppressedReason,
          errorMessage: notifications.errorMessage,
          sentAt: notifications.sentAt,
          readAt: notifications.readAt,
          createdAt: notifications.createdAt,
        })
        .from(notifications)
        .where(eq(notifications.recipientUserId, userId))
        .orderBy(desc(notifications.createdAt))
        .limit(40),
    ]);

    if (!prefs) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
    }

    return {
      preferences: {
        pushEnabled: prefs.pushEnabled,
        hasFcmToken: Boolean(prefs.fcmToken),
        quietHoursEnabled: prefs.quietHoursEnabled,
        quietHoursStartIst: prefs.quietHoursStartIst,
        quietHoursEndIst: prefs.quietHoursEndIst,
      },
      unreadCount: items.filter((item) => !item.readAt).length,
      notifications: items,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('List user notifications failed:', error);
    throw new AppError(500, 'NOTIFICATIONS_LOAD_FAILED', 'Failed to load notifications.', {
      cause: error,
    });
  }
}

export async function registerFcmTokenAction(userId: string, fcmToken: string) {
  const cleanToken = fcmToken.trim();
  if (!cleanToken || cleanToken.length > 4096) {
    throw new AppError(400, 'INVALID_FCM_TOKEN', 'A valid FCM device token is required.');
  }

  try {
    const [updated] = await db
      .update(users)
      .set({
        fcmToken: cleanToken,
        pushEnabled: true,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning({
        pushEnabled: users.pushEnabled,
        fcmToken: users.fcmToken,
      });

    if (!updated) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
    }

    return {
      ok: true,
      pushEnabled: updated.pushEnabled,
      hasFcmToken: Boolean(updated.fcmToken),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Register FCM token failed:', error);
    throw new AppError(500, 'FCM_REGISTER_FAILED', 'Failed to register push token.', {
      cause: error,
    });
  }
}

export async function unregisterFcmTokenAction(userId: string) {
  try {
    await db
      .update(users)
      .set({ fcmToken: null, updatedAt: new Date() })
      .where(eq(users.id, userId));
    return { ok: true, hasFcmToken: false };
  } catch (error) {
    console.error('Unregister FCM token failed:', error);
    throw new AppError(500, 'FCM_UNREGISTER_FAILED', 'Failed to remove push token.', {
      cause: error,
    });
  }
}

export async function updateNotificationPreferencesAction(
  userId: string,
  input: {
    pushEnabled?: boolean;
    quietHoursEnabled?: boolean;
    quietHoursStartIst?: string;
    quietHoursEndIst?: string;
  }
) {
  if (input.quietHoursStartIst !== undefined && !isValidIstHm(input.quietHoursStartIst)) {
    throw new AppError(400, 'INVALID_QUIET_HOURS', 'quietHoursStartIst must use HH:mm format.');
  }
  if (input.quietHoursEndIst !== undefined && !isValidIstHm(input.quietHoursEndIst)) {
    throw new AppError(400, 'INVALID_QUIET_HOURS', 'quietHoursEndIst must use HH:mm format.');
  }

  try {
    const [updated] = await db
      .update(users)
      .set({
        ...(input.pushEnabled !== undefined ? { pushEnabled: input.pushEnabled } : {}),
        ...(input.quietHoursEnabled !== undefined
          ? { quietHoursEnabled: input.quietHoursEnabled }
          : {}),
        ...(input.quietHoursStartIst !== undefined
          ? { quietHoursStartIst: input.quietHoursStartIst }
          : {}),
        ...(input.quietHoursEndIst !== undefined
          ? { quietHoursEndIst: input.quietHoursEndIst }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning({
        pushEnabled: users.pushEnabled,
        fcmToken: users.fcmToken,
        quietHoursEnabled: users.quietHoursEnabled,
        quietHoursStartIst: users.quietHoursStartIst,
        quietHoursEndIst: users.quietHoursEndIst,
      });

    if (!updated) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
    }

    return {
      preferences: {
        pushEnabled: updated.pushEnabled,
        hasFcmToken: Boolean(updated.fcmToken),
        quietHoursEnabled: updated.quietHoursEnabled,
        quietHoursStartIst: updated.quietHoursStartIst,
        quietHoursEndIst: updated.quietHoursEndIst,
      },
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Update notification preferences failed:', error);
    throw new AppError(
      500,
      'PREFERENCES_UPDATE_FAILED',
      'Failed to update notification preferences.',
      { cause: error }
    );
  }
}

export async function markNotificationReadAction(userId: string, notificationId: string) {
  try {
    const [updated] = await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.recipientUserId, userId)
        )
      )
      .returning({ id: notifications.id, readAt: notifications.readAt });

    if (!updated) {
      throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
    }
    return { ok: true, notification: updated };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Mark notification read failed:', error);
    throw new AppError(500, 'NOTIFICATION_READ_FAILED', 'Failed to mark notification read.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Automated Domain Event Hooks (Non-blocking Push Dispatch)
// ---------------------------------------------------------------------------

async function getVerifiedParentUserIdsForStudents(
  studentIds: string[],
  filter: 'BOARDING' | 'TRIP_START' | 'ALL' = 'ALL'
): Promise<string[]> {
  if (studentIds.length === 0) return [];

  const links = await db
    .select({
      parentUserId: parentLinks.parentUserId,
      notifyOnBoarding: parentLinks.notifyOnBoarding,
      notifyOnTripStart: parentLinks.notifyOnTripStart,
    })
    .from(parentLinks)
    .where(
      and(
        inArray(parentLinks.studentId, studentIds),
        eq(parentLinks.verificationStatus, 'VERIFIED')
      )
    );

  return Array.from(
    new Set(
      links
        .filter((link) => {
          if (filter === 'BOARDING') return link.notifyOnBoarding;
          if (filter === 'TRIP_START') return link.notifyOnTripStart;
          return true;
        })
        .map((link) => link.parentUserId)
    )
  );
}

export async function notifyParentsOnBoardingEvent(params: {
  collegeId: string;
  tripId: string;
  routeId: string;
  studentId: string;
  studentUserId: string;
  busFleetNumber: string;
  routeCode: string;
  scheduledStartAt: Date;
  boardedAt: Date;
  isBoardedLate?: boolean;
  stopName?: string | null;
  reason?: string | null;
}) {
  const [studentUser] = await db
    .select({ fullName: users.fullName })
    .from(users)
    .where(eq(users.id, params.studentUserId))
    .limit(1);

  const isLate =
    params.isBoardedLate !== undefined
      ? params.isBoardedLate
      : params.boardedAt.getTime() > params.scheduledStartAt.getTime() + 10 * 60 * 1000;
  const event: NotificationEventType = isLate ? 'boarded-late' : 'boarded';

  const copy = buildEventNotificationCopy(event, {
    studentName: studentUser?.fullName ?? 'Student',
    busFleetNumber: params.busFleetNumber,
    routeCode: params.routeCode,
    stopName: params.stopName ?? undefined,
    reason: params.reason ?? undefined,
  });

  const parentIds = await getVerifiedParentUserIdsForStudents([params.studentId], 'BOARDING');
  const recipientIds = Array.from(new Set([params.studentUserId, ...parentIds]));

  await notificationService.sendBulk(
    recipientIds.map((recipientUserId) => ({
      recipientUserId,
      collegeId: params.collegeId,
      event,
      title: copy.title,
      body: copy.body,
      tripId: params.tripId,
      routeId: params.routeId,
      dedupeKey: `${event}:${params.tripId}:${params.studentId}`,
      data: {
        studentId: params.studentId,
        routeId: params.routeId,
        tripId: params.tripId,
        routeCode: params.routeCode,
        busFleetNumber: params.busFleetNumber,
      },
    }))
  );
}

/**
 * Evaluates all expected students assigned to a trip's route and fires per-child
 * 'not-boarded' parent alerts strictly when:
 * 1) Trip is ACTIVE or COMPLETED in pickup-relevant direction
 * 2) Bus has passed the student's pickup stop (currentStopOrder > stopOrder) AND grace window elapsed
 * 3) Student has no BOARDED record and no covering absence
 * Uses per-student dedupeKey so alerts never repeat or fire at trip start.
 */
export async function evaluateNotBoardedAlertsForTripAction(
  collegeId: string,
  tripId: string,
  now: Date = new Date()
): Promise<{ evaluated: number; eligible: number; sent: number }> {
  const [tripRow] = await db
    .select({
      id: trips.id,
      collegeId: trips.collegeId,
      routeId: trips.routeId,
      serviceDate: trips.serviceDate,
      direction: trips.direction,
      status: trips.status,
      actualBusId: trips.actualBusId,
      scheduledStartAt: trips.scheduledStartAt,
      currentStopOrder: trips.currentStopOrder,
      routeCode: routes.code,
      routeGraceOverride: routes.boardingGraceMinutesOverride,
      collegeDefaultGrace: colleges.defaultBoardingGraceMinutes,
      busFleetNumber: buses.fleetNumber,
    })
    .from(trips)
    .innerJoin(routes, eq(trips.routeId, routes.id))
    .innerJoin(colleges, eq(trips.collegeId, colleges.id))
    .innerJoin(buses, eq(trips.actualBusId, buses.id))
    .where(and(eq(trips.id, tripId), eq(trips.collegeId, collegeId)))
    .limit(1);

  if (!tripRow || (tripRow.status !== 'ACTIVE' && tripRow.status !== 'COMPLETED')) {
    return { evaluated: 0, eligible: 0, sent: 0 };
  }

  const graceMinutes = resolveBoardingGraceMinutes(
    tripRow.routeGraceOverride,
    tripRow.collegeDefaultGrace
  );

  const [routeStopRows, assignedStudents, boardedRows, absenceRows] = await Promise.all([
    db
      .select({
        stopId: routeStops.stopId,
        stopOrder: routeStops.stopOrder,
        offsetMinutesFromStart: routeStops.offsetMinutesFromStart,
        isPickupAllowed: routeStops.isPickupAllowed,
        stopName: stops.name,
      })
      .from(routeStops)
      .innerJoin(stops, eq(routeStops.stopId, stops.id))
      .where(eq(routeStops.routeId, tripRow.routeId)),
    db
      .select({
        id: studentProfiles.id,
        userId: studentProfiles.userId,
        assignedStopId: studentProfiles.assignedStopId,
        fullName: users.fullName,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .where(
        and(
          eq(studentProfiles.collegeId, collegeId),
          eq(studentProfiles.assignedRouteId, tripRow.routeId),
          eq(studentProfiles.approvalStatus, 'APPROVED'),
          eq(studentProfiles.passStatus, 'ACTIVE')
        )
      ),
    db
      .select({ studentId: boardingRecords.studentId })
      .from(boardingRecords)
      .where(and(eq(boardingRecords.tripId, tripRow.id), eq(boardingRecords.status, 'BOARDED'))),
    db
      .select()
      .from(studentAbsences)
      .where(
        and(
          eq(studentAbsences.collegeId, collegeId),
          eq(studentAbsences.serviceDate, tripRow.serviceDate),
          isNull(studentAbsences.revokedAt)
        )
      ),
  ]);

  if (assignedStudents.length === 0) {
    return { evaluated: 0, eligible: 0, sent: 0 };
  }

  const stopMap = new Map(routeStopRows.map((rs) => [rs.stopId, rs]));
  const boardedSet = new Set(boardedRows.map((b) => b.studentId));
  const absByStudent = new Map<string, typeof absenceRows>();
  for (const a of absenceRows) {
    const arr = absByStudent.get(a.studentId) ?? [];
    arr.push(a);
    absByStudent.set(a.studentId, arr);
  }

  const eligibleStudents: Array<{
    studentId: string;
    studentName: string;
    stopId: string | null;
    stopName: string;
  }> = [];

  for (const st of assignedStudents) {
    if (boardedSet.has(st.id)) continue;
    const absList = (absByStudent.get(st.id) ?? []).map((a) => ({
      ...a,
      scope: a.scope as AbsenceScope,
      revokedAt: a.revokedAt ? a.revokedAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
    }));
    if (
      isStudentMarkedAbsentForTrip(absList, {
        id: tripRow.id,
        serviceDate: tripRow.serviceDate,
        direction: tripRow.direction as TripDirection,
      })
    ) {
      continue;
    }

    const stopInfo = st.assignedStopId ? stopMap.get(st.assignedStopId) : undefined;
    if (!stopInfo) continue;

    const window = computeStopBoardingWindow({
      scheduledStartAt: tripRow.scheduledStartAt,
      stopOffsetMinutes: stopInfo.offsetMinutesFromStart,
      graceMinutes,
    });

    const eligible = shouldFireNotBoardedAlert({
      tripStatus: tripRow.status,
      direction: tripRow.direction,
      currentStopOrder: tripRow.currentStopOrder,
      studentStopOrder: stopInfo.stopOrder,
      isPickupAllowed: stopInfo.isPickupAllowed,
      expectedWindowEndAt: window.windowEndAt,
      now,
    });

    if (eligible) {
      eligibleStudents.push({
        studentId: st.id,
        studentName: st.fullName,
        stopId: stopInfo.stopId,
        stopName: stopInfo.stopName,
      });
    }
  }

  if (eligibleStudents.length === 0) {
    return { evaluated: assignedStudents.length, eligible: 0, sent: 0 };
  }

  const parentLinksRows = await db
    .select({
      studentId: parentLinks.studentId,
      parentUserId: parentLinks.parentUserId,
      notifyOnBoarding: parentLinks.notifyOnBoarding,
    })
    .from(parentLinks)
    .where(
      and(
        inArray(
          parentLinks.studentId,
          eligibleStudents.map((s) => s.studentId)
        ),
        eq(parentLinks.verificationStatus, 'VERIFIED')
      )
    );

  const parentsByStudent = new Map<string, string[]>();
  for (const l of parentLinksRows) {
    if (!l.notifyOnBoarding) continue;
    const arr = parentsByStudent.get(l.studentId) ?? [];
    arr.push(l.parentUserId);
    parentsByStudent.set(l.studentId, arr);
  }

  const messages: NotificationMessage[] = [];
  for (const item of eligibleStudents) {
    const parentIds = parentsByStudent.get(item.studentId) ?? [];
    if (parentIds.length === 0) continue;
    const copy = buildEventNotificationCopy('not-boarded', {
      studentName: item.studentName,
      routeCode: tripRow.routeCode,
      busFleetNumber: tripRow.busFleetNumber,
      stopName: item.stopName,
    });
    for (const recipientUserId of parentIds) {
      messages.push({
        recipientUserId,
        collegeId,
        event: 'not-boarded',
        priority: 'HIGH',
        title: copy.title,
        body: copy.body,
        tripId: tripRow.id,
        routeId: tripRow.routeId,
        stopId: item.stopId,
        dedupeKey: `not-boarded:${tripRow.id}:${item.studentId}`,
        data: {
          studentId: item.studentId,
          routeId: tripRow.routeId,
          tripId: tripRow.id,
          routeCode: tripRow.routeCode,
          busFleetNumber: tripRow.busFleetNumber,
          stopName: item.stopName,
        },
      });
    }
  }

  if (messages.length === 0) {
    return { evaluated: assignedStudents.length, eligible: eligibleStudents.length, sent: 0 };
  }

  const summary = await notificationService.sendBulk(messages);
  return {
    evaluated: assignedStudents.length,
    eligible: eligibleStudents.length,
    sent: summary.sent,
  };
}

export async function notifyRidersOnTripReached(params: {
  collegeId: string;
  tripId: string;
  routeId: string;
}) {
  const [[routeRow], [tripRow], boardedRows] = await Promise.all([
    db.select({ code: routes.code, name: routes.name }).from(routes).where(eq(routes.id, params.routeId)).limit(1),
    db
      .select({ actualBusId: trips.actualBusId })
      .from(trips)
      .where(eq(trips.id, params.tripId))
      .limit(1),
    db
      .select({
        studentId: boardingRecords.studentId,
        userId: studentProfiles.userId,
      })
      .from(boardingRecords)
      .innerJoin(studentProfiles, eq(boardingRecords.studentId, studentProfiles.id))
      .where(and(eq(boardingRecords.tripId, params.tripId), eq(boardingRecords.status, 'BOARDED'))),
  ]);

  if (!routeRow || !tripRow || boardedRows.length === 0) return;

  const [busRow] = await db
    .select({ fleetNumber: buses.fleetNumber })
    .from(buses)
    .where(eq(buses.id, tripRow.actualBusId))
    .limit(1);

  const studentIds = boardedRows.map((b) => b.studentId);
  const studentUserIds = boardedRows.map((b) => b.userId);
  const parentUserIds = await getVerifiedParentUserIdsForStudents(studentIds, 'ALL');
  const recipients = Array.from(new Set([...studentUserIds, ...parentUserIds]));

  const copy = buildEventNotificationCopy('reached', {
    routeCode: routeRow.code,
    routeName: routeRow.name,
    busFleetNumber: busRow?.fleetNumber,
  });

  await notificationService.sendBulk(
    recipients.map((recipientUserId) => ({
      recipientUserId,
      collegeId: params.collegeId,
      event: 'reached',
      title: copy.title,
      body: copy.body,
      tripId: params.tripId,
      routeId: params.routeId,
      dedupeKey: `reached:${params.tripId}`,
    }))
  );
}

export async function notifyDriverTripNotStarted(params: {
  collegeId: string;
  tripId: string;
  routeId: string;
  actualDriverId: string;
  busFleetNumber: string;
  routeCode: string;
  scheduledTimeIst: string;
}) {
  const [driver] = await db
    .select({ userId: driverProfiles.userId })
    .from(driverProfiles)
    .where(eq(driverProfiles.id, params.actualDriverId))
    .limit(1);

  if (!driver) return;

  const copy = buildEventNotificationCopy('trip-not-started', {
    routeCode: params.routeCode,
    busFleetNumber: params.busFleetNumber,
    scheduledTimeIst: params.scheduledTimeIst,
  });

  await notificationService.sendToUser({
    recipientUserId: driver.userId,
    collegeId: params.collegeId,
    event: 'trip-not-started',
    priority: 'HIGH',
    title: copy.title,
    body: copy.body,
    tripId: params.tripId,
    routeId: params.routeId,
    dedupeKey: `trip-not-started:${params.tripId}`,
  });
}

// ---------------------------------------------------------------------------
// Manual / Scheduled Event Dispatch Endpoint (All 9 Events)
// ---------------------------------------------------------------------------

export async function dispatchNotificationEventAction(
  authUser: AuthenticatedUser,
  input: {
    collegeId?: string;
    event: string;
    tripId?: string | null;
    routeId?: string | null;
    stopId?: string | null;
    studentId?: string | null;
    audience?: 'ALL_COLLEGE' | 'ROUTE' | 'STUDENTS' | 'PARENTS' | 'DRIVERS';
    priority?: NotificationPriority;
    delayMinutes?: number;
    etaMinutes?: number;
    reason?: string;
    title?: string;
    body?: string;
    bypassQuietHours?: boolean;
  }
) {
  if (!NOTIFICATION_EVENT_TYPES.includes(input.event as NotificationEventType)) {
    throw new AppError(
      400,
      'INVALID_EVENT_TYPE',
      `Unsupported event type. Allowed: ${NOTIFICATION_EVENT_TYPES.join(', ')}`
    );
  }
  const event = input.event as NotificationEventType;

  let resolvedCollegeId = input.collegeId?.trim() || '';
  let resolvedRouteId = input.routeId?.trim() || null;
  let resolvedTrip:
    | {
        id: string;
        collegeId: string;
        routeId: string;
        serviceDate: string;
        direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
        actualBusId: string;
        actualDriverId: string;
        scheduledStartAt: Date;
      }
    | null = null;

  if (input.tripId?.trim()) {
    const [t] = await db.select().from(trips).where(eq(trips.id, input.tripId.trim())).limit(1);
    if (!t) throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    resolvedTrip = t;
    resolvedCollegeId = t.collegeId;
    resolvedRouteId = resolvedRouteId ?? t.routeId;
  }

  if (!resolvedCollegeId) {
    resolvedCollegeId =
      authUser.roles.find((r) => r.roleCode === 'ADMIN')?.collegeId ||
      authUser.roles[0]?.collegeId ||
      '';
  }
  if (!resolvedCollegeId) {
    throw new AppError(400, 'MISSING_COLLEGE_ID', 'collegeId or tripId is required.');
  }

  const isAdmin = isAdminForCollege(authUser, resolvedCollegeId);
  if (!isAdmin) {
    const [driver] = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, authUser.id))
      .limit(1);

    if (!driver || driver.approvalStatus !== 'APPROVED' || driver.collegeId !== resolvedCollegeId) {
      throw new AppError(403, 'FORBIDDEN', 'Only Transport Admins or approved Drivers can dispatch alerts.');
    }

    if (event === 'broadcast' && input.audience === 'ALL_COLLEGE') {
      throw new AppError(403, 'DRIVER_SCOPE_FORBIDDEN', 'Drivers can only send alerts for their assigned trip or route.');
    }
    if (resolvedTrip && resolvedTrip.actualDriverId !== driver.id) {
      throw new AppError(403, 'DRIVER_TRIP_FORBIDDEN', 'You are not assigned to this trip.');
    }
    if (!resolvedTrip && !resolvedRouteId) {
      throw new AppError(400, 'DRIVER_TRIP_OR_ROUTE_REQUIRED', 'Drivers must specify tripId or routeId.');
    }
  }

  const [[routeRow], [stopRow], [busRow]] = await Promise.all([
    resolvedRouteId
      ? db.select().from(routes).where(eq(routes.id, resolvedRouteId)).limit(1)
      : Promise.resolve([]),
    input.stopId?.trim()
      ? db.select().from(stops).where(eq(stops.id, input.stopId.trim())).limit(1)
      : Promise.resolve([]),
    resolvedTrip
      ? db.select().from(buses).where(eq(buses.id, resolvedTrip.actualBusId)).limit(1)
      : Promise.resolve([]),
  ]);

  const scheduledTimeIst = resolvedTrip
    ? new Date(resolvedTrip.scheduledStartAt).toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
      })
    : undefined;

  if (event === 'not-boarded' && resolvedTrip && !input.studentId?.trim()) {
    const evalSummary = await evaluateNotBoardedAlertsForTripAction(
      resolvedCollegeId,
      resolvedTrip.id
    );
    return {
      ok: true,
      event,
      title: 'Stop-window not-boarded evaluation',
      body: `Evaluated ${evalSummary.evaluated} rider(s), ${evalSummary.eligible} past stop grace window.`,
      total: evalSummary.eligible,
      sent: evalSummary.sent,
      suppressed: 0,
      failed: 0,
    };
  }

  let resolvedTripFullStatus: { status: string; currentStopOrder: number | null } | null = null;
  if (resolvedTrip) {
    const [tf] = await db
      .select({ status: trips.status, currentStopOrder: trips.currentStopOrder })
      .from(trips)
      .where(eq(trips.id, resolvedTrip.id))
      .limit(1);
    resolvedTripFullStatus = tf ?? null;
  }

  // Resolve target recipient user IDs
  let recipientUserIds: string[] = [];

  if (input.studentId?.trim()) {
    const [st] = await db
      .select({
        id: studentProfiles.id,
        userId: studentProfiles.userId,
        collegeId: studentProfiles.collegeId,
        assignedStopId: studentProfiles.assignedStopId,
      })
      .from(studentProfiles)
      .where(and(eq(studentProfiles.id, input.studentId.trim()), eq(studentProfiles.collegeId, resolvedCollegeId)))
      .limit(1);
    if (!st) throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student not found in college.');

    if (event === 'not-boarded' && resolvedTrip) {
      const [collegeRow] = await db
        .select({ defaultBoardingGraceMinutes: colleges.defaultBoardingGraceMinutes })
        .from(colleges)
        .where(eq(colleges.id, resolvedCollegeId))
        .limit(1);
      const [rs] = st.assignedStopId
        ? await db
            .select()
            .from(routeStops)
            .where(
              and(
                eq(routeStops.routeId, resolvedTrip.routeId),
                eq(routeStops.stopId, st.assignedStopId)
              )
            )
            .limit(1)
        : [];
      if (!rs) {
        return {
          ok: true,
          event,
          title: 'Skipped not-boarded',
          body: 'Student stop is not mapped on this trip route.',
          total: 0,
          sent: 0,
          suppressed: 0,
          failed: 0,
        };
      }
      const grace = resolveBoardingGraceMinutes(
        routeRow?.boardingGraceMinutesOverride,
        collegeRow?.defaultBoardingGraceMinutes
      );
      const win = computeStopBoardingWindow({
        scheduledStartAt: resolvedTrip.scheduledStartAt,
        stopOffsetMinutes: rs.offsetMinutesFromStart,
        graceMinutes: grace,
      });
      if (
        !shouldFireNotBoardedAlert({
          tripStatus: resolvedTripFullStatus?.status ?? 'SCHEDULED',
          direction: resolvedTrip.direction,
          currentStopOrder: resolvedTripFullStatus?.currentStopOrder ?? 0,
          studentStopOrder: rs.stopOrder,
          isPickupAllowed: rs.isPickupAllowed,
          expectedWindowEndAt: win.windowEndAt,
        })
      ) {
        return {
          ok: true,
          event,
          title: 'Skipped not-boarded',
          body: 'Bus has not passed stop boarding window + grace minutes yet.',
          total: 0,
          sent: 0,
          suppressed: 0,
          failed: 0,
        };
      }
    }

    const parentIds = await getVerifiedParentUserIdsForStudents([st.id], 'ALL');
    recipientUserIds = Array.from(new Set([st.userId, ...parentIds]));
  } else if (event === 'trip-not-started' && resolvedTrip) {
    const [drv] = await db
      .select({ userId: driverProfiles.userId })
      .from(driverProfiles)
      .where(eq(driverProfiles.id, resolvedTrip.actualDriverId))
      .limit(1);
    if (drv) recipientUserIds = [drv.userId];
  } else if (event === 'broadcast' && (!resolvedRouteId || input.audience === 'ALL_COLLEGE' || input.audience === 'DRIVERS' || input.audience === 'STUDENTS' || input.audience === 'PARENTS')) {
    const audience = input.audience ?? (resolvedRouteId ? 'ROUTE' : 'ALL_COLLEGE');
    if (audience === 'ROUTE' && resolvedRouteId) {
      const routeStudents = await db
        .select({ id: studentProfiles.id, userId: studentProfiles.userId })
        .from(studentProfiles)
        .where(
          and(
            eq(studentProfiles.collegeId, resolvedCollegeId),
            eq(studentProfiles.assignedRouteId, resolvedRouteId),
            eq(studentProfiles.approvalStatus, 'APPROVED')
          )
        );
      const parentIds = await getVerifiedParentUserIdsForStudents(
        routeStudents.map((s) => s.id),
        'ALL'
      );
      recipientUserIds = Array.from(new Set([...routeStudents.map((s) => s.userId), ...parentIds]));
    } else {
      const roleFilter =
        audience === 'STUDENTS'
          ? (['STUDENT'] as const)
          : audience === 'PARENTS'
            ? (['PARENT'] as const)
            : audience === 'DRIVERS'
              ? (['DRIVER'] as const)
              : (['STUDENT', 'PARENT', 'DRIVER'] as const);

      const collegeUsers = await db
        .select({ userId: userRoles.userId, roleCode: users.role })
        .from(userRoles)
        .innerJoin(users, eq(userRoles.userId, users.id))
        .where(
          and(
            eq(userRoles.collegeId, resolvedCollegeId),
            inArray(users.role, [...roleFilter]),
            eq(users.isActive, true)
          )
        );
      recipientUserIds = Array.from(new Set(collegeUsers.map((u) => u.userId)));
    }
  } else if (resolvedRouteId) {
    const stopFilter =
      event === 'stop-arrival-alarm' && input.stopId?.trim()
        ? eq(studentProfiles.assignedStopId, input.stopId.trim())
        : undefined;

    const assignedStudents = await db
      .select({ id: studentProfiles.id, userId: studentProfiles.userId })
      .from(studentProfiles)
      .where(
        and(
          eq(studentProfiles.collegeId, resolvedCollegeId),
          eq(studentProfiles.assignedRouteId, resolvedRouteId),
          eq(studentProfiles.approvalStatus, 'APPROVED'),
          eq(studentProfiles.passStatus, 'ACTIVE'),
          ...(stopFilter ? [stopFilter] : [])
        )
      );

    let filteredStudents = assignedStudents;
    const serviceDate = resolvedTrip?.serviceDate ?? toIstDateString();
    const direction = (resolvedTrip?.direction ?? routeRow?.direction ?? 'TO_CAMPUS') as TripDirection;

    const absences = await db
      .select()
      .from(studentAbsences)
      .where(
        and(
          eq(studentAbsences.collegeId, resolvedCollegeId),
          eq(studentAbsences.serviceDate, serviceDate),
          isNull(studentAbsences.revokedAt)
        )
      );

    const absByStudent = new Map<string, typeof absences>();
    for (const a of absences) {
      const arr = absByStudent.get(a.studentId) ?? [];
      arr.push(a);
      absByStudent.set(a.studentId, arr);
    }

    if (event === 'leaving-in-5' || event === 'stop-arrival-alarm') {
      filteredStudents = assignedStudents.filter((s) => {
        const absList = (absByStudent.get(s.id) ?? []).map((a) => ({
          ...a,
          scope: a.scope as AbsenceScope,
          revokedAt: a.revokedAt ? a.revokedAt.toISOString() : null,
          createdAt: a.createdAt.toISOString(),
        }));
        return !isStudentMarkedAbsentForTrip(absList, {
          id: resolvedTrip?.id ?? 'route-check',
          serviceDate,
          direction,
        });
      });
    }

    const parentIds = await getVerifiedParentUserIdsForStudents(
      filteredStudents.map((s) => s.id),
      'ALL'
    );
    recipientUserIds = Array.from(
      new Set([...filteredStudents.map((s) => s.userId), ...parentIds])
    );
  }

  const copy = buildEventNotificationCopy(event, {
    routeCode: routeRow?.code,
    routeName: routeRow?.name,
    stopName: stopRow?.name,
    busFleetNumber: busRow?.fleetNumber,
    delayMinutes: input.delayMinutes,
    etaMinutes: input.etaMinutes,
    scheduledTimeIst,
    reason: input.reason,
    customTitle: input.title,
    customBody: input.body,
  });

  const messages: NotificationMessage[] = recipientUserIds.map((recipientUserId) => ({
    recipientUserId,
    collegeId: resolvedCollegeId,
    event,
    priority: input.priority,
    title: copy.title,
    body: copy.body,
    tripId: resolvedTrip?.id ?? null,
    routeId: resolvedRouteId,
    stopId: stopRow?.id ?? null,
    dedupeKey: `${event}:${resolvedTrip?.id ?? resolvedRouteId ?? resolvedCollegeId}:${
      stopRow?.id ?? ''
    }`,
    bypassQuietHours: Boolean(input.bypassQuietHours),
    data: {
      studentId: input.studentId?.trim() || null,
      tripId: resolvedTrip?.id ?? null,
      routeId: resolvedRouteId,
      routeCode: routeRow?.code ?? null,
      stopName: stopRow?.name ?? null,
      busFleetNumber: busRow?.fleetNumber ?? null,
    },
  }));

  const summary = await notificationService.sendBulk(messages);
  return {
    ok: true,
    event,
    title: copy.title,
    body: copy.body,
    ...summary,
  };
}
