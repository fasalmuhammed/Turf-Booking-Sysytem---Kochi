import { run } from '../../../database/index.js';
import { consecutiveFree, slotsForCalendarDay, type Slot } from '../../booking/availability.js';
import {
  BookingError,
  cancelBooking,
  cancellationCheck,
  createHold,
  extendHold,
  getBooking,
  releaseBooking,
  requestPayment,
  rescheduleBooking,
  rescheduleCheck,
  submitPayment,
  upcomingForCustomer,
  type BookingView,
} from '../../booking/bookings.js';
import { displayName, setCustomerName } from '../../booking/customers.js';
import * as effects from '../../effects.js';
import { groundLabel, listGrounds, sportsOf } from '../../grounds.js';
import { getSetting, ops, turfName } from '../../settings.js';
import { tid } from '../../../tenant.js';
import { rupees } from '../../../utils/misc.js';
import { addDays, calendarDay, compactRange, dayLabel, diffDays, formatDate, formatRange, today } from '../../../utils/time.js';
import { BTN, paged, reply, text, type Ctx } from './context.js';
import { bookingDay, bookingTime, contactText, detailsText, sendPaymentRequest, sendPaymentSubmitted, STATUS_TEXT, summaryText } from './messages.js';

/** Booking being managed in the reschedule flow, or undefined in the booking flow. */
type Target = number | undefined;

const ids = (rs: Target, turfId?: number) => ({
  date: (tok: string) => (rs ? `rd:${rs}:${tok}` : `d:${tok}`),
  slot: (date: string, start: number) => (rs ? `rs:${rs}:${date}:${start}` : `s:${date}:${start}${turfId ? `:${turfId}` : ''}`),
  page: (day: string, page: number, period = '') => (rs ? `rsp:${rs}:${day}:${page}:${period}` : `sp:${day}:${page}:${period}`),
});

/** The customer's own booking, or null (never act on someone else's booking id). */
function own(ctx: Ctx, id: number): BookingView | null {
  const b = Number.isInteger(id) ? getBooking(id) : undefined;
  return b && b.customer_id === ctx.customer.id ? b : null;
}

async function bookingError(ctx: Ctx, err: unknown, then?: () => Promise<void>) {
  if (!(err instanceof BookingError)) throw err;
  await text(ctx, `😔 ${err.message}`);
  if (then) await then();
}

/* ------------------------- Stage 1 · Welcome -------------------------- */

export async function showWelcome(ctx: Ctx, note = '') {
  ctx.session.state = 'idle';
  ctx.session.data = {};
  await reply(ctx, {
    kind: 'buttons',
    body: `${note ? `${note}\n\n` : ''}👋 Welcome to *${turfName()}*!\n\nHow can we help you?`,
    buttons: [BTN.book, BTN.myBookings, BTN.contact],
  });
}

/* ------------------- Stage 1b · Pick ground and sport ------------------ */

interface Choice {
  turfId: number;
  sport: string;
  title: string;
  description: string;
}

/** Every bookable ground × sport, e.g. "7s Football", "5s Box Cricket". */
function choices(): Choice[] {
  const grounds = listGrounds();
  return grounds.flatMap((g) => {
    const sports = sportsOf(g);
    const o = ops(g.id);
    const label = groundLabel(g);
    const price = `${rupees(o.basePrice)}/hr`;
    return sports.map((sport) => ({
      turfId: g.id,
      sport: sports.length > 1 ? sport : '',
      title: (grounds.length > 1 && label !== g.name ? `${label} ${sport}` : sport).slice(0, 24),
      description: `${g.name} · ${price}`.slice(0, 72),
    }));
  });
}

/** "Book a Slot": asks for the ground and sport first when there is more than one choice. */
export async function startBooking(ctx: Ctx) {
  const list = choices();
  if (list.length > 1) return askGround(ctx, list);
  ctx.session.data.turfId = list[0]?.turfId;
  ctx.session.data.sport = list[0]?.sport || undefined;
  return askDate(ctx);
}

