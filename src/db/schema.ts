import { relations } from 'drizzle-orm';
import {
  boolean,
  date,
  decimal,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------------------
// PostgreSQL Enums
// ---------------------------------------------------------------------------

export const roleCodeEnum = pgEnum('role_code', ['ADMIN', 'DRIVER', 'STUDENT', 'PARENT']);
export const userStatusEnum = pgEnum('user_status', ['PENDING', 'APPROVED', 'SUSPENDED']);
export const localeCodeEnum = pgEnum('locale_code', ['en', 'te', 'hi']);
export const passStatusEnum = pgEnum('pass_status', ['ACTIVE', 'SUSPENDED', 'EXPIRED']);
export const approvalStatusEnum = pgEnum('approval_status', ['PENDING', 'APPROVED', 'REJECTED']);
export const driverStatusEnum = pgEnum('driver_status', ['ACTIVE', 'ON_LEAVE', 'SUSPENDED']);
export const parentRelationshipEnum = pgEnum('parent_relationship', ['MOTHER', 'FATHER', 'GUARDIAN']);
export const verificationStatusEnum = pgEnum('verification_status', ['PENDING', 'VERIFIED', 'REVOKED']);
export const busStatusEnum = pgEnum('bus_status', ['OPERATIONAL', 'MAINTENANCE', 'RETIRED']);
export const tripDirectionEnum = pgEnum('trip_direction', ['TO_CAMPUS', 'FROM_CAMPUS']);
export const tripStatusEnum = pgEnum('trip_status', ['SCHEDULED', 'ACTIVE', 'COMPLETED', 'CANCELLED']);
export const absenceScopeEnum = pgEnum('absence_scope', ['TO_CAMPUS', 'FROM_CAMPUS', 'BOTH']);
export const boardingMethodEnum = pgEnum('boarding_method', ['QR_SCAN', 'SHORT_CODE', 'DRIVER_MANUAL']);
export const boardingStatusEnum = pgEnum('boarding_status', ['BOARDED', 'REJECTED', 'ALIGHTED']);
export const notificationChannelEnum = pgEnum('notification_channel', ['PUSH_FCM']);
export const notificationTypeEnum = pgEnum('notification_type', [
  'TRIP_STARTED',
  'BUS_APPROACHING',
  'SUBSTITUTE_BUS',
  'BOARDING_CONFIRMED',
  'TRIP_DELAYED',
  'TRIP_COMPLETED',
  'SOS_ALERT',
  'DOCUMENT_EXPIRY',
]);
export const deliveryStatusEnum = pgEnum('delivery_status', ['PENDING', 'SENT', 'FAILED']);
export const incidentTypeEnum = pgEnum('incident_type', [
  'SOS',
  'BREAKDOWN',
  'ACCIDENT',
  'TRAFFIC_DELAY',
  'MEDICAL',
  'DISCIPLINE',
  'OTHER',
]);
export const incidentSeverityEnum = pgEnum('incident_severity', ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export const incidentStatusEnum = pgEnum('incident_status', ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_ALARM']);
export const documentTypeEnum = pgEnum('document_type', [
  'FITNESS_CERTIFICATE',
  'INSURANCE',
  'PUC',
  'PERMIT',
  'ROAD_TAX',
  'DRIVER_LICENSE',
  'DRIVER_BADGE',
]);
export const documentStatusEnum = pgEnum('document_status', ['VALID', 'EXPIRING_SOON', 'EXPIRED']);
export const otpChannelEnum = pgEnum('otp_channel', ['PHONE', 'EMAIL']);
export const csvImportTypeEnum = pgEnum('csv_import_type', ['STUDENTS_ASSIGNMENTS', 'ROUTE_STOPS']);
export const calendarOverrideTypeEnum = pgEnum('calendar_override_type', [
  'HOLIDAY',
  'EXAM_SPECIAL',
  'MODIFIED_TIMING',
]);
export const gpsSourceEnum = pgEnum('gps_source', ['DRIVER_GPS', 'STUDENT_FUSION_STUB']);

// ---------------------------------------------------------------------------
// Colleges, Roles & Users
// ---------------------------------------------------------------------------

export const colleges = pgTable('colleges', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: varchar('code', { length: 24 }).notNull().unique(),
  name: varchar('name', { length: 160 }).notNull(),
  localizedNames: jsonb('localized_names'),
  timezone: varchar('timezone', { length: 40 }).default('Asia/Kolkata').notNull(),
  campusLat: decimal('campus_lat', { precision: 9, scale: 6 }).notNull(),
  campusLng: decimal('campus_lng', { precision: 9, scale: 6 }).notNull(),
  defaultProximityRadiusM: integer('default_proximity_radius_m').default(150).notNull(),
  requireBoardingProximity: boolean('require_boarding_proximity').default(false).notNull(),
  enforceCapacityHardStop: boolean('enforce_capacity_hard_stop').default(false).notNull(),
  defaultBoardingGraceMinutes: integer('default_boarding_grace_minutes').default(7).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const roles = pgTable('roles', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: roleCodeEnum('code').notNull().unique(),
  name: varchar('name', { length: 60 }).notNull(),
  description: varchar('description', { length: 255 }),
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    firebaseUid: text('firebase_uid').unique(),
    phoneE164: varchar('phone_e164', { length: 20 }).unique(),
    email: varchar('email', { length: 255 }).unique(),
    fullName: varchar('full_name', { length: 120 }).notNull(),
    passwordHash: text('password_hash'),
    mustResetPassword: boolean('must_reset_password').default(false).notNull(),
    role: roleCodeEnum('role').default('STUDENT').notNull(),
    status: userStatusEnum('status').default('PENDING').notNull(),
    preferredLocale: localeCodeEnum('preferred_locale').default('en').notNull(),
    fcmToken: text('fcm_token'),
    pushEnabled: boolean('push_enabled').default(true).notNull(),
    quietHoursEnabled: boolean('quiet_hours_enabled').default(true).notNull(),
    quietHoursStartIst: varchar('quiet_hours_start_ist', { length: 5 }).default('22:00').notNull(),
    quietHoursEndIst: varchar('quiet_hours_end_ist', { length: 5 }).default('06:00').notNull(),
    favoriteRouteId: uuid('favorite_route_id'),
    stopAlarmEnabled: boolean('stop_alarm_enabled').default(true).notNull(),
    stopAlarmLeadMinutes: integer('stop_alarm_lead_minutes').default(10).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_users_active').on(table.isActive),
    index('idx_users_role_status').on(table.role, table.status),
  ]
);

/** @deprecated Legacy table retained in schema to keep non-interactive Drizzle migrations clean; unused at runtime. */
export const otpChallenges = pgTable(
  'otp_challenges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    channel: otpChannelEnum('channel').notNull(),
    target: varchar('target', { length: 255 }).notNull(),
    codeHash: text('code_hash').notNull(),
    salt: text('salt').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    maxAttempts: integer('max_attempts').default(5).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_otp_challenges_target_created').on(table.channel, table.target, table.createdAt)]
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    salt: text('salt').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    maxAttempts: integer('max_attempts').default(5).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_password_reset_tokens_user_created').on(table.userId, table.createdAt)]
);

export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_user_roles_user_role_college').on(table.userId, table.roleId, table.collegeId),
    index('idx_user_roles_college_role').on(table.collegeId, table.roleId),
  ]
);

// ---------------------------------------------------------------------------
// Fleet, Routes & Stops
// ---------------------------------------------------------------------------

export const buses = pgTable(
  'buses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    registrationNo: varchar('registration_no', { length: 24 }).notNull().unique(),
    fleetNumber: varchar('fleet_number', { length: 24 }).notNull(),
    publicCode: varchar('public_code', { length: 16 }).notNull().unique(),
    qrVersion: integer('qr_version').default(1).notNull(),
    capacity: integer('capacity').notNull(),
    status: busStatusEnum('status').default('OPERATIONAL').notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_buses_college_fleet').on(table.collegeId, table.fleetNumber),
    index('idx_buses_college_status').on(table.collegeId, table.status, table.isActive),
  ]
);

