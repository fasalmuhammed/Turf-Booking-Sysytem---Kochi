/**
 * Demo / test environment. Points the backend at a separate database
 * (data/demo.sqlite) in simulator mode, so demos never touch real bookings.
 * Imported first by demo.ts and demo-reset.ts.
 */
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run the demo environment in production.');
  process.exit(1);
}
process.env.DATABASE_PATH = process.env.DEMO_DATABASE_PATH || './data/demo.sqlite';
process.env.WHATSAPP_MODE = 'simulator';
process.env.SEED_DEMO_DATA = 'false';
export const DEMO_USERNAME = 'demo';
export const DEMO_PASSWORD = 'Demo12345';
