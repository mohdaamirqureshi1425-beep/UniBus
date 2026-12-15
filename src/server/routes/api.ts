import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  changePasswordAction,
  claimInitialAdminAction,
  createSessionFromIdTokenAction,
  forgotPasswordRequestAction,
  forgotPasswordResetAction,
  getSessionContextAction,
  loginWithPasswordAction,
  registerStudentAction,
} from '../actions/authActions.ts';
import {
  applyDriverOnboardingAction,
  applyParentLinkAction,
  applyStudentOnboardingAction,
  getCollegeCatalogAction,
} from '../actions/onboardingActions.ts';
import {
  deleteDriverAccountAction,
  deleteStudentAccountAction,
  listApprovalsAction,
  reviewDriverApprovalAction,
  reviewParentLinkAction,
  reviewStudentApprovalAction,
} from '../actions/approvalActions.ts';
import {
  importRouteStopsCsvAction,
  importStudentsCsvAction,
  listCsvImportLogsAction,
} from '../actions/csvImportActions.ts';
import {
  assignSubstituteBusAction,
  createBusAction,
  createCalendarOverrideAction,
  createRouteAction,
  createScheduleAction,
  createStopAction,
  deleteBusAction,
  deleteCalendarOverrideAction,
  deleteRouteAction,
  deleteScheduleAction,
  deleteStopAction,
  generateTripsForDateAction,
  getPrintableQrSheetAction,
  listApprovedDriversAction,
  listBusesAction,
  listCalendarOverridesAction,
  listRoutesWithStopsAction,
  listSchedulesAction,
  listStopsAction,
  listTripsForDateAction,
  regenerateBusQrAction,
  setRouteStopsSequenceAction,
  updateBusAction,
  updateRouteAction,
  updateScheduleAction,
  updateStopAction,
} from '../actions/fleetActions.ts';
import {
  advanceDriverNextStopAction,
  checkEarlyBoardScanAction,
  completeDriverTripAction,
  getLiveTripsForUserAction,
  getStudentFusionConsentAction,
  getTripTrackHistoryAction,
  listDriverAssignedTripsAction,
  listDriverTripIncidentsAction,
  recordDriverLocationPingAction,
  resolveDriverIncidentAction,
  startDriverTripAction,
  submitStudentLocationFusionPingAction,
  triggerDriverSosAction,
  updateStudentFusionConsentAction,
} from '../actions/tripTrackingActions.ts';
import {
  getCollegeBoardingPolicyAction,
  getDriverTripRosterAction,
  getParentBoardingHistoryAction,
  getParentBoardingStatusAction,
  getRiderPreferencesAction,
  getStudentOwnBoardingStatusAction,
  listStudentAbsencesAction,
  manualDriverMarkBoardedAction,
  markStudentAbsentTodayAction,
  revokeStudentAbsenceAction,
  scanBoardTripAction,
  updateCollegeBoardingPolicyAction,
  updateRiderPreferencesAction,
} from '../actions/boardingActions.ts';
import {
  dispatchNotificationEventAction,
  evaluateNotBoardedAlertsForTripAction,
  listUserNotificationsAction,
  markNotificationReadAction,
  registerFcmTokenAction,
  unregisterFcmTokenAction,
  updateNotificationPreferencesAction,
} from '../actions/notificationActions.ts';
import {
  deleteDocumentExpiryAction,
  exportAdminAttendanceAction,
  formatAttendanceCsv,
  getAdminFleetOverviewAction,
  getAdminReportsAndAnalyticsAction,
  listAdminBroadcastHistoryAction,
  listAdminIncidentsAction,
  listDocumentExpiriesAction,
  sendDocumentExpiryRemindersAction,
  updateAdminIncidentStatusAction,
  upsertDocumentExpiryAction,
} from '../actions/adminOpsActions.ts';
import { createRateLimiter } from '../auth/rateLimit.ts';
import {
  type AuthRequest,
  clearSessionCookie,
  requireAuth,
  requireRole,
  setSessionCookie,
} from '../auth/session.ts';
import { isAppError } from '../errors.ts';

export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true });
});

const authSessionRateLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000, // 5 minutes
  maxRequests: 20,
  keyPrefix: 'auth_session',
});

function asyncHandler(fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as AuthRequest, res, next)).catch(next);
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function getScopedCollegeId(req: AuthRequest): string {
  const fromQuery = typeof req.query.collegeId === 'string' ? req.query.collegeId.trim() : '';
  const fromBody = typeof req.body?.collegeId === 'string' ? req.body.collegeId.trim() : '';
  const fromParams = typeof req.params.collegeId === 'string' ? req.params.collegeId.trim() : '';
  const candidate = fromParams || fromQuery || fromBody;
  if (candidate) return candidate;

  const adminRole = req.authUser?.roles.find((r) => r.roleCode === 'ADMIN');
  if (adminRole) return adminRole.collegeId;

  return req.authUser?.roles[0]?.collegeId ?? '';
}

function requireScopedCollegeId(req: AuthRequest, res: Response): string | null {
  const collegeId = getScopedCollegeId(req);
  if (!collegeId || !isUuid(collegeId)) {
    res.status(400).json({ error: 'Valid collegeId is required.' });
    return null;
  }
  return collegeId;
}

function requireUuidParam(req: Request, res: Response, paramName: string): string | null {
  const val = req.params[paramName];
  if (!isUuid(val)) {
    res.status(400).json({ error: `Invalid ${paramName} parameter.` });
    return null;
  }
  return val.trim();
}

// ---------------------------------------------------------------------------
// Firebase Phone Auth Session & Logout
// ---------------------------------------------------------------------------

apiRouter.post(
  '/auth/session',
  authSessionRateLimiter,
  asyncHandler(async (req, res) => {
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken : '';
    const rawRole = typeof req.body?.signupRole === 'string' ? req.body.signupRole.toUpperCase() : '';
    const signupRole =
      rawRole === 'DRIVER' || rawRole === 'PARENT' || rawRole === 'STUDENT' ? rawRole : 'STUDENT';
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName : undefined;

    const { sessionToken, context } = await createSessionFromIdTokenAction({
      idToken,
      signupRole,
      fullName,
    });

    setSessionCookie(res, sessionToken);
    res.json(context);
  })
);

