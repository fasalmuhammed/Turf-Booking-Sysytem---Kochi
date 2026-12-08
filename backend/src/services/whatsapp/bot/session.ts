import { get, run } from '../../../database/index.js';
import { tid } from '../../../tenant.js';

export type BotState =
  | 'idle'
  | 'pick_ground'
  | 'pick_date'
  | 'pick_other_date'
  | 'pick_slot'
  | 'ask_name'
  | 'summary'
  | 'awaiting_payment'
  | 'confirm_cancel'
  | 'reschedule_date'
  | 'reschedule_other_date'
  | 'reschedule_slot';

export interface SessionData {
  /** calendar day being browsed */
  day?: string;
  /** ground and sport picked for a new booking */
  turfId?: number;
  sport?: string;
  /** booking the customer is working on (held / awaiting payment / being managed) */
  bookingId?: number;
  /** options from the last interactive message so typed numbers / titles still work */
  options?: { id: string; title: string }[];
}

export interface Session {
  phone: string;
  state: BotState;
  data: SessionData;
  last_inbound_at: number | null;
  updated_at: number;
}

export function loadSession(phone: string): Session {
  const row = get<{ state: string; data: string; last_inbound_at: number | null; updated_at: number }>(
    'SELECT state, data, last_inbound_at, updated_at FROM chat_sessions WHERE tenant_id = ? AND phone = ?',
    tid(),
    phone,
  );
  if (!row) return { phone, state: 'idle', data: {}, last_inbound_at: null, updated_at: 0 };
  let data: SessionData = {};
  try {
    data = JSON.parse(row.data) as SessionData;
  } catch {
    /* corrupted → start fresh */
  }
  return { phone, state: row.state as BotState, data, last_inbound_at: row.last_inbound_at, updated_at: row.updated_at };
}

export function saveSession(s: Session) {
  s.updated_at = Date.now();
  run(
    `INSERT INTO chat_sessions (tenant_id, phone, state, data, last_inbound_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, phone) DO UPDATE SET state = excluded.state, data = excluded.data,
       last_inbound_at = excluded.last_inbound_at, updated_at = excluded.updated_at`,
    tid(),
    s.phone,
    s.state,
    JSON.stringify(s.data),
    s.last_inbound_at,
    s.updated_at,
  );
}

export function resetSession(phone: string) {
  run('DELETE FROM chat_sessions WHERE tenant_id = ? AND phone = ?', tid(), phone);
}

/** True if free-form messages are allowed (customer wrote to us within the last 24 hours). */
export function inServiceWindow(phone: string, nowMs = Date.now()): boolean {
  const row = get<{ last_inbound_at: number | null }>('SELECT last_inbound_at FROM chat_sessions WHERE tenant_id = ? AND phone = ?', tid(), phone);
  return Boolean(row?.last_inbound_at && nowMs - row.last_inbound_at < 24 * 3_600_000 - 5 * 60_000);
}
