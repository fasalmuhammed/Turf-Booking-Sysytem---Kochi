import type { Customer } from '../types.js';
import { sendMessage } from '../whatsapp/client.js';
import type { InboundMessage, OutboundMessage } from '../whatsapp/types.js';
import type { Session } from './session.js';

export interface Ctx {
  phone: string;
  msg: InboundMessage;
  customer: Customer;
  session: Session;
  nowMs: number;
}

/** Sends a reply and remembers its options so typed numbers / titles map back to them. */
export async function reply(ctx: Ctx, m: OutboundMessage) {
  if (m.kind === 'buttons') ctx.session.data.options = m.buttons.map((b) => ({ id: b.id, title: b.title }));
  else if (m.kind === 'list') ctx.session.data.options = m.sections.flatMap((s) => s.rows.map((r) => ({ id: r.id, title: r.title })));
  await sendMessage(ctx.phone, m);
}

export const text = (ctx: Ctx, t: string) => reply(ctx, { kind: 'text', text: t });

export const BTN = {
  book: { id: 'book', title: '⚽ Book a Slot' },
  myBookings: { id: 'mybk', title: '📋 My Bookings' },
  contact: { id: 'contact', title: '📞 Contact Owner' },
  menu: { id: 'menu', title: '🏠 Main Menu' },
} as const;

/** Normalises text for loose comparisons (drops emoji/punctuation). */
export const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** List rows with ◀/▶ paging rows so a list never exceeds WhatsApp's 10-row limit. */
export function paged<T>(
  items: T[],
  page: number,
  toRow: (item: T) => { id: string; title: string; description?: string },
  pageId: (page: number) => string,
  reserve = 0,
) {
  const max = 10 - reserve;
  if (items.length <= max) return { rows: items.map(toRow), page: 0, pages: 1 };
  const size = max - 2;
  const pages = Math.ceil(items.length / size);
  const p = Math.max(0, Math.min(page, pages - 1));
  const rows = items.slice(p * size, p * size + size).map(toRow);
  if (p > 0) rows.unshift({ id: pageId(p - 1), title: '◀ Earlier slots', description: `Page ${p} of ${pages}` });
  if (p < pages - 1) rows.push({ id: pageId(p + 1), title: '▶ More slots', description: `Page ${p + 2} of ${pages}` });
  return { rows, page: p, pages };
}
