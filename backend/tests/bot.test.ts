import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bodyText, makeTenant, mock, optionIds, optionTitles, resetDb, say, T, tap, tomorrow } from './helpers.js';
import { handleInbound, SESSION_TTL_MS } from '../src/services/whatsapp/bot/engine.js';
import { get, run } from '../src/database/index.js';
import { createManualBooking, getBooking, getBookingByCode, listBookings, rejectPayment, verifyPayment } from '../src/services/booking/bookings.js';
import { upsertCustomer } from '../src/services/booking/customers.js';
import * as effects from '../src/services/effects.js';
import { listNotifications } from '../src/services/notifications/notifications.js';
import { runJobs } from '../src/services/scheduler.js';
import { addDays, nowLocal, today, toEpoch } from '../src/utils/time.js';
import { retryFailedSends } from '../src/services/whatsapp/client.js';

const PHONE = '919876543210';
const slotId = (date: string, start: number) => `s:${date}:${start}`;

/** Runs the customer through stages 1–4 for tomorrow 7–8 PM and returns the held booking id. */
async function holdTomorrow(phone = PHONE, start = 1140, name = 'Ravi Kumar') {
  await say(phone, 'hi', '', name);
  await tap(phone, 'book', name);
  await tap(phone, 'd:tomorrow', name);
  const summary = await tap(phone, slotId(tomorrow(), start), name);
  const pay = optionIds(summary).find((i) => i.startsWith('pay:'));
  return { summary, bookingId: pay ? Number(pay.split(':')[1]) : 0 };
}

