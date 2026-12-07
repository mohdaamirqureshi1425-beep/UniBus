import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  boardingRecords,
  buses,
  colleges,
  documentExpiries,
  driverProfiles,
  incidents,
  notifications,
  roles,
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
  AbsenceScope,
  DocumentStatus,
  DocumentType,
  IncidentSeverity,
  IncidentStatus,
  TripDirection,
} from '../../domain/enums.ts';
import {
  HYD_TIMEZONE,
  computeDocumentStatus,
  isStudentMarkedAbsentForTrip,
  toIstDateString,
} from '../../domain/invariants.ts';
import { evaluateGpsFreshness, deriveBusHealthStatus } from '../../domain/telemetry.ts';
import type { AuthenticatedUser } from '../auth/session.ts';
import { AppError } from '../errors.ts';
import { notificationService } from '../notifications/notificationService.ts';
import { notifyAdminsOnBusHealthTransition } from './tripTrackingActions.ts';

const VALID_DOC_TYPES = new Set<string>(Object.values(DocumentType));
const VALID_INCIDENT_STATUSES = new Set<string>(Object.values(IncidentStatus));
const VALID_INCIDENT_SEVERITIES = new Set<string>(Object.values(IncidentSeverity));

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed);
}

function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  const next = new Date(ms + deltaDays * 24 * 60 * 60 * 1000);
  return next.toISOString().slice(0, 10);
}

function diffDaysIst(targetDate: string, baseDate: string): number {
  const targetMs = Date.parse(`${targetDate}T00:00:00+05:30`);
  const baseMs = Date.parse(`${baseDate}T00:00:00+05:30`);
  return Math.floor((targetMs - baseMs) / (24 * 60 * 60 * 1000));
}

