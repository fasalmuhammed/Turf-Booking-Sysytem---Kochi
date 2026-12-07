import fs from 'node:fs';
import express, { type Request, type Response } from 'express';
import QRCode from 'qrcode';
import { config } from '../config/index.js';
import { bookingDay, bookingTime } from '../services/whatsapp/bot/messages.js';
import { get } from '../database/index.js';
import { amountDue, getBookingByCode, recordPayment } from '../services/booking/bookings.js';
import * as effects from '../services/effects.js';
import { mediaPath, MIME, upiLink, verifyPaymentToken, verifyRazorpaySignature } from '../services/payment/payments.js';
import { getSetting, turfName } from '../services/settings.js';
import type { Tenant } from '../types.js';
import { runWithTenant } from '../tenant.js';
import { esc } from '../utils/html.js';
import { rupees } from '../utils/misc.js';

const tenantBySlug = (slug: string) => get<Tenant>('SELECT * FROM tenants WHERE slug = ? AND active = 1', slug);

export function publicRouter() {
  const router = express.Router();

  /** Health check for uptime monitors, PM2 and the app's connection test. */
  router.get(['/health', '/healthz'], (_req, res) => {
    let database = 'ok';
    try {
      get('SELECT 1');
    } catch {
      database = 'error';
    }
    res.status(database === 'ok' ? 200 : 503).json({
      ok: database === 'ok',
      service: 'claudex-backend',
      database,
      whatsappMode: config.whatsapp.mode,
      timeZone: config.timeZone,
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    });
  });

  /** Customer-facing UPI payment page (deep link + QR). Linked from WhatsApp; signed per booking. */
  router.get('/pay/:slug/:code', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
    const slug = String(req.params.slug ?? '');
    const code = String(req.params.code ?? '').toUpperCase();
    const tenant = /^[a-z0-9-]{1,40}$/.test(slug) && /^[A-Z0-9]{3,12}$/.test(code) ? tenantBySlug(slug) : undefined;
    if (!tenant || !verifyPaymentToken(slug, code, String(req.query.t ?? ''))) {
      res.status(404).send(page('Link not valid', 'Payment', '<p class="muted">This payment link is invalid or has expired.</p>'));
      return;
    }
    await runWithTenant(tenant.id, async () => {
      const b = getBookingByCode(code);
      if (!b) {
        res.status(404).send(page('Link not valid', turfName(), '<p class="muted">This payment link is invalid or has expired.</p>'));
        return;
      }
      const due = amountDue(b);
      const link = upiLink(b, due);
      const head = `<p class="muted">${esc(bookingDay(b))} · ${esc(bookingTime(b))}<br>Booking <b>${esc(b.code)}</b></p>`;
      let content: string;
      if (b.status === 'confirmed' || b.status === 'completed') {
        content = `${head}<div class="note ok">✅ This booking is confirmed.${due > 0 ? ` Balance of ${esc(rupees(due))} is payable at the venue.` : ''}</div>`;
      } else if (b.status === 'pending_verification') {
        content = `${head}<div class="note">⏳ Your payment is being verified. You'll get a WhatsApp message once it's confirmed.</div>`;
      } else if (b.status !== 'pending_payment' && b.status !== 'held') {
        content = `${head}<div class="note warn">This booking is ${esc(b.status.replace('_', ' '))}. Please return to WhatsApp.</div>`;
      } else if (!link) {
        content = `${head}<div class="note warn">Online UPI payment isn't set up yet. The turf will share payment details on WhatsApp.</div>`;
      } else {
        const ownQr = getSetting('upi_qr_file') && mediaPath(getSetting('upi_qr_file'));
        const qr = ownQr ? `/qr/${esc(slug)}/${esc(getSetting('upi_qr_file'))}` : await QRCode.toDataURL(link, { margin: 1, width: 240, color: { dark: '#0B1B3F' } });
        content = `${head}
          <div class="amount">${esc(rupees(due))}</div>
          <p class="muted small">Advance payment</p>
          <a class="btn" href="${esc(link)}">Pay with any UPI app</a>
          <div class="qr"><img src="${qr}" alt="UPI QR code" width="240" height="240"></div>
          <p class="small">UPI ID <b>${esc(getSetting('upi_id'))}</b><br>Add note <b>${esc(b.code)}</b></p>
          <div class="note">After paying, go back to WhatsApp and send the <b>UPI reference number</b> or a <b>screenshot</b>.</div>`;
      }
      res.send(page(`Pay · ${b.code}`, turfName(), content));
    });
  });

  /** Owner-uploaded UPI QR image (sent to customers as a WhatsApp image). */
  router.get('/qr/:slug/:file', (req, res) => {
    const tenant = tenantBySlug(String(req.params.slug ?? ''));
    if (!tenant) {
      res.sendStatus(404);
      return;
    }
    runWithTenant(tenant.id, () => {
      const file = String(req.params.file ?? '');
      const p = file === getSetting('upi_qr_file') ? mediaPath(file) : null;
      if (!p) {
        res.sendStatus(404);
        return;
      }
      res.setHeader('Content-Type', MIME[p.split('.').pop()!] ?? 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      fs.createReadStream(p).pipe(res);
    });
  });

  /** Optional gateway: Razorpay payment_link.paid confirms the booking automatically (idempotent by payment id). */
  router.post('/webhooks/razorpay', async (req: Request, res: Response) => {
    if (!req.rawBody || !verifyRazorpaySignature(req.rawBody, req.header('x-razorpay-signature'))) {
      res.sendStatus(401);
      return;
    }
    res.sendStatus(200);
    try {
      const event = req.body as {
        event: string;
        payload?: {
          payment_link?: { entity?: { notes?: { booking_code?: string; tenant_id?: string } } };
          payment?: { entity?: { id: string; amount: number; method?: string; acquirer_data?: { upi_transaction_id?: string; rrn?: string } } };
        };
      };
      if (event.event !== 'payment_link.paid') return;
      const notes = event.payload?.payment_link?.entity?.notes;
      const payment = event.payload?.payment?.entity;
      const tenantId = Number(notes?.tenant_id);
      if (!notes?.booking_code || !payment || !Number.isInteger(tenantId) || tenantId <= 0) return;
      await runWithTenant(tenantId, async () => {
        const b = getBookingByCode(notes.booking_code!);
        if (!b) return;
        const result = recordPayment(b.id, {
          amount: Math.round(payment.amount / 100),
          method: `razorpay${payment.method ? `:${payment.method}` : ''}`,
          reference: payment.acquirer_data?.upi_transaction_id ?? payment.acquirer_data?.rrn ?? payment.id,
          providerId: payment.id,
          actor: 'system',
          actorId: null,
        });
        await effects.onPaymentVerified(result);
      });
    } catch (err) {
      console.error('[razorpay] webhook handling failed', err);
    }
  });

  return router;
}

