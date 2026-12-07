import { and, asc, desc, eq, inArray, lt, ne, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  boardingRecords,
  buses,
  driverProfiles,
  incidents,
  parentLinks,
  roles,
  routeStops,
  routes,
  stops,
  studentProfiles,
  tripLocationPings,
  trips,
  userRoles,
  users,
} from '../../db/schema.ts';
import { canTransitionTripStatus, toIstDateString } from '../../domain/invariants.ts';
import { TripStatus } from '../../domain/enums.ts';
import {
  DRIVER_PING_MAX_INTERVAL_SECONDS,
  DRIVER_PING_MIN_INTERVAL_SECONDS,
  DRIVER_PING_RECOMMENDED_SECONDS,
  deriveBusHealthStatus,
  estimateNearestRouteStop,
  evaluateGpsFreshness,
  fuseStudentLocationStub,
  type BusHealthStatus,
} from '../../domain/telemetry.ts';
import type { AuthenticatedUser } from '../auth/session.ts';
import { AppError } from '../errors.ts';
import { notificationService } from '../notifications/notificationService.ts';
import { getParentBoardingStatusAction } from './boardingActions.ts';
import {
  dispatchNotificationEventAction,
  evaluateNotBoardedAlertsForTripAction,
  notifyDriverTripNotStarted,
  notifyRidersOnTripReached,
} from './notificationActions.ts';

const BREADCRUMB_THROTTLE_MS = 15_000;
const MAX_BREADCRUMBS_PER_TRIP = 600;
const BREADCRUMB_RETENTION_DAYS = 60;

export async function notifyAdminsOnBusHealthTransition(params: {
  collegeId: string;
  tripId: string;
  routeId: string;
  healthStatus: BusHealthStatus;
  lastHealthAlertState: string | null;
  detailText: string;
}) {
  if (params.healthStatus !== 'GPS_STALE' && params.healthStatus !== 'BATTERY_LOW') {
    return;
  }
  if (params.lastHealthAlertState === params.healthStatus) {
    return;
  }

  const now = new Date();
  await db
    .update(trips)
    .set({
      lastHealthAlertState: params.healthStatus,
      lastHealthAlertAt: now,
      healthStatus: params.healthStatus,
      updatedAt: now,
    })
    .where(eq(trips.id, params.tripId));

  const [[tripMeta], adminRoleRows] = await Promise.all([
    db
      .select({
        routeCode: routes.code,
        busFleetNumber: buses.fleetNumber,
      })
      .from(trips)
      .innerJoin(routes, eq(trips.routeId, routes.id))
      .innerJoin(buses, eq(trips.actualBusId, buses.id))
      .where(eq(trips.id, params.tripId))
      .limit(1),
    db
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(and(eq(userRoles.collegeId, params.collegeId), eq(roles.code, 'ADMIN'))),
  ]);

  const recipientIds = Array.from(new Set(adminRoleRows.map((r) => r.userId)));
  if (recipientIds.length === 0) return;

  const busLabel = tripMeta?.busFleetNumber ? `Bus ${tripMeta.busFleetNumber}` : 'Active bus';
  const routeLabel = tripMeta?.routeCode || 'Route';
  const title =
    params.healthStatus === 'BATTERY_LOW'
      ? `Low Driver Battery · ${busLabel} (${routeLabel})`
      : `GPS Stale · ${busLabel} (${routeLabel})`;
  const body = `${busLabel} on ${routeLabel}: ${params.detailText}`;

  await notificationService.sendBulk(
    recipientIds.map((recipientUserId) => ({
      recipientUserId,
      collegeId: params.collegeId,
      event: 'bus-health-alert',
      priority: 'HIGH',
      title: title.slice(0, 140),
      body: body.slice(0, 500),
      tripId: params.tripId,
      routeId: params.routeId,
      dedupeKey: `health:${params.tripId}:${params.healthStatus}`,
      data: {
        tripId: params.tripId,
        routeId: params.routeId,
        healthStatus: params.healthStatus,
        busFleetNumber: tripMeta?.busFleetNumber ?? null,
        routeCode: tripMeta?.routeCode ?? null,
      },
    }))
  );
}

function validateGpsCoordinates(input: {
  lat: number;
  lng: number;
  accuracyM?: number | null;
  speedMps?: number | null;
  headingDeg?: number | null;
}) {
  if (
    typeof input.lat !== 'number' ||
    typeof input.lng !== 'number' ||
    Number.isNaN(input.lat) ||
    Number.isNaN(input.lng) ||
    input.lat < -90 ||
    input.lat > 90 ||
    input.lng < -180 ||
    input.lng > 180
  ) {
    throw new AppError(400, 'INVALID_COORDINATES', 'Valid WGS84 latitude and longitude are required.');
  }

  if (
    input.accuracyM !== undefined &&
    input.accuracyM !== null &&
    (Number.isNaN(input.accuracyM) || input.accuracyM < 0 || input.accuracyM > 10_000)
  ) {
    throw new AppError(400, 'INVALID_ACCURACY', 'GPS accuracy must be between 0 and 10000 meters.');
  }

  if (
    input.speedMps !== undefined &&
    input.speedMps !== null &&
    (Number.isNaN(input.speedMps) || input.speedMps < 0 || input.speedMps > 80)
  ) {
    throw new AppError(400, 'INVALID_SPEED', 'Speed must be between 0 and 80 m/s.');
  }

  if (
    input.headingDeg !== undefined &&
    input.headingDeg !== null &&
    (Number.isNaN(input.headingDeg) || input.headingDeg < 0 || input.headingDeg > 360)
  ) {
    throw new AppError(400, 'INVALID_HEADING', 'Heading must be between 0 and 360 degrees.');
  }
}

async function loadOrderedStopsByRouteIds(routeIds: string[]) {
  if (routeIds.length === 0) return new Map<string, Array<{
    stopOrder: number;
    stopId: string;
    stopCode: string;
    stopName: string;
    landmark: string | null;
    latitude: number;
    longitude: number;
    geofenceRadiusM: number;
    offsetMinutesFromStart: number;
  }>>();

  const rows = await db
    .select({
      routeId: routeStops.routeId,
      stopOrder: routeStops.stopOrder,
      stopId: stops.id,
      stopCode: stops.code,
      stopName: stops.name,
      landmark: stops.landmark,
      latitude: stops.latitude,
      longitude: stops.longitude,
      geofenceRadiusM: stops.geofenceRadiusM,
      offsetMinutesFromStart: routeStops.offsetMinutesFromStart,
    })
    .from(routeStops)
    .innerJoin(stops, eq(routeStops.stopId, stops.id))
    .where(inArray(routeStops.routeId, routeIds))
    .orderBy(asc(routeStops.stopOrder));

  const map = new Map<string, Array<{
    stopOrder: number;
    stopId: string;
    stopCode: string;
    stopName: string;
    landmark: string | null;
    latitude: number;
    longitude: number;
    geofenceRadiusM: number;
    offsetMinutesFromStart: number;
  }>>();

  for (const row of rows) {
    const list = map.get(row.routeId) ?? [];
    list.push({
      stopOrder: row.stopOrder,
      stopId: row.stopId,
      stopCode: row.stopCode,
      stopName: row.stopName,
      landmark: row.landmark,
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      geofenceRadiusM: row.geofenceRadiusM,
      offsetMinutesFromStart: row.offsetMinutesFromStart,
    });
    map.set(row.routeId, list);
  }

  return map;
}

async function resolveDriverProfileForUser(userId: string) {
  const [driver] = await db
    .select()
    .from(driverProfiles)
    .where(eq(driverProfiles.userId, userId))
    .limit(1);

  if (!driver) {
    throw new AppError(403, 'DRIVER_PROFILE_MISSING', 'No driver profile is linked to this account.');
  }
  if (driver.approvalStatus !== 'APPROVED' || driver.status === 'SUSPENDED') {
    throw new AppError(403, 'DRIVER_NOT_APPROVED', 'Driver profile must be approved and active.');
  }
  return driver;
}

function isAdminForCollege(authUser: AuthenticatedUser, collegeId: string): boolean {
  return (
    authUser.roles.some((r) => r.roleCode === 'ADMIN' && r.collegeId === collegeId) ||
    (authUser.role === 'ADMIN' && authUser.status === 'APPROVED')
  );
}

// ---------------------------------------------------------------------------
// Driver Trip Lifecycle: List, Start, Complete, Location Ping (15-30s)
// ---------------------------------------------------------------------------

