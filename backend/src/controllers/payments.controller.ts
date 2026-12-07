import fs from 'node:fs';
import type { Request, Response } from 'express';
import { run } from '../database/index.js';
import { BookingError, getPayment, rejectPayment, verifyPayment } from '../services/booking/bookings.js';
import * as effects from '../services/effects.js';
import { mediaPath, MIME, saveMedia } from '../services/payment/payments.js';
import { outstandingBookings, paymentHistory, paymentsOverview, pendingSubmissions, refundsDue } from '../services/stats.js';
import { getTransport } from '../services/whatsapp/client.js';
import { body, id, str } from '../utils/validate.js';
import { bookingJson, ownerId, paymentJson } from './helpers.js';

export function overview(_req: Request, res: Response) {
  res.json({
    overview: paymentsOverview(),
    pending: pendingSubmissions().map(paymentJson),
    outstanding: outstandingBookings().map(bookingJson),
    refunds: refundsDue().map(bookingJson),
    history: paymentHistory(40).map(paymentJson),
  });
}

/** Owner checked their UPI app and the money arrived: confirm the booking. Safe to repeat. */
export async function verify(req: Request, res: Response) {
  const result = verifyPayment(id(req.params.id), ownerId(req));
  await effects.onPaymentVerified(result);
  res.json({ booking: bookingJson(result.booking), duplicate: result.duplicate, conflict: result.conflict });
}

export async function reject(req: Request, res: Response) {
  const reason = str(body(req.body), 'reason', { max: 200 }) || 'Payment not received';
  const booking = rejectPayment(id(req.params.id), ownerId(req), reason);
  await effects.onPaymentRejected(booking, reason);
  res.json({ booking: bookingJson(booking) });
}

/** Payment screenshot the customer sent on WhatsApp (downloaded from Meta on first view). */
export async function proof(req: Request, res: Response) {
  const p = getPayment(id(req.params.id));
  if (!p) throw new BookingError('Payment not found.', 'not_found');
  let file = p.media_file ? mediaPath(p.media_file) : null;
  const transport = getTransport();
  if (!file && p.media_id && transport.downloadMedia) {
    const dl = await transport.downloadMedia(p.media_id).catch(() => null);
    if (dl) {
      const name = saveMedia(dl.data, dl.mime);
      run('UPDATE payments SET media_file = ? WHERE id = ?', name, p.id);
      file = mediaPath(name);
    }
  }
  if (!file) {
    res.status(404).json({ error: 'Screenshot not available.', code: 'not_found' });
    return;
  }
  res.setHeader('Content-Type', MIME[file.split('.').pop()!] ?? 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(file).pipe(res);
}
