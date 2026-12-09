import { all, get, run, tx } from '../../database/index.js';
import { slotUnits } from '../../database/units.js';
import { tid } from '../../tenant.js';
import type { Booking, BookingStatus, Payment, PaymentStatus } from '../../types.js';
import { addDays, today, toEpoch } from '../../utils/time.js';
import { logActivity, type Actor } from '../activity.js';
import { holdLapsed, isRangeBookable, isWithinBookingWindow } from './availability.js';
import { quote } from './pricing.js';
import { getBool, getNumber, ops } from '../settings.js';
import { groundOrDefault, sportsOf } from '../grounds.js';
import { nextBookingCode } from '../tenants.js';

export class BookingError extends Error {
  constructor(
    message: string,
    public code: 'unavailable' | 'invalid' | 'not_allowed' | 'not_found',
  ) {
    super(message);
  }
}

export interface BookingView extends Booking {
  turf_name: string;
  turf_short: string;
  sports: string;
  customer_phone: string;
}

const VIEW = `
  SELECT b.*, t.name AS turf_name, t.short_name AS turf_short, t.sports, c.phone AS customer_phone
    FROM bookings b
    JOIN turfs t ON t.id = b.turf_id
    JOIN customers c ON c.id = b.customer_id`;

export const getBooking = (id: number) => get<BookingView>(`${VIEW} WHERE b.tenant_id = ? AND b.id = ?`, tid(), id);
export const getBookingByCode = (code: string) =>
  get<BookingView>(`${VIEW} WHERE b.tenant_id = ? AND b.code = ?`, tid(), code.trim().toUpperCase());

function mustGet(id: number): BookingView {
  const b = getBooking(id);
  if (!b) throw new BookingError('Booking not found.', 'not_found');
  return b;
}

export const bookingStartMs = (b: Pick<Booking, 'date' | 'start_minute'>) => toEpoch(b.date, b.start_minute);
export const bookingEndMs = (b: Pick<Booking, 'date' | 'end_minute'>) => toEpoch(b.date, b.end_minute);

/** Amount the customer must pay now: the advance before confirmation, the balance after. */
export function amountDue(b: Pick<Booking, 'status' | 'advance_amount' | 'amount_paid' | 'total_amount'>): number {
  const target = ['held', 'pending_payment', 'pending_verification', 'expired'].includes(b.status) ? b.advance_amount : b.total_amount;
  return Math.max(0, target - b.amount_paid);
}

export const balanceDue = (b: Pick<Booking, 'total_amount' | 'amount_paid'>) => Math.max(0, b.total_amount - b.amount_paid);

const pendingClaim = (bookingId: number) =>
  get<Payment>("SELECT * FROM payments WHERE tenant_id = ? AND booking_id = ? AND status = 'pending'", tid(), bookingId);

function derivePaymentStatus(bookingId: number, paid: number, total: number, current: PaymentStatus): PaymentStatus {
  if (current === 'refunded') return 'refunded';
  if (paid > 0 && paid >= total) return 'paid';
  if (paid > 0) return 'partially_paid';
  if (pendingClaim(bookingId)) return 'pending_verification';
  const last = get<{ status: string }>(
    "SELECT status FROM payments WHERE tenant_id = ? AND booking_id = ? AND kind <> 'refund' ORDER BY id DESC LIMIT 1",
    tid(),
    bookingId,
  );
  return last?.status === 'rejected' ? 'rejected' : 'unpaid';
}

/* ------------------------------ Slot locks ----------------------------- */

/** Claims the booking's 30-minute units. The primary key makes overlapping bookings impossible. */
function takeLocks(b: Pick<Booking, 'id' | 'turf_id' | 'date' | 'start_minute' | 'end_minute'>) {
  for (const unit of slotUnits(b.date, b.start_minute, b.end_minute)) {
    try {
      run('INSERT INTO slot_locks (turf_id, unit, tenant_id, booking_id) VALUES (?, ?, ?, ?)', b.turf_id, unit, tid(), b.id);
    } catch (err) {
      if (String((err as Error).message).includes('UNIQUE')) throw new BookingError('That slot has just been booked.', 'unavailable');
      throw err;
    }
  }
}

const releaseLocks = (bookingId: number) => run('DELETE FROM slot_locks WHERE booking_id = ?', bookingId);

/* ------------------------------- Holds -------------------------------- */

/** Expires lapsed holds and frees their slots. Safe to call often (runs inside other transactions too). */
export function expireLapsedHolds(nowMs = Date.now()): BookingView[] {
  return tx(() => {
    const rows = all<BookingView>(
      `${VIEW} WHERE b.tenant_id = ? AND b.status IN ('held','pending_payment') AND b.hold_expires_at IS NOT NULL AND b.hold_expires_at <= ?`,
      tid(),
      nowMs,
    );
    for (const b of rows) {
      run("UPDATE bookings SET status = 'expired', updated_at = ? WHERE id = ?", nowMs, b.id);
      releaseLocks(b.id);
      logActivity(b.id, 'system', null, 'hold_expired', `${b.status} hold lapsed`);
    }
    return rows;
  });
}

