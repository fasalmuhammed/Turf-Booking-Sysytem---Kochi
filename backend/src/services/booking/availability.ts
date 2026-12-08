import { all } from '../../database/index.js';
import { tid } from '../../tenant.js';
import type { BookingStatus } from '../../types.js';
import { addDays, diffDays, today, toEpoch } from '../../utils/time.js';
import { slotPrice } from './pricing.js';
import { ops, type OpsConfig } from '../settings.js';
import { groundOrDefault } from '../grounds.js';

interface Busy {
  start: number;
  end: number;
  kind: 'booking' | 'block';
  id: number;
  status?: BookingStatus;
  code?: string;
  name?: string;
  reason?: string;
}

/** What an owner sees for a slot. */
export type SlotState = 'available' | 'held' | 'pending_verification' | 'confirmed' | 'completed' | 'blocked' | 'past';

export interface Slot {
  date: string;
  start: number;
  end: number;
  price: number;
  state: SlotState;
  bookingId?: number;
  bookingCode?: string;
  customerName?: string;
  blockId?: number;
  blockReason?: string;
}

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) => aStart < bEnd && bStart < aEnd;

/** A hold that has lapsed no longer occupies its slot, even before the cleanup job runs. */
export const holdLapsed = (b: { status: string; hold_expires_at: number | null }, nowMs: number) =>
  (b.status === 'held' || b.status === 'pending_payment') && b.hold_expires_at !== null && b.hold_expires_at <= nowMs;

/**
 * Bookings and blocks occupying the turf on an operating date, in that date's
 * minute scale. Late-night bookings from the previous operating date that run
 * past midnight are shifted in so they still block overlapping slots.
 */
export function busyIntervals(turfId: number, date: string, nowMs = Date.now(), excludeBookingId?: number): Busy[] {
  const prev = addDays(date, -1);
  const next = addDays(date, 1);
  const shiftFor = (d: string) => (d === date ? 0 : d === prev ? -1440 : 1440);
  const out: Busy[] = [];
  const rows = all<{ id: number; date: string; start_minute: number; end_minute: number; status: BookingStatus; hold_expires_at: number | null; code: string; contact_name: string }>(
    `SELECT id, date, start_minute, end_minute, status, hold_expires_at, code, contact_name FROM bookings
      WHERE tenant_id = ? AND turf_id = ? AND date IN (?, ?, ?)
        AND status IN ('held','pending_payment','pending_verification','confirmed','completed')`,
    tid(),
    turfId,
    prev,
    date,
    next,
  );
  for (const r of rows) {
    if (r.id === excludeBookingId || holdLapsed(r, nowMs)) continue;
    const s = shiftFor(r.date);
    out.push({ start: r.start_minute + s, end: r.end_minute + s, kind: 'booking', id: r.id, status: r.status, code: r.code, name: r.contact_name });
  }
  const blocks = all<{ id: number; date: string; start_minute: number; end_minute: number; reason: string }>(
    'SELECT id, date, start_minute, end_minute, reason FROM slot_blocks WHERE tenant_id = ? AND turf_id = ? AND date IN (?, ?, ?)',
    tid(),
    turfId,
    prev,
    date,
    next,
  );
  for (const b of blocks) {
    const s = shiftFor(b.date);
    out.push({ start: b.start_minute + s, end: b.end_minute + s, kind: 'block', id: b.id, reason: b.reason });
  }
  return out;
}

export function slotStarts(o: OpsConfig): number[] {
  const starts: number[] = [];
  for (let s = o.open; s + o.slot <= o.close; s += o.slot) starts.push(s);
  return starts;
}