function formatIstHm(date: Date | null): string | null {
  if (!date) return null;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: HYD_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function sanitizeSafeUrl(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 1024) {
    throw new AppError(400, 'INVALID_DOCUMENT_URL', 'Document URL must not exceed 1024 characters.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError(400, 'INVALID_DOCUMENT_URL', 'Document URL must be a valid http(s) URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError(400, 'INVALID_DOCUMENT_URL', 'Only http:// and https:// URLs are permitted.');
  }
  return parsed.toString();
}

async function loadOrderedStopsByRouteIds(routeIds: string[]) {
  const map = new Map<
    string,
    Array<{
      stopOrder: number;
      stopId: string;
      stopCode: string;
      stopName: string;
      landmark: string | null;
      latitude: number;
      longitude: number;
      geofenceRadiusM: number;
      offsetMinutesFromStart: number;
    }>
  >();

  if (routeIds.length === 0) return map;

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

// ---------------------------------------------------------------------------
// 1. Admin Live Fleet Map Overview
// ---------------------------------------------------------------------------

export async function getAdminFleetOverviewAction(collegeId: string, serviceDate?: string) {
  const targetDate = serviceDate?.trim() || toIstDateString();
  if (!isValidIsoDate(targetDate)) {
    throw new AppError(400, 'INVALID_DATE', 'serviceDate must use YYYY-MM-DD format.');
  }

  const [collegeRow] = await db
    .select({
      id: colleges.id,
      code: colleges.code,
      name: colleges.name,
      campusLat: colleges.campusLat,
      campusLng: colleges.campusLng,
    })
    .from(colleges)
    .where(eq(colleges.id, collegeId))
    .limit(1);

  if (!collegeRow) {
    throw new AppError(404, 'COLLEGE_NOT_FOUND', 'College not found.');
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
      lastHealthAlertState: trips.lastHealthAlertState,
      currentStopOrder: trips.currentStopOrder,
      routeCode: routes.code,
      routeName: routes.name,
      busFleetNumber: buses.fleetNumber,
      busPublicCode: buses.publicCode,
      busRegistrationNo: buses.registrationNo,
      busCapacity: buses.capacity,
      driverEmpCode: driverProfiles.employeeCode,
      driverName: users.fullName,
      driverPhone: users.phoneE164,
    })
    .from(trips)
    .innerJoin(routes, eq(trips.routeId, routes.id))
    .innerJoin(buses, eq(trips.actualBusId, buses.id))
    .innerJoin(driverProfiles, eq(trips.actualDriverId, driverProfiles.id))
    .innerJoin(users, eq(driverProfiles.userId, users.id))
    .where(and(eq(trips.collegeId, collegeId), eq(trips.serviceDate, targetDate)))
    .orderBy(asc(trips.scheduledStartAt));

  const tripIds = tripRows.map((t) => t.id);
  const routeIds = Array.from(new Set(tripRows.map((t) => t.routeId)));

  const [stopsByRoute, boardingCounts, openIncidentCounts] = await Promise.all([
    loadOrderedStopsByRouteIds(routeIds),
    tripIds.length > 0
      ? db
          .select({
            tripId: boardingRecords.tripId,
            count: sql<number>`count(*)::int`,
          })
          .from(boardingRecords)
          .where(and(inArray(boardingRecords.tripId, tripIds), eq(boardingRecords.status, 'BOARDED')))
          .groupBy(boardingRecords.tripId)
      : Promise.resolve([]),
    tripIds.length > 0
      ? db
          .select({
            tripId: incidents.tripId,
            count: sql<number>`count(*)::int`,
          })
          .from(incidents)
          .where(
            and(
              eq(incidents.collegeId, collegeId),
              inArray(incidents.tripId, tripIds),
              inArray(incidents.status, ['OPEN', 'ACKNOWLEDGED'])
            )
          )
          .groupBy(incidents.tripId)
      : Promise.resolve([]),
  ]);

  const boardedMap = new Map(boardingCounts.map((r) => [r.tripId, r.count]));
  const incidentMap = new Map(
    openIncidentCounts.filter((r) => r.tripId !== null).map((r) => [r.tripId!, r.count])
  );

  const now = new Date();
  const items = tripRows.map((t) => {
    const gpsFreshness = evaluateGpsFreshness(t.lastGpsAt, now);
    const health = deriveBusHealthStatus({
      lastGpsAt: t.lastGpsAt,
      accuracyM: t.lastGpsAccuracyM,
      locationAgeSec: t.lastLocationAgeSec,
      batteryLevel: t.lastBatteryLevel,
      batteryCharging: t.lastBatteryCharging,
      now,
    });
    if (
      t.status === 'ACTIVE' &&
      health.status === 'GPS_STALE' &&
      t.lastHealthAlertState !== 'GPS_STALE'
    ) {
      void notifyAdminsOnBusHealthTransition({
        collegeId: t.collegeId,
        tripId: t.id,
        routeId: t.routeId,
        healthStatus: 'GPS_STALE',
        lastHealthAlertState: t.lastHealthAlertState,
        detailText: health.label,
      }).catch((err) => console.error('Fleet overview stale alert hook error:', err));
    }

    const boardedCount = boardedMap.get(t.id) ?? 0;
    const openIncidents = incidentMap.get(t.id) ?? 0;
    const routeStopsList = stopsByRoute.get(t.routeId) ?? [];
    const currentStop =
      t.currentStopOrder !== null
        ? routeStopsList.find((s) => s.stopOrder === t.currentStopOrder) ?? null
        : null;

    return {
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
      driver: {
        name: t.driverName,
        employeeCode: t.driverEmpCode,
        phoneE164: t.driverPhone,
      },
      scheduledStartAt: t.scheduledStartAt.toISOString(),
      startedAt: t.startedAt ? t.startedAt.toISOString() : null,
      completedAt: t.completedAt ? t.completedAt.toISOString() : null,
      boardedCount,
      openIncidents,
      currentStopName: currentStop?.stopName ?? null,
      telemetry: {
        lat: t.lastLat !== null ? Number(t.lastLat) : null,
        lng: t.lastLng !== null ? Number(t.lastLng) : null,
        accuracyM: t.lastGpsAccuracyM,
        speedMps: t.lastSpeedMps !== null ? Number(t.lastSpeedMps) : null,
        headingDeg: t.lastHeadingDeg,
        lastGpsAt: t.lastGpsAt ? t.lastGpsAt.toISOString() : null,
        batteryLevel: t.lastBatteryLevel,
        batteryCharging: t.lastBatteryCharging,
        locationAgeSec: t.lastLocationAgeSec,
        health,
        currentStopOrder: t.currentStopOrder ?? 0,
        gpsFreshness,
      },
      stops: routeStopsList,
    };
  });

  const activeItems = items.filter((i) => i.status === 'ACTIVE');
  return {
    serviceDate: targetDate,
    college: {
      id: collegeRow.id,
      code: collegeRow.code,
      name: collegeRow.name,
      campusLat: collegeRow.campusLat !== null ? Number(collegeRow.campusLat) : 17.3919,
      campusLng: collegeRow.campusLng !== null ? Number(collegeRow.campusLng) : 78.3194,
    },
    summary: {
      totalTrips: items.length,
      activeTrips: activeItems.length,
      scheduledTrips: items.filter((i) => i.status === 'SCHEDULED').length,
      completedTrips: items.filter((i) => i.status === 'COMPLETED').length,
      cancelledTrips: items.filter((i) => i.status === 'CANCELLED').length,
      liveGpsCount: activeItems.filter((i) => i.telemetry.gpsFreshness.state === 'LIVE').length,
      staleOrOfflineCount: activeItems.filter(
        (i) =>
          i.telemetry.gpsFreshness.state === 'STALE' ||
          i.telemetry.gpsFreshness.state === 'OFFLINE' ||
          i.telemetry.gpsFreshness.state === 'NO_SIGNAL'
      ).length,
      healthAlertCount: activeItems.filter((i) => i.telemetry.health.status !== 'OK').length,
      openIncidentsCount: items.reduce((acc, i) => acc + i.openIncidents, 0),
    },
    trips: items,
  };
}

// ---------------------------------------------------------------------------
// 2. Broadcast Dispatch History
// ---------------------------------------------------------------------------

export async function listAdminBroadcastHistoryAction(collegeId: string, limit = 30) {
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100);

  const rows = await db
    .select({
      id: notifications.id,
      eventType: notifications.eventType,
      type: notifications.type,
      title: notifications.title,
      body: notifications.body,
      routeId: notifications.routeId,
      routeCode: routes.code,
      tripId: notifications.tripId,
      dedupeKey: notifications.dedupeKey,
      deliveryStatus: notifications.deliveryStatus,
      suppressedReason: notifications.suppressedReason,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .leftJoin(routes, eq(notifications.routeId, routes.id))
    .where(
      and(
        eq(notifications.collegeId, collegeId),
        inArray(notifications.eventType, [
          'broadcast',
          'delay',
          'trip-not-started',
          'leaving-in-5',
          'document-expiry',
        ])
      )
    )
    .orderBy(desc(notifications.createdAt))
    .limit(400);

  const grouped = new Map<
    string,
    {
      batchKey: string;
      eventType: string;
      type: string;
      title: string;
      body: string;
      routeCode: string | null;
      tripId: string | null;
      totalRecipients: number;
      sentCount: number;
      suppressedCount: number;
      failedCount: number;
      createdAt: string;
    }
  >();

  for (const row of rows) {
    const minuteBucket = row.createdAt.toISOString().slice(0, 16);
    const key = `${row.eventType ?? row.type}|${row.routeId ?? ''}|${row.title}|${minuteBucket}`;
    const existing = grouped.get(key);
    const isSuppressed = Boolean(row.suppressedReason);
    const isSent = row.deliveryStatus === 'SENT' && !isSuppressed;
    const isFailed = row.deliveryStatus === 'FAILED' && !isSuppressed;

    if (!existing) {
      grouped.set(key, {
        batchKey: key,
        eventType: row.eventType ?? row.type,
        type: row.type,
        title: row.title,
        body: row.body,
        routeCode: row.routeCode,
        tripId: row.tripId,
        totalRecipients: 1,
        sentCount: isSent ? 1 : 0,
        suppressedCount: isSuppressed ? 1 : 0,
        failedCount: isFailed ? 1 : 0,
        createdAt: row.createdAt.toISOString(),
      });
    } else {
      existing.totalRecipients += 1;
      if (isSent) existing.sentCount += 1;
      if (isSuppressed) existing.suppressedCount += 1;
      if (isFailed) existing.failedCount += 1;
    }
  }

  return {
    history: Array.from(grouped.values()).slice(0, safeLimit),
  };
}

// ---------------------------------------------------------------------------
// 3. Admin SOS & Incident Inbox
// ---------------------------------------------------------------------------

export async function listAdminIncidentsAction(
  collegeId: string,
  filters?: { status?: string; severity?: string }
) {
  const statusFilter =
    filters?.status && VALID_INCIDENT_STATUSES.has(filters.status.toUpperCase())
      ? (filters.status.toUpperCase() as IncidentStatus)
      : null;
  const severityFilter =
    filters?.severity && VALID_INCIDENT_SEVERITIES.has(filters.severity.toUpperCase())
      ? (filters.severity.toUpperCase() as IncidentSeverity)
      : null;

  const conditions = [eq(incidents.collegeId, collegeId)];
  if (statusFilter) {
    conditions.push(eq(incidents.status, statusFilter));
  }
  if (severityFilter) {
    conditions.push(eq(incidents.severity, severityFilter));
  }

  const rows = await db
    .select({
      id: incidents.id,
      collegeId: incidents.collegeId,
      tripId: incidents.tripId,
      busId: incidents.busId,
      reportedByUserId: incidents.reportedByUserId,
      type: incidents.type,
      severity: incidents.severity,
      status: incidents.status,
      description: incidents.description,
      latitude: incidents.latitude,
      longitude: incidents.longitude,
      acknowledgedByUserId: incidents.acknowledgedByUserId,
      acknowledgedAt: incidents.acknowledgedAt,
      resolvedByUserId: incidents.resolvedByUserId,
      resolvedAt: incidents.resolvedAt,
      resolutionNotes: incidents.resolutionNotes,
      createdAt: incidents.createdAt,
      routeCode: routes.code,
      routeName: routes.name,
      serviceDate: trips.serviceDate,
      direction: trips.direction,
      busFleetNumber: buses.fleetNumber,
      busPublicCode: buses.publicCode,
      busRegistrationNo: buses.registrationNo,
    })
    .from(incidents)
    .leftJoin(trips, eq(incidents.tripId, trips.id))
    .leftJoin(routes, eq(trips.routeId, routes.id))
    .leftJoin(buses, eq(incidents.busId, buses.id))
    .where(and(...conditions))
    .orderBy(desc(incidents.createdAt))
    .limit(120);

  const actorIds = Array.from(
    new Set(
      rows
        .flatMap((r) => [r.reportedByUserId, r.acknowledgedByUserId, r.resolvedByUserId])
        .filter((v): v is string => Boolean(v))
    )
  );

  const actorRows =
    actorIds.length > 0
      ? await db
          .select({
            id: users.id,
            fullName: users.fullName,
            phoneE164: users.phoneE164,
            role: users.role,
          })
          .from(users)
          .where(inArray(users.id, actorIds))
      : [];
  const actorMap = new Map(actorRows.map((a) => [a.id, a]));

  const statusOrder: Record<string, number> = {
    OPEN: 0,
    ACKNOWLEDGED: 1,
    RESOLVED: 2,
    FALSE_ALARM: 3,
  };

  const formatted = rows
    .map((r) => {
      const reporter = actorMap.get(r.reportedByUserId);
      const ackBy = r.acknowledgedByUserId ? actorMap.get(r.acknowledgedByUserId) : null;
      const resBy = r.resolvedByUserId ? actorMap.get(r.resolvedByUserId) : null;
      return {
        id: r.id,
        tripId: r.tripId,
        busId: r.busId,
        type: r.type,
        severity: r.severity,
        status: r.status,
        description: r.description,
        latitude: r.latitude !== null ? Number(r.latitude) : null,
        longitude: r.longitude !== null ? Number(r.longitude) : null,
        routeCode: r.routeCode,
        routeName: r.routeName,
        serviceDate: r.serviceDate,
        direction: r.direction,
        busFleetNumber: r.busFleetNumber,
        busPublicCode: r.busPublicCode,
        busRegistrationNo: r.busRegistrationNo,
        reportedBy: reporter
          ? { id: reporter.id, fullName: reporter.fullName, phoneE164: reporter.phoneE164, role: reporter.role }
          : { id: r.reportedByUserId, fullName: 'Staff', phoneE164: null, role: 'DRIVER' },
        acknowledgedByName: ackBy?.fullName ?? null,
        acknowledgedAt: r.acknowledgedAt ? r.acknowledgedAt.toISOString() : null,
        resolvedByName: resBy?.fullName ?? null,
        resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
        resolutionNotes: r.resolutionNotes,
        createdAt: r.createdAt.toISOString(),
      };
    })
    .sort((a, b) => {
      const diff = (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9);
      if (diff !== 0) return diff;
      return b.createdAt.localeCompare(a.createdAt);
    });

  // Load unfiltered summary counts for the college
  const allCounts = await db
    .select({
      status: incidents.status,
      severity: incidents.severity,
      count: sql<number>`count(*)::int`,
    })
    .from(incidents)
    .where(eq(incidents.collegeId, collegeId))
    .groupBy(incidents.status, incidents.severity);

  let openCount = 0;
  let acknowledgedCount = 0;
  let resolvedCount = 0;
  let criticalOpenCount = 0;

  for (const c of allCounts) {
    if (c.status === 'OPEN') {
      openCount += c.count;
      if (c.severity === 'CRITICAL') criticalOpenCount += c.count;
    } else if (c.status === 'ACKNOWLEDGED') {
      acknowledgedCount += c.count;
      if (c.severity === 'CRITICAL') criticalOpenCount += c.count;
    } else if (c.status === 'RESOLVED' || c.status === 'FALSE_ALARM') {
      resolvedCount += c.count;
    }
  }

  return {
    summary: { openCount, acknowledgedCount, resolvedCount, criticalOpenCount },
    incidents: formatted,
  };
}

export async function updateAdminIncidentStatusAction(
  authUser: AuthenticatedUser,
  collegeId: string,
  incidentId: string,
  input: {
    action: 'ACKNOWLEDGE' | 'RESOLVE' | 'FALSE_ALARM';
    resolutionNotes?: string;
  }
) {
  const [incident] = await db
    .select()
    .from(incidents)
    .where(and(eq(incidents.id, incidentId), eq(incidents.collegeId, collegeId)))
    .limit(1);

  if (!incident) {
    throw new AppError(404, 'INCIDENT_NOT_FOUND', 'Incident not found for this college.');
  }

  const now = new Date();
  const notes = input.resolutionNotes?.trim() ? input.resolutionNotes.trim().slice(0, 500) : null;

  if (input.action === 'ACKNOWLEDGE') {
    if (incident.status !== 'OPEN') {
      throw new AppError(
        409,
        'INCIDENT_INVALID_TRANSITION',
        `Cannot acknowledge incident in ${incident.status} status.`
      );
    }
    const [updated] = await db
      .update(incidents)
      .set({
        status: 'ACKNOWLEDGED',
        acknowledgedByUserId: authUser.id,
        acknowledgedAt: now,
        updatedAt: now,
      })
      .where(eq(incidents.id, incident.id))
      .returning();

    return { ok: true, incident: updated };
  }

  if (incident.status === 'RESOLVED' || incident.status === 'FALSE_ALARM') {
    throw new AppError(409, 'INCIDENT_ALREADY_CLOSED', 'Incident is already closed.');
  }

  const nextStatus = input.action === 'FALSE_ALARM' ? 'FALSE_ALARM' : 'RESOLVED';
  const [updated] = await db
    .update(incidents)
    .set({
      status: nextStatus,
      acknowledgedByUserId: incident.acknowledgedByUserId ?? authUser.id,
      acknowledgedAt: incident.acknowledgedAt ?? now,
      resolvedByUserId: authUser.id,
      resolvedAt: now,
      resolutionNotes: notes ?? incident.resolutionNotes,
      updatedAt: now,
    })
    .where(eq(incidents.id, incident.id))
    .returning();

  return { ok: true, incident: updated };
}

// ---------------------------------------------------------------------------
// 4. Document Expiry Reminders
// ---------------------------------------------------------------------------

export async function listDocumentExpiriesAction(collegeId: string) {
  const todayIst = toIstDateString();

  const [docRows, busRows, driverRows] = await Promise.all([
    db
      .select({
        id: documentExpiries.id,
        collegeId: documentExpiries.collegeId,
        busId: documentExpiries.busId,
        driverId: documentExpiries.driverId,
        documentType: documentExpiries.documentType,
        documentNumber: documentExpiries.documentNumber,
        issuedDate: documentExpiries.issuedDate,
        expiryDate: documentExpiries.expiryDate,
        alertBeforeDays: documentExpiries.alertBeforeDays,
        status: documentExpiries.status,
        documentUrl: documentExpiries.documentUrl,
        lastAlertSentAt: documentExpiries.lastAlertSentAt,
        createdAt: documentExpiries.createdAt,
        busFleetNumber: buses.fleetNumber,
        busRegistrationNo: buses.registrationNo,
        driverEmpCode: driverProfiles.employeeCode,
        driverUserId: driverProfiles.userId,
        driverName: users.fullName,
      })
      .from(documentExpiries)
      .leftJoin(buses, eq(documentExpiries.busId, buses.id))
      .leftJoin(driverProfiles, eq(documentExpiries.driverId, driverProfiles.id))
      .leftJoin(users, eq(driverProfiles.userId, users.id))
      .where(eq(documentExpiries.collegeId, collegeId))
      .orderBy(asc(documentExpiries.expiryDate)),
    db
      .select({
        id: buses.id,
        fleetNumber: buses.fleetNumber,
        registrationNo: buses.registrationNo,
        publicCode: buses.publicCode,
        status: buses.status,
      })
      .from(buses)
      .where(eq(buses.collegeId, collegeId))
      .orderBy(asc(buses.fleetNumber)),
    db
      .select({
        id: driverProfiles.id,
        userId: driverProfiles.userId,
        employeeCode: driverProfiles.employeeCode,
        licenseNumber: driverProfiles.licenseNumber,
        licenseExpiryDate: driverProfiles.licenseExpiryDate,
        fullName: users.fullName,
        phoneE164: users.phoneE164,
      })
      .from(driverProfiles)
      .innerJoin(users, eq(driverProfiles.userId, users.id))
      .where(and(eq(driverProfiles.collegeId, collegeId), eq(driverProfiles.approvalStatus, 'APPROVED')))
      .orderBy(asc(users.fullName)),
  ]);

  const documents = docRows.map((d) => {
    const computedStatus = computeDocumentStatus(
      { expiryDate: d.expiryDate, alertBeforeDays: d.alertBeforeDays },
      todayIst
    );
    const daysRemaining = diffDaysIst(d.expiryDate, todayIst);
    return {
      id: d.id,
      busId: d.busId,
      driverId: d.driverId,
      targetKind: d.busId ? ('BUS' as const) : ('DRIVER' as const),
      targetLabel: d.busId
        ? `Bus ${d.busFleetNumber ?? ''} (${d.busRegistrationNo ?? ''})`
        : `${d.driverName ?? 'Driver'} (${d.driverEmpCode ?? ''})`,
      documentType: d.documentType,
      documentNumber: d.documentNumber,
      issuedDate: d.issuedDate,
      expiryDate: d.expiryDate,
      alertBeforeDays: d.alertBeforeDays,
      status: computedStatus,
      daysRemaining,
      documentUrl: d.documentUrl,
      lastAlertSentAt: d.lastAlertSentAt ? d.lastAlertSentAt.toISOString() : null,
      createdAt: d.createdAt.toISOString(),
    };
  });

  // Also flag driver license expiries from driverProfiles not yet tracked in documentExpiries
  const trackedDriverLicenseIds = new Set(
    docRows
      .filter((d) => d.driverId && d.documentType === 'DRIVER_LICENSE')
      .map((d) => d.driverId!)
  );

  const untrackedDriverLicenses = driverRows
    .filter((drv) => !trackedDriverLicenseIds.has(drv.id))
    .map((drv) => {
      const computedStatus = computeDocumentStatus(
        { expiryDate: drv.licenseExpiryDate, alertBeforeDays: 30 },
        todayIst
      );
      return {
        driverId: drv.id,
        fullName: drv.fullName,
        employeeCode: drv.employeeCode,
        licenseNumber: drv.licenseNumber,
        expiryDate: drv.licenseExpiryDate,
        status: computedStatus,
        daysRemaining: diffDaysIst(drv.licenseExpiryDate, todayIst),
      };
    });

  return {
    todayIst,
    summary: {
      total: documents.length,
      expiredCount: documents.filter((d) => d.status === DocumentStatus.EXPIRED).length,
      expiringSoonCount: documents.filter((d) => d.status === DocumentStatus.EXPIRING_SOON).length,
      validCount: documents.filter((d) => d.status === DocumentStatus.VALID).length,
    },
    documents,
    untrackedDriverLicenses,
    buses: busRows,
    drivers: driverRows,
  };
}

export async function upsertDocumentExpiryAction(
  authUserId: string,
  collegeId: string,
  docId: string | null,
  input: {
    busId?: string | null;
    driverId?: string | null;
    documentType: string;
    documentNumber?: string | null;
    issuedDate?: string | null;
    expiryDate: string;
    alertBeforeDays?: number;
    documentUrl?: string | null;
  }
) {
  const documentType = input.documentType.trim().toUpperCase();
  if (!VALID_DOC_TYPES.has(documentType)) {
    throw new AppError(400, 'INVALID_DOCUMENT_TYPE', 'Unsupported document type.');
  }

  const expiryDate = input.expiryDate.trim();
  if (!isValidIsoDate(expiryDate)) {
    throw new AppError(400, 'INVALID_EXPIRY_DATE', 'expiryDate must use YYYY-MM-DD format.');
  }

  const issuedDate = input.issuedDate?.trim() || null;
  if (issuedDate && !isValidIsoDate(issuedDate)) {
    throw new AppError(400, 'INVALID_ISSUED_DATE', 'issuedDate must use YYYY-MM-DD format.');
  }
  if (issuedDate && issuedDate > expiryDate) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'issuedDate cannot be after expiryDate.');
  }

  const alertBeforeDays =
    input.alertBeforeDays !== undefined && Number.isFinite(Number(input.alertBeforeDays))
      ? Math.floor(Number(input.alertBeforeDays))
      : 30;
  if (alertBeforeDays < 1 || alertBeforeDays > 180) {
    throw new AppError(400, 'INVALID_ALERT_DAYS', 'alertBeforeDays must be between 1 and 180.');
  }

  const busId = input.busId?.trim() || null;
  const driverId = input.driverId?.trim() || null;

  if ((busId && driverId) || (!busId && !driverId)) {
    throw new AppError(
      400,
      'INVALID_DOCUMENT_TARGET',
      'Select either a bus or a driver for this compliance document.'
    );
  }

  if (busId) {
    const [busRow] = await db
      .select({ id: buses.id })
      .from(buses)
      .where(and(eq(buses.id, busId), eq(buses.collegeId, collegeId)))
      .limit(1);
    if (!busRow) {
      throw new AppError(404, 'BUS_NOT_FOUND', 'Selected bus was not found in this college.');
    }
  }

  if (driverId) {
    const [drvRow] = await db
      .select({ id: driverProfiles.id })
      .from(driverProfiles)
      .where(and(eq(driverProfiles.id, driverId), eq(driverProfiles.collegeId, collegeId)))
      .limit(1);
    if (!drvRow) {
      throw new AppError(404, 'DRIVER_NOT_FOUND', 'Selected driver was not found in this college.');
    }
  }

  const safeUrl = sanitizeSafeUrl(input.documentUrl);
  const documentNumber = input.documentNumber?.trim()
    ? input.documentNumber.trim().slice(0, 80)
    : null;
  const status = computeDocumentStatus({ expiryDate, alertBeforeDays }, toIstDateString());

  if (docId) {
    const [existing] = await db
      .select({ id: documentExpiries.id })
      .from(documentExpiries)
      .where(and(eq(documentExpiries.id, docId), eq(documentExpiries.collegeId, collegeId)))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document record not found.');
    }

    const [updated] = await db
      .update(documentExpiries)
      .set({
        busId,
        driverId,
        documentType: documentType as DocumentType,
        documentNumber,
        issuedDate,
        expiryDate,
        alertBeforeDays,
        status,
        documentUrl: safeUrl,
        verifiedByUserId: authUserId,
        updatedAt: new Date(),
      })
      .where(eq(documentExpiries.id, docId))
      .returning();

    return { ok: true, document: updated };
  }

  const [created] = await db
    .insert(documentExpiries)
    .values({
      collegeId,
      busId,
      driverId,
      documentType: documentType as DocumentType,
      documentNumber,
      issuedDate,
      expiryDate,
      alertBeforeDays,
      status,
      documentUrl: safeUrl,
      verifiedByUserId: authUserId,
    })
    .returning();

  return { ok: true, document: created };
}

