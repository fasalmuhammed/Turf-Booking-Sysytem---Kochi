import { all, get, run } from '../database/index.js';
import { tid } from '../tenant.js';
import type { Turf } from '../types.js';
import { ops } from './settings.js';

/**
 * Grounds (turfs) of the current business. A business has one or more
 * bookable grounds; each keeps its own slots, and may set its own prices.
 */
export const listGrounds = () => all<Turf>('SELECT * FROM turfs WHERE tenant_id = ? AND active = 1 ORDER BY sort_order, id', tid());

/** A ground of this business, or undefined (never another business's ground). */
export const findGround = (id: number) => get<Turf>('SELECT * FROM turfs WHERE tenant_id = ? AND id = ? AND active = 1', tid(), id);

/** The first ground: used when a caller does not say which ground. */
export function defaultGround(): Turf {
  const t = get<Turf>('SELECT * FROM turfs WHERE tenant_id = ? AND active = 1 ORDER BY sort_order, id LIMIT 1', tid());
  if (!t) throw new Error(`Tenant ${tid()} has no active ground`);
  return t;
}

/** The ground with this id, or the first ground when id is missing. Unknown ids are an error. */
export function groundOrDefault(id?: number | null): Turf {
  if (id === undefined || id === null) return defaultGround();
  const t = findGround(id);
  if (!t) throw new Error('Unknown ground');
  return t;
}

export const sportsOf = (t: Pick<Turf, 'sports'>) =>
  t.sports
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** Short label for buttons and lists: "7s", else the full name. */
export const groundLabel = (t: Pick<Turf, 'short_name' | 'name'>) => t.short_name || t.name;

export const hasSeveralGrounds = () => get<{ n: number }>('SELECT COUNT(*) AS n FROM turfs WHERE tenant_id = ? AND active = 1', tid())!.n > 1;

/** Ground as the owner app sees it, with the prices that actually apply. */
export function groundJson(t: Turf) {
  const o = ops(t.id);
  return {
    id: t.id,
    name: t.name,
    shortName: t.short_name,
    sports: sportsOf(t),
    basePrice: o.basePrice,
    peakPrice: o.peak?.price ?? null,
    weekendPrice: o.weekendPrice,
    /** prices set on this ground itself (null = business-wide setting) */
    own: { basePrice: t.base_price, peakPrice: t.peak_price, weekendPrice: t.weekend_price },
  };
}

export interface GroundInput {
  name: string;
  shortName?: string;
  sports?: string[];
  basePrice?: number | null;
  peakPrice?: number | null;
  weekendPrice?: number | null;
}

const clean = (sports: string[] | undefined) =>
  (sports ?? [])
    .map((s) => s.replace(/,/g, ' ').trim().slice(0, 30))
    .filter(Boolean)
    .slice(0, 6)
    .join(',') || 'Football';

export function addGround(input: GroundInput, tenantId = tid()): number {
  const order = get<{ n: number }>('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM turfs WHERE tenant_id = ?', tenantId)!.n;
  return run(
    `INSERT INTO turfs (tenant_id, name, short_name, sports, sort_order, base_price, peak_price, weekend_price, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    tenantId,
    input.name.trim().slice(0, 80),
    (input.shortName ?? '').trim().slice(0, 12),
    clean(input.sports),
    order,
    input.basePrice ?? null,
    input.peakPrice ?? null,
    input.weekendPrice ?? null,
    Date.now(),
  ).lastId;
}

export function updateGround(id: number, input: Partial<GroundInput>) {
  const t = findGround(id);
  if (!t) throw new Error('Unknown ground');
  run(
    'UPDATE turfs SET name = ?, short_name = ?, sports = ?, base_price = ?, peak_price = ?, weekend_price = ? WHERE id = ?',
    input.name !== undefined ? input.name.trim().slice(0, 80) || t.name : t.name,
    input.shortName !== undefined ? input.shortName.trim().slice(0, 12) : t.short_name,
    input.sports !== undefined ? clean(input.sports) : t.sports,
    input.basePrice !== undefined ? input.basePrice : t.base_price,
    input.peakPrice !== undefined ? input.peakPrice : t.peak_price,
    input.weekendPrice !== undefined ? input.weekendPrice : t.weekend_price,
    t.id,
  );
  return findGround(id)!;
}
