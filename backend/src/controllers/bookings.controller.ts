import type { Request, Response } from 'express';
import { activityForBooking } from '../services/activity.js';
import {
  balanceDue,
  cancelBooking,
  cancellationCheck,
  createManualBooking,
  listBookings,
  markCompleted,
  paymentsForBooking,
  recordPayment,
  recordRefund,
  rescheduleBooking,
  type BookingFilters,
} from '../services/booking/bookings.js';
import { customerForManualBooking, displayName, getCustomerByPhone } from '../services/booking/customers.js';
import { quote } from '../services/booking/pricing.js';
import * as effects from '../services/effects.js';
import { ops } from '../services/settings.js';
import { sendConfirmation } from '../services/whatsapp/bot/messages.js';
import { normalizePhone } from '../utils/misc.js';
import { body, bool, date, InputError, int, reqInt, str } from '../utils/validate.js';
import { findGround } from '../services/grounds.js';
import { bookingJson, idem, mustBooking, ownerId, paymentJson, turfParam } from './helpers.js';

const FILTERS = ['all', 'confirmed', 'pending', 'completed', 'cancelled'] as const;

export function list(req: Request, res: Response) {
  const q = req.query;
  const status = String(q.status ?? 'all') as BookingFilters['status'];
  if (!FILTERS.includes(status as (typeof FILTERS)[number])) throw new InputError('Unknown filter.');
  const f: BookingFilters = { status, search: String(q.q ?? '').slice(0, 60), limit: 200 };
  if (q.date) f.date = date(q.date);
  res.json({ bookings: listBookings(f).map(bookingJson) });
}

export function detail(req: Request, res: Response) {
  const b = mustBooking(req.params.id);
  res.json({
    booking: bookingJson(b),
    payments: paymentsForBooking(b.id).map(paymentJson),
    activity: activityForBooking(b.id),
    can: {
      cancel: cancellationCheck(b, 'owner').allowed,
      reschedule: ['pending_payment', 'pending_verification', 'confirmed'].includes(b.status),
      complete: b.status === 'confirmed',
      recordPayment: ['pending_payment', 'pending_verification', 'confirmed', 'completed'].includes(b.status) && balanceDue(b) > 0,
      refund: b.amount_paid > 0 && b.payment_status !== 'refunded' && b.status === 'cancelled',
    },
  });
}

export function priceQuote(req: Request, res: Response) {
  const q = body(req.query);
  const turfId = turfParam(q.turf);
  if (turfId && !findGround(turfId)) throw new InputError('Unknown ground.');
  res.json(quote(ops(turfId), reqInt(q, 'start', { min: 0, max: 2880 }), reqInt(q, 'slots', { min: 1, max: 12 }), q.date ? date(q.date) : undefined));
}

export function customerLookup(req: Request, res: Response) {
  const phone = normalizePhone(String(req.query.phone ?? ''));
  const c = phone ? getCustomerByPhone(phone) : undefined;
  res.json({ phone, name: c ? displayName(c) : '' });
}

/** Manual booking (walk-in / phone call) made by the owner in the app. */
export async function create(req: Request, res: Response) {
  const b = body(req.body);
  const day = date(b.date);
  const start = reqInt(b, 'start', { min: 0, max: 2880, label: 'Start time' });
  const slots = reqInt(b, 'slots', { min: 1, max: 12, label: 'Duration' });
  const name = str(b, 'name', { max: 60, required: true, label: 'Customer name' });
  const phone = normalizePhone(str(b, 'phone', { max: 20, required: true, label: 'Phone number' }));
  if (!phone) throw new InputError('Enter a valid 10-digit mobile number.');
  const paidNow = int(b, 'paid', { min: 0, max: 100000, label: 'Amount received' }) ?? 0;
  const method = str(b, 'method', { max: 20 }) || 'cash';
  if (!['cash', 'upi', 'card', 'other'].includes(method)) throw new InputError('Unknown payment method.');
  const customer = customerForManualBooking(phone, name);
  let booking = createManualBooking({
    customerId: customer.id,
    date: day,
    start,
    slots,
    name,
    phone,
    notes: str(b, 'notes', { max: 500 }),
    ownerId: ownerId(req),
    turfId: turfParam(b.turfId),
    sport: str(b, 'sport', { max: 30 }),
  });
  if (paidNow > 0) {
    booking = recordPayment(booking.id, {
      amount: Math.min(paidNow, booking.total_amount),
      method,
      idempotencyKey: idem(req),
      actor: 'owner',
      actorId: ownerId(req),
    }).booking;
  }
  if (bool(b, 'sendWhatsApp', true)) await sendConfirmation(booking);
  res.status(201).json({ booking: bookingJson(booking) });
}

export async function cancel(req: Request, res: Response) {
  const b0 = mustBooking(req.params.id);
  const b = body(req.body);
  const booking = cancelBooking(b0.id, { by: 'owner', actorId: ownerId(req), reason: str(b, 'reason', { max: 200 }) });
  await effects.onCancelled(booking, 'owner', bool(b, 'notifyCustomer', true));
  res.json({ booking: bookingJson(booking) });
}

export async function reschedule(req: Request, res: Response) {
  const b0 = mustBooking(req.params.id);
  const b = body(req.body);
  const { booking } = rescheduleBooking(b0.id, date(b.date), reqInt(b, 'start', { min: 0, max: 2880 }), { by: 'owner', actorId: ownerId(req) });
  await effects.onRescheduled(booking, 'owner', bool(b, 'notifyCustomer', true));
  res.json({ booking: bookingJson(booking) });
}

export function complete(req: Request, res: Response) {
  res.json({ booking: bookingJson(markCompleted(mustBooking(req.params.id).id, ownerId(req))) });
}

/** Cash/UPI received at the venue (balance or full amount). */
export async function addPayment(req: Request, res: Response) {
  const b0 = mustBooking(req.params.id);
  const b = body(req.body);
  const method = str(b, 'method', { max: 20 }) || 'cash';
  if (!['cash', 'upi', 'card', 'other'].includes(method)) throw new InputError('Unknown payment method.');
  const result = recordPayment(b0.id, {
    amount: reqInt(b, 'amount', { min: 1, max: 100000, label: 'Amount' }),
    method,
    reference: str(b, 'reference', { max: 64 }),
    idempotencyKey: idem(req),
    actor: 'owner',
    actorId: ownerId(req),
  });
  await effects.onPaymentVerified(result);
  res.json({ booking: bookingJson(result.booking), duplicate: result.duplicate });
}

export async function refund(req: Request, res: Response) {
  const b0 = mustBooking(req.params.id);
  const b = body(req.body);
  const amount = reqInt(b, 'amount', { min: 1, max: 100000, label: 'Refund amount' });
  const booking = recordRefund(b0.id, amount, str(b, 'reference', { max: 64 }), ownerId(req));
  await effects.onRefunded(booking, amount);
  res.json({ booking: bookingJson(booking) });
}
