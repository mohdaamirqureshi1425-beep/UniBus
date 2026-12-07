import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  csvImportLogs,
  roles,
  routes,
  routeStops,
  stops,
  studentProfiles,
  userRoles,
  users,
} from '../../db/schema.ts';
import { parseCsvText } from '../../lib/csv.ts';
import { normalizeEmail, normalizePhoneE164 } from '../../lib/phone.ts';
import { AppError } from '../errors.ts';

export interface CsvRowError {
  rowNumber: number;
  identifier: string;
  message: string;
}

export interface CsvImportSummary {
  logId: string;
  importType: 'STUDENTS_ASSIGNMENTS' | 'ROUTE_STOPS';
  fileName: string;
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  errorCount: number;
  errors: CsvRowError[];
}

export async function importRouteStopsCsvAction(
  adminUserId: string,
  collegeId: string,
  fileName: string,
  csvText: string
): Promise<CsvImportSummary> {
  const parsed = parseCsvText(csvText);
  if (parsed.rows.length === 0) {
    throw new AppError(400, 'EMPTY_CSV', 'CSV file contains no data rows.');
  }

  const requiredCols = ['route_code', 'route_name', 'direction', 'stop_code', 'stop_name', 'stop_order'];
  for (const col of requiredCols) {
    if (!parsed.headers.includes(col)) {
      throw new AppError(400, 'MISSING_CSV_COLUMN', `Missing required CSV column: ${col}`);
    }
  }

  let createdCount = 0;
  let updatedCount = 0;
  const errors: CsvRowError[] = [];

  try {
    await db.transaction(async (tx) => {
      for (const row of parsed.rows) {
        const routeCode = (row.data.route_code || '').toUpperCase();
        const routeName = row.data.route_name || '';
        const directionRaw = (row.data.direction || '').toUpperCase();
        const stopCode = (row.data.stop_code || '').toUpperCase();
        const stopName = row.data.stop_name || '';
        const landmark = row.data.landmark || null;
        const stopOrder = Number.parseInt(row.data.stop_order || '', 10);
        const offsetMinutes = Number.parseInt(row.data.offset_minutes || '0', 10);
        const lat = Number.parseFloat(row.data.latitude || '17.385044');
        const lng = Number.parseFloat(row.data.longitude || '78.486671');

        if (!routeCode || !routeName || !stopCode || !stopName) {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: routeCode || stopCode || `Row ${row.rowNumber}`,
            message: 'route_code, route_name, stop_code, and stop_name are required.',
          });
          continue;
        }

        if (directionRaw !== 'TO_CAMPUS' && directionRaw !== 'FROM_CAMPUS') {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: `${routeCode}/${stopCode}`,
            message: 'direction must be TO_CAMPUS or FROM_CAMPUS.',
          });
          continue;
        }

        if (!Number.isInteger(stopOrder) || stopOrder < 1) {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: `${routeCode}/${stopCode}`,
            message: 'stop_order must be an integer >= 1.',
          });
          continue;
        }

        if (!Number.isInteger(offsetMinutes) || offsetMinutes < 0) {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: `${routeCode}/${stopCode}`,
            message: 'offset_minutes must be an integer >= 0.',
          });
          continue;
        }

        if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: `${routeCode}/${stopCode}`,
            message: 'Invalid latitude or longitude coordinates.',
          });
          continue;
        }

        const existingRoute = await tx
          .select({ id: routes.id })
          .from(routes)
          .where(and(eq(routes.collegeId, collegeId), eq(routes.code, routeCode)))
          .limit(1);

        let routeId: string;
        if (existingRoute.length > 0) {
          routeId = existingRoute[0].id;
          await tx
            .update(routes)
            .set({ name: routeName, direction: directionRaw, isActive: true, updatedAt: new Date() })
            .where(eq(routes.id, routeId));
        } else {
          const insertedRoute = await tx
            .insert(routes)
            .values({
              collegeId,
              code: routeCode,
              name: routeName,
              direction: directionRaw,
              isActive: true,
            })
            .returning({ id: routes.id });
          routeId = insertedRoute[0].id;
        }

        const existingStop = await tx
          .select({ id: stops.id })
          .from(stops)
          .where(and(eq(stops.collegeId, collegeId), eq(stops.code, stopCode)))
          .limit(1);

        let stopId: string;
        if (existingStop.length > 0) {
          stopId = existingStop[0].id;
          await tx
            .update(stops)
            .set({
              name: stopName,
              landmark,
              latitude: lat.toFixed(6),
              longitude: lng.toFixed(6),
              isActive: true,
              updatedAt: new Date(),
            })
            .where(eq(stops.id, stopId));
        } else {
          const insertedStop = await tx
            .insert(stops)
            .values({
              collegeId,
              code: stopCode,
              name: stopName,
              landmark,
              latitude: lat.toFixed(6),
              longitude: lng.toFixed(6),
              isActive: true,
            })
            .returning({ id: stops.id });
          stopId = insertedStop[0].id;
        }

        const existingMapping = await tx
          .select({ id: routeStops.id })
          .from(routeStops)
          .where(and(eq(routeStops.routeId, routeId), eq(routeStops.stopId, stopId)))
          .limit(1);

        if (existingMapping.length > 0) {
          await tx
            .update(routeStops)
            .set({ stopOrder, offsetMinutesFromStart: offsetMinutes })
            .where(eq(routeStops.id, existingMapping[0].id));
          updatedCount++;
        } else {
          await tx.insert(routeStops).values({
            routeId,
            stopId,
            stopOrder,
            offsetMinutesFromStart: offsetMinutes,
          });
          createdCount++;
        }
      }
    });

    const [logRow] = await db
      .insert(csvImportLogs)
      .values({
        collegeId,
        uploadedByUserId: adminUserId,
        importType: 'ROUTE_STOPS',
        fileName: fileName.slice(0, 180),
        totalRows: parsed.rows.length,
        createdCount,
        updatedCount,
        errorCount: errors.length,
        errorsJson: errors,
      })
      .returning({ id: csvImportLogs.id });

    return {
      logId: logRow.id,
      importType: 'ROUTE_STOPS',
      fileName,
      totalRows: parsed.rows.length,
      createdCount,
      updatedCount,
      errorCount: errors.length,
      errors,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Import route-stops CSV failed:', error);
    throw new AppError(500, 'CSV_IMPORT_FAILED', 'Failed to process route/stop CSV import.', {
      cause: error,
    });
  }
}

