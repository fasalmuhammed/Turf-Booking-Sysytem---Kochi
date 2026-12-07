import { all, run } from '../database/index.js';
import { tid } from '../tenant.js';
import { emitChange } from './notifications/events.js';

export type Actor = 'customer' | 'owner' | 'system';

export interface Activity {
  id: number;
  booking_id: number | null;
  actor: Actor;
  actor_id: number | null;
  action: string;
  details: string;
  created_at: number;
}

/** Audit trail for every booking and payment change (who, what, when). */
export function logActivity(bookingId: number | null, actor: Actor, actorId: number | null, action: string, details = '') {
  run(
    'INSERT INTO activity_log (tenant_id, booking_id, actor, actor_id, action, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    tid(),
    bookingId,
    actor,
    actorId,
    action,
    details.slice(0, 500),
    Date.now(),
  );
  emitChange(tid(), { kind: action.startsWith('payment') || action === 'refunded' ? 'payment' : 'booking', action, bookingId });
}

export const activityForBooking = (bookingId: number) =>
  all<Activity>('SELECT * FROM activity_log WHERE tenant_id = ? AND booking_id = ? ORDER BY id', tid(), bookingId);