export const stops = pgTable(
  'stops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 24 }).notNull(),
    name: varchar('name', { length: 140 }).notNull(),
    localizedNames: jsonb('localized_names'),
    landmark: varchar('landmark', { length: 160 }),
    latitude: decimal('latitude', { precision: 9, scale: 6 }).notNull(),
    longitude: decimal('longitude', { precision: 9, scale: 6 }).notNull(),
    geofenceRadiusM: integer('geofence_radius_m').default(100).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_stops_college_code').on(table.collegeId, table.code),
    index('idx_stops_college_active').on(table.collegeId, table.isActive),
  ]
);

export const driverProfiles = pgTable(
  'driver_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    employeeCode: varchar('employee_code', { length: 40 }).notNull(),
    licenseNumber: varchar('license_number', { length: 40 }).notNull().unique(),
    licenseExpiryDate: date('license_expiry_date').notNull(),
    badgeNumber: varchar('badge_number', { length: 40 }),
    status: driverStatusEnum('status').default('ON_LEAVE').notNull(),
    approvalStatus: approvalStatusEnum('approval_status').default('PENDING').notNull(),
    reviewNotes: text('review_notes'),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_driver_college_emp').on(table.collegeId, table.employeeCode),
    index('idx_driver_college_approval').on(table.collegeId, table.approvalStatus, table.status),
  ]
);