describe('WhatsApp booking in five stages', () => {
  beforeEach(resetDb);

  it('books, collects payment proof and confirms after owner verification', async () => {
    const t = makeTenant('PlayZone Turf', { peak_enabled: true, peak_start: 1260, peak_end: 1380, peak_price: 1500 });
    await T(t, async () => {
      // Stage 1 — welcome, turf name loaded from settings
      const welcome = await say(PHONE, 'Hello');
      assert.match(bodyText(welcome), /Welcome to \*PlayZone Turf\*/);
      assert.deepEqual(optionTitles(welcome), ['⚽ Book a Slot', '📋 My Bookings', '📞 Contact Owner']);

      // Stage 2 — date
      const dates = await tap(PHONE, 'book');
      assert.match(bodyText(dates), /Select your booking date/);
      assert.deepEqual(optionTitles(dates), ['Today', 'Tomorrow', 'Choose Another Date']);

      // Stage 3 — only genuinely free slots, as a list (more than 3), with prices
      const other = upsertCustomer('919800000001', 'Other');
      createManualBooking({ customerId: other.id, date: tomorrow(), start: 1200, slots: 1, name: 'Other', phone: other.phone, ownerId: 1 });
      const periods = await tap(PHONE, 'd:tomorrow');
      assert.match(bodyText(periods), /17 slots available for tomorrow[\s\S]*What time would you like to play/);
      assert.deepEqual(optionTitles(periods), ['🌅 Morning', '☀️ Afternoon', '🌆 Evening', '🌙 Night']);
      const slots = await tap(PHONE, `sp:${tomorrow()}:0:e`);
      assert.equal(slots[0]!.kind, 'list');
      assert.match(bodyText(slots), /Available slots for tomorrow/);
      assert.match(bodyText(slots), /7:00 PM – 8:00 PM \| ₹1,200/);
      assert.match(bodyText(await tap(PHONE, `sp:${tomorrow()}:0:n`)), /9:00 PM – 10:00 PM \| ₹1,500/);
      assert.ok(!optionIds(slots).includes(slotId(tomorrow(), 1200)), 'booked slot hidden');

      // Stage 4 — summary; phone taken from WhatsApp, name from profile (not asked)
      const summary = await tap(PHONE, slotId(tomorrow(), 1140));
      const text = bodyText(summary);
      assert.match(text, /Booking Summary/);
      assert.match(text, /Date: Tomorrow/);
      assert.match(text, /Time: 7:00 PM – 8:00 PM/);
      assert.match(text, /Total Amount: ₹1,200/);
      assert.match(text, /Advance Payment: ₹300/);
      assert.match(text, /Remaining Balance: ₹900/);
      assert.deepEqual(optionTitles(summary), ['Pay ₹300', 'Change Slot', 'Cancel']); // 8 PM is taken → no extend
      const id = Number(optionIds(summary)[0]!.split(':')[1]);
      assert.equal(getBooking(id)!.status, 'held');
      assert.equal(getBooking(id)!.contact_phone, PHONE);

      const pay = await tap(PHONE, `pay:${id}`);
      assert.match(bodyText(pay), /UPI ID: \*playzone@okaxis\*/);
      assert.equal(pay.at(-1)!.kind, 'cta');
      assert.equal(getBooking(id)!.status, 'pending_payment');
      assert.equal(listNotifications()[0]!.type, 'new_booking');

      // "Paid" alone never confirms anything
      const paid = await say(PHONE, 'paid');
      assert.match(bodyText(paid), /UPI reference number/);
      assert.equal(getBooking(id)!.status, 'pending_payment');

      const submitted = await say(PHONE, '4123 4567 8901');
      assert.equal(bodyText(submitted), '⏳ Your payment has been submitted for verification. We will confirm your booking shortly.');
      assert.equal(getBooking(id)!.status, 'pending_verification');
      assert.equal(listNotifications()[0]!.type, 'payment_submitted');

      // Stage 5 — owner verifies in the app → confirmation on WhatsApp
      const before = mock().messagesFor(PHONE).length;
      const p = get<{ id: number }>("SELECT id FROM payments WHERE booking_id = ? AND status = 'pending'", id)!;
      await effects.onPaymentVerified(verifyPayment(p.id, 1));
      const confirm = bodyText(mock().messagesFor(PHONE).slice(before).map((m) => m.msg));
      assert.match(confirm, /✅ \*Booking Confirmed!\*/);
      assert.ok(confirm.includes(`Booking ID: *${getBooking(id)!.code}*`));
      assert.equal(getBooking(id)!.code, 'PZ1002'); // PZ1001 went to the walk-in above
      assert.match(confirm, /📅 Date: Tomorrow/);
      assert.match(confirm, /⏰ Time: 7:00 PM – 8:00 PM/);
      assert.match(confirm, /💰 Advance Paid: ₹300/);
      assert.match(confirm, /💳 Remaining Balance: ₹900/);
      assert.match(confirm, /See you on the ground! ⚽/);
      assert.equal(getBookingByCode('PZ1002')!.status, 'confirmed');
      assert.equal(listNotifications()[0]!.type, 'confirmed');
    });
  });

  it('asks for a name only when WhatsApp did not provide one', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const { summary } = await holdTomorrow(PHONE, 1140, '');
      assert.match(bodyText(summary), /What name should we put the booking under/);
      const s2 = await say(PHONE, 'Anil', '', '');
      assert.match(bodyText(s2), /Booking Summary/);
      assert.equal(listBookings({ search: 'Anil' })[0]?.contact_name, 'Anil');
    });
  });

  it('extends to consecutive free slots and recalculates the price', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const { summary } = await holdTomorrow();
      assert.deepEqual(optionTitles(summary), ['Pay ₹300', '➕ Add 1 hour', 'Change Slot']);
      const id = Number(optionIds(summary)[0]!.split(':')[1]);
      const ext = await tap(PHONE, `ext:${id}`);
      assert.match(bodyText(ext), /Time: 7:00 PM – 9:00 PM/);
      assert.match(bodyText(ext), /Total Amount: ₹2,400/);
    });
  });

  it('change slot and cancel release the hold immediately', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const { bookingId } = await holdTomorrow();
      const slots = await tap(PHONE, `chg:${bookingId}`);
      assert.equal(getBooking(bookingId)!.status, 'expired');
      assert.ok(optionIds(slots).includes(slotId(tomorrow(), 1140)), 'released slot is offered again');
      const { bookingId: b2 } = await holdTomorrow(PHONE, 1200);
      const cxl = await say(PHONE, 'cancel');
      assert.match(bodyText(cxl), /Booking cancelled. No payment was taken/);
      assert.equal(getBooking(b2)!.status, 'expired');
    });
  });

  it('accepts a payment screenshot', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const { bookingId } = await holdTomorrow();
      await tap(PHONE, `pay:${bookingId}`);
      await handleInbound({ from: PHONE, id: 'wamid.img1', profileName: 'Ravi', timestamp: Date.now(), kind: 'media', text: '', replyId: '', rawType: 'image', mediaId: 'media-1' });
      assert.equal(getBooking(bookingId)!.status, 'pending_verification');
      assert.equal(get<{ media_id: string }>('SELECT media_id FROM payments WHERE booking_id = ?', bookingId)!.media_id, 'media-1');
    });
  });

  it('lets the customer resubmit after the owner rejects a payment', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const { bookingId } = await holdTomorrow();
      await tap(PHONE, `pay:${bookingId}`);
      await say(PHONE, '411111111111');
      const p = get<{ id: number }>("SELECT id FROM payments WHERE booking_id = ? AND status = 'pending'", bookingId)!;
      const before = mock().messagesFor(PHONE).length;
      await effects.onPaymentRejected(rejectPayment(p.id, 1, 'Amount not received'), 'Amount not received');
      assert.match(bodyText(mock().messagesFor(PHONE).slice(before).map((m) => m.msg)), /couldn't verify your payment[\s\S]*Amount not received/);
      const again = await say(PHONE, '422222222222');
      assert.match(bodyText(again), /submitted for verification/);
      assert.equal(getBooking(bookingId)!.status, 'pending_verification');
    });
  });
});

