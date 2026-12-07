import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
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
  users,
} from '../../db/schema.ts';
import {
  computeStopBoardingWindow,
  resolveBoardingGraceMinutes,
} from '../../domain/boardingWindow.ts';
import {
  AbsenceScope,
  BoardingMethod,
  BoardingRejectionReason,
  BusStatus,
  PassStatus,
  TripDirection,
  TripStatus,
} from '../../domain/enums.ts';
import {
  evaluateBoardingEligibility,
  isStudentMarkedAbsentForTrip,
  toIstDateString,
} from '../../domain/invariants.ts';
import { evaluateGpsFreshness } from '../../domain/telemetry.ts';
import type { AuthenticatedUser } from '../auth/session.ts';
import { AppError } from '../errors.ts';
import { notifyParentsOnBoardingEvent } from './notificationActions.ts';

async function resolveStudentStopWindow(params: {
  routeId: string;
  scheduledStartAt: Date;
  assignedStopId: string | null;
  collegeDefaultGrace: number;
}) {
  const [[routeRow], [routeStopRow]] = await Promise.all([
    db
      .select({ boardingGraceMinutesOverride: routes.boardingGraceMinutesOverride })
      .from(routes)
      .where(eq(routes.id, params.routeId))
      .limit(1),
    params.assignedStopId
      ? db
          .select({ offsetMinutesFromStart: routeStops.offsetMinutesFromStart })
          .from(routeStops)
          .where(
            and(
              eq(routeStops.routeId, params.routeId),
              eq(routeStops.stopId, params.assignedStopId)
            )
          )
          .limit(1)
      : Promise.resolve([]),
  ]);

  const graceMinutes = resolveBoardingGraceMinutes(
    routeRow?.boardingGraceMinutesOverride,
    params.collegeDefaultGrace
  );

  return computeStopBoardingWindow({
    scheduledStartAt: params.scheduledStartAt,
    stopOffsetMinutes: routeStopRow?.offsetMinutesFromStart ?? 0,
    graceMinutes,
  });
}

function isAdminForCollege(authUser: AuthenticatedUser, collegeId: string): boolean {
  return (
    authUser.roles.some((r) => r.roleCode === 'ADMIN' && r.collegeId === collegeId) ||
    (authUser.role === 'ADMIN' && authUser.status === 'APPROVED')
  );
}

function validateOptionalCoordinates(
  lat?: number | null,
  lng?: number | null
): { lat: number; lng: number } | null {
  if (lat === undefined || lat === null || lng === undefined || lng === null) {
    return null;
  }
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new AppError(400, 'INVALID_COORDINATES', 'Student GPS coordinates must be valid WGS84 numbers.');
  }
  return { lat, lng };
}