export async function askGround(ctx: Ctx, list = choices()) {
  ctx.session.state = 'pick_ground';
  ctx.session.data.turfId = undefined;
  ctx.session.data.sport = undefined;
  const grounds = listGrounds();
  const lines = grounds.map((g) => {
    const o = ops(g.id);
    const extra = [o.peak ? `${rupees(o.peak.price)}/hr peak` : '', o.weekendPrice ? `${rupees(o.weekendPrice)}/hr weekends` : ''].filter(Boolean).join(', ');
    return `*${g.name}*\n${sportsOf(g).join(' · ')} · ${rupees(o.basePrice)}/hr${extra ? ` (${extra})` : ''}`;
  });
  await reply(ctx, {
    kind: 'list',
    body: `⚽ What would you like to play?\n\n${lines.join('\n\n')}`,
    button: 'Choose Ground',
    sections: [{ title: grounds.length > 1 ? 'Ground and sport' : 'Sport', rows: list.slice(0, 10).map((c) => ({ id: `g:${c.turfId}:${c.sport}`, title: c.title, description: c.description })) }],
  });
}

export async function onGround(ctx: Ctx, turfId: number, sport: string) {
  const c = choices().find((x) => x.turfId === turfId && x.sport === sport);
  if (!c) return askGround(ctx);
  ctx.session.data.turfId = c.turfId;
  ctx.session.data.sport = c.sport || undefined;
  return askDate(ctx);
}

/** Ground being booked: the booking's own (reschedule), else the one picked, else the only one. */
function turfOf(ctx: Ctx, rs?: Target): number | undefined {
  if (rs) return getBooking(rs)?.turf_id;
  if (ctx.session.data.turfId) return ctx.session.data.turfId;
  const grounds = listGrounds();
  return grounds.length === 1 ? grounds[0]!.id : undefined;
}

/** Label of what is being booked, e.g. "7s Football", for message headings ('' with one ground and sport). */
function pickedLabel(ctx: Ctx, rs?: Target): string {
  const id = turfOf(ctx, rs);
  if (!id || choices().length <= 1) return '';
  const c = choices().find((x) => x.turfId === id && x.sport === (rs ? (getBooking(rs)?.sport ?? '') : (ctx.session.data.sport ?? '')));
  return c?.title ?? groundLabel(listGrounds().find((g) => g.id === id) ?? { short_name: '', name: '' });
}

/* ------------------------ Stage 2 · Pick a date ------------------------ */

export async function askDate(ctx: Ctx, rs?: Target) {
  if (!rs && !turfOf(ctx)) return askGround(ctx);
  ctx.session.state = rs ? 'reschedule_date' : 'pick_date';
  if (rs) ctx.session.data.bookingId = rs;
  const id = ids(rs);
  const what = pickedLabel(ctx, rs);
  await reply(ctx, {
    kind: 'buttons',
    body: rs ? `🔄 Select a new date for booking *${getBooking(rs)?.code}*.` : `📅 Select your booking date${what ? ` for *${what}*` : ''}.`,
    buttons: [
      { id: id.date('today'), title: 'Today' },
      { id: id.date('tomorrow'), title: 'Tomorrow' },
      { id: id.date('other'), title: 'Choose Another Date' },
    ],
  });
}

export async function onDateToken(ctx: Ctx, tok: string, rs?: Target) {
  const t = today(ctx.nowMs);
  if (tok === 'today') return showSlots(ctx, t, 0, rs);
  if (tok === 'tomorrow') return showSlots(ctx, addDays(t, 1), 0, rs);
  if (tok === 'other') return askOtherDate(ctx, rs);
  if (/^\d{4}-\d{2}-\d{2}$/.test(tok)) return showSlots(ctx, tok, 0, rs);
  return askDate(ctx, rs);
}