export async function deleteDocumentExpiryAction(collegeId: string, docId: string) {
  const [deleted] = await db
    .delete(documentExpiries)
    .where(and(eq(documentExpiries.id, docId), eq(documentExpiries.collegeId, collegeId)))
    .returning({ id: documentExpiries.id });

  if (!deleted) {
    throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document record not found.');
  }
  return { ok: true };
}

export async function sendDocumentExpiryRemindersAction(collegeId: string, docId?: string) {
  const todayIst = toIstDateString();

  const docs = await db
    .select({
      id: documentExpiries.id,
      busId: documentExpiries.busId,
      driverId: documentExpiries.driverId,
      documentType: documentExpiries.documentType,
      documentNumber: documentExpiries.documentNumber,
      expiryDate: documentExpiries.expiryDate,
      alertBeforeDays: documentExpiries.alertBeforeDays,
      lastAlertSentAt: documentExpiries.lastAlertSentAt,
      busFleetNumber: buses.fleetNumber,
      busRegistrationNo: buses.registrationNo,
      driverUserId: driverProfiles.userId,
      driverName: users.fullName,
    })
    .from(documentExpiries)
    .leftJoin(buses, eq(documentExpiries.busId, buses.id))
    .leftJoin(driverProfiles, eq(documentExpiries.driverId, driverProfiles.id))
    .leftJoin(users, eq(driverProfiles.userId, users.id))
    .where(
      docId
        ? and(eq(documentExpiries.collegeId, collegeId), eq(documentExpiries.id, docId))
        : eq(documentExpiries.collegeId, collegeId)
    );

  if (docId && docs.length === 0) {
    throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document record not found.');
  }

  const sixHoursAgoMs = Date.now() - 6 * 60 * 60 * 1000;
  const targets = docs.filter((d) => {
    const status = computeDocumentStatus(
      { expiryDate: d.expiryDate, alertBeforeDays: d.alertBeforeDays },
      todayIst
    );
    if (docId) return true;
    if (status === DocumentStatus.VALID) return false;
    if (d.lastAlertSentAt && d.lastAlertSentAt.getTime() > sixHoursAgoMs) return false;
    return true;
  });

  if (targets.length === 0) {
    return {
      ok: true,
      targetedDocs: 0,
      totalNotifications: 0,
      sentCount: 0,
      suppressedCount: 0,
      failedCount: 0,
    };
  }

  const adminUsers = await db
    .select({ userId: userRoles.userId })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .innerJoin(users, eq(userRoles.userId, users.id))
    .where(
      and(
        eq(userRoles.collegeId, collegeId),
        eq(roles.code, 'ADMIN'),
        eq(users.isActive, true)
      )
    );

  const adminIds = Array.from(new Set(adminUsers.map((a) => a.userId)));

  let totalNotifications = 0;
  let sentCount = 0;
  let suppressedCount = 0;
  let failedCount = 0;

  for (const doc of targets) {
    const computedStatus = computeDocumentStatus(
      { expiryDate: doc.expiryDate, alertBeforeDays: doc.alertBeforeDays },
      todayIst
    );
    const daysRemaining = diffDaysIst(doc.expiryDate, todayIst);
    const targetName = doc.busId
      ? `Bus ${doc.busFleetNumber ?? ''} (${doc.busRegistrationNo ?? ''})`
      : `${doc.driverName ?? 'Driver'}`;
    const docLabel = doc.documentType.replace(/_/g, ' ');

    const title =
      computedStatus === DocumentStatus.EXPIRED
        ? `EXPIRED: ${docLabel} — ${targetName}`
        : `Expiring Soon: ${docLabel} — ${targetName}`;

    const body =
      computedStatus === DocumentStatus.EXPIRED
        ? `${docLabel}${doc.documentNumber ? ` (${doc.documentNumber})` : ''} expired on ${doc.expiryDate} (${Math.abs(daysRemaining)}d overdue). Renew immediately.`
        : `${docLabel}${doc.documentNumber ? ` (${doc.documentNumber})` : ''} expires on ${doc.expiryDate} (${daysRemaining}d left).`;

    const recipients = Array.from(
      new Set([...adminIds, ...(doc.driverUserId ? [doc.driverUserId] : [])])
    );

    if (recipients.length > 0) {
      const result = await notificationService.sendBulk(
        recipients.map((recipientUserId) => ({
          recipientUserId,
          collegeId,
          event: 'document-expiry',
          priority: computedStatus === DocumentStatus.EXPIRED ? 'CRITICAL' : 'HIGH',
          title,
          body,
          dedupeKey: `doc-expiry:${doc.id}:${todayIst}`,
          bypassQuietHours: computedStatus === DocumentStatus.EXPIRED,
          data: {
            documentId: doc.id,
            documentType: doc.documentType,
            expiryDate: doc.expiryDate,
            status: computedStatus,
          },
        }))
      );
      totalNotifications += result.total;
      sentCount += result.sent;
      suppressedCount += result.suppressed;
      failedCount += result.failed;
    }

    await db
      .update(documentExpiries)
      .set({
        status: computedStatus,
        lastAlertSentAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(documentExpiries.id, doc.id));
  }

  return {
    ok: true,
    targetedDocs: targets.length,
    totalNotifications,
    sentCount,
    suppressedCount,
    failedCount,
  };
}

// ---------------------------------------------------------------------------
// 5. Attendance / Delay / No-Show Reports & Analytics Widgets
// ---------------------------------------------------------------------------

export async function getAdminReportsAndAnalyticsAction(
  collegeId: string,
  options?: { fromDate?: string; toDate?: string; routeId?: string }
) {
  const todayIst = toIstDateString();
  const toDate = options?.toDate?.trim() || todayIst;
  const fromDate = options?.fromDate?.trim() || addDaysToIsoDate(toDate, -6);

  if (!isValidIsoDate(fromDate) || !isValidIsoDate(toDate)) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'fromDate and toDate must use YYYY-MM-DD format.');
  }
  if (fromDate > toDate) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'fromDate cannot be after toDate.');
  }
  if (diffDaysIst(toDate, fromDate) > 90) {
    throw new AppError(400, 'DATE_RANGE_TOO_LARGE', 'Report date range cannot exceed 90 days.');
  }

  const routeId = options?.routeId?.trim() || null;

  const tripConditions = [
    eq(trips.collegeId, collegeId),
    gte(trips.serviceDate, fromDate),
    lte(trips.serviceDate, toDate),
  ];
  if (routeId) {
    tripConditions.push(eq(trips.routeId, routeId));
  }

  const [tripRows, collegeRoutes, activeStudents, absenceRows, rangeIncidents, rangeDelayAlerts] =
    await Promise.all([
      db
        .select({
          id: trips.id,
          routeId: trips.routeId,
          serviceDate: trips.serviceDate,
          direction: trips.direction,
          status: trips.status,
          scheduledStartAt: trips.scheduledStartAt,
          startedAt: trips.startedAt,
          completedAt: trips.completedAt,
          routeCode: routes.code,
          routeName: routes.name,
          busFleetNumber: buses.fleetNumber,
          busCapacity: buses.capacity,
          driverName: users.fullName,
        })
        .from(trips)
        .innerJoin(routes, eq(trips.routeId, routes.id))
        .innerJoin(buses, eq(trips.actualBusId, buses.id))
        .innerJoin(driverProfiles, eq(trips.actualDriverId, driverProfiles.id))
        .innerJoin(users, eq(driverProfiles.userId, users.id))
        .where(and(...tripConditions))
        .orderBy(desc(trips.serviceDate), asc(trips.scheduledStartAt)),
      db
        .select({
          id: routes.id,
          code: routes.code,
          name: routes.name,
          direction: routes.direction,
        })
        .from(routes)
        .where(eq(routes.collegeId, collegeId))
        .orderBy(asc(routes.code)),
      db
        .select({
          id: studentProfiles.id,
          rollNumber: studentProfiles.rollNumber,
          assignedRouteId: studentProfiles.assignedRouteId,
          assignedStopId: studentProfiles.assignedStopId,
          allowAnyRouteFallback: studentProfiles.allowAnyRouteFallback,
          fullName: users.fullName,
          phoneE164: users.phoneE164,
          stopName: stops.name,
        })
        .from(studentProfiles)
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(stops, eq(studentProfiles.assignedStopId, stops.id))
        .where(
          and(
            eq(studentProfiles.collegeId, collegeId),
            eq(studentProfiles.approvalStatus, 'APPROVED'),
            eq(studentProfiles.passStatus, 'ACTIVE')
          )
        ),
      db
        .select()
        .from(studentAbsences)
        .where(
          and(
            eq(studentAbsences.collegeId, collegeId),
            gte(studentAbsences.serviceDate, fromDate),
            lte(studentAbsences.serviceDate, toDate),
            isNull(studentAbsences.revokedAt)
          )
        ),
      db
        .select({
          id: incidents.id,
          tripId: incidents.tripId,
          type: incidents.type,
          severity: incidents.severity,
          description: incidents.description,
          createdAt: incidents.createdAt,
        })
        .from(incidents)
        .where(
          and(
            eq(incidents.collegeId, collegeId),
            gte(incidents.createdAt, new Date(`${fromDate}T00:00:00+05:30`)),
            lte(incidents.createdAt, new Date(`${toDate}T23:59:59+05:30`))
          )
        ),
      db
        .select({
          id: notifications.id,
          tripId: notifications.tripId,
          routeId: notifications.routeId,
          stopId: notifications.stopId,
          stopName: stops.name,
          stopCode: stops.code,
          routeCode: routes.code,
          title: notifications.title,
          body: notifications.body,
          createdAt: notifications.createdAt,
        })
        .from(notifications)
        .leftJoin(stops, eq(notifications.stopId, stops.id))
        .leftJoin(routes, eq(notifications.routeId, routes.id))
        .where(
          and(
            eq(notifications.collegeId, collegeId),
            eq(notifications.eventType, 'delay'),
            gte(notifications.createdAt, new Date(`${fromDate}T00:00:00+05:30`)),
            lte(notifications.createdAt, new Date(`${toDate}T23:59:59+05:30`))
          )
        ),
    ]);

  const tripIds = tripRows.map((t) => t.id);
  const boardingRows =
    tripIds.length > 0
      ? await db
          .select({
            tripId: boardingRecords.tripId,
            studentId: boardingRecords.studentId,
            method: boardingRecords.method,
          })
          .from(boardingRecords)
          .where(and(inArray(boardingRecords.tripId, tripIds), eq(boardingRecords.status, 'BOARDED')))
      : [];

  // Index boardings per trip
  const boardingsByTrip = new Map<
    string,
    {
      studentIds: Set<string>;
      qrCount: number;
      shortCodeCount: number;
      manualCount: number;
    }
  >();

  for (const b of boardingRows) {
    let bucket = boardingsByTrip.get(b.tripId);
    if (!bucket) {
      bucket = { studentIds: new Set(), qrCount: 0, shortCodeCount: 0, manualCount: 0 };
      boardingsByTrip.set(b.tripId, bucket);
    }
    bucket.studentIds.add(b.studentId);
    if (b.method === 'QR_SCAN') bucket.qrCount += 1;
    else if (b.method === 'SHORT_CODE') bucket.shortCodeCount += 1;
    else bucket.manualCount += 1;
  }

  // Index absences by studentId
  const absencesByStudent = new Map<
    string,
    Array<{
      id: string;
      collegeId: string;
      studentId: string;
      serviceDate: string;
      scope: AbsenceScope;
      tripId?: string | null;
      reportedByUserId: string;
      reason?: string | null;
      revokedAt?: string | null;
      createdAt: string;
    }>
  >();

  for (const a of absenceRows) {
    const list = absencesByStudent.get(a.studentId) ?? [];
    list.push({
      id: a.id,
      collegeId: a.collegeId,
      studentId: a.studentId,
      serviceDate: a.serviceDate,
      scope: a.scope as AbsenceScope,
      tripId: a.tripId,
      reportedByUserId: a.reportedByUserId,
      reason: a.reason,
      revokedAt: a.revokedAt ? a.revokedAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
    });
    absencesByStudent.set(a.studentId, list);
  }

  // Index students per routeId
  const studentsByRoute = new Map<string, typeof activeStudents>();
  for (const st of activeStudents) {
    if (!st.assignedRouteId) continue;
    const list = studentsByRoute.get(st.assignedRouteId) ?? [];
    list.push(st);
    studentsByRoute.set(st.assignedRouteId, list);
  }

  // Index delay incidents / alerts per tripId
  const incidentByTrip = new Map<string, typeof rangeIncidents>();
  for (const inc of rangeIncidents) {
    if (!inc.tripId) continue;
    const list = incidentByTrip.get(inc.tripId) ?? [];
    list.push(inc);
    incidentByTrip.set(inc.tripId, list);
  }

  const delayNotifByTrip = new Map<string, (typeof rangeDelayAlerts)[number]>();
  for (const alert of rangeDelayAlerts) {
    if (alert.tripId && !delayNotifByTrip.has(alert.tripId)) {
      delayNotifByTrip.set(alert.tripId, alert);
    }
  }

  const now = new Date();
  const ON_TIME_TOLERANCE_MIN = 5;

  const attendanceRows: Array<{
    tripId: string;
    serviceDate: string;
    routeCode: string;
    routeName: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    status: string;
    busFleetNumber: string;
    driverName: string;
    capacity: number;
    expectedStudents: number;
    boardedCount: number;
    absentCount: number;
    noShowCount: number;
    occupancyPct: number;
    qrCount: number;
    shortCodeCount: number;
    manualCount: number;
  }> = [];

  const delayRows: Array<{
    tripId: string;
    serviceDate: string;
    routeCode: string;
    routeName: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    busFleetNumber: string;
    driverName: string;
    scheduledStartIst: string;
    actualStartIst: string | null;
    delayMinutes: number;
    status: string;
    reason: string;
  }> = [];

  const noShowRows: Array<{
    tripId: string;
    serviceDate: string;
    routeCode: string;
    routeName: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    rollNumber: string;
    studentName: string;
    phoneE164: string | null;
    stopName: string | null;
  }> = [];

  // Route aggregates for analytics widgets
  const routeMetrics = new Map<
    string,
    {
      routeId: string;
      routeCode: string;
      routeName: string;
      evaluatedTrips: number;
      onTimeTrips: number;
      delayedTrips: number;
      delayMinutesSum: number;
      occupancyTripCount: number;
      boardedTotal: number;
      capacityTotal: number;
      overCapacityTrips: number;
      incidentCount: number;
      delayAlertCount: number;
    }
  >();

  const ensureRouteMetric = (t: { routeId: string; routeCode: string; routeName: string }) => {
    let m = routeMetrics.get(t.routeId);
    if (!m) {
      m = {
        routeId: t.routeId,
        routeCode: t.routeCode,
        routeName: t.routeName,
        evaluatedTrips: 0,
        onTimeTrips: 0,
        delayedTrips: 0,
        delayMinutesSum: 0,
        occupancyTripCount: 0,
        boardedTotal: 0,
        capacityTotal: 0,
        overCapacityTrips: 0,
        incidentCount: 0,
        delayAlertCount: 0,
      };
      routeMetrics.set(t.routeId, m);
    }
    return m;
  };

  for (const t of tripRows) {
    const metric = ensureRouteMetric(t);
    const routeStudents = studentsByRoute.get(t.routeId) ?? [];
    const boardingBucket = boardingsByTrip.get(t.id);
    const boardedCount = boardingBucket?.studentIds.size ?? 0;

    let absentCount = 0;
    let noShowCount = 0;
    const isPastOrLive =
      t.status === 'ACTIVE' ||
      t.status === 'COMPLETED' ||
      (t.status === 'SCHEDULED' && t.scheduledStartAt.getTime() < now.getTime());

    for (const st of routeStudents) {
      const didBoard = boardingBucket?.studentIds.has(st.id) ?? false;
      if (didBoard) continue;
      const absList = absencesByStudent.get(st.id) ?? [];
      const isAbsent = isStudentMarkedAbsentForTrip(absList, {
        id: t.id,
        serviceDate: t.serviceDate,
        direction: t.direction as TripDirection,
      });
      if (isAbsent) {
        absentCount += 1;
      } else if (isPastOrLive && t.status !== 'CANCELLED') {
        noShowCount += 1;
        noShowRows.push({
          tripId: t.id,
          serviceDate: t.serviceDate,
          routeCode: t.routeCode,
          routeName: t.routeName,
          direction: t.direction,
          rollNumber: st.rollNumber,
          studentName: st.fullName,
          phoneE164: st.phoneE164,
          stopName: st.stopName,
        });
      }
    }

    const expectedStudents = Math.max(0, routeStudents.length - absentCount);
    const occupancyPct =
      t.busCapacity > 0 ? Math.min(200, Math.round((boardedCount / t.busCapacity) * 100)) : 0;

    attendanceRows.push({
      tripId: t.id,
      serviceDate: t.serviceDate,
      routeCode: t.routeCode,
      routeName: t.routeName,
      direction: t.direction,
      status: t.status,
      busFleetNumber: t.busFleetNumber,
      driverName: t.driverName,
      capacity: t.busCapacity,
      expectedStudents,
      boardedCount,
      absentCount,
      noShowCount,
      occupancyPct,
      qrCount: boardingBucket?.qrCount ?? 0,
      shortCodeCount: boardingBucket?.shortCodeCount ?? 0,
      manualCount: boardingBucket?.manualCount ?? 0,
    });

    if (t.status === 'ACTIVE' || t.status === 'COMPLETED' || boardedCount > 0) {
      metric.occupancyTripCount += 1;
      metric.boardedTotal += boardedCount;
      metric.capacityTotal += t.busCapacity;
      if (boardedCount > t.busCapacity) metric.overCapacityTrips += 1;
    }

    // Evaluate On-Time / Delay
    const tripIncidents = incidentByTrip.get(t.id) ?? [];
    const delayAlert = delayNotifByTrip.get(t.id);
    metric.incidentCount += tripIncidents.length;
    if (delayAlert) metric.delayAlertCount += 1;

    if (t.status !== 'CANCELLED') {
      const graceMs = ON_TIME_TOLERANCE_MIN * 60 * 1000;
      const wasEvaluated =
        t.startedAt !== null ||
        (t.status === 'SCHEDULED' && now.getTime() > t.scheduledStartAt.getTime() + graceMs);

      if (wasEvaluated) {
        metric.evaluatedTrips += 1;
        const compareMs = (t.startedAt ?? now).getTime();
        const rawDelayMin = Math.max(
          0,
          Math.round((compareMs - t.scheduledStartAt.getTime()) / 60_000)
        );
        const isDelayed = rawDelayMin > ON_TIME_TOLERANCE_MIN || Boolean(delayAlert);
        if (isDelayed) {
          metric.delayedTrips += 1;
          metric.delayMinutesSum += Math.max(rawDelayMin, delayAlert ? 5 : 0);

          const trafficInc = tripIncidents.find(
            (i) => i.type === 'TRAFFIC_DELAY' || i.type === 'BREAKDOWN' || i.type === 'SOS'
          );
          const reason =
            trafficInc?.description ||
            delayAlert?.body ||
            (t.startedAt === null ? 'Trip not started by scheduled departure' : 'Late departure from origin');

          delayRows.push({
            tripId: t.id,
            serviceDate: t.serviceDate,
            routeCode: t.routeCode,
            routeName: t.routeName,
            direction: t.direction,
            busFleetNumber: t.busFleetNumber,
            driverName: t.driverName,
            scheduledStartIst: formatIstHm(t.scheduledStartAt) ?? '--:--',
            actualStartIst: formatIstHm(t.startedAt),
            delayMinutes: rawDelayMin,
            status: t.status,
            reason,
          });
        } else {
          metric.onTimeTrips += 1;
        }
      }
    }
  }

  // Stop-level delay hotspots from delay notifications tagged with stopId
  const stopHotspotMap = new Map<
    string,
    {
      stopId: string;
      stopCode: string;
      stopName: string;
      routeCode: string | null;
      delayAlerts: number;
      lastIncidentAt: string;
    }
  >();

  for (const alert of rangeDelayAlerts) {
    if (alert.stopId) {
      const cur = stopHotspotMap.get(alert.stopId);
      if (!cur) {
        stopHotspotMap.set(alert.stopId, {
          stopId: alert.stopId,
          stopCode: alert.stopCode ?? 'STOP',
          stopName: alert.stopName ?? 'Stop',
          routeCode: alert.routeCode,
          delayAlerts: 1,
          lastIncidentAt: alert.createdAt.toISOString(),
        });
      } else {
        cur.delayAlerts += 1;
      }
    }
  }

  const routeMetricsList = Array.from(routeMetrics.values());
  const totalEvaluatedTrips = routeMetricsList.reduce((acc, r) => acc + r.evaluatedTrips, 0);
  const totalOnTimeTrips = routeMetricsList.reduce((acc, r) => acc + r.onTimeTrips, 0);
  const totalDelayedTrips = routeMetricsList.reduce((acc, r) => acc + r.delayedTrips, 0);
  const totalDelayMinutesSum = routeMetricsList.reduce((acc, r) => acc + r.delayMinutesSum, 0);

  const totalBoarded = routeMetricsList.reduce((acc, r) => acc + r.boardedTotal, 0);
  const totalCapacitySeats = routeMetricsList.reduce((acc, r) => acc + r.capacityTotal, 0);

  const occupancyByRoute = routeMetricsList
    .filter((r) => r.occupancyTripCount > 0)
    .map((r) => ({
      routeId: r.routeId,
      routeCode: r.routeCode,
      routeName: r.routeName,
      tripCount: r.occupancyTripCount,
      boardedTotal: r.boardedTotal,
      capacityTotal: r.capacityTotal,
      occupancyPct: r.capacityTotal > 0 ? Math.round((r.boardedTotal / r.capacityTotal) * 100) : 0,
      overCapacityTrips: r.overCapacityTrips,
    }))
    .sort((a, b) => b.occupancyPct - a.occupancyPct);

  const delayHotspotsByRoute = routeMetricsList
    .map((r) => {
      const avgDelayMin = r.delayedTrips > 0 ? Math.round(r.delayMinutesSum / r.delayedTrips) : 0;
      const hotspotScore = r.delayedTrips * 2 + r.incidentCount * 2 + r.delayAlertCount;
      return {
        routeId: r.routeId,
        routeCode: r.routeCode,
        routeName: r.routeName,
        delayedTrips: r.delayedTrips,
        incidentCount: r.incidentCount,
        delayAlertCount: r.delayAlertCount,
        avgDelayMinutes: avgDelayMin,
        hotspotScore,
      };
    })
    .filter((r) => r.hotspotScore > 0)
    .sort((a, b) => b.hotspotScore - a.hotspotScore);

  return {
    filters: {
      fromDate,
      toDate,
      routeId,
      routes: collegeRoutes,
    },
    analytics: {
      onTime: {
        totalEvaluatedTrips,
        onTimeTrips: totalOnTimeTrips,
        delayedTrips: totalDelayedTrips,
        onTimeRatePct:
          totalEvaluatedTrips > 0 ? Math.round((totalOnTimeTrips / totalEvaluatedTrips) * 100) : 100,
        avgDelayMinutes:
          totalDelayedTrips > 0 ? Math.round(totalDelayMinutesSum / totalDelayedTrips) : 0,
        byRoute: routeMetricsList
          .filter((r) => r.evaluatedTrips > 0)
          .map((r) => ({
            routeCode: r.routeCode,
            routeName: r.routeName,
            evaluatedTrips: r.evaluatedTrips,
            onTimeTrips: r.onTimeTrips,
            delayedTrips: r.delayedTrips,
            onTimeRatePct: Math.round((r.onTimeTrips / r.evaluatedTrips) * 100),
            avgDelayMinutes:
              r.delayedTrips > 0 ? Math.round(r.delayMinutesSum / r.delayedTrips) : 0,
          })),
      },
      occupancy: {
        avgOccupancyPct:
          totalCapacitySeats > 0 ? Math.round((totalBoarded / totalCapacitySeats) * 100) : 0,
        totalBoarded,
        totalCapacitySeats,
        peakRouteCode: occupancyByRoute[0]?.routeCode ?? null,
        byRoute: occupancyByRoute,
      },
      delayHotspots: {
        routes: delayHotspotsByRoute.slice(0, 8),
        stops: Array.from(stopHotspotMap.values())
          .sort((a, b) => b.delayAlerts - a.delayAlerts)
          .slice(0, 8),
      },
    },
    reports: {
      attendance: attendanceRows,
      delays: delayRows,
      noShows: noShowRows.slice(0, 500),
    },
  };
}

