import webpush from 'web-push';
import { config } from '../config.js';
import { all, get, run } from '../db/index.js';
import { tid } from '../tenant.js';
import { emitChange } from './events.js';
import { getBool, type SettingKey } from './settings.js';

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

/** In-app notification + Web Push to every device the owner enabled. Never throws. */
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
    emitChange(t, { kind: 'notification', bookingId: n.bookingId ?? null });
    void sendPush(t, { id, title: n.title, body: n.body ?? '', url: n.bookingId ? `/app/#/bookings/${n.bookingId}` : '/app/#/home' });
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

/* ------------------------------- Web Push ------------------------------ */

let vapid: { publicKey: string; privateKey: string } | null = null;

/** VAPID keys from .env, or generated once and stored in the database. */
export function vapidKeys() {
  if (vapid) return vapid;
  if (config.push.publicKey && config.push.privateKey) {
    vapid = { publicKey: config.push.publicKey, privateKey: config.push.privateKey };
  } else {
    const row = get<{ value: string }>("SELECT value FROM app_kv WHERE key = 'vapid'");
    if (row) vapid = JSON.parse(row.value) as { publicKey: string; privateKey: string };
    else {
      vapid = webpush.generateVAPIDKeys();
      run("INSERT INTO app_kv (key, value) VALUES ('vapid', ?)", JSON.stringify(vapid));
    }
  }
  webpush.setVapidDetails(config.push.subject, vapid.publicKey, vapid.privateKey);
  return vapid;
}

export function savePushSubscription(ownerId: number, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  run(
    `INSERT INTO push_subscriptions (tenant_id, owner_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET tenant_id = excluded.tenant_id, owner_id = excluded.owner_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    tid(),
    ownerId,
    sub.endpoint,
    sub.keys.p256dh,
    sub.keys.auth,
    Date.now(),
  );
}

export const removePushSubscription = (endpoint: string) => run('DELETE FROM push_subscriptions WHERE tenant_id = ? AND endpoint = ?', tid(), endpoint);

async function sendPush(tenantId: number, payload: Record<string, unknown>) {
  if (process.env.NODE_ENV === 'test') return;
  const subs = all<{ endpoint: string; p256dh: string; auth: string }>('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE tenant_id = ?', tenantId);
  if (!subs.length) return;
  vapidKeys();
  await Promise.all(
    subs.map((s) =>
      webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600 }).catch((err: { statusCode?: number }) => {
        if (err.statusCode === 404 || err.statusCode === 410) run('DELETE FROM push_subscriptions WHERE endpoint = ?', s.endpoint);
        else console.warn('[push] send failed', err.statusCode ?? err);
      }),
    ),
  );
}
