import express, { type Request, type Response } from 'express';
import { config } from '../config/index.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { tenantForPhoneNumberId } from '../services/tenants.js';
import { parseWebhook, verifySignature } from '../services/whatsapp/webhook.js';
import type { InboundMessage } from '../services/whatsapp/types.js';
import { runWithTenant } from '../tenant.js';
import { safeEqual } from '../utils/misc.js';

/**
 * Meta WhatsApp Cloud API webhook, mounted at /webhook/whatsapp.
 * Callback URL in Meta: https://<your-ngrok-or-server>/webhook/whatsapp
 */
export function whatsappWebhookRouter(onMessage: (m: InboundMessage) => Promise<void>) {
  const router = express.Router();
  router.use(rateLimit({ windowMs: 60_000, max: 600, key: () => 'wa-webhook' }));

  // Meta's one-time verification handshake (hub.mode / hub.verify_token / hub.challenge)
  router.get('/', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && typeof token === 'string' && safeEqual(token, config.whatsapp.verifyToken)) {
      console.log('[webhook] verified by Meta');
      res.status(200).type('text/plain').send(String(challenge ?? ''));
    } else {
      console.warn('[webhook] verification failed: verify token does not match WHATSAPP_VERIFY_TOKEN');
      res.sendStatus(403);
    }
  });

  router.post('/', (req: Request, res: Response) => {
    if (!verifySignature(req.rawBody, req.header('x-hub-signature-256'))) {
      console.warn('[webhook] rejected request with invalid signature (check META_APP_SECRET)');
      res.sendStatus(401);
      return;
    }
    // Acknowledge immediately: Meta retries slow responses (duplicates are dropped by message id).
    res.sendStatus(200);
    for (const { phoneNumberId, message } of parseWebhook(req.body)) {
      const tenant = tenantForPhoneNumberId(phoneNumberId);
      if (!tenant) {
        console.warn(`[webhook] no business is linked to phone_number_id ${phoneNumberId}; message ignored`);
        continue;
      }
      if (!config.isTest) console.log(`[webhook] ${message.rawType} from …${message.from.slice(-4)} → ${tenant.name}`);
      runWithTenant(tenant.id, () => onMessage(message)).catch((err) => console.error('[webhook] handler error', err));
    }
  });

  return router;
}