apiRouter.post(
  '/auth/logout',
  asyncHandler(async (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/auth/register-student',
  authSessionRateLimiter,
  asyncHandler(async (req, res) => {
    const result = await registerStudentAction({
      name: String(req.body?.name ?? ''),
      enrolmentNo: String(req.body?.enrolmentNo ?? ''),
      program: String(req.body?.program ?? ''),
      year: Number(req.body?.year),
      email: String(req.body?.email ?? ''),
      collegeId: typeof req.body?.collegeId === 'string' ? req.body.collegeId : undefined,
    });
    res.status(201).json(result);
  })
);

apiRouter.post(
  '/auth/login',
  authSessionRateLimiter,
  asyncHandler(async (req, res) => {
    const { sessionToken, context } = await loginWithPasswordAction({
      loginId: String(req.body?.loginId ?? ''),
      password: String(req.body?.password ?? ''),
    });
    setSessionCookie(res, sessionToken);
    res.json(context);
  })
);

apiRouter.post(
  '/auth/change-password',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const context = await changePasswordAction(req.authUser!.id, {
      currentPassword:
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : undefined,
      newPassword: String(req.body?.newPassword ?? ''),
    });
    res.json(context);
  })
);

apiRouter.post(
  '/auth/forgot-password/request',
  authSessionRateLimiter,
  asyncHandler(async (req, res) => {
    const result = await forgotPasswordRequestAction({
      loginId: String(req.body?.loginId ?? ''),
    });
    res.json(result);
  })
);

apiRouter.post(
  '/auth/forgot-password/reset',
  authSessionRateLimiter,
  asyncHandler(async (req, res) => {
    const result = await forgotPasswordResetAction({
      loginId: String(req.body?.loginId ?? ''),
      code: String(req.body?.code ?? ''),
      newPassword: String(req.body?.newPassword ?? ''),
    });
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Authenticated Session & Self-Service Onboarding
// ---------------------------------------------------------------------------

apiRouter.get(
  '/auth/me',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const context = await getSessionContextAction(req.authUser!.id);
    res.json(context);
  })
);

apiRouter.post(
  '/auth/claim-initial-admin',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const collegeId = typeof req.body?.collegeId === 'string' ? req.body.collegeId : undefined;
    const context = await claimInitialAdminAction(req.authUser!, collegeId);
    res.json(context);
  })
);

apiRouter.get(
  '/colleges/:collegeId/catalog',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const collegeId = requireUuidParam(req, res, 'collegeId');
    if (!collegeId) return;
    const catalog = await getCollegeCatalogAction(collegeId);
    res.json(catalog);
  })
);

apiRouter.post(
  '/onboarding/student',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const result = await applyStudentOnboardingAction(req.authUser!.id, {
      collegeId: String(req.body?.collegeId ?? ''),
      fullName: String(req.body?.fullName ?? ''),
      rollNumber: String(req.body?.rollNumber ?? ''),
      department: typeof req.body?.department === 'string' ? req.body.department : undefined,
      academicYear:
        req.body?.academicYear !== undefined && req.body?.academicYear !== ''
          ? Number(req.body.academicYear)
          : undefined,
      assignedRouteId: req.body?.assignedRouteId ? String(req.body.assignedRouteId) : null,
      assignedStopId: req.body?.assignedStopId ? String(req.body.assignedStopId) : null,
    });
    res.json(result);
  })
);

apiRouter.post(
  '/onboarding/driver',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const result = await applyDriverOnboardingAction(req.authUser!.id, {
      collegeId: String(req.body?.collegeId ?? ''),
      fullName: String(req.body?.fullName ?? ''),
      employeeCode: String(req.body?.employeeCode ?? ''),
      licenseNumber: String(req.body?.licenseNumber ?? ''),
      licenseExpiryDate: String(req.body?.licenseExpiryDate ?? ''),
      badgeNumber: typeof req.body?.badgeNumber === 'string' ? req.body.badgeNumber : undefined,
    });
    res.json(result);
  })
);

apiRouter.post(
  '/onboarding/parent',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const rel = req.body?.relationship;
    const relationship = rel === 'MOTHER' || rel === 'FATHER' ? rel : 'GUARDIAN';
    const result = await applyParentLinkAction(req.authUser!.id, {
      collegeId: String(req.body?.collegeId ?? ''),
      fullName: String(req.body?.fullName ?? ''),
      studentRollNumber:
        typeof req.body?.studentRollNumber === 'string' ? req.body.studentRollNumber : undefined,
      studentPhone: typeof req.body?.studentPhone === 'string' ? req.body.studentPhone : undefined,
      relationship,
    });
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Admin RBAC: Onboarding Approvals & Bulk CSV Import
// ---------------------------------------------------------------------------

apiRouter.get(
  '/admin/approvals',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const statusParam = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : 'ALL';
    const status =
      statusParam === 'PENDING' || statusParam === 'APPROVED' || statusParam === 'REJECTED'
        ? statusParam
        : 'ALL';

    const data = await listApprovalsAction(collegeId, status);
    res.json(data);
  })
);

apiRouter.post(
  '/admin/approvals/students/:studentId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = requireScopedCollegeId(req, res);
    if (!collegeId) return;
    const studentId = requireUuidParam(req, res, 'studentId');
    if (!studentId) return;
    const decision = req.body?.decision;
    if (decision !== 'APPROVE' && decision !== 'REJECT') {
      return res.status(400).json({ error: "decision must be 'APPROVE' or 'REJECT'." });
    }
    const result = await reviewStudentApprovalAction(req.authUser!.id, collegeId, studentId, {
      decision,
      feesPaid: typeof req.body?.feesPaid === 'boolean' ? req.body.feesPaid : undefined,
      assignedRouteId: req.body?.assignedRouteId !== undefined ? req.body.assignedRouteId : undefined,
      assignedStopId: req.body?.assignedStopId !== undefined ? req.body.assignedStopId : undefined,
      passValidUntil: req.body?.passValidUntil !== undefined ? req.body.passValidUntil : undefined,
      reviewNotes: typeof req.body?.reviewNotes === 'string' ? req.body.reviewNotes : undefined,
    });
    res.json(result);
  })
);

apiRouter.post(
  '/admin/approvals/drivers/:driverId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = requireScopedCollegeId(req, res);
    if (!collegeId) return;
    const driverId = requireUuidParam(req, res, 'driverId');
    if (!driverId) return;
    const decision = req.body?.decision;
    if (decision !== 'APPROVE' && decision !== 'REJECT') {
      return res.status(400).json({ error: "decision must be 'APPROVE' or 'REJECT'." });
    }
    const result = await reviewDriverApprovalAction(req.authUser!.id, collegeId, driverId, {
      decision,
      reviewNotes: typeof req.body?.reviewNotes === 'string' ? req.body.reviewNotes : undefined,
    });
    res.json(result);
  })
);