async function askOtherDate(ctx: Ctx, rs?: Target) {
  const { windowDays } = ops();
  ctx.session.state = rs ? 'reschedule_other_date' : 'pick_other_date';
  const days = Array.from({ length: Math.min(10, Math.max(0, windowDays - 2)) }, (_, i) => addDays(today(ctx.nowMs), i + 2));
  if (days.length === 0) {
    await text(ctx, `We take bookings for today and tomorrow only.`);
    return askDate(ctx, rs);
  }
  const id = ids(rs);
  await reply(ctx, {
    kind: 'list',
    body: `📅 Pick a date (or type one, e.g. *${formatDate(days[0]!).split(', ')[1]}*).`,
    button: 'Choose Date',
    sections: [
      {
        title: 'Dates',
        rows: days.map((d) => {
          const free = slotsForCalendarDay(d, ctx.nowMs, turfOf(ctx, rs)).length;
          return { id: id.date(d), title: formatDate(d), description: free ? `${free} slot${free > 1 ? 's' : ''} available` : 'Fully booked' };
        }),
      },
    ],
  });
}

/** Typed date while choosing one ("15", "15/12", "friday"…). */
export async function onTypedDate(ctx: Ctx, day: string | null, rs?: Target) {
  if (!day) {
    await text(ctx, "🤔 I couldn't read that date. Please tap an option below.");
    return askDate(ctx, rs);
  }
  return showSlots(ctx, day, 0, rs);
}

/* ---------------------- Stage 3 · Available slots ---------------------- */

const slotCount = (b: BookingView) => Math.max(1, Math.round((b.end_minute - b.start_minute) / ops().slot));

export async function showSlots(ctx: Ctx, day: string, page = 0, rs?: Target, period?: string) {
  const d = diffDays(day, today(ctx.nowMs));
  const { windowDays } = ops();
  if (d < 0) {
    await text(ctx, '📅 That date has already passed. Please choose today or a later date.');
    return askDate(ctx, rs);
  }
  if (d >= windowDays) {
    await text(ctx, `📅 We take bookings up to ${windowDays} days ahead. Please choose an earlier date.`);
    return askDate(ctx, rs);
  }
  const turfId = turfOf(ctx, rs);
  if (!rs && !turfId) return askGround(ctx);
  ctx.session.state = rs ? 'reschedule_slot' : 'pick_slot';
  ctx.session.data.day = day;

  let slots: Slot[] = slotsForCalendarDay(day, ctx.nowMs, turfId);
  if (rs) {
    const b = own(ctx, rs);
    if (!b) return showWelcome(ctx);
    const n = slotCount(b);
    slots = slots.filter((s) => consecutiveFree(s.date, s.start, n, ctx.nowMs, b.id, b.turf_id) >= n);
  }
  const what = pickedLabel(ctx, rs);
  const label = dayLabel(day, ctx.nowMs);
  const forLabel = `${label === 'Today' || label === 'Tomorrow' ? label.toLowerCase() : label}${what ? ` · ${what}` : ''}`;
  const id = ids(rs, listGrounds().length > 1 ? turfId : undefined);

  if (slots.length === 0) {
    const buttons = [
      ...(d + 1 < windowDays && label === 'Today' ? [{ id: id.date('tomorrow'), title: 'Tomorrow' }] : []),
      { id: id.date('other'), title: 'Choose Another Date' },
      BTN.menu,
    ];
    await reply(ctx, { kind: 'buttons', body: `😔 No slots available for ${forLabel}.`, buttons });
    return;
  }

  const line = (s: Slot) => `${formatRange(s.start, s.end)} | ${rupees(s.price)}`;
  const heading = rs ? `🔄 Available slots for ${forLabel}:` : `⚽ Available slots for ${forLabel}:`;

  if (slots.length <= 3) {
    await reply(ctx, {
      kind: 'buttons',
      body: `${heading}\n\n${slots.map((s) => `• ${line(s)}`).join('\n')}`,
      buttons: slots.map((s) => {
        const withPrice = `${compactRange(s.start, s.end)} · ${rupees(s.price)}`;
        return { id: id.slot(s.date, s.start), title: withPrice.length <= 20 ? withPrice : compactRange(s.start, s.end) };
      }),
    });
    return;
  }

  // More than fits in one list: let the customer jump straight to a time of day.
  const groups = PERIODS.map((pd) => ({ ...pd, slots: slots.filter((s) => periodOf(s) === pd.key) })).filter((g) => g.slots.length > 0);
  if (!period && slots.length > 10 && groups.length > 1) {
    await reply(ctx, {
      kind: 'list',
      body: `⚽ ${slots.length} slots available for ${forLabel}.\n\nWhat time would you like to play?`,
      button: 'Choose Time',
      sections: [
        {
          title: 'Time of day',
          rows: groups.map((g) => ({
            id: id.page(day, 0, g.key),
            title: `${g.icon} ${g.label}`,
            description: `${compactRange(g.slots[0]!.start, g.slots.at(-1)!.end)} · ${g.slots.length} slot${g.slots.length > 1 ? 's' : ''} from ${rupees(Math.min(...g.slots.map((x) => x.price)))}`,
          })),
        },
      ],
    });
    return;
  }

  const o = ops(turfId);
  const pool = period ? (groups.find((g) => g.key === period)?.slots ?? slots) : slots;
  const { rows, pages, page: p } = paged(
    pool,
    page,
    (s) => ({
      id: id.slot(s.date, s.start),
      title: formatRange(s.start, s.end),
      description: `${rupees(s.price)}${o.earlyBird && s.price < Math.round((o.basePrice * o.slot) / 60) ? ' · Early bird' : ''}`,
    }),
    (pg) => id.page(day, pg, period),
  );
  const shown = pool.filter((s) => rows.some((r) => r.id === id.slot(s.date, s.start)));
  await reply(ctx, {
    kind: 'list',
    body: `${heading}\n\n${shown.map(line).join('\n')}${pages > 1 ? `\n\n_Page ${p + 1} of ${pages}_` : ''}`,
    button: 'View Slots',
    sections: [{ title: period ? (PERIODS.find((x) => x.key === period)?.label ?? 'Slots') : label === 'Today' || label === 'Tomorrow' ? label : formatDate(day), rows }],
  });
}

