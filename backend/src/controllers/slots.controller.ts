import type { Request, Response } from 'express';
import { daySlots } from '../services/booking/availability.js';
import { blockSlots, unblockSlot } from '../services/booking/blocks.js';
import { emitChange } from '../services/notifications/events.js';
import { tid } from '../tenant.js';
import { today } from '../utils/time.js';
import { body, date, id, InputError, str } from '../utils/validate.js';
import { groundOrDefault } from '../services/grounds.js';
import { ownerId, turfParam } from './helpers.js';

export function listSlots(req: Request, res: Response) {
  const day = req.query.date ? date(req.query.date) : today();
  const ground = ground_(req.query.turf);
  const slots = daySlots(day, Date.now(), ground.id);
  const count = (...st: string[]) => slots.filter((s) => st.includes(s.state)).length;
  res.json({
    date: day,
    turfId: ground.id,
    slots,
    counts: { available: count('available'), booked: count('confirmed', 'completed', 'held', 'pending_verification'), blocked: count('blocked') },
  });
}

export function block(req: Request, res: Response) {
  const b = body(req.body);
  const starts = Array.isArray(b.starts) ? b.starts.map(Number).filter(Number.isInteger) : [];
  if (!starts.length) throw new InputError('Choose at least one slot to block.');
  const ids = blockSlots(date(b.date), starts, str(b, 'reason', { max: 100 }), ownerId(req), Date.now(), ground_(b.turfId).id);
  emitChange(tid(), { kind: 'slots' });
  res.json({ ok: true, ids });
}

/** The requested ground (default: the first); a 400 for one that isn't this business's. */
function ground_(v: unknown) {
  try {
    return groundOrDefault(turfParam(v));
  } catch {
    throw new InputError('Unknown ground.');
  }
}

export function unblock(req: Request, res: Response) {
  unblockSlot(id(req.params.id), ownerId(req));
  emitChange(tid(), { kind: 'slots' });
  res.json({ ok: true });
}
