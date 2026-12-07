import { isValidDate } from '../utils/time.js';

/** Thrown for bad client input; rendered as HTTP 400 with the message. */
export class InputError extends Error {}

type Body = Record<string, unknown>;

export const body = (b: unknown): Body => (b && typeof b === 'object' && !Array.isArray(b) ? (b as Body) : {});

export function str(b: Body, key: string, opts: { max?: number; required?: boolean; label?: string } = {}): string {
  const v = b[key];
  const s = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
  if (opts.required && !s) throw new InputError(`${opts.label ?? key} is required.`);
  if (s.length > (opts.max ?? 200)) throw new InputError(`${opts.label ?? key} is too long.`);
  return s;
}

export function int(b: Body, key: string, opts: { min?: number; max?: number; required?: boolean; label?: string } = {}): number | undefined {
  const v = b[key];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw new InputError(`${opts.label ?? key} is required.`);
    return undefined;
  }
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isInteger(n)) throw new InputError(`${opts.label ?? key} must be a whole number.`);
  if (opts.min !== undefined && n < opts.min) throw new InputError(`${opts.label ?? key} must be at least ${opts.min}.`);
  if (opts.max !== undefined && n > opts.max) throw new InputError(`${opts.label ?? key} must be at most ${opts.max}.`);
  return n;
}

export const reqInt = (b: Body, key: string, opts: Parameters<typeof int>[2] = {}) => int(b, key, { ...opts, required: true })!;

export function date(v: unknown, label = 'Date'): string {
  const s = String(v ?? '');
  if (!isValidDate(s)) throw new InputError(`${label} is not a valid date.`);
  return s;
}

export const bool = (b: Body, key: string, fallback = false) => (b[key] === undefined ? fallback : b[key] === true || b[key] === 'true' || b[key] === 1);

export function id(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new InputError('Invalid id.');
  return n;
}

/** Decodes a data: URL image upload. */
export function dataUrl(v: unknown, maxBytes = 5 * 1024 * 1024): { data: Buffer; mime: string } {
  const m = /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(String(v ?? ''));
  if (!m) throw new InputError('Please upload a PNG, JPG or WebP image.');
  const data = Buffer.from(m[2]!, 'base64');
  if (data.length > maxBytes) throw new InputError('That file is too large.');
  return { data, mime: m[1]! };
}
