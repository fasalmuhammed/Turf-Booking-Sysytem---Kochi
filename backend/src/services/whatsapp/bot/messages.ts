import { config, razorpayEnabled } from '../../../config/index.js';
import { amountDue, balanceDue, type BookingView } from '../../booking/bookings.js';
import { createRazorpayLink, paymentPageUrl, upiLink } from '../../payment/payments.js';
import { hasSeveralGrounds } from '../../grounds.js';
import { getBool, getSetting, turfName } from '../../settings.js';
import { getTenant } from '../../tenants.js';
import { displayPhone, rupees } from '../../../utils/misc.js';
import { calendarDay, dayLabel, formatMinute, formatRange, nowLocal } from '../../../utils/time.js';
import { sendMessage } from '../client.js';
import type { OutboundMessage } from '../types.js';
import { BTN } from './context.js';
import { inServiceWindow } from './session.js';

/** "Today" / "Tomorrow" / "Mon, 15 Dec" for when a booking takes place. */
export const bookingDay = (b: Pick<BookingView, 'date' | 'start_minute'>, nowMs = Date.now()) => dayLabel(calendarDay(b.date, b.start_minute), nowMs);
export const bookingTime = (b: Pick<BookingView, 'start_minute' | 'end_minute'>) => formatRange(b.start_minute, b.end_minute);

/** "PLAYMAKERS 7s … · Football" when the business has several grounds or the customer picked a sport, else ''. */
export function groundText(b: Pick<BookingView, 'turf_name' | 'sport'>): string {
  const ground = hasSeveralGrounds() ? b.turf_name : '';
  return [ground, b.sport].filter(Boolean).join(' · ');
}

