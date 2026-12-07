import crypto from 'node:crypto';
import { config } from '../config/index.js';
import { all, get, run, tx } from '../database/index.js';
import { prefixFor, slugify } from '../database/migration-002-cloudex.js';
import { runWithTenant, tid } from '../tenant.js';
import type { Tenant, Turf } from '../types.js';
import { setSettings, type SettingKey } from './settings.js';

export const getTenant = (id = tid()) => get<Tenant>('SELECT * FROM tenants WHERE id = ?', id);
export const listTenants = () => all<Tenant>('SELECT * FROM tenants WHERE active = 1 ORDER BY id');

/** The tenant that owns a WhatsApp Business phone number (from the webhook's metadata.phone_number_id). */
export function tenantForPhoneNumberId(phoneNumberId: string | undefined): Tenant | undefined {
  if (phoneNumberId) {
    const t = get<Tenant>('SELECT * FROM tenants WHERE wa_phone_number_id = ? AND active = 1', phoneNumberId);
    if (t) return t;
  }
  // Single-business installs may configure the number only in .env.
  const tenants = listTenants();
  if (tenants.length === 1 && (!phoneNumberId || !tenants[0]!.wa_phone_number_id || phoneNumberId === config.whatsapp.phoneNumberId)) {
    return tenants[0];
  }
  return undefined;
}

/** The single bookable ground of the current tenant. */
export function activeTurf(): Turf {
  const t = get<Turf>('SELECT * FROM turfs WHERE tenant_id = ? AND active = 1 ORDER BY id LIMIT 1', tid());
  if (!t) throw new Error(`Tenant ${tid()} has no active turf`);
  return t;
}

/** Next human-friendly booking ID, e.g. PZ1024 (unique per tenant). Call inside a transaction. */
export function nextBookingCode(): string {
  const t = tid();
  for (let i = 0; i < 50; i++) {
    run('UPDATE tenants SET booking_seq = booking_seq + 1 WHERE id = ?', t);
    const row = get<{ booking_prefix: string; booking_seq: number }>('SELECT booking_prefix, booking_seq FROM tenants WHERE id = ?', t)!;
    const code = `${row.booking_prefix}${row.booking_seq}`;
    if (!get('SELECT 1 FROM bookings WHERE tenant_id = ? AND code = ?', t, code)) return code;
  }
  throw new Error('Could not allocate a booking code');
}

/* ------------------------- WhatsApp credentials ------------------------ */

const key = () => crypto.createHash('sha256').update(`wa-token:${config.appSecret}`).digest();

/** Encrypts a tenant's WhatsApp access token at rest (AES-256-GCM keyed by APP_SECRET). */
export function sealToken(token: string): string {
  if (!token) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(token, 'utf8'), c.final()]);
  return `enc1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}

export function openToken(sealed: string): string {
  if (!sealed) return '';
  if (!sealed.startsWith('enc1:')) return sealed;
  const [, iv, tag, ct] = sealed.split(':');
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv!, 'base64'));
    d.setAuthTag(Buffer.from(tag!, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct!, 'base64')), d.final()]).toString('utf8');
  } catch {
    console.error('[tenants] could not decrypt a WhatsApp token (was APP_SECRET changed?)');
    return '';
  }
}

/** WhatsApp Cloud API credentials for the current tenant (falls back to .env). */
export function waCredentials(): { phoneNumberId: string; token: string } {
  const t = getTenant();
  return {
    phoneNumberId: t?.wa_phone_number_id || config.whatsapp.phoneNumberId,
    token: (t && openToken(t.wa_token)) || config.whatsapp.token,
  };
}

/* ------------------------------ Onboarding ----------------------------- */

export interface OnboardInput {
  name: string;
  slug?: string;
  bookingPrefix?: string;
  sport?: string;
  waPhoneNumberId?: string;
  waToken?: string;
  settings?: Partial<Record<SettingKey, string | number | boolean>>;
}

/** Creates a turf business (tenant + its ground + settings). Owner accounts are created separately. */
export function createTenant(input: OnboardInput): Tenant {
  const name = input.name.trim();
  if (!name) throw new Error('Business name is required');
  const slug = slugify(input.slug || name) || `turf-${Date.now().toString(36)}`;
  const prefix = (input.bookingPrefix || prefixFor(name)).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) || 'BK';
  return tx(() => {
    if (get('SELECT 1 FROM tenants WHERE slug = ?', slug)) throw new Error(`A business with slug "${slug}" already exists`);
    if (input.waPhoneNumberId && get('SELECT 1 FROM tenants WHERE wa_phone_number_id = ?', input.waPhoneNumberId)) {
      throw new Error('That WhatsApp phone number ID is already linked to another business');
    }
    const now = Date.now();
    const id = run(
      'INSERT INTO tenants (slug, name, booking_prefix, wa_phone_number_id, wa_token, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      slug,
      name,
      prefix,
      input.waPhoneNumberId || null,
      sealToken(input.waToken ?? ''),
      now,
    ).lastId;
    run('INSERT INTO turfs (tenant_id, name, sports, active, created_at) VALUES (?, ?, ?, 1, ?)', id, name, input.sport || 'Football', now);
    runWithTenant(id, () => setSettings({ turf_name: name, ...input.settings }));
    return getTenant(id)!;
  });
}

export function updateTenantWhatsApp(tenantId: number, phoneNumberId: string | null, token?: string) {
  run('UPDATE tenants SET wa_phone_number_id = ? WHERE id = ?', phoneNumberId || null, tenantId);
  if (token !== undefined) run('UPDATE tenants SET wa_token = ? WHERE id = ?', sealToken(token), tenantId);
}