const PERIODS = [
  { key: 'm', label: 'Morning', icon: '🌅' },
  { key: 'a', label: 'Afternoon', icon: '☀️' },
  { key: 'e', label: 'Evening', icon: '🌆' },
  { key: 'n', label: 'Night', icon: '🌙' },
] as const;

/** Time of day of a slot as the customer experiences it (after-midnight slots are "Night"). */
export function periodOf(s: Pick<Slot, 'start'>): string {
  if (s.start >= 1440 || s.start < 300) return 'n';
  if (s.start < 720) return 'm';
  if (s.start < 1020) return 'a';
  if (s.start < 1260) return 'e';
  return 'n';
}

/* ------------------- Stage 4 · Summary and payment -------------------- */

export async function pickSlot(ctx: Ctx, date: string, start: number, turfId?: number) {
  const name = displayName(ctx.customer);
  if (turfId && turfId !== ctx.session.data.turfId) {
    // a slot button from an earlier list: book the ground it was for
    ctx.session.data.turfId = turfId;
    ctx.session.data.sport = undefined;
  }
  turfId = turfOf(ctx);
  if (!turfId) return askGround(ctx);
  let hold: BookingView;
  try {
    hold = createHold({
      customerId: ctx.customer.id,
      date,
      start,
      slots: 1,
      name: name || 'WhatsApp customer',
      phone: ctx.phone,
      turfId,
      sport: ctx.session.data.sport,
      nowMs: ctx.nowMs,
    });
  } catch (err) {
    return bookingError(ctx, err, () => showSlots(ctx, calendarDay(date, start), 0, undefined, periodOf({ start })));
  }
  ctx.session.data.bookingId = hold.id;
  if (!name) {
    ctx.session.state = 'ask_name';
    await text(ctx, `✅ ${bookingTime(hold)} is held for you.\n\n👤 What name should we put the booking under?`);
    return;
  }
  return showSummary(ctx, hold.id);
}

