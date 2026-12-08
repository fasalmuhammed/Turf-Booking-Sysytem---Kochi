import { run } from '../../../database/index.js';
import { upsertCustomer } from '../../booking/customers.js';
import { saveMedia } from '../../payment/payments.js';
import { tid } from '../../../tenant.js';
import { parseUserDate } from '../../../utils/time.js';
import { getTransport } from '../client.js';
import type { InboundMessage } from '../types.js';
import { BTN, norm, reply, text, type Ctx } from './context.js';
import * as flow from './flow.js';
import { loadSession, saveSession } from './session.js';

/** Idle time after which an unfinished conversation starts over. */
export const SESSION_TTL_MS = 30 * 60_000;

/* --------------------------- Inbound pipeline --------------------------- */

const queues = new Map<string, Promise<void>>();

/**
 * Logs the message (dropping webhook retries of the same message id) and
 * processes messages from one customer strictly in order. Must run inside a
 * tenant context.
 */
export async function handleInbound(msg: InboundMessage): Promise<void> {
  try {
    run(
      `INSERT INTO messages (tenant_id, phone, direction, wa_message_id, type, body, status, created_at) VALUES (?, ?, 'in', ?, ?, ?, 'received', ?)`,
      tid(),
      msg.from,
      msg.id,
      msg.kind === 'reply' ? 'reply' : msg.rawType,
      msg.kind === 'media' ? `[${msg.rawType}]${msg.text ? ' ' + msg.text : ''}` : msg.kind === 'reply' ? `${msg.text} {${msg.replyId}}` : msg.text,
      Date.now(),
    );
  } catch (err) {
    if (String((err as Error).message).includes('UNIQUE')) return; // duplicate webhook delivery
    throw err;
  }
  getTransport()
    .markRead?.(msg.id)
    .catch(() => undefined);

  const key = `${tid()}:${msg.from}`;
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.then(() => processMessage(msg)).catch((err) => console.error('[bot] error', err));
  queues.set(key, next);
  await next;
  if (queues.get(key) === next) queues.delete(key);
}

async function processMessage(msg: InboundMessage) {
  const nowMs = Date.now();
  const customer = upsertCustomer(msg.from, msg.profileName);
  const session = loadSession(msg.from);
  const ctx: Ctx = { phone: msg.from, msg, customer, session, nowMs };
  let expired = false;
  if (session.state !== 'idle' && session.updated_at > 0 && nowMs - session.updated_at > SESSION_TTL_MS) {
    // keep bookingId so a late payment screenshot still finds its booking
    session.state = 'idle';
    session.data = { bookingId: session.data.bookingId };
    expired = true;
  }
  session.last_inbound_at = nowMs;
  try {
    await route(ctx, expired);
  } catch (err) {
    console.error('[bot] failed to handle message', err);
    session.state = 'idle';
    await reply(ctx, { kind: 'buttons', body: '😕 Sorry, something went wrong on our side. Please try again.', buttons: [BTN.book, BTN.menu] });
  } finally {
    saveSession(session);
  }
}

/* -------------------------------- Routing ------------------------------- */

const GREETING = /^(hi+|hello+|hey+|hai|helo|hola|namaste|namaskar|vanakkam|salaam|good (morning|afternoon|evening)|start|menu|main menu|home|restart|book|booking|book a slot|book slot|0)$/;
const CANCEL = /^(cancel|stop|exit|quit)$/;
const SAID_PAID = /\b(paid|done|payment (done|made|sent)|sent|transferred|completed)\b/;
const FLOW_STATES = new Set(['pick_ground', 'pick_date', 'pick_other_date', 'pick_slot', 'ask_name', 'summary', 'awaiting_payment', 'reschedule_date', 'reschedule_other_date', 'reschedule_slot', 'confirm_cancel']);

