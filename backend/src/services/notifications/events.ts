import { EventEmitter } from 'node:events';

/**
 * In-process change bus. Services report what changed; the Socket.IO layer
 * (src/sockets) turns each change into named events for the owner app, so
 * WhatsApp bookings, payments and blocks appear on the owner's phone at once.
 */
export interface ChangeEvent {
  kind: 'booking' | 'payment' | 'slots' | 'settings' | 'notification';
  /** the audit action behind the change, e.g. 'held', 'confirmed', 'payment_submitted' */
  action?: string;
  bookingId?: number | null;
  notificationId?: number;
}

const bus = new EventEmitter();
bus.setMaxListeners(0);

export function emitChange(tenantId: number, e: ChangeEvent) {
  bus.emit('change', tenantId, e);
}

export function onAnyChange(fn: (tenantId: number, e: ChangeEvent) => void): () => void {
  bus.on('change', fn);
  return () => bus.off('change', fn);
}

/** Named Socket.IO events the owner app listens to. */
export type SocketEventName =
  | 'booking:created'
  | 'booking:updated'
  | 'booking:confirmed'
  | 'booking:cancelled'
  | 'slot:updated'
  | 'payment:submitted'
  | 'payment:verified'
  | 'dashboard:updated'
  | 'notification:new'
  | 'settings:updated';

const BY_ACTION: Record<string, SocketEventName> = {
  held: 'booking:created',
  created: 'booking:created',
  confirmed: 'booking:confirmed',
  cancelled: 'booking:cancelled',
  hold_expired: 'booking:cancelled',
  released: 'booking:cancelled',
  payment_submitted: 'payment:submitted',
  payment_proof_added: 'payment:submitted',
  payment_verified: 'payment:verified',
};

/** Which named events one change produces (always ends with dashboard:updated where totals may move). */
export function socketEventsFor(e: ChangeEvent): SocketEventName[] {
  switch (e.kind) {
    case 'notification':
      return e.notificationId ? ['notification:new'] : [];
    case 'settings':
      return ['settings:updated', 'slot:updated', 'dashboard:updated'];
    case 'slots':
      return ['slot:updated', 'dashboard:updated'];
    case 'booking':
    case 'payment': {
      const named = BY_ACTION[e.action ?? ''] ?? 'booking:updated';
      // specific event first, then the generic ones every screen can refresh on
      const out: SocketEventName[] = named === 'booking:updated' ? [named] : [named, 'booking:updated'];
      return [...out, 'slot:updated', 'dashboard:updated'];
    }
  }
}