export async function onName(ctx: Ctx, raw: string) {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!/^[\p{L}][\p{L} .'-]{1,39}$/u.test(name)) {
    await text(ctx, '🙂 Please type just your name (letters only), e.g. *Rahul*.');
    return;
  }
  setCustomerName(ctx.customer.id, name);
  ctx.customer.name = name;
  const id = ctx.session.data.bookingId;
  if (!id) return showWelcome(ctx);
  run("UPDATE bookings SET contact_name = ? WHERE tenant_id = ? AND id = ? AND status = 'held'", name, tid(), id);
  return showSummary(ctx, id);
}

export async function showSummary(ctx: Ctx, id: number) {
  const b = own(ctx, id);
  if (!b || b.status !== 'held') {
    await text(ctx, '⌛ That hold has expired. Please pick a slot again.');
    return askDate(ctx);
  }
  ctx.session.state = 'summary';
  ctx.session.data.bookingId = b.id;
  const o = ops(b.turf_id);
  const canExtend = slotCount(b) < o.maxSlots && consecutiveFree(b.date, b.end_minute, 1, ctx.nowMs, b.id, b.turf_id) === 1;
  const pay = b.advance_amount > 0 ? { id: `pay:${b.id}`, title: `Pay ${rupees(b.advance_amount)}` } : { id: `pay:${b.id}`, title: '✅ Confirm Booking' };
  const buttons = canExtend
    ? [pay, { id: `ext:${b.id}`, title: `➕ Add ${o.slot === 60 ? '1 hour' : `${o.slot} min`}` }, { id: `chg:${b.id}`, title: 'Change Slot' }]
    : [pay, { id: `chg:${b.id}`, title: 'Change Slot' }, { id: `cxh:${b.id}`, title: 'Cancel' }];
  await reply(ctx, {
    kind: 'buttons',
    body: summaryText(b, ctx.nowMs),
    footer: canExtend ? 'Type "cancel" to cancel' : undefined,
    buttons,
  });
}

export async function onExtend(ctx: Ctx, id: number) {
  const b = own(ctx, id);
  if (!b) return showWelcome(ctx);
  if (!extendHold(b.id, ctx.customer.id, ctx.nowMs)) await text(ctx, '😔 Sorry, the next slot is not available.');
  return showSummary(ctx, b.id);
}

export async function onChangeSlot(ctx: Ctx, id: number) {
  const b = own(ctx, id);
  if (b) releaseBooking(b.id, 'Released (customer changed slot)', ctx.nowMs);
  ctx.session.data.bookingId = undefined;
  if (!b) return askDate(ctx);
  ctx.session.data.turfId = b.turf_id;
  ctx.session.data.sport = b.sport || undefined;
  const day = calendarDay(b.date, b.start_minute);
  return showSlots(ctx, day >= today(ctx.nowMs) ? day : today(ctx.nowMs), 0, undefined, periodOf({ start: b.start_minute }));
}

export async function onCancelHold(ctx: Ctx, id?: number) {
  const b = id ? own(ctx, id) : null;
  if (b) releaseBooking(b.id, 'Released (customer cancelled)', ctx.nowMs);
  ctx.session.state = 'idle';
  ctx.session.data = {};
  await reply(ctx, { kind: 'buttons', body: '❌ Booking cancelled. No payment was taken.', buttons: [BTN.book, BTN.menu] });
}

export async function onPay(ctx: Ctx, id: number) {
  const b = own(ctx, id);
  if (!b) return showWelcome(ctx);
  if (b.status === 'pending_payment') return resendPayment(ctx, b);
  let result: ReturnType<typeof requestPayment>;
  try {
    result = requestPayment(b.id, ctx.nowMs);
  } catch (err) {
    return bookingError(ctx, err, () => askDate(ctx));
  }
  ctx.session.data.bookingId = b.id;
  if (result.confirmedNow) {
    ctx.session.state = 'idle';
    await effects.onConfirmedWithoutAdvance(result.booking);
    return;
  }
  ctx.session.state = 'awaiting_payment';
  await sendPaymentRequest(ctx.phone, result.booking);
  effects.onPaymentRequested(result.booking);
}