apiRouter.delete(
  '/admin/approvals/students/:studentId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = requireScopedCollegeId(req, res);
    if (!collegeId) return;
    const studentId = requireUuidParam(req, res, 'studentId');
    if (!studentId) return;
    const result = await deleteStudentAccountAction(req.authUser!.id, collegeId, studentId);
    res.json(result);
  })
);

apiRouter.delete(
  '/admin/approvals/drivers/:driverId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = requireScopedCollegeId(req, res);
    if (!collegeId) return;
    const driverId = requireUuidParam(req, res, 'driverId');
    if (!driverId) return;
    const result = await deleteDriverAccountAction(req.authUser!.id, collegeId, driverId);
    res.json(result);
  })
);

apiRouter.post(
  '/admin/approvals/parent-links/:linkId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = requireScopedCollegeId(req, res);
    if (!collegeId) return;
    const linkId = requireUuidParam(req, res, 'linkId');
    if (!linkId) return;
    const decision = req.body?.decision;
    if (decision !== 'VERIFY' && decision !== 'REVOKE') {
      return res.status(400).json({ error: "decision must be 'VERIFY' or 'REVOKE'." });
    }
    const result = await reviewParentLinkAction(req.authUser!.id, collegeId, linkId, {
      decision,
      reviewNotes: typeof req.body?.reviewNotes === 'string' ? req.body.reviewNotes : undefined,
    });
    res.json(result);
  })
);

apiRouter.post(
  '/admin/import/route-stops',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = requireScopedCollegeId(req, res);
    if (!collegeId) return;
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : 'route-stops.csv';
    const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
    if (!csvText.trim() || csvText.length > 2_000_000) {
      return res.status(400).json({ error: 'csvText must be non-empty and under 2MB.' });
    }
    const summary = await importRouteStopsCsvAction(req.authUser!.id, collegeId, fileName, csvText);
    res.json(summary);
  })
);

apiRouter.post(
  '/admin/import/students',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = requireScopedCollegeId(req, res);
    if (!collegeId) return;
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : 'students.csv';
    const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
    if (!csvText.trim() || csvText.length > 2_000_000) {
      return res.status(400).json({ error: 'csvText must be non-empty and under 2MB.' });
    }
    const summary = await importStudentsCsvAction(req.authUser!.id, collegeId, fileName, csvText);
    res.json(summary);
  })
);

apiRouter.get(
  '/admin/import/logs',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = requireScopedCollegeId(req, res);
    if (!collegeId) return;
    const logs = await listCsvImportLogsAction(collegeId);
    res.json({ logs });
  })
);

// ---------------------------------------------------------------------------
// Admin RBAC: Stops, Routes, RouteStop Sequence, Buses & Printable QR
// ---------------------------------------------------------------------------

apiRouter.get(
  '/admin/drivers',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const drivers = await listApprovedDriversAction(collegeId);
    res.json({ drivers });
  })
);

apiRouter.get(
  '/admin/stops',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const items = await listStopsAction(collegeId);
    res.json({ stops: items });
  })
);

apiRouter.post(
  '/admin/stops',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const stop = await createStopAction(collegeId, {
      code: String(req.body?.code ?? ''),
      name: String(req.body?.name ?? ''),
      landmark: typeof req.body?.landmark === 'string' ? req.body.landmark : null,
      latitude: Number(req.body?.latitude),
      longitude: Number(req.body?.longitude),
      geofenceRadiusM:
        req.body?.geofenceRadiusM !== undefined ? Number(req.body.geofenceRadiusM) : undefined,
      isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : true,
    });
    res.status(201).json({ stop });
  })
);

apiRouter.patch(
  '/admin/stops/:stopId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const stop = await updateStopAction(collegeId, req.params.stopId, {
      code: typeof req.body?.code === 'string' ? req.body.code : undefined,
      name: typeof req.body?.name === 'string' ? req.body.name : undefined,
      landmark: req.body?.landmark !== undefined ? req.body.landmark : undefined,
      latitude: req.body?.latitude !== undefined ? Number(req.body.latitude) : undefined,
      longitude: req.body?.longitude !== undefined ? Number(req.body.longitude) : undefined,
      geofenceRadiusM:
        req.body?.geofenceRadiusM !== undefined ? Number(req.body.geofenceRadiusM) : undefined,
      isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : undefined,
    });
    res.json({ stop });
  })
);

apiRouter.delete(
  '/admin/stops/:stopId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const result = await deleteStopAction(collegeId, req.params.stopId);
    res.json(result);
  })
);

apiRouter.get(
  '/admin/routes',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const items = await listRoutesWithStopsAction(collegeId);
    res.json({ routes: items });
  })
);

apiRouter.post(
  '/admin/routes',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const direction = req.body?.direction === 'FROM_CAMPUS' ? 'FROM_CAMPUS' : 'TO_CAMPUS';
    const route = await createRouteAction(collegeId, {
      code: String(req.body?.code ?? ''),
      name: String(req.body?.name ?? ''),
      direction,
      defaultBusId: req.body?.defaultBusId ? String(req.body.defaultBusId) : null,
      defaultDriverId: req.body?.defaultDriverId ? String(req.body.defaultDriverId) : null,
      boardingGraceMinutesOverride:
        req.body?.boardingGraceMinutesOverride !== undefined &&
        req.body?.boardingGraceMinutesOverride !== null &&
        req.body?.boardingGraceMinutesOverride !== ''
          ? Number(req.body.boardingGraceMinutesOverride)
          : null,
      isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : true,
    });
    res.status(201).json({ route });
  })
);

apiRouter.patch(
  '/admin/routes/:routeId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const route = await updateRouteAction(collegeId, req.params.routeId, {
      code: typeof req.body?.code === 'string' ? req.body.code : undefined,
      name: typeof req.body?.name === 'string' ? req.body.name : undefined,
      direction:
        req.body?.direction === 'FROM_CAMPUS' || req.body?.direction === 'TO_CAMPUS'
          ? req.body.direction
          : undefined,
      defaultBusId: req.body?.defaultBusId !== undefined ? req.body.defaultBusId : undefined,
      defaultDriverId: req.body?.defaultDriverId !== undefined ? req.body.defaultDriverId : undefined,
      boardingGraceMinutesOverride:
        req.body?.boardingGraceMinutesOverride !== undefined
          ? req.body.boardingGraceMinutesOverride === null ||
            req.body.boardingGraceMinutesOverride === ''
            ? null
            : Number(req.body.boardingGraceMinutesOverride)
          : undefined,
      isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : undefined,
    });
    res.json({ route });
  })
);

