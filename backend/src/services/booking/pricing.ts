import type { OpsConfig } from '../settings.js';

const inWindow = (minute: number, w: { start: number; end: number }) => {
  // windows are times of day; compare on a 0–1439 clock so late-night slots work
  const m = ((minute % 1440) + 1440) % 1440;
  return w.start <= w.end ? m >= w.start && m < w.end : m >= w.start || m < w.end;
};

/** Hourly rate for a slot starting at `start`: early-bird beats peak beats standard. */
export function hourlyRate(o: OpsConfig, start: number): { rate: number; label: '' | 'Early bird' | 'Peak' } {
  if (o.earlyBird && inWindow(start, o.earlyBird)) return { rate: o.earlyBird.price, label: 'Early bird' };
  if (o.peak && inWindow(start, o.peak)) return { rate: o.peak.price, label: 'Peak' };
  return { rate: o.basePrice, label: '' };
}

export const slotPrice = (o: OpsConfig, start: number) => Math.round((hourlyRate(o, start).rate * o.slot) / 60);

export interface Quote {
  total: number;
  /** savings versus the standard price (early-bird) */
  discount: number;
  note: string;
  advance: number;
  slotPrices: number[];
}

/** Price for `slots` consecutive slots from `start`, with the advance the owner configured. */
export function quote(o: OpsConfig, start: number, slots: number): Quote {
  const slotPrices: number[] = [];
  let standard = 0;
  const labels = new Set<string>();
  for (let i = 0; i < slots; i++) {
    const s = start + i * o.slot;
    slotPrices.push(slotPrice(o, s));
    standard += Math.round((o.basePrice * o.slot) / 60);
    const l = hourlyRate(o, s).label;
    if (l) labels.add(l);
  }
  const total = slotPrices.reduce((a, b) => a + b, 0);
  const discount = Math.max(0, standard - total);
  return {
    total,
    discount,
    note: [...labels].join(' + '),
    advance: Math.min(total, o.advance),
    slotPrices,
  };
}
