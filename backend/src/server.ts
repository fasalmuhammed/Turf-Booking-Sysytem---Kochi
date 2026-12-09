import http from 'node:http';
import { createApp } from './app.js';
import { assertProductionConfig, config } from './config/index.js';
import { closeDatabase, openDatabase } from './database/index.js';
import { seedDemoData } from './database/seed.js';
import { createOwner, ownerCount } from './services/auth.service.js';
import { startScheduler, stopScheduler } from './services/scheduler.js';
import { createTenant, listTenants } from './services/tenants.js';
import { attachSockets } from './sockets/index.js';
import { metaErrorHint } from './services/whatsapp/client.js';

openDatabase(config.databasePath);

// First start on an empty database: create the first business + owner from .env.
if (listTenants().length === 0) {
  const t = createTenant({
    name: config.bootstrap.businessName,
    waPhoneNumberId: config.whatsapp.phoneNumberId || undefined,
    settings: { advance_amount: config.bootstrap.advanceAmount, hold_minutes: config.bootstrap.holdMinutes },
  });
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

const server = http.createServer(createApp());
const sockets = attachSockets(server);

server.listen(config.port, '0.0.0.0', () => {
  const local = `http://localhost:${config.port}`;
  console.log(`\n🏟️  ClaudeX backend running on ${local}  (TZ ${config.timeZone})`);
  console.log(`   Health:           ${local}/health`);
  console.log(`   Socket.IO:        ${local}/socket.io`);
  console.log(`   WhatsApp mode:    ${config.whatsapp.mode}`);
  console.log(`   WhatsApp webhook: ${config.publicBaseUrl}/webhook/whatsapp`);
  if (config.whatsapp.mode === 'simulator') console.log(`   Simulator:        ${local}/simulator/`);
  console.log('   Owner app:        set EXPO_PUBLIC_API_URL in owner-app/.env to this machine’s LAN IP, e.g. http://192.168.1.20:' + config.port);
  if (config.whatsapp.mode === 'cloud' && !config.isTest) void checkWhatsAppToken();
});

/** Warns at startup when Meta rejects the .env access token, so replies don't fail silently later. */
async function checkWhatsAppToken() {
  const { token, phoneNumberId, apiVersion } = config.whatsapp;
  if (!token || !phoneNumberId) return;
  try {
    const res = await fetch(`https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}?fields=id`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return console.log('   WhatsApp token:   accepted by Meta');
    const err = ((await res.json().catch(() => ({}))) as { error?: { code?: number; message?: string } }).error;
    console.error(`\n❌ WhatsApp: Meta rejected the access token (${err?.message ?? res.status}).`);
    console.error(`   → ${metaErrorHint(res.status, err?.code) || 'check WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in backend/.env'}\n`);
  } catch (err) {
    console.warn(`⚠️  WhatsApp: could not reach Meta to check the token (${(err as Error).message})`);
  }
}

startScheduler();

function shutdown(signal: string) {
  console.log(`\n${signal} received, shutting down…`);
  stopScheduler();
  void sockets.close();
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
