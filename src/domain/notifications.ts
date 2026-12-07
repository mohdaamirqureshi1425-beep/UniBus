import { NotificationType } from './enums.ts';
import { HYD_TIMEZONE } from './invariants.ts';

export const NOTIFICATION_EVENT_TYPES = [
  'leaving-in-5',
  'delay',
  'boarded',
  'not-boarded',
  'boarded-late',
  'reached',
  'broadcast',
  'trip-not-started',
  'stop-arrival-alarm',
  'document-expiry',
  'bus-health-alert',
] as const;

export type NotificationEventType = (typeof NOTIFICATION_EVENT_TYPES)[number];

export type NotificationPriority = 'NORMAL' | 'HIGH' | 'CRITICAL';

export type NotificationProviderChannel = 'PUSH_FCM' | 'WHATSAPP';

export interface QuietHoursConfig {
  enabled: boolean;
  startIst: string; // "HH:mm"
  endIst: string; // "HH:mm"
}

export interface EventRateLimitRule {
  cooldownSeconds: number;
  maxPerHour: number;
  defaultPriority: NotificationPriority;
}

export const EVENT_RATE_LIMIT_RULES: Record<NotificationEventType, EventRateLimitRule> = {
  'leaving-in-5': {
    cooldownSeconds: 30 * 60,
    maxPerHour: 2,
    defaultPriority: 'NORMAL',
  },
  delay: {
    cooldownSeconds: 10 * 60,
    maxPerHour: 6,
    defaultPriority: 'HIGH',
  },
  boarded: {
    cooldownSeconds: 5 * 60,
    maxPerHour: 4,
    defaultPriority: 'NORMAL',
  },
  'not-boarded': {
    cooldownSeconds: 10 * 60,
    maxPerHour: 4,
    defaultPriority: 'HIGH',
  },
  'boarded-late': {
    cooldownSeconds: 5 * 60,
    maxPerHour: 4,
    defaultPriority: 'HIGH',
  },
  reached: {
    cooldownSeconds: 10 * 60,
    maxPerHour: 4,
    defaultPriority: 'NORMAL',
  },
  broadcast: {
    cooldownSeconds: 30,
    maxPerHour: 12,
    defaultPriority: 'HIGH',
  },
  'trip-not-started': {
    cooldownSeconds: 10 * 60,
    maxPerHour: 4,
    defaultPriority: 'HIGH',
  },
  'stop-arrival-alarm': {
    cooldownSeconds: 10 * 60,
    maxPerHour: 4,
    defaultPriority: 'HIGH',
  },
  'document-expiry': {
    cooldownSeconds: 6 * 60 * 60,
    maxPerHour: 6,
    defaultPriority: 'HIGH',
  },
  'bus-health-alert': {
    cooldownSeconds: 15 * 60,
    maxPerHour: 6,
    defaultPriority: 'HIGH',
  },
};

export function mapEventToDbNotificationType(
  event: NotificationEventType,
  priority: NotificationPriority = 'NORMAL'
): NotificationType {
  switch (event) {
    case 'leaving-in-5':
    case 'stop-arrival-alarm':
      return NotificationType.BUS_APPROACHING;
    case 'delay':
      return NotificationType.TRIP_DELAYED;
    case 'boarded':
    case 'not-boarded':
    case 'boarded-late':
      return NotificationType.BOARDING_CONFIRMED;
    case 'reached':
      return NotificationType.TRIP_COMPLETED;
    case 'trip-not-started':
      return NotificationType.TRIP_STARTED;
    case 'broadcast':
      return priority === 'CRITICAL'
        ? NotificationType.SOS_ALERT
        : NotificationType.TRIP_DELAYED;
    case 'document-expiry':
      return NotificationType.DOCUMENT_EXPIRY;
    case 'bus-health-alert':
      return NotificationType.TRIP_DELAYED;
  }
}

export function isValidIstHm(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((p) => Number(p));
  return h * 60 + m;
}

export function getCurrentIstMinutes(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: HYD_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return (hour % 24) * 60 + minute;
}

/**
 * Evaluates whether `now` falls inside a user's quiet hours in Asia/Kolkata.
 * Supports overnight windows (e.g. 22:00 -> 06:00) and same-day windows (e.g. 13:00 -> 15:00).
 */
export function isWithinQuietHoursIst(
  config: QuietHoursConfig,
  now: Date = new Date()
): boolean {
  if (!config.enabled) return false;
  if (!isValidIstHm(config.startIst) || !isValidIstHm(config.endIst)) return false;

  const startMin = parseMinutes(config.startIst);
  const endMin = parseMinutes(config.endIst);
  if (startMin === endMin) return false;

  const currentMin = getCurrentIstMinutes(now);

  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }

  // Overnight window (e.g., 22:00 to 06:00 IST)
  return currentMin >= startMin || currentMin < endMin;
}

