/**
 * Separate OS process used by the concurrency test. "setup" creates the
 * business; otherwise it waits for a shared start time, then tries to hold
 * the same slot as its siblings and prints OK or TAKEN.
 */
process.env.NODE_ENV = 'test';
process.env.WHATSAPP_MODE = 'simulator';
const [db, phone, startAt] = process.argv.slice(2) as [string, string, string | undefined];
const { openDatabase, closeDatabase } = await import('../../src/database/index.js');
const { createTenant, listTenants } = await import('../../src/services/tenants.js');
const { createHold, BookingError } = await import('../../src/services/booking/bookings.js');
const { upsertCustomer } = await import('../../src/services/booking/customers.js');
const { runWithTenant } = await import('../../src/tenant.js');
const { addDays, today } = await import('../../src/utils/time.js');

openDatabase(db);
if (phone === 'setup') {
  createTenant({ name: 'Race Turf', settings: { open_time: 360, close_time: 1440, min_lead_minutes: 0 } });
  console.log('READY');
} else {
  const t = listTenants()[0]!;
  const go = Number(startAt ?? 0);
  while (Date.now() < go) {
    /* spin until every process is ready, so they really race */
  }
  runWithTenant(t.id, () => {
    const c = upsertCustomer(phone, 'Racer');
    try {
      createHold({ customerId: c.id, date: addDays(today(), 1), start: 1140, slots: 1, name: 'Racer', phone });
      console.log('OK');
    } catch (err) {
      console.log(err instanceof BookingError && err.code === 'unavailable' ? 'TAKEN' : `ERROR ${(err as Error).message}`);
    }
  });
}
closeDatabase();
