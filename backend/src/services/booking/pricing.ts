import type { OpsConfig } from '../settings.js';

const inWindow = (minute: number, w: { start: number; end: number }) => {
  // windows are times of day; compare on a 0–1439 clock so late-night slots work
  const m = ((minute % 1440) + 1440) % 1440;
  return w.start <= w.end ? m >= w.start && m < w.end : m >= w.start || m < w.end;
};

/** Saturday or Sunday (of the operating date, so a 12–1 AM slot on Sunday night still counts as Sunday). */
export const isWeekend = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 || d === 6;
};

export type RateLabel = '' | 'Early bird' | 'Peak' | 'Weekend';

/**
 * Hourly rate for a slot starting at `start` on operating date `date`:
 * the weekend price applies all day on Saturday and Sunday; otherwise
 * early-bird beats peak beats standard.
 */
export function hourlyRate(o: OpsConfig, start: number, date?: string): { rate: number; label: RateLabel } {
  if (o.weekendPrice && date && isWeekend(date)) return { rate: o.weekendPrice, label: 'Weekend' };
  if (o.earlyBird && inWindow(start, o.earlyBird)) return { rate: o.earlyBird.price, label: 'Early bird' };
  if (o.peak && inWindow(start, o.peak)) return { rate: o.peak.price, label: 'Peak' };
  return { rate: o.basePrice, label: '' };
}

export const slotPrice = (o: OpsConfig, start: number, date?: string) => Math.round((hourlyRate(o, start, date).rate * o.slot) / 60);

/** Advance due to confirm a booking of `total`: a fixed amount or a percentage, never more than the total. */
export function advanceFor(o: OpsConfig, total: number): number {
  const a = o.advancePercent !== null ? Math.round((total * o.advancePercent) / 100) : o.advance;
  return Math.max(0, Math.min(total, a));
}

export interface Quote {
  total: number;
  /** savings versus the standard price (early-bird) */
  discount: number;
  note: string;
  advance: number;
  slotPrices: number[];
}

/** Price for `slots` consecutive slots from `start`, with the advance the owner configured. */
export function quote(o: OpsConfig, start: number, slots: number, date?: string): Quote {
  const slotPrices: number[] = [];
  let standard = 0;
  const labels = new Set<string>();
  for (let i = 0; i < slots; i++) {
    const s = start + i * o.slot;
    slotPrices.push(slotPrice(o, s, date));
    standard += Math.round((o.basePrice * o.slot) / 60);
    const l = hourlyRate(o, s, date).label;
    if (l) labels.add(l);
  }
  const total = slotPrices.reduce((a, b) => a + b, 0);
  const discount = Math.max(0, standard - total);
  return {
    total,
    discount,
    note: [...labels].join(' + '),
    advance: advanceFor(o, total),
    slotPrices,
  };
}