// ---------------------------------------------------------------------------
// 6. Simple College Attendance Export (Student-Level CSV + Route-Day Summary)
// ---------------------------------------------------------------------------

export interface AttendanceExportRow {
  date: string;
  route_name: string;
  bus_number: string;
  trip_direction: string;
  student_name: string;
  roll_or_id: string;
  stop_name: string;
  boarded: 'yes' | 'no';
  boarded_at: string;
  method: 'qr' | 'code' | 'manual' | '';
  late: 'yes' | 'no';
}

function mapMethodExport(method: string): 'qr' | 'code' | 'manual' {
  if (method === 'QR_SCAN') return 'qr';
  if (method === 'SHORT_CODE') return 'code';
  return 'manual';
}

function escapeCsvCell(value: string): string {
  let clean = value ?? '';
  if (/^[=+\-@\t\r]/.test(clean)) {
    clean = `'${clean}`;
  }
  if (clean.includes('"') || clean.includes(',') || clean.includes('\n') || clean.includes('\r')) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

export function formatAttendanceCsv(rows: AttendanceExportRow[]): string {
  const headers: Array<keyof AttendanceExportRow> = [
    'date',
    'route_name',
    'bus_number',
    'trip_direction',
    'student_name',
    'roll_or_id',
    'stop_name',
    'boarded',
    'boarded_at',
    'method',
    'late',
  ];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(headers.map((h) => escapeCsvCell(String(r[h] ?? ''))).join(','));
  }
  return lines.join('\r\n');
}

