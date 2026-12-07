import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, razorpayEnabled } from '../../config/index.js';
import { tid } from '../../tenant.js';
import { hmac, safeEqual } from '../../utils/misc.js';
import type { BookingView } from '../booking/bookings.js';
import { getSetting, turfName } from '../settings.js';
import { getTenant } from '../tenants.js';

/** upi://pay deep link understood by GPay, PhonePe, Paytm, BHIM… */
export function upiLink(b: Pick<BookingView, 'code'>, amount: number): string | null {
  const vpa = getSetting('upi_id').trim();
  if (!vpa) return null;
  const params = new URLSearchParams({
    pa: vpa,
    pn: getSetting('upi_name') || turfName(),
    am: amount.toFixed(2),
    cu: 'INR',
    tn: `Booking ${b.code}`,
    tr: b.code,
  });
  return `upi://pay?${params.toString().replace(/\+/g, '%20')}`;
}

/* ------------------------- Signed payment page -------------------------- */

export const paymentToken = (slug: string, code: string) => hmac(`pay:${slug}:${code}`).slice(0, 24);
export const verifyPaymentToken = (slug: string, code: string, token: string) => safeEqual(paymentToken(slug, code), token);

/** Public link to the UPI QR / pay page for a booking (signed so codes can't be guessed). */
export function paymentPageUrl(code: string): string {
  const slug = getTenant()!.slug;
  return `${config.publicBaseUrl}/pay/${slug}/${code}?t=${paymentToken(slug, code)}`;
}

/* ------------------------------ Media files ----------------------------- */

const mediaRoot = () => path.resolve(path.dirname(path.resolve(config.databasePath === ':memory:' ? './data/x' : config.databasePath)), 'media');

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const MIME: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));

/** Stores an uploaded/downloaded file for the current tenant; returns its file name. */
export function saveMedia(data: Buffer, mime: string, prefix = 'pay'): string {
  const ext = EXT[mime];
  if (!ext) throw new Error(`Unsupported file type: ${mime}`);
  if (data.length > 8 * 1024 * 1024) throw new Error('File is too large (max 8 MB)');
  const dir = path.join(mediaRoot(), String(tid()));
  fs.mkdirSync(dir, { recursive: true });
  const name = `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, name), data);
  return name;
}

/** Absolute path of a stored media file of the current tenant, or null if it doesn't exist. */
export function mediaPath(file: string): string | null {
  if (!/^[a-z]+-[a-z0-9]+-[a-f0-9]{12}\.(jpg|png|webp|pdf)$/.test(file)) return null;
  const p = path.join(mediaRoot(), String(tid()), file);
  return fs.existsSync(p) ? p : null;
}

/* ------------------------------- Razorpay ------------------------------- */
// Optional gateway: when keys are set, customers get a payment link and the
// verified webhook confirms the booking without manual checks.

export async function createRazorpayLink(b: BookingView, amount: number): Promise<string | null> {
  if (!razorpayEnabled()) return null;
  const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64');
  const body: Record<string, unknown> = {
    amount: Math.round(amount * 100),
    currency: 'INR',
    accept_partial: false,
    reference_id: `${b.code}-${Date.now().toString(36)}`,
    description: `${turfName()} booking ${b.code}`,
    customer: { name: b.contact_name, contact: `+${b.contact_phone}` },
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: { booking_code: b.code, tenant_id: String(tid()) },
  };
  if (b.hold_expires_at && b.hold_expires_at - Date.now() > 16 * 60_000) body.expire_by = Math.floor(b.hold_expires_at / 1000);
  try {
    const res = await fetch('https://api.razorpay.com/v1/payment_links', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error('[razorpay] create link failed', res.status);
      return null;
    }
    return ((await res.json()) as { short_url: string }).short_url;
  } catch (err) {
    console.error('[razorpay] create link failed', (err as Error).message);
    return null;
  }
}

export function verifyRazorpaySignature(rawBody: Buffer, signature: string | undefined): boolean {
  if (!config.razorpay.webhookSecret || !signature) return false;
  const expected = crypto.createHmac('sha256', config.razorpay.webhookSecret).update(rawBody).digest('hex');
  return safeEqual(expected, signature);
}
