import { toEpoch } from '../utils/time.js';

/** Granularity (minutes) of slot locks. Slot lengths and opening times are multiples of this. */
export const UNIT_MINUTES = 30;

/**
 * The lock units (epoch minutes, one per 30 minutes) that [start, end) on an
 * operating date occupies. Two bookings overlap exactly when they share a unit,
 * so a primary key on (turf_id, unit) rules out double bookings in the database.
 */
export function slotUnits(date: string, start: number, end: number): number[] {
  const first = Math.floor(toEpoch(date, start) / 60_000);
  const units: number[] = [];
  for (let m = 0; m < end - start; m += UNIT_MINUTES) units.push(first + m);
  return units;
}