apiRouter.delete(
  '/admin/routes/:routeId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const result = await deleteRouteAction(collegeId, req.params.routeId);
    res.json(result);
  })
);

apiRouter.put(
  '/admin/routes/:routeId/stops',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const items = Array.isArray(req.body?.stops) ? req.body.stops : [];
    const result = await setRouteStopsSequenceAction(
      collegeId,
      req.params.routeId,
      items.map((item: Record<string, unknown>) => ({
        stopId: String(item.stopId ?? ''),
        offsetMinutesFromStart: Number(item.offsetMinutesFromStart ?? 0),
        isPickupAllowed: item.isPickupAllowed !== undefined ? Boolean(item.isPickupAllowed) : true,
        isDropAllowed: item.isDropAllowed !== undefined ? Boolean(item.isDropAllowed) : true,
      }))
    );
    res.json(result);
  })
);

apiRouter.get(
  '/admin/buses',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const items = await listBusesAction(collegeId);
    res.json({ buses: items });
  })
);

apiRouter.post(
  '/admin/buses',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const status =
      req.body?.status === 'MAINTENANCE' || req.body?.status === 'RETIRED'
        ? req.body.status
        : 'OPERATIONAL';
    const bus = await createBusAction(collegeId, {
      registrationNo: String(req.body?.registrationNo ?? ''),
      fleetNumber: String(req.body?.fleetNumber ?? ''),
      publicCode: String(req.body?.publicCode ?? ''),
      capacity: Number(req.body?.capacity),
      status,
      isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : true,
    });
    res.status(201).json({ bus });
  })
);

apiRouter.patch(
  '/admin/buses/:busId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const bus = await updateBusAction(collegeId, req.params.busId, {
      registrationNo: typeof req.body?.registrationNo === 'string' ? req.body.registrationNo : undefined,
      fleetNumber: typeof req.body?.fleetNumber === 'string' ? req.body.fleetNumber : undefined,
      publicCode: typeof req.body?.publicCode === 'string' ? req.body.publicCode : undefined,
      capacity: req.body?.capacity !== undefined ? Number(req.body.capacity) : undefined,
      status:
        req.body?.status === 'OPERATIONAL' ||
        req.body?.status === 'MAINTENANCE' ||
        req.body?.status === 'RETIRED'
          ? req.body.status
          : undefined,
      isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : undefined,
    });
    res.json({ bus });
  })
);

apiRouter.delete(
  '/admin/buses/:busId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const result = await deleteBusAction(collegeId, req.params.busId);
    res.json(result);
  })
);

apiRouter.post(
  '/admin/buses/:busId/regenerate-qr',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const bus = await regenerateBusQrAction(collegeId, req.params.busId);
    res.json({ bus });
  })
);

apiRouter.get(
  '/admin/buses/qr-sheet',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = requireScopedCollegeId(req, res);
    if (!collegeId) return;
    const busId = typeof req.query.busId === 'string' ? req.query.busId.trim() : undefined;
    if (busId && !isUuid(busId)) {
      return res.status(400).json({ error: 'Invalid busId parameter.' });
    }
    const configuredAppUrl = process.env.APP_URL?.trim();
    const rawHost = req.get('host') || 'localhost:3000';
    const safeHost = /^[a-zA-Z0-9.:-]+$/.test(rawHost) ? rawHost : 'localhost:3000';
    const originUrl = configuredAppUrl || `${req.protocol}://${safeHost}`;
    const sheet = await getPrintableQrSheetAction(collegeId, originUrl, busId || undefined);
    res.json(sheet);
  })
);

// ---------------------------------------------------------------------------
// Admin RBAC: Schedules, Holiday/Exam Overrides & Substitute Bus Assignment
// ---------------------------------------------------------------------------

apiRouter.get(
  '/admin/schedules',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const items = await listSchedulesAction(collegeId);
    res.json({ schedules: items });
  })
);

apiRouter.post(
  '/admin/schedules',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const direction = req.body?.direction === 'FROM_CAMPUS' ? 'FROM_CAMPUS' : 'TO_CAMPUS';
    const activeDays = Array.isArray(req.body?.activeDays)
      ? req.body.activeDays.map((d: unknown) => Number(d))
      : [];
    const schedule = await createScheduleAction(collegeId, {
      routeId: String(req.body?.routeId ?? ''),
      busId: String(req.body?.busId ?? ''),
      driverId: String(req.body?.driverId ?? ''),
      direction,
      departureTimeIst: String(req.body?.departureTimeIst ?? ''),
      activeDays,
      effectiveFrom: String(req.body?.effectiveFrom ?? ''),
      effectiveTo: req.body?.effectiveTo ? String(req.body.effectiveTo) : null,
      isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : true,
    });
    res.status(201).json({ schedule });
  })
);

apiRouter.patch(
  '/admin/schedules/:scheduleId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const schedule = await updateScheduleAction(collegeId, req.params.scheduleId, {
      routeId: typeof req.body?.routeId === 'string' ? req.body.routeId : undefined,
      busId: typeof req.body?.busId === 'string' ? req.body.busId : undefined,
      driverId: typeof req.body?.driverId === 'string' ? req.body.driverId : undefined,
      direction:
        req.body?.direction === 'FROM_CAMPUS' || req.body?.direction === 'TO_CAMPUS'
          ? req.body.direction
          : undefined,
      departureTimeIst:
        typeof req.body?.departureTimeIst === 'string' ? req.body.departureTimeIst : undefined,
      activeDays: Array.isArray(req.body?.activeDays)
        ? req.body.activeDays.map((d: unknown) => Number(d))
        : undefined,
      effectiveFrom:
        typeof req.body?.effectiveFrom === 'string' ? req.body.effectiveFrom : undefined,
      effectiveTo: req.body?.effectiveTo !== undefined ? req.body.effectiveTo : undefined,
      isActive: req.body?.isActive !== undefined ? Boolean(req.body.isActive) : undefined,
    });
    res.json({ schedule });
  })
);

apiRouter.delete(
  '/admin/schedules/:scheduleId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const result = await deleteScheduleAction(collegeId, req.params.scheduleId);
    res.json(result);
  })
);

apiRouter.get(
  '/admin/overrides',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const items = await listCalendarOverridesAction(collegeId);
    res.json({ overrides: items });
  })
);

