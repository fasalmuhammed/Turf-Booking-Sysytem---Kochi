import fs from 'node:fs';
import express, { type NextFunction, type Request, type Response } from 'express';
import { attemptLogin, changePassword, clearSessionCookie, loadOwner, logout, requireOwner, sessionToken, setSessionCookie } from '../auth/owners.js';
import { sendConfirmation, STATUS_TEXT } from '../bot/messages.js';
import { config } from '../config.js';
import { activityForBooking, logActivity } from '../services/activity.js';
import { daySlots } from '../services/availability.js';
import { blockSlots, unblockSlot } from '../services/blocks.js';
import {
  amountDue,
  balanceDue,
  BookingError,
  cancelBooking,
  cancellationCheck,
  createManualBooking,
  getBooking,
  getPayment,
  listBookings,
  markCompleted,
  paymentsForBooking,
  recordPayment,
  recordRefund,
  rejectPayment,
  rescheduleBooking,
  verifyPayment,
  type BookingFilters,
  type BookingView,
} from '../services/bookings.js';
import { customerForManualBooking, displayName, getCustomerByPhone } from '../services/customers.js';
import * as effects from '../services/effects.js';
import { emitChange, onChange } from '../services/events.js';
import { listNotifications, markAllRead, removePushSubscription, savePushSubscription, unreadCount, vapidKeys } from '../services/notifications.js';
import { mediaPath, MIME, saveMedia } from '../services/payments.js';
import { quote } from '../services/pricing.js';
import { getAllSettings, ops, setSettings } from '../services/settings.js';
import { homeStats, outstandingBookings, paymentHistory, paymentsOverview, pendingSubmissions, refundsDue } from '../services/stats.js';
import { getTenant } from '../services/tenants.js';
import { run } from '../db/index.js';
import { tid } from '../tenant.js';
import { normalizePhone } from '../utils/misc.js';
import { rateLimit } from '../utils/rate-limit.js';
import { today } from '../utils/time.js';
import { getTransport, isMock } from '../whatsapp/client.js';
import { validateSettings } from './settings-schema.js';
import { simulatorRouter } from './simulator.js';
import { body, bool, dataUrl, date, id, InputError, int, reqInt, str } from './validate.js';

/** Booking shape sent to the app (adds what screens need, hides internals). */
export function bookingJson(b: BookingView) {
  return {
    id: b.id,
    code: b.code,
    date: b.date,
    start: b.start_minute,
    end: b.end_minute,
    name: b.contact_name,
    phone: b.contact_phone,
    sport: b.sports,
    total: b.total_amount,
    discount: b.discount_amount,
    priceNote: b.price_note,
    advance: b.advance_amount,
    paid: b.amount_paid,
    balance: balanceDue(b),
    due: amountDue(b),
    status: b.status,
    statusText: STATUS_TEXT[b.status] ?? b.status,
    paymentStatus: b.payment_status,
    refundDue: b.refund_due,
    holdExpiresAt: b.hold_expires_at,
    source: b.source,
    notes: b.notes,
    cancelReason: b.cancel_reason,
    rescheduleCount: b.reschedule_count,
    createdAt: b.created_at,
  };
}

function mustBooking(idParam: unknown): BookingView {
  const b = getBooking(id(idParam));
  if (!b) throw new BookingError('Booking not found.', 'not_found');
  return b;
}

const ownerId = (req: Request) => req.owner!.id;
const idem = (req: Request) => {
  const k = req.header('idempotency-key')?.trim();
  return k && /^[\w-]{8,80}$/.test(k) ? k : undefined;
};

