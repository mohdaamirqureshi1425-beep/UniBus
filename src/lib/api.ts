export interface UserRoleInfo {
  roleCode: 'ADMIN' | 'DRIVER' | 'STUDENT' | 'PARENT';
  collegeId: string;
  collegeCode: string;
  collegeName: string;
}

export interface CollegeSummary {
  id: string;
  code: string;
  name: string;
  timezone: string;
}

export interface StudentProfileSummary {
  id: string;
  collegeId: string;
  rollNumber: string;
  department: string | null;
  academicYear: number | null;
  assignedRouteId: string | null;
  assignedStopId: string | null;
  passStatus: 'ACTIVE' | 'SUSPENDED' | 'EXPIRED';
  passValidUntil: string | null;
  feesPaid: boolean;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewNotes: string | null;
  routeCode: string | null;
  routeName: string | null;
  stopCode: string | null;
  stopName: string | null;
}

export interface DriverProfileSummary {
  id: string;
  collegeId: string;
  employeeCode: string;
  licenseNumber: string;
  licenseExpiryDate: string;
  badgeNumber: string | null;
  status: 'ACTIVE' | 'ON_LEAVE' | 'SUSPENDED';
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewNotes: string | null;
}

export interface ParentLinkSummary {
  id: string;
  relationship: 'MOTHER' | 'FATHER' | 'GUARDIAN';
  verificationStatus: 'PENDING' | 'VERIFIED' | 'REVOKED';
  reviewNotes: string | null;
  studentId: string;
  studentRollNumber: string;
  studentName: string;
}

export interface SessionContext {
  user: {
    id: string;
    firebaseUid: string | null;
    phoneE164: string | null;
    email: string | null;
    fullName: string;
    role: 'ADMIN' | 'DRIVER' | 'STUDENT' | 'PARENT';
    status: 'PENDING' | 'APPROVED' | 'SUSPENDED';
    mustResetPassword: boolean;
    preferredLocale: 'en' | 'te' | 'hi';
  };
  roles: UserRoleInfo[];
  studentProfile: StudentProfileSummary | null;
  driverProfile: DriverProfileSummary | null;
  parentLinks: ParentLinkSummary[];
  colleges: CollegeSummary[];
  canClaimInitialAdmin: boolean;
}

export interface CollegeCatalog {
  college: CollegeSummary;
  routes: Array<{ id: string; code: string; name: string; direction: 'TO_CAMPUS' | 'FROM_CAMPUS' }>;
  stops: Array<{ id: string; code: string; name: string; landmark: string | null }>;
  routeStops: Array<{
    routeId: string;
    stopId: string;
    stopOrder: number;
    offsetMinutesFromStart: number;
  }>;
}

