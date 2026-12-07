import { all, get, run } from '../../database/index.js';
import { tid } from '../../tenant.js';
import { emitChange } from './events.js';
import { getBool, type SettingKey } from '../settings.js';

export type NotificationType = 'new_booking' | 'payment_submitted' | 'confirmed' | 'cancelled' | 'rescheduled' | 'contact_request' | 'refund_due';

export interface Notification {
  id: number;
  type: NotificationType;
  title: string;
  body: string;
  booking_id: number | null;
  read_at: number | null;
  created_at: number;
}

/** Which owner toggle controls each notification type (null = always on). */
const TOGGLE: Record<NotificationType, SettingKey | null> = {
  new_booking: 'notify_new_booking',
  confirmed: 'notify_new_booking',
  payment_submitted: 'notify_payment',
  cancelled: 'notify_cancellation',
  rescheduled: 'notify_cancellation',
  contact_request: null,
  refund_due: null,
};

/** In-app notification (live over Socket.IO) + Expo push to every registered device. Never throws. */
export function notifyOwner(n: { type: NotificationType; title: string; body?: string; bookingId?: number | null }) {
  try {
    const toggle = TOGGLE[n.type];
    if (toggle && !getBool(toggle)) return;
    const t = tid();
    const id = run(
      'INSERT INTO notifications (tenant_id, type, title, body, booking_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      t,
      n.type,
      n.title.slice(0, 120),
      (n.body ?? '').slice(0, 300),
      n.bookingId ?? null,
      Date.now(),
    ).lastId;
    emitChange(t, { kind: 'notification', bookingId: n.bookingId ?? null, notificationId: id });
    void sendPush(t, { title: n.title, body: n.body ?? '', data: { notificationId: id, bookingId: n.bookingId ?? null, type: n.type } });
  } catch (err) {
    console.error('[notify] failed', err);
  }
}

export const listNotifications = (limit = 50) =>
  all<Notification>('SELECT * FROM notifications WHERE tenant_id = ? ORDER BY id DESC LIMIT ?', tid(), limit);

export const unreadCount = () => get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE tenant_id = ? AND read_at IS NULL', tid())!.n;

export function markAllRead() {
  run('UPDATE notifications SET read_at = ? WHERE tenant_id = ? AND read_at IS NULL', Date.now(), tid());
  emitChange(tid(), { kind: 'notification' });
}

/* ---------------------------- Expo push ---------------------------- */

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
export const isExpoPushToken = (t: string) => /^Expo(nent)?PushToken\[[\w-]+\]$/.test(t);

/** Stores the Expo push token of one of the owner's devices (re-registering just refreshes it). */
export function savePushToken(ownerId: number, token: string, platform = '') {
  const now = Date.now();
  run(
    `INSERT INTO push_tokens (tenant_id, owner_id, token, platform, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET tenant_id = excluded.tenant_id, owner_id = excluded.owner_id, platform = excluded.platform, last_seen_at = excluded.last_seen_at`,
    tid(),
    ownerId,
    token,
    platform.slice(0, 20),
    now,
    now,
  );
}

export const removePushToken = (token: string) => run('DELETE FROM push_tokens WHERE tenant_id = ? AND token = ?', tid(), token);

/**
 * Sends through Expo's free push service, which forwards to FCM/APNs. Works
 * for development builds and release APKs (Expo Go on Android cannot receive
 * remote pushes; the app then relies on in-app notifications over Socket.IO).
 */
async function sendPush(tenantId: number, msg: { title: string; body: string; data: Record<string, unknown> }) {
  if (process.env.NODE_ENV === 'test') return;
  const tokens = all<{ token: string }>('SELECT token FROM push_tokens WHERE tenant_id = ?', tenantId).map((r) => r.token);
  if (!tokens.length) return;
  try {
    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(tokens.map((to) => ({ to, title: msg.title, body: msg.body, data: msg.data, sound: 'default', priority: 'high', channelId: 'bookings' }))),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: { status: string; details?: { error?: string } }[] };
    json.data?.forEach((ticket, i) => {
      if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') run('DELETE FROM push_tokens WHERE token = ?', tokens[i]!);
    });
    if (!res.ok) console.warn(`[push] Expo push service answered ${res.status}`);
  } catch (err) {
    console.warn('[push] send failed', (err as Error).message);
  }
}