export const routes = pgTable(
  'routes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 24 }).notNull(),
    name: varchar('name', { length: 140 }).notNull(),
    localizedNames: jsonb('localized_names'),
    direction: tripDirectionEnum('direction').notNull(),
    defaultBusId: uuid('default_bus_id').references(() => buses.id, { onDelete: 'set null' }),
    defaultDriverId: uuid('default_driver_id').references(() => driverProfiles.id, { onDelete: 'set null' }),
    boardingGraceMinutesOverride: integer('boarding_grace_minutes_override'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_routes_college_code').on(table.collegeId, table.code),
    index('idx_routes_college_active').on(table.collegeId, table.isActive, table.direction),
  ]
);

export const routeStops = pgTable(
  'route_stops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    routeId: uuid('route_id')
      .notNull()
      .references(() => routes.id, { onDelete: 'cascade' }),
    stopId: uuid('stop_id')
      .notNull()
      .references(() => stops.id, { onDelete: 'restrict' }),
    stopOrder: integer('stop_order').notNull(),
    offsetMinutesFromStart: integer('offset_minutes_from_start').notNull(),
    isPickupAllowed: boolean('is_pickup_allowed').default(true).notNull(),
    isDropAllowed: boolean('is_drop_allowed').default(true).notNull(),
  },
  (table) => [
    uniqueIndex('uq_route_stops_order').on(table.routeId, table.stopOrder),
    uniqueIndex('uq_route_stops_stop').on(table.routeId, table.stopId),
    index('idx_route_stops_stop').on(table.stopId),
  ]
);

// ---------------------------------------------------------------------------
// Student Profiles & Parent Links (with Onboarding Approval Workflow)
// ---------------------------------------------------------------------------

export const studentProfiles = pgTable(
  'student_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    rollNumber: varchar('roll_number', { length: 40 }).notNull(),
    department: varchar('department', { length: 80 }),
    academicYear: integer('academic_year'),
    assignedRouteId: uuid('assigned_route_id').references(() => routes.id, { onDelete: 'set null' }),
    assignedStopId: uuid('assigned_stop_id').references(() => stops.id, { onDelete: 'set null' }),
    passStatus: passStatusEnum('pass_status').default('SUSPENDED').notNull(),
    passValidUntil: date('pass_valid_until'),
    feesPaid: boolean('fees_paid').default(false).notNull(),
    allowAnyRouteFallback: boolean('allow_any_route_fallback').default(false).notNull(),
    locationFusionConsent: boolean('location_fusion_consent').default(false).notNull(),
    locationFusionConsentAt: timestamp('location_fusion_consent_at', { withTimezone: true }),
    approvalStatus: approvalStatusEnum('approval_status').default('PENDING').notNull(),
    reviewNotes: text('review_notes'),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_student_college_roll').on(table.collegeId, table.rollNumber),
    index('idx_student_college_approval').on(table.collegeId, table.approvalStatus, table.passStatus),
    index('idx_student_route_stop').on(table.assignedRouteId, table.assignedStopId),
  ]
);

export const parentLinks = pgTable(
  'parent_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    parentUserId: uuid('parent_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => studentProfiles.id, { onDelete: 'cascade' }),
    relationship: parentRelationshipEnum('relationship').default('GUARDIAN').notNull(),
    verificationStatus: verificationStatusEnum('verification_status').default('PENDING').notNull(),
    isPrimary: boolean('is_primary').default(false).notNull(),
    notifyOnTripStart: boolean('notify_on_trip_start').default(true).notNull(),
    notifyOnBoarding: boolean('notify_on_boarding').default(true).notNull(),
    notifyOnSos: boolean('notify_on_sos').default(true).notNull(),
    reviewNotes: text('review_notes'),
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_parent_links_parent_student').on(table.parentUserId, table.studentId),
    index('idx_parent_links_student_status').on(table.studentId, table.verificationStatus),
  ]
);

