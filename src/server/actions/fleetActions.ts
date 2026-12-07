import QRCode from 'qrcode';
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  buses,
  calendarOverrides,
  colleges,
  driverProfiles,
  routeStops,
  routes,
  schedules,
  stops,
  trips,
  users,
} from '../../db/schema.ts';
import { toIstDateString } from '../../domain/invariants.ts';
import { AppError } from '../errors.ts';

function assertDateString(val: string, fieldName: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    throw new AppError(400, 'INVALID_DATE', `${fieldName} must use YYYY-MM-DD format.`);
  }
}

function assertIstTimeString(val: string, fieldName: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) {
    throw new AppError(400, 'INVALID_TIME', `${fieldName} must use 24-hour HH:mm format.`);
  }
}

function getIstIsoWeekday(serviceDate: string): number {
  const d = new Date(`${serviceDate}T12:00:00+05:30`);
  const day = d.getUTCDay();
  return day === 0 ? 7 : day;
}

// ---------------------------------------------------------------------------
// Approved Drivers Lookup (for Schedule & Substitute Bus Assignment)
// ---------------------------------------------------------------------------

export async function listApprovedDriversAction(collegeId: string) {
  try {
    return await db
      .select({
        id: driverProfiles.id,
        employeeCode: driverProfiles.employeeCode,
        licenseNumber: driverProfiles.licenseNumber,
        licenseExpiryDate: driverProfiles.licenseExpiryDate,
        status: driverProfiles.status,
        fullName: users.fullName,
        phoneE164: users.phoneE164,
      })
      .from(driverProfiles)
      .innerJoin(users, eq(driverProfiles.userId, users.id))
      .where(
        and(
          eq(driverProfiles.collegeId, collegeId),
          eq(driverProfiles.approvalStatus, 'APPROVED')
        )
      )
      .orderBy(asc(users.fullName));
  } catch (error) {
    console.error('List approved drivers failed:', error);
    throw new AppError(500, 'DRIVERS_LOAD_FAILED', 'Failed to load approved drivers.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Stops CRUD
// ---------------------------------------------------------------------------

export async function listStopsAction(collegeId: string) {
  try {
    return await db
      .select()
      .from(stops)
      .where(eq(stops.collegeId, collegeId))
      .orderBy(asc(stops.code));
  } catch (error) {
    console.error('List stops failed:', error);
    throw new AppError(500, 'STOPS_LOAD_FAILED', 'Failed to load stops.', { cause: error });
  }
}

export async function createStopAction(
  collegeId: string,
  input: {
    code: string;
    name: string;
    landmark?: string | null;
    latitude: number;
    longitude: number;
    geofenceRadiusM?: number;
    isActive?: boolean;
  }
) {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!code || !name) {
    throw new AppError(400, 'INVALID_STOP', 'Stop code and name are required.');
  }
  if (
    Number.isNaN(input.latitude) ||
    Number.isNaN(input.longitude) ||
    input.latitude < -90 ||
    input.latitude > 90 ||
    input.longitude < -180 ||
    input.longitude > 180
  ) {
    throw new AppError(400, 'INVALID_COORDS', 'Valid latitude and longitude coordinates are required.');
  }

  try {
    const [created] = await db
      .insert(stops)
      .values({
        collegeId,
        code,
        name,
        landmark: input.landmark?.trim() || null,
        latitude: input.latitude.toFixed(6),
        longitude: input.longitude.toFixed(6),
        geofenceRadiusM: input.geofenceRadiusM && input.geofenceRadiusM > 0 ? input.geofenceRadiusM : 100,
        isActive: input.isActive ?? true,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Create stop failed:', error);
    throw new AppError(400, 'CREATE_STOP_FAILED', 'Could not create stop (code may already exist).', {
      cause: error,
    });
  }
}

export async function updateStopAction(
  collegeId: string,
  stopId: string,
  input: {
    code?: string;
    name?: string;
    landmark?: string | null;
    latitude?: number;
    longitude?: number;
    geofenceRadiusM?: number;
    isActive?: boolean;
  }
) {
  try {
    const [existing] = await db
      .select()
      .from(stops)
      .where(and(eq(stops.id, stopId), eq(stops.collegeId, collegeId)))
      .limit(1);
    if (!existing) {
      throw new AppError(404, 'STOP_NOT_FOUND', 'Stop not found.');
    }

    const [updated] = await db
      .update(stops)
      .set({
        code: input.code !== undefined ? input.code.trim().toUpperCase() : existing.code,
        name: input.name !== undefined ? input.name.trim() : existing.name,
        landmark: input.landmark !== undefined ? input.landmark?.trim() || null : existing.landmark,
        latitude: input.latitude !== undefined ? input.latitude.toFixed(6) : existing.latitude,
        longitude: input.longitude !== undefined ? input.longitude.toFixed(6) : existing.longitude,
        geofenceRadiusM:
          input.geofenceRadiusM !== undefined ? input.geofenceRadiusM : existing.geofenceRadiusM,
        isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
        updatedAt: new Date(),
      })
      .where(and(eq(stops.id, stopId), eq(stops.collegeId, collegeId)))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Update stop failed:', error);
    throw new AppError(400, 'UPDATE_STOP_FAILED', 'Could not update stop.', { cause: error });
  }
}

export async function deleteStopAction(collegeId: string, stopId: string) {
  try {
    const deleted = await db
      .delete(stops)
      .where(and(eq(stops.id, stopId), eq(stops.collegeId, collegeId)))
      .returning({ id: stops.id });
    if (deleted.length === 0) {
      throw new AppError(404, 'STOP_NOT_FOUND', 'Stop not found.');
    }
    return { ok: true, id: stopId };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Delete stop failed:', error);
    throw new AppError(
      409,
      'DELETE_STOP_FAILED',
      'Cannot delete a stop still referenced by a route or boarding history.',
      { cause: error }
    );
  }
}

// ---------------------------------------------------------------------------
// Routes & RouteStop Sequence CRUD
// ---------------------------------------------------------------------------

export async function listRoutesWithStopsAction(collegeId: string) {
  try {
    const routeRows = await db
      .select({
        id: routes.id,
        collegeId: routes.collegeId,
        code: routes.code,
        name: routes.name,
        direction: routes.direction,
        defaultBusId: routes.defaultBusId,
        defaultDriverId: routes.defaultDriverId,
        boardingGraceMinutesOverride: routes.boardingGraceMinutesOverride,
        isActive: routes.isActive,
        createdAt: routes.createdAt,
        updatedAt: routes.updatedAt,
      })
      .from(routes)
      .where(eq(routes.collegeId, collegeId))
      .orderBy(asc(routes.code));

    const sequenceRows = await db
      .select({
        id: routeStops.id,
        routeId: routeStops.routeId,
        stopId: routeStops.stopId,
        stopOrder: routeStops.stopOrder,
        offsetMinutesFromStart: routeStops.offsetMinutesFromStart,
        isPickupAllowed: routeStops.isPickupAllowed,
        isDropAllowed: routeStops.isDropAllowed,
        stopCode: stops.code,
        stopName: stops.name,
        landmark: stops.landmark,
      })
      .from(routeStops)
      .innerJoin(stops, eq(routeStops.stopId, stops.id))
      .innerJoin(routes, eq(routeStops.routeId, routes.id))
      .where(eq(routes.collegeId, collegeId))
      .orderBy(asc(routeStops.stopOrder));

    const byRoute = new Map<string, typeof sequenceRows>();
    for (const seq of sequenceRows) {
      const list = byRoute.get(seq.routeId) ?? [];
      list.push(seq);
      byRoute.set(seq.routeId, list);
    }

    return routeRows.map((r) => ({
      ...r,
      stops: byRoute.get(r.id) ?? [],
    }));
  } catch (error) {
    console.error('List routes failed:', error);
    throw new AppError(500, 'ROUTES_LOAD_FAILED', 'Failed to load routes and stop sequences.', {
      cause: error,
    });
  }
}

export async function createRouteAction(
  collegeId: string,
  input: {
    code: string;
    name: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    defaultBusId?: string | null;
    defaultDriverId?: string | null;
    boardingGraceMinutesOverride?: number | null;
    isActive?: boolean;
  }
) {
  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();
  if (!code || !name) {
    throw new AppError(400, 'INVALID_ROUTE', 'Route code and name are required.');
  }

  let graceOverride: number | null = null;
  if (
    input.boardingGraceMinutesOverride !== undefined &&
    input.boardingGraceMinutesOverride !== null
  ) {
    const val = Number(input.boardingGraceMinutesOverride);
    if (!Number.isInteger(val) || val < 1 || val > 60) {
      throw new AppError(400, 'INVALID_GRACE_MINUTES', 'Grace minutes must be between 1 and 60.');
    }
    graceOverride = val;
  }

  try {
    const [created] = await db
      .insert(routes)
      .values({
        collegeId,
        code,
        name,
        direction: input.direction,
        defaultBusId: input.defaultBusId || null,
        defaultDriverId: input.defaultDriverId || null,
        boardingGraceMinutesOverride: graceOverride,
        isActive: input.isActive ?? true,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Create route failed:', error);
    throw new AppError(400, 'CREATE_ROUTE_FAILED', 'Could not create route (code may already exist).', {
      cause: error,
    });
  }
}

export async function updateRouteAction(
  collegeId: string,
  routeId: string,
  input: {
    code?: string;
    name?: string;
    direction?: 'TO_CAMPUS' | 'FROM_CAMPUS';
    defaultBusId?: string | null;
    defaultDriverId?: string | null;
    boardingGraceMinutesOverride?: number | null;
    isActive?: boolean;
  }
) {
  try {
    const [existing] = await db
      .select()
      .from(routes)
      .where(and(eq(routes.id, routeId), eq(routes.collegeId, collegeId)))
      .limit(1);
    if (!existing) {
      throw new AppError(404, 'ROUTE_NOT_FOUND', 'Route not found.');
    }

    let nextGrace = existing.boardingGraceMinutesOverride;
    if (input.boardingGraceMinutesOverride !== undefined) {
      if (input.boardingGraceMinutesOverride === null) {
        nextGrace = null;
      } else {
        const val = Number(input.boardingGraceMinutesOverride);
        if (!Number.isInteger(val) || val < 1 || val > 60) {
          throw new AppError(400, 'INVALID_GRACE_MINUTES', 'Grace minutes must be between 1 and 60.');
        }
        nextGrace = val;
      }
    }

    const [updated] = await db
      .update(routes)
      .set({
        code: input.code !== undefined ? input.code.trim().toUpperCase() : existing.code,
        name: input.name !== undefined ? input.name.trim() : existing.name,
        direction: input.direction !== undefined ? input.direction : existing.direction,
        defaultBusId: input.defaultBusId !== undefined ? input.defaultBusId || null : existing.defaultBusId,
        defaultDriverId:
          input.defaultDriverId !== undefined ? input.defaultDriverId || null : existing.defaultDriverId,
        boardingGraceMinutesOverride: nextGrace,
        isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
        updatedAt: new Date(),
      })
      .where(and(eq(routes.id, routeId), eq(routes.collegeId, collegeId)))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Update route failed:', error);
    throw new AppError(400, 'UPDATE_ROUTE_FAILED', 'Could not update route.', { cause: error });
  }
}

export async function deleteRouteAction(collegeId: string, routeId: string) {
  try {
    const deleted = await db
      .delete(routes)
      .where(and(eq(routes.id, routeId), eq(routes.collegeId, collegeId)))
      .returning({ id: routes.id });
    if (deleted.length === 0) {
      throw new AppError(404, 'ROUTE_NOT_FOUND', 'Route not found.');
    }
    return { ok: true, id: routeId };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Delete route failed:', error);
    throw new AppError(
      409,
      'DELETE_ROUTE_FAILED',
      'Cannot delete a route referenced by active schedules or trips.',
      { cause: error }
    );
  }
}

export async function setRouteStopsSequenceAction(
  collegeId: string,
  routeId: string,
  items: Array<{
    stopId: string;
    offsetMinutesFromStart: number;
    isPickupAllowed?: boolean;
    isDropAllowed?: boolean;
  }>
) {
  try {
    const [routeRow] = await db
      .select({ id: routes.id })
      .from(routes)
      .where(and(eq(routes.id, routeId), eq(routes.collegeId, collegeId)))
      .limit(1);
    if (!routeRow) {
      throw new AppError(404, 'ROUTE_NOT_FOUND', 'Route not found.');
    }

    const seenStopIds = new Set<string>();
    for (const item of items) {
      if (seenStopIds.has(item.stopId)) {
        throw new AppError(400, 'DUPLICATE_STOP', 'A stop cannot appear twice in the same route sequence.');
      }
      seenStopIds.add(item.stopId);
      if (!Number.isInteger(item.offsetMinutesFromStart) || item.offsetMinutesFromStart < 0) {
        throw new AppError(400, 'INVALID_OFFSET', 'offsetMinutesFromStart must be >= 0.');
      }
    }

    const collegeStopRows = await db
      .select({ id: stops.id })
      .from(stops)
      .where(eq(stops.collegeId, collegeId));
    const validStopSet = new Set(collegeStopRows.map((s) => s.id));
    for (const item of items) {
      if (!validStopSet.has(item.stopId)) {
        throw new AppError(400, 'INVALID_STOP_TENANT', 'One or more stops do not belong to this college.');
      }
    }

    await db.transaction(async (tx) => {
      await tx.delete(routeStops).where(eq(routeStops.routeId, routeId));
      if (items.length > 0) {
        await tx.insert(routeStops).values(
          items.map((item, idx) => ({
            routeId,
            stopId: item.stopId,
            stopOrder: idx + 1,
            offsetMinutesFromStart: item.offsetMinutesFromStart,
            isPickupAllowed: item.isPickupAllowed ?? true,
            isDropAllowed: item.isDropAllowed ?? true,
          }))
        );
      }
    });

    return { ok: true, routeId, stopCount: items.length };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Update route stop sequence failed:', error);
    throw new AppError(500, 'SEQUENCE_SAVE_FAILED', 'Failed to save route stop sequence.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Buses CRUD + Permanent QR Regeneration & Printable QR Sheet
// ---------------------------------------------------------------------------

export async function listBusesAction(collegeId: string) {
  try {
    return await db
      .select()
      .from(buses)
      .where(eq(buses.collegeId, collegeId))
      .orderBy(asc(buses.fleetNumber));
  } catch (error) {
    console.error('List buses failed:', error);
    throw new AppError(500, 'BUSES_LOAD_FAILED', 'Failed to load buses.', { cause: error });
  }
}

export async function createBusAction(
  collegeId: string,
  input: {
    registrationNo: string;
    fleetNumber: string;
    publicCode: string;
    capacity: number;
    status?: 'OPERATIONAL' | 'MAINTENANCE' | 'RETIRED';
    isActive?: boolean;
  }
) {
  const registrationNo = input.registrationNo.trim().toUpperCase().replace(/\s+/g, '');
  const fleetNumber = input.fleetNumber.trim().toUpperCase();
  const publicCode = input.publicCode.trim().toUpperCase().replace(/\s+/g, '');

  if (!registrationNo || !fleetNumber || !/^[A-Z0-9-]{3,16}$/.test(publicCode)) {
    throw new AppError(
      400,
      'INVALID_BUS',
      'Registration number, fleet number, and valid public short code (3-16 alphanumeric/hyphen chars) are required.'
    );
  }
  if (!Number.isInteger(input.capacity) || input.capacity < 1) {
    throw new AppError(400, 'INVALID_CAPACITY', 'Bus capacity must be an integer >= 1.');
  }

  try {
    const [created] = await db
      .insert(buses)
      .values({
        collegeId,
        registrationNo,
        fleetNumber,
        publicCode,
        qrVersion: 1,
        capacity: input.capacity,
        status: input.status ?? 'OPERATIONAL',
        isActive: input.isActive ?? true,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Create bus failed:', error);
    throw new AppError(
      400,
      'CREATE_BUS_FAILED',
      'Could not create bus (registration number, fleet number, or public code may already exist).',
      { cause: error }
    );
  }
}

export async function updateBusAction(
  collegeId: string,
  busId: string,
  input: {
    registrationNo?: string;
    fleetNumber?: string;
    publicCode?: string;
    capacity?: number;
    status?: 'OPERATIONAL' | 'MAINTENANCE' | 'RETIRED';
    isActive?: boolean;
  }
) {
  try {
    const [existing] = await db
      .select()
      .from(buses)
      .where(and(eq(buses.id, busId), eq(buses.collegeId, collegeId)))
      .limit(1);
    if (!existing) {
      throw new AppError(404, 'BUS_NOT_FOUND', 'Bus not found.');
    }

    const nextPublicCode =
      input.publicCode !== undefined
        ? input.publicCode.trim().toUpperCase().replace(/\s+/g, '')
        : existing.publicCode;
    if (!/^[A-Z0-9-]{3,16}$/.test(nextPublicCode)) {
      throw new AppError(400, 'INVALID_PUBLIC_CODE', 'Public short code must be 3-16 alphanumeric/hyphen characters.');
    }

    const [updated] = await db
      .update(buses)
      .set({
        registrationNo:
          input.registrationNo !== undefined
            ? input.registrationNo.trim().toUpperCase().replace(/\s+/g, '')
            : existing.registrationNo,
        fleetNumber:
          input.fleetNumber !== undefined ? input.fleetNumber.trim().toUpperCase() : existing.fleetNumber,
        publicCode: nextPublicCode,
        capacity: input.capacity !== undefined ? input.capacity : existing.capacity,
        status: input.status !== undefined ? input.status : existing.status,
        isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
        updatedAt: new Date(),
      })
      .where(and(eq(buses.id, busId), eq(buses.collegeId, collegeId)))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Update bus failed:', error);
    throw new AppError(400, 'UPDATE_BUS_FAILED', 'Could not update bus.', { cause: error });
  }
}

export async function deleteBusAction(collegeId: string, busId: string) {
  try {
    const deleted = await db
      .delete(buses)
      .where(and(eq(buses.id, busId), eq(buses.collegeId, collegeId)))
      .returning({ id: buses.id });
    if (deleted.length === 0) {
      throw new AppError(404, 'BUS_NOT_FOUND', 'Bus not found.');
    }
    return { ok: true, id: busId };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Delete bus failed:', error);
    throw new AppError(
      409,
      'DELETE_BUS_FAILED',
      'Cannot delete a bus referenced by schedules, trips, or boarding records.',
      { cause: error }
    );
  }
}

export async function regenerateBusQrAction(collegeId: string, busId: string) {
  try {
    const [updated] = await db
      .update(buses)
      .set({
        qrVersion: sql`${buses.qrVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(buses.id, busId), eq(buses.collegeId, collegeId)))
      .returning();

    if (!updated) {
      throw new AppError(404, 'BUS_NOT_FOUND', 'Bus not found.');
    }
    return updated;
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Regenerate bus QR version failed:', error);
    throw new AppError(500, 'QR_REGEN_FAILED', 'Failed to increment bus QR version.', { cause: error });
  }
}

export async function getPrintableQrSheetAction(
  collegeId: string,
  originUrl: string,
  busId?: string
) {
  try {
    const [college] = await db
      .select({ id: colleges.id, code: colleges.code, name: colleges.name })
      .from(colleges)
      .where(eq(colleges.id, collegeId))
      .limit(1);

    if (!college) {
      throw new AppError(404, 'COLLEGE_NOT_FOUND', 'College not found.');
    }

    const busRows = await db
      .select()
      .from(buses)
      .where(
        busId
          ? and(eq(buses.collegeId, collegeId), eq(buses.id, busId))
          : and(eq(buses.collegeId, collegeId), eq(buses.isActive, true))
      )
      .orderBy(asc(buses.fleetNumber));

    const cleanOrigin = originUrl.replace(/\/+$/, '');

    const cards = await Promise.all(
      busRows.map(async (bus) => {
        const qrPayload = `${cleanOrigin}/board?code=${encodeURIComponent(bus.publicCode)}&v=${bus.qrVersion}`;
        const qrSvg = await QRCode.toString(qrPayload, {
          type: 'svg',
          margin: 1,
          width: 200,
          errorCorrectionLevel: 'M',
          color: {
            dark: '#0f172a',
            light: '#ffffff',
          },
        });

        return {
          busId: bus.id,
          collegeCode: college.code,
          collegeName: college.name,
          fleetNumber: bus.fleetNumber,
          registrationNo: bus.registrationNo,
          publicCode: bus.publicCode,
          shortCode: bus.publicCode,
          qrVersion: bus.qrVersion,
          capacity: bus.capacity,
          status: bus.status,
          qrPayload,
          qrSvg,
        };
      })
    );

    return {
      generatedAtIst: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      college,
      cards,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Generate printable QR sheet failed:', error);
    throw new AppError(500, 'QR_SHEET_FAILED', 'Failed to generate printable bus QR sheet.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Schedules CRUD
// ---------------------------------------------------------------------------

export async function listSchedulesAction(collegeId: string) {
  try {
    return await db
      .select({
        id: schedules.id,
        collegeId: schedules.collegeId,
        routeId: schedules.routeId,
        busId: schedules.busId,
        driverId: schedules.driverId,
        direction: schedules.direction,
        departureTimeIst: schedules.departureTimeIst,
        activeDays: schedules.activeDays,
        effectiveFrom: schedules.effectiveFrom,
        effectiveTo: schedules.effectiveTo,
        isActive: schedules.isActive,
        routeCode: routes.code,
        routeName: routes.name,
        busFleetNumber: buses.fleetNumber,
        busPublicCode: buses.publicCode,
        driverEmpCode: driverProfiles.employeeCode,
        driverName: users.fullName,
      })
      .from(schedules)
      .innerJoin(routes, eq(schedules.routeId, routes.id))
      .innerJoin(buses, eq(schedules.busId, buses.id))
      .innerJoin(driverProfiles, eq(schedules.driverId, driverProfiles.id))
      .innerJoin(users, eq(driverProfiles.userId, users.id))
      .where(eq(schedules.collegeId, collegeId))
      .orderBy(asc(schedules.departureTimeIst), asc(routes.code));
  } catch (error) {
    console.error('List schedules failed:', error);
    throw new AppError(500, 'SCHEDULES_LOAD_FAILED', 'Failed to load schedules.', { cause: error });
  }
}

export async function createScheduleAction(
  collegeId: string,
  input: {
    routeId: string;
    busId: string;
    driverId: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    departureTimeIst: string;
    activeDays: number[];
    effectiveFrom: string;
    effectiveTo?: string | null;
    isActive?: boolean;
  }
) {
  assertIstTimeString(input.departureTimeIst, 'departureTimeIst');
  assertDateString(input.effectiveFrom, 'effectiveFrom');
  if (input.effectiveTo) {
    assertDateString(input.effectiveTo, 'effectiveTo');
  }
  const cleanDays = Array.from(new Set(input.activeDays.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))).sort();
  if (cleanDays.length === 0) {
    throw new AppError(400, 'INVALID_DAYS', 'Select at least one active weekday (1-7).');
  }

  try {
    const [created] = await db
      .insert(schedules)
      .values({
        collegeId,
        routeId: input.routeId,
        busId: input.busId,
        driverId: input.driverId,
        direction: input.direction,
        departureTimeIst: input.departureTimeIst,
        activeDays: cleanDays,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo || null,
        isActive: input.isActive ?? true,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Create schedule failed:', error);
    throw new AppError(400, 'CREATE_SCHEDULE_FAILED', 'Could not create schedule.', { cause: error });
  }
}

export async function updateScheduleAction(
  collegeId: string,
  scheduleId: string,
  input: {
    routeId?: string;
    busId?: string;
    driverId?: string;
    direction?: 'TO_CAMPUS' | 'FROM_CAMPUS';
    departureTimeIst?: string;
    activeDays?: number[];
    effectiveFrom?: string;
    effectiveTo?: string | null;
    isActive?: boolean;
  }
) {
  if (input.departureTimeIst !== undefined) {
    assertIstTimeString(input.departureTimeIst, 'departureTimeIst');
  }
  if (input.effectiveFrom !== undefined) {
    assertDateString(input.effectiveFrom, 'effectiveFrom');
  }
  if (input.effectiveTo) {
    assertDateString(input.effectiveTo, 'effectiveTo');
  }

  try {
    const [existing] = await db
      .select()
      .from(schedules)
      .where(and(eq(schedules.id, scheduleId), eq(schedules.collegeId, collegeId)))
      .limit(1);
    if (!existing) {
      throw new AppError(404, 'SCHEDULE_NOT_FOUND', 'Schedule not found.');
    }

    const [updated] = await db
      .update(schedules)
      .set({
        routeId: input.routeId ?? existing.routeId,
        busId: input.busId ?? existing.busId,
        driverId: input.driverId ?? existing.driverId,
        direction: input.direction ?? existing.direction,
        departureTimeIst: input.departureTimeIst ?? existing.departureTimeIst,
        activeDays: input.activeDays ?? existing.activeDays,
        effectiveFrom: input.effectiveFrom ?? existing.effectiveFrom,
        effectiveTo: input.effectiveTo !== undefined ? input.effectiveTo || null : existing.effectiveTo,
        isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
        updatedAt: new Date(),
      })
      .where(and(eq(schedules.id, scheduleId), eq(schedules.collegeId, collegeId)))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Update schedule failed:', error);
    throw new AppError(400, 'UPDATE_SCHEDULE_FAILED', 'Could not update schedule.', { cause: error });
  }
}

export async function deleteScheduleAction(collegeId: string, scheduleId: string) {
  try {
    const deleted = await db
      .delete(schedules)
      .where(and(eq(schedules.id, scheduleId), eq(schedules.collegeId, collegeId)))
      .returning({ id: schedules.id });
    if (deleted.length === 0) {
      throw new AppError(404, 'SCHEDULE_NOT_FOUND', 'Schedule not found.');
    }
    return { ok: true, id: scheduleId };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Delete schedule failed:', error);
    throw new AppError(409, 'DELETE_SCHEDULE_FAILED', 'Could not delete schedule.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// Holiday / Exam Calendar Overrides CRUD
// ---------------------------------------------------------------------------

export async function listCalendarOverridesAction(collegeId: string) {
  try {
    return await db
      .select({
        id: calendarOverrides.id,
        collegeId: calendarOverrides.collegeId,
        serviceDate: calendarOverrides.serviceDate,
        overrideType: calendarOverrides.overrideType,
        title: calendarOverrides.title,
        routeId: calendarOverrides.routeId,
        scheduleId: calendarOverrides.scheduleId,
        overrideDepartureTimeIst: calendarOverrides.overrideDepartureTimeIst,
        substituteBusId: calendarOverrides.substituteBusId,
        notes: calendarOverrides.notes,
        routeCode: routes.code,
        routeName: routes.name,
        substituteBusFleet: buses.fleetNumber,
        createdAt: calendarOverrides.createdAt,
      })
      .from(calendarOverrides)
      .leftJoin(routes, eq(calendarOverrides.routeId, routes.id))
      .leftJoin(buses, eq(calendarOverrides.substituteBusId, buses.id))
      .where(eq(calendarOverrides.collegeId, collegeId))
      .orderBy(desc(calendarOverrides.serviceDate));
  } catch (error) {
    console.error('List calendar overrides failed:', error);
    throw new AppError(500, 'OVERRIDES_LOAD_FAILED', 'Failed to load holiday/exam overrides.', {
      cause: error,
    });
  }
}

export async function createCalendarOverrideAction(
  adminUserId: string,
  collegeId: string,
  input: {
    serviceDate: string;
    overrideType: 'HOLIDAY' | 'EXAM_SPECIAL' | 'MODIFIED_TIMING';
    title: string;
    routeId?: string | null;
    scheduleId?: string | null;
    overrideDepartureTimeIst?: string | null;
    substituteBusId?: string | null;
    notes?: string | null;
  }
) {
  assertDateString(input.serviceDate, 'serviceDate');
  const title = input.title.trim();
  if (!title) {
    throw new AppError(400, 'INVALID_TITLE', 'Override title is required.');
  }
  if (input.overrideDepartureTimeIst) {
    assertIstTimeString(input.overrideDepartureTimeIst, 'overrideDepartureTimeIst');
  }

  try {
    const [created] = await db
      .insert(calendarOverrides)
      .values({
        collegeId,
        serviceDate: input.serviceDate,
        overrideType: input.overrideType,
        title,
        routeId: input.routeId || null,
        scheduleId: input.scheduleId || null,
        overrideDepartureTimeIst: input.overrideDepartureTimeIst || null,
        substituteBusId: input.substituteBusId || null,
        notes: input.notes?.trim() || null,
        createdByUserId: adminUserId,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Create override failed:', error);
    throw new AppError(400, 'CREATE_OVERRIDE_FAILED', 'Could not create holiday/exam override.', {
      cause: error,
    });
  }
}

export async function deleteCalendarOverrideAction(collegeId: string, overrideId: string) {
  try {
    const deleted = await db
      .delete(calendarOverrides)
      .where(and(eq(calendarOverrides.id, overrideId), eq(calendarOverrides.collegeId, collegeId)))
      .returning({ id: calendarOverrides.id });
    if (deleted.length === 0) {
      throw new AppError(404, 'OVERRIDE_NOT_FOUND', 'Calendar override not found.');
    }
    return { ok: true, id: overrideId };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Delete override failed:', error);
    throw new AppError(500, 'DELETE_OVERRIDE_FAILED', 'Failed to delete calendar override.', {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Daily Trips Generation (respecting Holiday/Exam Overrides) & Substitute Bus
// ---------------------------------------------------------------------------

export async function listTripsForDateAction(collegeId: string, serviceDate?: string) {
  const targetDate = serviceDate || toIstDateString();
  assertDateString(targetDate, 'serviceDate');

  try {
    const tripRows = await db
      .select({
        id: trips.id,
        scheduleId: trips.scheduleId,
        routeId: trips.routeId,
        serviceDate: trips.serviceDate,
        direction: trips.direction,
        status: trips.status,
        plannedBusId: trips.plannedBusId,
        actualBusId: trips.actualBusId,
        substituteReason: trips.substituteReason,
        plannedDriverId: trips.plannedDriverId,
        actualDriverId: trips.actualDriverId,
        scheduledStartAt: trips.scheduledStartAt,
        routeCode: routes.code,
        routeName: routes.name,
      })
      .from(trips)
      .innerJoin(routes, eq(trips.routeId, routes.id))
      .where(and(eq(trips.collegeId, collegeId), eq(trips.serviceDate, targetDate)))
      .orderBy(asc(trips.scheduledStartAt));

    const collegeBuses = await db
      .select({
        id: buses.id,
        fleetNumber: buses.fleetNumber,
        registrationNo: buses.registrationNo,
        publicCode: buses.publicCode,
      })
      .from(buses)
      .where(eq(buses.collegeId, collegeId));
    const busMap = new Map(collegeBuses.map((b) => [b.id, b]));

    const driverRows = await listApprovedDriversAction(collegeId);
    const driverMap = new Map(driverRows.map((d) => [d.id, d]));

    const overrides = await db
      .select()
      .from(calendarOverrides)
      .where(and(eq(calendarOverrides.collegeId, collegeId), eq(calendarOverrides.serviceDate, targetDate)));

    return {
      serviceDate: targetDate,
      overrides,
      trips: tripRows.map((t) => ({
        ...t,
        isSubstituteBus: t.plannedBusId !== t.actualBusId,
        plannedBus: busMap.get(t.plannedBusId) ?? null,
        actualBus: busMap.get(t.actualBusId) ?? null,
        plannedDriver: driverMap.get(t.plannedDriverId) ?? null,
        actualDriver: driverMap.get(t.actualDriverId) ?? null,
      })),
    };
  } catch (error) {
    console.error('List trips for date failed:', error);
    throw new AppError(500, 'TRIPS_LOAD_FAILED', 'Failed to load daily trips.', { cause: error });
  }
}

export async function generateTripsForDateAction(collegeId: string, serviceDate?: string) {
  const targetDate = serviceDate || toIstDateString();
  assertDateString(targetDate, 'serviceDate');
  const weekday = getIstIsoWeekday(targetDate);

  try {
    const activeSchedules = await db
      .select()
      .from(schedules)
      .where(and(eq(schedules.collegeId, collegeId), eq(schedules.isActive, true)));

    const overrides = await db
      .select()
      .from(calendarOverrides)
      .where(and(eq(calendarOverrides.collegeId, collegeId), eq(calendarOverrides.serviceDate, targetDate)));

    const collegeHoliday = overrides.find(
      (o) => o.overrideType === 'HOLIDAY' && !o.routeId && !o.scheduleId
    );
    if (collegeHoliday) {
      return {
        serviceDate: targetDate,
        generatedCount: 0,
        skippedReason: `Holiday override active: ${collegeHoliday.title}`,
      };
    }

    let generatedCount = 0;

    for (const sched of activeSchedules) {
      if (sched.effectiveFrom > targetDate) continue;
      if (sched.effectiveTo && sched.effectiveTo < targetDate) continue;

      const routeOrScheduleHoliday = overrides.find(
        (o) =>
          o.overrideType === 'HOLIDAY' &&
          (o.scheduleId === sched.id || (o.routeId === sched.routeId && !o.scheduleId))
      );
      if (routeOrScheduleHoliday) continue;

      const examOrTimingOverride = overrides.find(
        (o) =>
          o.overrideType !== 'HOLIDAY' &&
          (o.scheduleId === sched.id ||
            (o.routeId === sched.routeId && !o.scheduleId) ||
            (!o.routeId && !o.scheduleId))
      );

      if (!sched.activeDays.includes(weekday) && examOrTimingOverride?.overrideType !== 'EXAM_SPECIAL') {
        continue;
      }

      const departureIst = examOrTimingOverride?.overrideDepartureTimeIst || sched.departureTimeIst;
      const scheduledStartAt = new Date(`${targetDate}T${departureIst}:00+05:30`);
      const actualBusId = examOrTimingOverride?.substituteBusId || sched.busId;
      const substituteReason =
        examOrTimingOverride?.substituteBusId && examOrTimingOverride.substituteBusId !== sched.busId
          ? examOrTimingOverride.title
          : null;

      const inserted = await db
        .insert(trips)
        .values({
          collegeId,
          scheduleId: sched.id,
          routeId: sched.routeId,
          serviceDate: targetDate,
          direction: sched.direction,
          status: 'SCHEDULED',
          plannedBusId: sched.busId,
          actualBusId,
          substituteReason,
          plannedDriverId: sched.driverId,
          actualDriverId: sched.driverId,
          scheduledStartAt,
        })
        .onConflictDoNothing({ target: [trips.scheduleId, trips.serviceDate] })
        .returning({ id: trips.id });

      if (inserted.length > 0) {
        generatedCount++;
      }
    }

    return {
      serviceDate: targetDate,
      generatedCount,
      skippedReason: null,
    };
  } catch (error) {
    console.error('Generate trips failed:', error);
    throw new AppError(500, 'GENERATE_TRIPS_FAILED', 'Failed to generate daily trips from schedules.', {
      cause: error,
    });
  }
}

export async function assignSubstituteBusAction(
  collegeId: string,
  tripId: string,
  input: {
    actualBusId: string;
    substituteReason?: string | null;
    actualDriverId?: string;
  }
) {
  try {
    const [tripRow] = await db
      .select()
      .from(trips)
      .where(and(eq(trips.id, tripId), eq(trips.collegeId, collegeId)))
      .limit(1);

    if (!tripRow) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Trip not found.');
    }

    if (tripRow.status === 'COMPLETED' || tripRow.status === 'CANCELLED') {
      throw new AppError(
        409,
        'TRIP_CLOSED',
        'Substitute bus can only be assigned to SCHEDULED or ACTIVE trips.'
      );
    }

    const [targetBus] = await db
      .select()
      .from(buses)
      .where(and(eq(buses.id, input.actualBusId), eq(buses.collegeId, collegeId)))
      .limit(1);

    if (!targetBus || !targetBus.isActive || targetBus.status !== 'OPERATIONAL') {
      throw new AppError(400, 'BUS_UNAVAILABLE', 'Selected bus is inactive or not operational.');
    }

    if (tripRow.status === 'ACTIVE') {
      const busConflict = await db
        .select({ id: trips.id })
        .from(trips)
        .where(
          and(
            eq(trips.actualBusId, input.actualBusId),
            eq(trips.status, 'ACTIVE'),
            ne(trips.id, tripId)
          )
        )
        .limit(1);

      if (busConflict.length > 0) {
        throw new AppError(
          409,
          'BUS_BUSY_ACTIVE_TRIP',
          'Substitute bus is already assigned to another ACTIVE trip.'
        );
      }
    }

    const isRestoringPlanned = input.actualBusId === tripRow.plannedBusId;
    const reason = isRestoringPlanned
      ? null
      : input.substituteReason?.trim() || 'Substitute bus assigned by Transport Admin';

    const [updated] = await db
      .update(trips)
      .set({
        actualBusId: input.actualBusId,
        substituteReason: reason,
        actualDriverId: input.actualDriverId ?? tripRow.actualDriverId,
        updatedAt: new Date(),
      })
      .where(eq(trips.id, tripId))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Assign substitute bus failed:', error);
    throw new AppError(500, 'SUBSTITUTE_BUS_FAILED', 'Failed to assign substitute bus.', {
      cause: error,
    });
  }
}
