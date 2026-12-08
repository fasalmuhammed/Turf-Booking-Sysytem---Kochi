import type { Request } from 'express';
import { STATUS_TEXT } from '../services/whatsapp/bot/messages.js';
import { amountDue, balanceDue, BookingError, getBooking, type BookingView } from '../services/booking/bookings.js';
import { sportsOf } from '../services/grounds.js';
import { id, InputError } from '../utils/validate.js';

/** Booking shape sent to the app (adds what screens need, hides internals). */
export function bookingJson(b: BookingView) {
  return {
    id: b.id,
    code: b.code,
    date: b.date,
    start: b.start_minute,
    end: b.end_minute,
    name: b.contact_name,
    phone: b.contact_phone,
    turfId: b.turf_id,
    /** short ground label ("7s") and full name */
    ground: b.turf_short || b.turf_name,
    groundName: b.turf_name,
    sport: b.sport || (sportsOf(b).length === 1 ? sportsOf(b)[0]! : ''),
    total: b.total_amount,
    discount: b.discount_amount,
    priceNote: b.price_note,
    advance: b.advance_amount,
    paid: b.amount_paid,
    balance: balanceDue(b),
    due: amountDue(b),
    status: b.status,
    statusText: STATUS_TEXT[b.status] ?? b.status,
    paymentStatus: b.payment_status,
    refundDue: b.refund_due,
    holdExpiresAt: b.hold_expires_at,
    source: b.source,
    notes: b.notes,
    cancelReason: b.cancel_reason,
    rescheduleCount: b.reschedule_count,
    createdAt: b.created_at,
  };
}

export type BookingJson = ReturnType<typeof bookingJson>;

/** Payment row for the app: never exposes the stored file name or WhatsApp media id. */
export function paymentJson<P extends { media_file?: string; media_id?: string; simulated?: number }>(p: P) {
  const { media_file, media_id, simulated, ...rest } = p;
  return { ...rest, hasProof: Boolean(media_file || media_id), simulated: Boolean(simulated) };
}

export function mustBooking(idParam: unknown): BookingView {
  const b = getBooking(id(idParam));
  if (!b) throw new BookingError('Booking not found.', 'not_found');
  return b;
}

export const ownerId = (req: Request) => req.owner!.id;

/** Optional ground id from a query or body value ("turf"/"turfId"); undefined = the first ground. */
export function turfParam(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new InputError('Unknown ground.');
  return n;
}

/** Optional Idempotency-Key header: retried requests (flaky mobile data) never double-record. */
export const idem = (req: Request) => {
  const k = req.header('idempotency-key')?.trim();
  return k && /^[\w-]{8,80}$/.test(k) ? k : undefined;
};