// ---------------------------------------------------------------------------
// Schedules, Trips, Absences, Boarding, Notifications, Incidents & Documents
// ---------------------------------------------------------------------------

export const schedules = pgTable(
  'schedules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    routeId: uuid('route_id')
      .notNull()
      .references(() => routes.id, { onDelete: 'restrict' }),
    busId: uuid('bus_id')
      .notNull()
      .references(() => buses.id, { onDelete: 'restrict' }),
    driverId: uuid('driver_id')
      .notNull()
      .references(() => driverProfiles.id, { onDelete: 'restrict' }),
    direction: tripDirectionEnum('direction').notNull(),
    departureTimeIst: varchar('departure_time_ist', { length: 5 }).notNull(),
    activeDays: integer('active_days').array().notNull(),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_schedules_college_active').on(table.collegeId, table.isActive)]
);

export const trips = pgTable(
  'trips',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    scheduleId: uuid('schedule_id').references(() => schedules.id, { onDelete: 'set null' }),
    routeId: uuid('route_id')
      .notNull()
      .references(() => routes.id, { onDelete: 'restrict' }),
    serviceDate: date('service_date').notNull(),
    direction: tripDirectionEnum('direction').notNull(),
    status: tripStatusEnum('status').default('SCHEDULED').notNull(),
    plannedBusId: uuid('planned_bus_id')
      .notNull()
      .references(() => buses.id, { onDelete: 'restrict' }),
    actualBusId: uuid('actual_bus_id')
      .notNull()
      .references(() => buses.id, { onDelete: 'restrict' }),
    substituteReason: varchar('substitute_reason', { length: 200 }),
    plannedDriverId: uuid('planned_driver_id')
      .notNull()
      .references(() => driverProfiles.id, { onDelete: 'restrict' }),
    actualDriverId: uuid('actual_driver_id')
      .notNull()
      .references(() => driverProfiles.id, { onDelete: 'restrict' }),
    scheduledStartAt: timestamp('scheduled_start_at', { withTimezone: true }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    lastLat: decimal('last_lat', { precision: 9, scale: 6 }),
    lastLng: decimal('last_lng', { precision: 9, scale: 6 }),
    lastGpsAccuracyM: integer('last_gps_accuracy_m'),
    lastSpeedMps: decimal('last_speed_mps', { precision: 6, scale: 2 }),
    lastHeadingDeg: integer('last_heading_deg'),
    lastGpsAt: timestamp('last_gps_at', { withTimezone: true }),
    lastBatteryLevel: integer('last_battery_level'),
    lastBatteryCharging: boolean('last_battery_charging'),
    lastLocationAgeSec: integer('last_location_age_sec'),
    healthStatus: varchar('health_status', { length: 24 }).default('OK').notNull(),
    lastHealthAlertState: varchar('last_health_alert_state', { length: 24 }),
    lastHealthAlertAt: timestamp('last_health_alert_at', { withTimezone: true }),
    currentStopOrder: integer('current_stop_order'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_trips_schedule_date').on(table.scheduleId, table.serviceDate),
    index('idx_trips_college_date_status').on(table.collegeId, table.serviceDate, table.status),
    index('idx_trips_actual_bus_status').on(table.actualBusId, table.status),
  ]
);

export const tripLocationPings = pgTable(
  'trip_location_pings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    recordedByUserId: uuid('recorded_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    source: gpsSourceEnum('source').default('DRIVER_GPS').notNull(),
    latitude: decimal('latitude', { precision: 9, scale: 6 }).notNull(),
    longitude: decimal('longitude', { precision: 9, scale: 6 }).notNull(),
    accuracyM: integer('accuracy_m'),
    speedMps: decimal('speed_mps', { precision: 6, scale: 2 }),
    headingDeg: integer('heading_deg'),
    batteryLevel: integer('battery_level'),
    batteryCharging: boolean('battery_charging'),
    capturedAt: timestamp('captured_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_trip_location_pings_trip_captured').on(table.tripId, table.capturedAt)]
);

