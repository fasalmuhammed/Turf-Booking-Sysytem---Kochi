import express, { type Request, type Response } from 'express';
import QRCode from 'qrcode';
import { html } from '../admin/html.js';
import { afterPayment } from '../bot/notify.js';
import { getBookingByCode, recordPayment } from '../services/bookings.js';
import { amountDue, upiLink, verifyPaymentToken, verifyRazorpaySignature } from '../services/payments.js';
import { getSetting } from '../services/settings.js';
import { rupees } from '../utils/misc.js';
import { formatDateLong, formatRange } from '../utils/time.js';

export function publicRouter() {
  const router = express.Router();

  router.get('/healthz', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  /** Customer-facing UPI payment page (QR code + "open UPI app" button). Linked from WhatsApp. */
  router.get('/pay/:code', async (req: Request, res: Response) => {
    const code = String(req.params.code ?? '').toUpperCase();
    const token = String(req.query.t ?? '');
    const b = /^TB[0-9A-Z]{6}$/.test(code) && verifyPaymentToken(code, token) ? getBookingByCode(code) : undefined;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (!b) {
      res.status(404).send(payPage('Link not valid', html`<p>This payment link is invalid or has expired.</p>`));
      return;
    }
    const due = amountDue(b);
    const link = upiLink(b, due);
    let body;
    if (b.status === 'confirmed' && due === 0) {
      body = html`<div class="ok">✅ This booking is confirmed and fully paid.</div>`;
    } else if (b.status !== 'pending_payment' && b.status !== 'confirmed') {
      body = html`<div class="warn">This booking is ${b.status.replace('_', ' ')}. Please return to WhatsApp for help.</div>`;
    } else if (!link) {
      body = html`<div class="warn">Online UPI payment isn't set up yet. Our team will share payment details on WhatsApp.</div>`;
    } else {
      const qr = await QRCode.toDataURL(link, { margin: 1, width: 260 });
      body = html`
        <div class="amount">${rupees(due)}</div>
        <p class="muted">${b.payment_option === 'advance' && b.status === 'pending_payment' ? 'Advance payment' : 'Amount due'} for booking <b>${b.code}</b></p>
        <a class="btn" href="${link}">Pay with UPI app</a>
        <p class="muted small">On a computer? Scan this QR with any UPI app:</p>
        <div class="qr-box"><img class="qr" src="${qr}" alt="UPI QR code" width="260" height="260"></div>
        <p class="small">UPI ID: <b>${getSetting('upi_vpa')}</b><br>Note: <b>${b.code}</b></p>
        <div class="steps">After paying, go back to WhatsApp, tap <b>“I’ve paid”</b> and send the UPI reference number (UTR).</div>`;
    }
    res.send(
      payPage(
        `Pay for ${b.code}`,
        html`
          <h2>${b.turf_name}</h2>
          <p class="muted">${b.location_name}<br>${formatDateLong(b.date)} · ${formatRange(b.start_minute, b.end_minute)}</p>
          ${body}`,
      ),
    );
  });

  /** Razorpay → payment_link.paid confirms the booking automatically. */
  router.post('/webhooks/razorpay', async (req: Request, res: Response) => {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!rawBody || !verifyRazorpaySignature(rawBody, req.header('x-razorpay-signature'))) {
      res.sendStatus(401);
      return;
    }
    res.sendStatus(200);
    try {
      const event = req.body as {
        event: string;
        payload?: {
          payment_link?: { entity?: { notes?: { booking_code?: string } } };
          payment?: { entity?: { id: string; amount: number; method?: string; vpa?: string; acquirer_data?: { upi_transaction_id?: string; rrn?: string } } };
        };
      };
      if (event.event !== 'payment_link.paid') return;
      const code = event.payload?.payment_link?.entity?.notes?.booking_code;
      const payment = event.payload?.payment?.entity;
      if (!code || !payment) return;
      const b = getBookingByCode(code);
      if (!b) {
        console.warn('[razorpay] paid link for unknown booking', code);
        return;
      }
      const amount = Math.round(payment.amount / 100);
      const result = recordPayment(b.id, {
        amount,
        method: `razorpay${payment.method ? ':' + payment.method : ''}`,
        reference: payment.acquirer_data?.upi_transaction_id ?? payment.acquirer_data?.rrn ?? payment.id,
        providerId: payment.id,
      });
      await afterPayment(result, amount);
    } catch (err) {
      console.error('[razorpay] webhook handling failed', err);
    }
  });

  return router;
}