describe('concurrency and safety', () => {
  beforeEach(resetDb);

  it('two customers tapping the same slot at the same time: exactly one gets it', async () => {
    const t = makeTenant();
    await T(t, async () => {
      await holdTomorrow('919811111111', 1320);
      run("UPDATE bookings SET status = 'expired' WHERE 1"); // start clean, both customers sit on the slot list
      run('DELETE FROM slot_locks');
      for (const p of ['919822222222', '919833333333']) {
        await say(p, 'hi');
        await tap(p, 'book');
        await tap(p, 'd:tomorrow');
      }
      const [a, b] = await Promise.all([tap('919822222222', slotId(tomorrow(), 1140)), tap('919833333333', slotId(tomorrow(), 1140))]);
      const outcomes = [bodyText(a), bodyText(b)];
      assert.equal(outcomes.filter((o) => /Booking Summary/.test(o)).length, 1);
      assert.equal(outcomes.filter((o) => /just been booked/.test(o)).length, 1);
      assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM bookings WHERE status = 'held'")!.n, 1);
    });
  });

  it('a manual booking cannot take a slot a WhatsApp customer is holding, and vice versa', async () => {
    const t = makeTenant();
    await T(t, async () => {
      await holdTomorrow(PHONE, 1140);
      const walkIn = upsertCustomer('919800000002', 'Walk-in');
      assert.throws(() => createManualBooking({ customerId: walkIn.id, date: tomorrow(), start: 1140, slots: 1, name: 'W', phone: walkIn.phone, ownerId: 1 }), /just been booked/);
      createManualBooking({ customerId: walkIn.id, date: tomorrow(), start: 1260, slots: 1, name: 'W', phone: walkIn.phone, ownerId: 1 });
      await say('919844444444', 'hi');
      await tap('919844444444', 'book');
      const stale = await tap('919844444444', slotId(tomorrow(), 1260)); // tapping a slot that was just taken
      assert.match(bodyText(stale), /just been booked/);
    });
  });

  it('processes a duplicated webhook delivery only once', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const first = await say(PHONE, 'hi', '', 'Ravi', 'wamid.SAME');
      const dup = await say(PHONE, 'hi', '', 'Ravi', 'wamid.SAME');
      assert.equal(first.length, 1);
      assert.equal(dup.length, 0);
    });
  });

  it('expires unpaid holds, frees the slot and tells the customer', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const { bookingId } = await holdTomorrow();
      await tap(PHONE, `pay:${bookingId}`);
      const before = mock().messagesFor(PHONE).length;
      await runJobs(Date.now() + 11 * 60_000);
      assert.equal(getBooking(bookingId)!.status, 'expired');
      assert.match(bodyText(mock().messagesFor(PHONE).slice(before).map((m) => m.msg)), /hold on Tomorrow, 7:00 PM – 8:00 PM has expired/);
    });
  });

  it('sends each reminder once even when the scheduler runs repeatedly', async () => {
    const t = makeTenant('P', { reminder_hours_before: 3 });
    await T(t, async () => {
      const c = upsertCustomer(PHONE, 'Ravi');
      const d = addDays(today(), 2);
      const b = createManualBooking({ customerId: c.id, date: d, start: 1140, slots: 1, name: 'Ravi', phone: PHONE, ownerId: 1 });
      run('UPDATE bookings SET confirmed_at = ? WHERE id = ?', Date.now() - 86_400_000, b.id);
      const at = toEpoch(d, 1140) - 2 * 3_600_000;
      await runJobs(at);
      await runJobs(at + 60_000);
      await Promise.all([runJobs(at + 120_000), runJobs(at + 120_000)]);
      const reminders = mock().messagesFor(PHONE).filter((m) => /Reminder/.test(m.msg.kind === 'template' ? m.msg.fallbackText : 'body' in m.msg ? m.msg.body : ''));
      assert.equal(reminders.length, 1);
    });
  });

  it('retries WhatsApp sends that failed because of a network error', async () => {
    const t = makeTenant();
    await T(t, async () => {
      mock().failNext = 1;
      await say(PHONE, 'hi');
      assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE status = 'failed'")!.n, 1);
      assert.equal(await retryFailedSends(), 1);
      assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE status = 'failed'")!.n, 0);
      assert.match(bodyText(mock().messagesFor(PHONE).map((m) => m.msg)), /Welcome/);
    });
  });
});

