/** Loads demo bookings into the first business (development only). */
import { config } from '../src/config/index.js';
import { closeDatabase, openDatabase } from '../src/database/index.js';
import { seedDemoData } from '../src/database/seed.js';
import { listTenants } from '../src/services/tenants.js';

if (config.isProduction) {
  console.error('Refusing to load demo data in production.');
  process.exit(1);
}
openDatabase(config.databasePath);
const t = listTenants()[0];
if (!t) console.error('No business yet — start the server once first.');
else console.log(seedDemoData(t.id) ? `🌱 Demo bookings added to ${t.name}.` : `${t.name} already has bookings; nothing added.`);
closeDatabase();
