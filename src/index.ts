import { createOwner, ownerCount } from './auth/owners.js';
import { createApp } from './app.js';
import { assertProductionConfig, config } from './config.js';
import { closeDatabase, openDatabase } from './db/index.js';
import { seedDemoData } from './db/seed.js';
import { startScheduler, stopScheduler } from './services/scheduler.js';
import { createTenant, listTenants } from './services/tenants.js';

openDatabase(config.databasePath);

// First start on an empty database: create the first business + owner from .env.
if (listTenants().length === 0) {
  const t = createTenant({ name: config.bootstrap.businessName, waPhoneNumberId: config.whatsapp.phoneNumberId || undefined });
  console.log(`🏟️  Created business "${t.name}" (booking IDs start with ${t.booking_prefix}). Edit details in the app → Settings.`);
}
if (ownerCount() === 0) {
  const { username, password } = config.bootstrap;
  const first = listTenants()[0]!;
  try {
    if (!password) throw new Error('OWNER_PASSWORD is not set');
    createOwner(first.id, username, password);
    console.log(`👤 Created owner account "${username}". You can remove OWNER_PASSWORD from .env now.`);
  } catch (err) {
    console.warn(`⚠️  No owner account exists and one could not be created: ${(err as Error).message}.`);
    console.warn('    Set OWNER_USERNAME / OWNER_PASSWORD in .env, or run: npm run create-owner -- <username> <password>');
  }
}
if (config.seedDemoData && seedDemoData(listTenants()[0]!.id)) console.log('🌱 Loaded demo bookings for development.');

const problems = assertProductionConfig();
if (problems.length) {
  const log = config.isProduction ? console.error : console.warn;
  for (const p of problems) log(`⚠️  ${p}`);
  if (config.isProduction) {
    console.error('Refusing to start in production with insecure configuration.');
    process.exit(1);
  }
}

const app = createApp();
const server = app.listen(config.port, () => {
  console.log(`\n☁️  Cloudex running on http://localhost:${config.port}`);
  console.log(`   Owner app:        http://localhost:${config.port}/app/`);
  console.log(`   WhatsApp webhook: ${config.publicBaseUrl}/webhooks/whatsapp  (mode: ${config.whatsapp.mode})`);
  if (config.whatsapp.mode === 'mock') console.log(`   Simulator:        http://localhost:${config.port}/simulator`);
});

startScheduler();

function shutdown(signal: string) {
  console.log(`\n${signal} received, shutting down…`);
  stopScheduler();
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