export async function exportAdminAttendanceAction(
  collegeId: string,
  options?: { fromDate?: string; toDate?: string; routeId?: string }
) {
  const todayIst = toIstDateString();
  const toDate = options?.toDate?.trim() || todayIst;
  const fromDate = options?.fromDate?.trim() || addDaysToIsoDate(toDate, -6);

  if (!isValidIsoDate(fromDate) || !isValidIsoDate(toDate)) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'fromDate and toDate must use YYYY-MM-DD format.');
  }
  if (fromDate > toDate) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'fromDate cannot be after toDate.');
  }
  if (diffDaysIst(toDate, fromDate) > 90) {
    throw new AppError(400, 'DATE_RANGE_TOO_LARGE', 'Export date range cannot exceed 90 days.');
  }

  const routeId = options?.routeId?.trim() || null;
  const tripConditions = [
    eq(trips.collegeId, collegeId),
    gte(trips.serviceDate, fromDate),
    lte(trips.serviceDate, toDate),
  ];
  if (routeId) {
    tripConditions.push(eq(trips.routeId, routeId));
  }

  const [tripRows, activeStudents] = await Promise.all([
    db
      .select({
        id: trips.id,
        routeId: trips.routeId,
        serviceDate: trips.serviceDate,
        direction: trips.direction,
        status: trips.status,
        routeCode: routes.code,
        routeName: routes.name,
        busFleetNumber: buses.fleetNumber,
      })
      .from(trips)
      .innerJoin(routes, eq(trips.routeId, routes.id))
      .innerJoin(buses, eq(trips.actualBusId, buses.id))
      .where(and(...tripConditions))
      .orderBy(asc(trips.serviceDate), asc(routes.code), asc(trips.scheduledStartAt)),
    db
      .select({
        id: studentProfiles.id,
        rollNumber: studentProfiles.rollNumber,
        assignedRouteId: studentProfiles.assignedRouteId,
        fullName: users.fullName,
        stopName: stops.name,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(stops, eq(studentProfiles.assignedStopId, stops.id))
      .where(
        and(
          eq(studentProfiles.collegeId, collegeId),
          eq(studentProfiles.approvalStatus, 'APPROVED'),
          eq(studentProfiles.passStatus, 'ACTIVE')
        )
      )
      .orderBy(asc(studentProfiles.rollNumber)),
  ]);

  const tripIds = tripRows.map((t) => t.id);
  const boardingRows =
    tripIds.length > 0
      ? await db
          .select({
            tripId: boardingRecords.tripId,
            studentId: boardingRecords.studentId,
            method: boardingRecords.method,
            isBoardedLate: boardingRecords.isBoardedLate,
            boardedAt: boardingRecords.boardedAt,
            stopName: stops.name,
            studentName: users.fullName,
            rollNumber: studentProfiles.rollNumber,
          })
          .from(boardingRecords)
          .innerJoin(studentProfiles, eq(boardingRecords.studentId, studentProfiles.id))
          .innerJoin(users, eq(studentProfiles.userId, users.id))
          .leftJoin(stops, eq(boardingRecords.stopId, stops.id))
          .where(and(inArray(boardingRecords.tripId, tripIds), eq(boardingRecords.status, 'BOARDED')))
      : [];

  const studentsByRoute = new Map<string, typeof activeStudents>();
  for (const st of activeStudents) {
    if (!st.assignedRouteId) continue;
    const list = studentsByRoute.get(st.assignedRouteId) ?? [];
    list.push(st);
    studentsByRoute.set(st.assignedRouteId, list);
  }

  const boardingsByTrip = new Map<string, Map<string, (typeof boardingRows)[number]>>();
  for (const b of boardingRows) {
    let map = boardingsByTrip.get(b.tripId);
    if (!map) {
      map = new Map();
      boardingsByTrip.set(b.tripId, map);
    }
    map.set(b.studentId, b);
  }

  const rows: AttendanceExportRow[] = [];
  const summaryMap = new Map<
    string,
    {
      date: string;
      routeCode: string;
      routeName: string;
      busNumber: string;
      expected: number;
      boarded: number;
      late: number;
      missed: number;
    }
  >();

  for (const t of tripRows) {
    if (t.status === 'CANCELLED') continue;
    const routeLabel = `${t.routeCode} · ${t.routeName}`;
    const routeStudents = studentsByRoute.get(t.routeId) ?? [];
    const tripBoardedMap = boardingsByTrip.get(t.id) ?? new Map<string, (typeof boardingRows)[number]>();
    const seenStudentIds = new Set<string>();

    const summaryKey = `${t.serviceDate}:${t.routeId}`;
    let summaryBucket = summaryMap.get(summaryKey);
    if (!summaryBucket) {
      summaryBucket = {
        date: t.serviceDate,
        routeCode: t.routeCode,
        routeName: t.routeName,
        busNumber: t.busFleetNumber,
        expected: 0,
        boarded: 0,
        late: 0,
        missed: 0,
      };
      summaryMap.set(summaryKey, summaryBucket);
    }

    for (const st of routeStudents) {
      seenStudentIds.add(st.id);
      const b = tripBoardedMap.get(st.id);
      const boardedAtIst = b
        ? new Intl.DateTimeFormat('en-IN', {
            timeZone: HYD_TIMEZONE,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          }).format(b.boardedAt)
        : '';

      summaryBucket.expected += 1;
      if (b) {
        summaryBucket.boarded += 1;
        if (b.isBoardedLate) summaryBucket.late += 1;
      } else {
        summaryBucket.missed += 1;
      }

      rows.push({
        date: t.serviceDate,
        route_name: routeLabel,
        bus_number: t.busFleetNumber,
        trip_direction: t.direction,
        student_name: st.fullName,
        roll_or_id: st.rollNumber,
        stop_name: b?.stopName ?? st.stopName ?? '',
        boarded: b ? 'yes' : 'no',
        boarded_at: boardedAtIst,
        method: b ? mapMethodExport(b.method) : '',
        late: b?.isBoardedLate ? 'yes' : 'no',
      });
    }

    // Include any fallback riders who boarded outside their assigned route
    for (const [studentId, b] of tripBoardedMap.entries()) {
      if (seenStudentIds.has(studentId)) continue;
      summaryBucket.boarded += 1;
      if (b.isBoardedLate) summaryBucket.late += 1;
      const boardedAtIst = new Intl.DateTimeFormat('en-IN', {
        timeZone: HYD_TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(b.boardedAt);

      rows.push({
        date: t.serviceDate,
        route_name: routeLabel,
        bus_number: t.busFleetNumber,
        trip_direction: t.direction,
        student_name: b.studentName,
        roll_or_id: b.rollNumber,
        stop_name: b.stopName ?? '',
        boarded: 'yes',
        boarded_at: boardedAtIst,
        method: mapMethodExport(b.method),
        late: b.isBoardedLate ? 'yes' : 'no',
      });
    }
  }

  return {
    filters: { fromDate, toDate, routeId },
    rows,
    summaryByRouteDay: Array.from(summaryMap.values()),
  };
}