async function resendPayment(ctx: Ctx, b: BookingView) {
  ctx.session.state = 'awaiting_payment';
  ctx.session.data.bookingId = b.id;
  await sendPaymentRequest(ctx.phone, b);
}

/** Booking a payment proof belongs to: the one in this conversation, else the customer's only unpaid one. */
export function paymentTarget(ctx: Ctx): BookingView | null {
  const id = ctx.session.data.bookingId;
  const b = id ? own(ctx, id) : null;
  if (b && ['held', 'pending_payment', 'pending_verification', 'expired'].includes(b.status)) return b;
  const pending = upcomingForCustomer(ctx.customer.id, ctx.nowMs).filter((x) => x.status === 'pending_payment' || x.status === 'pending_verification');
  return pending.length === 1 ? pending[0]! : null;
}

export async function onPaymentProof(ctx: Ctx, proof: { reference?: string; mediaId?: string; mediaFile?: string }) {
  const b = paymentTarget(ctx);
  if (!b) {
    await reply(ctx, { kind: 'buttons', body: "🤔 I couldn't find a booking waiting for payment.", buttons: [BTN.myBookings, BTN.contact, BTN.menu] });
    return;
  }
  try {
    const r = submitPayment(b.id, proof, ctx.nowMs);
    ctx.session.state = 'idle';
    ctx.session.data = { bookingId: b.id };
    if (r.duplicate) {
      await text(ctx, '👍 We already have this. Your payment is being verified.');
      return;
    }
    await sendPaymentSubmitted(ctx.phone);
    effects.onPaymentSubmitted(r.booking, r.payment.amount);
  } catch (err) {
    return bookingError(ctx, err, () => showWelcome(ctx));
  }
}

/** "I paid" without proof: we never mark payment successful from a text reply. */
export async function askForProof(ctx: Ctx) {
  await text(ctx, '🙏 Please send the *UPI reference number* (12 digits) or a *screenshot* of the payment so we can verify it.');
}

/* ----------------------------- My Bookings ----------------------------- */

export async function showMyBookings(ctx: Ctx): Promise<void> {
  ctx.session.state = 'idle';
  const list = upcomingForCustomer(ctx.customer.id, ctx.nowMs);
  if (list.length === 0) {
    await reply(ctx, { kind: 'buttons', body: '📋 You have no upcoming bookings.', buttons: [BTN.book, BTN.menu] });
    return;
  }
  if (list.length === 1) return showBooking(ctx, list[0]!.id);
  await reply(ctx, {
    kind: 'list',
    body: `📋 Your upcoming bookings (${list.length}):`,
    button: 'View Bookings',
    sections: [
      {
        title: 'Upcoming',
        rows: list.slice(0, 10).map((b) => ({
          id: `bk:${b.id}`,
          title: `${b.code} · ${bookingDay(b, ctx.nowMs)}`,
          description: `${compactRange(b.start_minute, b.end_minute)} · ${STATUS_TEXT[b.status]}`,
        })),
      },
    ],
  });
}

export async function showBooking(ctx: Ctx, id: number): Promise<void> {
  const b = own(ctx, id);
  if (!b) return showMyBookings(ctx);
  ctx.session.data.bookingId = b.id;
  const buttons: { id: string; title: string }[] = [];
  if (b.status === 'pending_payment') buttons.push({ id: `pay:${b.id}`, title: `💳 Pay ${rupees(b.advance_amount - b.amount_paid)}` });
  if (rescheduleCheck(b, 'customer', ctx.nowMs).allowed) buttons.push({ id: `rb:${b.id}`, title: '🔄 Reschedule' });
  if (cancellationCheck(b, 'customer', ctx.nowMs).allowed) buttons.push({ id: `cb:${b.id}`, title: '❌ Cancel Booking' });
  if (buttons.length < 3) buttons.push(BTN.menu);
  await reply(ctx, { kind: 'buttons', body: `📋 *Your booking*\n\n${detailsText(b, ctx.nowMs)}`, buttons: buttons.slice(0, 3) });
}