export const MAX_OPEN_REQUESTS = 2;

export interface HoldInput {
  customerId: number;
  date: string;
  start: number;
  slots: number;
  name: string;
  phone: string;
  /** ground (default: the first) and the sport picked on it */
  turfId?: number;
  sport?: string;
  nowMs?: number;
}

/** The sport to store: one the ground offers, else '' (not asked). */
function sportFor(turf: { sports: string }, sport?: string): string {
  if (!sport) return '';
  return sportsOf(turf).find((s) => s.toLowerCase() === sport.trim().toLowerCase()) ?? '';
}

/**
 * WhatsApp: reserves a slot while the customer reviews the summary and pays.
 * Any earlier hold of this customer is released first (one hold at a time).
 */
export function createHold(input: HoldInput): BookingView {
  const nowMs = input.nowMs ?? Date.now();
  const id = tx(() => {
    expireLapsedHolds(nowMs);
    const turf = groundOrDefault(input.turfId);
    const o = ops(turf.id);
    if (!Number.isInteger(input.slots) || input.slots < 1 || input.slots > o.maxSlots) throw new BookingError('Invalid duration.', 'invalid');
    if (!isWithinBookingWindow(input.date, nowMs)) throw new BookingError('That date is outside the booking window.', 'invalid');

    for (const prev of all<{ id: number }>("SELECT id FROM bookings WHERE tenant_id = ? AND customer_id = ? AND status = 'held'", tid(), input.customerId)) {
      releaseBooking(prev.id, 'Released (customer picked another slot)', nowMs);
    }
    const open = get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM bookings WHERE tenant_id = ? AND customer_id = ? AND status IN ('pending_payment','pending_verification')",
      tid(),
      input.customerId,
    )!.n;
    if (open >= MAX_OPEN_REQUESTS) {
      throw new BookingError('You already have bookings waiting for payment. Please complete or cancel them first.', 'not_allowed');
    }

    const end = input.start + input.slots * o.slot;
    const check = isRangeBookable(input.date, input.start, end, { nowMs, turfId: turf.id });
    if (!check.ok) throw new BookingError(check.reason, 'unavailable');
    const q = quote(o, input.start, input.slots, input.date);
    const newId = run(
      `INSERT INTO bookings (tenant_id, code, turf_id, customer_id, date, start_minute, end_minute, contact_name, contact_phone, sport,
                             total_amount, discount_amount, price_note, advance_amount, status, payment_status, hold_expires_at,
                             source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'held', 'unpaid', ?, 'whatsapp', ?, ?)`,
      tid(),
      nextBookingCode(),
      turf.id,
      input.customerId,
      input.date,
      input.start,
      end,
      input.name,
      input.phone,
      sportFor(turf, input.sport),
      q.total,
      q.discount,
      q.note,
      q.advance,
      nowMs + o.holdMinutes * 60_000,
      nowMs,
      nowMs,
    ).lastId;
    takeLocks({ id: newId, turf_id: turf.id, date: input.date, start_minute: input.start, end_minute: end });
    logActivity(newId, 'customer', input.customerId, 'held', `Slot held for ${o.holdMinutes} min`);
    return newId;
  });
  return getBooking(id)!;
}

/** Adds the next slot to a held booking if it is free. Returns null when it can't be extended. */
export function extendHold(bookingId: number, customerId: number, nowMs = Date.now()): BookingView | null {
  return tx(() => {
    const b = mustGet(bookingId);
    if (b.customer_id !== customerId || b.status !== 'held' || holdLapsed(b, nowMs)) return null;
    const o = ops(b.turf_id);
    const slots = (b.end_minute - b.start_minute) / o.slot;
    if (slots >= o.maxSlots) return null;
    const newEnd = b.end_minute + o.slot;
    if (!isRangeBookable(b.date, b.end_minute, newEnd, { nowMs, excludeBookingId: b.id, ignoreLeadTime: true, turfId: b.turf_id }).ok) return null;
    const q = quote(o, b.start_minute, slots + 1, b.date);
    run(
      'UPDATE bookings SET end_minute = ?, total_amount = ?, discount_amount = ?, price_note = ?, advance_amount = ?, updated_at = ? WHERE id = ?',
      newEnd,
      q.total,
      q.discount,
      q.note,
      q.advance,
      nowMs,
      b.id,
    );
    takeLocks({ ...b, start_minute: b.end_minute, end_minute: newEnd });
    return getBooking(b.id)!;
  });
}