export const studentAbsences = pgTable(
  'student_absences',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => studentProfiles.id, { onDelete: 'cascade' }),
    serviceDate: date('service_date').notNull(),
    scope: absenceScopeEnum('scope').default('BOTH').notNull(),
    tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
    reportedByUserId: uuid('reported_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reason: varchar('reason', { length: 200 }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_absences_college_date').on(table.collegeId, table.serviceDate, table.revokedAt)]
);

export const boardingRecords = pgTable(
  'boarding_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => studentProfiles.id, { onDelete: 'cascade' }),
    busId: uuid('bus_id')
      .notNull()
      .references(() => buses.id, { onDelete: 'restrict' }),
    stopId: uuid('stop_id').references(() => stops.id, { onDelete: 'set null' }),
    method: boardingMethodEnum('method').notNull(),
    scannedPublicCode: varchar('scanned_public_code', { length: 16 }),
    scannedQrVersion: integer('scanned_qr_version'),
    status: boardingStatusEnum('status').notNull(),
    rejectionReason: varchar('rejection_reason', { length: 64 }),
    studentLat: decimal('student_lat', { precision: 9, scale: 6 }),
    studentLng: decimal('student_lng', { precision: 9, scale: 6 }),
    busLat: decimal('bus_lat', { precision: 9, scale: 6 }),
    busLng: decimal('bus_lng', { precision: 9, scale: 6 }),
    distanceToBusM: integer('distance_to_bus_m'),
    proximityVerified: boolean('proximity_verified').default(false).notNull(),
    isBoardedLate: boolean('is_boarded_late').default(false).notNull(),
    expectedWindowEndAt: timestamp('expected_window_end_at', { withTimezone: true }),
    auditNotes: text('audit_notes'),
    recordedByUserId: uuid('recorded_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    boardedAt: timestamp('boarded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_boarding_trip_status').on(table.tripId, table.status, table.boardedAt),
    index('idx_boarding_student').on(table.studentId, table.boardedAt),
  ]
);