export async function listDriverAssignedTripsAction(
  authUser: AuthenticatedUser,
  serviceDate?: string
) {
  const targetDate = serviceDate || toIstDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new AppError(400, 'INVALID_DATE', 'serviceDate must use YYYY-MM-DD format.');
  }

  try {
    const driver = await resolveDriverProfileForUser(authUser.id);

    const tripRows = await db
      .select({
        id: trips.id,
        collegeId: trips.collegeId,
        routeId: trips.routeId,
        serviceDate: trips.serviceDate,
        direction: trips.direction,
        status: trips.status,
        plannedBusId: trips.plannedBusId,
        actualBusId: trips.actualBusId,
        substituteReason: trips.substituteReason,
        scheduledStartAt: trips.scheduledStartAt,
        startedAt: trips.startedAt,
        completedAt: trips.completedAt,
        lastLat: trips.lastLat,
        lastLng: trips.lastLng,
        lastGpsAccuracyM: trips.lastGpsAccuracyM,
        lastSpeedMps: trips.lastSpeedMps,
        lastHeadingDeg: trips.lastHeadingDeg,
        lastGpsAt: trips.lastGpsAt,
        lastBatteryLevel: trips.lastBatteryLevel,
        lastBatteryCharging: trips.lastBatteryCharging,
        lastLocationAgeSec: trips.lastLocationAgeSec,
        currentStopOrder: trips.currentStopOrder,
        routeCode: routes.code,
        routeName: routes.name,
        busFleetNumber: buses.fleetNumber,
        busPublicCode: buses.publicCode,
        busRegistrationNo: buses.registrationNo,
        busCapacity: buses.capacity,
      })
      .from(trips)
      .innerJoin(routes, eq(trips.routeId, routes.id))
      .innerJoin(buses, eq(trips.actualBusId, buses.id))
      .where(and(eq(trips.actualDriverId, driver.id), eq(trips.serviceDate, targetDate)))
      .orderBy(asc(trips.scheduledStartAt));

    const routeIds = Array.from(new Set(tripRows.map((t) => t.routeId)));
    const stopsByRoute = await loadOrderedStopsByRouteIds(routeIds);

    return {
      serviceDate: targetDate,
      pingPolicy: {
        minIntervalSeconds: DRIVER_PING_MIN_INTERVAL_SECONDS,
        maxIntervalSeconds: DRIVER_PING_MAX_INTERVAL_SECONDS,
        recommendedIntervalSeconds: DRIVER_PING_RECOMMENDED_SECONDS,
      },
      trips: tripRows.map((t) => ({
        id: t.id,
        collegeId: t.collegeId,
        routeId: t.routeId,
        routeCode: t.routeCode,
        routeName: t.routeName,
        serviceDate: t.serviceDate,
        direction: t.direction,
        status: t.status,
        isSubstituteBus: t.plannedBusId !== t.actualBusId,
        substituteReason: t.substituteReason,
        bus: {
          id: t.actualBusId,
          fleetNumber: t.busFleetNumber,
          publicCode: t.busPublicCode,
          registrationNo: t.busRegistrationNo,
          capacity: t.busCapacity,
        },
        scheduledStartAt: t.scheduledStartAt,
        startedAt: t.startedAt,
        completedAt: t.completedAt,
        telemetry: {
          lat: t.lastLat !== null ? Number(t.lastLat) : null,
          lng: t.lastLng !== null ? Number(t.lastLng) : null,
          accuracyM: t.lastGpsAccuracyM,
          speedMps: t.lastSpeedMps !== null ? Number(t.lastSpeedMps) : null,
          headingDeg: t.lastHeadingDeg,
          lastGpsAt: t.lastGpsAt,
          batteryLevel: t.lastBatteryLevel,
          batteryCharging: t.lastBatteryCharging,
          locationAgeSec: t.lastLocationAgeSec,
          health: deriveBusHealthStatus({
            lastGpsAt: t.lastGpsAt,
            accuracyM: t.lastGpsAccuracyM,
            locationAgeSec: t.lastLocationAgeSec,
            batteryLevel: t.lastBatteryLevel,
            batteryCharging: t.lastBatteryCharging,
          }),
          currentStopOrder: t.currentStopOrder,
          gpsFreshness: evaluateGpsFreshness(t.lastGpsAt),
        },
        stops: stopsByRoute.get(t.routeId) ?? [],
      })),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('List driver assigned trips failed:', error);
    throw new AppError(500, 'DRIVER_TRIPS_FAILED', 'Failed to load driver trips.', { cause: error });
  }
}

