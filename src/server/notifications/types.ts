import type {
  NotificationEventType,
  NotificationPriority,
  NotificationProviderChannel,
} from '../../domain/notifications.ts';

export interface NotificationMessage {
  recipientUserId: string;
  collegeId: string;
  event: NotificationEventType;
  priority?: NotificationPriority;
  title: string;
  body: string;
  data?: Record<string, string | number | boolean | null>;
  tripId?: string | null;
  routeId?: string | null;
  stopId?: string | null;
  incidentId?: string | null;
  dedupeKey?: string | null;
  bypassQuietHours?: boolean;
  bypassRateLimit?: boolean;
}

export interface NotificationRecipientTarget {
  userId: string;
  phoneE164: string | null;
  fcmToken: string | null;
  preferredLocale: 'en' | 'te' | 'hi';
}

export interface ResolvedNotificationPayload {
  notificationId: string;
  event: NotificationEventType;
  priority: NotificationPriority;
  title: string;
  body: string;
  data: Record<string, string>;
}

export interface ProviderSendResult {
  ok: boolean;
  provider: NotificationProviderChannel;
  status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED';
  messageId?: string | null;
  error?: string | null;
  shouldClearToken?: boolean;
}

export interface INotificationProvider {
  readonly channel: NotificationProviderChannel;
  isConfigured(): boolean;
  send(
    recipient: NotificationRecipientTarget,
    payload: ResolvedNotificationPayload
  ): Promise<ProviderSendResult>;
}

export interface WhatsAppTemplatePayload {
  templateName: string;
  languageCode: 'en' | 'te' | 'hi';
  variables: string[];
}

/**
 * Stub interface reserved for post-V1 WhatsApp Business API integration.
 * V1 is push-only via FCM; no WhatsApp provider is active.
 */
export interface IWhatsAppProvider extends INotificationProvider {
  readonly channel: 'WHATSAPP';
  sendTemplate(
    phoneE164: string,
    template: WhatsAppTemplatePayload
  ): Promise<ProviderSendResult>;
}

export class WhatsAppStubProvider implements IWhatsAppProvider {
  readonly channel = 'WHATSAPP' as const;

  isConfigured(): boolean {
    return false;
  }

  async send(
    _recipient: NotificationRecipientTarget,
    _payload: ResolvedNotificationPayload
  ): Promise<ProviderSendResult> {
    return {
      ok: false,
      provider: this.channel,
      status: 'NOT_CONFIGURED',
      error: 'WhatsApp delivery is disabled in V1 (push notifications only).',
    };
  }

  async sendTemplate(
    _phoneE164: string,
    _template: WhatsAppTemplatePayload
  ): Promise<ProviderSendResult> {
    return {
      ok: false,
      provider: this.channel,
      status: 'NOT_CONFIGURED',
      error: 'WhatsApp template delivery is stubbed out in V1.',
    };
  }
}

export interface NotificationDeliveryResult {
  notificationId?: string;
  recipientUserId: string;
  event: NotificationEventType;
  provider: NotificationProviderChannel;
  status: 'SENT' | 'SUPPRESSED' | 'FAILED' | 'NOT_CONFIGURED';
  messageId?: string | null;
  suppressedReason?:
    | 'QUIET_HOURS'
    | 'RATE_LIMITED'
    | 'PUSH_DISABLED'
    | 'NO_FCM_TOKEN'
    | 'USER_INACTIVE'
    | null;
  error?: string | null;
}

export interface BulkNotificationSummary {
  total: number;
  sent: number;
  suppressed: number;
  failed: number;
  results: NotificationDeliveryResult[];
}

export interface INotificationService {
  sendToUser(message: NotificationMessage): Promise<NotificationDeliveryResult>;
  sendBulk(messages: NotificationMessage[]): Promise<BulkNotificationSummary>;
}
