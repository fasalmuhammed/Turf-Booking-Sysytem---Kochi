import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bodyText, makeTenant, optionIds, optionTitles, resetDb, say, T, tap, tomorrow } from './helpers.js';
import { slotsForCalendarDay } from '../src/services/booking/availability.js';
import { blockSlots } from '../src/services/booking/blocks.js';
import { createManualBooking, getBooking } from '../src/services/booking/bookings.js';
import { upsertCustomer } from '../src/services/booking/customers.js';
import { quote } from '../src/services/booking/pricing.js';
import { addGround, defaultGround, listGrounds, updateGround } from '../src/services/grounds.js';
import { ops } from '../src/services/settings.js';
import { addDays, today } from '../src/utils/time.js';

const PHONE = '919876543210';

/** Two grounds like a 7s + 5s venue: the 7s costs ₹1,500/hr, the 5s ₹1,000/hr. */
function twoGrounds(settings = {}) {
  const t = makeTenant('PLAYMAKERS', settings);
  T(t, () => {
    updateGround(defaultGround().id, { name: 'PLAYMAKERS 7s FOOTBALL & BIG BOX CRICKET', shortName: '7s', sports: ['Football', 'Big Box Cricket'], basePrice: 1500 });
    addGround({ name: 'PLAYMAKERS 5s FOOTBALL & BOX CRICKET', shortName: '5s', sports: ['Football', 'Box Cricket'], basePrice: 1000 });
  });
  return t;
}

/** Next Saturday (operating date). */
function nextSaturday(): string {
  let d = addDays(today(), 1);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 6) d = addDays(d, 1);
  return d;
}

describe('Several grounds', () => {
  beforeEach(resetDb);

  it('keeps each ground’s slots separate', () => {
    const t = twoGrounds();
    T(t, () => {
      const [g7, g5] = listGrounds();
      const c = upsertCustomer('919800000001', 'Asha');
      createManualBooking({ customerId: c.id, date: tomorrow(), start: 1140, slots: 1, name: 'Asha', phone: c.phone, ownerId: 1, turfId: g7!.id });
      assert.ok(!slotsForCalendarDay(tomorrow(), Date.now(), g7!.id).some((s) => s.start === 1140), '7s slot taken');
      assert.ok(slotsForCalendarDay(tomorrow(), Date.now(), g5!.id).some((s) => s.start === 1140), '5s slot still free');
      // the same time on the 5s ground can still be booked, a second 7s booking cannot
      createManualBooking({ customerId: c.id, date: tomorrow(), start: 1140, slots: 1, name: 'Asha', phone: c.phone, ownerId: 1, turfId: g5!.id });
      assert.throws(() => createManualBooking({ customerId: c.id, date: tomorrow(), start: 1140, slots: 1, name: 'Asha', phone: c.phone, ownerId: 1, turfId: g7!.id }), /just been booked/);
      // blocking applies to one ground only
      blockSlots(tomorrow(), [600], 'Maintenance', 1, Date.now(), g5!.id);
      assert.ok(slotsForCalendarDay(tomorrow(), Date.now(), g7!.id).some((s) => s.start === 600));
      assert.ok(!slotsForCalendarDay(tomorrow(), Date.now(), g5!.id).some((s) => s.start === 600));
    });
  });

  it('prices each ground on its own, with weekend and percentage advance', () => {
    const t = twoGrounds({ advance_type: 'percent', advance_percent: 25 });
    T(t, () => {
      const [g7, g5] = listGrounds();
      assert.equal(quote(ops(g7!.id), 1140, 1, tomorrow()).total, 1500);
      assert.equal(quote(ops(g5!.id), 1140, 2, tomorrow()).total, 2000);
      assert.equal(quote(ops(g5!.id), 1140, 2, tomorrow()).advance, 500, '25% of ₹2,000');
      updateGround(g7!.id, { weekendPrice: 1800 });
      const sat = nextSaturday();
      assert.equal(quote(ops(g7!.id), 1140, 1, sat).total, 1800);
      assert.equal(quote(ops(g7!.id), 1140, 1, sat).note, 'Weekend');
      assert.equal(quote(ops(g5!.id), 1140, 1, sat).total, 1000, 'no weekend price on the 5s');
    });
  });

  it('asks for ground and sport on WhatsApp and books the right ground', async () => {
    const t = twoGrounds({ advance_type: 'percent', advance_percent: 25 });
    await T(t, async () => {
      const [, g5] = listGrounds();
      const pick = await tap(PHONE, 'book');
      assert.match(bodyText(pick), /What would you like to play/);
      assert.match(bodyText(pick), /PLAYMAKERS 5s FOOTBALL & BOX CRICKET\*\nFootball · Box Cricket · ₹1,000\/hr/);
      assert.deepEqual(optionTitles(pick), ['7s Football', '7s Big Box Cricket', '5s Football', '5s Box Cricket']);

      const dates = await tap(PHONE, `g:${g5!.id}:Box Cricket`);
      assert.match(bodyText(dates), /Select your booking date for \*5s Box Cricket\*/);
      await tap(PHONE, 'd:tomorrow');
      const slots = await say(PHONE, '', `sp:${tomorrow()}:0:e`);
      assert.match(bodyText(slots), /₹1,000/);
      const slotId = optionIds(slots).find((i) => i.startsWith(`s:${tomorrow()}:1140`))!;
      assert.equal(slotId, `s:${tomorrow()}:1140:${g5!.id}`);

      const summary = await tap(PHONE, slotId);
      assert.match(bodyText(summary), /Ground: PLAYMAKERS 5s FOOTBALL & BOX CRICKET · Box Cricket/);
      assert.match(bodyText(summary), /Advance Payment: ₹250/);
      const id = Number(optionIds(summary).find((i) => i.startsWith('pay:'))!.split(':')[1]);
      const b = getBooking(id)!;
      assert.equal(b.turf_id, g5!.id);
      assert.equal(b.sport, 'Box Cricket');

      // a typed number picks a row of the ground list too
      await say(PHONE, 'menu');
      await tap(PHONE, 'book');
      assert.match(bodyText(await say(PHONE, '1')), /for \*7s Football\*/);
    });
  });

  it('skips the ground question when there is only one ground and sport', async () => {
    const t = makeTenant();
    await T(t, async () => {
      assert.deepEqual(optionTitles(await tap(PHONE, 'book')), ['Today', 'Tomorrow', 'Choose Another Date']);
    });
  });
});

describe('No cancellation, no refund', () => {
  beforeEach(resetDb);

  it('tells the customer before paying, and refuses a customer cancellation', async () => {
    const t = makeTenant('PLAYMAKERS', { allow_customer_cancel: false, refund_on_cancel: false });
    await T(t, async () => {
      await tap(PHONE, 'book');
      await tap(PHONE, 'd:tomorrow');
      const summary = await tap(PHONE, `s:${tomorrow()}:1140`);
      assert.match(bodyText(summary), /Bookings can't be cancelled, and the advance is not refundable/);
      const id = Number(optionIds(summary).find((i) => i.startsWith('pay:'))!.split(':')[1]);
      await tap(PHONE, `pay:${id}`);
      const reply = await tap(PHONE, `cb:${id}`);
      assert.match(bodyText(reply), /can't be cancelled, and the advance is not refundable/);
      assert.equal(getBooking(id)!.status, 'pending_payment');
    });
  });
});