describe('dates, invalid input and sessions', () => {
  beforeEach(resetDb);

  it('offers other dates, understands typed dates and refuses past ones', async () => {
    const t = makeTenant();
    await T(t, async () => {
      await say(PHONE, 'hi');
      await tap(PHONE, 'book');
      const list = await tap(PHONE, 'd:other');
      assert.equal(list[0]!.kind, 'list');
      assert.ok(optionIds(list).includes(`d:${addDays(today(), 2)}`));
      const typed = await say(PHONE, addDays(today(), 3).split('-').reverse().slice(0, 2).join('/'));
      assert.match(bodyText(typed), /slots available for/i);
      await tap(PHONE, 'book');
      const past = await tap(PHONE, `d:${addDays(today(), -1)}`);
      assert.match(bodyText(past), /already passed/);
      const far = await tap(PHONE, `d:${addDays(today(), 30)}`);
      assert.match(bodyText(far), /up to 7 days ahead/);
    });
  });

  it("never shows today's slots that have already started", async () => {
    const t = makeTenant('P', { open_time: 0, close_time: 1440 });
    await T(t, async () => {
      await say(PHONE, 'hi');
      await tap(PHONE, 'book');
      const msgs = await tap(PHONE, 'd:today');
      const now = nowLocal().minute;
      for (const id of optionIds(msgs).filter((i) => i.startsWith('s:'))) assert.ok(Number(id.split(':')[2]) > now);
    });
  });

  it('handles nonsense gracefully and always offers a way forward', async () => {
    const t = makeTenant();
    await T(t, async () => {
      await say(PHONE, 'hi');
      await tap(PHONE, 'book');
      const confused = await say(PHONE, 'asdfgh');
      assert.match(bodyText(confused), /didn't get that/);
      assert.deepEqual(optionTitles(confused), ['Today', 'Tomorrow', 'Choose Another Date']);
      const byNumber = await say(PHONE, '2'); // typed option number = "Tomorrow"
      assert.match(bodyText(byNumber), /slots available for tomorrow/i);
      const menu = await say(PHONE, 'menu');
      assert.match(bodyText(menu), /How can we help you/);
      const sticker = await handleInbound({ from: PHONE, id: 'x1', profileName: '', timestamp: Date.now(), kind: 'other', text: '', replyId: '', rawType: 'sticker' });
      assert.equal(sticker, undefined);
    });
  });

  it('restarts after the session expires', async () => {
    const t = makeTenant();
    await T(t, async () => {
      await say(PHONE, 'hi');
      await tap(PHONE, 'book');
      run('UPDATE chat_sessions SET updated_at = ?', Date.now() - SESSION_TTL_MS - 1000);
      const r = await say(PHONE, 'whatever');
      assert.match(bodyText(r), /previous session timed out/);
    });
  });
});

describe('my bookings and contact owner', () => {
  beforeEach(resetDb);

  async function confirmedBooking(daysAhead = 2) {
    const c = upsertCustomer(PHONE, 'Ravi');
    return createManualBooking({ customerId: c.id, date: addDays(today(), daysAhead), start: 1140, slots: 1, name: 'Ravi', phone: PHONE, ownerId: 1 });
  }

  it('shows upcoming bookings with payment status and balance', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const none = await tap(PHONE, 'mybk');
      assert.match(bodyText(none), /no upcoming bookings/);
      const b = await confirmedBooking();
      const one = await tap(PHONE, 'mybk');
      const txt = bodyText(one);
      assert.match(txt, new RegExp(`Booking ID: \\*${b.code}\\*`));
      assert.match(txt, /Status: Confirmed/);
      assert.match(txt, /Remaining Balance: ₹1,200/);
      assert.deepEqual(optionTitles(one), ['🔄 Reschedule', '❌ Cancel Booking', '🏠 Main Menu']);
    });
  });

  it('cancels with confirmation and notifies the owner', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const b = await confirmedBooking();
      const ask = await tap(PHONE, `cb:${b.id}`);
      assert.deepEqual(optionTitles(ask), ['Yes, Cancel', 'No, Keep It']);
      const done = await tap(PHONE, `cby:${b.id}`);
      assert.match(bodyText(done), /has been cancelled/);
      assert.equal(getBooking(b.id)!.status, 'cancelled');
      assert.equal(listNotifications()[0]!.type, 'cancelled');
    });
  });

  it("follows the owner's policy: no cancellation close to the start time", async () => {
    const t = makeTenant('P', { cancel_cutoff_hours: 72, reschedule_cutoff_hours: 72 });
    await T(t, async () => {
      const b = await confirmedBooking(1);
      const view = await tap(PHONE, 'mybk');
      assert.deepEqual(optionTitles(view), ['🏠 Main Menu']);
      const forced = await tap(PHONE, `cb:${b.id}`);
      assert.match(bodyText(forced), /can't be cancelled within 72 hours/);
      assert.equal(getBooking(b.id)!.status, 'confirmed');
    });
  });

  it('reschedules to another free slot', async () => {
    const t = makeTenant();
    await T(t, async () => {
      const b = await confirmedBooking();
      const dates = await tap(PHONE, `rb:${b.id}`);
      assert.match(bodyText(dates), /Select a new date/);
      const periods = await tap(PHONE, `rd:${b.id}:tomorrow`);
      assert.ok(optionIds(periods).includes(`rsp:${b.id}:${tomorrow()}:0:n`));
      const slots = await tap(PHONE, `rsp:${b.id}:${tomorrow()}:0:n`);
      assert.ok(optionIds(slots).includes(`rs:${b.id}:${tomorrow()}:1260`));
      const done = await tap(PHONE, `rs:${b.id}:${tomorrow()}:1260`);
      assert.match(bodyText(done), /moved to Tomorrow, 9:00 PM – 10:00 PM/);
      assert.equal(getBooking(b.id)!.date, tomorrow());
      assert.equal(listNotifications()[0]!.type, 'rescheduled');
    });
  });

  it("ignores attempts to act on someone else's booking", async () => {
    const t = makeTenant();
    await T(t, async () => {
      const b = await confirmedBooking();
      await tap('919899999999', `cby:${b.id}`);
      assert.equal(getBooking(b.id)!.status, 'confirmed');
    });
  });

  it('shares the owner contact', async () => {
    const t = makeTenant('PlayZone Turf', { owner_name: 'Arun', turf_location: 'Kochi' });
    await T(t, async () => {
      const r = await tap(PHONE, 'contact');
      assert.match(bodyText(r), /Contact PlayZone Turf[\s\S]*Arun[\s\S]*\+91 98765 00000[\s\S]*Kochi/);
      assert.equal(r[0]!.kind, 'cta');
      assert.equal(listNotifications()[0]!.type, 'contact_request');
    });
  });
});
