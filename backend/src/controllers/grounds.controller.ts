import type { Request, Response } from 'express';
import { logActivity } from '../services/activity.js';
import { findGround, groundJson, listGrounds, updateGround } from '../services/grounds.js';
import { emitChange } from '../services/notifications/events.js';
import { tid } from '../tenant.js';
import { body, id, InputError, str } from '../utils/validate.js';
import { ownerId } from './helpers.js';

export function list(_req: Request, res: Response) {
  res.json({ grounds: listGrounds().map(groundJson) });
}

/** A price field: a whole number of rupees, or null/'' to fall back to the business-wide setting. */
function price(v: unknown, label: string, allowZero: boolean): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < (allowZero ? 0 : 1) || n > 100000) throw new InputError(`${label} must be between ${allowZero ? 0 : 1} and 100000.`);
  return n;
}

/** Owner edits a ground: name, sports and its own prices. */
export function update(req: Request, res: Response) {
  const g = findGround(id(req.params.id));
  if (!g) throw new InputError('Unknown ground.');
  const b = body(req.body);
  const sports = Array.isArray(b.sports) ? b.sports.map((s) => String(s)).filter((s) => s.trim()) : undefined;
  if (sports && sports.length === 0) throw new InputError('Add at least one sport.');
  const updated = updateGround(g.id, {
    name: b.name === undefined ? undefined : str(b, 'name', { max: 80, required: true, label: 'Ground name' }),
    shortName: b.shortName === undefined ? undefined : str(b, 'shortName', { max: 12, label: 'Short name' }),
    sports,
    basePrice: price(b.basePrice, 'Price per hour', false),
    peakPrice: price(b.peakPrice, 'Peak price', true),
    weekendPrice: price(b.weekendPrice, 'Weekend price', true),
  });
  logActivity(null, 'owner', ownerId(req), 'settings_changed', `ground ${updated.short_name || updated.name}`);
  emitChange(tid(), { kind: 'settings' });
  emitChange(tid(), { kind: 'slots' }); // prices shown on slots changed
  res.json({ ground: groundJson(updated), grounds: listGrounds().map(groundJson) });
}
