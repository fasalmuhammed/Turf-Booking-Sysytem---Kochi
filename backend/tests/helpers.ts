import './setup.js';
import { resetLockouts } from '../src/services/auth.service.js';
import { handleInbound } from '../src/services/whatsapp/bot/engine.js';
import { openDatabase, run } from '../src/database/index.js';
import { clearSettingsCache, type SettingKey } from '../src/services/settings.js';
import { createTenant } from '../src/services/tenants.js';
import { runWithTenant } from '../src/tenant.js';
import { addDays, today } from '../src/utils/time.js';
import { getTransport, MockTransport } from '../src/services/whatsapp/client.js';
import type { OutboundMessage } from '../src/services/whatsapp/types.js';

openDatabase(':memory:');

const TABLES = ['slot_locks', 'payments', 'activity_log', 'notifications', 'push_tokens', 'bookings', 'slot_blocks', 'customers', 'chat_sessions', 'messages', 'settings', 'owner_sessions', 'owners', 'turfs', 'tenants', 'app_kv'];

export function resetDb() {
  for (const t of TABLES) run(`DELETE FROM ${t}`);
  clearSettingsCache();
  mock().clear();
  mock().failNext = 0;
  resetLockouts();
}

/** A turf business open 6 AM – midnight, ₹1,200/hr, ₹300 advance. */
export function makeTenant(name = 'PlayZone Turf', settings: Partial<Record<SettingKey, string | number | boolean>> = {}, waPhoneNumberId?: string) {
  return createTenant({
    name,
    waPhoneNumberId,
    settings: {
      open_time: 360,
      close_time: 1440,
      slot_minutes: 60,
      base_price: 1200,
      advance_amount: 300,
      hold_minutes: 10,
      upi_id: 'playzone@okaxis',
      business_phone: '919876500000',
      cancel_cutoff_hours: 6,
      reschedule_cutoff_hours: 6,
      min_lead_minutes: 0,
      ...settings,
    },
  }).id;
}

export const T = <R>(tenantId: number, fn: () => R): R => runWithTenant(tenantId, fn);

export const tomorrow = () => addDays(today(), 1);
export const mock = () => getTransport() as MockTransport;

let seq = 0;
/** Sends a customer message (text, or a button/list tap when replyId is set) and returns the bot's replies. Run inside T(). */
export async function say(phone: string, text: string, replyId = '', name = 'Ravi Kumar', id?: string): Promise<OutboundMessage[]> {
  const before = mock().messagesFor(phone).length;
  await handleInbound({
    from: phone,
    id: id ?? `t.${++seq}.${Date.now()}`,
    profileName: name,
    timestamp: Date.now(),
    kind: replyId ? 'reply' : 'text',
    text,
    replyId,
    rawType: replyId ? 'interactive' : 'text',
  });
  return mock().messagesFor(phone).slice(before).map((m) => m.msg);
}

export const tap = (phone: string, id: string, name?: string) => say(phone, '', id, name);

/** All reply ids offered by a set of messages (buttons + list rows). */
export function optionIds(msgs: OutboundMessage[]): string[] {
  return msgs.flatMap((m) => (m.kind === 'buttons' ? m.buttons.map((b) => b.id) : m.kind === 'list' ? m.sections.flatMap((s) => s.rows.map((r) => r.id)) : []));
}

export function optionTitles(msgs: OutboundMessage[]): string[] {
  return msgs.flatMap((m) => (m.kind === 'buttons' ? m.buttons.map((b) => b.title) : m.kind === 'list' ? m.sections.flatMap((s) => s.rows.map((r) => r.title)) : []));
}

export function bodyText(msgs: OutboundMessage[]): string {
  return msgs
    .map((m) => (m.kind === 'text' ? m.text : m.kind === 'template' ? m.fallbackText : m.kind === 'image' ? (m.caption ?? '') : m.body))
    .join('\n---\n');
}