/** Frees a booking that was never paid (customer changed slot / cancelled at the summary). */
export function releaseBooking(bookingId: number, reason: string, nowMs = Date.now()) {
  tx(() => {
    const b = mustGet(bookingId);
    if (b.status !== 'held' && b.status !== 'pending_payment') return;
    run("UPDATE bookings SET status = 'expired', cancel_reason = ?, hold_expires_at = NULL, updated_at = ? WHERE id = ?", reason, nowMs, b.id);
    releaseLocks(b.id);
    logActivity(b.id, 'customer', b.customer_id, 'released', reason);
  });
}

/** Re-reserves an expired booking if its slot is still free (late payment / "I paid" after expiry). */
function reviveIfPossible(b: BookingView, nowMs: number): boolean {
  if (b.status !== 'expired') return true;
  if (!isRangeBookable(b.date, b.start_minute, b.end_minute, { nowMs, excludeBookingId: b.id, ignoreLeadTime: true, turfId: b.turf_id }).ok) return false;
  takeLocks(b);
  run("UPDATE bookings SET status = 'pending_payment', updated_at = ? WHERE id = ?", nowMs, b.id);
  logActivity(b.id, 'system', null, 'revived', 'Expired hold restored');
  return true;
}

/* ------------------------------ Payment flow --------------------------- */

/**
 * Customer tapped "Pay": the request becomes a booking awaiting payment. With
 * no advance configured the booking is confirmed straight away (pay at venue).
 */
export function requestPayment(bookingId: number, nowMs = Date.now()): { booking: BookingView; confirmedNow: boolean } {
  return tx(() => {
    const b = mustGet(bookingId);
    if (b.status === 'pending_payment') return { booking: b, confirmedNow: false };
    if (b.status !== 'held') throw new BookingError('This booking is no longer on hold. Please pick a slot again.', 'not_allowed');
    if (holdLapsed(b, nowMs)) {
      expireLapsedHolds(nowMs);
      throw new BookingError('Your hold expired. Please pick a slot again.', 'not_allowed');
    }
    if (b.advance_amount <= 0) {
      run(
        "UPDATE bookings SET status = 'confirmed', hold_expires_at = NULL, confirmed_at = ?, updated_at = ? WHERE id = ?",
        nowMs,
        nowMs,
        b.id,
      );
      logActivity(b.id, 'customer', b.customer_id, 'confirmed', 'No advance required');
      return { booking: getBooking(b.id)!, confirmedNow: true };
    }
    run("UPDATE bookings SET status = 'pending_payment', updated_at = ? WHERE id = ?", nowMs, b.id);
    logActivity(b.id, 'customer', b.customer_id, 'payment_requested', `Advance ₹${b.advance_amount}`);
    return { booking: getBooking(b.id)!, confirmedNow: false };
  });
}

export interface SubmitInput {
  reference?: string;
  mediaId?: string;
  mediaFile?: string;
}

/**
 * Customer sent a UPI reference or screenshot. The slot stays reserved while
 * the owner verifies; nothing is marked paid until then.
 */
export function submitPayment(bookingId: number, input: SubmitInput, nowMs = Date.now()): { booking: BookingView; payment: Payment; duplicate: boolean } {
  return tx(() => {
    const b = mustGet(bookingId);
    const reference = (input.reference ?? '').trim().slice(0, 64);
    if (!reference && !input.mediaId && !input.mediaFile) throw new BookingError('Please send the UPI reference number or a screenshot.', 'invalid');

    const existing = pendingClaim(b.id);
    if (existing) {
      const same = (reference && existing.reference === reference) || (input.mediaId && existing.media_id === input.mediaId);
      if (!same) {
        run(
          `UPDATE payments SET reference = CASE WHEN ? <> '' THEN ? ELSE reference END,
                  media_id = CASE WHEN ? <> '' THEN ? ELSE media_id END,
                  media_file = CASE WHEN ? <> '' THEN ? ELSE media_file END WHERE id = ?`,
          reference,
          reference,
          input.mediaId ?? '',
          input.mediaId ?? '',
          input.mediaFile ?? '',
          input.mediaFile ?? '',
          existing.id,
        );
        logActivity(b.id, 'customer', b.customer_id, 'payment_proof_added', reference || 'screenshot');
      }
      return { booking: getBooking(b.id)!, payment: get<Payment>('SELECT * FROM payments WHERE id = ?', existing.id)!, duplicate: Boolean(same) };
    }

    if (b.status === 'held' || (b.status === 'pending_payment' && holdLapsed(b, nowMs)) || b.status === 'expired') {
      if (holdLapsed(b, nowMs)) {
        run("UPDATE bookings SET status = 'expired', updated_at = ? WHERE id = ?", nowMs, b.id);
        releaseLocks(b.id);
        b.status = 'expired';
      }
      if (!reviveIfPossible(b, nowMs)) {
        throw new BookingError('Sorry, your hold expired and the slot was taken. If you already paid, the turf will refund you.', 'unavailable');
      }
    } else if (b.status !== 'pending_payment' && b.status !== 'confirmed') {
      throw new BookingError('This booking can no longer accept payments.', 'not_allowed');
    }

    const due = amountDue(getBooking(b.id)!);
    if (due <= 0) throw new BookingError('Nothing is due for this booking.', 'not_allowed');
    const kind = b.status === 'confirmed' ? 'balance' : 'advance';
    const pid = run(
      `INSERT INTO payments (tenant_id, booking_id, amount, method, kind, reference, media_id, media_file, status, created_at)
       VALUES (?, ?, ?, 'upi', ?, ?, ?, ?, 'pending', ?)`,
      tid(),
      b.id,
      due,
      kind,
      reference,
      input.mediaId ?? '',
      input.mediaFile ?? '',
      nowMs,
    ).lastId;
    if (kind === 'advance') {
      run(
        "UPDATE bookings SET status = 'pending_verification', payment_status = 'pending_verification', updated_at = ? WHERE id = ?",
        nowMs,
        b.id,
      );
    } else {
      run("UPDATE bookings SET payment_status = 'pending_verification', updated_at = ? WHERE id = ?", nowMs, b.id);
    }
    logActivity(b.id, 'customer', b.customer_id, 'payment_submitted', reference ? `UPI ref ${reference}` : 'Screenshot');
    return { booking: getBooking(b.id)!, payment: get<Payment>('SELECT * FROM payments WHERE id = ?', pid)!, duplicate: false };
  });
}

