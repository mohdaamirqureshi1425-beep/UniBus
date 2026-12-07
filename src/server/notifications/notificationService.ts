import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { notifications, users } from '../../db/schema.ts';
import {
  EVENT_RATE_LIMIT_RULES,
  isWithinQuietHoursIst,
  mapEventToDbNotificationType,
} from '../../domain/notifications.ts';
import { FcmPushProvider } from './fcmProvider.ts';
import type {
  BulkNotificationSummary,
  INotificationProvider,
  INotificationService,
  NotificationDeliveryResult,
  NotificationMessage,
} from './types.ts';

function stringifyDataMap(
  data?: Record<string, string | number | boolean | null>
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!data) return out;
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined && value !== null) {
      out[key] = String(value);
    }
  }
  return out;
}

export class NotificationService implements INotificationService {
  private readonly primaryProvider: INotificationProvider;

  constructor(provider?: INotificationProvider) {
    this.primaryProvider = provider ?? new FcmPushProvider();
  }

  private async checkRateLimit(
    recipientUserId: string,
    message: NotificationMessage,
    now: Date
  ): Promise<{ limited: boolean; reason?: string }> {
    if (message.bypassRateLimit) {
      return { limited: false };
    }

    const rule = EVENT_RATE_LIMIT_RULES[message.event];
    const hourWindowStart = new Date(now.getTime() - 60 * 60 * 1000);
    const cooldownWindowStart = new Date(now.getTime() - rule.cooldownSeconds * 1000);

    const [hourlyCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(
        and(
          eq(notifications.recipientUserId, recipientUserId),
          eq(notifications.eventType, message.event),
          gte(notifications.createdAt, hourWindowStart),
          sql`${notifications.suppressedReason} is distinct from 'RATE_LIMITED'`
        )
      );

    if ((hourlyCountRow?.count ?? 0) >= rule.maxPerHour) {
      return {
        limited: true,
        reason: `Hourly limit (${rule.maxPerHour}/hr) reached for ${message.event}.`,
      };
    }

    if (rule.cooldownSeconds > 0) {
      const recentMatches = await db
        .select({ id: notifications.id, dedupeKey: notifications.dedupeKey })
        .from(notifications)
        .where(
          and(
            eq(notifications.recipientUserId, recipientUserId),
            eq(notifications.eventType, message.event),
            gte(notifications.createdAt, cooldownWindowStart),
            sql`${notifications.suppressedReason} is distinct from 'RATE_LIMITED'`
          )
        )
        .orderBy(desc(notifications.createdAt))
        .limit(5);

      if (message.dedupeKey) {
        if (recentMatches.some((row) => row.dedupeKey === message.dedupeKey)) {
          return {
            limited: true,
            reason: `Cooldown (${rule.cooldownSeconds}s) active for ${message.dedupeKey}.`,
          };
        }
      } else if (recentMatches.length > 0) {
        return {
          limited: true,
          reason: `Cooldown (${rule.cooldownSeconds}s) active for ${message.event}.`,
        };
      }
    }

    return { limited: false };
  }

  async sendToUser(message: NotificationMessage): Promise<NotificationDeliveryResult> {
    const now = new Date();
    const rule = EVENT_RATE_LIMIT_RULES[message.event];
    const priority = message.priority ?? rule.defaultPriority;
    const dbType = mapEventToDbNotificationType(message.event, priority);

    const [recipient] = await db
      .select({
        id: users.id,
        phoneE164: users.phoneE164,
        fcmToken: users.fcmToken,
        pushEnabled: users.pushEnabled,
        quietHoursEnabled: users.quietHoursEnabled,
        quietHoursStartIst: users.quietHoursStartIst,
        quietHoursEndIst: users.quietHoursEndIst,
        preferredLocale: users.preferredLocale,
        isActive: users.isActive,
      })
      .from(users)
      .where(eq(users.id, message.recipientUserId))
      .limit(1);

    if (!recipient || !recipient.isActive) {
      return {
        recipientUserId: message.recipientUserId,
        event: message.event,
        provider: this.primaryProvider.channel,
        status: 'SUPPRESSED',
        suppressedReason: 'USER_INACTIVE',
      };
    }

    const rateCheck = await this.checkRateLimit(recipient.id, message, now);
    if (rateCheck.limited) {
      return {
        recipientUserId: recipient.id,
        event: message.event,
        provider: this.primaryProvider.channel,
        status: 'SUPPRESSED',
        suppressedReason: 'RATE_LIMITED',
        error: rateCheck.reason ?? null,
      };
    }

    const quietNow =
      !message.bypassQuietHours &&
      priority !== 'CRITICAL' &&
      isWithinQuietHoursIst(
        {
          enabled: recipient.quietHoursEnabled,
          startIst: recipient.quietHoursStartIst,
          endIst: recipient.quietHoursEndIst,
        },
        now
      );

    let suppressedReason:
      | 'QUIET_HOURS'
      | 'PUSH_DISABLED'
      | 'NO_FCM_TOKEN'
      | null = null;
    if (quietNow) {
      suppressedReason = 'QUIET_HOURS';
    } else if (!recipient.pushEnabled) {
      suppressedReason = 'PUSH_DISABLED';
    } else if (!recipient.fcmToken) {
      suppressedReason = 'NO_FCM_TOKEN';
    }

    const [inserted] = await db
      .insert(notifications)
      .values({
        collegeId: message.collegeId,
        recipientUserId: recipient.id,
        tripId: message.tripId ?? null,
        routeId: message.routeId ?? null,
        stopId: message.stopId ?? null,
        incidentId: message.incidentId ?? null,
        type: dbType,
        eventType: message.event,
        channel: 'PUSH_FCM',
        title: message.title.slice(0, 140),
        body: message.body.slice(0, 500),
        dataPayload: {
          event: message.event,
          priority,
          ...(message.data ?? {}),
        },
        dedupeKey: message.dedupeKey?.slice(0, 160) ?? null,
        deliveryStatus: 'PENDING',
        suppressedReason,
      })
      .returning({ id: notifications.id });

    if (suppressedReason) {
      await db
        .update(notifications)
        .set({
          deliveryStatus: 'FAILED',
          errorMessage:
            suppressedReason === 'QUIET_HOURS'
              ? `Suppressed during IST quiet hours (${recipient.quietHoursStartIst}-${recipient.quietHoursEndIst}).`
              : suppressedReason === 'PUSH_DISABLED'
                ? 'Push notifications disabled by user.'
                : 'No FCM token registered for recipient (saved to in-app inbox).',
        })
        .where(eq(notifications.id, inserted.id));

      return {
        notificationId: inserted.id,
        recipientUserId: recipient.id,
        event: message.event,
        provider: this.primaryProvider.channel,
        status: 'SUPPRESSED',
        suppressedReason,
      };
    }

    const sendRes = await this.primaryProvider.send(
      {
        userId: recipient.id,
        phoneE164: recipient.phoneE164,
        fcmToken: recipient.fcmToken,
        preferredLocale: recipient.preferredLocale,
      },
      {
        notificationId: inserted.id,
        event: message.event,
        priority,
        title: message.title.slice(0, 140),
        body: message.body.slice(0, 500),
        data: stringifyDataMap({
          tripId: message.tripId ?? null,
          routeId: message.routeId ?? null,
          stopId: message.stopId ?? null,
          ...(message.data ?? {}),
        }),
      }
    );

    if (sendRes.shouldClearToken) {
      await db
        .update(users)
        .set({ fcmToken: null, updatedAt: now })
        .where(eq(users.id, recipient.id));
    }

    await db
      .update(notifications)
      .set({
        deliveryStatus: sendRes.ok ? 'SENT' : 'FAILED',
        fcmMessageId: sendRes.messageId ?? null,
        sentAt: sendRes.ok ? now : null,
        errorMessage: sendRes.error?.slice(0, 255) ?? null,
      })
      .where(eq(notifications.id, inserted.id));

    return {
      notificationId: inserted.id,
      recipientUserId: recipient.id,
      event: message.event,
      provider: sendRes.provider,
      status: sendRes.ok
        ? 'SENT'
        : sendRes.status === 'NOT_CONFIGURED'
          ? 'NOT_CONFIGURED'
          : 'FAILED',
      messageId: sendRes.messageId ?? null,
      error: sendRes.error ?? null,
    };
  }

  async sendBulk(messages: NotificationMessage[]): Promise<BulkNotificationSummary> {
    const results: NotificationDeliveryResult[] = [];
    const CHUNK_SIZE = 10;

    for (let i = 0; i < messages.length; i += CHUNK_SIZE) {
      const chunk = messages.slice(i, i + CHUNK_SIZE);
      const settled = await Promise.allSettled(chunk.map((msg) => this.sendToUser(msg)));
      settled.forEach((entry, idx) => {
        if (entry.status === 'fulfilled') {
          results.push(entry.value);
        } else {
          const msg = chunk[idx];
          console.error('Notification sendBulk item failed:', msg.recipientUserId, entry.reason);
          results.push({
            recipientUserId: msg.recipientUserId,
            event: msg.event,
            provider: this.primaryProvider.channel,
            status: 'FAILED',
            error: entry.reason instanceof Error ? entry.reason.message : 'Delivery failed',
          });
        }
      });
    }

    return {
      total: results.length,
      sent: results.filter((r) => r.status === 'SENT').length,
      suppressed: results.filter((r) => r.status === 'SUPPRESSED').length,
      failed: results.filter((r) => r.status === 'FAILED' || r.status === 'NOT_CONFIGURED').length,
      results,
    };
  }
}

export const notificationService = new NotificationService();
