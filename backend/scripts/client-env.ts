/**
 * Loads a client profile (clients/<name>.json) and points the backend at that
 * client's own database (data/<slug>.sqlite). Imported first by client.ts and
 * client-setup.ts, before any backend module reads its configuration.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface ClientProfile {
  business: { name: string; slug: string; bookingPrefix?: string };
  owner: { username: string; password: string; name?: string };
  grounds: { name: string; shortName?: string; sports: string[]; basePrice?: number; peakPrice?: number | null; weekendPrice?: number | null }[];
  settings?: Record<string, string | number | boolean>;
  /** 'simulator' (default) or 'cloud' */
  whatsappMode?: 'simulator' | 'cloud';
  /** notes for people, ignored by the scripts */
  todo?: string[];
}

const name = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!name || !/^[a-z0-9-]+$/.test(name)) {
  console.error('Usage: npm run client:setup -- <client> [--sample] [--reset]   or   npm run client -- <client>');
  console.error('       <client> is the name of a profile in backend/clients/, e.g. "playmakers" for clients/playmakers.json');
  process.exit(1);
}
const file = path.resolve('clients', `${name}.json`);
if (!fs.existsSync(file)) {
  console.error(`No client profile at ${file}. Copy clients/example.json to clients/${name}.json and fill it in.`);
  process.exit(1);
}
export const profile = JSON.parse(fs.readFileSync(file, 'utf8')) as ClientProfile;
export const clientName = name;
export const databasePath = `./data/${profile.business.slug || name}.sqlite`;

process.env.DATABASE_PATH = databasePath;
// --cloud / --simulator on the command line override the profile for this run.
const argv = process.argv.slice(2);
process.env.WHATSAPP_MODE = argv.includes('--cloud') ? 'cloud' : argv.includes('--simulator') ? 'simulator' : (profile.whatsappMode ?? 'simulator');
process.env.SEED_DEMO_DATA = 'false';
process.env.TURF_NAME = profile.business.name;
