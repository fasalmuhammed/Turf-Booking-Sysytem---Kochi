import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { makeTenant, resetDb, T, tomorrow } from './helpers.js';
import { get, migrate, run } from '../src/database/index.js';
import { migrations } from '../src/database/migrations.js';
import { daySlots, slotsForCalendarDay } from '../src/services/booking/availability.js';
import { blockSlots, unblockSlot } from '../src/services/booking/blocks.js';
import {
  BookingError,
  cancelBooking,
  claimReminder,
  completeFinished,
  createHold,
  createManualBooking,
  dueReminders,
  expireLapsedHolds,
  extendHold,
  getBooking,
  recordPayment,
  recordRefund,
  rejectPayment,
  releaseBooking,
  requestPayment,
  rescheduleBooking,
  submitPayment,
  verifyPayment,
  listBookings,
} from '../src/services/booking/bookings.js';
import { upsertCustomer } from '../src/services/booking/customers.js';
import { quote } from '../src/services/booking/pricing.js';
import { ops } from '../src/services/settings.js';
import { homeStats, paymentsOverview } from '../src/services/stats.js';
import { addDays, calendarDay, compactRange, parseUserDate, today, toEpoch } from '../src/utils/time.js';

const hold = (phone: string, date: string, start: number, slots = 1, nowMs?: number) => {
  const c = upsertCustomer(phone, 'Test');
  return createHold({ customerId: c.id, date, start, slots, name: 'Test', phone, nowMs });
};
const manual = (date: string, start: number, slots = 1, phone = '919800000099') => {
  const c = upsertCustomer(phone, 'Walk-in');
  return createManualBooking({ customerId: c.id, date, start, slots, name: 'Walk-in', phone, ownerId: 1 });
};
/** held → pending_payment → pending_verification → confirmed */
const bookAndPay = (phone: string, date: string, start: number) => {
  const b = hold(phone, date, start);
  requestPayment(b.id);
  const { payment } = submitPayment(b.id, { reference: `4${String(start).padStart(11, '0')}` });
  return verifyPayment(payment.id, 1);
};

describe('time utilities', () => {
  it('formats compact ranges and late-night times', () => {
    assert.equal(compactRange(1140, 1200), '7–8 PM');
    assert.equal(compactRange(1380, 1440), '11 PM–12 AM');
    assert.equal(compactRange(1110, 1170), '6:30–7:30 PM');
    assert.equal(calendarDay('2026-12-07', 1500), '2026-12-08');
    assert.equal(new Date(toEpoch('2026-11-05', 1500)).toISOString(), '2026-11-05T19:30:00.000Z');
  });
  it('parses dates customers type and never returns past dates', () => {
    const now = toEpoch('2026-12-07', 600); // Mon 7 Dec 2026, 10 AM IST
    assert.equal(parseUserDate('today', now), '2026-12-07');
    assert.equal(parseUserDate('tomorrow', now), '2026-12-08');
    assert.equal(parseUserDate('friday', now), '2026-12-11');
    assert.equal(parseUserDate('15', now), '2026-12-15');
    assert.equal(parseUserDate('3', now), '2027-01-03'); // 3 Dec is past → next month
    assert.equal(parseUserDate('15/12', now), '2026-12-15');
    assert.equal(parseUserDate('15 dec', now), '2026-12-15');
    assert.equal(parseUserDate('Dec 15th', now), '2026-12-15');
    assert.equal(parseUserDate('31/02', now), null);
    assert.equal(parseUserDate('hello', now), null);
  });
});

describe('pricing', () => {
  beforeEach(resetDb);
  it('applies early-bird and peak prices automatically and caps the advance', () => {
    const t = makeTenant('P', { peak_enabled: true, peak_start: 1080, peak_end: 1320, peak_price: 1500, early_bird_enabled: true, early_bird_start: 360, early_bird_end: 540, early_bird_price: 900, advance_amount: 300 });
    T(t, () => {
      const o = ops();
      assert.equal(quote(o, 1080, 1).total, 1500);
      const early = quote(o, 360, 1);
      assert.equal(early.total, 900);
      assert.equal(early.discount, 300);
      assert.equal(early.note, 'Early bird');
      assert.equal(quote(o, 600, 2).total, 2400);
      assert.equal(quote(o, 600, 1).advance, 300);
    });
    const cheap = makeTenant('Q', { base_price: 200, advance_amount: 300 });
    T(cheap, () => assert.equal(quote(ops(), 600, 1).advance, 200));
  });
});