export function apiRouter() {
  const r = express.Router();
  r.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  r.use(rateLimit({ windowMs: 60_000, max: 300 }));

  /* -------------------------------- Auth -------------------------------- */

  r.post('/auth/login', rateLimit({ windowMs: 15 * 60_000, max: 30, message: 'Too many sign-in attempts. Please wait a few minutes.' }), (req, res) => {
    const b = body(req.body);
    const result = attemptLogin(str(b, 'username', { max: 64 }), String(b.password ?? '').slice(0, 200), req.ip ?? 'unknown');
    if (!result.ok) {
      res.status(401).json({ error: result.error });
      return;
    }
    setSessionCookie(res, result.token);
    // Native clients may use the token as a Bearer token instead of the cookie.
    res.json({ ok: true, csrf: result.csrf, ...(bool(b, 'wantToken') ? { token: result.token } : {}) });
  });

  r.post('/auth/logout', (req, res) => {
    if (loadOwner(req)) logout(sessionToken(req));
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  /* ------------------------- Everything else: owner ---------------------- */
  r.use(requireOwner);

  r.get('/me', (req, res) => {
    const t = getTenant()!;
    const s = getAllSettings();
    res.json({
      owner: { id: req.owner!.id, username: req.owner!.username, name: req.owner!.name },
      tenant: { id: t.id, name: s.turf_name || t.name, slug: t.slug },
      csrf: req.owner!.csrf,
      whatsappMode: isMock() ? 'simulator' : 'cloud',
      pushKey: vapidKeys().publicKey,
      unread: unreadCount(),
      ops: ops(),
    });
  });

  r.post('/auth/password', (req, res) => {
    const b = body(req.body);
    const problem = changePassword(ownerId(req), String(b.current ?? ''), String(b.next ?? ''), sessionToken(req));
    if (problem) throw new InputError(problem);
    logActivity(null, 'owner', ownerId(req), 'password_changed');
    res.json({ ok: true });
  });

  /* -------------------------------- Home -------------------------------- */

  r.get('/home', (_req, res) => {
    const s = homeStats();
    res.json({ ...s, upcoming: s.upcoming.map(bookingJson) });
  });

  /* ------------------------------ Bookings ------------------------------ */

  r.get('/bookings', (req, res) => {
    const q = req.query;
    const status = String(q.status ?? 'all') as BookingFilters['status'];
    if (!['all', 'confirmed', 'pending', 'completed', 'cancelled'].includes(status!)) throw new InputError('Unknown filter.');
    const f: BookingFilters = { status, search: String(q.q ?? '').slice(0, 60), limit: 200 };
    if (q.date) f.date = date(q.date);
    res.json({ bookings: listBookings(f).map(bookingJson) });
  });

  r.get('/bookings/:id', (req, res) => {
    const b = mustBooking(req.params.id);
    res.json({
      booking: bookingJson(b),
      payments: paymentsForBooking(b.id).map((p) => ({ ...p, hasProof: Boolean(p.media_file || p.media_id) })),
      activity: activityForBooking(b.id),
      can: {
        cancel: cancellationCheck(b, 'owner').allowed,
        reschedule: ['pending_payment', 'pending_verification', 'confirmed'].includes(b.status),
        complete: b.status === 'confirmed',
        recordPayment: ['pending_payment', 'pending_verification', 'confirmed', 'completed'].includes(b.status) && balanceDue(b) > 0,
        refund: b.amount_paid > 0 && b.payment_status !== 'refunded' && ['cancelled'].includes(b.status),
      },
    });
  });

  r.get('/quote', (req, res) => {
    const start = reqInt(body(req.query), 'start', { min: 0, max: 2880 });
    const slots = reqInt(body(req.query), 'slots', { min: 1, max: 12 });
    res.json(quote(ops(), start, slots));
  });

  r.get('/customers/lookup', (req, res) => {
    const phone = normalizePhone(String(req.query.phone ?? ''));
    const c = phone ? getCustomerByPhone(phone) : undefined;
    res.json({ phone, name: c ? displayName(c) : '' });
  });

  r.post('/bookings', async (req, res) => {
    const b = body(req.body);
    const day = date(b.date);
    const start = reqInt(b, 'start', { min: 0, max: 2880, label: 'Start time' });
    const slots = reqInt(b, 'slots', { min: 1, max: 12, label: 'Duration' });
    const name = str(b, 'name', { max: 60, required: true, label: 'Customer name' });
    const phone = normalizePhone(str(b, 'phone', { max: 20, required: true, label: 'Phone number' }));
    if (!phone) throw new InputError('Enter a valid 10-digit mobile number.');
    const paidNow = int(b, 'paid', { min: 0, max: 100000, label: 'Amount received' }) ?? 0;
    const customer = customerForManualBooking(phone, name);
    let booking = createManualBooking({ customerId: customer.id, date: day, start, slots, name, phone, notes: str(b, 'notes', { max: 500 }), ownerId: ownerId(req) });
    if (paidNow > 0) {
      booking = recordPayment(booking.id, {
        amount: Math.min(paidNow, booking.total_amount),
        method: str(b, 'method', { max: 20 }) || 'cash',
        idempotencyKey: idem(req),
        actor: 'owner',
        actorId: ownerId(req),
      }).booking;
    }
    if (bool(b, 'sendWhatsApp', true)) await sendConfirmation(booking);
    res.status(201).json({ booking: bookingJson(booking) });
  });

  r.post('/bookings/:id/cancel', async (req, res) => {
    const b0 = mustBooking(req.params.id);
    const b = body(req.body);
    const booking = cancelBooking(b0.id, { by: 'owner', actorId: ownerId(req), reason: str(b, 'reason', { max: 200 }) });
    await effects.onCancelled(booking, 'owner', bool(b, 'notifyCustomer', true));
    res.json({ booking: bookingJson(booking) });
  });

  r.post('/bookings/:id/reschedule', async (req, res) => {
    const b0 = mustBooking(req.params.id);
    const b = body(req.body);
    const { booking } = rescheduleBooking(b0.id, date(b.date), reqInt(b, 'start', { min: 0, max: 2880 }), { by: 'owner', actorId: ownerId(req) });
    await effects.onRescheduled(booking, 'owner', bool(b, 'notifyCustomer', true));
    res.json({ booking: bookingJson(booking) });
  });

  r.post('/bookings/:id/complete', (req, res) => {
    res.json({ booking: bookingJson(markCompleted(mustBooking(req.params.id).id, ownerId(req))) });
  });

  r.post('/bookings/:id/payments', async (req, res) => {
    const b0 = mustBooking(req.params.id);
    const b = body(req.body);
    const method = str(b, 'method', { max: 20 }) || 'cash';
    if (!['cash', 'upi', 'card', 'other'].includes(method)) throw new InputError('Unknown payment method.');
    const result = recordPayment(b0.id, {
      amount: reqInt(b, 'amount', { min: 1, max: 100000, label: 'Amount' }),
      method,
      reference: str(b, 'reference', { max: 64 }),
      idempotencyKey: idem(req),
      actor: 'owner',
      actorId: ownerId(req),
    });
    await effects.onPaymentVerified(result);
    res.json({ booking: bookingJson(result.booking), duplicate: result.duplicate });
  });

  r.post('/bookings/:id/refund', async (req, res) => {
    const b0 = mustBooking(req.params.id);
    const b = body(req.body);
    const amount = reqInt(b, 'amount', { min: 1, max: 100000, label: 'Refund amount' });
    const booking = recordRefund(b0.id, amount, str(b, 'reference', { max: 64 }), ownerId(req));
    await effects.onRefunded(booking, amount);
    res.json({ booking: bookingJson(booking) });
  });

  /* -------------------------------- Slots ------------------------------- */

  r.get('/slots', (req, res) => {
    const day = req.query.date ? date(req.query.date) : today();
    const slots = daySlots(day);
    const count = (...st: string[]) => slots.filter((s) => st.includes(s.state)).length;
    res.json({
      date: day,
      slots,
      counts: { available: count('available'), booked: count('confirmed', 'completed', 'held', 'pending_verification'), blocked: count('blocked') },
    });
  });

  r.post('/slots/block', (req, res) => {
    const b = body(req.body);
    const starts = Array.isArray(b.starts) ? b.starts.map(Number).filter(Number.isInteger) : [];
    const ids = blockSlots(date(b.date), starts, str(b, 'reason', { max: 100 }), ownerId(req));
    emitChange(tid(), { kind: 'slots' });
    res.json({ ok: true, ids });
  });

  r.delete('/slots/block/:id', (req, res) => {
    unblockSlot(id(req.params.id), ownerId(req));
    emitChange(tid(), { kind: 'slots' });
    res.json({ ok: true });
  });

  /* ------------------------------ Payments ------------------------------ */

  r.get('/payments', (_req, res) => {
    res.json({
      overview: paymentsOverview(),
      pending: pendingSubmissions().map((p) => ({ ...p, hasProof: Boolean(p.media_file || p.media_id) })),
      outstanding: outstandingBookings().map(bookingJson),
      refunds: refundsDue().map(bookingJson),
      history: paymentHistory(40),
    });
  });

  r.post('/payments/:id/verify', async (req, res) => {
    const result = verifyPayment(id(req.params.id), ownerId(req));
    await effects.onPaymentVerified(result);
    res.json({ booking: bookingJson(result.booking), duplicate: result.duplicate, conflict: result.conflict });
  });

  r.post('/payments/:id/reject', async (req, res) => {
    const reason = str(body(req.body), 'reason', { max: 200 }) || 'Payment not received';
    const booking = rejectPayment(id(req.params.id), ownerId(req), reason);
    await effects.onPaymentRejected(booking, reason);
    res.json({ booking: bookingJson(booking) });
  });

  /** Payment screenshot submitted on WhatsApp. */
  r.get('/payments/:id/proof', async (req, res) => {
    const p = getPayment(id(req.params.id));
    if (!p) throw new BookingError('Payment not found.', 'not_found');
    let file = p.media_file ? mediaPath(p.media_file) : null;
    if (!file && p.media_id && getTransport().downloadMedia) {
      const dl = await getTransport().downloadMedia!(p.media_id).catch(() => null);
      if (dl) {
        const name = saveMedia(dl.data, dl.mime);
        run('UPDATE payments SET media_file = ? WHERE id = ?', name, p.id);
        file = mediaPath(name);
      }
    }
    if (!file) {
      res.status(404).json({ error: 'Screenshot not available.' });
      return;
    }
    res.setHeader('Content-Type', MIME[file.split('.').pop()!] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    fs.createReadStream(file).pipe(res);
  });

  /* ------------------------------ Settings ------------------------------ */

  r.get('/settings', (_req, res) => {
    const t = getTenant()!;
    res.json({ settings: getAllSettings(), whatsapp: { phoneNumberId: t.wa_phone_number_id ?? '', connected: Boolean(t.wa_phone_number_id || config.whatsapp.phoneNumberId), mode: isMock() ? 'simulator' : 'cloud' } });
  });

  r.put('/settings', (req, res) => {
    const values = validateSettings(body(req.body), getAllSettings());
    setSettings(values);
    if (values.turf_name) run('UPDATE tenants SET name = ? WHERE id = ?', values.turf_name, tid());
    logActivity(null, 'owner', ownerId(req), 'settings_changed', Object.keys(values).join(', '));
    emitChange(tid(), { kind: 'settings' });
    res.json({ settings: getAllSettings() });
  });

  r.post('/settings/qr', (req, res) => {
    const { data, mime } = dataUrl(body(req.body).image);
    if (mime === 'application/pdf') throw new InputError('Please upload an image of your QR code.');
    setSettings({ upi_qr_file: saveMedia(data, mime, 'qr') });
    logActivity(null, 'owner', ownerId(req), 'settings_changed', 'upi_qr');
    res.json({ settings: getAllSettings() });
  });

  r.delete('/settings/qr', (req, res) => {
    setSettings({ upi_qr_file: '' });
    logActivity(null, 'owner', ownerId(req), 'settings_changed', 'upi_qr removed');
    res.json({ settings: getAllSettings() });
  });

  r.get('/settings/qr', (_req, res) => {
    const file = mediaPath(getAllSettings().upi_qr_file);
    if (!file) {
      res.status(404).json({ error: 'No QR code uploaded.' });
      return;
    }
    res.setHeader('Content-Type', MIME[file.split('.').pop()!] ?? 'image/png');
    fs.createReadStream(file).pipe(res);
  });

  /* --------------------------- Notifications ---------------------------- */

  r.get('/notifications', (_req, res) => {
    res.json({ notifications: listNotifications(50), unread: unreadCount() });
  });

  r.post('/notifications/read', (_req, res) => {
    markAllRead();
    res.json({ ok: true });
  });

  r.post('/push/subscribe', (req, res) => {
    const b = body(req.body);
    const sub = body(b.subscription);
    const keys = body(sub.keys);
    const endpoint = str(sub, 'endpoint', { max: 1000, required: true });
    if (!/^https:\/\//.test(endpoint)) throw new InputError('Invalid push endpoint.');
    savePushSubscription(ownerId(req), { endpoint, keys: { p256dh: str(keys, 'p256dh', { max: 200, required: true }), auth: str(keys, 'auth', { max: 100, required: true }) } });
    res.json({ ok: true });
  });

  r.post('/push/unsubscribe', (req, res) => {
    removePushSubscription(str(body(req.body), 'endpoint', { max: 1000 }));
    res.json({ ok: true });
  });

  /* ------------------------ Live updates (SSE) -------------------------- */

  r.get('/events', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const off = onChange(tid(), (e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      off();
    });
  });

  /* ------------------- WhatsApp simulator (mock mode) ------------------- */
  r.use('/sim', simulatorRouter());

  r.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  return r;
}

/** Maps service errors to JSON responses. */
export function apiErrorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  if (err instanceof InputError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof BookingError) {
    const status = { not_found: 404, unavailable: 409, not_allowed: 409, invalid: 400 }[err.code];
    res.status(status).json({ error: err.message, code: err.code });
    return;
  }
  if ((err as { type?: string }).type === 'entity.too.large') {
    res.status(413).json({ error: 'That upload is too large.' });
    return;
  }
  if ((err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  console.error('[api] unhandled error', err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

