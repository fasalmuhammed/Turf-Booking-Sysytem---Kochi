/**
 * Onboards a new turf business (tenant) with its owner account — no code changes needed.
 *
 *   npm run onboard -- --name "Green Field Arena" --username greenfield --password "Secret123"
 *                      [--owner-name "Ravi"] [--phone 9876543210] [--prefix GF] [--slug green-field]
 *                      [--wa-phone-number-id 1234567890] [--wa-token EAAG...] [--config client.json]
 *
 * --config points to a JSON file with any settings keys, e.g.
 *   { "upi_id": "greenfield@okaxis", "open_time": 360, "close_time": 1440, "base_price": 1200, "advance_amount": 300 }
 */
import fs from 'node:fs';
import { createOwner } from '../src/services/auth.service.js';
import { validateSettings } from '../src/services/settings-schema.js';
import { config } from '../src/config/index.js';
import { closeDatabase, openDatabase } from '../src/database/index.js';
import { getAllSettings, setSettings } from '../src/services/settings.js';
import { createTenant } from '../src/services/tenants.js';
import { runWithTenant } from '../src/tenant.js';

const args = new Map<string, string>();
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]!;
  if (a.startsWith('--')) args.set(a.slice(2), argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[++i]! : 'true');
}
const need = (k: string) => {
  const v = args.get(k);
  if (!v) {
    console.error(`Missing --${k}. See the usage notes at the top of scripts/onboard.ts.`);
    process.exit(1);
  }
  return v;
};

openDatabase(config.databasePath);
try {
  const tenant = createTenant({
    name: need('name'),
    slug: args.get('slug'),
    bookingPrefix: args.get('prefix'),
    sport: args.get('sport'),
    waPhoneNumberId: args.get('wa-phone-number-id'),
    waToken: args.get('wa-token'),
  });
  runWithTenant(tenant.id, () => {
    const file = args.get('config');
    const extra: Record<string, unknown> = file ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
    if (args.get('phone')) extra.business_phone = args.get('phone');
    if (args.get('owner-name')) extra.owner_name = args.get('owner-name');
    setSettings(validateSettings(extra, getAllSettings()));
  });
  createOwner(tenant.id, need('username'), need('password'), args.get('owner-name') ?? '');
  console.log(`✅ Onboarded "${tenant.name}" (tenant #${tenant.id}, slug ${tenant.slug}, booking IDs ${tenant.booking_prefix}1001…)`);
  console.log(`   Owner signs in at ${config.publicBaseUrl}/app/ as "${need('username').toLowerCase()}".`);
  if (!tenant.wa_phone_number_id) console.log('   WhatsApp: pass --wa-phone-number-id (and --wa-token) to connect their WhatsApp Business number.');
} catch (err) {
  console.error(`❌ ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  closeDatabase();
}