/** Every slot of an operating date on a ground (default: the first) with its live state (owner view). */
export function daySlots(date: string, nowMs = Date.now(), turfId?: number): Slot[] {
  const turf = groundOrDefault(turfId);
  const o = ops(turf.id);
  const busy = busyIntervals(turf.id, date, nowMs);
  return slotStarts(o).map((s) => {
    const e = s + o.slot;
    const slot: Slot = { date, start: s, end: e, price: slotPrice(o, s, date), state: 'available' };
    const hit = busy.find((b) => b.kind === 'booking' && overlaps(s, e, b.start, b.end)) ?? busy.find((b) => overlaps(s, e, b.start, b.end));
    if (hit?.kind === 'booking') {
      slot.bookingId = hit.id;
      slot.bookingCode = hit.code;
      slot.customerName = hit.name;
      slot.state = hit.status === 'held' || hit.status === 'pending_payment' ? 'held' : (hit.status as SlotState);
    } else if (hit?.kind === 'block') {
      slot.state = 'blocked';
      slot.blockId = hit.id;
      slot.blockReason = hit.reason;
    } else if (toEpoch(date, s) <= nowMs) {
      slot.state = 'past';
    }
    return slot;
  });
}

/** Slots a customer can book right now on an operating date (free, in the future, past the lead time). */
export function bookableSlots(date: string, nowMs = Date.now(), turfId?: number): Slot[] {
  const o = ops();
  const minStart = nowMs + o.leadMinutes * 60_000;
  return daySlots(date, nowMs, turfId).filter((s) => s.state === 'available' && toEpoch(date, s.start) >= minStart);
}

/**
 * Slots to offer for a calendar day the customer picked. Includes the
 * after-midnight slots of the previous operating date (e.g. 12–1 AM) that
 * fall on this calendar day and are still bookable.
 */
export function slotsForCalendarDay(day: string, nowMs = Date.now(), turfId?: number): Slot[] {
  const prev = bookableSlots(addDays(day, -1), nowMs, turfId).filter((s) => s.start >= 1440);
  const own = bookableSlots(day, nowMs, turfId).filter((s) => s.start < 1440);
  return [...prev, ...own];
}

export type RangeCheck = { ok: true } | { ok: false; reason: string };

/** True if [start, end) on date is inside hours, on the slot grid and free on the ground (default: the first). */
export function isRangeBookable(
  date: string,
  start: number,
  end: number,
  opts: { nowMs?: number; excludeBookingId?: number; ignoreLeadTime?: boolean; allowPast?: boolean; turfId?: number } = {},
): RangeCheck {
  const nowMs = opts.nowMs ?? Date.now();
  const o = ops();
  if (start < o.open || end > o.close) return { ok: false, reason: 'That time is outside opening hours.' };
  if ((start - o.open) % o.slot !== 0 || (end - start) % o.slot !== 0 || end <= start) {
    return { ok: false, reason: 'That time does not match the slot schedule.' };
  }
  if (!opts.allowPast) {
    const lead = opts.ignoreLeadTime ? 0 : o.leadMinutes * 60_000;
    if (toEpoch(date, start) < nowMs + lead) return { ok: false, reason: 'That slot has already started.' };
  }
  const hit = busyIntervals(groundOrDefault(opts.turfId).id, date, nowMs, opts.excludeBookingId).find((b) => overlaps(start, end, b.start, b.end));
  if (hit) return { ok: false, reason: hit.kind === 'block' ? 'That slot is blocked by the turf.' : 'That slot has just been booked.' };
  return { ok: true };
}

/** How many consecutive free slots start at `start` (including it), up to `max`. */
export function consecutiveFree(date: string, start: number, max: number, nowMs = Date.now(), excludeBookingId?: number, turfId?: number): number {
  const o = ops();
  let n = 0;
  for (let i = 0; i < max; i++) {
    const s = start + i * o.slot;
    if (!isRangeBookable(date, s, s + o.slot, { nowMs, excludeBookingId, ignoreLeadTime: i > 0, turfId }).ok) break;
    n++;
  }
  return n;
}

export function isWithinBookingWindow(date: string, nowMs = Date.now()): boolean {
  const d = diffDays(date, today(nowMs));
  return d >= -1 && d < ops().windowDays; // -1: tonight's after-midnight slots belong to yesterday's operating date
}

/** Calendar days customers may book (today first). */
export const windowDays = (nowMs = Date.now()) => Array.from({ length: ops().windowDays }, (_, i) => addDays(today(nowMs), i));