apiRouter.post(
  '/admin/overrides',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const rawType = req.body?.overrideType;
    const overrideType =
      rawType === 'EXAM_SPECIAL' || rawType === 'MODIFIED_TIMING' ? rawType : 'HOLIDAY';
    const override = await createCalendarOverrideAction(req.authUser!.id, collegeId, {
      serviceDate: String(req.body?.serviceDate ?? ''),
      overrideType,
      title: String(req.body?.title ?? ''),
      routeId: req.body?.routeId ? String(req.body.routeId) : null,
      scheduleId: req.body?.scheduleId ? String(req.body.scheduleId) : null,
      overrideDepartureTimeIst: req.body?.overrideDepartureTimeIst
        ? String(req.body.overrideDepartureTimeIst)
        : null,
      substituteBusId: req.body?.substituteBusId ? String(req.body.substituteBusId) : null,
      notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
    });
    res.status(201).json({ override });
  })
);

apiRouter.delete(
  '/admin/overrides/:overrideId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const result = await deleteCalendarOverrideAction(collegeId, req.params.overrideId);
    res.json(result);
  })
);

apiRouter.get(
  '/admin/trips',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const serviceDate = typeof req.query.serviceDate === 'string' ? req.query.serviceDate : undefined;
    const data = await listTripsForDateAction(collegeId, serviceDate);
    res.json(data);
  })
);

apiRouter.post(
  '/admin/trips/generate',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const serviceDate = typeof req.body?.serviceDate === 'string' ? req.body.serviceDate : undefined;
    const result = await generateTripsForDateAction(collegeId, serviceDate);
    res.json(result);
  })
);

apiRouter.post(
  '/admin/trips/:tripId/substitute-bus',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const trip = await assignSubstituteBusAction(collegeId, req.params.tripId, {
      actualBusId: String(req.body?.actualBusId ?? ''),
      substituteReason:
        typeof req.body?.substituteReason === 'string' ? req.body.substituteReason : undefined,
      actualDriverId:
        typeof req.body?.actualDriverId === 'string' && req.body.actualDriverId
          ? req.body.actualDriverId
          : undefined,
    });
    res.json({ trip });
  })
);

// ---------------------------------------------------------------------------
// Driver Trip Lifecycle, 15-30s Phone GPS Pings & Early Board Scan Check
// ---------------------------------------------------------------------------

function parseOptionalNumber(val: unknown): number | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : Number.NaN;
}

function parseRequiredNumber(val: unknown): number {
  if (val === undefined || val === null || val === '') return Number.NaN;
  return Number(val);
}

apiRouter.get(
  '/driver/trips',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const serviceDate = typeof req.query.serviceDate === 'string' ? req.query.serviceDate : undefined;
    const data = await listDriverAssignedTripsAction(req.authUser!, serviceDate);
    res.json(data);
  })
);

apiRouter.post(
  '/driver/trips/:tripId/start',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const hasGpsBody =
      req.body?.lat !== undefined ||
      req.body?.lng !== undefined ||
      req.body?.initialGps !== undefined;
    const rawGps = req.body?.initialGps ?? (hasGpsBody ? req.body : undefined);
    const initialGps = rawGps
      ? {
          lat: parseRequiredNumber(rawGps.lat),
          lng: parseRequiredNumber(rawGps.lng),
          accuracyM: parseOptionalNumber(rawGps.accuracyM),
          speedMps: parseOptionalNumber(rawGps.speedMps),
          headingDeg: parseOptionalNumber(rawGps.headingDeg),
        }
      : undefined;

    const result = await startDriverTripAction(req.authUser!, req.params.tripId, initialGps);
    res.json(result);
  })
);

apiRouter.post(
  '/driver/trips/:tripId/complete',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const result = await completeDriverTripAction(req.authUser!, req.params.tripId);
    res.json(result);
  })
);

apiRouter.post(
  '/driver/trips/:tripId/location',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const rawBattery = req.body?.batteryLevel ?? req.body?.battery_level;
    const rawCharging = req.body?.batteryCharging ?? req.body?.battery_charging;
    const rawAge = req.body?.locationAgeSec ?? req.body?.location_age_sec;
    const rawAccuracy = req.body?.accuracyM ?? req.body?.accuracy_m;
    const result = await recordDriverLocationPingAction(req.authUser!, req.params.tripId, {
      lat: parseRequiredNumber(req.body?.lat),
      lng: parseRequiredNumber(req.body?.lng),
      accuracyM: parseOptionalNumber(rawAccuracy),
      speedMps: parseOptionalNumber(req.body?.speedMps ?? req.body?.speed_mps),
      headingDeg: parseOptionalNumber(req.body?.headingDeg ?? req.body?.heading_deg),
      batteryLevel: parseOptionalNumber(rawBattery),
      batteryCharging: typeof rawCharging === 'boolean' ? rawCharging : null,
      locationAgeSec: parseOptionalNumber(rawAge),
      capturedAt:
        typeof req.body?.capturedAt === 'string'
          ? req.body.capturedAt
          : typeof req.body?.recorded_at === 'string'
            ? req.body.recorded_at
            : null,
    });
    res.json(result);
  })
);

apiRouter.post(
  '/driver/trips/:tripId/next-stop',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const stopOrder = parseOptionalNumber(req.body?.stopOrder);
    const result = await advanceDriverNextStopAction(req.authUser!, req.params.tripId, {
      stopOrder: stopOrder !== null && stopOrder !== undefined ? stopOrder : undefined,
      notifyNextStopRiders:
        typeof req.body?.notifyNextStopRiders === 'boolean'
          ? req.body.notifyNextStopRiders
          : undefined,
    });
    res.json(result);
  })
);

apiRouter.get(
  '/driver/trips/:tripId/sos',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const result = await listDriverTripIncidentsAction(req.authUser!, req.params.tripId);
    res.json(result);
  })
);

apiRouter.post(
  '/driver/trips/:tripId/sos',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const result = await triggerDriverSosAction(req.authUser!, req.params.tripId, {
      type: typeof req.body?.type === 'string' ? req.body.type : undefined,
      severity: typeof req.body?.severity === 'string' ? req.body.severity : undefined,
      description: typeof req.body?.description === 'string' ? req.body.description : '',
      lat: parseOptionalNumber(req.body?.lat),
      lng: parseOptionalNumber(req.body?.lng),
    });
    res.status(201).json(result);
  })
);

