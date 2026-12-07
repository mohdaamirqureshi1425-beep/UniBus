import {
  adminMessaging,
  hasFirebaseAdminServiceAccount,
} from '../../lib/firebase-admin.ts';
import type {
  INotificationProvider,
  NotificationRecipientTarget,
  ProviderSendResult,
  ResolvedNotificationPayload,
} from './types.ts';

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

export class FcmPushProvider implements INotificationProvider {
  readonly channel = 'PUSH_FCM' as const;

  isConfigured(): boolean {
    return hasFirebaseAdminServiceAccount || Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS);
  }

  async send(
    recipient: NotificationRecipientTarget,
    payload: ResolvedNotificationPayload
  ): Promise<ProviderSendResult> {
    const token = recipient.fcmToken?.trim();
    if (!token) {
      return {
        ok: false,
        provider: this.channel,
        status: 'FAILED',
        error: 'Recipient has no registered FCM device token.',
      };
    }

    if (!this.isConfigured()) {
      return {
        ok: false,
        provider: this.channel,
        status: 'NOT_CONFIGURED',
        error: 'Firebase Admin messaging credentials are not configured on this server.',
      };
    }

    try {
      const messageId = await adminMessaging.send({
        token,
        notification: {
          title: payload.title,
          body: payload.body,
        },
        data: {
          ...payload.data,
          notificationId: payload.notificationId,
          event: payload.event,
          priority: payload.priority,
        },
        android: {
          priority: payload.priority === 'NORMAL' ? 'normal' : 'high',
          notification: {
            channelId:
              payload.priority === 'CRITICAL'
                ? 'hyduni_urgent'
                : 'hyduni_transit_alerts',
          },
        },
        webpush: {
          headers: {
            Urgency: payload.priority === 'NORMAL' ? 'normal' : 'high',
          },
          notification: {
            title: payload.title,
            body: payload.body,
            tag: `${payload.event}:${payload.data.tripId || payload.notificationId}`,
          },
        },
      });

      return {
        ok: true,
        provider: this.channel,
        status: 'SENT',
        messageId,
      };
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      const message = error instanceof Error ? error.message : 'FCM send failed';
      console.warn('FCM send failed:', code || 'UNKNOWN', message);
      return {
        ok: false,
        provider: this.channel,
        status: 'FAILED',
        error: message.slice(0, 250),
        shouldClearToken: INVALID_TOKEN_CODES.has(code),
      };
    }
  }
}
