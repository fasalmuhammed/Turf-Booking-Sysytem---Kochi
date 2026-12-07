import { EventEmitter } from 'node:events';

/**
 * In-process change bus. The owner app keeps a server-sent-events stream open
 * and refreshes whatever it is showing when its tenant's data changes, so
 * WhatsApp bookings, payments and blocks appear on the owner's phone at once.
 */
export interface ChangeEvent {
  kind: 'booking' | 'payment' | 'slots' | 'settings' | 'notification';
  bookingId?: number | null;
}

const bus = new EventEmitter();
bus.setMaxListeners(0);

export function emitChange(tenantId: number, e: ChangeEvent) {
  bus.emit(`t:${tenantId}`, e);
}

export function onChange(tenantId: number, fn: (e: ChangeEvent) => void): () => void {
  bus.on(`t:${tenantId}`, fn);
  return () => bus.off(`t:${tenantId}`, fn);
}
