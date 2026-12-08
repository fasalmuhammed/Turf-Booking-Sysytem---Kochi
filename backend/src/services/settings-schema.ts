import { SETTING_DEFAULTS, type SettingKey } from './settings.js';
import { normalizePhone } from '../utils/misc.js';
import { InputError } from '../utils/validate.js';

type Rule =
  | { t: 'text'; max: number; label: string; required?: boolean }
  | { t: 'int'; min: number; max: number; label: string; step?: number; oneOf?: number[] }
  | { t: 'time'; label: string }
  | { t: 'bool' }
  | { t: 'choice'; label: string; options: string[] }
  | { t: 'phone'; label: string }
  | { t: 'url'; label: string }
  | { t: 'upi'; label: string };

/** Settings the owner app may change, with validation rules. */
const RULES: Partial<Record<SettingKey, Rule>> = {
  turf_name: { t: 'text', max: 60, label: 'Turf name', required: true },
  business_phone: { t: 'phone', label: 'Business phone' },
  owner_name: { t: 'text', max: 60, label: 'Owner name' },
  turf_location: { t: 'text', max: 200, label: 'Location' },
  maps_link: { t: 'url', label: 'Google Maps link' },
  open_time: { t: 'time', label: 'Opening time' },
  close_time: { t: 'time', label: 'Closing time' },
  slot_minutes: { t: 'int', min: 30, max: 120, label: 'Slot duration', oneOf: [30, 60, 90, 120] },
  base_price: { t: 'int', min: 0, max: 100000, label: 'Hourly price' },
  peak_enabled: { t: 'bool' },
  peak_start: { t: 'time', label: 'Peak start' },
  peak_end: { t: 'time', label: 'Peak end' },
  peak_price: { t: 'int', min: 0, max: 100000, label: 'Peak price' },
  early_bird_enabled: { t: 'bool' },
  early_bird_start: { t: 'time', label: 'Early-bird start' },
  early_bird_end: { t: 'time', label: 'Early-bird end' },
  early_bird_price: { t: 'int', min: 0, max: 100000, label: 'Early-bird price' },
  weekend_enabled: { t: 'bool' },
  weekend_price: { t: 'int', min: 0, max: 100000, label: 'Weekend price' },
  advance_type: { t: 'choice', label: 'Advance type', options: ['fixed', 'percent'] },
  advance_amount: { t: 'int', min: 0, max: 100000, label: 'Advance amount' },
  advance_percent: { t: 'int', min: 0, max: 100, label: 'Advance percentage' },
  hold_minutes: { t: 'int', min: 2, max: 60, label: 'Hold duration' },
  booking_window_days: { t: 'int', min: 1, max: 60, label: 'Booking window' },
  max_slots_per_booking: { t: 'int', min: 1, max: 6, label: 'Max slots per booking' },
  allow_customer_cancel: { t: 'bool' },
  cancel_cutoff_hours: { t: 'int', min: 0, max: 168, label: 'Cancellation cut-off' },
  refund_on_cancel: { t: 'bool' },
  allow_reschedule: { t: 'bool' },
  reschedule_cutoff_hours: { t: 'int', min: 0, max: 168, label: 'Reschedule cut-off' },
  max_reschedules: { t: 'int', min: 0, max: 5, label: 'Reschedules allowed' },
  upi_id: { t: 'upi', label: 'UPI ID' },
  upi_name: { t: 'text', max: 60, label: 'Account holder name' },
  notify_new_booking: { t: 'bool' },
  notify_payment: { t: 'bool' },
  notify_cancellation: { t: 'bool' },
  reminder_hours_before: { t: 'int', min: 0, max: 24, label: 'Reminder timing', oneOf: [0, 1, 2, 3, 6, 12, 24] },
};

/** Validates a settings update and returns normalised string values ready to store. */
export function validateSettings(input: Record<string, unknown>, current: Record<SettingKey, string>): Partial<Record<SettingKey, string>> {
  const out: Partial<Record<SettingKey, string>> = {};
  for (const [key, raw] of Object.entries(input)) {
    const rule = RULES[key as SettingKey];
    if (!rule || !(key in SETTING_DEFAULTS)) continue;
    const k = key as SettingKey;
    switch (rule.t) {
      case 'text': {
        const s = String(raw ?? '').trim();
        if (rule.required && !s) throw new InputError(`${rule.label} is required.`);
        if (s.length > rule.max) throw new InputError(`${rule.label} is too long.`);
        out[k] = s;
        break;
      }
      case 'int': {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < rule.min || n > rule.max) throw new InputError(`${rule.label} must be between ${rule.min} and ${rule.max}.`);
        if (rule.oneOf && !rule.oneOf.includes(n)) throw new InputError(`${rule.label} must be one of ${rule.oneOf.join(', ')}.`);
        out[k] = String(n);
        break;
      }
      case 'time': {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 0 || n >= 2880 || n % 30 !== 0) throw new InputError(`${rule.label} must be on the hour or half hour.`);
        out[k] = String(n);
        break;
      }
      case 'bool':
        out[k] = raw === true || raw === 'true' ? 'true' : 'false';
        break;
      case 'choice': {
        const s = String(raw ?? '');
        if (!rule.options.includes(s)) throw new InputError(`${rule.label} must be one of ${rule.options.join(', ')}.`);
        out[k] = s;
        break;
      }
      case 'phone': {
        const s = String(raw ?? '').trim();
        if (!s) out[k] = '';
        else {
          const p = normalizePhone(s);
          if (!p) throw new InputError(`${rule.label} is not a valid mobile number.`);
          out[k] = p;
        }
        break;
      }
      case 'url': {
        const s = String(raw ?? '').trim();
        if (s && !/^https:\/\/[^\s]{4,300}$/.test(s)) throw new InputError(`${rule.label} must start with https://`);
        out[k] = s;
        break;
      }
      case 'upi': {
        const s = String(raw ?? '').trim();
        if (s && !/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/.test(s)) throw new InputError(`${rule.label} looks wrong (example: name@okaxis).`);
        out[k] = s;
        break;
      }
    }
  }

  // Opening hours: a closing time at or before opening means "after midnight".
  const open = Number(out.open_time ?? current.open_time) % 1440;
  let close = Number(out.close_time ?? current.close_time) % 1440;
  if (close <= open) close += 1440;
  if (out.open_time !== undefined || out.close_time !== undefined) {
    out.open_time = String(open);
    out.close_time = String(close);
  }
  const slot = Number(out.slot_minutes ?? current.slot_minutes);
  if ((close - open) % slot !== 0) throw new InputError('Opening hours must divide evenly into slots of the chosen duration.');
  if (close - open < slot) throw new InputError('The turf must be open for at least one slot.');
  return out;
}
