import { all, get, run } from '../database/index.js';
import { tid } from '../tenant.js';
import type { Turf } from '../types.js';

/**
 * Every per-tenant business setting with its default value. Times are minutes
 * after midnight of the operating day (close_time may exceed 1440 for grounds
 * open past midnight). Money is whole rupees.
 */
export const SETTING_DEFAULTS = {
  // Business
  turf_name: 'My Turf',
  business_phone: '',
  owner_name: '',
  turf_location: '',
  maps_link: '',
  // Booking
  open_time: '360',
  close_time: '1380',
  slot_minutes: '60',
  base_price: '1000',
  peak_enabled: 'false',
  peak_start: '1080',
  peak_end: '1380',
  peak_price: '1200',
  early_bird_enabled: 'false',
  early_bird_start: '360',
  early_bird_end: '540',
  early_bird_price: '800',
  // Saturday and Sunday: one price all day (grounds may override it)
  weekend_enabled: 'false',
  weekend_price: '1200',
  // advance to confirm: a fixed amount, or a percentage of the total
  advance_type: 'fixed',
  advance_amount: '300',
  advance_percent: '25',
  hold_minutes: '10',
  booking_window_days: '7',
  max_slots_per_booking: '3',
  min_lead_minutes: '10',
  // Policy
  allow_customer_cancel: 'true',
  cancel_cutoff_hours: '6',
  refund_on_cancel: 'true',
  allow_reschedule: 'true',
  reschedule_cutoff_hours: '6',
  max_reschedules: '1',
  // Payments
  upi_id: '',
  upi_name: '',
  upi_qr_file: '',
  // Notifications
  notify_new_booking: 'true',
  notify_payment: 'true',
  notify_cancellation: 'true',
  reminder_hours_before: '2',
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
export type Settings = Record<SettingKey, string>;

const cache = new Map<number, Settings>();

function load(): Settings {
  const t = tid();
  let s = cache.get(t);
  if (!s) {
    s = { ...SETTING_DEFAULTS };
    for (const row of all<{ key: string; value: string }>('SELECT key, value FROM settings WHERE tenant_id = ?', t)) {
      if (row.key in SETTING_DEFAULTS) s[row.key as SettingKey] = row.value;
    }
    cache.set(t, s);
  }
  return s;
}

export function getSetting(key: SettingKey): string {
  return load()[key];
}

export function getNumber(key: SettingKey): number {
  const n = Number(getSetting(key));
  return Number.isFinite(n) ? n : Number(SETTING_DEFAULTS[key]);
}

export const getBool = (key: SettingKey) => getSetting(key) === 'true';

export const getAllSettings = (): Settings => ({ ...load() });

export function setSettings(values: Partial<Record<SettingKey, string | number | boolean>>, tenantId = tid()) {
  for (const [key, value] of Object.entries(values)) {
    if (!(key in SETTING_DEFAULTS) || value === undefined || value === null) continue;
    run(
      'INSERT INTO settings (tenant_id, key, value) VALUES (?, ?, ?) ON CONFLICT(tenant_id, key) DO UPDATE SET value = excluded.value',
      tenantId,
      key,
      String(value),
    );
  }
  cache.delete(tenantId);
}

export function clearSettingsCache() {
  cache.clear();
}

/* ---------------------------- Derived config ---------------------------- */

export interface OpsConfig {
  open: number;
  close: number;
  slot: number;
  basePrice: number;
  peak: { start: number; end: number; price: number } | null;
  earlyBird: { start: number; end: number; price: number } | null;
  /** price per hour on Saturday and Sunday (all day), or null */
  weekendPrice: number | null;
  /** fixed advance in rupees (used when advancePercent is null) */
  advance: number;
  /** advance as a percentage of the total, or null for a fixed amount */
  advancePercent: number | null;
  holdMinutes: number;
  windowDays: number;
  maxSlots: number;
  leadMinutes: number;
}

/**
 * Operating rules in one typed object (read once per request). Prices come
 * from the ground when it sets its own (`turfId`, default: the first ground),
 * otherwise from the business-wide settings.
 */
export function ops(turfId?: number): OpsConfig {
  const n = getNumber;
  const turf = get<Pick<Turf, 'base_price' | 'peak_price' | 'weekend_price'>>(
    `SELECT base_price, peak_price, weekend_price FROM turfs WHERE tenant_id = ? AND active = 1 ${turfId ? 'AND id = ?' : ''} ORDER BY sort_order, id LIMIT 1`,
    ...(turfId ? [tid(), turfId] : [tid()]),
  );
  const peakWindow = { start: n('peak_start'), end: n('peak_end') };
  const peakPrice = turf?.peak_price ?? (getBool('peak_enabled') ? n('peak_price') : 0);
  const weekendPrice = turf?.weekend_price ?? (getBool('weekend_enabled') ? n('weekend_price') : 0);
  const percent = getSetting('advance_type') === 'percent';
  return {
    open: n('open_time'),
    close: n('close_time'),
    slot: n('slot_minutes'),
    basePrice: turf?.base_price ?? n('base_price'),
    peak: peakPrice > 0 ? { ...peakWindow, price: peakPrice } : null,
    earlyBird: getBool('early_bird_enabled') ? { start: n('early_bird_start'), end: n('early_bird_end'), price: n('early_bird_price') } : null,
    weekendPrice: weekendPrice > 0 ? weekendPrice : null,
    advance: Math.max(0, n('advance_amount')),
    advancePercent: percent ? Math.max(0, Math.min(100, n('advance_percent'))) : null,
    holdMinutes: Math.max(2, n('hold_minutes')),
    windowDays: Math.max(1, Math.min(60, n('booking_window_days'))),
    maxSlots: Math.max(1, Math.min(6, n('max_slots_per_booking'))),
    leadMinutes: Math.max(0, n('min_lead_minutes')),
  };
}

export const turfName = () => getSetting('turf_name');