export async function askCancel(ctx: Ctx, id: number) {
  const b = own(ctx, id);
  if (!b) return showMyBookings(ctx);
  const check = cancellationCheck(b, 'customer', ctx.nowMs);
  if (!check.allowed) {
    await reply(ctx, { kind: 'buttons', body: `😔 ${check.reason}`, buttons: [BTN.contact, BTN.menu] });
    return;
  }
  ctx.session.state = 'confirm_cancel';
  const refund = check.refund > 0 ? `\n\n↩️ Your ${rupees(check.refund)} payment will be refunded by the turf.` : b.amount_paid > 0 ? '\n\n⚠️ The advance is not refundable.' : '';
  await reply(ctx, {
    kind: 'buttons',
    body: `Cancel booking *${b.code}* (${bookingDay(b, ctx.nowMs)}, ${bookingTime(b)})?${refund}`,
    buttons: [
      { id: `cby:${b.id}`, title: 'Yes, Cancel' },
      { id: `bk:${b.id}`, title: 'No, Keep It' },
    ],
  });
}

export async function doCancel(ctx: Ctx, id: number) {
  const b0 = own(ctx, id);
  if (!b0) return showMyBookings(ctx);
  try {
    const b = cancelBooking(b0.id, { by: 'customer', actorId: ctx.customer.id }, ctx.nowMs);
    ctx.session.state = 'idle';
    ctx.session.data = {};
    await reply(ctx, {
      kind: 'buttons',
      body: `❌ Booking *${b.code}* has been cancelled.${b.refund_due > 0 ? `\n\n↩️ The turf will refund ${rupees(b.refund_due)} to you.` : ''}`,
      buttons: [BTN.book, BTN.menu],
    });
    await effects.onCancelled(b, 'customer');
  } catch (err) {
    return bookingError(ctx, err, () => showMyBookings(ctx));
  }
}

export async function startReschedule(ctx: Ctx, id: number) {
  const b = own(ctx, id);
  if (!b) return showMyBookings(ctx);
  const check = rescheduleCheck(b, 'customer', ctx.nowMs);
  if (!check.allowed) {
    await reply(ctx, { kind: 'buttons', body: `😔 ${check.reason}`, buttons: [BTN.contact, BTN.menu] });
    return;
  }
  return askDate(ctx, b.id);
}

export async function doReschedule(ctx: Ctx, id: number, date: string, start: number) {
  const b0 = own(ctx, id);
  if (!b0) return showMyBookings(ctx);
  try {
    const { booking } = rescheduleBooking(b0.id, date, start, { by: 'customer', actorId: ctx.customer.id }, ctx.nowMs);
    ctx.session.state = 'idle';
    ctx.session.data = {};
    await reply(ctx, {
      kind: 'buttons',
      body: `✅ Booking *${booking.code}* moved to ${bookingDay(booking, ctx.nowMs)}, ${bookingTime(booking)}.${booking.total_amount !== b0.total_amount ? `\n\n💰 New total: ${rupees(booking.total_amount)}` : ''}`,
      buttons: [BTN.myBookings, BTN.menu],
    });
    await effects.onRescheduled(booking, 'customer');
  } catch (err) {
    return bookingError(ctx, err, () => showSlots(ctx, calendarDay(date, start), 0, b0.id));
  }
}

/* ---------------------------- Contact Owner ---------------------------- */

export async function showContact(ctx: Ctx) {
  ctx.session.state = 'idle';
  const phone = getSetting('business_phone');
  if (phone) {
    await reply(ctx, { kind: 'cta', body: contactText(), displayText: 'Chat with Owner', url: `https://wa.me/${phone}` });
  } else {
    await reply(ctx, { kind: 'buttons', body: contactText(), buttons: [BTN.book, BTN.menu] });
  }
  effects.onContactRequest(displayName(ctx.customer), ctx.phone);
}
