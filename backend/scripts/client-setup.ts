/**
 * Sets up a client business from its profile (clients/<name>.json): the
 * business, its grounds and prices, its settings and the owner's login, in the
 * client's own database (data/<slug>.sqlite).
 *
 *   npm run client:setup -- playmakers             first time
 *   npm run client:setup -- playmakers --sample    also add a few sample bookings (for a demo)
 *   npm run client:setup -- playmakers --reset     start over (the old database is moved to data/backups/)
 */
import { clientName, databasePath, profile } from './client-env.js';
import fs from 'node:fs';
import path from 'node:path';

const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith('--')));

const { closeDatabase, openDatabase } = await import('../src/database/index.js');
const { createOwner } = await import('../src/services/auth.service.js');
const { validateSettings } = await import('../src/services/settings-schema.js');
const { getAllSettings, setSettings } = await import('../src/services/settings.js');
const { createTenant } = await import('../src/services/tenants.js');
const { addGround, defaultGround, listGrounds, updateGround } = await import('../src/services/grounds.js');
const { runWithTenant } = await import('../src/tenant.js');
const { createHold, createManualBooking, recordPayment, requestPayment, submitPayment } = await import('../src/services/booking/bookings.js');
const { customerForManualBooking, upsertCustomer } = await import('../src/services/booking/customers.js');
const { ops } = await import('../src/services/settings.js');
const { addDays, nowLocal, today } = await import('../src/utils/time.js');

if (fs.existsSync(databasePath)) {
  if (!flags.has('--reset')) {
    console.error(`${databasePath} already exists. To start over, run again with --reset (the old database is kept in data/backups/).`);
    process.exit(1);
  }
  const backups = path.resolve('data', 'backups');
  fs.mkdirSync(backups, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(databasePath + ext)) fs.renameSync(databasePath + ext, path.join(backups, `${path.basename(databasePath)}${ext}.${stamp}.bak`));
  }
  console.log(`💾 Old database moved to data/backups/ (${stamp})`);
}

if (!profile.grounds?.length) {
  console.error('The profile needs at least one ground.');
  process.exit(1);
}

openDatabase(databasePath);
try {
  const t = createTenant({ name: profile.business.name, slug: profile.business.slug, bookingPrefix: profile.business.bookingPrefix });
  runWithTenant(t.id, () => {
    setSettings(validateSettings(profile.settings ?? {}, getAllSettings()));
    const [first, ...rest] = profile.grounds;
    const asInput = (g: typeof first) => ({
      name: g!.name,
      shortName: g!.shortName,
      sports: g!.sports,
      basePrice: g!.basePrice ?? null,
      peakPrice: g!.peakPrice ?? null,
      weekendPrice: g!.weekendPrice ?? null,
    });
    updateGround(defaultGround().id, asInput(first));
    for (const g of rest) addGround(asInput(g));
    if (flags.has('--sample')) addSamples();
  });
  createOwner(t.id, profile.owner.username, profile.owner.password, profile.owner.name ?? '');

  console.log(`✅ ${profile.business.name} is set up in ${databasePath}`);
  runWithTenant(t.id, () => {
    for (const g of listGrounds()) console.log(`   Ground: ${g.name} (${g.short_name || '-'}) · ${g.sports.replace(/,/g, ', ')} · ₹${g.base_price ?? getAllSettings().base_price}/hr`);
  });
  console.log(`   Owner login: ${profile.owner.username.toLowerCase()} (password in clients/${clientName}.json)`);
  if (flags.has('--sample')) console.log('   Sample bookings added (fake customers, for a demo).');
  console.log(`   Start it with: npm run client -- ${clientName}`);
  if (profile.todo?.length) {
    console.log('\n   Still to get from the client:');
    for (const item of profile.todo) console.log(`   - ${item}`);
  }
} catch (err) {
  console.error(`❌ ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  closeDatabase();
}

/**
 * A few bookings on today's and tomorrow's free slots, spread over the grounds,
 * with fake customers (91981111xxxx numbers): enough to show the app with data.
 */
function addSamples() {
  const grounds = listGrounds();
  const o = ops();
  const t = today();
  const tm = addDays(t, 1);
  const nowMin = nowLocal().minute;
  const free = (n: number) => {
    const out: number[] = [];
    for (let s = o.open; s + o.slot <= Math.min(o.close, 1440) && out.length < n; s += o.slot) if (s > nowMin + 30) out.push(s);
    return out;
  };
  const g = (i: number) => grounds[i % grounds.length]!;
  const sportOf = (i: number, k = 0) => g(i).sports.split(',')[k % g(i).sports.split(',').length]!.trim();
  const people = [
    ['919811110001', 'Arjun'],
    ['919811110002', 'Rahul'],
    ['919811110003', 'Fahad'],
    ['919811110004', 'Sneha'],
    ['919811110005', 'Vikram'],
    ['919811110006', 'Nikhil'],
  ] as const;
  const manual = (p: number, date: string, start: number, ground: number, sport: number, paidPart: number) => {
    const [phone, name] = people[p]!;
    const c = customerForManualBooking(phone, name);
    const b = createManualBooking({ customerId: c.id, date, start, slots: 1, name, phone, ownerId: 0, turfId: g(ground).id, sport: sportOf(ground, sport), notes: 'Sample booking' });
    if (paidPart) recordPayment(b.id, { amount: Math.round(b.total_amount * paidPart), method: 'upi', actor: 'owner', actorId: 0 });
  };
  const todays = free(3);
  if (todays[0] !== undefined) manual(0, t, todays[0], 0, 0, 0.25);
  if (todays[0] !== undefined && grounds.length > 1) manual(1, t, todays[0], 1, 1, 0);
  if (todays[2] !== undefined) {
    // a WhatsApp booking whose payment is waiting for the owner to verify
    const [phone, name] = people[2]!;
    const c = upsertCustomer(phone, name);
    const b = createHold({ customerId: c.id, date: t, start: todays[2], slots: 1, name, phone, turfId: g(1).id, sport: sportOf(1, 0) });
    requestPayment(b.id);
    submitPayment(b.id, { reference: '412345678901' });
  }
  manual(3, tm, 1080, 0, 1, 0.25);
  manual(4, tm, 1140, 1, 0, 1);
  manual(5, tm, 1200, 0, 0, 0);
}