function payPage(title: string, content: unknown) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${title} · ${getSetting('business_name')}</title>
        <style>
          *, *::before, *::after { box-sizing: border-box; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            background: radial-gradient(circle at 50% 0%, #ecfdf5 0%, #f8fafc 60%, #f1f5f9 100%);
            margin: 0;
            padding: 24px 16px 48px;
            color: #0f172a;
            min-height: 100vh;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            -webkit-font-smoothing: antialiased;
          }
          .card {
            width: 100%;
            max-width: 440px;
            margin: 0 auto;
            background: #ffffff;
            border-radius: 20px;
            padding: 32px 28px;
            text-align: center;
            box-shadow: 0 20px 35px -8px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(226, 232, 240, 0.8);
            animation: payCardIn 0.35s cubic-bezier(0.16, 1, 0.3, 1);
            transition: transform 0.25s ease, box-shadow 0.25s ease;
          }
          @keyframes payCardIn {
            from { opacity: 0; transform: translateY(14px) scale(0.98); }
            to { opacity: 1; transform: translateY(0) scale(1); }
          }
          .brand {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 4px 14px;
            border-radius: 9999px;
            background: #ecfdf5;
            color: #047857;
            font-weight: 700;
            font-size: 13px;
            letter-spacing: 0.02em;
            text-transform: uppercase;
            border: 1px solid #a7f3d0;
            margin-bottom: 8px;
          }
          h2 {
            margin: 12px 0 4px;
            font-size: 20px;
            font-weight: 750;
            color: #0f172a;
            letter-spacing: -0.015em;
          }
          .muted { color: #64748b; line-height: 1.45; }
          .small { font-size: 13px; }
          .amount {
            font-size: 44px;
            font-weight: 850;
            color: #0f172a;
            margin: 16px 0 2px;
            letter-spacing: -0.03em;
            line-height: 1;
          }
          .btn {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            background: #059669;
            color: #ffffff;
            text-decoration: none;
            padding: 14px 20px;
            border-radius: 12px;
            font-weight: 600;
            margin: 20px 0 16px;
            font-size: 16px;
            box-shadow: 0 4px 14px rgba(5, 150, 105, 0.3);
            transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
          }
          .btn:hover {
            background: #10b981;
            transform: translateY(-2px);
            box-shadow: 0 6px 20px rgba(16, 185, 129, 0.4);
            color: #ffffff;
          }
          .btn:active {
            transform: translateY(0) scale(0.98);
          }
          .qr-box {
            margin: 16px auto;
            display: inline-block;
            padding: 10px;
            background: #ffffff;
            border-radius: 16px;
            border: 1px solid #e2e8f0;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.04);
            transition: transform 0.2s ease;
          }
          .qr-box:hover {
            transform: scale(1.02);
          }
          .qr {
            display: block;
            border-radius: 8px;
          }
          .steps {
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 12px;
            padding: 14px 16px;
            font-size: 13.5px;
            color: #334155;
            margin-top: 16px;
            line-height: 1.45;
            text-align: left;
          }
          .ok {
            background: #ecfdf5;
            color: #065f46;
            border: 1px solid #a7f3d0;
            padding: 16px;
            border-radius: 12px;
            margin-top: 18px;
            font-weight: 500;
          }
          .warn {
            background: #fffbeb;
            color: #92400e;
            border: 1px solid #fde68a;
            padding: 16px;
            border-radius: 12px;
            margin-top: 18px;
            font-weight: 500;
          }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="brand">⚽ ${getSetting('business_name')}</div>
          ${content}
        </div>
      </body>
    </html>`.value.replace(/^\s+/gm, '');
}