export interface PaymentResult {
  booking: BookingView;
  payment: Payment;
  confirmedNow: boolean;
  /** money arrived but the slot had been lost meanwhile → refund due */
  conflict: boolean;
  duplicate: boolean;
}

/** Applies a verified amount to a booking, confirming it once the advance is covered. */
function applyVerified(b: BookingView, payment: Payment, nowMs: number, actor: Actor, actorId: number | null): PaymentResult {
  const paid = b.amount_paid + payment.amount;
  let status: BookingStatus = b.status;
  let confirmedNow = false;
  let conflict = false;
  let refundDue = b.refund_due;

  if (['held', 'pending_payment', 'pending_verification', 'expired'].includes(b.status) && paid >= b.advance_amount) {
    if (reviveIfPossible(b, nowMs)) {
      status = 'confirmed';
      confirmedNow = true;
    } else {
      status = 'cancelled';
      conflict = true;
      refundDue = paid;
    }
  } else if (b.status === 'expired') {
    status = reviveIfPossible(b, nowMs) ? 'pending_payment' : 'expired';
  } else if (b.status === 'cancelled') {
    refundDue = b.refund_due + payment.amount;
  }

  run(
    `UPDATE bookings SET amount_paid = ?, status = ?, refund_due = ?,
            hold_expires_at = CASE WHEN ? = 'pending_payment' THEN hold_expires_at ELSE NULL END,
            cancel_reason = CASE WHEN ? THEN 'Slot was taken before the payment was verified' ELSE cancel_reason END,
            cancelled_at = CASE WHEN ? THEN ? ELSE cancelled_at END,
            confirmed_at = CASE WHEN ? THEN ? ELSE confirmed_at END, updated_at = ?
      WHERE id = ?`,
    paid,
    status,
    refundDue,
    status,
    conflict,
    conflict,
    nowMs,
    confirmedNow,
    nowMs,
    nowMs,
    b.id,
  );
  if (conflict) releaseLocks(b.id);
  run('UPDATE bookings SET payment_status = ? WHERE id = ?', derivePaymentStatus(b.id, paid, b.total_amount, b.payment_status), b.id);
  logActivity(b.id, actor, actorId, 'payment_verified', `₹${payment.amount} ${payment.kind} via ${payment.method}${payment.reference ? ` (${payment.reference})` : ''}`);
  if (confirmedNow) logActivity(b.id, actor, actorId, 'confirmed', '');
  if (conflict) logActivity(b.id, 'system', null, 'cancelled', 'Slot lost before payment verification — refund due');
  return { booking: getBooking(b.id)!, payment: get<Payment>('SELECT * FROM payments WHERE id = ?', payment.id)!, confirmedNow, conflict, duplicate: false };
}