export const incidents = pgTable(
  'incidents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
    busId: uuid('bus_id').references(() => buses.id, { onDelete: 'set null' }),
    reportedByUserId: uuid('reported_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    type: incidentTypeEnum('type').notNull(),
    severity: incidentSeverityEnum('severity').default('HIGH').notNull(),
    status: incidentStatusEnum('status').default('OPEN').notNull(),
    description: text('description').notNull(),
    latitude: decimal('latitude', { precision: 9, scale: 6 }),
    longitude: decimal('longitude', { precision: 9, scale: 6 }),
    acknowledgedByUserId: uuid('acknowledged_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    resolvedByUserId: uuid('resolved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolutionNotes: text('resolution_notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_incidents_college_status').on(table.collegeId, table.status, table.severity)]
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    recipientUserId: uuid('recipient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tripId: uuid('trip_id').references(() => trips.id, { onDelete: 'set null' }),
    routeId: uuid('route_id').references(() => routes.id, { onDelete: 'set null' }),
    stopId: uuid('stop_id').references(() => stops.id, { onDelete: 'set null' }),
    incidentId: uuid('incident_id').references(() => incidents.id, { onDelete: 'set null' }),
    type: notificationTypeEnum('type').notNull(),
    eventType: varchar('event_type', { length: 48 }),
    channel: notificationChannelEnum('channel').default('PUSH_FCM').notNull(),
    title: varchar('title', { length: 140 }).notNull(),
    body: varchar('body', { length: 500 }).notNull(),
    dataPayload: jsonb('data_payload'),
    dedupeKey: varchar('dedupe_key', { length: 160 }),
    fcmMessageId: varchar('fcm_message_id', { length: 200 }),
    deliveryStatus: deliveryStatusEnum('delivery_status').default('PENDING').notNull(),
    suppressedReason: varchar('suppressed_reason', { length: 64 }),
    errorMessage: varchar('error_message', { length: 255 }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_notifications_recipient').on(table.recipientUserId, table.readAt, table.createdAt),
    index('idx_notifications_rate_limit').on(table.recipientUserId, table.eventType, table.createdAt),
  ]
);

export const documentExpiries = pgTable(
  'document_expiries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    busId: uuid('bus_id').references(() => buses.id, { onDelete: 'cascade' }),
    driverId: uuid('driver_id').references(() => driverProfiles.id, { onDelete: 'cascade' }),
    documentType: documentTypeEnum('document_type').notNull(),
    documentNumber: varchar('document_number', { length: 80 }),
    issuedDate: date('issued_date'),
    expiryDate: date('expiry_date').notNull(),
    alertBeforeDays: integer('alert_before_days').default(30).notNull(),
    status: documentStatusEnum('status').default('VALID').notNull(),
    documentUrl: text('document_url'),
    lastAlertSentAt: timestamp('last_alert_sent_at', { withTimezone: true }),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_document_expiries_college').on(table.collegeId, table.expiryDate, table.status)]
);

export const csvImportLogs = pgTable(
  'csv_import_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    uploadedByUserId: uuid('uploaded_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    importType: csvImportTypeEnum('import_type').notNull(),
    fileName: varchar('file_name', { length: 180 }).notNull(),
    totalRows: integer('total_rows').notNull(),
    createdCount: integer('created_count').notNull(),
    updatedCount: integer('updated_count').notNull(),
    errorCount: integer('error_count').notNull(),
    errorsJson: jsonb('errors_json'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_csv_import_logs_college').on(table.collegeId, table.createdAt)]
);

export const calendarOverrides = pgTable(
  'calendar_overrides',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    collegeId: uuid('college_id')
      .notNull()
      .references(() => colleges.id, { onDelete: 'cascade' }),
    serviceDate: date('service_date').notNull(),
    overrideType: calendarOverrideTypeEnum('override_type').notNull(),
    title: varchar('title', { length: 140 }).notNull(),
    routeId: uuid('route_id').references(() => routes.id, { onDelete: 'cascade' }),
    scheduleId: uuid('schedule_id').references(() => schedules.id, { onDelete: 'cascade' }),
    overrideDepartureTimeIst: varchar('override_departure_time_ist', { length: 5 }),
    substituteBusId: uuid('substitute_bus_id').references(() => buses.id, { onDelete: 'set null' }),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_calendar_overrides_college_date').on(table.collegeId, table.serviceDate)]
);

// ---------------------------------------------------------------------------
// Drizzle Relations
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many, one }) => ({
  userRoles: many(userRoles),
  studentProfile: one(studentProfiles, {
    fields: [users.id],
    references: [studentProfiles.userId],
  }),
  driverProfile: one(driverProfiles, {
    fields: [users.id],
    references: [driverProfiles.userId],
  }),
  parentLinks: many(parentLinks),
}));

export const userRolesRelations = relations(userRoles, ({ one }) => ({
  user: one(users, { fields: [userRoles.userId], references: [users.id] }),
  role: one(roles, { fields: [userRoles.roleId], references: [roles.id] }),
  college: one(colleges, { fields: [userRoles.collegeId], references: [colleges.id] }),
}));

export const studentProfilesRelations = relations(studentProfiles, ({ one, many }) => ({
  user: one(users, { fields: [studentProfiles.userId], references: [users.id] }),
  college: one(colleges, { fields: [studentProfiles.collegeId], references: [colleges.id] }),
  assignedRoute: one(routes, { fields: [studentProfiles.assignedRouteId], references: [routes.id] }),
  assignedStop: one(stops, { fields: [studentProfiles.assignedStopId], references: [stops.id] }),
  parentLinks: many(parentLinks),
}));

export const parentLinksRelations = relations(parentLinks, ({ one }) => ({
  parentUser: one(users, { fields: [parentLinks.parentUserId], references: [users.id] }),
  student: one(studentProfiles, { fields: [parentLinks.studentId], references: [studentProfiles.id] }),
}));

export const driverProfilesRelations = relations(driverProfiles, ({ one }) => ({
  user: one(users, { fields: [driverProfiles.userId], references: [users.id] }),
  college: one(colleges, { fields: [driverProfiles.collegeId], references: [colleges.id] }),
}));

export const routesRelations = relations(routes, ({ one, many }) => ({
  college: one(colleges, { fields: [routes.collegeId], references: [colleges.id] }),
  routeStops: many(routeStops),
}));

export const routeStopsRelations = relations(routeStops, ({ one }) => ({
  route: one(routes, { fields: [routeStops.routeId], references: [routes.id] }),
  stop: one(stops, { fields: [routeStops.stopId], references: [stops.id] }),
}));