export interface NotificationCopyContext {
  routeCode?: string;
  routeName?: string;
  stopName?: string;
  busFleetNumber?: string;
  studentName?: string;
  delayMinutes?: number;
  etaMinutes?: number;
  scheduledTimeIst?: string;
  reason?: string;
  customTitle?: string;
  customBody?: string;
}

export function buildEventNotificationCopy(
  event: NotificationEventType,
  ctx: NotificationCopyContext = {}
): { title: string; body: string } {
  if (ctx.customTitle?.trim() && ctx.customBody?.trim()) {
    return {
      title: ctx.customTitle.trim().slice(0, 140),
      body: ctx.customBody.trim().slice(0, 500),
    };
  }

  const routeLabel = ctx.routeCode ? `Route ${ctx.routeCode}` : 'Assigned bus';
  const busLabel = ctx.busFleetNumber ? `Bus ${ctx.busFleetNumber}` : 'bus';
  const stopLabel = ctx.stopName || 'your stop';
  const studentLabel = ctx.studentName || 'Student';

  switch (event) {
    case 'leaving-in-5':
      return {
        title: `${routeLabel} leaving in 5 minutes`,
        body: `${busLabel} is scheduled to depart${
          ctx.scheduledTimeIst ? ` at ${ctx.scheduledTimeIst} IST` : ' in 5 minutes'
        }. Please be ready at ${stopLabel}.`.slice(0, 500),
      };
    case 'delay':
      return {
        title: `${routeLabel} delayed${
          ctx.delayMinutes ? ` by ~${ctx.delayMinutes} min` : ''
        }`,
        body: `${busLabel}${ctx.stopName ? ` near ${ctx.stopName}` : ''} is running late${
          ctx.reason ? `: ${ctx.reason}` : '.'
        }`.slice(0, 500),
      };
    case 'boarded':
      return {
        title: `${studentLabel} boarded ${busLabel}`,
        body: `Confirmed boarding on ${routeLabel} (${busLabel})${
          ctx.stopName ? ` at ${ctx.stopName}` : ''
        }.`.slice(0, 500),
      };
    case 'not-boarded':
      return {
        title: `${studentLabel} did not board ${routeLabel}`,
        body: `${busLabel} passed ${stopLabel} and no boarding scan was recorded for ${studentLabel}.`.slice(
          0,
          500
        ),
      };
    case 'boarded-late':
      return {
        title: `${studentLabel} boarded late (${busLabel})`,
        body: `Late boarding recorded for ${studentLabel} on ${routeLabel} (${busLabel})${
          ctx.reason ? ` — ${ctx.reason}` : '.'
        }`.slice(0, 500),
      };
    case 'reached':
      return {
        title: `${routeLabel} reached destination`,
        body: `${busLabel} has completed the trip safely${
          ctx.stopName ? ` at ${ctx.stopName}` : ''
        }.`.slice(0, 500),
      };
    case 'trip-not-started':
      return {
        title: `Trip not started: ${routeLabel}`,
        body: `${busLabel} has not started yet${
          ctx.scheduledTimeIst ? ` (scheduled ${ctx.scheduledTimeIst} IST)` : ''
        }.`.slice(0, 500),
      };
    case 'stop-arrival-alarm':
      return {
        title: `Bus arriving at ${stopLabel}`,
        body: `${busLabel} (${routeLabel}) is ${
          ctx.etaMinutes ? `~${ctx.etaMinutes} min away from` : 'approaching'
        } ${stopLabel}.`.slice(0, 500),
      };
    case 'broadcast':
      return {
        title: ctx.customTitle?.trim().slice(0, 140) || `HydUni Bus Alert (${routeLabel})`,
        body:
          ctx.customBody?.trim().slice(0, 500) ||
          ctx.reason?.trim().slice(0, 500) ||
          `Important transport update for ${routeLabel}.`,
      };
    case 'document-expiry':
      return {
        title:
          ctx.customTitle?.trim().slice(0, 140) ||
          `Compliance Alert: ${ctx.busFleetNumber ? `Bus ${ctx.busFleetNumber}` : 'Fleet Document'}`,
        body:
          ctx.customBody?.trim().slice(0, 500) ||
          ctx.reason?.trim().slice(0, 500) ||
          'A vehicle or driver compliance document is expiring soon or expired.',
      };
    case 'bus-health-alert':
      return {
        title:
          ctx.customTitle?.trim().slice(0, 140) ||
          `Bus Health Alert: ${ctx.busFleetNumber ? `Bus ${ctx.busFleetNumber}` : routeLabel}`,
        body:
          ctx.customBody?.trim().slice(0, 500) ||
          ctx.reason?.trim().slice(0, 500) ||
          `${busLabel} (${routeLabel}) reported degraded GPS signal or low driver phone battery.`,
      };
  }
}