export async function startDriverTripAction(
  authUser: AuthenticatedUser,
  tripId: string,
  initialGps?: {
    lat: number;
    lng: number;
    accuracyM?: number | null;
    speedMps?: number | null;
    headingDeg?: number | null;
  }
) {
  if (initialGps) {
    validateGpsCoordinates(initialGps);
  }

  try {
    const [tripRow] = await db.select().from(trips).where(eq(trips.id, tripId)).limit(1);
    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    const adminOverride = isAdminForCollege(authUser, tripRow.collegeId);
    if (!adminOverride) {
      const driver = await resolveDriverProfileForUser(authUser.id);
      if (tripRow.actualDriverId !== driver.id) {
        throw new AppError(403, 'DRIVER_TRIP_FORBIDDEN', 'You are not assigned to this trip.');
      }
    }

    if (!canTransitionTripStatus(tripRow.status as TripStatus, TripStatus.ACTIVE)) {
      throw new AppError(
        409,
        'INVALID_TRIP_TRANSITION',
        `Cannot start trip from status ${tripRow.status}. Only SCHEDULED trips can be started.`
      );
    }

    const [activeDriverTrip] = await db
      .select({ id: trips.id })
      .from(trips)
      .where(
        and(
          eq(trips.actualDriverId, tripRow.actualDriverId),
          eq(trips.status, 'ACTIVE'),
          ne(trips.id, tripId)
        )
      )
      .limit(1);

    if (activeDriverTrip) {
      throw new AppError(
        409,
        'DRIVER_ALREADY_ACTIVE',
        'Complete your currently active trip before starting another trip.'
      );
    }

    const [activeBusTrip] = await db
      .select({ id: trips.id })
      .from(trips)
      .where(
        and(
          eq(trips.actualBusId, tripRow.actualBusId),
          eq(trips.status, 'ACTIVE'),
          ne(trips.id, tripId)
        )
      )
      .limit(1);

    if (activeBusTrip) {
      throw new AppError(
        409,
        'BUS_ALREADY_ACTIVE',
        'This bus already has an active trip in progress.'
      );
    }

    const now = new Date();
    let currentStopOrder = tripRow.currentStopOrder;

    if (initialGps) {
      const stopsMap = await loadOrderedStopsByRouteIds([tripRow.routeId]);
      const nearest = estimateNearestRouteStop(
        initialGps.lat,
        initialGps.lng,
        stopsMap.get(tripRow.routeId) ?? []
      );
      if (nearest.insideGeofence && nearest.nearestStopOrder !== null) {
        currentStopOrder = nearest.nearestStopOrder;
      }
    }

    const [updated] = await db.transaction(async (tx) => {
      const res = await tx
        .update(trips)
        .set({
          status: 'ACTIVE',
          startedAt: now,
          ...(initialGps
            ? {
                lastLat: initialGps.lat.toFixed(6),
                lastLng: initialGps.lng.toFixed(6),
                lastGpsAccuracyM:
                  initialGps.accuracyM !== undefined && initialGps.accuracyM !== null
                    ? Math.round(initialGps.accuracyM)
                    : null,
                lastSpeedMps:
                  initialGps.speedMps !== undefined && initialGps.speedMps !== null
                    ? initialGps.speedMps.toFixed(2)
                    : null,
                lastHeadingDeg:
                  initialGps.headingDeg !== undefined && initialGps.headingDeg !== null
                    ? Math.round(initialGps.headingDeg)
                    : null,
                lastGpsAt: now,
                currentStopOrder,
              }
            : {}),
          updatedAt: now,
        })
        .where(eq(trips.id, tripId))
        .returning();

      if (initialGps) {
        await tx.insert(tripLocationPings).values({
          collegeId: tripRow.collegeId,
          tripId,
          recordedByUserId: authUser.id,
          source: 'DRIVER_GPS',
          latitude: initialGps.lat.toFixed(6),
          longitude: initialGps.lng.toFixed(6),
          accuracyM:
            initialGps.accuracyM !== undefined && initialGps.accuracyM !== null
              ? Math.round(initialGps.accuracyM)
              : null,
          speedMps:
            initialGps.speedMps !== undefined && initialGps.speedMps !== null
              ? initialGps.speedMps.toFixed(2)
              : null,
          headingDeg:
            initialGps.headingDeg !== undefined && initialGps.headingDeg !== null
              ? Math.round(initialGps.headingDeg)
              : null,
          capturedAt: now,
        });
      }

      return res;
    });

    return {
      ok: true,
      trip: updated,
      gpsFreshness: evaluateGpsFreshness(updated.lastGpsAt, now),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Start driver trip failed:', error);
    throw new AppError(500, 'START_TRIP_FAILED', 'Failed to start trip.', { cause: error });
  }
}

export async function completeDriverTripAction(authUser: AuthenticatedUser, tripId: string) {
  try {
    const [tripRow] = await db.select().from(trips).where(eq(trips.id, tripId)).limit(1);
    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    const adminOverride = isAdminForCollege(authUser, tripRow.collegeId);
    if (!adminOverride) {
      const driver = await resolveDriverProfileForUser(authUser.id);
      if (tripRow.actualDriverId !== driver.id) {
        throw new AppError(403, 'DRIVER_TRIP_FORBIDDEN', 'You are not assigned to this trip.');
      }
    }

    if (!canTransitionTripStatus(tripRow.status as TripStatus, TripStatus.COMPLETED)) {
      throw new AppError(
        409,
        'INVALID_TRIP_TRANSITION',
        `Cannot complete trip from status ${tripRow.status}. Only ACTIVE trips can be completed.`
      );
    }

    const now = new Date();
    const [updated] = await db
      .update(trips)
      .set({
        status: 'COMPLETED',
        completedAt: now,
        updatedAt: now,
      })
      .where(eq(trips.id, tripId))
      .returning();

    void notifyRidersOnTripReached({
      collegeId: tripRow.collegeId,
      tripId,
      routeId: tripRow.routeId,
    }).catch((err) => console.error('Trip reached push hook error:', err));

    void evaluateNotBoardedAlertsForTripAction(tripRow.collegeId, tripId, now).catch((err) =>
      console.error('Complete trip not-boarded evaluation error:', err)
    );

    const retentionCutoff = new Date(
      now.getTime() - BREADCRUMB_RETENTION_DAYS * 24 * 60 * 60 * 1000
    );
    void db
      .delete(tripLocationPings)
      .where(
        and(
          eq(tripLocationPings.collegeId, tripRow.collegeId),
          lt(tripLocationPings.capturedAt, retentionCutoff)
        )
      )
      .catch((err) => console.error('Breadcrumb retention cleanup error:', err));

    return {
      ok: true,
      trip: updated,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Complete driver trip failed:', error);
    throw new AppError(500, 'COMPLETE_TRIP_FAILED', 'Failed to complete trip.', { cause: error });
  }
}

export async function recordDriverLocationPingAction(
  authUser: AuthenticatedUser,
  tripId: string,
  input: {
    lat: number;
    lng: number;
    accuracyM?: number | null;
    speedMps?: number | null;
    headingDeg?: number | null;
    batteryLevel?: number | null;
    batteryCharging?: boolean | null;
    locationAgeSec?: number | null;
    capturedAt?: string | null;
  }
) {
  validateGpsCoordinates(input);

  if (
    input.batteryLevel !== undefined &&
    input.batteryLevel !== null &&
    (Number.isNaN(input.batteryLevel) || input.batteryLevel < 0 || input.batteryLevel > 100)
  ) {
    throw new AppError(400, 'INVALID_BATTERY_LEVEL', 'batteryLevel must be between 0 and 100.');
  }
  if (
    input.locationAgeSec !== undefined &&
    input.locationAgeSec !== null &&
    (Number.isNaN(input.locationAgeSec) || input.locationAgeSec < 0 || input.locationAgeSec > 86_400)
  ) {
    throw new AppError(400, 'INVALID_LOCATION_AGE', 'locationAgeSec must be >= 0.');
  }

  const capturedAt = input.capturedAt ? new Date(input.capturedAt) : new Date();
  if (Number.isNaN(capturedAt.getTime())) {
    throw new AppError(400, 'INVALID_TIMESTAMP', 'capturedAt must be a valid ISO timestamp.');
  }

  try {
    const [tripRow] = await db.select().from(trips).where(eq(trips.id, tripId)).limit(1);
    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    const adminOverride = isAdminForCollege(authUser, tripRow.collegeId);
    if (!adminOverride) {
      const driver = await resolveDriverProfileForUser(authUser.id);
      if (tripRow.actualDriverId !== driver.id) {
        throw new AppError(403, 'DRIVER_TRIP_FORBIDDEN', 'You are not assigned to this trip.');
      }
    }

    if (tripRow.status !== 'ACTIVE') {
      throw new AppError(
        409,
        tripRow.status === 'SCHEDULED' ? 'TRIP_NOT_STARTED' : 'TRIP_NOT_ACTIVE',
        tripRow.status === 'SCHEDULED'
          ? 'Start the trip before streaming GPS location pings.'
          : `Cannot accept GPS pings when trip status is ${tripRow.status}.`
      );
    }

    const now = new Date();
    const effectiveCapturedAt = capturedAt.getTime() > now.getTime() + 10_000 ? now : capturedAt;

    if (tripRow.lastGpsAt && effectiveCapturedAt.getTime() < tripRow.lastGpsAt.getTime()) {
      const existingHealth = deriveBusHealthStatus({
        lastGpsAt: tripRow.lastGpsAt,
        accuracyM: tripRow.lastGpsAccuracyM,
        locationAgeSec: tripRow.lastLocationAgeSec,
        batteryLevel: tripRow.lastBatteryLevel,
        batteryCharging: tripRow.lastBatteryCharging,
        now,
      });
      return {
        ok: true,
        ignoredOutOfOrder: true,
        tripId,
        currentStopOrder: tripRow.currentStopOrder,
        gpsFreshness: evaluateGpsFreshness(tripRow.lastGpsAt, now),
        health: existingHealth,
        recommendedNextPingSeconds: DRIVER_PING_RECOMMENDED_SECONDS,
      };
    }

    const stopsMap = await loadOrderedStopsByRouteIds([tripRow.routeId]);
    const orderedStops = stopsMap.get(tripRow.routeId) ?? [];
    const nearest = estimateNearestRouteStop(input.lat, input.lng, orderedStops);

    let nextStopOrder = tripRow.currentStopOrder;
    if (nearest.insideGeofence && nearest.nearestStopOrder !== null) {
      nextStopOrder = nearest.nearestStopOrder;
    }

    const accuracyVal =
      input.accuracyM !== undefined && input.accuracyM !== null ? Math.round(input.accuracyM) : null;
    const speedVal =
      input.speedMps !== undefined && input.speedMps !== null ? input.speedMps.toFixed(2) : null;
    const headingVal =
      input.headingDeg !== undefined && input.headingDeg !== null
        ? Math.round(input.headingDeg)
        : null;
    const batteryLevelVal =
      input.batteryLevel !== undefined && input.batteryLevel !== null
        ? Math.round(input.batteryLevel)
        : tripRow.lastBatteryLevel;
    const batteryChargingVal =
      input.batteryCharging !== undefined && input.batteryCharging !== null
        ? Boolean(input.batteryCharging)
        : tripRow.lastBatteryCharging;
    const locationAgeSecVal =
      input.locationAgeSec !== undefined && input.locationAgeSec !== null
        ? Math.round(input.locationAgeSec)
        : null;

    const health = deriveBusHealthStatus({
      lastGpsAt: effectiveCapturedAt,
      accuracyM: accuracyVal,
      locationAgeSec: locationAgeSecVal,
      batteryLevel: batteryLevelVal,
      batteryCharging: batteryChargingVal,
      now,
    });

    const breadcrumbSaved = await db.transaction(async (tx) => {
      await tx
        .update(trips)
        .set({
          lastLat: input.lat.toFixed(6),
          lastLng: input.lng.toFixed(6),
          lastGpsAccuracyM: accuracyVal,
          lastSpeedMps: speedVal,
          lastHeadingDeg: headingVal,
          lastGpsAt: effectiveCapturedAt,
          lastBatteryLevel: batteryLevelVal,
          lastBatteryCharging: batteryChargingVal,
          lastLocationAgeSec: locationAgeSecVal,
          healthStatus: health.status,
          currentStopOrder: nextStopOrder,
          updatedAt: now,
        })
        .where(eq(trips.id, tripId));

      const [latestPing] = await tx
        .select({ capturedAt: tripLocationPings.capturedAt })
        .from(tripLocationPings)
        .where(eq(tripLocationPings.tripId, tripId))
        .orderBy(desc(tripLocationPings.capturedAt))
        .limit(1);

      const elapsedMs = latestPing
        ? effectiveCapturedAt.getTime() - latestPing.capturedAt.getTime()
        : BREADCRUMB_THROTTLE_MS + 1;
      const stopChanged = nextStopOrder !== tripRow.currentStopOrder;

      if (elapsedMs < BREADCRUMB_THROTTLE_MS && !stopChanged) {
        return false;
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(tripLocationPings)
        .where(eq(tripLocationPings.tripId, tripId));

      if ((countRow?.count ?? 0) >= MAX_BREADCRUMBS_PER_TRIP) {
        return false;
      }

      await tx.insert(tripLocationPings).values({
        collegeId: tripRow.collegeId,
        tripId,
        recordedByUserId: authUser.id,
        source: 'DRIVER_GPS',
        latitude: input.lat.toFixed(6),
        longitude: input.lng.toFixed(6),
        accuracyM: accuracyVal,
        speedMps: speedVal,
        headingDeg: headingVal,
        batteryLevel: batteryLevelVal,
        batteryCharging: batteryChargingVal,
        capturedAt: effectiveCapturedAt,
      });

      return true;
    });

    if (health.status === 'BATTERY_LOW' || health.status === 'GPS_STALE') {
      void notifyAdminsOnBusHealthTransition({
        collegeId: tripRow.collegeId,
        tripId,
        routeId: tripRow.routeId,
        healthStatus: health.status,
        lastHealthAlertState: tripRow.lastHealthAlertState,
        detailText: health.label,
      }).catch((err) => console.error('Bus health alert dispatch failed:', err));
    }

    return {
      ok: true,
      ignoredOutOfOrder: false,
      breadcrumbSaved,
      tripId,
      currentStopOrder: nextStopOrder,
      nearestStop: nearest,
      gpsFreshness: evaluateGpsFreshness(effectiveCapturedAt, now),
      health,
      recommendedNextPingSeconds: DRIVER_PING_RECOMMENDED_SECONDS,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Record driver GPS ping failed:', error);
    throw new AppError(500, 'GPS_PING_FAILED', 'Failed to record driver location ping.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Early Board Scan / "Trip Not Started" Check
// ---------------------------------------------------------------------------

export async function checkEarlyBoardScanAction(
  authUser: AuthenticatedUser,
  input: {
    busPublicCode: string;
    qrVersion?: number | null;
  }
) {
  const publicCode = input.busPublicCode.trim().toUpperCase();
  if (!publicCode) {
    throw new AppError(400, 'MISSING_BUS_CODE', 'Bus short code is required.');
  }

  try {
    const [busRow] = await db
      .select()
      .from(buses)
      .where(eq(buses.publicCode, publicCode))
      .limit(1);

    if (!busRow || !busRow.isActive) {
      throw new AppError(404, 'BUS_NOT_FOUND', `No active bus found with code ${publicCode}.`);
    }

    if (
      input.qrVersion !== undefined &&
      input.qrVersion !== null &&
      Number(input.qrVersion) !== busRow.qrVersion
    ) {
      throw new AppError(
        409,
        'QR_VERSION_STALE',
        'This bus QR sticker is outdated. Scan the latest sticker or enter the bus short code.'
      );
    }

    const todayIst = toIstDateString();
    const busTrips = await db
      .select({
        id: trips.id,
        collegeId: trips.collegeId,
        routeId: trips.routeId,
        actualDriverId: trips.actualDriverId,
        serviceDate: trips.serviceDate,
        direction: trips.direction,
        status: trips.status,
        scheduledStartAt: trips.scheduledStartAt,
        startedAt: trips.startedAt,
        lastGpsAt: trips.lastGpsAt,
        routeCode: routes.code,
        routeName: routes.name,
      })
      .from(trips)
      .innerJoin(routes, eq(trips.routeId, routes.id))
      .where(and(eq(trips.actualBusId, busRow.id), eq(trips.serviceDate, todayIst)))
      .orderBy(asc(trips.scheduledStartAt));

    const activeTrip = busTrips.find((t) => t.status === 'ACTIVE');
    if (activeTrip) {
      return {
        ready: true,
        code: 'TRIP_ACTIVE',
        bus: {
          id: busRow.id,
          fleetNumber: busRow.fleetNumber,
          publicCode: busRow.publicCode,
          qrVersion: busRow.qrVersion,
        },
        trip: {
          ...activeTrip,
          gpsFreshness: evaluateGpsFreshness(activeTrip.lastGpsAt),
        },
      };
    }

    const scheduledTrip = busTrips.find((t) => t.status === 'SCHEDULED');
    if (scheduledTrip) {
      const scheduledIst = new Date(scheduledTrip.scheduledStartAt).toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
      });
      void notifyDriverTripNotStarted({
        collegeId: scheduledTrip.collegeId,
        tripId: scheduledTrip.id,
        routeId: scheduledTrip.routeId,
        actualDriverId: scheduledTrip.actualDriverId,
        busFleetNumber: busRow.fleetNumber,
        routeCode: scheduledTrip.routeCode,
        scheduledTimeIst: scheduledIst,
      }).catch((err) => console.error('Trip-not-started push hook error:', err));

      throw new AppError(
        409,
        'TRIP_NOT_STARTED',
        `Trip not started yet for bus ${busRow.fleetNumber} (${scheduledTrip.routeCode} scheduled at ${scheduledIst} IST). Ask the driver to start the trip before boarding.`
      );
    }

    throw new AppError(
      404,
      'NO_ACTIVE_OR_SCHEDULED_TRIP',
      `No active or upcoming scheduled trip found today for bus ${busRow.fleetNumber} (${authUser.role}).`
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Early board scan check failed:', error);
    throw new AppError(500, 'SCAN_PRECHECK_FAILED', 'Unable to verify bus trip state.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Live Map Read API for Assigned Riders (Student / Parent / Driver / Admin)
// ---------------------------------------------------------------------------

export async function getLiveTripsForUserAction(
  authUser: AuthenticatedUser,
  options?: { serviceDate?: string; tripId?: string }
) {
  const targetDate = options?.serviceDate || toIstDateString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new AppError(400, 'INVALID_DATE', 'serviceDate must use YYYY-MM-DD format.');
  }

  try {
    const [prefUser] = await db
      .select({ favoriteRouteId: users.favoriteRouteId })
      .from(users)
      .where(eq(users.id, authUser.id))
      .limit(1);
    const favoriteRouteId = prefUser?.favoriteRouteId ?? null;

    let allowedCollegeIds: string[] = [];
    let allowedRouteIds: string[] | null = null; // null means all routes inside allowedCollegeIds
    let restrictedDriverId: string | null = null;

    const adminColleges = authUser.roles
      .filter((r) => r.roleCode === 'ADMIN')
      .map((r) => r.collegeId);

    if (adminColleges.length > 0) {
      allowedCollegeIds = adminColleges;
      allowedRouteIds = null;
    } else if (authUser.roles.some((r) => r.roleCode === 'DRIVER') || authUser.role === 'DRIVER') {
      const driver = await resolveDriverProfileForUser(authUser.id);
      allowedCollegeIds = [driver.collegeId];
      restrictedDriverId = driver.id;
    } else if (authUser.roles.some((r) => r.roleCode === 'PARENT') || authUser.role === 'PARENT') {
      const linkedStudents = await db
        .select({
          collegeId: studentProfiles.collegeId,
          assignedRouteId: studentProfiles.assignedRouteId,
          allowAnyRouteFallback: studentProfiles.allowAnyRouteFallback,
        })
        .from(parentLinks)
        .innerJoin(studentProfiles, eq(parentLinks.studentId, studentProfiles.id))
        .where(
          and(
            eq(parentLinks.parentUserId, authUser.id),
            eq(parentLinks.verificationStatus, 'VERIFIED')
          )
        );

      if (linkedStudents.length === 0) {
        return {
          serviceDate: targetDate,
          scope: 'PARENT_UNLINKED',
          trips: [],
          linkedStudentsStatus: [],
        };
      }

      allowedCollegeIds = Array.from(new Set(linkedStudents.map((s) => s.collegeId)));
      const hasAnyFallback = linkedStudents.some((s) => s.allowAnyRouteFallback);
      if (!hasAnyFallback) {
        allowedRouteIds = Array.from(
          new Set(
            linkedStudents
              .map((s) => s.assignedRouteId)
              .filter((id): id is string => Boolean(id))
          )
        );
        if (allowedRouteIds.length === 0) {
          const parentStatus = await getParentBoardingStatusAction(authUser, targetDate);
          return {
            serviceDate: targetDate,
            scope: 'PARENT_NO_ROUTE_ASSIGNED',
            trips: [],
            linkedStudentsStatus: parentStatus.students,
          };
        }
      }
    } else {
      // STUDENT
      const [student] = await db
        .select()
        .from(studentProfiles)
        .where(eq(studentProfiles.userId, authUser.id))
        .limit(1);

      if (!student || student.approvalStatus !== 'APPROVED' || student.passStatus !== 'ACTIVE') {
        throw new AppError(
          403,
          'STUDENT_PASS_INACTIVE',
          'Live tracking requires an approved and active student bus pass.'
        );
      }

      allowedCollegeIds = [student.collegeId];
      if (!student.allowAnyRouteFallback) {
        const routeSet = new Set<string>();
        if (student.assignedRouteId) routeSet.add(student.assignedRouteId);
        if (favoriteRouteId) routeSet.add(favoriteRouteId);
        if (routeSet.size === 0) {
          return {
            serviceDate: targetDate,
            scope: 'STUDENT_NO_ROUTE_ASSIGNED',
            trips: [],
          };
        }
        allowedRouteIds = Array.from(routeSet);
      }
    }

    if (allowedRouteIds !== null && favoriteRouteId && !allowedRouteIds.includes(favoriteRouteId)) {
      allowedRouteIds = [...allowedRouteIds, favoriteRouteId];
    }

    if (allowedCollegeIds.length === 0) {
      return { serviceDate: targetDate, scope: 'UNSCOPED', trips: [] };
    }

    const conditions = [
      inArray(trips.collegeId, allowedCollegeIds),
      eq(trips.serviceDate, targetDate),
    ];

    if (options?.tripId) {
      conditions.push(eq(trips.id, options.tripId));
    }
    if (allowedRouteIds !== null) {
      conditions.push(inArray(trips.routeId, allowedRouteIds));
    }
    if (restrictedDriverId !== null) {
      conditions.push(eq(trips.actualDriverId, restrictedDriverId));
    }

    const tripRows = await db
      .select({
        id: trips.id,
        collegeId: trips.collegeId,
        routeId: trips.routeId,
        serviceDate: trips.serviceDate,
        direction: trips.direction,
        status: trips.status,
        plannedBusId: trips.plannedBusId,
        actualBusId: trips.actualBusId,
        substituteReason: trips.substituteReason,
        scheduledStartAt: trips.scheduledStartAt,
        startedAt: trips.startedAt,
        completedAt: trips.completedAt,
        lastLat: trips.lastLat,
        lastLng: trips.lastLng,
        lastGpsAccuracyM: trips.lastGpsAccuracyM,
        lastSpeedMps: trips.lastSpeedMps,
        lastHeadingDeg: trips.lastHeadingDeg,
        lastGpsAt: trips.lastGpsAt,
        lastBatteryLevel: trips.lastBatteryLevel,
        lastBatteryCharging: trips.lastBatteryCharging,
        lastLocationAgeSec: trips.lastLocationAgeSec,
        currentStopOrder: trips.currentStopOrder,
        routeCode: routes.code,
        routeName: routes.name,
        busFleetNumber: buses.fleetNumber,
        busPublicCode: buses.publicCode,
        busRegistrationNo: buses.registrationNo,
        busCapacity: buses.capacity,
        driverEmployeeCode: driverProfiles.employeeCode,
        driverName: users.fullName,
      })
      .from(trips)
      .innerJoin(routes, eq(trips.routeId, routes.id))
      .innerJoin(buses, eq(trips.actualBusId, buses.id))
      .innerJoin(driverProfiles, eq(trips.actualDriverId, driverProfiles.id))
      .innerJoin(users, eq(driverProfiles.userId, users.id))
      .where(and(...conditions))
      .orderBy(asc(trips.scheduledStartAt));

    if (options?.tripId && tripRows.length === 0) {
      throw new AppError(404, 'LIVE_TRIP_NOT_FOUND', 'Trip not found or not assigned to your route.');
    }

    const routeIds = Array.from(new Set(tripRows.map((t) => t.routeId)));
    const stopsByRoute = await loadOrderedStopsByRouteIds(routeIds);

    let recentPings: Array<{
      latitude: string;
      longitude: string;
      speedMps: string | null;
      headingDeg: number | null;
      capturedAt: Date;
    }> = [];

    if (options?.tripId && tripRows.length === 1) {
      recentPings = await db
        .select({
          latitude: tripLocationPings.latitude,
          longitude: tripLocationPings.longitude,
          speedMps: tripLocationPings.speedMps,
          headingDeg: tripLocationPings.headingDeg,
          capturedAt: tripLocationPings.capturedAt,
        })
        .from(tripLocationPings)
        .where(eq(tripLocationPings.tripId, options.tripId))
        .orderBy(desc(tripLocationPings.capturedAt))
        .limit(15);
    }

    const now = new Date();
    const isParentScope =
      adminColleges.length === 0 &&
      !restrictedDriverId &&
      (authUser.roles.some((r) => r.roleCode === 'PARENT') || authUser.role === 'PARENT');

    const linkedStudentsStatus = isParentScope
      ? (await getParentBoardingStatusAction(authUser, targetDate)).students
      : undefined;

    return {
      serviceDate: targetDate,
      scope: 'ASSIGNED',
      ...(linkedStudentsStatus !== undefined ? { linkedStudentsStatus } : {}),
      trips: tripRows.map((t) => ({
        id: t.id,
        collegeId: t.collegeId,
        routeId: t.routeId,
        routeCode: t.routeCode,
        routeName: t.routeName,
        serviceDate: t.serviceDate,
        direction: t.direction,
        status: t.status,
        boardingReady: t.status === 'ACTIVE',
        isFavoriteRoute: favoriteRouteId !== null && t.routeId === favoriteRouteId,
        isSubstituteBus: t.plannedBusId !== t.actualBusId,
        substituteReason: t.substituteReason,
        bus: {
          id: t.actualBusId,
          fleetNumber: t.busFleetNumber,
          publicCode: t.busPublicCode,
          registrationNo: t.busRegistrationNo,
          capacity: t.busCapacity,
        },
        driver: {
          name: t.driverName,
          employeeCode: t.driverEmployeeCode,
        },
        scheduledStartAt: t.scheduledStartAt,
        startedAt: t.startedAt,
        completedAt: t.completedAt,
        telemetry: {
          lat: t.lastLat !== null ? Number(t.lastLat) : null,
          lng: t.lastLng !== null ? Number(t.lastLng) : null,
          accuracyM: t.lastGpsAccuracyM,
          speedMps: t.lastSpeedMps !== null ? Number(t.lastSpeedMps) : null,
          headingDeg: t.lastHeadingDeg,
          lastGpsAt: t.lastGpsAt,
          batteryLevel: t.lastBatteryLevel,
          batteryCharging: t.lastBatteryCharging,
          locationAgeSec: t.lastLocationAgeSec,
          health: deriveBusHealthStatus({
            lastGpsAt: t.lastGpsAt,
            accuracyM: t.lastGpsAccuracyM,
            locationAgeSec: t.lastLocationAgeSec,
            batteryLevel: t.lastBatteryLevel,
            batteryCharging: t.lastBatteryCharging,
            now,
          }),
          currentStopOrder: t.currentStopOrder,
          gpsFreshness: evaluateGpsFreshness(t.lastGpsAt, now),
        },
        stops: stopsByRoute.get(t.routeId) ?? [],
        ...(options?.tripId
          ? {
              recentPings: recentPings.map((p) => ({
                lat: Number(p.latitude),
                lng: Number(p.longitude),
                speedMps: p.speedMps !== null ? Number(p.speedMps) : null,
                headingDeg: p.headingDeg,
                capturedAt: p.capturedAt,
              })),
            }
          : {}),
      })),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Get live trips failed:', error);
    throw new AppError(500, 'LIVE_TRIPS_FAILED', 'Failed to load live trip feed.', { cause: error });
  }
}

/**
 * Feature 1 — Ordered trip replay track history (breadcrumbs + stops + boarding markers).
 * RBAC: Admin (same college), Driver (assigned trip), Parent (verified child assigned/boarded).
 */
export async function getTripTrackHistoryAction(
  authUser: AuthenticatedUser,
  tripId: string
) {
  try {
    const [tripRow] = await db
      .select({
        id: trips.id,
        collegeId: trips.collegeId,
        routeId: trips.routeId,
        serviceDate: trips.serviceDate,
        direction: trips.direction,
        status: trips.status,
        actualDriverId: trips.actualDriverId,
        scheduledStartAt: trips.scheduledStartAt,
        startedAt: trips.startedAt,
        completedAt: trips.completedAt,
        routeCode: routes.code,
        routeName: routes.name,
        busFleetNumber: buses.fleetNumber,
        busPublicCode: buses.publicCode,
        driverName: users.fullName,
      })
      .from(trips)
      .innerJoin(routes, eq(trips.routeId, routes.id))
      .innerJoin(buses, eq(trips.actualBusId, buses.id))
      .innerJoin(driverProfiles, eq(trips.actualDriverId, driverProfiles.id))
      .innerJoin(users, eq(driverProfiles.userId, users.id))
      .where(eq(trips.id, tripId))
      .limit(1);

    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    const isAdmin = isAdminForCollege(authUser, tripRow.collegeId);
    let allowedParentStudentIds: string[] | null = null;

    if (!isAdmin) {
      const isDriverRole =
        authUser.roles.some((r) => r.roleCode === 'DRIVER') || authUser.role === 'DRIVER';
      const isParentRole =
        authUser.roles.some((r) => r.roleCode === 'PARENT') || authUser.role === 'PARENT';

      if (isDriverRole) {
        const driver = await resolveDriverProfileForUser(authUser.id);
        if (tripRow.actualDriverId !== driver.id) {
          throw new AppError(403, 'TRIP_TRACK_FORBIDDEN', 'You can only view tracks for your assigned trips.');
        }
      } else if (isParentRole) {
        const linkedStudents = await db
          .select({
            studentId: studentProfiles.id,
            collegeId: studentProfiles.collegeId,
            assignedRouteId: studentProfiles.assignedRouteId,
            allowAnyRouteFallback: studentProfiles.allowAnyRouteFallback,
          })
          .from(parentLinks)
          .innerJoin(studentProfiles, eq(parentLinks.studentId, studentProfiles.id))
          .where(
            and(
              eq(parentLinks.parentUserId, authUser.id),
              eq(parentLinks.verificationStatus, 'VERIFIED')
            )
          );

        const linkedIds = linkedStudents.map((s) => s.studentId);
        if (linkedIds.length === 0) {
          throw new AppError(403, 'TRIP_TRACK_FORBIDDEN', 'No verified student links found.');
        }

        const childBoardingsOnTrip = await db
          .select({ studentId: boardingRecords.studentId })
          .from(boardingRecords)
          .where(
            and(
              eq(boardingRecords.tripId, tripId),
              inArray(boardingRecords.studentId, linkedIds),
              eq(boardingRecords.status, 'BOARDED')
            )
          );
        const boardedChildSet = new Set(childBoardingsOnTrip.map((b) => b.studentId));

        const matchingStudents = linkedStudents.filter(
          (s) =>
            s.collegeId === tripRow.collegeId &&
            (s.assignedRouteId === tripRow.routeId ||
              s.allowAnyRouteFallback ||
              boardedChildSet.has(s.studentId))
        );

        if (matchingStudents.length === 0) {
          throw new AppError(
            403,
            'TRIP_TRACK_FORBIDDEN',
            'You can only view trip tracks for your verified linked children.'
          );
        }
        allowedParentStudentIds = linkedIds;
      } else {
        throw new AppError(403, 'TRIP_TRACK_FORBIDDEN', 'Only Transport Admins or linked Parents can replay trips.');
      }
    }

    const [pingRows, stopsMap, boardingRows] = await Promise.all([
      db
        .select({
          id: tripLocationPings.id,
          latitude: tripLocationPings.latitude,
          longitude: tripLocationPings.longitude,
          accuracyM: tripLocationPings.accuracyM,
          speedMps: tripLocationPings.speedMps,
          headingDeg: tripLocationPings.headingDeg,
          batteryLevel: tripLocationPings.batteryLevel,
          batteryCharging: tripLocationPings.batteryCharging,
          capturedAt: tripLocationPings.capturedAt,
        })
        .from(tripLocationPings)
        .where(eq(tripLocationPings.tripId, tripId))
        .orderBy(asc(tripLocationPings.capturedAt))
        .limit(MAX_BREADCRUMBS_PER_TRIP),
      loadOrderedStopsByRouteIds([tripRow.routeId]),
      db
        .select({
          id: boardingRecords.id,
          studentId: boardingRecords.studentId,
          studentName: users.fullName,
          rollNumber: studentProfiles.rollNumber,
          stopId: boardingRecords.stopId,
          stopName: stops.name,
          method: boardingRecords.method,
          isBoardedLate: boardingRecords.isBoardedLate,
          busLat: boardingRecords.busLat,
          busLng: boardingRecords.busLng,
          boardedAt: boardingRecords.boardedAt,
        })
        .from(boardingRecords)
        .innerJoin(studentProfiles, eq(boardingRecords.studentId, studentProfiles.id))
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(stops, eq(boardingRecords.stopId, stops.id))
        .where(
          and(
            eq(boardingRecords.tripId, tripId),
            eq(boardingRecords.status, 'BOARDED'),
            ...(allowedParentStudentIds
              ? [inArray(boardingRecords.studentId, allowedParentStudentIds)]
              : [])
          )
        )
        .orderBy(asc(boardingRecords.boardedAt)),
    ]);

    return {
      trip: {
        id: tripRow.id,
        serviceDate: tripRow.serviceDate,
        direction: tripRow.direction,
        status: tripRow.status,
        routeId: tripRow.routeId,
        routeCode: tripRow.routeCode,
        routeName: tripRow.routeName,
        busFleetNumber: tripRow.busFleetNumber,
        busPublicCode: tripRow.busPublicCode,
        driverName: tripRow.driverName,
        scheduledStartAt: tripRow.scheduledStartAt.toISOString(),
        startedAt: tripRow.startedAt ? tripRow.startedAt.toISOString() : null,
        completedAt: tripRow.completedAt ? tripRow.completedAt.toISOString() : null,
      },
      stops: stopsMap.get(tripRow.routeId) ?? [],
      points: pingRows.map((p) => ({
        id: p.id,
        lat: Number(p.latitude),
        lng: Number(p.longitude),
        accuracyM: p.accuracyM,
        speedMps: p.speedMps !== null ? Number(p.speedMps) : null,
        headingDeg: p.headingDeg,
        batteryLevel: p.batteryLevel,
        batteryCharging: p.batteryCharging,
        recorded_at: p.capturedAt.toISOString(),
        capturedAt: p.capturedAt.toISOString(),
      })),
      boardings: boardingRows.map((b) => ({
        id: b.id,
        studentId: b.studentId,
        studentName: b.studentName,
        rollNumber: b.rollNumber,
        stopId: b.stopId,
        stopName: b.stopName,
        method: b.method,
        isBoardedLate: b.isBoardedLate,
        lat: b.busLat !== null ? Number(b.busLat) : null,
        lng: b.busLng !== null ? Number(b.busLng) : null,
        boardedAt: b.boardedAt.toISOString(),
      })),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Get trip track history failed:', error);
    throw new AppError(500, 'TRIP_TRACK_FAILED', 'Failed to load trip track history.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Student Location Fusion (Design Endpoints: Consent + Boarded-Only + Stub)
// ---------------------------------------------------------------------------

export async function getStudentFusionConsentAction(userId: string) {
  try {
    const [student] = await db
      .select({
        id: studentProfiles.id,
        locationFusionConsent: studentProfiles.locationFusionConsent,
        locationFusionConsentAt: studentProfiles.locationFusionConsentAt,
      })
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, userId))
      .limit(1);

    if (!student) {
      throw new AppError(404, 'STUDENT_PROFILE_MISSING', 'Student profile not found.');
    }

    return {
      studentId: student.id,
      consent: student.locationFusionConsent,
      consentUpdatedAt: student.locationFusionConsentAt,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Get student fusion consent failed:', error);
    throw new AppError(500, 'FUSION_CONSENT_READ_FAILED', 'Failed to read location fusion consent.', {
      cause: error,
    });
  }
}

export async function updateStudentFusionConsentAction(userId: string, consent: boolean) {
  try {
    const [student] = await db
      .select({ id: studentProfiles.id })
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, userId))
      .limit(1);

    if (!student) {
      throw new AppError(404, 'STUDENT_PROFILE_MISSING', 'Student profile not found.');
    }

    const now = consent ? new Date() : null;
    const [updated] = await db
      .update(studentProfiles)
      .set({
        locationFusionConsent: consent,
        locationFusionConsentAt: now,
        updatedAt: new Date(),
      })
      .where(eq(studentProfiles.id, student.id))
      .returning({
        id: studentProfiles.id,
        locationFusionConsent: studentProfiles.locationFusionConsent,
        locationFusionConsentAt: studentProfiles.locationFusionConsentAt,
      });

    return {
      studentId: updated.id,
      consent: updated.locationFusionConsent,
      consentUpdatedAt: updated.locationFusionConsentAt,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Update student fusion consent failed:', error);
    throw new AppError(500, 'FUSION_CONSENT_SAVE_FAILED', 'Failed to update location fusion consent.', {
      cause: error,
    });
  }
}

export async function submitStudentLocationFusionPingAction(
  userId: string,
  input: {
    tripId: string;
    lat: number;
    lng: number;
    accuracyM?: number | null;
    speedMps?: number | null;
    capturedAt?: string | null;
  }
) {
  validateGpsCoordinates(input);
  if (!input.tripId?.trim()) {
    throw new AppError(400, 'MISSING_TRIP_ID', 'tripId is required.');
  }

  const capturedAt = input.capturedAt ? new Date(input.capturedAt) : new Date();
  if (Number.isNaN(capturedAt.getTime())) {
    throw new AppError(400, 'INVALID_TIMESTAMP', 'capturedAt must be a valid ISO timestamp.');
  }

  try {
    const [student] = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, userId))
      .limit(1);

    if (!student || student.approvalStatus !== 'APPROVED') {
      throw new AppError(403, 'STUDENT_NOT_APPROVED', 'Approved student profile required.');
    }

    if (!student.locationFusionConsent) {
      throw new AppError(
        403,
        'FUSION_CONSENT_REQUIRED',
        'Location fusion opt-in consent is required before submitting rider telemetry.'
      );
    }

    const [tripRow] = await db
      .select()
      .from(trips)
      .where(and(eq(trips.id, input.tripId), eq(trips.collegeId, student.collegeId)))
      .limit(1);

    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found for your college.');
    }

    if (tripRow.status !== 'ACTIVE') {
      throw new AppError(
        409,
        tripRow.status === 'SCHEDULED' ? 'TRIP_NOT_STARTED' : 'TRIP_NOT_ACTIVE',
        tripRow.status === 'SCHEDULED'
          ? 'Trip has not started yet.'
          : `Location fusion requires an ACTIVE trip (current status: ${tripRow.status}).`
      );
    }

    const [boardedRecord] = await db
      .select({ id: boardingRecords.id })
      .from(boardingRecords)
      .where(
        and(
          eq(boardingRecords.tripId, tripRow.id),
          eq(boardingRecords.studentId, student.id),
          eq(boardingRecords.status, 'BOARDED')
        )
      )
      .limit(1);

    if (!boardedRecord) {
      throw new AppError(
        403,
        'BOARDED_REQUIRED',
        'Only riders with an active BOARDED record on this trip can contribute location fusion samples.'
      );
    }

    const driverGpsFreshness = evaluateGpsFreshness(tripRow.lastGpsAt);
    const fusionResult = fuseStudentLocationStub({
      tripId: tripRow.id,
      studentId: student.id,
      lat: input.lat,
      lng: input.lng,
      accuracyM: input.accuracyM ?? null,
      speedMps: input.speedMps ?? null,
      capturedAt: capturedAt.toISOString(),
      driverGpsFreshness,
    });

    return {
      ok: true,
      stubbed: true,
      fusionResult,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Student location fusion ping failed:', error);
    throw new AppError(500, 'STUDENT_FUSION_FAILED', 'Failed to process location fusion sample.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Driver Next-Stop Progression & SOS / Incident Alerts
// ---------------------------------------------------------------------------

export async function advanceDriverNextStopAction(
  authUser: AuthenticatedUser,
  tripId: string,
  input?: { stopOrder?: number; notifyNextStopRiders?: boolean }
) {
  try {
    const [tripRow] = await db.select().from(trips).where(eq(trips.id, tripId)).limit(1);
    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    const adminOverride = isAdminForCollege(authUser, tripRow.collegeId);
    if (!adminOverride) {
      const driver = await resolveDriverProfileForUser(authUser.id);
      if (tripRow.actualDriverId !== driver.id) {
        throw new AppError(403, 'DRIVER_TRIP_FORBIDDEN', 'You are not assigned to this trip.');
      }
    }

    if (tripRow.status !== 'ACTIVE') {
      throw new AppError(
        409,
        tripRow.status === 'SCHEDULED' ? 'TRIP_NOT_STARTED' : 'TRIP_NOT_ACTIVE',
        'Start the trip before advancing stops.'
      );
    }

    const stopsMap = await loadOrderedStopsByRouteIds([tripRow.routeId]);
    const orderedStops = stopsMap.get(tripRow.routeId) ?? [];
    if (orderedStops.length === 0) {
      throw new AppError(409, 'NO_STOPS_ON_ROUTE', 'This route has no configured stops.');
    }

    let targetStop = orderedStops[0];
    if (input?.stopOrder !== undefined && input.stopOrder !== null) {
      const explicit = orderedStops.find((s) => s.stopOrder === Number(input.stopOrder));
      if (!explicit) {
        throw new AppError(400, 'INVALID_STOP_ORDER', 'Selected stop order does not exist on this route.');
      }
      targetStop = explicit;
    } else {
      const currentOrder = tripRow.currentStopOrder ?? 0;
      const nextOne = orderedStops.find((s) => s.stopOrder > currentOrder);
      targetStop = nextOne ?? orderedStops[orderedStops.length - 1];
    }

    const now = new Date();
    await db
      .update(trips)
      .set({
        currentStopOrder: targetStop.stopOrder,
        updatedAt: now,
      })
      .where(eq(trips.id, tripId));

    const nextUpcoming = orderedStops.find((s) => s.stopOrder > targetStop.stopOrder) ?? null;

    if (input?.notifyNextStopRiders !== false && nextUpcoming) {
      const etaMin = Math.max(
        1,
        nextUpcoming.offsetMinutesFromStart - targetStop.offsetMinutesFromStart
      );
      void dispatchNotificationEventAction(authUser, {
        collegeId: tripRow.collegeId,
        event: 'stop-arrival-alarm',
        tripId,
        routeId: tripRow.routeId,
        stopId: nextUpcoming.stopId,
        etaMinutes: etaMin,
        priority: 'HIGH',
      }).catch((err) => console.error('Next-stop arrival alarm error:', err));
    }

    void evaluateNotBoardedAlertsForTripAction(tripRow.collegeId, tripId, now).catch((err) =>
      console.error('Next-stop not-boarded evaluation error:', err)
    );

    return {
      ok: true,
      tripId,
      currentStopOrder: targetStop.stopOrder,
      currentStop: targetStop,
      nextStop: nextUpcoming,
      totalStops: orderedStops.length,
      isFinalStop: targetStop.stopOrder === orderedStops[orderedStops.length - 1].stopOrder,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Advance driver next stop failed:', error);
    throw new AppError(500, 'NEXT_STOP_FAILED', 'Failed to advance trip stop.', { cause: error });
  }
}

const ALLOWED_DRIVER_INCIDENT_TYPES = [
  'SOS',
  'BREAKDOWN',
  'ACCIDENT',
  'TRAFFIC_DELAY',
  'MEDICAL',
  'OTHER',
] as const;

type DriverIncidentType = (typeof ALLOWED_DRIVER_INCIDENT_TYPES)[number];

export async function triggerDriverSosAction(
  authUser: AuthenticatedUser,
  tripId: string,
  input: {
    type?: string;
    severity?: string;
    description: string;
    lat?: number | null;
    lng?: number | null;
  }
) {
  const cleanDescription = input.description?.trim() ?? '';
  if (cleanDescription.length < 3 || cleanDescription.length > 1000) {
    throw new AppError(
      400,
      'INVALID_SOS_DESCRIPTION',
      'Provide a brief incident description (3 to 1000 characters).'
    );
  }

  const normalizedType: DriverIncidentType = ALLOWED_DRIVER_INCIDENT_TYPES.includes(
    input.type as DriverIncidentType
  )
    ? (input.type as DriverIncidentType)
    : 'SOS';

  const normalizedSeverity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' =
    input.severity === 'LOW' ||
    input.severity === 'MEDIUM' ||
    input.severity === 'HIGH' ||
    input.severity === 'CRITICAL'
      ? input.severity
      : normalizedType === 'TRAFFIC_DELAY' || normalizedType === 'BREAKDOWN'
        ? 'HIGH'
        : 'CRITICAL';

  if (
    (input.lat !== undefined && input.lat !== null) ||
    (input.lng !== undefined && input.lng !== null)
  ) {
    validateGpsCoordinates({
      lat: Number(input.lat),
      lng: Number(input.lng),
    });
  }

  try {
    const [tripRow] = await db.select().from(trips).where(eq(trips.id, tripId)).limit(1);
    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    const adminOverride = isAdminForCollege(authUser, tripRow.collegeId);
    if (!adminOverride) {
      const driver = await resolveDriverProfileForUser(authUser.id);
      if (tripRow.actualDriverId !== driver.id) {
        throw new AppError(403, 'DRIVER_TRIP_FORBIDDEN', 'You are not assigned to this trip.');
      }
    }

    const [[routeRow], [busRow], [adminRoleRow]] = await Promise.all([
      db.select({ code: routes.code, name: routes.name }).from(routes).where(eq(routes.id, tripRow.routeId)).limit(1),
      db.select({ fleetNumber: buses.fleetNumber, publicCode: buses.publicCode }).from(buses).where(eq(buses.id, tripRow.actualBusId)).limit(1),
      db.select({ id: userRoles.userId }).from(userRoles).where(eq(userRoles.collegeId, tripRow.collegeId)).limit(1),
    ]);
    void adminRoleRow;

    const effLat =
      input.lat !== undefined && input.lat !== null
        ? Number(input.lat).toFixed(6)
        : tripRow.lastLat;
    const effLng =
      input.lng !== undefined && input.lng !== null
        ? Number(input.lng).toFixed(6)
        : tripRow.lastLng;

    const [created] = await db
      .insert(incidents)
      .values({
        collegeId: tripRow.collegeId,
        tripId: tripRow.id,
        busId: tripRow.actualBusId,
        reportedByUserId: authUser.id,
        type: normalizedType,
        severity: normalizedSeverity,
        status: 'OPEN',
        description: cleanDescription,
        latitude: effLat,
        longitude: effLng,
      })
      .returning();

    // Notify College Admins + Route Students + SOS-subscribed Parents
    const [adminUsers, routeStudents] = await Promise.all([
      db
        .select({ userId: userRoles.userId })
        .from(userRoles)
        .innerJoin(users, eq(userRoles.userId, users.id))
        .where(and(eq(userRoles.collegeId, tripRow.collegeId), eq(users.role, 'ADMIN'))),
      db
        .select({ id: studentProfiles.id, userId: studentProfiles.userId })
        .from(studentProfiles)
        .where(
          and(
            eq(studentProfiles.collegeId, tripRow.collegeId),
            eq(studentProfiles.assignedRouteId, tripRow.routeId),
            eq(studentProfiles.approvalStatus, 'APPROVED')
          )
        ),
    ]);

    const studentIds = routeStudents.map((s) => s.id);
    const parentRows =
      studentIds.length > 0
        ? await db
            .select({ parentUserId: parentLinks.parentUserId })
            .from(parentLinks)
            .where(
              and(
                inArray(parentLinks.studentId, studentIds),
                eq(parentLinks.verificationStatus, 'VERIFIED'),
                eq(parentLinks.notifyOnSos, true)
              )
            )
        : [];

    const recipients = Array.from(
      new Set([
        ...adminUsers.map((a) => a.userId),
        ...routeStudents.map((s) => s.userId),
        ...parentRows.map((p) => p.parentUserId),
      ])
    );

    const routeLabel = routeRow ? `${routeRow.code}` : 'Route';
    const busLabel = busRow ? `Bus ${busRow.fleetNumber}` : 'Bus';
    const sosTitle = `${normalizedType} Alert · ${busLabel} (${routeLabel})`;
    const sosBody = `${cleanDescription}${
      effLat && effLng ? ` (GPS: ${effLat}, ${effLng})` : ''
    }`.slice(0, 500);

    const summary = await notificationService.sendBulk(
      recipients.map((recipientUserId) => ({
        recipientUserId,
        collegeId: tripRow.collegeId,
        event: 'broadcast',
        priority: 'CRITICAL',
        title: sosTitle.slice(0, 140),
        body: sosBody,
        tripId: tripRow.id,
        routeId: tripRow.routeId,
        incidentId: created.id,
        dedupeKey: `sos:${created.id}`,
        bypassQuietHours: true,
        bypassRateLimit: true,
        data: {
          incidentId: created.id,
          incidentType: normalizedType,
          severity: normalizedSeverity,
          busFleetNumber: busRow?.fleetNumber ?? null,
          routeCode: routeRow?.code ?? null,
        },
      }))
    );

    return {
      ok: true,
      incident: {
        ...created,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
      notifiedTotal: summary.total,
      sentCount: summary.sent,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Trigger driver SOS failed:', error);
    throw new AppError(500, 'DRIVER_SOS_FAILED', 'Failed to send SOS alert.', { cause: error });
  }
}

export async function listDriverTripIncidentsAction(authUser: AuthenticatedUser, tripId: string) {
  try {
    const [tripRow] = await db.select().from(trips).where(eq(trips.id, tripId)).limit(1);
    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    const adminOverride = isAdminForCollege(authUser, tripRow.collegeId);
    if (!adminOverride) {
      const driver = await resolveDriverProfileForUser(authUser.id);
      if (tripRow.actualDriverId !== driver.id) {
        throw new AppError(403, 'DRIVER_TRIP_FORBIDDEN', 'You are not assigned to this trip.');
      }
    }

    const rows = await db
      .select({
        id: incidents.id,
        type: incidents.type,
        severity: incidents.severity,
        status: incidents.status,
        description: incidents.description,
        latitude: incidents.latitude,
        longitude: incidents.longitude,
        resolutionNotes: incidents.resolutionNotes,
        resolvedAt: incidents.resolvedAt,
        createdAt: incidents.createdAt,
      })
      .from(incidents)
      .where(eq(incidents.tripId, tripId))
      .orderBy(desc(incidents.createdAt))
      .limit(20);

    return {
      incidents: rows.map((row) => ({
        ...row,
        resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('List driver trip incidents failed:', error);
    throw new AppError(500, 'LIST_INCIDENTS_FAILED', 'Failed to load trip SOS incidents.', {
      cause: error,
    });
  }
}

export async function resolveDriverIncidentAction(
  authUser: AuthenticatedUser,
  incidentId: string,
  resolutionNotes?: string
) {
  try {
    const [inc] = await db.select().from(incidents).where(eq(incidents.id, incidentId)).limit(1);
    if (!inc) {
      throw new AppError(404, 'INCIDENT_NOT_FOUND', 'Incident not found.');
    }

    const adminOverride = isAdminForCollege(authUser, inc.collegeId);
    if (!adminOverride && inc.reportedByUserId !== authUser.id) {
      if (inc.tripId) {
        const [tripRow] = await db.select().from(trips).where(eq(trips.id, inc.tripId)).limit(1);
        const driver = await resolveDriverProfileForUser(authUser.id);
        if (!tripRow || tripRow.actualDriverId !== driver.id) {
          throw new AppError(403, 'INCIDENT_FORBIDDEN', 'You cannot resolve this incident.');
        }
      } else {
        throw new AppError(403, 'INCIDENT_FORBIDDEN', 'You cannot resolve this incident.');
      }
    }

    const now = new Date();
    const [updated] = await db
      .update(incidents)
      .set({
        status: 'RESOLVED',
        resolvedByUserId: authUser.id,
        resolvedAt: now,
        resolutionNotes: resolutionNotes?.trim().slice(0, 500) || 'Resolved by driver',
        updatedAt: now,
      })
      .where(eq(incidents.id, incidentId))
      .returning();

    return {
      ok: true,
      incident: {
        ...updated,
        resolvedAt: updated.resolvedAt ? updated.resolvedAt.toISOString() : null,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Resolve driver incident failed:', error);
    throw new AppError(500, 'RESOLVE_INCIDENT_FAILED', 'Failed to resolve incident.', {
      cause: error,
    });
  }
}
