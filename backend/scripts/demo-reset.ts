/**
 * Recreates the demo database from scratch: one business ("PlayZone Turf"),
 * the demo owner login, and a few realistic bookings for today and tomorrow.
 *   npm run demo:reset      then      npm run demo
 * Only ever touches data/demo.sqlite (or DEMO_DATABASE_PATH), never the real database.
 */
import { DEMO_PASSWORD, DEMO_USERNAME } from './demo-env.js';
import fs from 'node:fs';

const { config } = await import('../src/config/index.js');
const { closeDatabase, openDatabase } = await import('../src/database/index.js');
const { seedDemoData } = await import('../src/database/seed.js');
const { createOwner } = await import('../src/services/auth.service.js');
const { createTenant } = await import('../src/services/tenants.js');

const file = config.databasePath;
for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
openDatabase(file);
const t = createTenant({
  name: config.bootstrap.businessName,
  settings: { advance_amount: config.bootstrap.advanceAmount, hold_minutes: config.bootstrap.holdMinutes },
});
createOwner(t.id, DEMO_USERNAME, DEMO_PASSWORD, 'Arun');
seedDemoData(t.id);
closeDatabase();
console.log(`✅ Demo database reset: ${file}`);
console.log(`   Business: ${t.name}   Owner login: ${DEMO_USERNAME} / ${DEMO_PASSWORD}   (demo only)`);
console.log('   Start it with: npm run demo');
