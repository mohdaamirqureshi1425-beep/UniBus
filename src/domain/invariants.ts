import {
  AbsenceScope,
  BoardingMethod,
  BoardingRejectionReason,
  BusStatus,
  DocumentStatus,
  PassStatus,
  TripDirection,
  TripStatus,
} from './enums.ts';
import type {
  Bus,
  College,
  DocumentExpiry,
  GeoPoint,
  ISODateString,
  StudentAbsence,
  StudentProfile,
  Trip,
} from './entities.ts';

export const HYD_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_GPS_MAX_AGE_SECONDS = 120;

const ALLOWED_TRIP_TRANSITIONS: Record<TripStatus, readonly TripStatus[]> = {
  [TripStatus.SCHEDULED]: [TripStatus.ACTIVE, TripStatus.CANCELLED],
  [TripStatus.ACTIVE]: [TripStatus.COMPLETED],
  [TripStatus.COMPLETED]: [],
  [TripStatus.CANCELLED]: [],
};

/**
 * Formats an instant into YYYY-MM-DD in Asia/Kolkata.
 */
export function toIstDateString(date: Date = new Date()): ISODateString {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: HYD_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Validates allowed Trip lifecycle transitions:
 * SCHEDULED -> ACTIVE -> COMPLETED (or SCHEDULED -> CANCELLED).
 */
export function canTransitionTripStatus(from: TripStatus, to: TripStatus): boolean {
  return ALLOWED_TRIP_TRANSITIONS[from].includes(to);
}

/**
 * Returns true if a substitute bus is currently assigned to the trip.
 */
export function isSubstituteBusTrip(trip: Pick<Trip, 'plannedBusId' | 'actualBusId'>): boolean {
  return trip.plannedBusId !== trip.actualBusId;
}

/**
 * Haversine distance in meters between two WGS84 points.
 */
export function haversineDistanceMeters(a: GeoPoint, b: GeoPoint): number {
  const earthRadiusM = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return Math.round(2 * earthRadiusM * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * Checks whether a student has an active (non-revoked) absence covering a trip.
 */
export function isStudentMarkedAbsentForTrip(
  absences: readonly StudentAbsence[],
  trip: Pick<Trip, 'id' | 'serviceDate' | 'direction'>
): boolean {
  return absences.some((absence) => {
    if (absence.revokedAt) return false;
    if (absence.tripId && absence.tripId === trip.id) return true;
    if (absence.serviceDate !== trip.serviceDate) return false;
    if (absence.scope === AbsenceScope.BOTH) return true;
    return (
      (absence.scope === AbsenceScope.TO_CAMPUS && trip.direction === TripDirection.TO_CAMPUS) ||
      (absence.scope === AbsenceScope.FROM_CAMPUS && trip.direction === TripDirection.FROM_CAMPUS)
    );
  });
}

export interface BoardingEvaluationInput {
  college: Pick<College, 'id' | 'defaultProximityRadiusM' | 'requireBoardingProximity'> & {
    enforceCapacityHardStop?: boolean;
  };
  bus: Pick<Bus, 'id' | 'collegeId' | 'publicCode' | 'qrVersion' | 'capacity' | 'status' | 'isActive'>;
  trip: Pick<
    Trip,
    'id' | 'collegeId' | 'routeId' | 'actualBusId' | 'status' | 'lastLat' | 'lastLng' | 'lastGpsAt'
  >;
  student: Pick<
    StudentProfile,
    'id' | 'collegeId' | 'assignedRouteId' | 'passStatus' | 'passValidUntil' | 'allowAnyRouteFallback'
  >;
  method: BoardingMethod;
  scannedQrVersion?: number | null;
  alreadyBoardedOnTrip: boolean;
  currentBoardedCount: number;
  enforceCapacityHardStop?: boolean;
  studentLocation?: GeoPoint | null;
  now?: Date;
  gpsMaxAgeSeconds?: number;
}

export type ProximityStatus =
  | 'VERIFIED'
  | 'OUT_OF_RANGE'
  | 'BUS_GPS_UNAVAILABLE'
  | 'BUS_GPS_STALE'
  | 'RIDER_GPS_UNAVAILABLE';

export interface BoardingEvaluationResult {
  allowed: boolean;
  reason?: BoardingRejectionReason;
  distanceToBusM?: number;
  proximityVerified: boolean;
  proximityStatus: ProximityStatus;
  capacityWarning: boolean;
}

/**
 * Evaluates all permanent bus QR + short-code boarding invariants:
 * 1. Trip must be ACTIVE and belong to the same college.
 * 2. Scanned bus must match trip.actualBusId (handles substitute bus seamlessly).
 * 3. For QR_SCAN, presented qr_version must match bus.qrVersion (revokes old stickers).
 * 4. Student must have an ACTIVE, unexpired pass in the same college and be eligible for the route.
 * 5. Student cannot hold a duplicate BOARDED record on the same trip.
 * 6. Capacity check: rejects only when enforceCapacityHardStop is enabled; otherwise surfaces capacityWarning.
 * 7. Soft proximity check against driver phone GPS snapshot (hard-fails only if requireBoardingProximity=true).
 */
export function evaluateBoardingEligibility(
  input: BoardingEvaluationInput
): BoardingEvaluationResult {
  const now = input.now ?? new Date();
  const todayIst = toIstDateString(now);
  const enforceHardStop =
    input.enforceCapacityHardStop ?? input.college.enforceCapacityHardStop ?? false;
  const baseRejected = (
    reason: BoardingRejectionReason,
    extra: Partial<Pick<BoardingEvaluationResult, 'distanceToBusM' | 'proximityStatus' | 'capacityWarning'>> = {}
  ): BoardingEvaluationResult => ({
    allowed: false,
    reason,
    proximityVerified: false,
    proximityStatus: extra.proximityStatus ?? 'RIDER_GPS_UNAVAILABLE',
    capacityWarning: extra.capacityWarning ?? false,
    ...(extra.distanceToBusM !== undefined ? { distanceToBusM: extra.distanceToBusM } : {}),
  });

  if (
    input.student.collegeId !== input.college.id ||
    input.trip.collegeId !== input.college.id ||
    input.bus.collegeId !== input.college.id
  ) {
    return baseRejected(BoardingRejectionReason.WRONG_COLLEGE);
  }

  if (input.trip.status !== TripStatus.ACTIVE) {
    return baseRejected(BoardingRejectionReason.TRIP_NOT_ACTIVE);
  }

  if (!input.bus.isActive || input.bus.status !== BusStatus.OPERATIONAL || input.trip.actualBusId !== input.bus.id) {
    return baseRejected(BoardingRejectionReason.BUS_MISMATCH);
  }

  if (
    input.method === BoardingMethod.QR_SCAN &&
    input.scannedQrVersion !== input.bus.qrVersion
  ) {
    return baseRejected(BoardingRejectionReason.QR_VERSION_STALE);
  }

  if (
    input.student.passStatus !== PassStatus.ACTIVE ||
    (input.student.passValidUntil && input.student.passValidUntil < todayIst)
  ) {
    return baseRejected(BoardingRejectionReason.PASS_EXPIRED_OR_SUSPENDED);
  }

  const routeMatches =
    input.student.assignedRouteId === input.trip.routeId || input.student.allowAnyRouteFallback;
  if (!routeMatches) {
    return baseRejected(BoardingRejectionReason.STUDENT_INELIGIBLE);
  }

  if (input.alreadyBoardedOnTrip) {
    return baseRejected(BoardingRejectionReason.ALREADY_BOARDED);
  }

  const capacityExceeded = input.currentBoardedCount >= input.bus.capacity;
  if (capacityExceeded && enforceHardStop) {
    return baseRejected(BoardingRejectionReason.BUS_AT_CAPACITY, { capacityWarning: true });
  }

  // Soft proximity verification using driver's phone GPS
  let distanceToBusM: number | undefined;
  let proximityVerified = false;
  let proximityStatus: ProximityStatus = 'RIDER_GPS_UNAVAILABLE';

  const hasBusGps =
    input.trip.lastLat != null && input.trip.lastLng != null && input.trip.lastGpsAt != null;

  if (!hasBusGps) {
    proximityStatus = 'BUS_GPS_UNAVAILABLE';
  } else if (!input.studentLocation) {
    proximityStatus = 'RIDER_GPS_UNAVAILABLE';
  } else {
    const maxAgeMs = (input.gpsMaxAgeSeconds ?? DEFAULT_GPS_MAX_AGE_SECONDS) * 1000;
    const gpsAgeMs = now.getTime() - new Date(input.trip.lastGpsAt!).getTime();

    if (gpsAgeMs <= maxAgeMs) {
      distanceToBusM = haversineDistanceMeters(input.studentLocation, {
        lat: input.trip.lastLat!,
        lng: input.trip.lastLng!,
      });
      proximityVerified = distanceToBusM <= input.college.defaultProximityRadiusM;
      proximityStatus = proximityVerified ? 'VERIFIED' : 'OUT_OF_RANGE';
    } else {
      proximityStatus = 'BUS_GPS_STALE';
      if (input.college.requireBoardingProximity) {
        return baseRejected(BoardingRejectionReason.GPS_STALE, {
          proximityStatus,
          capacityWarning: capacityExceeded,
        });
      }
    }
  }

  if (input.college.requireBoardingProximity && !proximityVerified) {
    return baseRejected(BoardingRejectionReason.PROXIMITY_FAILED, {
      distanceToBusM,
      proximityStatus,
      capacityWarning: capacityExceeded,
    });
  }

  return {
    allowed: true,
    distanceToBusM,
    proximityVerified,
    proximityStatus,
    capacityWarning: capacityExceeded,
  };
}

/**
 * Computes DocumentExpiry status relative to an IST calendar date.
 */
export function computeDocumentStatus(
  doc: Pick<DocumentExpiry, 'expiryDate' | 'alertBeforeDays'>,
  todayIst: ISODateString = toIstDateString()
): DocumentStatus {
  if (doc.expiryDate < todayIst) {
    return DocumentStatus.EXPIRED;
  }
  const expiryMs = Date.parse(`${doc.expiryDate}T00:00:00+05:30`);
  const todayMs = Date.parse(`${todayIst}T00:00:00+05:30`);
  const daysRemaining = Math.floor((expiryMs - todayMs) / (24 * 60 * 60 * 1000));
  return daysRemaining <= doc.alertBeforeDays
    ? DocumentStatus.EXPIRING_SOON
    : DocumentStatus.VALID;
}
