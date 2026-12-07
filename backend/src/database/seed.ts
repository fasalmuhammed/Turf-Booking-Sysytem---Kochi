import { get } from './index.js';
import { createHold, createManualBooking, recordPayment, requestPayment, submitPayment } from '../services/booking/bookings.js';
import { blockSlots } from '../services/booking/blocks.js';
import { customerForManualBooking, upsertCustomer } from '../services/booking/customers.js';
import { getSetting, ops, setSettings } from '../services/settings.js';
import { runWithTenant } from '../tenant.js';
import { addDays, nowLocal, today } from '../utils/time.js';

/**
 * Development / demo data: a few realistic bookings for today and tomorrow.
 * Only runs when the business has no bookings yet. Never used in production.
 */
export function seedDemoData(tenantId: number): boolean {
  return runWithTenant(tenantId, () => {
    if (get('SELECT 1 FROM bookings WHERE tenant_id = ? LIMIT 1', tenantId)) return false;
    if (!getSetting('upi_id')) {
      setSettings({
        business_phone: '919876543210',
        owner_name: 'Arun',
        turf_location: 'Plot 12, Sports Road, Kochi',
        maps_link: 'https://maps.google.com/?q=Kochi',
        upi_id: 'playzone@okaxis',
        upi_name: getSetting('turf_name'),
        open_time: 360,
        close_time: 1440,
        base_price: 1200,
        peak_enabled: true,
        peak_start: 1080,
        peak_end: 1320,
        peak_price: 1400,
        early_bird_enabled: true,
        early_bird_start: 360,
        early_bird_end: 540,
        early_bird_price: 900,
        advance_amount: 300,
      });
    }
    const o = ops();
    const t = today();
    const nowMin = nowLocal().minute;
    // next slot starts that are still in the future today
    const future = (n: number) => {
      const out: number[] = [];
      for (let s = o.open; s + o.slot <= Math.min(o.close, 1440) && out.length < n; s += o.slot) if (s > nowMin + 30) out.push(s);
      return out;
    };
    const people = [
      ['919811110001', 'Arjun'],
      ['919811110002', 'Rahul'],
      ['919811110003', 'Fahad'],
      ['919811110004', 'Sneha'],
      ['919811110005', 'Vikram'],
    ] as const;

    const todaySlots = future(4);
    const manual = (phone: string, name: string, date: string, start: number, paid: number) => {
      const c = customerForManualBooking(phone, name);
      const b = createManualBooking({ customerId: c.id, date, start, slots: 1, name, phone, ownerId: 0 });
      if (paid) recordPayment(b.id, { amount: paid, method: 'upi', actor: 'owner', actorId: 0 });
    };
    if (todaySlots[0] !== undefined) manual(people[0][0], people[0][1], t, todaySlots[0], 300);
    if (todaySlots[1] !== undefined) manual(people[1][0], people[1][1], t, todaySlots[1], 0);
    if (todaySlots[3] !== undefined) {
      const c = upsertCustomer(people[2][0], people[2][1]);
      const b = createHold({ customerId: c.id, date: t, start: todaySlots[3], slots: 1, name: people[2][1], phone: people[2][0] });
      requestPayment(b.id);
      submitPayment(b.id, { reference: '412345678901' });
    }
    const tm = addDays(t, 1);
    manual(people[3][0], people[3][1], tm, 1080, 300);
    manual(people[4][0], people[4][1], tm, 1200, 1400);
    blockSlots(tm, [420, 480], 'Maintenance', 0);
    return true;
  });
}