export async function importStudentsCsvAction(
  adminUserId: string,
  collegeId: string,
  fileName: string,
  csvText: string
): Promise<CsvImportSummary> {
  const parsed = parseCsvText(csvText);
  if (parsed.rows.length === 0) {
    throw new AppError(400, 'EMPTY_CSV', 'CSV file contains no student rows.');
  }

  const requiredCols = ['roll_number', 'full_name'];
  for (const col of requiredCols) {
    if (!parsed.headers.includes(col)) {
      throw new AppError(400, 'MISSING_CSV_COLUMN', `Missing required CSV column: ${col}`);
    }
  }

  let createdCount = 0;
  let updatedCount = 0;
  const errors: CsvRowError[] = [];

  try {
    const [studentRole] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.code, 'STUDENT'))
      .limit(1);

    if (!studentRole) {
      throw new AppError(500, 'ROLE_MISSING', 'STUDENT role is not configured.');
    }

    const collegeRoutes = await db
      .select({ id: routes.id, code: routes.code })
      .from(routes)
      .where(eq(routes.collegeId, collegeId));
    const routeByCode = new Map(collegeRoutes.map((r) => [r.code.toUpperCase(), r.id]));

    const collegeStops = await db
      .select({ id: stops.id, code: stops.code })
      .from(stops)
      .where(eq(stops.collegeId, collegeId));
    const stopByCode = new Map(collegeStops.map((s) => [s.code.toUpperCase(), s.id]));

    const validRouteStopPairs = new Set<string>();
    const rsRows = await db
      .select({ routeId: routeStops.routeId, stopId: routeStops.stopId })
      .from(routeStops)
      .innerJoin(routes, eq(routeStops.routeId, routes.id))
      .where(eq(routes.collegeId, collegeId));
    for (const pair of rsRows) {
      validRouteStopPairs.add(`${pair.routeId}:${pair.stopId}`);
    }

    await db.transaction(async (tx) => {
      for (const row of parsed.rows) {
        const rollNumber = (row.data.roll_number || '').trim().toUpperCase();
        const fullName = (row.data.full_name || '').trim();
        const phoneE164 = row.data.phone ? normalizePhoneE164(row.data.phone) : null;
        const email = row.data.email ? normalizeEmail(row.data.email) : null;
        const department = row.data.department?.trim() || null;
        const academicYearRaw = row.data.academic_year?.trim();
        const academicYear = academicYearRaw ? Number.parseInt(academicYearRaw, 10) : null;
        const routeCode = (row.data.route_code || '').trim().toUpperCase();
        const stopCode = (row.data.stop_code || '').trim().toUpperCase();
        const passStatusRaw = (row.data.pass_status || 'ACTIVE').trim().toUpperCase();
        const passValidUntil = row.data.pass_valid_until?.trim() || null;
        const approveImmediately = (row.data.approve_immediately || 'true').trim().toLowerCase() !== 'false';

        if (!rollNumber || !fullName) {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: rollNumber || `Row ${row.rowNumber}`,
            message: 'roll_number and full_name are required.',
          });
          continue;
        }

        if (!phoneE164 && !email) {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: rollNumber,
            message: 'Provide at least a valid mobile phone or email for OTP login.',
          });
          continue;
        }

        if (academicYearRaw && (!Number.isInteger(academicYear) || academicYear! < 1 || academicYear! > 6)) {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: rollNumber,
            message: 'academic_year must be an integer between 1 and 6.',
          });
          continue;
        }

        if (passValidUntil && !/^\d{4}-\d{2}-\d{2}$/.test(passValidUntil)) {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: rollNumber,
            message: 'pass_valid_until must use YYYY-MM-DD format.',
          });
          continue;
        }

        const passStatus =
          passStatusRaw === 'ACTIVE' || passStatusRaw === 'SUSPENDED' || passStatusRaw === 'EXPIRED'
            ? passStatusRaw
            : 'ACTIVE';

        let assignedRouteId: string | null = null;
        let assignedStopId: string | null = null;

        if (routeCode) {
          assignedRouteId = routeByCode.get(routeCode) ?? null;
          if (!assignedRouteId) {
            errors.push({
              rowNumber: row.rowNumber,
              identifier: rollNumber,
              message: `Unknown route_code "${routeCode}". Import routes & stops first.`,
            });
            continue;
          }
        }

        if (stopCode) {
          assignedStopId = stopByCode.get(stopCode) ?? null;
          if (!assignedStopId) {
            errors.push({
              rowNumber: row.rowNumber,
              identifier: rollNumber,
              message: `Unknown stop_code "${stopCode}". Import routes & stops first.`,
            });
            continue;
          }
        }

        if (assignedRouteId && assignedStopId && !validRouteStopPairs.has(`${assignedRouteId}:${assignedStopId}`)) {
          errors.push({
            rowNumber: row.rowNumber,
            identifier: rollNumber,
            message: `Stop "${stopCode}" is not linked to route "${routeCode}".`,
          });
          continue;
        }

        // Resolve or create user by phone or email
        let userRow = phoneE164
          ? (await tx.select().from(users).where(eq(users.phoneE164, phoneE164)).limit(1))[0]
          : undefined;

        if (!userRow && email) {
          userRow = (await tx.select().from(users).where(eq(users.email, email)).limit(1))[0];
        }

        let userId: string;
        if (userRow) {
          userId = userRow.id;
          await tx
            .update(users)
            .set({
              fullName,
              phoneE164: phoneE164 ?? userRow.phoneE164,
              email: email ?? userRow.email,
              ...(approveImmediately && userRow.role !== 'ADMIN'
                ? { role: 'STUDENT' as const, status: 'APPROVED' as const }
                : {}),
              updatedAt: new Date(),
            })
            .where(eq(users.id, userId));
        } else {
          const inserted = await tx
            .insert(users)
            .values({
              fullName,
              phoneE164,
              email,
              role: 'STUDENT',
              status: approveImmediately ? 'APPROVED' : 'PENDING',
            })
            .returning({ id: users.id });
          userId = inserted[0].id;
        }

        const existingStudent = await tx
          .select({ id: studentProfiles.id })
          .from(studentProfiles)
          .where(and(eq(studentProfiles.collegeId, collegeId), eq(studentProfiles.rollNumber, rollNumber)))
          .limit(1);

        if (existingStudent.length > 0) {
          await tx
            .update(studentProfiles)
            .set({
              userId,
              department,
              academicYear,
              assignedRouteId,
              assignedStopId,
              passStatus: approveImmediately ? passStatus : 'SUSPENDED',
              passValidUntil,
              approvalStatus: approveImmediately ? 'APPROVED' : 'PENDING',
              reviewedByUserId: approveImmediately ? adminUserId : null,
              reviewedAt: approveImmediately ? new Date() : null,
              updatedAt: new Date(),
            })
            .where(eq(studentProfiles.id, existingStudent[0].id));
          updatedCount++;
        } else {
          await tx.insert(studentProfiles).values({
            userId,
            collegeId,
            rollNumber,
            department,
            academicYear,
            assignedRouteId,
            assignedStopId,
            passStatus: approveImmediately ? passStatus : 'SUSPENDED',
            passValidUntil,
            approvalStatus: approveImmediately ? 'APPROVED' : 'PENDING',
            reviewedByUserId: approveImmediately ? adminUserId : null,
            reviewedAt: approveImmediately ? new Date() : null,
          });
          createdCount++;
        }

        if (approveImmediately) {
          await tx
            .insert(userRoles)
            .values({
              userId,
              roleId: studentRole.id,
              collegeId,
            })
            .onConflictDoNothing();
        }
      }
    });

    const [logRow] = await db
      .insert(csvImportLogs)
      .values({
        collegeId,
        uploadedByUserId: adminUserId,
        importType: 'STUDENTS_ASSIGNMENTS',
        fileName: fileName.slice(0, 180),
        totalRows: parsed.rows.length,
        createdCount,
        updatedCount,
        errorCount: errors.length,
        errorsJson: errors,
      })
      .returning({ id: csvImportLogs.id });

    return {
      logId: logRow.id,
      importType: 'STUDENTS_ASSIGNMENTS',
      fileName,
      totalRows: parsed.rows.length,
      createdCount,
      updatedCount,
      errorCount: errors.length,
      errors,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error('Import students CSV failed:', error);
    throw new AppError(500, 'CSV_IMPORT_FAILED', 'Failed to process student CSV import.', {
      cause: error,
    });
  }
}

export async function listCsvImportLogsAction(collegeId: string) {
  try {
    return await db
      .select({
        id: csvImportLogs.id,
        importType: csvImportLogs.importType,
        fileName: csvImportLogs.fileName,
        totalRows: csvImportLogs.totalRows,
        createdCount: csvImportLogs.createdCount,
        updatedCount: csvImportLogs.updatedCount,
        errorCount: csvImportLogs.errorCount,
        errorsJson: csvImportLogs.errorsJson,
        createdAt: csvImportLogs.createdAt,
        uploadedByName: users.fullName,
      })
      .from(csvImportLogs)
      .innerJoin(users, eq(csvImportLogs.uploadedByUserId, users.id))
      .where(eq(csvImportLogs.collegeId, collegeId))
      .orderBy(desc(csvImportLogs.createdAt))
      .limit(20);
  } catch (error) {
    console.error('Fetch CSV import logs failed:', error);
    throw new AppError(500, 'IMPORT_LOGS_FAILED', 'Failed to load CSV import history.', {
      cause: error,
    });
  }
}