apiRouter.post(
  '/driver/sos/:incidentId/resolve',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const resolutionNotes =
      typeof req.body?.resolutionNotes === 'string' ? req.body.resolutionNotes : undefined;
    const result = await resolveDriverIncidentAction(
      req.authUser!,
      req.params.incidentId,
      resolutionNotes
    );
    res.json(result);
  })
);

apiRouter.post(
  '/boarding/scan-precheck',
  requireAuth(['STUDENT', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const busPublicCode =
      typeof req.body?.busPublicCode === 'string' ? req.body.busPublicCode : '';
    const qrVersion =
      req.body?.qrVersion !== undefined && req.body?.qrVersion !== null
        ? Number(req.body.qrVersion)
        : null;
    if (qrVersion !== null && !Number.isInteger(qrVersion)) {
      return res.status(400).json({ error: 'qrVersion must be an integer.' });
    }
    const result = await checkEarlyBoardScanAction(req.authUser!, {
      busPublicCode,
      qrVersion,
    });
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Live Map Read API for Assigned Riders (Student / Parent / Driver / Admin)
// ---------------------------------------------------------------------------

apiRouter.get(
  '/live/trips',
  requireAuth(['STUDENT', 'PARENT', 'DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const serviceDate = typeof req.query.serviceDate === 'string' ? req.query.serviceDate : undefined;
    const data = await getLiveTripsForUserAction(req.authUser!, { serviceDate });
    res.json(data);
  })
);

apiRouter.get(
  '/live/trips/:tripId',
  requireAuth(['STUDENT', 'PARENT', 'DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const serviceDate = typeof req.query.serviceDate === 'string' ? req.query.serviceDate : undefined;
    const data = await getLiveTripsForUserAction(req.authUser!, {
      serviceDate,
      tripId: req.params.tripId,
    });
    res.json(data);
  })
);

apiRouter.get(
  '/trips/:tripId/track',
  requireAuth(['ADMIN', 'PARENT', 'DRIVER']),
  asyncHandler(async (req, res) => {
    const data = await getTripTrackHistoryAction(req.authUser!, req.params.tripId);
    res.json(data);
  })
);

// ---------------------------------------------------------------------------
// Student Location Fusion Endpoints (Consent + Boarded-Only + Stub)
// ---------------------------------------------------------------------------

apiRouter.get(
  '/student/location-fusion/consent',
  requireAuth('STUDENT'),
  asyncHandler(async (req, res) => {
    const result = await getStudentFusionConsentAction(req.authUser!.id);
    res.json(result);
  })
);

apiRouter.put(
  '/student/location-fusion/consent',
  requireAuth('STUDENT'),
  asyncHandler(async (req, res) => {
    if (typeof req.body?.consent !== 'boolean') {
      return res.status(400).json({ error: 'consent must be a boolean.' });
    }
    const result = await updateStudentFusionConsentAction(req.authUser!.id, req.body.consent);
    res.json(result);
  })
);

apiRouter.post(
  '/student/location-fusion/ping',
  requireAuth('STUDENT'),
  asyncHandler(async (req, res) => {
    const result = await submitStudentLocationFusionPingAction(req.authUser!.id, {
      tripId: typeof req.body?.tripId === 'string' ? req.body.tripId : '',
      lat: parseRequiredNumber(req.body?.lat),
      lng: parseRequiredNumber(req.body?.lng),
      accuracyM: parseOptionalNumber(req.body?.accuracyM),
      speedMps: parseOptionalNumber(req.body?.speedMps),
      capturedAt: typeof req.body?.capturedAt === 'string' ? req.body.capturedAt : null,
    });
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Boarding via Permanent Bus QR / Short Code, Driver Roster & Audited Manual Board
// ---------------------------------------------------------------------------

apiRouter.post(
  '/board/scan',
  requireAuth('STUDENT'),
  asyncHandler(async (req, res) => {
    const result = await scanBoardTripAction(req.authUser!, {
      codeOrPayload: typeof req.body?.codeOrPayload === 'string' ? req.body.codeOrPayload : null,
      busPublicCode: typeof req.body?.busPublicCode === 'string' ? req.body.busPublicCode : null,
      qrPayload: typeof req.body?.qrPayload === 'string' ? req.body.qrPayload : null,
      qrVersion: parseOptionalNumber(req.body?.qrVersion) ?? null,
      method:
        req.body?.method === 'QR_SCAN' || req.body?.method === 'SHORT_CODE'
          ? req.body.method
          : null,
      studentLat: parseOptionalNumber(req.body?.studentLat) ?? null,
      studentLng: parseOptionalNumber(req.body?.studentLng) ?? null,
      enforceCapacityHardStop:
        typeof req.body?.enforceCapacityHardStop === 'boolean'
          ? req.body.enforceCapacityHardStop
          : undefined,
    });
    res.json(result);
  })
);

apiRouter.get(
  '/driver/trips/:tripId/roster',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const data = await getDriverTripRosterAction(req.authUser!, req.params.tripId);
    res.json(data);
  })
);

apiRouter.post(
  '/driver/trips/:tripId/manual-board',
  requireAuth(['DRIVER', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const result = await manualDriverMarkBoardedAction(req.authUser!, req.params.tripId, {
      studentId: typeof req.body?.studentId === 'string' ? req.body.studentId : undefined,
      rollNumber: typeof req.body?.rollNumber === 'string' ? req.body.rollNumber : undefined,
      auditNotes: typeof req.body?.auditNotes === 'string' ? req.body.auditNotes : '',
      enforceCapacityHardStop:
        typeof req.body?.enforceCapacityHardStop === 'boolean'
          ? req.body.enforceCapacityHardStop
          : undefined,
    });
    res.json(result);
  })
);

apiRouter.get(
  '/admin/boarding-policy',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const policy = await getCollegeBoardingPolicyAction(collegeId);
    res.json({ policy });
  })
);

apiRouter.patch(
  '/admin/boarding-policy',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const policy = await updateCollegeBoardingPolicyAction(collegeId, {
      enforceCapacityHardStop:
        typeof req.body?.enforceCapacityHardStop === 'boolean'
          ? req.body.enforceCapacityHardStop
          : undefined,
      requireBoardingProximity:
        typeof req.body?.requireBoardingProximity === 'boolean'
          ? req.body.requireBoardingProximity
          : undefined,
      defaultProximityRadiusM:
        req.body?.defaultProximityRadiusM !== undefined
          ? Number(req.body.defaultProximityRadiusM)
          : undefined,
      defaultBoardingGraceMinutes:
        req.body?.defaultBoardingGraceMinutes !== undefined
          ? Number(req.body.defaultBoardingGraceMinutes)
          : undefined,
    });
    res.json({ policy });
  })
);