/** Owner verified a customer's payment submission. */
export function verifyPayment(paymentId: number, ownerId: number, nowMs = Date.now()): PaymentResult {
  return tx(() => {
    const p = get<Payment>('SELECT * FROM payments WHERE tenant_id = ? AND id = ?', tid(), paymentId);
    if (!p) throw new BookingError('Payment not found.', 'not_found');
    if (p.status === 'verified') return { booking: getBooking(p.booking_id)!, payment: p, confirmedNow: false, conflict: false, duplicate: true };
    if (p.status !== 'pending') throw new BookingError('This payment was already rejected.', 'not_allowed');
    run("UPDATE payments SET status = 'verified', verified_at = ?, verified_by = ? WHERE id = ?", nowMs, ownerId, p.id);
    return applyVerified(getBooking(p.booking_id)!, { ...p, status: 'verified' }, nowMs, 'owner', ownerId);
  });
}

/** Owner rejected a submission: the customer gets a fresh hold window to resubmit. */
export function rejectPayment(paymentId: number, ownerId: number, reason: string, nowMs = Date.now()): BookingView {
  return tx(() => {
    const p = get<Payment>('SELECT * FROM payments WHERE tenant_id = ? AND id = ?', tid(), paymentId);
    if (!p || p.status !== 'pending') throw new BookingError('This payment is not waiting for verification.', 'not_allowed');
    const why = reason.trim().slice(0, 200) || 'Payment could not be verified';
    run("UPDATE payments SET status = 'rejected', reject_reason = ?, verified_at = ?, verified_by = ? WHERE id = ?", why, nowMs, ownerId, p.id);
    const b = getBooking(p.booking_id)!;
    if (b.status === 'pending_verification') {
      run(
        "UPDATE bookings SET status = 'pending_payment', hold_expires_at = ?, updated_at = ? WHERE id = ?",
        nowMs + ops().holdMinutes * 60_000,
        nowMs,
        b.id,
      );
    }
    run('UPDATE bookings SET payment_status = ?, updated_at = ? WHERE id = ?', derivePaymentStatus(b.id, b.amount_paid, b.total_amount, b.payment_status), nowMs, b.id);
    logActivity(b.id, 'owner', ownerId, 'payment_rejected', why);
    return getBooking(b.id)!;
  });
}

export interface RecordInput {
  amount: number;
  method: string;
  reference?: string;
  /** client-generated key: retries of the same request never record twice */
  idempotencyKey?: string;
  /** gateway payment id (webhooks): one payment per provider id */
  providerId?: string;
  actor: Actor;
  actorId: number | null;
}

