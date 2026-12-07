/**
 * Side effects of booking events: owner notifications and customer WhatsApp
 * messages. Called after a state change has been committed, from the bot, the
 * owner API and the scheduler alike, so every path behaves the same.
 */
import {
  bookingDay,
  sendBalanceReceived,
  sendCancelledByOwner,
  sendConfirmation,
  sendHoldExpired,
  sendPaymentRejected,
  sendRefunded,
  sendRescheduledByOwner,
  sendSlotLost,
} from './whatsapp/bot/messages.js';
import { rupees } from '../utils/misc.js';
import { compactRange } from '../utils/time.js';
import type { BookingView, PaymentResult } from './booking/bookings.js';
import { notifyOwner } from './notifications/notifications.js';

const when = (b: BookingView) => `${bookingDay(b)} ${compactRange(b.start_minute, b.end_minute)}`;
const who = (b: BookingView) => b.contact_name || `+${b.contact_phone}`;

export function onPaymentRequested(b: BookingView) {
  notifyOwner({ type: 'new_booking', title: `New booking request · ${b.code}`, body: `${who(b)} · ${when(b)} · ${rupees(b.advance_amount)} advance pending`, bookingId: b.id });
}

export async function onConfirmedWithoutAdvance(b: BookingView) {
  notifyOwner({ type: 'new_booking', title: `New booking · ${b.code}`, body: `${who(b)} · ${when(b)} · pay at venue`, bookingId: b.id });
  await sendConfirmation(b);
}

export function onPaymentSubmitted(b: BookingView, amount: number) {
  notifyOwner({ type: 'payment_submitted', title: `Payment to verify · ${rupees(amount)}`, body: `${who(b)} · ${b.code} · ${when(b)}`, bookingId: b.id });
}

export async function onPaymentVerified(r: PaymentResult) {
  if (r.duplicate) return;
  const b = r.booking;
  if (r.conflict) {
    notifyOwner({ type: 'refund_due', title: `Refund due · ${rupees(b.refund_due)}`, body: `${b.code}: payment arrived after the slot was taken`, bookingId: b.id });
    await sendSlotLost(b);
  } else if (r.confirmedNow) {
    notifyOwner({ type: 'confirmed', title: `Booking confirmed · ${b.code}`, body: `${who(b)} · ${when(b)}`, bookingId: b.id });
    await sendConfirmation(b);
  } else if (r.payment.kind !== 'refund' && b.source === 'whatsapp') {
    await sendBalanceReceived(b, r.payment.amount);
  }
}

export async function onPaymentRejected(b: BookingView, reason: string) {
  await sendPaymentRejected(b, reason);
}

export async function onCancelled(b: BookingView, by: 'customer' | 'owner', notifyCustomer = true) {
  if (by === 'customer') {
    notifyOwner({
      type: 'cancelled',
      title: `Booking cancelled · ${b.code}`,
      body: `${who(b)} · ${when(b)}${b.refund_due > 0 ? ` · refund ${rupees(b.refund_due)} due` : ''}`,
      bookingId: b.id,
    });
  } else if (notifyCustomer) {
    await sendCancelledByOwner(b);
  }
}

export async function onRescheduled(b: BookingView, by: 'customer' | 'owner', notifyCustomer = true) {
  if (by === 'customer') notifyOwner({ type: 'rescheduled', title: `Booking rescheduled · ${b.code}`, body: `${who(b)} → ${when(b)}`, bookingId: b.id });
  else if (notifyCustomer) await sendRescheduledByOwner(b);
}

export async function onHoldExpired(b: BookingView) {
  await sendHoldExpired(b);
}

export async function onRefunded(b: BookingView, amount: number) {
  await sendRefunded(b, amount);
}

export function onContactRequest(name: string, phone: string) {
  notifyOwner({ type: 'contact_request', title: `${name || `+${phone}`} wants to contact you`, body: `Tap to call or WhatsApp +${phone}` });
}