export interface AdminStudentRow {
  id: string;
  userId: string;
  fullName: string;
  phoneE164: string | null;
  email: string | null;
  rollNumber: string;
  department: string | null;
  academicYear: number | null;
  assignedRouteId: string | null;
  assignedStopId: string | null;
  routeCode: string | null;
  routeName: string | null;
  stopCode: string | null;
  stopName: string | null;
  passStatus: 'ACTIVE' | 'SUSPENDED' | 'EXPIRED';
  passValidUntil: string | null;
  feesPaid: boolean;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface AdminDriverRow {
  id: string;
  userId: string;
  fullName: string;
  phoneE164: string | null;
  email: string | null;
  employeeCode: string;
  licenseNumber: string;
  licenseExpiryDate: string;
  badgeNumber: string | null;
  status: 'ACTIVE' | 'ON_LEAVE' | 'SUSPENDED';
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface AdminParentLinkRow {
  id: string;
  parentUserId: string;
  studentId: string;
  relationship: 'MOTHER' | 'FATHER' | 'GUARDIAN';
  verificationStatus: 'PENDING' | 'VERIFIED' | 'REVOKED';
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
  parentName: string;
  parentPhone: string | null;
  parentEmail: string | null;
  studentRollNumber: string;
  studentName: string;
}

export interface CsvImportSummary {
  logId: string;
  importType: 'STUDENTS_ASSIGNMENTS' | 'ROUTE_STOPS';
  fileName: string;
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  errorCount: number;
  errors: Array<{ rowNumber: number; identifier: string; message: string }>;
}

export interface CsvImportLogRow {
  id: string;
  importType: 'STUDENTS_ASSIGNMENTS' | 'ROUTE_STOPS';
  fileName: string;
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  errorCount: number;
  errorsJson: Array<{ rowNumber: number; identifier: string; message: string }> | null;
  createdAt: string;
  uploadedByName: string;
}

export interface AdminDriverOption {
  id: string;
  employeeCode: string;
  licenseNumber: string;
  licenseExpiryDate: string;
  status: 'ACTIVE' | 'ON_LEAVE' | 'SUSPENDED';
  fullName: string;
  phoneE164: string | null;
}

export interface AdminStopRow {
  id: string;
  collegeId: string;
  code: string;
  name: string;
  landmark: string | null;
  latitude: string;
  longitude: string;
  geofenceRadiusM: number;
  isActive: boolean;
}

export interface AdminRouteStopItem {
  id: string;
  routeId: string;
  stopId: string;
  stopOrder: number;
  offsetMinutesFromStart: number;
  isPickupAllowed: boolean;
  isDropAllowed: boolean;
  stopCode: string;
  stopName: string;
  landmark: string | null;
}

export interface AdminRouteRow {
  id: string;
  collegeId: string;
  code: string;
  name: string;
  direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
  defaultBusId: string | null;
  defaultDriverId: string | null;
  boardingGraceMinutesOverride?: number | null;
  isActive: boolean;
  stops: AdminRouteStopItem[];
}

export interface AdminBusRow {
  id: string;
  collegeId: string;
  registrationNo: string;
  fleetNumber: string;
  publicCode: string;
  qrVersion: number;
  capacity: number;
  status: 'OPERATIONAL' | 'MAINTENANCE' | 'RETIRED';
  isActive: boolean;
}

export interface PrintableQrCard {
  busId: string;
  collegeCode: string;
  collegeName: string;
  fleetNumber: string;
  registrationNo: string;
  publicCode: string;
  shortCode: string;
  qrVersion: number;
  capacity: number;
  status: string;
  qrPayload: string;
  qrSvg: string;
}

export interface AdminScheduleRow {
  id: string;
  collegeId: string;
  routeId: string;
  busId: string;
  driverId: string;
  direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
  departureTimeIst: string;
  activeDays: number[];
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
  routeCode: string;
  routeName: string;
  busFleetNumber: string;
  busPublicCode: string;
  driverEmpCode: string;
  driverName: string;
}

export interface CalendarOverrideRow {
  id: string;
  collegeId: string;
  serviceDate: string;
  overrideType: 'HOLIDAY' | 'EXAM_SPECIAL' | 'MODIFIED_TIMING';
  title: string;
  routeId: string | null;
  scheduleId: string | null;
  overrideDepartureTimeIst: string | null;
  substituteBusId: string | null;
  notes: string | null;
  routeCode: string | null;
  routeName: string | null;
  substituteBusFleet: string | null;
}

export interface AdminTripRow {
  id: string;
  scheduleId: string | null;
  routeId: string;
  serviceDate: string;
  direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
  status: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  plannedBusId: string;
  actualBusId: string;
  substituteReason: string | null;
  plannedDriverId: string;
  actualDriverId: string;
  scheduledStartAt: string;
  routeCode: string;
  routeName: string;
  isSubstituteBus: boolean;
  plannedBus: { id: string; fleetNumber: string; registrationNo: string; publicCode: string } | null;
  actualBus: { id: string; fleetNumber: string; registrationNo: string; publicCode: string } | null;
  plannedDriver: AdminDriverOption | null;
  actualDriver: AdminDriverOption | null;
}

export type GpsFreshnessState = 'NO_SIGNAL' | 'LIVE' | 'STALE' | 'OFFLINE';

export interface GpsFreshnessAssessment {
  state: GpsFreshnessState;
  ageSeconds: number | null;
  isStale: boolean;
  staleThresholdSeconds: number;
  offlineThresholdSeconds: number;
  message: string;
}

export interface LiveStopPoint {
  stopOrder: number;
  stopId: string;
  stopCode: string;
  stopName: string;
  landmark: string | null;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
  offsetMinutesFromStart: number;
}

export type BusHealthStatus = 'OK' | 'GPS_WEAK' | 'GPS_STALE' | 'BATTERY_LOW';

export interface BusHealthAssessment {
  status: BusHealthStatus;
  label: string;
  severity: 'normal' | 'warning' | 'critical';
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  accuracyM: number | null;
  ageSeconds: number | null;
}

export interface TripTelemetrySnapshot {
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  lastGpsAt: string | null;
  batteryLevel?: number | null;
  batteryCharging?: boolean | null;
  locationAgeSec?: number | null;
  health?: BusHealthAssessment;
  currentStopOrder: number;
  gpsFreshness: GpsFreshnessAssessment;
}

export interface DriverAssignedTripRow {
  id: string;
  collegeId: string;
  routeId: string;
  routeCode: string;
  routeName: string;
  serviceDate: string;
  direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
  status: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  isSubstituteBus: boolean;
  substituteReason: string | null;
  bus: {
    id: string;
    fleetNumber: string;
    publicCode: string;
    registrationNo: string;
    capacity: number;
  };
  scheduledStartAt: string;
  startedAt: string | null;
  completedAt: string | null;
  telemetry: TripTelemetrySnapshot;
  stops: LiveStopPoint[];
}

export interface DriverTripsResponse {
  serviceDate: string;
  pingPolicy: {
    minIntervalSeconds: number;
    maxIntervalSeconds: number;
    recommendedIntervalSeconds: number;
  };
  trips: DriverAssignedTripRow[];
}

export interface LiveTripRow extends DriverAssignedTripRow {
  boardingReady: boolean;
  isFavoriteRoute?: boolean;
  driver: {
    name: string;
    employeeCode: string;
  };
  recentPings?: Array<{
    lat: number;
    lng: number;
    speedMps: number | null;
    headingDeg: number | null;
    capturedAt: string;
  }>;
}

export interface LiveTripsResponse {
  serviceDate: string;
  scope: string;
  trips: LiveTripRow[];
}

export interface StudentFusionConsentResponse {
  studentId: string;
  consent: boolean;
  consentUpdatedAt: string | null;
}

export interface BoardScanResponse {
  ok: boolean;
  boardingRecord: {
    id: string;
    tripId: string;
    studentId: string;
    busId: string;
    method: 'QR_SCAN' | 'SHORT_CODE' | 'DRIVER_MANUAL';
    status: 'BOARDED' | 'REJECTED' | 'ALIGHTED';
    scannedPublicCode: string | null;
    scannedQrVersion: number | null;
    distanceToBusM: number | null;
    proximityVerified: boolean;
    isBoardedLate?: boolean;
    boardedAt: string;
  };
  trip: {
    id: string;
    serviceDate: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    routeCode: string;
    routeName: string;
  };
  bus: {
    id: string;
    fleetNumber: string;
    publicCode: string;
    capacity: number;
  };
  proximity: {
    status: string;
    distanceToBusM: number | null;
    proximityVerified: boolean;
    softWarning: string | null;
  };
  capacity: {
    boardedCount: number;
    capacity: number;
    capacityWarning: boolean;
    enforceCapacityHardStop: boolean;
  };
  autoRevokedAbsence: boolean;
}

export interface DriverRosterItem {
  studentId: string;
  rollNumber: string;
  fullName: string;
  department: string | null;
  phoneE164: string | null;
  stopCode: string | null;
  stopName: string | null;
  isFallbackRider: boolean;
  rosterStatus: 'BOARDED' | 'ABSENT_TODAY' | 'EXPECTED';
  boarding: {
    id: string;
    method: 'QR_SCAN' | 'SHORT_CODE' | 'DRIVER_MANUAL';
    boardedAt: string;
    distanceToBusM: number | null;
    proximityVerified: boolean;
    auditNotes: string | null;
    recordedByName: string;
  } | null;
  absence: {
    id: string;
    scope: 'TO_CAMPUS' | 'FROM_CAMPUS' | 'BOTH';
    reason: string | null;
  } | null;
}

export interface DriverTripRosterResponse {
  trip: {
    id: string;
    serviceDate: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    status: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
    routeCode: string;
    routeName: string;
    busFleetNumber: string;
    busPublicCode: string;
  };
  summary: {
    expectedCount: number;
    absentCount: number;
    boardedCount: number;
    remainingExpectedCount: number;
    capacity: number;
    remainingSeats: number;
    isAtCapacity: boolean;
    enforceCapacityHardStop: boolean;
  };
  roster: DriverRosterItem[];
}

export type DriverIncidentType =
  | 'SOS'
  | 'BREAKDOWN'
  | 'ACCIDENT'
  | 'TRAFFIC_DELAY'
  | 'MEDICAL'
  | 'OTHER';

export interface DriverIncidentRow {
  id: string;
  type: DriverIncidentType;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  description: string;
  latitude: string | null;
  longitude: string | null;
  resolutionNotes: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AdvanceNextStopResponse {
  ok: boolean;
  tripId: string;
  currentStopOrder: number;
  currentStop: LiveStopPoint;
  nextStop: LiveStopPoint | null;
  totalStops: number;
  isFinalStop: boolean;
}

export interface TriggerDriverSosResponse {
  ok: boolean;
  incident: DriverIncidentRow;
  notifiedTotal: number;
  sentCount: number;
}

export interface StudentAbsenceRow {
  id: string;
  collegeId: string;
  studentId: string;
  serviceDate: string;
  scope: 'TO_CAMPUS' | 'FROM_CAMPUS' | 'BOTH';
  reason: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export type ParentFacingBoardingStatus =
  | 'BOARDED'
  | 'ALIGHTED'
  | 'ABSENT_TODAY'
  | 'NOT_BOARDED_YET'
  | 'TRIP_NOT_STARTED'
  | 'TRIP_COMPLETED_MISSED';

export interface StudentBoardingSnapshot {
  student: {
    id: string;
    rollNumber: string;
    fullName: string;
    passStatus: string;
    assignedRoute: {
      id: string;
      code: string;
      name: string;
      direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    } | null;
    assignedStop: {
      id: string;
      code: string;
      name: string;
    } | null;
  };
  boardingStatus: ParentFacingBoardingStatus;
  absentToday: boolean;
  activeAbsence: StudentAbsenceRow | null;
  latestBoarding: {
    id: string;
    tripId: string;
    method: 'QR_SCAN' | 'SHORT_CODE' | 'DRIVER_MANUAL';
    status: 'BOARDED' | 'REJECTED' | 'ALIGHTED';
    boardedAt: string;
    busFleetNumber: string;
    busPublicCode: string;
    stopName: string | null;
    distanceToBusM: number | null;
    proximityVerified: boolean;
    isBoardedLate?: boolean;
    auditNotes: string | null;
  } | null;
  trip: {
    id: string;
    status: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    routeCode: string;
    routeName: string;
    busFleetNumber: string;
    busPublicCode: string;
    isSubstituteBus: boolean;
    substituteReason: string | null;
    scheduledStartAt: string;
    startedAt: string | null;
    completedAt: string | null;
    gpsFreshness: GpsFreshnessAssessment;
  } | null;
}

export interface ParentLinkedStudentStatus extends StudentBoardingSnapshot {
  relationship: 'MOTHER' | 'FATHER' | 'GUARDIAN';
  unreadAlertCount?: number;
  hasActiveAlert?: boolean;
  latestAlertTitle?: string | null;
}

export interface CollegeBoardingPolicy {
  id: string;
  code: string;
  name: string;
  defaultProximityRadiusM: number;
  requireBoardingProximity: boolean;
  enforceCapacityHardStop: boolean;
  defaultBoardingGraceMinutes: number;
}

export type NotificationEventType =
  | 'leaving-in-5'
  | 'delay'
  | 'boarded'
  | 'not-boarded'
  | 'boarded-late'
  | 'reached'
  | 'broadcast'
  | 'trip-not-started'
  | 'stop-arrival-alarm'
  | 'document-expiry'
  | 'bus-health-alert';

export type NotificationPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'CRITICAL';

export interface NotificationPreferences {
  pushEnabled: boolean;
  hasFcmToken: boolean;
  quietHoursEnabled: boolean;
  quietHoursStartIst: string;
  quietHoursEndIst: string;
}

export interface NotificationInboxItem {
  id: string;
  tripId: string | null;
  routeId: string | null;
  stopId: string | null;
  type: string;
  eventType: string | null;
  channel: string;
  title: string;
  body: string;
  dataPayload: Record<string, unknown> | null;
  deliveryStatus: string;
  suppressedReason: string | null;
  errorMessage: string | null;
  sentAt: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationsInboxResponse {
  preferences: NotificationPreferences;
  unreadCount: number;
  notifications: NotificationInboxItem[];
}

export interface DispatchNotificationResponse {
  ok: boolean;
  event: NotificationEventType;
  title: string;
  body: string;
  total: number;
  sentCount: number;
  suppressedCount: number;
  rateLimitedCount: number;
  failedCount: number;
}

export interface RiderPreferences {
  favoriteRouteId: string | null;
  favoriteRouteCode: string | null;
  favoriteRouteName: string | null;
  favoriteRouteDirection: 'TO_CAMPUS' | 'FROM_CAMPUS' | null;
  stopAlarmEnabled: boolean;
  stopAlarmLeadMinutes: number;
}

export interface RiderRouteOption {
  id: string;
  collegeId: string;
  code: string;
  name: string;
  direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
}

export interface RiderPreferencesResponse {
  preferences: RiderPreferences;
  availableRoutes: RiderRouteOption[];
}

export interface ParentBoardingHistoryEntry {
  id: string;
  studentId: string;
  studentName: string;
  studentRollNumber: string;
  tripId: string;
  serviceDate: string;
  direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
  routeCode: string;
  routeName: string;
  busFleetNumber: string;
  busPublicCode: string;
  stopName: string | null;
  method: 'QR_SCAN' | 'SHORT_CODE' | 'DRIVER_MANUAL';
  status: 'BOARDED' | 'REJECTED' | 'ALIGHTED';
  distanceToBusM: number | null;
  proximityVerified: boolean;
  isBoardedLate?: boolean;
  auditNotes: string | null;
  boardedAt: string;
}

export interface ParentAbsenceHistoryEntry {
  id: string;
  studentId: string;
  studentName: string;
  studentRollNumber: string;
  serviceDate: string;
  scope: 'TO_CAMPUS' | 'FROM_CAMPUS' | 'BOTH';
  reason: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface ParentBoardingHistoryResponse {
  days: number;
  sinceDate: string;
  students: Array<{
    relationship: 'MOTHER' | 'FATHER' | 'GUARDIAN';
    id: string;
    rollNumber: string;
    fullName: string;
  }>;
  history: ParentBoardingHistoryEntry[];
  absences: ParentAbsenceHistoryEntry[];
}

export interface AdminFleetTripItem {
  id: string;
  collegeId: string;
  routeId: string;
  routeCode: string;
  routeName: string;
  serviceDate: string;
  direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
  status: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  isSubstituteBus: boolean;
  substituteReason: string | null;
  bus: {
    id: string;
    fleetNumber: string;
    publicCode: string;
    registrationNo: string;
    capacity: number;
  };
  driver: {
    name: string;
    employeeCode: string;
    phoneE164: string | null;
  };
  scheduledStartAt: string;
  startedAt: string | null;
  completedAt: string | null;
  boardedCount: number;
  openIncidents: number;
  currentStopName: string | null;
  telemetry: TripTelemetrySnapshot;
  stops: LiveStopPoint[];
}

export interface AdminFleetOverviewResponse {
  serviceDate: string;
  college: {
    id: string;
    code: string;
    name: string;
    campusLat: number;
    campusLng: number;
  };
  summary: {
    totalTrips: number;
    activeTrips: number;
    scheduledTrips: number;
    completedTrips: number;
    cancelledTrips: number;
    liveGpsCount: number;
    staleOrOfflineCount: number;
    openIncidentsCount: number;
    healthAlertCount?: number;
  };
  trips: AdminFleetTripItem[];
}

export interface AdminBroadcastHistoryItem {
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

export interface AdminIncidentRow {
  id: string;
  tripId: string | null;
  busId: string | null;
  type: 'SOS' | 'BREAKDOWN' | 'ACCIDENT' | 'TRAFFIC_DELAY' | 'MEDICAL' | 'DISCIPLINE' | 'OTHER';
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'FALSE_ALARM';
  description: string;
  latitude: number | null;
  longitude: number | null;
  routeCode: string | null;
  routeName: string | null;
  serviceDate: string | null;
  direction: 'TO_CAMPUS' | 'FROM_CAMPUS' | null;
  busFleetNumber: string | null;
  busPublicCode: string | null;
  busRegistrationNo: string | null;
  reportedBy: {
    id: string;
    fullName: string;
    phoneE164: string | null;
    role: string;
  };
  acknowledgedByName: string | null;
  acknowledgedAt: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  resolutionNotes: string | null;
  createdAt: string;
}

export interface AdminIncidentsResponse {
  summary: {
    openCount: number;
    acknowledgedCount: number;
    resolvedCount: number;
    criticalOpenCount: number;
  };
  incidents: AdminIncidentRow[];
}

export type AdminDocumentType =
  | 'FITNESS_CERTIFICATE'
  | 'INSURANCE'
  | 'PUC'
  | 'PERMIT'
  | 'ROAD_TAX'
  | 'DRIVER_LICENSE'
  | 'DRIVER_BADGE';

export interface AdminDocumentExpiryRow {
  id: string;
  busId: string | null;
  driverId: string | null;
  targetKind: 'BUS' | 'DRIVER';
  targetLabel: string;
  documentType: AdminDocumentType;
  documentNumber: string | null;
  issuedDate: string | null;
  expiryDate: string;
  alertBeforeDays: number;
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';
  daysRemaining: number;
  documentUrl: string | null;
  lastAlertSentAt: string | null;
  createdAt: string;
}

export interface AdminDocumentsResponse {
  todayIst: string;
  summary: {
    total: number;
    expiredCount: number;
    expiringSoonCount: number;
    validCount: number;
  };
  documents: AdminDocumentExpiryRow[];
  untrackedDriverLicenses: Array<{
    driverId: string;
    fullName: string;
    employeeCode: string;
    licenseNumber: string;
    expiryDate: string;
    status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';
    daysRemaining: number;
  }>;
  buses: Array<{
    id: string;
    fleetNumber: string;
    registrationNo: string;
    publicCode: string;
    status: string;
  }>;
  drivers: Array<{
    id: string;
    userId: string;
    employeeCode: string;
    licenseNumber: string;
    licenseExpiryDate: string;
    fullName: string;
    phoneE164: string | null;
  }>;
}

export interface AdminReportsResponse {
  filters: {
    fromDate: string;
    toDate: string;
    routeId: string | null;
    routes: Array<{
      id: string;
      code: string;
      name: string;
      direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    }>;
  };
  analytics: {
    onTime: {
      totalEvaluatedTrips: number;
      onTimeTrips: number;
      delayedTrips: number;
      onTimeRatePct: number;
      avgDelayMinutes: number;
      byRoute: Array<{
        routeCode: string;
        routeName: string;
        evaluatedTrips: number;
        onTimeTrips: number;
        delayedTrips: number;
        onTimeRatePct: number;
        avgDelayMinutes: number;
      }>;
    };
    occupancy: {
      avgOccupancyPct: number;
      totalBoarded: number;
      totalCapacitySeats: number;
      peakRouteCode: string | null;
      byRoute: Array<{
        routeId: string;
        routeCode: string;
        routeName: string;
        tripCount: number;
        boardedTotal: number;
        capacityTotal: number;
        occupancyPct: number;
        overCapacityTrips: number;
      }>;
    };
    delayHotspots: {
      routes: Array<{
        routeId: string;
        routeCode: string;
        routeName: string;
        delayedTrips: number;
        incidentCount: number;
        delayAlertCount: number;
        avgDelayMinutes: number;
        hotspotScore: number;
      }>;
      stops: Array<{
        stopId: string;
        stopCode: string;
        stopName: string;
        routeCode: string | null;
        delayAlerts: number;
        lastIncidentAt: string;
      }>;
    };
  };
  reports: {
    attendance: Array<{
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
    }>;
    delays: Array<{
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
    }>;
    noShows: Array<{
      tripId: string;
      serviceDate: string;
      routeCode: string;
      routeName: string;
      direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
      rollNumber: string;
      studentName: string;
      phoneE164: string | null;
      stopName: string | null;
    }>;
  };
}

export interface TripTrackPoint {
  id: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  recorded_at: string;
  capturedAt: string;
}

export interface TripTrackBoarding {
  id: string;
  studentId: string;
  studentName: string;
  rollNumber: string;
  stopId: string | null;
  stopName: string | null;
  method: 'QR_SCAN' | 'SHORT_CODE' | 'DRIVER_MANUAL';
  isBoardedLate: boolean;
  lat: number | null;
  lng: number | null;
  boardedAt: string;
}

export interface TripTrackResponse {
  trip: {
    id: string;
    serviceDate: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    status: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
    routeId: string;
    routeCode: string;
    routeName: string;
    busFleetNumber: string;
    busPublicCode: string;
    driverName: string;
    scheduledStartAt: string;
    startedAt: string | null;
    completedAt: string | null;
  };
  stops: LiveStopPoint[];
  points: TripTrackPoint[];
  boardings: TripTrackBoarding[];
}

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

export interface AttendanceRouteDaySummary {
  date: string;
  routeCode: string;
  routeName: string;
  busNumber: string;
  expected: number;
  boarded: number;
  late: number;
  missed: number;
}

export interface AdminAttendanceExportResponse {
  filters: {
    fromDate: string;
    toDate: string;
    routeId: string | null;
  };
  rows: AttendanceExportRow[];
  summaryByRouteDay: AttendanceRouteDaySummary[];
}

export class ApiClient {
  private tokenGetter: () => Promise<string | null>;

  constructor(tokenGetter: () => Promise<string | null>) {
    this.tokenGetter = tokenGetter;
  }

  private async request<T>(url: string, options: RequestInit = {}, attachBearer = true): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...((options.headers as Record<string, string>) || {}),
    };

    if (attachBearer) {
      const token = await this.tokenGetter();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }

    const res = await fetch(url, {
      ...options,
      credentials: 'include',
      headers,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${res.status})`);
    }
    return data as T;
  }

  createSession(payload: {
    idToken: string;
    signupRole?: 'STUDENT' | 'DRIVER' | 'PARENT';
    fullName?: string;
  }) {
    return this.request<SessionContext>(
      '/api/auth/session',
      { method: 'POST', body: JSON.stringify(payload) },
      false
    );
  }

  logout() {
    return this.request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, false);
  }

  registerStudent(payload: {
    name: string;
    enrolmentNo: string;
    program: string;
    year: number;
    email: string;
    collegeId?: string;
  }) {
    return this.request<{ ok: boolean; enrolmentNo: string; email: string; message: string }>(
      '/api/auth/register-student',
      { method: 'POST', body: JSON.stringify(payload) },
      false
    );
  }

  loginWithPassword(payload: { loginId: string; password: string }) {
    return this.request<SessionContext>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify(payload) },
      false
    );
  }

  changePassword(payload: { currentPassword?: string; newPassword: string }) {
    return this.request<SessionContext>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  requestPasswordReset(payload: { loginId: string }) {
    return this.request<{
      ok: boolean;
      maskedEmail: string;
      emailDelivery: { sent: boolean; mode: 'brevo' | 'resend' | 'smtp' | 'dev_preview'; to: string; error?: string };
      devPreviewCode?: string;
    }>('/api/auth/forgot-password/request', { method: 'POST', body: JSON.stringify(payload) }, false);
  }

  resetPasswordWithCode(payload: { loginId: string; code: string; newPassword: string }) {
    return this.request<{ ok: boolean; message: string }>(
      '/api/auth/forgot-password/reset',
      { method: 'POST', body: JSON.stringify(payload) },
      false
    );
  }

  getMe() {
    return this.request<SessionContext>('/api/auth/me');
  }

  claimInitialAdmin(collegeId?: string) {
    return this.request<SessionContext>('/api/auth/claim-initial-admin', {
      method: 'POST',
      body: JSON.stringify({ collegeId }),
    });
  }

  getCollegeCatalog(collegeId: string) {
    return this.request<CollegeCatalog>(`/api/colleges/${encodeURIComponent(collegeId)}/catalog`);
  }

  applyStudent(payload: {
    collegeId: string;
    fullName: string;
    rollNumber: string;
    department?: string;
    academicYear?: number;
    assignedRouteId?: string | null;
    assignedStopId?: string | null;
  }) {
    return this.request<SessionContext>('/api/onboarding/student', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  applyDriver(payload: {
    collegeId: string;
    fullName: string;
    employeeCode: string;
    licenseNumber: string;
    licenseExpiryDate: string;
    badgeNumber?: string;
  }) {
    return this.request<SessionContext>('/api/onboarding/driver', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  applyParent(payload: {
    collegeId: string;
    fullName: string;
    studentRollNumber?: string;
    studentPhone?: string;
    relationship: 'MOTHER' | 'FATHER' | 'GUARDIAN';
  }) {
    return this.request<SessionContext>('/api/onboarding/parent', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  listApprovals(collegeId: string, status: 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED') {
    const qs = new URLSearchParams({ collegeId, status });
    return this.request<{
      students: AdminStudentRow[];
      drivers: AdminDriverRow[];
      parentLinks: AdminParentLinkRow[];
    }>(`/api/admin/approvals?${qs.toString()}`);
  }

  reviewStudent(
    studentId: string,
    payload: {
      collegeId: string;
      decision: 'APPROVE' | 'REJECT';
      feesPaid?: boolean;
      assignedRouteId?: string | null;
      assignedStopId?: string | null;
      passValidUntil?: string | null;
      reviewNotes?: string;
    }
  ) {
    return this.request<{
      ok: boolean;
      id?: string;
      approvalStatus?: string;
      enrolmentNo?: string;
      emailDelivery?: { sent: boolean; mode: 'brevo' | 'resend' | 'smtp' | 'dev_preview'; to: string; error?: string } | null;
      devTemporaryPassword?: string;
    }>(`/api/admin/approvals/students/${encodeURIComponent(studentId)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  reviewDriver(
    driverId: string,
    payload: {
      collegeId: string;
      decision: 'APPROVE' | 'REJECT';
      reviewNotes?: string;
    }
  ) {
    return this.request<{ ok: boolean }>(`/api/admin/approvals/drivers/${encodeURIComponent(driverId)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  deleteStudent(studentId: string, collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ ok: boolean; id: string; rollNumber: string; fullName: string }>(
      `/api/admin/approvals/students/${encodeURIComponent(studentId)}?${qs.toString()}`,
      { method: 'DELETE' }
    );
  }

  deleteDriver(driverId: string, collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ ok: boolean; id: string; employeeCode: string; fullName: string }>(
      `/api/admin/approvals/drivers/${encodeURIComponent(driverId)}?${qs.toString()}`,
      { method: 'DELETE' }
    );
  }

  reviewParentLink(
    linkId: string,
    payload: {
      collegeId: string;
      decision: 'VERIFY' | 'REVOKE';
      reviewNotes?: string;
    }
  ) {
    return this.request<{ ok: boolean }>(`/api/admin/approvals/parent-links/${encodeURIComponent(linkId)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  importRouteStopsCsv(payload: { collegeId: string; fileName: string; csvText: string }) {
    return this.request<CsvImportSummary>('/api/admin/import/route-stops', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  importStudentsCsv(payload: { collegeId: string; fileName: string; csvText: string }) {
    return this.request<CsvImportSummary>('/api/admin/import/students', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  listImportLogs(collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ logs: CsvImportLogRow[] }>(`/api/admin/import/logs?${qs.toString()}`);
  }

  listAdminDrivers(collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ drivers: AdminDriverOption[] }>(`/api/admin/drivers?${qs.toString()}`);
  }

  listStops(collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ stops: AdminStopRow[] }>(`/api/admin/stops?${qs.toString()}`);
  }

  createStop(payload: {
    collegeId: string;
    code: string;
    name: string;
    landmark?: string | null;
    latitude: number;
    longitude: number;
    geofenceRadiusM?: number;
  }) {
    return this.request<{ stop: AdminStopRow }>('/api/admin/stops', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateStop(
    stopId: string,
    payload: {
      collegeId: string;
      code?: string;
      name?: string;
      landmark?: string | null;
      latitude?: number;
      longitude?: number;
      geofenceRadiusM?: number;
      isActive?: boolean;
    }
  ) {
    return this.request<{ stop: AdminStopRow }>(`/api/admin/stops/${encodeURIComponent(stopId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  deleteStop(collegeId: string, stopId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ ok: boolean }>(`/api/admin/stops/${encodeURIComponent(stopId)}?${qs.toString()}`, {
      method: 'DELETE',
    });
  }

  listRoutes(collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ routes: AdminRouteRow[] }>(`/api/admin/routes?${qs.toString()}`);
  }

  createRoute(payload: {
    collegeId: string;
    code: string;
    name: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    defaultBusId?: string | null;
    defaultDriverId?: string | null;
    boardingGraceMinutesOverride?: number | null;
  }) {
    return this.request<{ route: AdminRouteRow }>('/api/admin/routes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateRoute(
    routeId: string,
    payload: {
      collegeId: string;
      code?: string;
      name?: string;
      direction?: 'TO_CAMPUS' | 'FROM_CAMPUS';
      defaultBusId?: string | null;
      defaultDriverId?: string | null;
      boardingGraceMinutesOverride?: number | null;
      isActive?: boolean;
    }
  ) {
    return this.request<{ route: AdminRouteRow }>(`/api/admin/routes/${encodeURIComponent(routeId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  deleteRoute(collegeId: string, routeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ ok: boolean }>(`/api/admin/routes/${encodeURIComponent(routeId)}?${qs.toString()}`, {
      method: 'DELETE',
    });
  }

  setRouteStopsSequence(
    routeId: string,
    payload: {
      collegeId: string;
      stops: Array<{
        stopId: string;
        offsetMinutesFromStart: number;
        isPickupAllowed: boolean;
        isDropAllowed: boolean;
      }>;
    }
  ) {
    return this.request<{ ok: boolean }>(`/api/admin/routes/${encodeURIComponent(routeId)}/stops`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  listBuses(collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ buses: AdminBusRow[] }>(`/api/admin/buses?${qs.toString()}`);
  }

  createBus(payload: {
    collegeId: string;
    registrationNo: string;
    fleetNumber: string;
    publicCode: string;
    capacity: number;
    status?: 'OPERATIONAL' | 'MAINTENANCE' | 'RETIRED';
  }) {
    return this.request<{ bus: AdminBusRow }>('/api/admin/buses', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateBus(
    busId: string,
    payload: {
      collegeId: string;
      registrationNo?: string;
      fleetNumber?: string;
      publicCode?: string;
      capacity?: number;
      status?: 'OPERATIONAL' | 'MAINTENANCE' | 'RETIRED';
      isActive?: boolean;
    }
  ) {
    return this.request<{ bus: AdminBusRow }>(`/api/admin/buses/${encodeURIComponent(busId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  deleteBus(collegeId: string, busId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ ok: boolean }>(`/api/admin/buses/${encodeURIComponent(busId)}?${qs.toString()}`, {
      method: 'DELETE',
    });
  }

  regenerateBusQr(collegeId: string, busId: string) {
    return this.request<{ bus: AdminBusRow }>(
      `/api/admin/buses/${encodeURIComponent(busId)}/regenerate-qr`,
      {
        method: 'POST',
        body: JSON.stringify({ collegeId }),
      }
    );
  }

  getPrintableQrSheet(collegeId: string, busId?: string) {
    const qs = new URLSearchParams({ collegeId, ...(busId ? { busId } : {}) });
    return this.request<{
      generatedAtIst: string;
      college: { id: string; code: string; name: string };
      cards: PrintableQrCard[];
    }>(`/api/admin/buses/qr-sheet?${qs.toString()}`);
  }

  listSchedules(collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ schedules: AdminScheduleRow[] }>(`/api/admin/schedules?${qs.toString()}`);
  }

  createSchedule(payload: {
    collegeId: string;
    routeId: string;
    busId: string;
    driverId: string;
    direction: 'TO_CAMPUS' | 'FROM_CAMPUS';
    departureTimeIst: string;
    activeDays: number[];
    effectiveFrom: string;
    effectiveTo?: string | null;
  }) {
    return this.request<{ schedule: AdminScheduleRow }>('/api/admin/schedules', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateSchedule(
    scheduleId: string,
    payload: {
      collegeId: string;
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
    return this.request<{ schedule: AdminScheduleRow }>(
      `/api/admin/schedules/${encodeURIComponent(scheduleId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  }

  deleteSchedule(collegeId: string, scheduleId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ ok: boolean }>(
      `/api/admin/schedules/${encodeURIComponent(scheduleId)}?${qs.toString()}`,
      { method: 'DELETE' }
    );
  }

  listOverrides(collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ overrides: CalendarOverrideRow[] }>(`/api/admin/overrides?${qs.toString()}`);
  }

  createOverride(payload: {
    collegeId: string;
    serviceDate: string;
    overrideType: 'HOLIDAY' | 'EXAM_SPECIAL' | 'MODIFIED_TIMING';
    title: string;
    routeId?: string | null;
    scheduleId?: string | null;
    overrideDepartureTimeIst?: string | null;
    substituteBusId?: string | null;
    notes?: string | null;
  }) {
    return this.request<{ override: CalendarOverrideRow }>('/api/admin/overrides', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  deleteOverride(collegeId: string, overrideId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ ok: boolean }>(
      `/api/admin/overrides/${encodeURIComponent(overrideId)}?${qs.toString()}`,
      { method: 'DELETE' }
    );
  }

  listTripsForDate(collegeId: string, serviceDate: string) {
    const qs = new URLSearchParams({ collegeId, serviceDate });
    return this.request<{
      serviceDate: string;
      overrides: CalendarOverrideRow[];
      trips: AdminTripRow[];
    }>(`/api/admin/trips?${qs.toString()}`);
  }

  generateTripsForDate(collegeId: string, serviceDate: string) {
    return this.request<{
      serviceDate: string;
      generatedCount: number;
      skippedReason: string | null;
    }>('/api/admin/trips/generate', {
      method: 'POST',
      body: JSON.stringify({ collegeId, serviceDate }),
    });
  }

  assignSubstituteBus(
    tripId: string,
    payload: {
      collegeId: string;
      actualBusId: string;
      substituteReason?: string;
      actualDriverId?: string;
    }
  ) {
    return this.request<{ trip: AdminTripRow }>(
      `/api/admin/trips/${encodeURIComponent(tripId)}/substitute-bus`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  listDriverTrips(serviceDate?: string) {
    const qs = serviceDate ? `?${new URLSearchParams({ serviceDate }).toString()}` : '';
    return this.request<DriverTripsResponse>(`/api/driver/trips${qs}`);
  }

  startDriverTrip(
    tripId: string,
    initialGps?: {
      lat: number;
      lng: number;
      accuracyM?: number | null;
      speedMps?: number | null;
      headingDeg?: number | null;
    }
  ) {
    return this.request<{
      ok: boolean;
      trip: unknown;
      gpsFreshness: GpsFreshnessAssessment;
    }>(`/api/driver/trips/${encodeURIComponent(tripId)}/start`, {
      method: 'POST',
      body: JSON.stringify(initialGps ? { initialGps } : {}),
    });
  }

  completeDriverTrip(tripId: string) {
    return this.request<{ ok: boolean; trip: unknown }>(
      `/api/driver/trips/${encodeURIComponent(tripId)}/complete`,
      { method: 'POST', body: JSON.stringify({}) }
    );
  }

  sendDriverLocationPing(
    tripId: string,
    payload: {
      lat: number;
      lng: number;
      accuracyM?: number | null;
      speedMps?: number | null;
      headingDeg?: number | null;
      batteryLevel?: number | null;
      batteryCharging?: boolean | null;
      locationAgeSec?: number | null;
      capturedAt?: string;
    }
  ) {
    return this.request<{
      ok: boolean;
      ignoredOutOfOrder: boolean;
      tripId: string;
      currentStopOrder: number;
      gpsFreshness: GpsFreshnessAssessment;
      health?: BusHealthAssessment;
      recommendedNextPingSeconds: number;
    }>(`/api/driver/trips/${encodeURIComponent(tripId)}/location`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  advanceDriverNextStop(
    tripId: string,
    payload?: {
      stopOrder?: number;
      notifyNextStopRiders?: boolean;
    }
  ) {
    return this.request<AdvanceNextStopResponse>(
      `/api/driver/trips/${encodeURIComponent(tripId)}/next-stop`,
      {
        method: 'POST',
        body: JSON.stringify(payload ?? {}),
      }
    );
  }

  listDriverTripIncidents(tripId: string) {
    return this.request<{ incidents: DriverIncidentRow[] }>(
      `/api/driver/trips/${encodeURIComponent(tripId)}/sos`
    );
  }

  triggerDriverSos(
    tripId: string,
    payload: {
      type?: DriverIncidentType;
      severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      description: string;
      lat?: number | null;
      lng?: number | null;
    }
  ) {
    return this.request<TriggerDriverSosResponse>(
      `/api/driver/trips/${encodeURIComponent(tripId)}/sos`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  resolveDriverIncident(incidentId: string, resolutionNotes?: string) {
    return this.request<{ ok: boolean; incident: DriverIncidentRow }>(
      `/api/driver/sos/${encodeURIComponent(incidentId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify(resolutionNotes ? { resolutionNotes } : {}),
      }
    );
  }

  precheckBusScan(payload: { busPublicCode: string; qrVersion?: number | null }) {
    return this.request<{
      ready: boolean;
      code: string;
      bus: { id: string; fleetNumber: string; publicCode: string; qrVersion: number };
      trip: {
        id: string;
        routeCode: string;
        routeName: string;
        status: string;
        gpsFreshness: GpsFreshnessAssessment;
      };
    }>('/api/boarding/scan-precheck', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  listLiveTrips(serviceDate?: string) {
    const qs = serviceDate ? `?${new URLSearchParams({ serviceDate }).toString()}` : '';
    return this.request<LiveTripsResponse>(`/api/live/trips${qs}`);
  }

  getLiveTripDetail(tripId: string, serviceDate?: string) {
    const qs = serviceDate ? `?${new URLSearchParams({ serviceDate }).toString()}` : '';
    return this.request<LiveTripsResponse>(`/api/live/trips/${encodeURIComponent(tripId)}${qs}`);
  }

  getTripTrack(tripId: string) {
    return this.request<TripTrackResponse>(`/api/trips/${encodeURIComponent(tripId)}/track`);
  }

  getStudentFusionConsent() {
    return this.request<StudentFusionConsentResponse>('/api/student/location-fusion/consent');
  }

  setStudentFusionConsent(consent: boolean) {
    return this.request<StudentFusionConsentResponse>('/api/student/location-fusion/consent', {
      method: 'PUT',
      body: JSON.stringify({ consent }),
    });
  }

  submitStudentFusionPing(payload: {
    tripId: string;
    lat: number;
    lng: number;
    accuracyM?: number | null;
    speedMps?: number | null;
    capturedAt?: string;
  }) {
    return this.request<{ ok: boolean; stubbed: boolean; fusionResult: unknown }>(
      '/api/student/location-fusion/ping',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  boardScan(payload: {
    codeOrPayload?: string;
    busPublicCode?: string;
    qrPayload?: string;
    qrVersion?: number | null;
    method?: 'QR_SCAN' | 'SHORT_CODE';
    studentLat?: number | null;
    studentLng?: number | null;
    enforceCapacityHardStop?: boolean;
  }) {
    return this.request<BoardScanResponse>('/api/board/scan', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  getDriverTripRoster(tripId: string) {
    return this.request<DriverTripRosterResponse>(
      `/api/driver/trips/${encodeURIComponent(tripId)}/roster`
    );
  }

  manualDriverMarkBoarded(
    tripId: string,
    payload: {
      studentId?: string;
      rollNumber?: string;
      auditNotes: string;
      enforceCapacityHardStop?: boolean;
    }
  ) {
    return this.request<{
      ok: boolean;
      boardingRecord: unknown;
      boardedCount: number;
      capacity: number;
      capacityWarning: boolean;
      autoRevokedAbsence: boolean;
    }>(`/api/driver/trips/${encodeURIComponent(tripId)}/manual-board`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  getAdminBoardingPolicy(collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ policy: CollegeBoardingPolicy }>(`/api/admin/boarding-policy?${qs.toString()}`);
  }

  updateAdminBoardingPolicy(payload: {
    collegeId: string;
    enforceCapacityHardStop?: boolean;
    requireBoardingProximity?: boolean;
    defaultProximityRadiusM?: number;
    defaultBoardingGraceMinutes?: number;
  }) {
    return this.request<{ policy: CollegeBoardingPolicy }>('/api/admin/boarding-policy', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  listStudentAbsences(options?: { studentId?: string; serviceDate?: string }) {
    const qs = new URLSearchParams();
    if (options?.studentId) qs.set('studentId', options.studentId);
    if (options?.serviceDate) qs.set('serviceDate', options.serviceDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<{ serviceDate: string; studentId: string; absences: StudentAbsenceRow[] }>(
      `/api/student/absences${suffix}`
    );
  }

  markStudentAbsentToday(payload: {
    studentId?: string;
    serviceDate?: string;
    scope?: 'TO_CAMPUS' | 'FROM_CAMPUS' | 'BOTH';
    reason?: string;
  }) {
    return this.request<{ ok: boolean; absence: StudentAbsenceRow }>('/api/student/absences', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  revokeStudentAbsence(absenceId: string) {
    return this.request<{ ok: boolean; absence: StudentAbsenceRow }>(
      `/api/student/absences/${encodeURIComponent(absenceId)}`,
      { method: 'DELETE' }
    );
  }

  getStudentBoardingStatus(serviceDate?: string) {
    const qs = serviceDate ? `?${new URLSearchParams({ serviceDate }).toString()}` : '';
    return this.request<{ serviceDate: string } & StudentBoardingSnapshot>(
      `/api/student/boarding-status${qs}`
    );
  }

  getParentBoardingStatus(serviceDate?: string) {
    const qs = serviceDate ? `?${new URLSearchParams({ serviceDate }).toString()}` : '';
    return this.request<{ serviceDate: string; students: ParentLinkedStudentStatus[] }>(
      `/api/parent/boarding-status${qs}`
    );
  }

  listNotifications() {
    return this.request<NotificationsInboxResponse>('/api/notifications');
  }

  registerFcmToken(fcmToken: string) {
    return this.request<{ ok: boolean; pushEnabled: boolean; hasFcmToken: boolean }>(
      '/api/notifications/token',
      {
        method: 'POST',
        body: JSON.stringify({ fcmToken }),
      }
    );
  }

  unregisterFcmToken() {
    return this.request<{ ok: boolean; hasFcmToken: boolean }>('/api/notifications/token', {
      method: 'DELETE',
    });
  }

  updateNotificationPreferences(payload: {
    pushEnabled?: boolean;
    quietHoursEnabled?: boolean;
    quietHoursStartIst?: string;
    quietHoursEndIst?: string;
  }) {
    return this.request<{ preferences: NotificationPreferences }>('/api/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  markNotificationRead(notificationId: string) {
    return this.request<{ ok: boolean }>(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  dispatchNotificationEvent(payload: {
    collegeId?: string;
    event: NotificationEventType;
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
  }) {
    return this.request<DispatchNotificationResponse>('/api/notifications/events', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  getRiderPreferences() {
    return this.request<RiderPreferencesResponse>('/api/rider/preferences');
  }

  updateRiderPreferences(payload: {
    favoriteRouteId?: string | null;
    stopAlarmEnabled?: boolean;
    stopAlarmLeadMinutes?: number;
  }) {
    return this.request<RiderPreferencesResponse>('/api/rider/preferences', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  getParentBoardingHistory(options?: { studentId?: string; days?: number }) {
    const qs = new URLSearchParams();
    if (options?.studentId) qs.set('studentId', options.studentId);
    if (options?.days !== undefined) qs.set('days', String(options.days));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<ParentBoardingHistoryResponse>(`/api/parent/boarding-history${suffix}`);
  }

  getAdminFleetOverview(collegeId: string, serviceDate?: string) {
    const qs = new URLSearchParams({ collegeId, ...(serviceDate ? { serviceDate } : {}) });
    return this.request<AdminFleetOverviewResponse>(`/api/admin/fleet-map?${qs.toString()}`);
  }

  listAdminBroadcastHistory(collegeId: string, limit = 30) {
    const qs = new URLSearchParams({ collegeId, limit: String(limit) });
    return this.request<{ history: AdminBroadcastHistoryItem[] }>(
      `/api/admin/broadcasts?${qs.toString()}`
    );
  }

  listAdminIncidents(
    collegeId: string,
    filters?: { status?: string; severity?: string }
  ) {
    const qs = new URLSearchParams({ collegeId });
    if (filters?.status) qs.set('status', filters.status);
    if (filters?.severity) qs.set('severity', filters.severity);
    return this.request<AdminIncidentsResponse>(`/api/admin/incidents?${qs.toString()}`);
  }

  acknowledgeAdminIncident(collegeId: string, incidentId: string) {
    return this.request<{ ok: boolean }>(
      `/api/admin/incidents/${encodeURIComponent(incidentId)}/acknowledge`,
      { method: 'POST', body: JSON.stringify({ collegeId }) }
    );
  }

  resolveAdminIncident(
    collegeId: string,
    incidentId: string,
    options?: { falseAlarm?: boolean; resolutionNotes?: string }
  ) {
    const actionSegment = options?.falseAlarm ? 'false-alarm' : 'resolve';
    return this.request<{ ok: boolean }>(
      `/api/admin/incidents/${encodeURIComponent(incidentId)}/${actionSegment}`,
      {
        method: 'POST',
        body: JSON.stringify({
          collegeId,
          ...(options?.resolutionNotes ? { resolutionNotes: options.resolutionNotes } : {}),
        }),
      }
    );
  }

  listAdminDocuments(collegeId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<AdminDocumentsResponse>(`/api/admin/documents?${qs.toString()}`);
  }

  createAdminDocument(payload: {
    collegeId: string;
    busId?: string | null;
    driverId?: string | null;
    documentType: AdminDocumentType;
    documentNumber?: string | null;
    issuedDate?: string | null;
    expiryDate: string;
    alertBeforeDays?: number;
    documentUrl?: string | null;
  }) {
    return this.request<{ ok: boolean }>('/api/admin/documents', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateAdminDocument(
    docId: string,
    payload: {
      collegeId: string;
      busId?: string | null;
      driverId?: string | null;
      documentType: AdminDocumentType;
      documentNumber?: string | null;
      issuedDate?: string | null;
      expiryDate: string;
      alertBeforeDays?: number;
      documentUrl?: string | null;
    }
  ) {
    return this.request<{ ok: boolean }>(`/api/admin/documents/${encodeURIComponent(docId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  deleteAdminDocument(collegeId: string, docId: string) {
    const qs = new URLSearchParams({ collegeId });
    return this.request<{ ok: boolean }>(
      `/api/admin/documents/${encodeURIComponent(docId)}?${qs.toString()}`,
      { method: 'DELETE' }
    );
  }

  remindDueAdminDocuments(collegeId: string) {
    return this.request<{
      ok: boolean;
      targetedDocs: number;
      totalNotifications: number;
      sentCount: number;
      suppressedCount: number;
      failedCount: number;
    }>('/api/admin/documents/remind-due', {
      method: 'POST',
      body: JSON.stringify({ collegeId }),
    });
  }

  remindSingleAdminDocument(collegeId: string, docId: string) {
    return this.request<{
      ok: boolean;
      targetedDocs: number;
      totalNotifications: number;
      sentCount: number;
      suppressedCount: number;
      failedCount: number;
    }>(`/api/admin/documents/${encodeURIComponent(docId)}/remind`, {
      method: 'POST',
      body: JSON.stringify({ collegeId }),
    });
  }

  getAdminReports(
    collegeId: string,
    filters?: { fromDate?: string; toDate?: string; routeId?: string }
  ) {
    const qs = new URLSearchParams({ collegeId });
    if (filters?.fromDate) qs.set('fromDate', filters.fromDate);
    if (filters?.toDate) qs.set('toDate', filters.toDate);
    if (filters?.routeId) qs.set('routeId', filters.routeId);
    return this.request<AdminReportsResponse>(`/api/admin/reports?${qs.toString()}`);
  }

  exportAdminAttendance(
    collegeId: string,
    filters?: { fromDate?: string; toDate?: string; routeId?: string }
  ) {
    const qs = new URLSearchParams({ collegeId });
    if (filters?.fromDate) qs.set('fromDate', filters.fromDate);
    if (filters?.toDate) qs.set('toDate', filters.toDate);
    if (filters?.routeId) qs.set('routeId', filters.routeId);
    return this.request<AdminAttendanceExportResponse>(`/api/admin/attendance/export?${qs.toString()}`);
  }
}
