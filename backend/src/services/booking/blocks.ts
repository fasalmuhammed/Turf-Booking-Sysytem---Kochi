import { get, run, tx } from '../../database/index.js';
import { tid } from '../../tenant.js';
import { logActivity } from '../activity.js';
import { expireLapsedHolds } from './bookings.js';
import { isRangeBookable } from './availability.js';
import { BookingError } from './bookings.js';
import { ops } from '../settings.js';
import { groundOrDefault } from '../grounds.js';
import { formatMinute } from '../../utils/time.js';

/**
 * Blocks one or more slots (maintenance, private events). Every slot must be
 * free; blocked slots disappear from WhatsApp immediately.
 */
export function blockSlots(date: string, starts: number[], reason: string, ownerId: number, nowMs = Date.now(), turfId?: number): number[] {
  const unique = [...new Set(starts)].sort((a, b) => a - b);
  if (unique.length === 0 || unique.length > 48) throw new BookingError('Select the slots to block.', 'invalid');
  return tx(() => {
    expireLapsedHolds(nowMs);
    const o = ops();
    const turf = groundOrDefault(turfId);
    const ids: number[] = [];
    for (const s of unique) {
      const ok = isRangeBookable(date, s, s + o.slot, { nowMs, allowPast: true, turfId: turf.id });
      if (!ok.ok) throw new BookingError(ok.reason.replace('That slot', `The ${formatMinute(s)} slot`), 'unavailable');
      ids.push(
        run(
          'INSERT INTO slot_blocks (tenant_id, turf_id, date, start_minute, end_minute, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          tid(),
          turf.id,
          date,
          s,
          s + o.slot,
          reason.trim().slice(0, 100),
          ownerId,
          nowMs,
        ).lastId,
      );
    }
    logActivity(null, 'owner', ownerId, 'slots_blocked', `${turf.short_name || turf.name} ${date}: ${unique.length} slot(s)${reason ? ` — ${reason}` : ''}`);
    return ids;
  });
}

export function unblockSlot(blockId: number, ownerId: number) {
  tx(() => {
    const b = get<{ id: number; date: string; start_minute: number }>('SELECT id, date, start_minute FROM slot_blocks WHERE tenant_id = ? AND id = ?', tid(), blockId);
    if (!b) throw new BookingError('That slot is not blocked.', 'not_found');
    run('DELETE FROM slot_blocks WHERE id = ?', b.id);
    logActivity(null, 'owner', ownerId, 'slot_unblocked', `${b.date} ${b.start_minute}`);
  });
}