/** Records money received directly (cash/UPI at the venue, gateway webhook). */
export function recordPayment(bookingId: number, input: RecordInput, nowMs = Date.now()): PaymentResult {
  return tx(() => {
    const b = mustGet(bookingId);
    const dupe =
      (input.idempotencyKey &&
        get<Payment>('SELECT * FROM payments WHERE tenant_id = ? AND idempotency_key = ?', tid(), input.idempotencyKey)) ||
      (input.providerId && get<Payment>('SELECT * FROM payments WHERE tenant_id = ? AND provider_id = ?', tid(), input.providerId));
    if (dupe) return { booking: getBooking(dupe.booking_id)!, payment: dupe, confirmedNow: false, conflict: false, duplicate: true };

    const amount = Math.round(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new BookingError('Enter an amount greater than zero.', 'invalid');
    if (b.status === 'cancelled' && !input.providerId) throw new BookingError('This booking is cancelled.', 'not_allowed');
    const balance = balanceDue(b);
    if (!input.providerId && amount > balance) {
      throw new BookingError(balance === 0 ? 'This booking is already fully paid.' : `Only ₹${balance} is due on this booking.`, 'invalid');
    }
    const kind = b.amount_paid >= b.advance_amount && b.amount_paid > 0 ? 'balance' : 'advance';
    const pid = run(
      `INSERT INTO payments (tenant_id, booking_id, amount, method, kind, reference, status, provider_id, idempotency_key, created_at, verified_at, verified_by)
       VALUES (?, ?, ?, ?, ?, ?, 'verified', ?, ?, ?, ?, ?)`,
      tid(),
      b.id,
      amount,
      input.method.slice(0, 32),
      kind,
      (input.reference ?? '').slice(0, 64),
      input.providerId ?? '',
      input.idempotencyKey ?? null,
      nowMs,
      nowMs,
      input.actor === 'owner' ? input.actorId : null,
    ).lastId;
    // a direct payment settles any open claim for the same booking
    run("UPDATE payments SET status = 'rejected', reject_reason = 'Superseded by a recorded payment' WHERE booking_id = ? AND status = 'pending'", b.id);
    return applyVerified(b, get<Payment>('SELECT * FROM payments WHERE id = ?', pid)!, nowMs, input.actor, input.actorId);
  });
}

/** Owner paid money back to the customer. */
export function recordRefund(bookingId: number, amount: number, reference: string, ownerId: number, nowMs = Date.now()): BookingView {
  return tx(() => {
    const b = mustGet(bookingId);
    const amt = Math.round(amount);
    if (!(amt > 0) || amt > b.amount_paid) throw new BookingError(`Refund must be between ₹1 and ₹${b.amount_paid}.`, 'invalid');
    if (b.payment_status === 'refunded') throw new BookingError('This booking was already refunded.', 'not_allowed');
    run(
      `INSERT INTO payments (tenant_id, booking_id, amount, method, kind, reference, status, created_at, verified_at, verified_by)
       VALUES (?, ?, ?, 'refund', 'refund', ?, 'verified', ?, ?, ?)`,
      tid(),
      b.id,
      amt,
      reference.slice(0, 64),
      nowMs,
      nowMs,
      ownerId,
    );
    run("UPDATE bookings SET payment_status = 'refunded', refund_due = 0, updated_at = ? WHERE id = ?", nowMs, b.id);
    logActivity(b.id, 'owner', ownerId, 'refunded', `₹${amt}${reference ? ` (${reference})` : ''}`);
    return getBooking(b.id)!;
  });
}

/* ---------------------------- Owner bookings --------------------------- */

export interface ManualInput {
  customerId: number;
  date: string;
  start: number;
  slots: number;
  name: string;
  phone: string;
  notes?: string;
  ownerId: number;
  turfId?: number;
  sport?: string;
  nowMs?: number;
}

/** Phone-call / walk-in booking by the owner: confirmed immediately, same availability rules as WhatsApp. */
export function createManualBooking(input: ManualInput): BookingView {
  const nowMs = input.nowMs ?? Date.now();
  const id = tx(() => {
    expireLapsedHolds(nowMs);
    let turf;
    try {
      turf = groundOrDefault(input.turfId);
    } catch {
      throw new BookingError('Choose a ground.', 'invalid');
    }
    const o = ops(turf.id);
    if (!Number.isInteger(input.slots) || input.slots < 1 || input.slots > 12) throw new BookingError('Invalid duration.', 'invalid');
    const end = input.start + input.slots * o.slot;
    if (toEpoch(input.date, end) <= nowMs) throw new BookingError('That slot is already over.', 'invalid');
    const check = isRangeBookable(input.date, input.start, end, { nowMs, allowPast: true, turfId: turf.id });
    if (!check.ok) throw new BookingError(check.reason, 'unavailable');
    const q = quote(o, input.start, input.slots, input.date);
    const newId = run(
      `INSERT INTO bookings (tenant_id, code, turf_id, customer_id, date, start_minute, end_minute, contact_name, contact_phone, sport,
                             total_amount, discount_amount, price_note, advance_amount, status, payment_status, source, notes,
                             created_at, updated_at, confirmed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 'unpaid', 'owner', ?, ?, ?, ?)`,
      tid(),
      nextBookingCode(),
      turf.id,
      input.customerId,
      input.date,
      input.start,
      end,
      input.name,
      input.phone,
      sportFor(turf, input.sport),
      q.total,
      q.discount,
      q.note,
      q.advance,
      (input.notes ?? '').slice(0, 500),
      nowMs,
      nowMs,
      nowMs,
    ).lastId;
    takeLocks({ id: newId, turf_id: turf.id, date: input.date, start_minute: input.start, end_minute: end });
    logActivity(newId, 'owner', input.ownerId, 'created', 'Manual booking');
    return newId;
  });
  return getBooking(id)!;
}

/* ---------------------------- Cancellations ---------------------------- */

export type PolicyCheck = { allowed: true; refund: number } | { allowed: false; reason: string };

const CANCELLABLE: BookingStatus[] = ['held', 'pending_payment', 'pending_verification', 'confirmed'];

export function cancellationCheck(b: Booking, by: 'customer' | 'owner', nowMs = Date.now()): PolicyCheck {
  if (!CANCELLABLE.includes(b.status)) return { allowed: false, reason: `This booking is already ${b.status.replace('_', ' ')}.` };
  if (by === 'owner') return { allowed: true, refund: b.amount_paid };
  if (!getBool('allow_customer_cancel')) {
    return {
      allowed: false,
      reason: getBool('refund_on_cancel')
        ? 'Please contact the turf to cancel this booking.'
        : "Bookings can't be cancelled, and the advance is not refundable. For anything else, please contact the turf.",
    };
  }
  const cutoff = getNumber('cancel_cutoff_hours');
  if ((bookingStartMs(b) - nowMs) / 3_600_000 < cutoff) {
    return { allowed: false, reason: `Bookings can't be cancelled within ${cutoff} hour${cutoff === 1 ? '' : 's'} of the start time. Please contact the turf.` };
  }
  return { allowed: true, refund: getBool('refund_on_cancel') ? b.amount_paid : 0 };
}

export function cancelBooking(
  bookingId: number,
  opts: { by: 'customer' | 'owner'; actorId: number | null; reason?: string },
  nowMs = Date.now(),
): BookingView {
  return tx(() => {
    const b = mustGet(bookingId);
    const check = cancellationCheck(b, opts.by, nowMs);
    if (!check.allowed) throw new BookingError(check.reason, 'not_allowed');
    const reason = (opts.reason ?? '').trim().slice(0, 200) || (opts.by === 'customer' ? 'Cancelled by customer' : 'Cancelled by turf');
    run(
      `UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancel_reason = ?, refund_due = ?, hold_expires_at = NULL, updated_at = ? WHERE id = ?`,
      nowMs,
      reason,
      check.refund,
      nowMs,
      b.id,
    );
    run("UPDATE payments SET status = 'rejected', reject_reason = 'Booking cancelled' WHERE booking_id = ? AND status = 'pending'", b.id);
    run('UPDATE bookings SET payment_status = ? WHERE id = ?', derivePaymentStatus(b.id, b.amount_paid, b.total_amount, b.payment_status), b.id);
    releaseLocks(b.id);
    logActivity(b.id, opts.by, opts.actorId, 'cancelled', reason + (check.refund ? ` · refund due ₹${check.refund}` : ''));
    return getBooking(b.id)!;
  });
}

/* ----------------------------- Rescheduling ---------------------------- */

export function rescheduleCheck(b: Booking, by: 'customer' | 'owner', nowMs = Date.now()): PolicyCheck {
  if (!['pending_payment', 'pending_verification', 'confirmed'].includes(b.status)) {
    return { allowed: false, reason: `This booking is ${b.status.replace('_', ' ')} and can't be moved.` };
  }
  if (by === 'owner') return { allowed: true, refund: 0 };
  if (!getBool('allow_reschedule')) return { allowed: false, reason: 'Please contact the turf to change this booking.' };
  const max = getNumber('max_reschedules');
  if (b.reschedule_count >= max) return { allowed: false, reason: 'This booking has already been rescheduled. Please contact the turf.' };
  const cutoff = getNumber('reschedule_cutoff_hours');
  if ((bookingStartMs(b) - nowMs) / 3_600_000 < cutoff) {
    return { allowed: false, reason: `Bookings can only be changed up to ${cutoff} hours before the start time.` };
  }
  return { allowed: true, refund: 0 };
}

export function rescheduleBooking(
  bookingId: number,
  newDate: string,
  newStart: number,
  opts: { by: 'customer' | 'owner'; actorId: number | null },
  nowMs = Date.now(),
): { booking: BookingView; old: { date: string; start: number; end: number } } {
  return tx(() => {
    expireLapsedHolds(nowMs);
    const b = mustGet(bookingId);
    const check = rescheduleCheck(b, opts.by, nowMs);
    if (!check.allowed) throw new BookingError(check.reason, 'not_allowed');
    if (opts.by === 'customer' && !isWithinBookingWindow(newDate, nowMs)) throw new BookingError('That date is outside the booking window.', 'invalid');
    const o = ops(b.turf_id);
    const slots = Math.max(1, Math.round((b.end_minute - b.start_minute) / o.slot));
    const newEnd = newStart + slots * o.slot;
    const ok = isRangeBookable(newDate, newStart, newEnd, { nowMs, excludeBookingId: b.id, ignoreLeadTime: opts.by === 'owner', turfId: b.turf_id });
    if (!ok.ok) throw new BookingError(ok.reason, 'unavailable');
    const q = quote(o, newStart, slots, newDate);
    releaseLocks(b.id);
    run(
      `UPDATE bookings SET date = ?, start_minute = ?, end_minute = ?, total_amount = ?, discount_amount = ?, price_note = ?,
              reschedule_count = reschedule_count + ?, reminder_sent_at = NULL, updated_at = ?
        WHERE id = ?`,
      newDate,
      newStart,
      newEnd,
      q.total,
      q.discount,
      q.note,
      opts.by === 'customer' ? 1 : 0,
      nowMs,
      b.id,
    );
    takeLocks({ ...b, date: newDate, start_minute: newStart, end_minute: newEnd });
    run('UPDATE bookings SET payment_status = ? WHERE id = ?', derivePaymentStatus(b.id, b.amount_paid, q.total, b.payment_status), b.id);
    logActivity(b.id, opts.by, opts.actorId, 'rescheduled', `${b.date} ${b.start_minute} → ${newDate} ${newStart}`);
    return { booking: getBooking(b.id)!, old: { date: b.date, start: b.start_minute, end: b.end_minute } };
  });
}

/* ------------------------------ Completion ----------------------------- */

export function markCompleted(bookingId: number, ownerId: number, nowMs = Date.now()): BookingView {
  return tx(() => {
    const b = mustGet(bookingId);
    if (b.status !== 'confirmed') throw new BookingError('Only confirmed bookings can be marked completed.', 'not_allowed');
    run("UPDATE bookings SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", nowMs, nowMs, b.id);
    releaseLocks(b.id);
    logActivity(b.id, 'owner', ownerId, 'completed', '');
    return getBooking(b.id)!;
  });
}

/** Confirmed bookings whose end time has passed become completed. */
export function completeFinished(nowMs = Date.now()): number {
  return tx(() => {
    const rows = all<Booking>("SELECT * FROM bookings WHERE tenant_id = ? AND status = 'confirmed' AND date <= ?", tid(), addDays(today(nowMs), 1));
    let n = 0;
    for (const b of rows) {
      if (bookingEndMs(b) > nowMs) continue;
      run("UPDATE bookings SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", nowMs, nowMs, b.id);
      releaseLocks(b.id);
      n++;
    }
    return n;
  });
}

/* ------------------------------- Reminders ----------------------------- */

export function dueReminders(nowMs = Date.now()): BookingView[] {
  const windowMs = getNumber('reminder_hours_before') * 3_600_000;
  if (windowMs <= 0) return [];
  const t = today(nowMs);
  return all<BookingView>(
    `${VIEW} WHERE b.tenant_id = ? AND b.status = 'confirmed' AND b.reminder_sent_at IS NULL AND b.date BETWEEN ? AND ?`,
    tid(),
    addDays(t, -1),
    addDays(t, 2),
  ).filter((b) => {
    const start = bookingStartMs(b);
    // only remind for bookings made before the reminder window opened, so a
    // booking made 30 minutes before kick-off doesn't get a redundant reminder
    return start > nowMs && start - nowMs <= windowMs && start - (b.confirmed_at ?? 0) > windowMs / 2;
  });
}

/** Atomically claims a reminder; only the caller that gets `true` sends it (never twice, even across processes). */
export const claimReminder = (id: number, nowMs = Date.now()) =>
  run('UPDATE bookings SET reminder_sent_at = ? WHERE id = ? AND reminder_sent_at IS NULL', nowMs, id).changes === 1;

/* -------------------------------- Queries ------------------------------ */

export interface BookingFilters {
  status?: 'all' | 'confirmed' | 'pending' | 'completed' | 'cancelled';
  date?: string;
  from?: string;
  to?: string;
  search?: string;
  limit?: number;
}

export function listBookings(f: BookingFilters = {}): BookingView[] {
  const where = ['b.tenant_id = ?'];
  const params: unknown[] = [tid()];
  const search = f.search?.trim();
  switch (f.status) {
    case 'confirmed':
      where.push("b.status = 'confirmed'");
      break;
    case 'pending':
      where.push("b.status IN ('pending_payment','pending_verification')");
      break;
    case 'completed':
      where.push("b.status = 'completed'");
      break;
    case 'cancelled':
      where.push("b.status = 'cancelled'");
      break;
    default:
      // never-paid holds are not bookings yet; show them only when searched for
      if (!search) where.push("b.status NOT IN ('held','expired')");
  }
  if (f.date) {
    where.push('b.date = ?');
    params.push(f.date);
  }
  if (f.from) {
    where.push('b.date >= ?');
    params.push(f.from);
  }
  if (f.to) {
    where.push('b.date <= ?');
    params.push(f.to);
  }
  if (search) {
    const like = `%${search.replace(/[%_]/g, '')}%`;
    const digits = search.replace(/\D/g, '');
    where.push(`(b.code LIKE ? OR b.contact_name LIKE ? ${digits.length >= 3 ? 'OR b.contact_phone LIKE ? OR c.phone LIKE ?' : ''})`);
    params.push(like, like);
    if (digits.length >= 3) params.push(`%${digits}%`, `%${digits}%`);
  }
  params.push(Math.min(f.limit ?? 200, 500));
  const order = f.date || f.from ? 'b.date, b.start_minute' : 'b.date DESC, b.start_minute DESC';
  return all<BookingView>(`${VIEW} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`, ...params);
}

/** Upcoming bookings a customer can still act on. */
export function upcomingForCustomer(customerId: number, nowMs = Date.now()): BookingView[] {
  return all<BookingView>(
    `${VIEW} WHERE b.tenant_id = ? AND b.customer_id = ? AND b.date >= ?
       AND b.status IN ('pending_payment','pending_verification','confirmed')
     ORDER BY b.date, b.start_minute`,
    tid(),
    customerId,
    addDays(today(nowMs), -1),
  ).filter((b) => bookingEndMs(b) > nowMs);
}

export const paymentsForBooking = (bookingId: number) =>
  all<Payment>('SELECT * FROM payments WHERE tenant_id = ? AND booking_id = ? ORDER BY id', tid(), bookingId);

export const getPayment = (id: number) => get<Payment>('SELECT * FROM payments WHERE tenant_id = ? AND id = ?', tid(), id);