describe('availability and double-booking prevention', () => {
  beforeEach(resetDb);

  it('hides held, booked and blocked slots and never allows overlaps', () => {
    const t = makeTenant();
    T(t, () => {
      const d = tomorrow();
      assert.equal(slotsForCalendarDay(d).length, 18); // 6 AM – midnight
      hold('919811111111', d, 1140);
      manual(d, 1200);
      blockSlots(d, [1260, 1320], 'Maintenance', 1);
      const free = slotsForCalendarDay(d).map((s) => s.start);
      for (const s of [1140, 1200, 1260, 1320]) assert.ok(!free.includes(s));
      assert.throws(() => hold('919822222222', d, 1140), (e: Error) => e instanceof BookingError && e.code === 'unavailable');
      assert.throws(() => manual(d, 1140), BookingError);
      assert.throws(() => blockSlots(d, [1200], '', 1), BookingError);
      const states = Object.fromEntries(daySlots(d).map((s) => [s.start, s.state]));
      assert.equal(states[1140], 'held');
      assert.equal(states[1200], 'confirmed');
      assert.equal(states[1260], 'blocked');
    });
  });

  it('enforces no-overlap in the database itself (slot_locks primary key)', () => {
    const t = makeTenant();
    T(t, () => {
      const b = manual(tomorrow(), 1140);
      const lock = get<{ turf_id: number; unit: number }>('SELECT turf_id, unit FROM slot_locks WHERE booking_id = ?', b.id)!;
      assert.throws(() => run('INSERT INTO slot_locks (turf_id, unit, tenant_id, booking_id) VALUES (?, ?, ?, 999)', lock.turf_id, lock.unit, t), /UNIQUE/);
    });
  });

  it('frees a slot as soon as its hold lapses, and expires the hold', () => {
    const t = makeTenant();
    T(t, () => {
      const d = tomorrow();
      const now = Date.now();
      const b = hold('919811111111', d, 1140, 1, now);
      const later = now + 11 * 60_000;
      assert.ok(slotsForCalendarDay(d, later).some((s) => s.start === 1140), 'lapsed hold no longer blocks');
      const c = upsertCustomer('919822222222', 'B');
      const other = createHold({ customerId: c.id, date: d, start: 1140, slots: 1, name: 'B', phone: c.phone, nowMs: later });
      assert.equal(getBooking(b.id)!.status, 'expired');
      assert.equal(other.status, 'held');
    });
  });

  it('extends a hold only while the next slot is free', () => {
    const t = makeTenant();
    T(t, () => {
      const d = tomorrow();
      const b = hold('919811111111', d, 1140);
      const ext = extendHold(b.id, b.customer_id)!;
      assert.equal(ext.end_minute, 1260);
      assert.equal(ext.total_amount, 2400);
      manual(d, 1260);
      assert.equal(extendHold(b.id, b.customer_id), null);
      assert.equal(extendHold(b.id, 999999), null, "can't extend someone else's hold");
    });
  });

  it('releases the previous hold when the customer picks another slot', () => {
    const t = makeTenant();
    T(t, () => {
      const d = tomorrow();
      const a = hold('919811111111', d, 1140);
      hold('919811111111', d, 1200);
      assert.equal(getBooking(a.id)!.status, 'expired');
      assert.ok(slotsForCalendarDay(d).some((s) => s.start === 1140));
    });
  });

  it('handles grounds open past midnight', () => {
    const t = makeTenant('Night', { close_time: 1500 }); // 6 AM – 1 AM
    T(t, () => {
      const d = tomorrow();
      const late = hold('919811111111', d, 1440); // 12–1 AM, belongs to operating date d
      assert.equal(calendarDay(late.date, late.start_minute), addDays(d, 1));
      // the 12–1 AM slot is offered under the next calendar day, not under d
      assert.ok(!slotsForCalendarDay(d).some((s) => s.date === d && s.start === 1440));
      releaseBooking(late.id, 'test');
      const next = slotsForCalendarDay(addDays(d, 1));
      assert.equal(next[0]!.date, d);
      assert.equal(next[0]!.start, 1440);
      manual(d, 1440);
      assert.ok(!slotsForCalendarDay(addDays(d, 1)).some((s) => s.date === d && s.start === 1440));
    });
  });

  it('is atomic across processes: only one of two racing bookings wins', async () => {
    const { spawn } = await import('node:child_process');
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudex-race-'));
    const db = path.join(dir, 'race.db');
    const runWorker = (phone: string, startAt = 0) =>
      new Promise<string>((resolve) => {
        const p = spawn(process.execPath, ['--import', 'tsx', 'tests/fixtures/race-worker.ts', db, phone, String(startAt)], {
          env: { ...process.env, DATABASE_PATH: db },
        });
        let out = '';
        p.stdout.on('data', (d) => (out += d));
        p.stderr.on('data', (d) => (out += d));
        p.on('close', () => resolve(out.trim().split('\n').pop() ?? ''));
      });
    await runWorker('setup');
    const startAt = Date.now() + 4000; // all processes are loaded by then and fire together
    const results = await Promise.all(['919800000001', '919800000002', '919800000003', '919800000004'].map((p) => runWorker(p, startAt)));
    assert.equal(results.filter((r) => r === 'OK').length, 1, `results: ${results.join(', ')}`);
    assert.equal(results.filter((r) => r === 'TAKEN').length, 3, `results: ${results.join(', ')}`);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('payments', () => {
  beforeEach(resetDb);

  it('confirms only after the owner verifies a submitted payment', () => {
    const t = makeTenant();
    T(t, () => {
      const b = hold('919811111111', tomorrow(), 1140);
      assert.equal(b.code, 'PZ1001');
      assert.equal(requestPayment(b.id).booking.status, 'pending_payment');
      const s = submitPayment(b.id, { reference: '412345678901' });
      assert.equal(s.booking.status, 'pending_verification');
      assert.equal(s.booking.payment_status, 'pending_verification');
      assert.equal(s.booking.amount_paid, 0);
      // the slot stays reserved while waiting for verification, even past the hold time
      expireLapsedHolds(Date.now() + 60 * 60_000);
      assert.equal(getBooking(b.id)!.status, 'pending_verification');
      assert.equal(submitPayment(b.id, { reference: '412345678901' }).duplicate, true);
      const r = verifyPayment(s.payment.id, 1);
      assert.equal(r.confirmedNow, true);
      assert.equal(r.booking.status, 'confirmed');
      assert.equal(r.booking.payment_status, 'partially_paid');
      assert.equal(r.booking.amount_paid, 300);
      assert.equal(verifyPayment(s.payment.id, 1).duplicate, true, 'verifying twice records nothing');
      assert.equal(getBooking(b.id)!.amount_paid, 300);
    });
  });

  it('lets the customer resubmit after a rejection, within a fresh hold window', () => {
    const t = makeTenant();
    T(t, () => {
      const b = hold('919811111111', tomorrow(), 1140);
      requestPayment(b.id);
      const s = submitPayment(b.id, { reference: '111111111111' });
      const now = Date.now();
      const rejected = rejectPayment(s.payment.id, 1, 'Not received', now);
      assert.equal(rejected.status, 'pending_payment');
      assert.equal(rejected.payment_status, 'rejected');
      assert.ok(rejected.hold_expires_at! > now);
      const again = submitPayment(b.id, { reference: '222222222222' });
      assert.equal(again.booking.status, 'pending_verification');
      assert.equal(verifyPayment(again.payment.id, 1).booking.status, 'confirmed');
      // rejected payments never count as money received
      assert.equal(getBooking(b.id)!.amount_paid, 300);
    });
  });

  it('flags a refund when a late payment arrives after the slot was taken', () => {
    const t = makeTenant();
    T(t, () => {
      const d = tomorrow();
      const now = Date.now();
      const b = hold('919811111111', d, 1140, 1, now);
      requestPayment(b.id, now);
      const later = now + 11 * 60_000;
      expireLapsedHolds(later);
      manual(d, 1140);
      assert.throws(() => submitPayment(b.id, { reference: '412345678901' }, later), BookingError);
      const r = recordPayment(b.id, { amount: 300, method: 'upi', providerId: 'pay_123', actor: 'system', actorId: null }, later);
      assert.equal(r.conflict, true);
      assert.equal(r.booking.status, 'cancelled');
      assert.equal(r.booking.refund_due, 300);
      recordRefund(b.id, 300, 'UTR999', 1);
      assert.equal(getBooking(b.id)!.payment_status, 'refunded');
      assert.equal(getBooking(b.id)!.refund_due, 0);
    });
  });

  it('records balance payments once per idempotency key and never more than is due', () => {
    const t = makeTenant();
    T(t, () => {
      const b = bookAndPay('919811111111', tomorrow(), 1140).booking;
      const first = recordPayment(b.id, { amount: 900, method: 'cash', idempotencyKey: 'key-abcdef-1', actor: 'owner', actorId: 1 });
      assert.equal(first.booking.payment_status, 'paid');
      const retry = recordPayment(b.id, { amount: 900, method: 'cash', idempotencyKey: 'key-abcdef-1', actor: 'owner', actorId: 1 });
      assert.equal(retry.duplicate, true);
      assert.equal(getBooking(b.id)!.amount_paid, 1200);
      assert.throws(() => recordPayment(b.id, { amount: 1, method: 'cash', actor: 'owner', actorId: 1 }), /fully paid/);
    });
  });

  it('counts only verified money in collections', () => {
    const t = makeTenant();
    T(t, () => {
      const now = Date.now();
      const b = hold('919811111111', tomorrow(), 1140);
      requestPayment(b.id);
      submitPayment(b.id, { reference: '412345678901' });
      assert.equal(homeStats(now).todayCollections, 0);
      assert.equal(homeStats(now).pendingPayments, 1);
      assert.equal(paymentsOverview(now).pendingAdvances.amount, 300);
      const m = manual(tomorrow(), 1260);
      recordPayment(m.id, { amount: 500, method: 'cash', actor: 'owner', actorId: 1 });
      assert.equal(homeStats(now).todayCollections, 500);
      assert.equal(paymentsOverview(now).outstandingBalances.amount, 700);
    });
  });
});

describe('cancellation, rescheduling and completion', () => {
  beforeEach(resetDb);

  it('applies the customer policy and frees the slot', () => {
    const t = makeTenant('P', { cancel_cutoff_hours: 6, refund_on_cancel: true });
    T(t, () => {
      const d = addDays(today(), 3);
      const b = bookAndPay('919811111111', d, 1140).booking;
      const c = cancelBooking(b.id, { by: 'customer', actorId: b.customer_id });
      assert.equal(c.status, 'cancelled');
      assert.equal(c.refund_due, 300);
      assert.ok(slotsForCalendarDay(d).some((s) => s.start === 1140));
      // within the cut-off the customer can't cancel, the owner can
      const soon = Date.now() + 60 * 60_000;
      const b2 = bookAndPay('919822222222', d, 1200).booking;
      assert.throws(() => cancelBooking(b2.id, { by: 'customer', actorId: 1 }, toEpoch(d, 1200) - 60 * 60_000), /can't be cancelled/);
      assert.equal(cancelBooking(b2.id, { by: 'owner', actorId: 1 }, soon).status, 'cancelled');
    });
  });

  it('moves a booking and its slot lock together', () => {
    const t = makeTenant();
    T(t, () => {
      const d = addDays(today(), 2);
      const b = bookAndPay('919811111111', d, 1140).booking;
      manual(d, 1260);
      assert.throws(() => rescheduleBooking(b.id, d, 1260, { by: 'customer', actorId: 1 }), BookingError);
      const { booking } = rescheduleBooking(b.id, d, 1320, { by: 'customer', actorId: 1 });
      assert.equal(booking.start_minute, 1320);
      assert.equal(booking.reschedule_count, 1);
      const free = slotsForCalendarDay(d).map((s) => s.start);
      assert.ok(free.includes(1140) && !free.includes(1320));
      assert.throws(() => rescheduleBooking(b.id, d, 1380, { by: 'customer', actorId: 1 }), /already been rescheduled/);
      assert.equal(rescheduleBooking(b.id, d, 1380, { by: 'owner', actorId: 1 }).booking.start_minute, 1380);
    });
  });

  it('completes bookings after they end', () => {
    const t = makeTenant();
    T(t, () => {
      const b = bookAndPay('919811111111', tomorrow(), 1140).booking;
      completeFinished(toEpoch(b.date, b.end_minute) + 1000);
      assert.equal(getBooking(b.id)!.status, 'completed');
      assert.equal(listBookings({ status: 'completed' }).length, 1);
    });
  });
});

describe('reminders', () => {
  beforeEach(resetDb);
  it('selects due reminders and claims each exactly once', () => {
    const t = makeTenant('P', { reminder_hours_before: 2 });
    T(t, () => {
      const b = bookAndPay('919811111111', addDays(today(), 2), 1140).booking;
      const at = toEpoch(b.date, 1140) - 90 * 60_000;
      assert.deepEqual(dueReminders(at).map((x) => x.id), [b.id]);
      assert.equal(claimReminder(b.id, at), true);
      assert.equal(claimReminder(b.id, at), false);
      assert.equal(dueReminders(at).length, 0);
    });
  });
});

describe('tenant isolation', () => {
  beforeEach(resetDb);
  it("never exposes one business's records to another", () => {
    const a = makeTenant('Alpha Arena');
    const b = makeTenant('Beta Box');
    const bookingA = T(a, () => manual(tomorrow(), 1140));
    T(b, () => {
      assert.equal(getBooking(bookingA.id), undefined);
      assert.equal(listBookings().length, 0);
      // the same time is free for the other business
      assert.equal(manual(tomorrow(), 1140).code, 'BB1001');
    });
    T(a, () => {
      assert.equal(listBookings().length, 1);
      assert.throws(() => unblockSlot(999, 1), BookingError);
    });
    assert.throws(() => listBookings(), /No tenant context/);
  });
});

describe('migration from the original turf-booking schema', () => {
  it('preserves bookings, payments, customers and the admin account', () => {
    const d = new DatabaseSync(':memory:');
    d.exec(migrations[0] as string);
    d.exec('PRAGMA user_version = 1');
    const now = Date.now();
    d.exec(`
      INSERT INTO locations (id, name, address, maps_url, contact_phone, created_at) VALUES (1, 'Main', '12 Road', 'https://maps.example', '9000000000', ${now});
      INSERT INTO turfs (id, location_id, name, open_minute, close_minute, slot_minutes, base_price, advance_percent, created_at, updated_at) VALUES (1, 1, 'Turf A', 360, 1440, 60, 1000, 30, ${now}, ${now});
      INSERT INTO turfs (id, location_id, name, created_at, updated_at) VALUES (2, 1, 'Turf B', ${now}, ${now});
      INSERT INTO customers (id, phone, name, created_at, last_seen_at) VALUES (1, '919811111111', 'Asha', ${now}, ${now});
      INSERT INTO bookings (id, code, turf_id, customer_id, date, start_minute, end_minute, contact_name, contact_phone, gross_amount, total_amount, payment_option, amount_required, amount_paid, status, payment_status, created_at, updated_at)
        VALUES (1, 'TBAAAAAA', 1, 1, '2099-01-01', 1140, 1200, 'Asha', '919811111111', 1000, 1000, 'advance', 300, 300, 'confirmed', 'advance_paid', ${now}, ${now}),
               (2, 'TBBBBBBB', 1, 1, '2099-01-02', 1140, 1200, 'Asha', '919811111111', 1000, 1000, 'advance', 300, 0, 'pending_payment', 'verification_pending', ${now}, ${now}),
               (3, 'TBCCCCCC', 2, 1, '2020-01-01', 600, 660, 'Asha', '919811111111', 1000, 1000, 'full', 1000, 0, 'no_show', 'unpaid', ${now}, ${now});
      INSERT INTO payments (booking_id, amount, method, reference, status, created_at, verified_at) VALUES (1, 300, 'upi', 'UTR1', 'success', ${now}, ${now});
      INSERT INTO payments (booking_id, amount, method, reference, status, created_at) VALUES (2, 300, 'upi_manual', 'screenshot:media123', 'pending', ${now});
      INSERT INTO settings (key, value) VALUES ('business_name', 'Green Field'), ('upi_vpa', 'gf@okaxis');
      INSERT INTO admins (username, password_hash, created_at) VALUES ('boss', 'scrypt$x', ${now});
    `);
    migrate(d, ':memory:');
    const q = <R>(sql: string) => d.prepare(sql).all() as R[];
    assert.equal((d.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, migrations.length);
    assert.deepEqual(q<{ slug: string; booking_prefix: string }>('SELECT slug, booking_prefix FROM tenants').map((r) => [r.slug, r.booking_prefix]), [['green-field', 'GF']]);
    const bk = q<{ code: string; status: string; payment_status: string; advance_amount: number }>('SELECT code, status, payment_status, advance_amount FROM bookings ORDER BY id');
    assert.deepEqual(bk.map((r) => [r.code, r.status, r.payment_status]), [
      ['TBAAAAAA', 'confirmed', 'partially_paid'],
      ['TBBBBBBB', 'pending_verification', 'pending_verification'],
      ['TBCCCCCC', 'completed', 'unpaid'],
    ]);
    const pays = q<{ status: string; media_id: string }>('SELECT status, media_id FROM payments ORDER BY id');
    assert.deepEqual(pays.map((p) => p.status), ['verified', 'pending']);
    assert.equal(pays[1]!.media_id, 'media123');
    assert.equal(q<{ n: number }>('SELECT COUNT(*) AS n FROM slot_locks')[0]!.n, 4, 'live bookings hold their slots (2 × 30-min units each)');
    assert.deepEqual(q<{ username: string }>('SELECT username FROM owners').map((o) => o.username), ['boss']);
    const settings = Object.fromEntries(q<{ key: string; value: string }>('SELECT key, value FROM settings').map((r) => [r.key, r.value]));
    assert.equal(settings.upi_id, 'gf@okaxis');
    assert.equal(settings.base_price, '1000');
    assert.equal(settings.business_phone, '919000000000');
    assert.equal(q<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'legacy_locations'")[0]!.n, 1);
    d.close();
  });
});
