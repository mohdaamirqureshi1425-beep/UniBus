import {
  AbsenceScope,
  BoardingMethod,
  BoardingRejectionReason,
  BoardingStatus,
  BusStatus,
  DeliveryStatus,
  DocumentStatus,
  DocumentType,
  DriverStatus,
  IncidentSeverity,
  IncidentStatus,
  IncidentType,
  LocaleCode,
  NotificationChannel,
  NotificationType,
  ParentRelationship,
  PassStatus,
  RoleCode,
  TripDirection,
  TripStatus,
  VerificationStatus,
} from './enums.ts';

export type UUID = string;
export type ISODateString = string; // YYYY-MM-DD in Asia/Kolkata
export type ISOTimestamp = string; // UTC ISO-8601

export interface LocalizedText {
  en: string;
  te?: string;
  hi?: string;
}

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface College {
  id: UUID;
  code: string;
  name: string;
  localizedNames?: LocalizedText | null;
  timezone: 'Asia/Kolkata';
  campusLat: number;
  campusLng: number;
  defaultProximityRadiusM: number;
  requireBoardingProximity: boolean;
  enforceCapacityHardStop: boolean;
  isActive: boolean;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface Role {
  id: UUID;
  code: RoleCode;
  name: string;
  description?: string | null;
}

export interface User {
  id: UUID;
  phoneE164: string;
  email?: string | null;
  fullName: string;
  preferredLocale: LocaleCode;
  fcmToken?: string | null;
  pushEnabled: boolean;
  isActive: boolean;
  lastLoginAt?: ISOTimestamp | null;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface UserRole {
  id: UUID;
  userId: UUID;
  roleId: UUID;
  collegeId: UUID;
  createdAt: ISOTimestamp;
}

export interface StudentProfile {
  id: UUID;
  userId: UUID;
  collegeId: UUID;
  rollNumber: string;
  department?: string | null;
  academicYear?: number | null;
  assignedRouteId?: UUID | null;
  assignedStopId?: UUID | null;
  passStatus: PassStatus;
  passValidUntil?: ISODateString | null;
  allowAnyRouteFallback: boolean;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface ParentLink {
  id: UUID;
  parentUserId: UUID;
  studentId: UUID;
  relationship: ParentRelationship;
  verificationStatus: VerificationStatus;
  isPrimary: boolean;
  notifyOnTripStart: boolean;
  notifyOnBoarding: boolean;
  notifyOnSos: boolean;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface DriverProfile {
  id: UUID;
  userId: UUID;
  collegeId: UUID;
  employeeCode: string;
  licenseNumber: string;
  licenseExpiryDate: ISODateString;
  badgeNumber?: string | null;
  status: DriverStatus;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface Bus {
  id: UUID;
  collegeId: UUID;
  registrationNo: string;
  fleetNumber: string;
  publicCode: string;
  qrVersion: number;
  capacity: number;
  status: BusStatus;
  isActive: boolean;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface Stop {
  id: UUID;
  collegeId: UUID;
  code: string;
  name: string;
  localizedNames?: LocalizedText | null;
  landmark?: string | null;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
  isActive: boolean;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface Route {
  id: UUID;
  collegeId: UUID;
  code: string;
  name: string;
  localizedNames?: LocalizedText | null;
  direction: TripDirection;
  defaultBusId?: UUID | null;
  defaultDriverId?: UUID | null;
  isActive: boolean;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface RouteStop {
  id: UUID;
  routeId: UUID;
  stopId: UUID;
  stopOrder: number;
  offsetMinutesFromStart: number;
  isPickupAllowed: boolean;
  isDropAllowed: boolean;
}

export interface Schedule {
  id: UUID;
  collegeId: UUID;
  routeId: UUID;
  busId: UUID;
  driverId: UUID;
  direction: TripDirection;
  departureTimeIst: string; // "HH:mm" in Asia/Kolkata
  activeDays: number[]; // ISO weekdays 1..7
  effectiveFrom: ISODateString;
  effectiveTo?: ISODateString | null;
  isActive: boolean;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface Trip {
  id: UUID;
  collegeId: UUID;
  scheduleId?: UUID | null;
  routeId: UUID;
  serviceDate: ISODateString;
  direction: TripDirection;
  status: TripStatus;
  plannedBusId: UUID;
  actualBusId: UUID;
  substituteReason?: string | null;
  plannedDriverId: UUID;
  actualDriverId: UUID;
  scheduledStartAt: ISOTimestamp;
  startedAt?: ISOTimestamp | null;
  completedAt?: ISOTimestamp | null;
  cancelledAt?: ISOTimestamp | null;
  // Driver phone GPS telemetry (no dedicated vehicle hardware)
  lastLat?: number | null;
  lastLng?: number | null;
  lastGpsAccuracyM?: number | null;
  lastSpeedMps?: number | null;
  lastHeadingDeg?: number | null;
  lastGpsAt?: ISOTimestamp | null;
  currentStopOrder?: number | null;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface StudentAbsence {
  id: UUID;
  collegeId: UUID;
  studentId: UUID;
  serviceDate: ISODateString;
  scope: AbsenceScope;
  tripId?: UUID | null;
  reportedByUserId: UUID;
  reason?: string | null;
  revokedAt?: ISOTimestamp | null;
  createdAt: ISOTimestamp;
}

export interface BoardingRecord {
  id: UUID;
  collegeId: UUID;
  tripId: UUID;
  studentId: UUID;
  busId: UUID;
  stopId?: UUID | null;
  method: BoardingMethod;
  scannedPublicCode?: string | null;
  scannedQrVersion?: number | null;
  status: BoardingStatus;
  rejectionReason?: BoardingRejectionReason | null;
  studentLat?: number | null;
  studentLng?: number | null;
  busLat?: number | null;
  busLng?: number | null;
  distanceToBusM?: number | null;
  proximityVerified: boolean;
  auditNotes?: string | null;
  recordedByUserId: UUID;
  boardedAt: ISOTimestamp;
}

export interface Notification {
  id: UUID;
  collegeId: UUID;
  recipientUserId: UUID;
  tripId?: UUID | null;
  incidentId?: UUID | null;
  type: NotificationType;
  channel: NotificationChannel;
  title: string;
  body: string;
  dataPayload?: Record<string, unknown> | null;
  fcmMessageId?: string | null;
  deliveryStatus: DeliveryStatus;
  errorMessage?: string | null;
  sentAt?: ISOTimestamp | null;
  readAt?: ISOTimestamp | null;
  createdAt: ISOTimestamp;
}

export interface Incident {
  id: UUID;
  collegeId: UUID;
  tripId?: UUID | null;
  busId?: UUID | null;
  reportedByUserId: UUID;
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  description: string;
  latitude?: number | null;
  longitude?: number | null;
  acknowledgedByUserId?: UUID | null;
  acknowledgedAt?: ISOTimestamp | null;
  resolvedByUserId?: UUID | null;
  resolvedAt?: ISOTimestamp | null;
  resolutionNotes?: string | null;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface DocumentExpiry {
  id: UUID;
  collegeId: UUID;
  busId?: UUID | null;
  driverId?: UUID | null;
  documentType: DocumentType;
  documentNumber?: string | null;
  issuedDate?: ISODateString | null;
  expiryDate: ISODateString;
  alertBeforeDays: number;
  status: DocumentStatus;
  documentUrl?: string | null;
  lastAlertSentAt?: ISOTimestamp | null;
  verifiedByUserId?: UUID | null;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}