function page(title: string, brand: string, content: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="theme-color" content="#0B1B3F"><title>${esc(title)} · ${esc(brand)}</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;
font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#F4F6FA;color:#0B1B3F;-webkit-font-smoothing:antialiased}
.card{width:100%;max-width:400px;background:#fff;border:1px solid #E4E8F0;border-radius:20px;padding:28px 24px;text-align:center}
.brand{font-size:13px;font-weight:600;color:#1F6FEB;letter-spacing:.02em;margin:0 0 4px}h1{font-size:20px;margin:0 0 6px;letter-spacing:-.01em}
.muted{color:#5B6B86;line-height:1.5;margin:8px 0}.small{font-size:13px}.amount{font-size:40px;font-weight:700;letter-spacing:-.02em;margin:18px 0 0}
.btn{display:block;background:#1F6FEB;color:#fff;text-decoration:none;font-weight:600;padding:15px;border-radius:12px;margin:18px 0 16px;font-size:16px}
.qr{display:inline-block;padding:10px;border:1px solid #E4E8F0;border-radius:14px}.qr img{display:block;border-radius:6px}
.note{background:#F4F6FA;border-radius:12px;padding:14px;font-size:14px;line-height:1.5;margin-top:16px;text-align:left}
.ok{background:#E7F7EF;color:#05603A}.warn{background:#FEF4E6;color:#8A4B08}
.foot{margin-top:18px;font-size:12px;color:#8A97AD}
</style></head><body><main class="card"><p class="brand">${esc(brand)}</p><h1>${esc(title.split(' · ')[0] === 'Pay' ? 'Complete your payment' : title)}</h1>
${content}<p class="foot">Powered by Cloudex</p></main></body></html>`;
}