export const STATUS_TEXT: Record<string, string> = {
  held: 'On hold',
  pending_payment: 'Awaiting payment',
  pending_verification: 'Payment being verified',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

export const PAYMENT_TEXT: Record<string, string> = {
  unpaid: 'Not paid',
  pending_verification: 'Verifying',
  partially_paid: 'Advance paid',
  paid: 'Fully paid',
  rejected: 'Payment not verified',
  refunded: 'Refunded',
};

export function summaryText(b: BookingView, nowMs = Date.now()): string {
  const lines = [
    '📋 *Booking Summary*',
    '',
    ...(groundText(b) ? [`Ground: ${groundText(b)}`] : []),
    `Date: ${bookingDay(b, nowMs)}`,
    `Time: ${bookingTime(b)}`,
    `Total Amount: ${rupees(b.total_amount)}${b.discount_amount > 0 ? ` (${b.price_note} price, you save ${rupees(b.discount_amount)})` : ''}`,
  ];
  if (b.advance_amount > 0) {
    lines.push(`Advance Payment: ${rupees(b.advance_amount)}`, `Remaining Balance: ${rupees(b.total_amount - b.advance_amount)}`);
  } else {
    lines.push('Pay at the venue — no advance needed.');
  }
  const policy = policyNote();
  if (policy && b.advance_amount > 0) lines.push('', `ℹ️ ${policy}`);
  if (b.hold_expires_at) lines.push('', `⏳ Slot held for you until ${formatMinute(nowLocal(b.hold_expires_at).minute)}.`);
  return lines.join('\n');
}

/** What the customer agrees to before paying: shown only when cancelling or refunds are restricted. */
export function policyNote(): string {
  const cancel = getBool('allow_customer_cancel');
  const refund = getBool('refund_on_cancel');
  if (!cancel && !refund) return "Bookings can't be cancelled, and the advance is not refundable.";
  if (cancel && !refund) return 'The advance is not refundable if you cancel.';
  return '';
}

export function detailsText(b: BookingView, nowMs = Date.now()): string {
  const lines = [
    `🆔 Booking ID: *${b.code}*`,
    ...(groundText(b) ? [`🏟️ Ground: ${groundText(b)}`] : []),
    `📅 Date: ${bookingDay(b, nowMs)}`,
    `⏰ Time: ${bookingTime(b)}`,
    `📌 Status: ${STATUS_TEXT[b.status] ?? b.status}`,
    `💳 Payment: ${PAYMENT_TEXT[b.payment_status] ?? b.payment_status}${b.amount_paid > 0 ? ` (${rupees(b.amount_paid)} paid)` : ''}`,
  ];
  if (b.status === 'pending_payment') lines.push(`💰 Advance due: ${rupees(amountDue(b))}`);
  if (balanceDue(b) > 0) lines.push(`💳 Remaining Balance: ${rupees(balanceDue(b))}`);
  return lines.join('\n');
}

/** Payment step: UPI details + pay link (and QR), or a gateway link when one is configured. */
export async function sendPaymentRequest(phone: string, b: BookingView) {
  const due = amountDue(b);
  const holdLine = b.hold_expires_at ? `⏳ Slot held until *${formatMinute(nowLocal(b.hold_expires_at).minute)}*.` : '';

  if (razorpayEnabled()) {
    const link = await createRazorpayLink(b, due);
    if (link) {
      await sendMessage(phone, {
        kind: 'cta',
        body: `💳 *Pay ${rupees(due)} advance* for booking *${b.code}*.\n\nYour booking is confirmed automatically once the payment succeeds.\n${holdLine}`.trim(),
        displayText: `Pay ${rupees(due)}`,
        url: link,
      });
      return;
    }
  }

  const vpa = getSetting('upi_id');
  if (!vpa) {
    await sendMessage(phone, {
      kind: 'text',
      text: `💳 Please pay the ${rupees(due)} advance for booking *${b.code}* to the turf. They will share payment details with you shortly.\n\nAfter paying, send the *payment reference number* or a *screenshot* here.\n${holdLine}`.trim(),
    });
    return;
  }

  const body = [
    `💳 *Pay ${rupees(due)} advance*`,
    '',
    `UPI ID: *${vpa}*`,
    `Name: ${getSetting('upi_name') || turfName()}`,
    `Amount: *${rupees(due)}*`,
    `Note: ${b.code}`,
    '',
    '👉 After paying, send the *UPI reference number* (12 digits) or a *screenshot* here.',
    holdLine,
  ]
    .join('\n')
    .trim();
  const https = config.publicBaseUrl.startsWith('https://');
  const qr = getSetting('upi_qr_file');
  if (qr && https) await sendMessage(phone, { kind: 'image', url: `${config.publicBaseUrl}/qr/${getTenant()!.slug}/${encodeURIComponent(qr)}`, caption: `Scan to pay ${rupees(due)}` });
  if (upiLink(b, due)) await sendMessage(phone, { kind: 'cta', body, displayText: `Pay ${rupees(due)}`, url: paymentPageUrl(b.code) });
  else await sendMessage(phone, { kind: 'text', text: body });
}

export async function sendPaymentSubmitted(phone: string) {
  await sendMessage(phone, {
    kind: 'text',
    text: '⏳ Your payment has been submitted for verification. We will confirm your booking shortly.',
  });
}

/** Free-form message inside the 24h window, otherwise an approved template (if configured). */
async function sendTimely(phone: string, m: OutboundMessage, template?: { name: string; params: string[]; fallback: string }) {
  if (!inServiceWindow(phone) && template?.name) {
    await sendMessage(phone, { kind: 'template', name: template.name, lang: config.whatsapp.templateLang, params: template.params, fallbackText: template.fallback });
    return;
  }
  await sendMessage(phone, m);
}

export function confirmationText(b: BookingView, nowMs = Date.now()): string {
  const lines = ['✅ *Booking Confirmed!*', '', `Booking ID: *${b.code}*`, ''];
  if (groundText(b)) lines.push(`🏟️ Ground: ${groundText(b)}`);
  lines.push(`📅 Date: ${bookingDay(b, nowMs)}`, `⏰ Time: ${bookingTime(b)}`);
  if (b.amount_paid > 0) lines.push(`💰 Advance Paid: ${rupees(b.amount_paid)}`);
  lines.push(`💳 Remaining Balance: ${rupees(balanceDue(b))}`);
  const loc = getSetting('turf_location');
  const map = getSetting('maps_link');
  if (loc || map) lines.push('', `📍 ${[loc, map].filter(Boolean).join('\n')}`);
  lines.push('', 'See you on the ground! ⚽');
  return lines.join('\n');
}

export async function sendConfirmation(b: BookingView) {
  const text = confirmationText(b);
  await sendTimely(
    b.customer_phone,
    { kind: 'buttons', body: text, buttons: [BTN.myBookings, BTN.menu] },
    { name: config.whatsapp.confirmationTemplate, params: [b.contact_name || 'there', turfName(), b.code, `${bookingDay(b)} ${bookingTime(b)}`], fallback: text },
  );
}

export async function sendPaymentRejected(b: BookingView, reason: string) {
  await sendTimely(b.customer_phone, {
    kind: 'text',
    text:
      `⚠️ We couldn't verify your payment for booking *${b.code}*.\nReason: ${reason}\n\n` +
      (b.status === 'pending_payment'
        ? `Please send the correct UPI reference number or a clear screenshot. ⏳ Your slot is held until ${formatMinute(nowLocal(b.hold_expires_at ?? Date.now()).minute)}.`
        : 'Please contact the turf if you need help.'),
  });
}

export async function sendBalanceReceived(b: BookingView, amount: number) {
  await sendTimely(b.customer_phone, {
    kind: 'text',
    text: `✅ Payment of ${rupees(amount)} received for booking *${b.code}*. ${balanceDue(b) > 0 ? `Remaining balance: ${rupees(balanceDue(b))}.` : 'Fully paid — thank you!'}`,
  });
}

export async function sendSlotLost(b: BookingView) {
  await sendTimely(b.customer_phone, {
    kind: 'buttons',
    body: `⚠️ Sorry! Your payment for *${b.code}* was received, but the slot had already been taken after your hold expired.\n\nThe turf will refund ${rupees(b.refund_due)} to you.`,
    buttons: [BTN.book, BTN.contact],
  });
}

export async function sendHoldExpired(b: BookingView) {
  if (!inServiceWindow(b.customer_phone)) return;
  await sendMessage(b.customer_phone, {
    kind: 'buttons',
    body: `⌛ Your hold on ${bookingDay(b)}, ${bookingTime(b)} has expired and the slot was released.${b.status === 'pending_payment' ? '\n\nAlready paid? Send the UPI reference number or screenshot here and we will restore it if the slot is still free.' : ''}`,
    buttons: [BTN.book, BTN.menu],
  });
}

export async function sendReminder(b: BookingView) {
  const name = (b.contact_name || '').split(' ')[0] || 'there';
  const balance = balanceDue(b);
  const loc = [getSetting('turf_location'), getSetting('maps_link')].filter(Boolean).join('\n');
  const text =
    `⏰ *Reminder:* Hi ${name}, your game at ${turfName()} is coming up!\n\n` +
    (groundText(b) ? `🏟️ ${groundText(b)}
` : '') +
    `📅 ${bookingDay(b)}\n⏰ ${bookingTime(b)}\n🆔 ${b.code}` +
    (balance > 0 ? `\n💳 Balance to pay at the venue: ${rupees(balance)}` : '') +
    (loc ? `\n\n📍 ${loc}` : '');
  await sendTimely(
    b.customer_phone,
    { kind: 'buttons', body: text, buttons: [BTN.myBookings, BTN.contact] },
    { name: config.whatsapp.reminderTemplate, params: [name, turfName(), bookingDay(b), bookingTime(b)], fallback: text },
  );
}

export async function sendCancelledByOwner(b: BookingView) {
  await sendTimely(b.customer_phone, {
    kind: 'buttons',
    body:
      `❌ Your booking *${b.code}* (${bookingDay(b)}, ${bookingTime(b)}) has been cancelled by ${turfName()}.` +
      (b.cancel_reason && !b.cancel_reason.startsWith('Cancelled by') ? `\nReason: ${b.cancel_reason}` : '') +
      (b.refund_due > 0 ? `\n\n↩️ Your payment of ${rupees(b.refund_due)} will be refunded.` : ''),
    buttons: [BTN.book, BTN.contact],
  });
}

export async function sendRescheduledByOwner(b: BookingView) {
  await sendTimely(b.customer_phone, {
    kind: 'buttons',
    body: `🔄 *Your booking has been moved by ${turfName()}.*\n\n${detailsText(b)}`,
    buttons: [BTN.myBookings, BTN.contact],
  });
}

export async function sendRefunded(b: BookingView, amount: number) {
  await sendTimely(b.customer_phone, { kind: 'text', text: `↩️ ${turfName()} has refunded ${rupees(amount)} for booking *${b.code}*.` });
}

export function contactText(): string {
  const phone = getSetting('business_phone');
  const lines = [`📞 *Contact ${turfName()}*`, ''];
  const owner = getSetting('owner_name');
  if (owner) lines.push(`👤 ${owner}`);
  if (phone) lines.push(`📱 ${displayPhone(phone)}`);
  const loc = getSetting('turf_location');
  if (loc) lines.push(`📍 ${loc}`);
  const map = getSetting('maps_link');
  if (map) lines.push(`🗺️ ${map}`);
  if (!phone) lines.push('The turf will reply to you here shortly.');
  return lines.join('\n');
}