/** A UPI transaction reference (UTR) or similar payment id. */
export function looksLikePaymentRef(raw: string): string | null {
  const s = raw.replace(/[\s-]/g, '').replace(/^(utr|ref|upi|txn|transactionid)[:#]?/i, '');
  return /^[A-Za-z0-9]{8,35}$/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 8 ? s : null;
}

/** Maps a typed option number or title back to the button/list row it stands for. */
function matchOption(ctx: Ctx, raw: string): string | null {
  const opts = ctx.session.data.options ?? [];
  if (opts.length === 0) return null;
  const t = raw.trim();
  if (/^\d{1,2}$/.test(t) && ctx.session.state !== 'pick_other_date' && ctx.session.state !== 'reschedule_other_date') {
    return opts[Number(t) - 1]?.id ?? null;
  }
  const n = norm(t);
  if (!n) return null;
  return opts.find((o) => norm(o.title) === n)?.id ?? null;
}

async function route(ctx: Ctx, expired: boolean) {
  const { msg, session } = ctx;
  const raw = msg.text.trim();
  const lower = norm(raw);
  const rs = session.data.bookingId;

  // 1. Button / list taps, or typed option numbers and titles
  let action = msg.kind === 'reply' ? msg.replyId : '';
  if (!action && raw && session.state !== 'ask_name') action = matchOption(ctx, raw) ?? '';
  if (action) return handleAction(ctx, action);

  // 2. Images / documents: payment screenshots
  if (msg.kind === 'media') {
    let mediaFile = msg.mediaFile;
    if (!mediaFile && msg.mediaId && getTransport().downloadMedia) {
      try {
        const file = await getTransport().downloadMedia!(msg.mediaId);
        if (file) mediaFile = saveMedia(file.data, file.mime);
      } catch (err) {
        console.warn('[bot] could not download media', (err as Error).message);
      }
    }
    if (flow.paymentTarget(ctx)) return flow.onPaymentProof(ctx, { mediaId: msg.mediaId, mediaFile, reference: looksLikePaymentRef(msg.text) ?? '' });
    return flow.showWelcome(ctx, '📎 Thanks for the file!');
  }
  if (msg.kind === 'other') return flow.showWelcome(ctx, "🙂 I can read text messages and button taps.");

  // 3. Commands that work anywhere
  if (GREETING.test(lower)) return flow.showWelcome(ctx);
  if (CANCEL.test(lower) && FLOW_STATES.has(session.state)) {
    if (['summary', 'ask_name', 'awaiting_payment'].includes(session.state)) return flow.onCancelHold(ctx, rs);
    return flow.showWelcome(ctx, 'Okay, stopped. 👍');
  }
  if (/\bmy bookings?\b|\bbooking status\b/.test(lower)) return flow.showMyBookings(ctx);
  if (/\b(contact|owner|call|phone number|talk|help)\b/.test(lower)) return flow.showContact(ctx);

  // 4. Free text the current step is waiting for
  switch (session.state) {
    case 'ask_name':
      return flow.onName(ctx, raw);
    case 'pick_date':
    case 'pick_other_date':
    case 'pick_slot':
      if (parseUserDate(raw, ctx.nowMs)) return flow.onTypedDate(ctx, parseUserDate(raw, ctx.nowMs));
      break;
    case 'reschedule_date':
    case 'reschedule_other_date':
    case 'reschedule_slot':
      if (parseUserDate(raw, ctx.nowMs) && rs) return flow.onTypedDate(ctx, parseUserDate(raw, ctx.nowMs), rs);
      break;
    case 'summary':
      if (/^(pay|yes|ok|okay|confirm)$/.test(lower) && rs) return flow.onPay(ctx, rs);
      break;
  }

  // 5. Payment proof typed as text (in the payment step, or with exactly one unpaid booking)
  const ref = looksLikePaymentRef(raw);
  if (ref && (session.state === 'awaiting_payment' || flow.paymentTarget(ctx))) return flow.onPaymentProof(ctx, { reference: ref });
  if (SAID_PAID.test(lower) && flow.paymentTarget(ctx)) return flow.askForProof(ctx);

  // 6. Anything else: gentle re-prompt, never a dead end
  if (expired) return flow.showWelcome(ctx, '⌛ Your previous session timed out.');
  if (FLOW_STATES.has(session.state)) {
    await text(ctx, "🤔 Sorry, I didn't get that. Please tap one of the options, or type *menu* to start over.");
    return reprompt(ctx);
  }
  return flow.showWelcome(ctx);
}

async function reprompt(ctx: Ctx) {
  const { state, data } = ctx.session;
  const rs = state.startsWith('reschedule') ? data.bookingId : undefined;
  switch (state) {
    case 'pick_ground':
      return flow.askGround(ctx);
    case 'pick_date':
    case 'pick_other_date':
    case 'reschedule_date':
    case 'reschedule_other_date':
      return flow.askDate(ctx, rs);
    case 'pick_slot':
    case 'reschedule_slot':
      return data.day ? flow.showSlots(ctx, data.day, 0, rs) : flow.askDate(ctx, rs);
    case 'summary':
      return data.bookingId ? flow.showSummary(ctx, data.bookingId) : flow.askDate(ctx);
    case 'awaiting_payment':
      return flow.askForProof(ctx);
    case 'confirm_cancel':
      return data.bookingId ? flow.showBooking(ctx, data.bookingId) : flow.showMyBookings(ctx);
    default:
      return flow.showWelcome(ctx);
  }
}

/* -------------------------------- Actions ------------------------------- */

async function handleAction(ctx: Ctx, action: string) {
  const [act, a = '', b = '', c = '', d = ''] = action.split(':');
  const n = (s: string) => Number(s);
  switch (act) {
    case 'menu':
      return flow.showWelcome(ctx);
    case 'book':
      return flow.startBooking(ctx);
    case 'g':
      return flow.onGround(ctx, n(a), b);
    case 'mybk':
      return flow.showMyBookings(ctx);
    case 'contact':
      return flow.showContact(ctx);
    // booking flow
    case 'd':
      return flow.onDateToken(ctx, a);
    case 's':
      return flow.pickSlot(ctx, a, n(b), c ? n(c) : undefined);
    case 'sp':
      return flow.showSlots(ctx, a, n(b), undefined, c || undefined);
    case 'pay':
      return flow.onPay(ctx, n(a));
    case 'ext':
      return flow.onExtend(ctx, n(a));
    case 'chg':
      return flow.onChangeSlot(ctx, n(a));
    case 'cxh':
      return flow.onCancelHold(ctx, n(a));
    // my bookings
    case 'bk':
      return flow.showBooking(ctx, n(a));
    case 'cb':
      return flow.askCancel(ctx, n(a));
    case 'cby':
      return flow.doCancel(ctx, n(a));
    case 'rb':
      return flow.startReschedule(ctx, n(a));
    case 'rd':
      return flow.onDateToken(ctx, b, n(a));
    case 'rs':
      return flow.doReschedule(ctx, n(a), b, n(c));
    case 'rsp':
      return flow.showSlots(ctx, b, n(c), n(a), d || undefined);
    default:
      return flow.showWelcome(ctx);
  }
}
