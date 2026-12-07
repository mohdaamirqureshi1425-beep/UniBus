import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowUpRight, Bell, BellOff, Check, Send } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  type AdminRouteRow,
  type DispatchNotificationResponse,
  type NotificationEventType,
  type NotificationInboxItem,
  type NotificationPreferences,
  type NotificationPriority,
} from '../lib/api.ts';
import { requestBrowserFcmToken } from '../lib/firebase.ts';
import { useI18n } from '../i18n/index.tsx';
import { EmptyState } from './EmptyState.tsx';

const EVENT_OPTIONS: Array<{ value: NotificationEventType; label: string }> = [
  { value: 'leaving-in-5', label: 'leaving-in-5 (Bus departing in 5 min)' },
  { value: 'delay', label: 'delay (Route or stop delay)' },
  { value: 'stop-arrival-alarm', label: 'stop-arrival-alarm (Approaching stop)' },
  { value: 'not-boarded', label: 'not-boarded (Did not board active trip)' },
  { value: 'trip-not-started', label: 'trip-not-started (Remind driver to start)' },
  { value: 'reached', label: 'reached (Trip completed / arrived)' },
  { value: 'broadcast', label: 'broadcast (Campus or route notice)' },
];

function formatIstDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function NotificationsPanel({
  collegeId,
  canDispatch,
  isAdmin,
}: {
  collegeId?: string;
  canDispatch: boolean;
  isAdmin: boolean;
}) {
  const { api, session } = useAuth();
  const { t } = useI18n();
  const isParent =
    session?.user.role === 'PARENT' ||
    Boolean(session?.roles.some((r) => r.roleCode === 'PARENT'));
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [items, setItems] = useState<NotificationInboxItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('06:00');
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [registeringPush, setRegisteringPush] = useState(false);

  // Admin / Driver dispatch state
  const [routes, setRoutes] = useState<AdminRouteRow[]>([]);
  const [event, setEvent] = useState<NotificationEventType>('leaving-in-5');
  const [routeId, setRouteId] = useState('');
  const [audience, setAudience] = useState<'ALL_COLLEGE' | 'ROUTE' | 'STUDENTS' | 'PARENTS' | 'DRIVERS'>('ROUTE');
  const [priority, setPriority] = useState<NotificationPriority>('NORMAL');
  const [delayMinutes, setDelayMinutes] = useState('10');
  const [etaMinutes, setEtaMinutes] = useState('5');
  const [customTitle, setCustomTitle] = useState('');
  const [customBody, setCustomBody] = useState('');
  const [reason, setReason] = useState('');
  const [bypassQuietHours, setBypassQuietHours] = useState(false);
  const [sendingEvent, setSendingEvent] = useState(false);
  const [lastDispatch, setLastDispatch] = useState<DispatchNotificationResponse | null>(null);

  const loadInbox = useCallback(async () => {
    try {
      const data = await api.listNotifications();
      setPreferences(data.preferences);
      setQuietStart(data.preferences.quietHoursStartIst);
      setQuietEnd(data.preferences.quietHoursEndIst);
      setItems(data.notifications);
      setUnreadCount(data.unreadCount);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  useEffect(() => {
    if (!isAdmin || !collegeId) return;
    api
      .listRoutes(collegeId)
      .then((res) => {
        setRoutes(res.routes);
      })
      .catch(() => {
        // Non-fatal if routes are not yet configured
      });
  }, [api, isAdmin, collegeId]);

  async function handleSavePreferences(patch: {
    pushEnabled?: boolean;
    quietHoursEnabled?: boolean;
    quietHoursStartIst?: string;
    quietHoursEndIst?: string;
  }) {
    setSavingPrefs(true);
    setNotice(null);
    setError(null);
    try {
      const res = await api.updateNotificationPreferences(patch);
      setPreferences(res.preferences);
      setQuietStart(res.preferences.quietHoursStartIst);
      setQuietEnd(res.preferences.quietHoursEndIst);
      setNotice('Notification preferences updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update preferences.');
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleRegisterBrowserPush() {
    setRegisteringPush(true);
    setNotice(null);
    setError(null);
    try {
      const result = await requestBrowserFcmToken();
      if (!result.token) {
        setError(result.reason || 'Unable to register browser push token.');
        return;
      }
      const saved = await api.registerFcmToken(result.token);
      setPreferences((prev) =>
        prev
          ? { ...prev, pushEnabled: saved.pushEnabled, hasFcmToken: saved.hasFcmToken }
          : null
      );
      setNotice('Device registered for Firebase Cloud Messaging push alerts.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Push registration failed.');
    } finally {
      setRegisteringPush(false);
    }
  }

  async function handleUnregisterPush() {
    if (!window.confirm('Disable push notifications on this device?')) return;
    setRegisteringPush(true);
    setNotice(null);
    setError(null);
    try {
      await api.unregisterFcmToken();
      setPreferences((prev) => (prev ? { ...prev, hasFcmToken: false } : null));
      setNotice('FCM device token cleared.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear FCM token.');
    } finally {
      setRegisteringPush(false);
    }
  }

  async function handleMarkRead(id: string) {
    try {
      await api.markNotificationRead(id);
      setItems((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, readAt: new Date().toISOString() } : item
        )
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark notification read.');
    }
  }

  async function handleDispatchEvent(e: FormEvent) {
    e.preventDefault();
    if (!window.confirm(`Dispatch "${event}" push notification now?`)) return;
    setSendingEvent(true);
    setError(null);
    setNotice(null);
    setLastDispatch(null);
    try {
      const includeRoute = event !== 'broadcast' || audience === 'ROUTE';
      const res = await api.dispatchNotificationEvent({
        ...(collegeId ? { collegeId } : {}),
        event,
        routeId: includeRoute && routeId ? routeId : undefined,
        audience: event === 'broadcast' ? audience : undefined,
        priority,
        delayMinutes: event === 'delay' ? Number(delayMinutes) || 10 : undefined,
        etaMinutes:
          event === 'stop-arrival-alarm' || event === 'leaving-in-5'
            ? Number(etaMinutes) || 5
            : undefined,
        reason: reason.trim() || undefined,
        title: customTitle.trim() || undefined,
        body: customBody.trim() || undefined,
        bypassQuietHours,
      });
      setLastDispatch(res);
      setNotice(
        `Event "${res.event}" processed: ${res.sentCount} sent, ${res.suppressedCount} suppressed, ${res.rateLimitedCount} rate-limited.`
      );
      void loadInbox();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to dispatch alert.');
    } finally {
      setSendingEvent(false);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Alerts & Push Notifications
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Firebase Cloud Messaging (V1 push-only) with Asia/Kolkata quiet hours and event rate limits.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadInbox()}
          className="min-h-[44px] px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
        >
          Refresh Inbox
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {/* Push & Quiet Hours Preferences */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            {preferences?.pushEnabled ? (
              <Bell className="w-4 h-4 text-teal-700" aria-hidden="true" />
            ) : (
              <BellOff className="w-4 h-4 text-slate-400" aria-hidden="true" />
            )}
            <h2 className="text-sm font-semibold text-slate-900">Push Delivery & Quiet Hours (IST)</h2>
          </div>
          <span className="text-xs font-mono text-slate-600">
            Device Token: {preferences?.hasFcmToken ? 'Registered' : 'Not registered'}
          </span>
        </div>

        {preferences && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-slate-900">FCM Push Notifications</div>
                  <div className="text-xs text-slate-500">
                    Receive boarding, delay, and stop arrival alerts on this account.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingPrefs}
                  onClick={() => void handleSavePreferences({ pushEnabled: !preferences.pushEnabled })}
                  className={`min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-lg border ${
                    preferences.pushEnabled
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {preferences.pushEnabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={registeringPush}
                  onClick={() => void handleRegisterBrowserPush()}
                  className="min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-60"
                >
                  {registeringPush ? 'Registering...' : 'Register This Browser (FCM)'}
                </button>
                {preferences.hasFcmToken && (
                  <button
                    type="button"
                    disabled={registeringPush}
                    onClick={() => void handleUnregisterPush()}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Clear Token
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-slate-900">Quiet Hours (Asia/Kolkata)</div>
                  <div className="text-xs text-slate-500">
                    Non-critical alerts stay in your inbox instead of buzzing at night.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingPrefs}
                  onClick={() =>
                    void handleSavePreferences({ quietHoursEnabled: !preferences.quietHoursEnabled })
                  }
                  className={`min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-lg border ${
                    preferences.quietHoursEnabled
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {preferences.quietHoursEnabled ? 'Active' : 'Off'}
                </button>
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs text-slate-600 space-y-1">
                  <span className="block">Start (IST)</span>
                  <input
                    type="time"
                    value={quietStart}
                    onChange={(e) => setQuietStart(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="text-xs text-slate-600 space-y-1">
                  <span className="block">End (IST)</span>
                  <input
                    type="time"
                    value={quietEnd}
                    onChange={(e) => setQuietEnd(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </label>
                <button
                  type="button"
                  disabled={savingPrefs}
                  onClick={() =>
                    void handleSavePreferences({
                      quietHoursStartIst: quietStart,
                      quietHoursEndIst: quietEnd,
                    })
                  }
                  className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Save Hours
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Admin / Driver Event Dispatch */}
      {canDispatch && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Dispatch Transit Alert</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Send push alerts via NotificationService (automatically filters absent-today students and enforces cooldowns).
            </p>
          </div>

          <form onSubmit={handleDispatchEvent} className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-700 block">Event Type</span>
              <select
                value={event}
                onChange={(e) => setEvent(e.target.value as NotificationEventType)}
                className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900"
              >
                {EVENT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 block">Priority</span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as NotificationPriority)}
                className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900"
              >
                <option value="NORMAL">NORMAL (respects quiet hours)</option>
                <option value="HIGH">HIGH (high FCM priority)</option>
                <option value="CRITICAL">CRITICAL (bypasses quiet hours)</option>
              </select>
            </label>

            {isAdmin && routes.length > 0 && (
              <label className="space-y-1">
                <span className="font-medium text-slate-700 block">Target Route (optional)</span>
                <select
                  value={routeId}
                  onChange={(e) => setRouteId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900"
                >
                  <option value="">-- College-wide / Select route --</option>
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} · {r.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {event === 'broadcast' && isAdmin && (
              <label className="space-y-1">
                <span className="font-medium text-slate-700 block">Broadcast Audience</span>
                <select
                  value={audience}
                  onChange={(e) =>
                    setAudience(
                      e.target.value as 'ALL_COLLEGE' | 'ROUTE' | 'STUDENTS' | 'PARENTS' | 'DRIVERS'
                    )
                  }
                  className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900"
                >
                  <option value="ROUTE">Selected Route Riders & Parents</option>
                  <option value="ALL_COLLEGE">All College Users</option>
                  <option value="STUDENTS">All Approved Students</option>
                  <option value="PARENTS">All Verified Parents</option>
                  <option value="DRIVERS">All Approved Drivers</option>
                </select>
              </label>
            )}

            {event === 'delay' && (
              <label className="space-y-1">
                <span className="font-medium text-slate-700 block">Delay (minutes)</span>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={delayMinutes}
                  onChange={(e) => setDelayMinutes(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
            )}

            {(event === 'stop-arrival-alarm' || event === 'leaving-in-5') && (
              <label className="space-y-1">
                <span className="font-medium text-slate-700 block">ETA (minutes)</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={etaMinutes}
                  onChange={(e) => setEtaMinutes(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
            )}

            <label className="space-y-1">
              <span className="font-medium text-slate-700 block">Reason / Context (optional)</span>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., Traffic near Gachibowli flyover"
                className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 block">Custom Title (optional)</span>
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Leave blank for standard template"
                className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>

            <label className="space-y-1 md:col-span-2">
              <span className="font-medium text-slate-700 block">Custom Body (optional)</span>
              <input
                type="text"
                value={customBody}
                onChange={(e) => setCustomBody(e.target.value)}
                placeholder="Optional override message"
                className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg"
              />
            </label>

            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={bypassQuietHours}
                  onChange={(e) => setBypassQuietHours(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Bypass recipient quiet hours</span>
              </label>

              <button
                type="submit"
                disabled={sendingEvent}
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{sendingEvent ? 'Dispatching...' : 'Send Push Notification'}</span>
              </button>
            </div>
          </form>

          {lastDispatch && (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 tabular-nums">
              Matched recipients: <strong>{lastDispatch.total}</strong> · Sent:{' '}
              <strong>{lastDispatch.sentCount}</strong> · Quiet-hour suppressed:{' '}
              <strong>{lastDispatch.suppressedCount}</strong> · Rate-limited:{' '}
              <strong>{lastDispatch.rateLimitedCount}</strong> · Failed/Unregistered:{' '}
              <strong>{lastDispatch.failedCount}</strong>
            </div>
          )}
        </section>
      )}

      {/* Notification Inbox */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Notification Inbox ({unreadCount} unread)
          </h2>
        </div>

        {loading ? (
          <div className="py-4 text-sm text-slate-500">Loading inbox...</div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={Bell}
            title={t('empty.notificationsEmptyTitle')}
            description={t('empty.notificationsEmptyDesc')}
          />
        ) : (
          <div className="divide-y divide-slate-100">
            {items.map((item) => {
              const payload = item.dataPayload as Record<string, unknown> | null;
              const linkedStudentId =
                payload && typeof payload.studentId === 'string' && payload.studentId.trim()
                  ? payload.studentId.trim()
                  : null;
              const linkedRouteId =
                payload && typeof payload.routeId === 'string' && payload.routeId.trim()
                  ? payload.routeId.trim()
                  : null;
              const linkedTripId =
                payload && typeof payload.tripId === 'string' && payload.tripId.trim()
                  ? payload.tripId.trim()
                  : null;

              const openChildContext = () => {
                if (!linkedStudentId || typeof window === 'undefined') return;
                if (!item.readAt) {
                  void handleMarkRead(item.id);
                }
                const qs = new URLSearchParams({
                  tab: 'MAP',
                  studentId: linkedStudentId,
                });
                if (linkedRouteId) qs.set('routeId', linkedRouteId);
                if (linkedTripId) qs.set('tripId', linkedTripId);
                window.history.pushState(null, '', `/parent?${qs.toString()}`);
                window.dispatchEvent(new PopStateEvent('popstate'));
              };

              return (
                <div
                  key={item.id}
                  className={`py-4 flex flex-wrap items-start justify-between gap-3 ${
                    item.readAt ? 'opacity-75' : ''
                  }`}
                >
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-teal-800">
                        {item.eventType || item.type}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600">
                        {item.deliveryStatus}
                        {item.suppressedReason ? ` (${item.suppressedReason})` : ''}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="tabular-nums text-slate-500">
                        {formatIstDateTime(item.createdAt)} IST
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900">{item.title}</div>
                    <div className="text-xs text-slate-600">{item.body}</div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isParent && linkedStudentId && (
                      <button
                        type="button"
                        onClick={openChildContext}
                        className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 whitespace-nowrap"
                      >
                        <span>Open Child Bus</span>
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}

                    {!item.readAt && (
                      <button
                        type="button"
                        onClick={() => void handleMarkRead(item.id)}
                        className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Mark Read</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