// ---------------------------------------------------------------------------
// Student Absent-Today & Student / Parent Boarding Status
// ---------------------------------------------------------------------------

apiRouter.get(
  '/student/absences',
  requireAuth(['STUDENT', 'PARENT', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const studentId = typeof req.query.studentId === 'string' ? req.query.studentId : undefined;
    const serviceDate = typeof req.query.serviceDate === 'string' ? req.query.serviceDate : undefined;
    const result = await listStudentAbsencesAction(req.authUser!, { studentId, serviceDate });
    res.json(result);
  })
);

apiRouter.post(
  '/student/absences',
  requireAuth(['STUDENT', 'PARENT', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const scope =
      req.body?.scope === 'TO_CAMPUS' || req.body?.scope === 'FROM_CAMPUS'
        ? req.body.scope
        : 'BOTH';
    const result = await markStudentAbsentTodayAction(req.authUser!, {
      studentId: typeof req.body?.studentId === 'string' ? req.body.studentId : undefined,
      serviceDate: typeof req.body?.serviceDate === 'string' ? req.body.serviceDate : undefined,
      scope,
      reason: typeof req.body?.reason === 'string' ? req.body.reason : null,
    });
    res.status(201).json(result);
  })
);

apiRouter.delete(
  '/student/absences/:absenceId',
  requireAuth(['STUDENT', 'PARENT', 'ADMIN']),
  asyncHandler(async (req, res) => {
    const result = await revokeStudentAbsenceAction(req.authUser!, req.params.absenceId);
    res.json(result);
  })
);

apiRouter.get(
  '/student/boarding-status',
  requireAuth('STUDENT'),
  asyncHandler(async (req, res) => {
    const serviceDate = typeof req.query.serviceDate === 'string' ? req.query.serviceDate : undefined;
    const result = await getStudentOwnBoardingStatusAction(req.authUser!, serviceDate);
    res.json(result);
  })
);

apiRouter.get(
  '/parent/boarding-status',
  requireAuth('PARENT'),
  asyncHandler(async (req, res) => {
    const serviceDate = typeof req.query.serviceDate === 'string' ? req.query.serviceDate : undefined;
    const result = await getParentBoardingStatusAction(req.authUser!, serviceDate);
    res.json(result);
  })
);

apiRouter.get(
  '/parent/boarding-history',
  requireAuth('PARENT'),
  asyncHandler(async (req, res) => {
    const studentId = typeof req.query.studentId === 'string' ? req.query.studentId : undefined;
    const days = req.query.days !== undefined ? Number(req.query.days) : undefined;
    const result = await getParentBoardingHistoryAction(req.authUser!, { studentId, days });
    res.json(result);
  })
);

apiRouter.get(
  '/rider/preferences',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const result = await getRiderPreferencesAction(req.authUser!);
    res.json(result);
  })
);

apiRouter.patch(
  '/rider/preferences',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const result = await updateRiderPreferencesAction(req.authUser!, {
      favoriteRouteId:
        req.body?.favoriteRouteId !== undefined ? req.body.favoriteRouteId : undefined,
      stopAlarmEnabled:
        req.body?.stopAlarmEnabled !== undefined ? req.body.stopAlarmEnabled : undefined,
      stopAlarmLeadMinutes:
        req.body?.stopAlarmLeadMinutes !== undefined ? req.body.stopAlarmLeadMinutes : undefined,
    });
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Notifications: Inbox, FCM Push Token, Quiet Hours & Event Dispatch
// ---------------------------------------------------------------------------

apiRouter.get(
  '/notifications',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const data = await listUserNotificationsAction(req.authUser!.id);
    res.json(data);
  })
);

apiRouter.post(
  '/notifications/token',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const fcmToken = typeof req.body?.fcmToken === 'string' ? req.body.fcmToken : '';
    const result = await registerFcmTokenAction(req.authUser!.id, fcmToken);
    res.json(result);
  })
);

apiRouter.delete(
  '/notifications/token',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const result = await unregisterFcmTokenAction(req.authUser!.id);
    res.json(result);
  })
);

apiRouter.patch(
  '/notifications/preferences',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const result = await updateNotificationPreferencesAction(req.authUser!.id, {
      pushEnabled: typeof req.body?.pushEnabled === 'boolean' ? req.body.pushEnabled : undefined,
      quietHoursEnabled:
        typeof req.body?.quietHoursEnabled === 'boolean' ? req.body.quietHoursEnabled : undefined,
      quietHoursStartIst:
        typeof req.body?.quietHoursStartIst === 'string' ? req.body.quietHoursStartIst : undefined,
      quietHoursEndIst:
        typeof req.body?.quietHoursEndIst === 'string' ? req.body.quietHoursEndIst : undefined,
    });
    res.json(result);
  })
);

apiRouter.post(
  '/notifications/:notificationId/read',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const result = await markNotificationReadAction(req.authUser!.id, req.params.notificationId);
    res.json(result);
  })
);

apiRouter.post(
  '/notifications/events',
  requireAuth(['ADMIN', 'DRIVER']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    const rawPriority = req.body?.priority;
    const priority =
      rawPriority === 'HIGH' || rawPriority === 'CRITICAL' || rawPriority === 'LOW'
        ? rawPriority
        : 'NORMAL';
    const rawAudience = req.body?.audience;
    const audience =
      rawAudience === 'ALL_COLLEGE' ||
      rawAudience === 'ROUTE' ||
      rawAudience === 'STUDENTS' ||
      rawAudience === 'PARENTS' ||
      rawAudience === 'DRIVERS'
        ? rawAudience
        : undefined;

    const isAdminCaller =
      req.authUser!.roles.some((r) => r.roleCode === 'ADMIN') || req.authUser!.role === 'ADMIN';

    const result = await dispatchNotificationEventAction(req.authUser!, {
      collegeId: collegeId || undefined,
      event: typeof req.body?.event === 'string' ? req.body.event : '',
      tripId: typeof req.body?.tripId === 'string' ? req.body.tripId : null,
      routeId: typeof req.body?.routeId === 'string' ? req.body.routeId : null,
      stopId: typeof req.body?.stopId === 'string' ? req.body.stopId : null,
      studentId: typeof req.body?.studentId === 'string' ? req.body.studentId : null,
      audience,
      priority,
      delayMinutes:
        req.body?.delayMinutes !== undefined && req.body?.delayMinutes !== ''
          ? Number(req.body.delayMinutes)
          : undefined,
      etaMinutes:
        req.body?.etaMinutes !== undefined && req.body?.etaMinutes !== ''
          ? Number(req.body.etaMinutes)
          : undefined,
      reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
      title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      body: typeof req.body?.body === 'string' ? req.body.body : undefined,
      bypassQuietHours: isAdminCaller ? Boolean(req.body?.bypassQuietHours) : false,
    });
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Admin Operations: Fleet Map, Broadcasts, SOS Inbox, Docs & Reports/Analytics
// ---------------------------------------------------------------------------

apiRouter.get(
  '/admin/fleet-map',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const serviceDate = typeof req.query.serviceDate === 'string' ? req.query.serviceDate : undefined;
    const data = await getAdminFleetOverviewAction(collegeId, serviceDate);
    res.json(data);
  })
);