export function parseBusScanInput(raw: {
  codeOrPayload?: string | null;
  busPublicCode?: string | null;
  qrPayload?: string | null;
  qrVersion?: number | null;
  method?: 'QR_SCAN' | 'SHORT_CODE' | null;
}): {
  publicCode: string;
  qrVersion: number | null;
  method: BoardingMethod;
} {
  const candidate = (raw.qrPayload || raw.codeOrPayload || raw.busPublicCode || '').trim();
  if (!candidate) {
    throw new AppError(400, 'MISSING_BUS_CODE', 'Enter a bus short code or scan a bus QR code.');
  }

  let extractedCode = candidate;
  let extractedVersion: number | null =
    raw.qrVersion !== undefined && raw.qrVersion !== null && Number.isFinite(Number(raw.qrVersion))
      ? Number(raw.qrVersion)
      : null;
  let detectedQrPayload = false;

  if (candidate.includes('code=') || candidate.startsWith('http://') || candidate.startsWith('https://') || candidate.startsWith('/')) {
    try {
      const parsedUrl = candidate.startsWith('http://') || candidate.startsWith('https://')
        ? new URL(candidate)
        : new URL(candidate.startsWith('/') ? candidate : `/${candidate}`, 'http://localhost');
      const codeParam = parsedUrl.searchParams.get('code');
      const versionParam = parsedUrl.searchParams.get('v');
      if (codeParam) {
        extractedCode = codeParam;
        detectedQrPayload = true;
      }
      if (versionParam !== null && versionParam.trim() !== '') {
        const parsedV = Number(versionParam);
        if (!Number.isInteger(parsedV) || parsedV < 1) {
          throw new AppError(400, 'INVALID_QR_VERSION', 'QR version in payload must be a positive integer.');
        }
        extractedVersion = parsedV;
        detectedQrPayload = true;
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
    }
  }

  const publicCode = extractedCode.trim().toUpperCase();
  if (!publicCode || publicCode.length > 16 || !/^[A-Z0-9-]+$/.test(publicCode)) {
    throw new AppError(
      400,
      'INVALID_BUS_CODE',
      'Bus code must contain only letters, digits, or hyphens (e.g. CBIT-B01).'
    );
  }

  const method =
    raw.method === 'QR_SCAN' || detectedQrPayload || extractedVersion !== null
      ? BoardingMethod.QR_SCAN
      : BoardingMethod.SHORT_CODE;

  return {
    publicCode,
    qrVersion: extractedVersion,
    method,
  };
}

function rejectionReasonToHttp(reason: BoardingRejectionReason): {
  statusCode: number;
  message: string;
} {
  switch (reason) {
    case BoardingRejectionReason.TRIP_NOT_ACTIVE:
      return { statusCode: 409, message: 'This trip is not currently ACTIVE.' };
    case BoardingRejectionReason.BUS_MISMATCH:
      return { statusCode: 409, message: 'Scanned bus does not match the active trip assignment.' };
    case BoardingRejectionReason.QR_VERSION_STALE:
      return {
        statusCode: 409,
        message: 'This printed QR sticker is outdated. Scan the updated bus sticker or enter the bus short code.',
      };
    case BoardingRejectionReason.PASS_EXPIRED_OR_SUSPENDED:
      return { statusCode: 403, message: 'Your student bus pass is suspended or expired.' };
    case BoardingRejectionReason.STUDENT_INELIGIBLE:
      return { statusCode: 403, message: 'You are not assigned to this bus route.' };
    case BoardingRejectionReason.WRONG_COLLEGE:
      return { statusCode: 403, message: 'This bus belongs to a different college campus.' };
    case BoardingRejectionReason.ALREADY_BOARDED:
      return { statusCode: 409, message: 'Already boarded on this trip (one boarding allowed per trip).' };
    case BoardingRejectionReason.BUS_AT_CAPACITY:
      return {
        statusCode: 409,
        message: 'Bus has reached full seated capacity (capacity hard-stop enabled).',
      };
    case BoardingRejectionReason.GPS_STALE:
      return { statusCode: 409, message: 'Driver phone GPS is stale and strict proximity check is enabled.' };
    case BoardingRejectionReason.PROXIMITY_FAILED:
      return { statusCode: 403, message: 'You appear too far from the bus GPS location to board.' };
    default:
      return { statusCode: 400, message: 'Boarding request rejected.' };
  }
}

async function autoRevokeCoveringAbsences(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  studentId: string,
  serviceDate: string,
  direction: 'TO_CAMPUS' | 'FROM_CAMPUS',
  now: Date
): Promise<boolean> {
  const scopes = direction === 'TO_CAMPUS' ? ['TO_CAMPUS', 'BOTH'] as const : ['FROM_CAMPUS', 'BOTH'] as const;
  const updated = await tx
    .update(studentAbsences)
    .set({ revokedAt: now })
    .where(
      and(
        eq(studentAbsences.studentId, studentId),
        eq(studentAbsences.serviceDate, serviceDate),
        inArray(studentAbsences.scope, [...scopes]),
        isNull(studentAbsences.revokedAt)
      )
    )
    .returning({ id: studentAbsences.id });
  return updated.length > 0;
}

// ---------------------------------------------------------------------------
// POST /api/board/scan — Permanent Bus QR / Short Code Boarding
// ---------------------------------------------------------------------------

export async function scanBoardTripAction(
  authUser: AuthenticatedUser,
  input: {
    codeOrPayload?: string | null;
    busPublicCode?: string | null;
    qrPayload?: string | null;
    qrVersion?: number | null;
    method?: 'QR_SCAN' | 'SHORT_CODE' | null;
    studentLat?: number | null;
    studentLng?: number | null;
    enforceCapacityHardStop?: boolean;
  }
) {
  const parsed = parseBusScanInput(input);
  const studentLocation = validateOptionalCoordinates(input.studentLat, input.studentLng);

  try {
    const [student] = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, authUser.id))
      .limit(1);

    if (!student) {
      throw new AppError(403, 'STUDENT_PROFILE_MISSING', 'A student profile is required to board.');
    }
    if (student.approvalStatus !== 'APPROVED') {
      throw new AppError(403, 'STUDENT_NOT_APPROVED', 'Your student onboarding is still pending admin approval.');
    }

    const [busRow] = await db
      .select()
      .from(buses)
      .where(eq(buses.publicCode, parsed.publicCode))
      .limit(1);

    if (!busRow || !busRow.isActive) {
      throw new AppError(404, 'BUS_NOT_FOUND', `No active bus found for code ${parsed.publicCode}.`);
    }

    const [college] = await db
      .select()
      .from(colleges)
      .where(eq(colleges.id, busRow.collegeId))
      .limit(1);

    if (!college) {
      throw new AppError(404, 'COLLEGE_NOT_FOUND', 'College configuration not found for this bus.');
    }

    const todayIst = toIstDateString();
    const busTripsToday = await db
      .select({
        id: trips.id,
        status: trips.status,
        routeId: trips.routeId,
        scheduledStartAt: trips.scheduledStartAt,
        routeCode: routes.code,
        routeName: routes.name,
      })
      .from(trips)
      .innerJoin(routes, eq(trips.routeId, routes.id))
      .where(and(eq(trips.actualBusId, busRow.id), eq(trips.serviceDate, todayIst)))
      .orderBy(asc(trips.scheduledStartAt));

    const activeTripCandidate = busTripsToday.find((t) => t.status === 'ACTIVE');
    if (!activeTripCandidate) {
      const scheduledTrip = busTripsToday.find((t) => t.status === 'SCHEDULED');
      if (scheduledTrip) {
        const scheduledIst = new Date(scheduledTrip.scheduledStartAt).toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
        });
        throw new AppError(
          409,
          'TRIP_NOT_STARTED',
          `Trip not started yet for bus ${busRow.fleetNumber} (${scheduledTrip.routeCode} at ${scheduledIst} IST). Ask the driver to start the trip before boarding.`
        );
      }
      throw new AppError(
        404,
        'NO_ACTIVE_TRIP',
        `No active trip is running on bus ${busRow.fleetNumber} right now.`
      );
    }

    const now = new Date();
    const hardStopFlag =
      input.enforceCapacityHardStop !== undefined
        ? Boolean(input.enforceCapacityHardStop)
        : college.enforceCapacityHardStop;

    const txOutcome = await db.transaction(async (tx) => {
      const [lockedTrip] = await tx
        .select()
        .from(trips)
        .where(eq(trips.id, activeTripCandidate.id))
        .for('update');

      if (!lockedTrip) {
        throw new AppError(404, 'TRIP_NOT_FOUND', 'Active trip could not be loaded.');
      }

      const [existingBoarded] = await tx
        .select({ id: boardingRecords.id })
        .from(boardingRecords)
        .where(
          and(
            eq(boardingRecords.tripId, lockedTrip.id),
            eq(boardingRecords.studentId, student.id),
            eq(boardingRecords.status, 'BOARDED')
          )
        )
        .limit(1);

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(boardingRecords)
        .where(and(eq(boardingRecords.tripId, lockedTrip.id), eq(boardingRecords.status, 'BOARDED')));

      const currentBoardedCount = countRow?.count ?? 0;

      const evalResult = evaluateBoardingEligibility({
        college: {
          id: college.id,
          defaultProximityRadiusM: college.defaultProximityRadiusM,
          requireBoardingProximity: college.requireBoardingProximity,
          enforceCapacityHardStop: hardStopFlag,
        },
        bus: {
          id: busRow.id,
          collegeId: busRow.collegeId,
          publicCode: busRow.publicCode,
          qrVersion: busRow.qrVersion,
          capacity: busRow.capacity,
          status: busRow.status as BusStatus,
          isActive: busRow.isActive,
        },
        trip: {
          id: lockedTrip.id,
          collegeId: lockedTrip.collegeId,
          routeId: lockedTrip.routeId,
          actualBusId: lockedTrip.actualBusId,
          status: lockedTrip.status as TripStatus,
          lastLat: lockedTrip.lastLat !== null ? Number(lockedTrip.lastLat) : null,
          lastLng: lockedTrip.lastLng !== null ? Number(lockedTrip.lastLng) : null,
          lastGpsAt: lockedTrip.lastGpsAt ? lockedTrip.lastGpsAt.toISOString() : null,
        },
        student: {
          id: student.id,
          collegeId: student.collegeId,
          assignedRouteId: student.assignedRouteId,
          passStatus: student.passStatus as PassStatus,
          passValidUntil: student.passValidUntil,
          allowAnyRouteFallback: student.allowAnyRouteFallback,
        },
        method: parsed.method,
        scannedQrVersion: parsed.qrVersion,
        alreadyBoardedOnTrip: Boolean(existingBoarded),
        currentBoardedCount,
        enforceCapacityHardStop: hardStopFlag,
        studentLocation,
        now,
      });

      if (!evalResult.allowed) {
        const rejectionReason = evalResult.reason ?? BoardingRejectionReason.STUDENT_INELIGIBLE;
        await tx.insert(boardingRecords).values({
          collegeId: lockedTrip.collegeId,
          tripId: lockedTrip.id,
          studentId: student.id,
          busId: busRow.id,
          stopId: student.assignedStopId,
          method: parsed.method,
          scannedPublicCode: parsed.publicCode,
          scannedQrVersion: parsed.qrVersion,
          status: 'REJECTED',
          rejectionReason,
          studentLat: studentLocation ? studentLocation.lat.toFixed(6) : null,
          studentLng: studentLocation ? studentLocation.lng.toFixed(6) : null,
          busLat: lockedTrip.lastLat,
          busLng: lockedTrip.lastLng,
          distanceToBusM: evalResult.distanceToBusM ?? null,
          proximityVerified: evalResult.proximityVerified,
          auditNotes: `Scan rejected (${evalResult.proximityStatus})`,
          recordedByUserId: authUser.id,
          boardedAt: now,
        });

        return {
          allowed: false as const,
          rejectionReason,
          evalResult,
        };
      }

      const stopWindow = await resolveStudentStopWindow({
        routeId: lockedTrip.routeId,
        scheduledStartAt: lockedTrip.scheduledStartAt,
        assignedStopId: student.assignedStopId,
        collegeDefaultGrace: college.defaultBoardingGraceMinutes,
      });
      const isBoardedLate = now.getTime() > stopWindow.windowEndAt.getTime();

      const [inserted] = await tx
        .insert(boardingRecords)
        .values({
          collegeId: lockedTrip.collegeId,
          tripId: lockedTrip.id,
          studentId: student.id,
          busId: busRow.id,
          stopId: student.assignedStopId,
          method: parsed.method,
          scannedPublicCode: parsed.publicCode,
          scannedQrVersion: parsed.qrVersion,
          status: 'BOARDED',
          studentLat: studentLocation ? studentLocation.lat.toFixed(6) : null,
          studentLng: studentLocation ? studentLocation.lng.toFixed(6) : null,
          busLat: lockedTrip.lastLat,
          busLng: lockedTrip.lastLng,
          distanceToBusM: evalResult.distanceToBusM ?? null,
          proximityVerified: evalResult.proximityVerified,
          isBoardedLate,
          expectedWindowEndAt: stopWindow.windowEndAt,
          auditNotes: evalResult.capacityWarning
            ? `Capacity warning: boarded count ${currentBoardedCount + 1}/${busRow.capacity}`
            : null,
          recordedByUserId: authUser.id,
          boardedAt: now,
        })
        .returning();

      const autoRevokedAbsence = await autoRevokeCoveringAbsences(
        tx,
        student.id,
        lockedTrip.serviceDate,
        lockedTrip.direction,
        now
      );

      return {
        allowed: true as const,
        boardingRecord: inserted,
        trip: lockedTrip,
        evalResult,
        boardedCount: currentBoardedCount + 1,
        autoRevokedAbsence,
      };
    });

    if (!txOutcome.allowed) {
      const http = rejectionReasonToHttp(txOutcome.rejectionReason);
      throw new AppError(http.statusCode, txOutcome.rejectionReason, http.message);
    }

    void notifyParentsOnBoardingEvent({
      collegeId: busRow.collegeId,
      tripId: txOutcome.trip.id,
      routeId: txOutcome.trip.routeId,
      studentId: student.id,
      studentUserId: student.userId,
      busFleetNumber: busRow.fleetNumber,
      routeCode: activeTripCandidate.routeCode,
      scheduledStartAt: txOutcome.trip.scheduledStartAt,
      boardedAt: txOutcome.boardingRecord.boardedAt,
      isBoardedLate: txOutcome.boardingRecord.isBoardedLate,
    }).catch((err) => console.error('Boarding push hook error:', err));

    return {
      ok: true,
      boardingRecord: {
        id: txOutcome.boardingRecord.id,
        tripId: txOutcome.boardingRecord.tripId,
        studentId: txOutcome.boardingRecord.studentId,
        busId: txOutcome.boardingRecord.busId,
        method: txOutcome.boardingRecord.method,
        status: txOutcome.boardingRecord.status,
        scannedPublicCode: txOutcome.boardingRecord.scannedPublicCode,
        scannedQrVersion: txOutcome.boardingRecord.scannedQrVersion,
        distanceToBusM: txOutcome.boardingRecord.distanceToBusM,
        proximityVerified: txOutcome.boardingRecord.proximityVerified,
        isBoardedLate: txOutcome.boardingRecord.isBoardedLate,
        boardedAt: txOutcome.boardingRecord.boardedAt,
      },
      trip: {
        id: txOutcome.trip.id,
        serviceDate: txOutcome.trip.serviceDate,
        direction: txOutcome.trip.direction,
        routeCode: activeTripCandidate.routeCode,
        routeName: activeTripCandidate.routeName,
      },
      bus: {
        id: busRow.id,
        fleetNumber: busRow.fleetNumber,
        publicCode: busRow.publicCode,
        capacity: busRow.capacity,
      },
      proximity: {
        status: txOutcome.evalResult.proximityStatus,
        distanceToBusM: txOutcome.evalResult.distanceToBusM ?? null,
        proximityVerified: txOutcome.evalResult.proximityVerified,
        softWarning:
          txOutcome.evalResult.proximityStatus === 'OUT_OF_RANGE'
            ? `Recorded ${txOutcome.evalResult.distanceToBusM}m from driver GPS (soft proximity mode).`
            : null,
      },
      capacity: {
        boardedCount: txOutcome.boardedCount,
        capacity: busRow.capacity,
        capacityWarning: txOutcome.evalResult.capacityWarning,
        enforceCapacityHardStop: hardStopFlag,
      },
      autoRevokedAbsence: txOutcome.autoRevokedAbsence,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Board scan failed:', error);
    throw new AppError(500, 'BOARD_SCAN_FAILED', 'Unable to process boarding scan.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// Driver Roster (Expected / Boarded / Capacity) & Audited Manual Mark-Boarded
// ---------------------------------------------------------------------------

export async function getDriverTripRosterAction(authUser: AuthenticatedUser, tripId: string) {
  try {
    const [tripRow] = await db.select().from(trips).where(eq(trips.id, tripId)).limit(1);
    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    const adminOverride = isAdminForCollege(authUser, tripRow.collegeId);
    if (!adminOverride) {
      const [driver] = await db
        .select()
        .from(driverProfiles)
        .where(eq(driverProfiles.userId, authUser.id))
        .limit(1);
      if (!driver || driver.approvalStatus !== 'APPROVED' || tripRow.actualDriverId !== driver.id) {
        throw new AppError(403, 'DRIVER_TRIP_FORBIDDEN', 'You are not assigned to this trip.');
      }
    }

    const [[busRow], [routeRow], [collegeRow]] = await Promise.all([
      db.select().from(buses).where(eq(buses.id, tripRow.actualBusId)).limit(1),
      db.select().from(routes).where(eq(routes.id, tripRow.routeId)).limit(1),
      db.select().from(colleges).where(eq(colleges.id, tripRow.collegeId)).limit(1),
    ]);

    if (!busRow || !routeRow || !collegeRow) {
      throw new AppError(404, 'TRIP_CONTEXT_INCOMPLETE', 'Bus, route, or college record not found.');
    }

    const [assignedStudents, boardedRows, activeAbsences] = await Promise.all([
      db
        .select({
          studentId: studentProfiles.id,
          rollNumber: studentProfiles.rollNumber,
          department: studentProfiles.department,
          passStatus: studentProfiles.passStatus,
          assignedStopId: studentProfiles.assignedStopId,
          fullName: users.fullName,
          phoneE164: users.phoneE164,
          stopCode: stops.code,
          stopName: stops.name,
        })
        .from(studentProfiles)
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(stops, eq(studentProfiles.assignedStopId, stops.id))
        .where(
          and(
            eq(studentProfiles.collegeId, tripRow.collegeId),
            eq(studentProfiles.assignedRouteId, tripRow.routeId),
            eq(studentProfiles.approvalStatus, 'APPROVED'),
            eq(studentProfiles.passStatus, 'ACTIVE')
          )
        )
        .orderBy(asc(studentProfiles.rollNumber)),
      db
        .select({
          id: boardingRecords.id,
          studentId: boardingRecords.studentId,
          method: boardingRecords.method,
          status: boardingRecords.status,
          distanceToBusM: boardingRecords.distanceToBusM,
          proximityVerified: boardingRecords.proximityVerified,
          auditNotes: boardingRecords.auditNotes,
          boardedAt: boardingRecords.boardedAt,
          recordedByUserId: boardingRecords.recordedByUserId,
          recordedByName: users.fullName,
        })
        .from(boardingRecords)
        .innerJoin(users, eq(boardingRecords.recordedByUserId, users.id))
        .where(and(eq(boardingRecords.tripId, tripRow.id), eq(boardingRecords.status, 'BOARDED')))
        .orderBy(asc(boardingRecords.boardedAt)),
      db
        .select()
        .from(studentAbsences)
        .where(
          and(
            eq(studentAbsences.collegeId, tripRow.collegeId),
            eq(studentAbsences.serviceDate, tripRow.serviceDate),
            isNull(studentAbsences.revokedAt)
          )
        ),
    ]);

    const boardedByStudent = new Map(boardedRows.map((b) => [b.studentId, b]));
    const absencesByStudent = new Map<string, typeof activeAbsences>();
    for (const abs of activeAbsences) {
      const list = absencesByStudent.get(abs.studentId) ?? [];
      list.push(abs);
      absencesByStudent.set(abs.studentId, list);
    }

    const assignedIds = new Set(assignedStudents.map((s) => s.studentId));
    const extraBoardedIds = boardedRows
      .map((b) => b.studentId)
      .filter((id) => !assignedIds.has(id));

    const extraStudents =
      extraBoardedIds.length > 0
        ? await db
            .select({
              studentId: studentProfiles.id,
              rollNumber: studentProfiles.rollNumber,
              department: studentProfiles.department,
              passStatus: studentProfiles.passStatus,
              assignedStopId: studentProfiles.assignedStopId,
              fullName: users.fullName,
              phoneE164: users.phoneE164,
              stopCode: stops.code,
              stopName: stops.name,
            })
            .from(studentProfiles)
            .innerJoin(users, eq(studentProfiles.userId, users.id))
            .leftJoin(stops, eq(studentProfiles.assignedStopId, stops.id))
            .where(inArray(studentProfiles.id, extraBoardedIds))
        : [];

    const tripScope = {
      id: tripRow.id,
      serviceDate: tripRow.serviceDate,
      direction: tripRow.direction as TripDirection,
    };

    const rosterItems = [...assignedStudents, ...extraStudents].map((s) => {
      const boarded = boardedByStudent.get(s.studentId) ?? null;
      const studentAbsenceList = (absencesByStudent.get(s.studentId) ?? []).map((a) => ({
        ...a,
        scope: a.scope as AbsenceScope,
        revokedAt: a.revokedAt ? a.revokedAt.toISOString() : null,
        createdAt: a.createdAt.toISOString(),
      }));
      const isAbsentToday =
        !boarded && isStudentMarkedAbsentForTrip(studentAbsenceList, tripScope);
      const matchingAbsence = isAbsentToday ? studentAbsenceList[0] ?? null : null;

      const rosterStatus: 'BOARDED' | 'ABSENT_TODAY' | 'EXPECTED' = boarded
        ? 'BOARDED'
        : isAbsentToday
          ? 'ABSENT_TODAY'
          : 'EXPECTED';

      return {
        studentId: s.studentId,
        rollNumber: s.rollNumber,
        fullName: s.fullName,
        department: s.department,
        phoneE164: s.phoneE164,
        stopCode: s.stopCode,
        stopName: s.stopName,
        isFallbackRider: !assignedIds.has(s.studentId),
        rosterStatus,
        boarding: boarded
          ? {
              id: boarded.id,
              method: boarded.method,
              boardedAt: boarded.boardedAt,
              distanceToBusM: boarded.distanceToBusM,
              proximityVerified: boarded.proximityVerified,
              auditNotes: boarded.auditNotes,
              recordedByName: boarded.recordedByName,
            }
          : null,
        absence: matchingAbsence
          ? {
              id: matchingAbsence.id,
              scope: matchingAbsence.scope,
              reason: matchingAbsence.reason,
            }
          : null,
      };
    });

    const boardedCount = boardedRows.length;
    const absentCount = rosterItems.filter((r) => r.rosterStatus === 'ABSENT_TODAY').length;
    const expectedCount = assignedStudents.length - absentCount;

    return {
      trip: {
        id: tripRow.id,
        serviceDate: tripRow.serviceDate,
        direction: tripRow.direction,
        status: tripRow.status,
        routeCode: routeRow.code,
        routeName: routeRow.name,
        busFleetNumber: busRow.fleetNumber,
        busPublicCode: busRow.publicCode,
      },
      summary: {
        expectedCount,
        absentCount,
        boardedCount,
        remainingExpectedCount: rosterItems.filter((r) => r.rosterStatus === 'EXPECTED').length,
        capacity: busRow.capacity,
        remainingSeats: Math.max(0, busRow.capacity - boardedCount),
        isAtCapacity: boardedCount >= busRow.capacity,
        enforceCapacityHardStop: collegeRow.enforceCapacityHardStop,
      },
      roster: rosterItems,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Get driver trip roster failed:', error);
    throw new AppError(500, 'ROSTER_LOAD_FAILED', 'Failed to load trip boarding roster.', {
      cause: error,
    });
  }
}

export async function manualDriverMarkBoardedAction(
  authUser: AuthenticatedUser,
  tripId: string,
  input: {
    studentId?: string;
    rollNumber?: string;
    auditNotes: string;
    enforceCapacityHardStop?: boolean;
  }
) {
  const auditNotes = input.auditNotes?.trim() ?? '';
  if (auditNotes.length < 3 || auditNotes.length > 300) {
    throw new AppError(
      400,
      'AUDIT_NOTE_REQUIRED',
      'Provide a short audit reason (3–300 chars) for manual boarding.'
    );
  }

  if (!input.studentId?.trim() && !input.rollNumber?.trim()) {
    throw new AppError(400, 'STUDENT_IDENTIFIER_REQUIRED', 'Specify studentId or rollNumber.');
  }

  try {
    const [tripRow] = await db.select().from(trips).where(eq(trips.id, tripId)).limit(1);
    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    const adminOverride = isAdminForCollege(authUser, tripRow.collegeId);
    if (!adminOverride) {
      const [driver] = await db
        .select()
        .from(driverProfiles)
        .where(eq(driverProfiles.userId, authUser.id))
        .limit(1);
      if (!driver || driver.approvalStatus !== 'APPROVED' || tripRow.actualDriverId !== driver.id) {
        throw new AppError(403, 'DRIVER_TRIP_FORBIDDEN', 'You are not assigned to this trip.');
      }
    }

    if (tripRow.status !== 'ACTIVE') {
      throw new AppError(
        409,
        tripRow.status === 'SCHEDULED' ? 'TRIP_NOT_STARTED' : 'TRIP_NOT_ACTIVE',
        'Trip must be ACTIVE before marking students boarded.'
      );
    }

    const [[busRow], [collegeRow], [routeRow]] = await Promise.all([
      db.select().from(buses).where(eq(buses.id, tripRow.actualBusId)).limit(1),
      db.select().from(colleges).where(eq(colleges.id, tripRow.collegeId)).limit(1),
      db.select({ code: routes.code }).from(routes).where(eq(routes.id, tripRow.routeId)).limit(1),
    ]);

    if (!busRow || !collegeRow) {
      throw new AppError(404, 'TRIP_CONTEXT_INCOMPLETE', 'Bus or college record not found.');
    }

    const [student] = input.studentId?.trim()
      ? await db
          .select()
          .from(studentProfiles)
          .where(
            and(
              eq(studentProfiles.id, input.studentId.trim()),
              eq(studentProfiles.collegeId, tripRow.collegeId)
            )
          )
          .limit(1)
      : await db
          .select()
          .from(studentProfiles)
          .where(
            and(
              eq(studentProfiles.collegeId, tripRow.collegeId),
              sql`upper(${studentProfiles.rollNumber}) = ${input.rollNumber!.trim().toUpperCase()}`
            )
          )
          .limit(1);

    if (!student) {
      throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student profile not found in this college.');
    }

    if (student.approvalStatus !== 'APPROVED' || student.passStatus !== 'ACTIVE') {
      throw new AppError(
        403,
        'STUDENT_PASS_INACTIVE',
        'Cannot manually board a student whose bus pass is not approved and ACTIVE.'
      );
    }

    const now = new Date();
    const hardStopFlag =
      input.enforceCapacityHardStop !== undefined
        ? Boolean(input.enforceCapacityHardStop)
        : collegeRow.enforceCapacityHardStop;

    const result = await db.transaction(async (tx) => {
      const [lockedTrip] = await tx
        .select()
        .from(trips)
        .where(eq(trips.id, tripId))
        .for('update');

      if (!lockedTrip || lockedTrip.status !== 'ACTIVE') {
        throw new AppError(409, 'TRIP_NOT_ACTIVE', 'Trip is no longer ACTIVE.');
      }

      const [existingBoarded] = await tx
        .select({ id: boardingRecords.id })
        .from(boardingRecords)
        .where(
          and(
            eq(boardingRecords.tripId, tripId),
            eq(boardingRecords.studentId, student.id),
            eq(boardingRecords.status, 'BOARDED')
          )
        )
        .limit(1);

      if (existingBoarded) {
        throw new AppError(409, 'ALREADY_BOARDED', 'Student is already marked boarded on this trip.');
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(boardingRecords)
        .where(and(eq(boardingRecords.tripId, tripId), eq(boardingRecords.status, 'BOARDED')));
      const currentBoardedCount = countRow?.count ?? 0;

      const capacityExceeded = currentBoardedCount >= busRow.capacity;
      if (capacityExceeded && hardStopFlag) {
        await tx.insert(boardingRecords).values({
          collegeId: tripRow.collegeId,
          tripId,
          studentId: student.id,
          busId: busRow.id,
          stopId: student.assignedStopId,
          method: 'DRIVER_MANUAL',
          status: 'REJECTED',
          rejectionReason: 'BUS_AT_CAPACITY',
          busLat: lockedTrip.lastLat,
          busLng: lockedTrip.lastLng,
          proximityVerified: false,
          auditNotes: `Manual override blocked by capacity hard-stop: ${auditNotes}`,
          recordedByUserId: authUser.id,
          boardedAt: now,
        });

        return { blockedByCapacity: true as const };
      }

      const routeTag =
        student.assignedRouteId !== lockedTrip.routeId ? '[Route override] ' : '';
      const capacityTag = capacityExceeded
        ? `[Over capacity ${currentBoardedCount + 1}/${busRow.capacity}] `
        : '';

      const stopWindow = await resolveStudentStopWindow({
        routeId: lockedTrip.routeId,
        scheduledStartAt: lockedTrip.scheduledStartAt,
        assignedStopId: student.assignedStopId,
        collegeDefaultGrace: collegeRow.defaultBoardingGraceMinutes,
      });
      const isBoardedLate = now.getTime() > stopWindow.windowEndAt.getTime();

      const [inserted] = await tx
        .insert(boardingRecords)
        .values({
          collegeId: tripRow.collegeId,
          tripId,
          studentId: student.id,
          busId: busRow.id,
          stopId: student.assignedStopId,
          method: 'DRIVER_MANUAL',
          scannedPublicCode: busRow.publicCode,
          scannedQrVersion: busRow.qrVersion,
          status: 'BOARDED',
          busLat: lockedTrip.lastLat,
          busLng: lockedTrip.lastLng,
          proximityVerified: true,
          isBoardedLate,
          expectedWindowEndAt: stopWindow.windowEndAt,
          auditNotes: `${routeTag}${capacityTag}${auditNotes}`,
          recordedByUserId: authUser.id,
          boardedAt: now,
        })
        .returning();

      const autoRevokedAbsence = await autoRevokeCoveringAbsences(
        tx,
        student.id,
        lockedTrip.serviceDate,
        lockedTrip.direction,
        now
      );

      return {
        blockedByCapacity: false as const,
        boardingRecord: inserted,
        boardedCount: currentBoardedCount + 1,
        capacityWarning: capacityExceeded,
        autoRevokedAbsence,
      };
    });

    if (result.blockedByCapacity) {
      throw new AppError(
        409,
        'BUS_AT_CAPACITY',
        'Bus has reached full capacity and capacity hard-stop is enabled.'
      );
    }

    void notifyParentsOnBoardingEvent({
      collegeId: tripRow.collegeId,
      tripId,
      routeId: tripRow.routeId,
      studentId: student.id,
      studentUserId: student.userId,
      busFleetNumber: busRow.fleetNumber,
      routeCode: routeRow?.code ?? 'ROUTE',
      scheduledStartAt: tripRow.scheduledStartAt,
      boardedAt: result.boardingRecord.boardedAt,
      isBoardedLate: result.boardingRecord.isBoardedLate,
      reason: auditNotes,
    }).catch((err) => console.error('Manual boarding push hook error:', err));

    return {
      ok: true,
      boardingRecord: result.boardingRecord,
      boardedCount: result.boardedCount,
      capacity: busRow.capacity,
      capacityWarning: result.capacityWarning,
      autoRevokedAbsence: result.autoRevokedAbsence,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Manual driver mark-boarded failed:', error);
    throw new AppError(500, 'MANUAL_BOARD_FAILED', 'Failed to manually mark student boarded.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Admin Boarding Policy (Optional Capacity Hard-Stop & Proximity Settings)
// ---------------------------------------------------------------------------

export async function getCollegeBoardingPolicyAction(collegeId: string) {
  const [college] = await db
    .select({
      id: colleges.id,
      code: colleges.code,
      name: colleges.name,
      defaultProximityRadiusM: colleges.defaultProximityRadiusM,
      requireBoardingProximity: colleges.requireBoardingProximity,
      enforceCapacityHardStop: colleges.enforceCapacityHardStop,
      defaultBoardingGraceMinutes: colleges.defaultBoardingGraceMinutes,
    })
    .from(colleges)
    .where(eq(colleges.id, collegeId))
    .limit(1);

  if (!college) {
    throw new AppError(404, 'COLLEGE_NOT_FOUND', 'College not found.');
  }
  return college;
}

export async function updateCollegeBoardingPolicyAction(
  collegeId: string,
  input: {
    enforceCapacityHardStop?: boolean;
    requireBoardingProximity?: boolean;
    defaultProximityRadiusM?: number;
    defaultBoardingGraceMinutes?: number;
  }
) {
  if (
    input.defaultProximityRadiusM !== undefined &&
    (!Number.isInteger(input.defaultProximityRadiusM) ||
      input.defaultProximityRadiusM < 25 ||
      input.defaultProximityRadiusM > 2000)
  ) {
    throw new AppError(
      400,
      'INVALID_PROXIMITY_RADIUS',
      'Proximity radius must be between 25 and 2000 meters.'
    );
  }

  if (
    input.defaultBoardingGraceMinutes !== undefined &&
    (!Number.isInteger(input.defaultBoardingGraceMinutes) ||
      input.defaultBoardingGraceMinutes < 1 ||
      input.defaultBoardingGraceMinutes > 60)
  ) {
    throw new AppError(
      400,
      'INVALID_GRACE_MINUTES',
      'Default boarding grace minutes must be between 1 and 60.'
    );
  }

  const [updated] = await db
    .update(colleges)
    .set({
      ...(input.enforceCapacityHardStop !== undefined
        ? { enforceCapacityHardStop: input.enforceCapacityHardStop }
        : {}),
      ...(input.requireBoardingProximity !== undefined
        ? { requireBoardingProximity: input.requireBoardingProximity }
        : {}),
      ...(input.defaultProximityRadiusM !== undefined
        ? { defaultProximityRadiusM: input.defaultProximityRadiusM }
        : {}),
      ...(input.defaultBoardingGraceMinutes !== undefined
        ? { defaultBoardingGraceMinutes: input.defaultBoardingGraceMinutes }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(colleges.id, collegeId))
    .returning({
      id: colleges.id,
      code: colleges.code,
      name: colleges.name,
      defaultProximityRadiusM: colleges.defaultProximityRadiusM,
      requireBoardingProximity: colleges.requireBoardingProximity,
      enforceCapacityHardStop: colleges.enforceCapacityHardStop,
      defaultBoardingGraceMinutes: colleges.defaultBoardingGraceMinutes,
    });

  if (!updated) {
    throw new AppError(404, 'COLLEGE_NOT_FOUND', 'College not found.');
  }
  return updated;
}

// ---------------------------------------------------------------------------
// Student Absent-Today (Student / Parent / Admin)
// ---------------------------------------------------------------------------

async function resolveAccessibleStudentForAbsence(
  authUser: AuthenticatedUser,
  requestedStudentId?: string
) {
  const isAdmin =
    authUser.roles.some((r) => r.roleCode === 'ADMIN') ||
    (authUser.role === 'ADMIN' && authUser.status === 'APPROVED');

  if (isAdmin && requestedStudentId) {
    const [student] = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.id, requestedStudentId))
      .limit(1);
    if (!student || !isAdminForCollege(authUser, student.collegeId)) {
      throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student not found in your college.');
    }
    return student;
  }

  if (authUser.roles.some((r) => r.roleCode === 'PARENT') || authUser.role === 'PARENT') {
    const links = await db
      .select({
        studentId: parentLinks.studentId,
      })
      .from(parentLinks)
      .where(
        and(
          eq(parentLinks.parentUserId, authUser.id),
          eq(parentLinks.verificationStatus, 'VERIFIED')
        )
      );

    if (links.length === 0) {
      throw new AppError(403, 'PARENT_UNLINKED', 'No verified student link found.');
    }

    const targetId = requestedStudentId || links[0].studentId;
    if (!links.some((l) => l.studentId === targetId)) {
      throw new AppError(403, 'PARENT_STUDENT_FORBIDDEN', 'You are not linked to this student.');
    }

    const [student] = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.id, targetId))
      .limit(1);
    if (!student) {
      throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student profile not found.');
    }
    return student;
  }

  const [student] = await db
    .select()
    .from(studentProfiles)
    .where(eq(studentProfiles.userId, authUser.id))
    .limit(1);

  if (!student || student.approvalStatus !== 'APPROVED') {
    throw new AppError(403, 'STUDENT_NOT_APPROVED', 'Approved student profile required.');
  }
  return student;
}

export async function markStudentAbsentTodayAction(
  authUser: AuthenticatedUser,
  input: {
    studentId?: string;
    serviceDate?: string;
    scope?: 'TO_CAMPUS' | 'FROM_CAMPUS' | 'BOTH';
    reason?: string | null;
  }
) {
  const serviceDate = input.serviceDate || toIstDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
    throw new AppError(400, 'INVALID_DATE', 'serviceDate must use YYYY-MM-DD format.');
  }

  const scope =
    input.scope === 'TO_CAMPUS' || input.scope === 'FROM_CAMPUS' ? input.scope : 'BOTH';
  const reason = input.reason?.trim() ? input.reason.trim().slice(0, 200) : null;

  try {
    const student = await resolveAccessibleStudentForAbsence(authUser, input.studentId);

    const [existing] = await db
      .select()
      .from(studentAbsences)
      .where(
        and(
          eq(studentAbsences.studentId, student.id),
          eq(studentAbsences.serviceDate, serviceDate),
          eq(studentAbsences.scope, scope),
          isNull(studentAbsences.revokedAt)
        )
      )
      .limit(1);

    if (existing) {
      const [updated] = await db
        .update(studentAbsences)
        .set({ reason })
        .where(eq(studentAbsences.id, existing.id))
        .returning();
      return { ok: true, absence: updated };
    }

    const [inserted] = await db
      .insert(studentAbsences)
      .values({
        collegeId: student.collegeId,
        studentId: student.id,
        serviceDate,
        scope,
        reportedByUserId: authUser.id,
        reason,
      })
      .returning();

    return { ok: true, absence: inserted };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Mark student absent-today failed:', error);
    throw new AppError(500, 'ABSENCE_CREATE_FAILED', 'Failed to mark student absent.', {
      cause: error,
    });
  }
}

export async function revokeStudentAbsenceAction(
  authUser: AuthenticatedUser,
  absenceId: string
) {
  try {
    const [absence] = await db
      .select()
      .from(studentAbsences)
      .where(eq(studentAbsences.id, absenceId))
      .limit(1);

    if (!absence) {
      throw new AppError(404, 'ABSENCE_NOT_FOUND', 'Absence record not found.');
    }

    await resolveAccessibleStudentForAbsence(authUser, absence.studentId);

    const [updated] = await db
      .update(studentAbsences)
      .set({ revokedAt: new Date() })
      .where(eq(studentAbsences.id, absenceId))
      .returning();

    return { ok: true, absence: updated };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Revoke student absence failed:', error);
    throw new AppError(500, 'ABSENCE_REVOKE_FAILED', 'Failed to cancel absence.', {
      cause: error,
    });
  }
}

export async function listStudentAbsencesAction(
  authUser: AuthenticatedUser,
  options?: { studentId?: string; serviceDate?: string }
) {
  const serviceDate = options?.serviceDate || toIstDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
    throw new AppError(400, 'INVALID_DATE', 'serviceDate must use YYYY-MM-DD format.');
  }

  try {
    const student = await resolveAccessibleStudentForAbsence(authUser, options?.studentId);
    const items = await db
      .select()
      .from(studentAbsences)
      .where(
        and(
          eq(studentAbsences.studentId, student.id),
          eq(studentAbsences.serviceDate, serviceDate),
          isNull(studentAbsences.revokedAt)
        )
      )
      .orderBy(desc(studentAbsences.createdAt));

    return {
      serviceDate,
      studentId: student.id,
      absences: items,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('List student absences failed:', error);
    throw new AppError(500, 'ABSENCE_LIST_FAILED', 'Failed to load student absences.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Student & Parent-Facing Boarding Status Views
// ---------------------------------------------------------------------------

async function buildStudentBoardingSnapshot(
  studentRow: {
    id: string;
    collegeId: string;
    rollNumber: string;
    fullName: string;
    passStatus: string;
    assignedRouteId: string | null;
    assignedStopId: string | null;
    routeCode: string | null;
    routeName: string | null;
    routeDirection: 'TO_CAMPUS' | 'FROM_CAMPUS' | null;
    stopCode: string | null;
    stopName: string | null;
  },
  serviceDate: string
) {
  const [absences, boardingRows, routeTrips] = await Promise.all([
    db
      .select()
      .from(studentAbsences)
      .where(
        and(
          eq(studentAbsences.studentId, studentRow.id),
          eq(studentAbsences.serviceDate, serviceDate),
          isNull(studentAbsences.revokedAt)
        )
      )
      .orderBy(desc(studentAbsences.createdAt)),
    db
      .select({
        id: boardingRecords.id,
        tripId: boardingRecords.tripId,
        method: boardingRecords.method,
        status: boardingRecords.status,
        scannedPublicCode: boardingRecords.scannedPublicCode,
        distanceToBusM: boardingRecords.distanceToBusM,
        proximityVerified: boardingRecords.proximityVerified,
        isBoardedLate: boardingRecords.isBoardedLate,
        auditNotes: boardingRecords.auditNotes,
        boardedAt: boardingRecords.boardedAt,
        busFleetNumber: buses.fleetNumber,
        busPublicCode: buses.publicCode,
        stopName: stops.name,
        tripServiceDate: trips.serviceDate,
      })
      .from(boardingRecords)
      .innerJoin(trips, eq(boardingRecords.tripId, trips.id))
      .innerJoin(buses, eq(boardingRecords.busId, buses.id))
      .leftJoin(stops, eq(boardingRecords.stopId, stops.id))
      .where(
        and(
          eq(boardingRecords.studentId, studentRow.id),
          eq(trips.serviceDate, serviceDate),
          inArray(boardingRecords.status, ['BOARDED', 'ALIGHTED'])
        )
      )
      .orderBy(desc(boardingRecords.boardedAt)),
    studentRow.assignedRouteId
      ? db
          .select({
            id: trips.id,
            status: trips.status,
            direction: trips.direction,
            plannedBusId: trips.plannedBusId,
            actualBusId: trips.actualBusId,
            substituteReason: trips.substituteReason,
            scheduledStartAt: trips.scheduledStartAt,
            startedAt: trips.startedAt,
            completedAt: trips.completedAt,
            lastGpsAt: trips.lastGpsAt,
            routeCode: routes.code,
            routeName: routes.name,
            busFleetNumber: buses.fleetNumber,
            busPublicCode: buses.publicCode,
          })
          .from(trips)
          .innerJoin(routes, eq(trips.routeId, routes.id))
          .innerJoin(buses, eq(trips.actualBusId, buses.id))
          .where(
            and(
              eq(trips.routeId, studentRow.assignedRouteId),
              eq(trips.serviceDate, serviceDate)
            )
          )
          .orderBy(asc(trips.scheduledStartAt))
      : Promise.resolve([]),
  ]);

  const activeTrip =
    routeTrips.find((t) => t.status === 'ACTIVE') ??
    routeTrips.find((t) => t.status === 'SCHEDULED') ??
    routeTrips[routeTrips.length - 1] ??
    null;

  const latestBoarding = boardingRows[0] ?? null;

  const normalizedAbsences = absences.map((a) => ({
    ...a,
    scope: a.scope as AbsenceScope,
    revokedAt: a.revokedAt ? a.revokedAt.toISOString() : null,
    createdAt: a.createdAt.toISOString(),
  }));

  const absentToday = activeTrip
    ? isStudentMarkedAbsentForTrip(normalizedAbsences, {
        id: activeTrip.id,
        serviceDate,
        direction: activeTrip.direction as TripDirection,
      })
    : normalizedAbsences.length > 0;

  let boardingStatus:
    | 'BOARDED'
    | 'ALIGHTED'
    | 'ABSENT_TODAY'
    | 'NOT_BOARDED_YET'
    | 'TRIP_NOT_STARTED'
    | 'TRIP_COMPLETED_MISSED';

  if (latestBoarding?.status === 'BOARDED') {
    boardingStatus = 'BOARDED';
  } else if (latestBoarding?.status === 'ALIGHTED') {
    boardingStatus = 'ALIGHTED';
  } else if (absentToday) {
    boardingStatus = 'ABSENT_TODAY';
  } else if (!activeTrip || activeTrip.status === 'SCHEDULED') {
    boardingStatus = 'TRIP_NOT_STARTED';
  } else if (activeTrip.status === 'ACTIVE') {
    boardingStatus = 'NOT_BOARDED_YET';
  } else {
    boardingStatus = 'TRIP_COMPLETED_MISSED';
  }

  return {
    student: {
      id: studentRow.id,
      rollNumber: studentRow.rollNumber,
      fullName: studentRow.fullName,
      passStatus: studentRow.passStatus,
      assignedRoute: studentRow.assignedRouteId
        ? {
            id: studentRow.assignedRouteId,
            code: studentRow.routeCode!,
            name: studentRow.routeName!,
            direction: studentRow.routeDirection!,
          }
        : null,
      assignedStop: studentRow.assignedStopId
        ? {
            id: studentRow.assignedStopId,
            code: studentRow.stopCode!,
            name: studentRow.stopName!,
          }
        : null,
    },
    boardingStatus,
    absentToday,
    activeAbsence: normalizedAbsences[0] ?? null,
    latestBoarding: latestBoarding
      ? {
          id: latestBoarding.id,
          tripId: latestBoarding.tripId,
          method: latestBoarding.method,
          status: latestBoarding.status,
          boardedAt: latestBoarding.boardedAt,
          busFleetNumber: latestBoarding.busFleetNumber,
          busPublicCode: latestBoarding.busPublicCode,
          stopName: latestBoarding.stopName,
          distanceToBusM: latestBoarding.distanceToBusM,
          proximityVerified: latestBoarding.proximityVerified,
          isBoardedLate: latestBoarding.isBoardedLate,
          auditNotes: latestBoarding.auditNotes,
        }
      : null,
    trip: activeTrip
      ? {
          id: activeTrip.id,
          status: activeTrip.status,
          direction: activeTrip.direction,
          routeCode: activeTrip.routeCode,
          routeName: activeTrip.routeName,
          busFleetNumber: activeTrip.busFleetNumber,
          busPublicCode: activeTrip.busPublicCode,
          isSubstituteBus: activeTrip.plannedBusId !== activeTrip.actualBusId,
          substituteReason: activeTrip.substituteReason,
          scheduledStartAt: activeTrip.scheduledStartAt,
          startedAt: activeTrip.startedAt,
          completedAt: activeTrip.completedAt,
          gpsFreshness: evaluateGpsFreshness(activeTrip.lastGpsAt),
        }
      : null,
  };
}

export async function getStudentOwnBoardingStatusAction(
  authUser: AuthenticatedUser,
  serviceDate?: string
) {
  const targetDate = serviceDate || toIstDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new AppError(400, 'INVALID_DATE', 'serviceDate must use YYYY-MM-DD format.');
  }

  try {
    const [row] = await db
      .select({
        id: studentProfiles.id,
        collegeId: studentProfiles.collegeId,
        rollNumber: studentProfiles.rollNumber,
        fullName: users.fullName,
        passStatus: studentProfiles.passStatus,
        assignedRouteId: studentProfiles.assignedRouteId,
        assignedStopId: studentProfiles.assignedStopId,
        routeCode: routes.code,
        routeName: routes.name,
        routeDirection: routes.direction,
        stopCode: stops.code,
        stopName: stops.name,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(routes, eq(studentProfiles.assignedRouteId, routes.id))
      .leftJoin(stops, eq(studentProfiles.assignedStopId, stops.id))
      .where(eq(studentProfiles.userId, authUser.id))
      .limit(1);

    if (!row) {
      throw new AppError(404, 'STUDENT_PROFILE_MISSING', 'Student profile not found.');
    }

    const snapshot = await buildStudentBoardingSnapshot(row, targetDate);
    return {
      serviceDate: targetDate,
      ...snapshot,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Get student boarding status failed:', error);
    throw new AppError(500, 'STUDENT_BOARDING_STATUS_FAILED', 'Failed to load student boarding status.', {
      cause: error,
    });
  }
}

export async function getParentBoardingStatusAction(
  authUser: AuthenticatedUser,
  serviceDate?: string
) {
  const targetDate = serviceDate || toIstDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new AppError(400, 'INVALID_DATE', 'serviceDate must use YYYY-MM-DD format.');
  }

  try {
    const linkedRows = await db
      .select({
        relationship: parentLinks.relationship,
        id: studentProfiles.id,
        collegeId: studentProfiles.collegeId,
        rollNumber: studentProfiles.rollNumber,
        fullName: users.fullName,
        passStatus: studentProfiles.passStatus,
        assignedRouteId: studentProfiles.assignedRouteId,
        assignedStopId: studentProfiles.assignedStopId,
        routeCode: routes.code,
        routeName: routes.name,
        routeDirection: routes.direction,
        stopCode: stops.code,
        stopName: stops.name,
      })
      .from(parentLinks)
      .innerJoin(studentProfiles, eq(parentLinks.studentId, studentProfiles.id))
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(routes, eq(studentProfiles.assignedRouteId, routes.id))
      .leftJoin(stops, eq(studentProfiles.assignedStopId, stops.id))
      .where(
        and(
          eq(parentLinks.parentUserId, authUser.id),
          eq(parentLinks.verificationStatus, 'VERIFIED')
        )
      )
      .orderBy(asc(studentProfiles.rollNumber));

    const unreadAlerts = await db
      .select({
        id: notifications.id,
        eventType: notifications.eventType,
        type: notifications.type,
        title: notifications.title,
        routeId: notifications.routeId,
        tripId: notifications.tripId,
        dataPayload: notifications.dataPayload,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(and(eq(notifications.recipientUserId, authUser.id), isNull(notifications.readAt)))
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    const ACTIVE_ALERT_EVENTS = new Set([
      'not-boarded',
      'delay',
      'boarded-late',
      'broadcast',
    ]);

    const students = await Promise.all(
      linkedRows.map(async (row) => {
        const snapshot = await buildStudentBoardingSnapshot(row, targetDate);
        const childUnreadAlerts = unreadAlerts.filter((n) => {
          const isImportantAlert =
            n.type === 'SOS_ALERT' ||
            n.type === 'TRIP_DELAYED' ||
            (n.eventType ? ACTIVE_ALERT_EVENTS.has(n.eventType) : false);
          if (!isImportantAlert) return false;
          const payload = (n.dataPayload ?? {}) as Record<string, unknown>;
          const payloadStudentId =
            typeof payload.studentId === 'string' ? payload.studentId : null;
          if (payloadStudentId) {
            return payloadStudentId === row.id;
          }
          if (snapshot.trip?.id && n.tripId && n.tripId === snapshot.trip.id) {
            return true;
          }
          if (row.assignedRouteId && n.routeId && n.routeId === row.assignedRouteId) {
            return true;
          }
          return false;
        });

        return {
          relationship: row.relationship,
          unreadAlertCount: childUnreadAlerts.length,
          hasActiveAlert: childUnreadAlerts.length > 0,
          latestAlertTitle: childUnreadAlerts[0]?.title ?? null,
          ...snapshot,
        };
      })
    );

    return {
      serviceDate: targetDate,
      students,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Get parent boarding status failed:', error);
    throw new AppError(500, 'PARENT_BOARDING_STATUS_FAILED', 'Failed to load linked students boarding status.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Rider Preferences (Favorite Route + Stop Arrival Alarm) & Parent History
// ---------------------------------------------------------------------------

async function resolveRiderCollegeIds(authUser: AuthenticatedUser): Promise<string[]> {
  const collegeSet = new Set<string>();
  for (const r of authUser.roles) {
    if (r.collegeId) collegeSet.add(r.collegeId);
  }

  const [studentRow] = await db
    .select({ collegeId: studentProfiles.collegeId })
    .from(studentProfiles)
    .where(eq(studentProfiles.userId, authUser.id))
    .limit(1);
  if (studentRow) {
    collegeSet.add(studentRow.collegeId);
  }

  const linkedColleges = await db
    .select({ collegeId: studentProfiles.collegeId })
    .from(parentLinks)
    .innerJoin(studentProfiles, eq(parentLinks.studentId, studentProfiles.id))
    .where(
      and(
        eq(parentLinks.parentUserId, authUser.id),
        eq(parentLinks.verificationStatus, 'VERIFIED')
      )
    );
  for (const row of linkedColleges) {
    collegeSet.add(row.collegeId);
  }

  return Array.from(collegeSet);
}

export async function getRiderPreferencesAction(authUser: AuthenticatedUser) {
  try {
    const [userRow] = await db
      .select({
        favoriteRouteId: users.favoriteRouteId,
        stopAlarmEnabled: users.stopAlarmEnabled,
        stopAlarmLeadMinutes: users.stopAlarmLeadMinutes,
      })
      .from(users)
      .where(eq(users.id, authUser.id))
      .limit(1);

    if (!userRow) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User account not found.');
    }

    const collegeIds = await resolveRiderCollegeIds(authUser);
    const availableRoutes =
      collegeIds.length > 0
        ? await db
            .select({
              id: routes.id,
              collegeId: routes.collegeId,
              code: routes.code,
              name: routes.name,
              direction: routes.direction,
            })
            .from(routes)
            .where(and(inArray(routes.collegeId, collegeIds), eq(routes.isActive, true)))
            .orderBy(asc(routes.code))
        : [];

    const favoriteRoute = userRow.favoriteRouteId
      ? availableRoutes.find((r) => r.id === userRow.favoriteRouteId) ?? null
      : null;

    return {
      preferences: {
        favoriteRouteId: favoriteRoute ? favoriteRoute.id : null,
        favoriteRouteCode: favoriteRoute ? favoriteRoute.code : null,
        favoriteRouteName: favoriteRoute ? favoriteRoute.name : null,
        favoriteRouteDirection: favoriteRoute ? favoriteRoute.direction : null,
        stopAlarmEnabled: userRow.stopAlarmEnabled,
        stopAlarmLeadMinutes: userRow.stopAlarmLeadMinutes,
      },
      availableRoutes,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Get rider preferences failed:', error);
    throw new AppError(500, 'RIDER_PREFERENCES_READ_FAILED', 'Failed to load rider preferences.', {
      cause: error,
    });
  }
}

export async function updateRiderPreferencesAction(
  authUser: AuthenticatedUser,
  input: {
    favoriteRouteId?: string | null;
    stopAlarmEnabled?: boolean;
    stopAlarmLeadMinutes?: number;
  }
) {
  const collegeIds = await resolveRiderCollegeIds(authUser);

  let nextFavoriteRouteId: string | null | undefined = undefined;
  if (input.favoriteRouteId !== undefined) {
    if (input.favoriteRouteId === null || input.favoriteRouteId === '') {
      nextFavoriteRouteId = null;
    } else {
      const candidateId = input.favoriteRouteId.trim();
      const [routeRow] = await db
        .select({ id: routes.id, collegeId: routes.collegeId, isActive: routes.isActive })
        .from(routes)
        .where(eq(routes.id, candidateId))
        .limit(1);

      if (!routeRow || !routeRow.isActive) {
        throw new AppError(404, 'ROUTE_NOT_FOUND', 'Selected favorite route was not found.');
      }
      if (collegeIds.length > 0 && !collegeIds.includes(routeRow.collegeId)) {
        throw new AppError(403, 'ROUTE_FORBIDDEN', 'You can only favorite routes in your own college.');
      }
      nextFavoriteRouteId = routeRow.id;
    }
  }

  let nextLeadMinutes: number | undefined = undefined;
  if (input.stopAlarmLeadMinutes !== undefined) {
    const num = Number(input.stopAlarmLeadMinutes);
    if (!Number.isInteger(num) || num < 1 || num > 60) {
      throw new AppError(400, 'INVALID_ALARM_MINUTES', 'Stop arrival alarm must be between 1 and 60 minutes.');
    }
    nextLeadMinutes = num;
  }

  if (input.stopAlarmEnabled !== undefined && typeof input.stopAlarmEnabled !== 'boolean') {
    throw new AppError(400, 'INVALID_ALARM_FLAG', 'stopAlarmEnabled must be a boolean.');
  }

  try {
    const updateValues: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (nextFavoriteRouteId !== undefined) {
      updateValues.favoriteRouteId = nextFavoriteRouteId;
    }
    if (input.stopAlarmEnabled !== undefined) {
      updateValues.stopAlarmEnabled = input.stopAlarmEnabled;
    }
    if (nextLeadMinutes !== undefined) {
      updateValues.stopAlarmLeadMinutes = nextLeadMinutes;
    }

    await db.update(users).set(updateValues).where(eq(users.id, authUser.id));
    return getRiderPreferencesAction(authUser);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Update rider preferences failed:', error);
    throw new AppError(500, 'RIDER_PREFERENCES_SAVE_FAILED', 'Failed to update rider preferences.', {
      cause: error,
    });
  }
}

export async function getParentBoardingHistoryAction(
  authUser: AuthenticatedUser,
  options?: { studentId?: string; days?: number }
) {
  const daysRaw = options?.days !== undefined ? Number(options.days) : 14;
  const days = Number.isFinite(daysRaw) ? Math.min(30, Math.max(1, Math.round(daysRaw))) : 14;

  const sinceDateObj = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000);
  const sinceDate = toIstDateString(sinceDateObj);

  try {
    const linkedRows = await db
      .select({
        relationship: parentLinks.relationship,
        id: studentProfiles.id,
        rollNumber: studentProfiles.rollNumber,
        fullName: users.fullName,
      })
      .from(parentLinks)
      .innerJoin(studentProfiles, eq(parentLinks.studentId, studentProfiles.id))
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .where(
        and(
          eq(parentLinks.parentUserId, authUser.id),
          eq(parentLinks.verificationStatus, 'VERIFIED')
        )
      )
      .orderBy(asc(studentProfiles.rollNumber));

    if (linkedRows.length === 0) {
      return {
        days,
        sinceDate,
        students: [],
        history: [],
        absences: [],
      };
    }

    const allowedStudentIds = linkedRows.map((s) => s.id);
    if (options?.studentId && !allowedStudentIds.includes(options.studentId)) {
      throw new AppError(403, 'STUDENT_NOT_LINKED', 'Student is not verified-linked to your parent account.');
    }
    const targetStudentIds = options?.studentId ? [options.studentId] : allowedStudentIds;

    const [historyRows, absenceRows] = await Promise.all([
      db
        .select({
          id: boardingRecords.id,
          studentId: boardingRecords.studentId,
          tripId: boardingRecords.tripId,
          serviceDate: trips.serviceDate,
          direction: trips.direction,
          routeCode: routes.code,
          routeName: routes.name,
          busFleetNumber: buses.fleetNumber,
          busPublicCode: buses.publicCode,
          stopName: stops.name,
          method: boardingRecords.method,
          status: boardingRecords.status,
          distanceToBusM: boardingRecords.distanceToBusM,
          proximityVerified: boardingRecords.proximityVerified,
          isBoardedLate: boardingRecords.isBoardedLate,
          auditNotes: boardingRecords.auditNotes,
          boardedAt: boardingRecords.boardedAt,
        })
        .from(boardingRecords)
        .innerJoin(trips, eq(boardingRecords.tripId, trips.id))
        .innerJoin(routes, eq(trips.routeId, routes.id))
        .innerJoin(buses, eq(boardingRecords.busId, buses.id))
        .leftJoin(stops, eq(boardingRecords.stopId, stops.id))
        .where(
          and(
            inArray(boardingRecords.studentId, targetStudentIds),
            sql`${trips.serviceDate} >= ${sinceDate}`
          )
        )
        .orderBy(desc(boardingRecords.boardedAt))
        .limit(100),
      db
        .select({
          id: studentAbsences.id,
          studentId: studentAbsences.studentId,
          serviceDate: studentAbsences.serviceDate,
          scope: studentAbsences.scope,
          reason: studentAbsences.reason,
          revokedAt: studentAbsences.revokedAt,
          createdAt: studentAbsences.createdAt,
        })
        .from(studentAbsences)
        .where(
          and(
            inArray(studentAbsences.studentId, targetStudentIds),
            sql`${studentAbsences.serviceDate} >= ${sinceDate}`
          )
        )
        .orderBy(desc(studentAbsences.serviceDate), desc(studentAbsences.createdAt))
        .limit(60),
    ]);

    const studentMap = new Map(linkedRows.map((s) => [s.id, s]));

    return {
      days,
      sinceDate,
      students: linkedRows,
      history: historyRows.map((h) => {
        const st = studentMap.get(h.studentId);
        return {
          ...h,
          studentName: st?.fullName ?? 'Student',
          studentRollNumber: st?.rollNumber ?? '',
        };
      }),
      absences: absenceRows.map((a) => {
        const st = studentMap.get(a.studentId);
        return {
          ...a,
          studentName: st?.fullName ?? 'Student',
          studentRollNumber: st?.rollNumber ?? '',
          revokedAt: a.revokedAt ? a.revokedAt.toISOString() : null,
          createdAt: a.createdAt.toISOString(),
        };
      }),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Get parent boarding history failed:', error);
    throw new AppError(500, 'PARENT_HISTORY_FAILED', 'Failed to load boarding history.', {
      cause: error,
    });
  }
}