apiRouter.get(
  '/admin/broadcasts',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 30;
    const data = await listAdminBroadcastHistoryAction(
      collegeId,
      Number.isFinite(limit) ? limit : 30
    );
    res.json(data);
  })
);

apiRouter.get(
  '/admin/incidents',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const severity = typeof req.query.severity === 'string' ? req.query.severity : undefined;
    const data = await listAdminIncidentsAction(collegeId, { status, severity });
    res.json(data);
  })
);

apiRouter.post(
  '/admin/incidents/:incidentId/acknowledge',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const result = await updateAdminIncidentStatusAction(
      req.authUser!,
      collegeId,
      req.params.incidentId,
      { action: 'ACKNOWLEDGE' }
    );
    res.json(result);
  })
);

apiRouter.post(
  '/admin/incidents/:incidentId/resolve',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const result = await updateAdminIncidentStatusAction(
      req.authUser!,
      collegeId,
      req.params.incidentId,
      {
        action: 'RESOLVE',
        resolutionNotes:
          typeof req.body?.resolutionNotes === 'string' ? req.body.resolutionNotes : undefined,
      }
    );
    res.json(result);
  })
);

apiRouter.post(
  '/admin/incidents/:incidentId/false-alarm',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const result = await updateAdminIncidentStatusAction(
      req.authUser!,
      collegeId,
      req.params.incidentId,
      {
        action: 'FALSE_ALARM',
        resolutionNotes:
          typeof req.body?.resolutionNotes === 'string' ? req.body.resolutionNotes : undefined,
      }
    );
    res.json(result);
  })
);

apiRouter.get(
  '/admin/documents',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const data = await listDocumentExpiriesAction(collegeId);
    res.json(data);
  })
);

apiRouter.post(
  '/admin/documents',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const result = await upsertDocumentExpiryAction(req.authUser!.id, collegeId, null, {
      busId: typeof req.body?.busId === 'string' ? req.body.busId : null,
      driverId: typeof req.body?.driverId === 'string' ? req.body.driverId : null,
      documentType: String(req.body?.documentType ?? ''),
      documentNumber: typeof req.body?.documentNumber === 'string' ? req.body.documentNumber : null,
      issuedDate: typeof req.body?.issuedDate === 'string' ? req.body.issuedDate : null,
      expiryDate: String(req.body?.expiryDate ?? ''),
      alertBeforeDays:
        req.body?.alertBeforeDays !== undefined ? Number(req.body.alertBeforeDays) : undefined,
      documentUrl: typeof req.body?.documentUrl === 'string' ? req.body.documentUrl : null,
    });
    res.status(201).json(result);
  })
);

apiRouter.patch(
  '/admin/documents/:docId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const result = await upsertDocumentExpiryAction(req.authUser!.id, collegeId, req.params.docId, {
      busId: typeof req.body?.busId === 'string' ? req.body.busId : null,
      driverId: typeof req.body?.driverId === 'string' ? req.body.driverId : null,
      documentType: String(req.body?.documentType ?? ''),
      documentNumber: typeof req.body?.documentNumber === 'string' ? req.body.documentNumber : null,
      issuedDate: typeof req.body?.issuedDate === 'string' ? req.body.issuedDate : null,
      expiryDate: String(req.body?.expiryDate ?? ''),
      alertBeforeDays:
        req.body?.alertBeforeDays !== undefined ? Number(req.body.alertBeforeDays) : undefined,
      documentUrl: typeof req.body?.documentUrl === 'string' ? req.body.documentUrl : null,
    });
    res.json(result);
  })
);

apiRouter.delete(
  '/admin/documents/:docId',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const result = await deleteDocumentExpiryAction(collegeId, req.params.docId);
    res.json(result);
  })
);

apiRouter.post(
  '/admin/documents/remind-due',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const result = await sendDocumentExpiryRemindersAction(collegeId);
    res.json(result);
  })
);

apiRouter.post(
  '/admin/documents/:docId/remind',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const result = await sendDocumentExpiryRemindersAction(collegeId, req.params.docId);
    res.json(result);
  })
);

apiRouter.get(
  '/admin/reports',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined;
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate : undefined;
    const routeId = typeof req.query.routeId === 'string' ? req.query.routeId : undefined;
    const data = await getAdminReportsAndAnalyticsAction(collegeId, {
      fromDate,
      toDate,
      routeId,
    });
    res.json(data);
  })
);

apiRouter.post(
  '/admin/trips/:tripId/evaluate-not-boarded',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const result = await evaluateNotBoardedAlertsForTripAction(collegeId, req.params.tripId);
    res.json({ ok: true, ...result });
  })
);

apiRouter.get(
  '/admin/attendance/export',
  requireAuth(),
  requireRole(['ADMIN']),
  asyncHandler(async (req, res) => {
    const collegeId = getScopedCollegeId(req);
    if (!collegeId) {
      return res.status(400).json({ error: 'collegeId is required.' });
    }
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined;
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate : undefined;
    const routeId = typeof req.query.routeId === 'string' ? req.query.routeId : undefined;
    const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'json';

    const data = await exportAdminAttendanceAction(collegeId, { fromDate, toDate, routeId });
    if (format === 'csv') {
      const csv = formatAttendanceCsv(data.rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="hyduni-attendance-${data.filters.fromDate}-to-${data.filters.toDate}.csv"`
      );
      return res.status(200).send(csv);
    }

    res.json(data);
  })
);

// ---------------------------------------------------------------------------
// Centralized API Error Handler (Sanitized)
// ---------------------------------------------------------------------------

apiRouter.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (isAppError(err)) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }
  console.error('Unhandled API error:', err);
  return res.status(500).json({ error: 'Internal server error. Please try again.' });
});
