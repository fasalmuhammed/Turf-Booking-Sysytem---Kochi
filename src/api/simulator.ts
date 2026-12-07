import express from 'express';
import { handleInbound } from '../bot/engine.js';
import { resetSession } from '../bot/session.js';
import { all, run } from '../db/index.js';
import { saveMedia } from '../services/payments.js';
import { tid } from '../tenant.js';
import { normalizePhone } from '../utils/misc.js';
import { getTransport, isMock, MockTransport } from '../whatsapp/client.js';
import type { OutboundMessage } from '../whatsapp/types.js';
import { body, dataUrl, InputError, str } from './validate.js';

let seq = 0;

/**
 * Development WhatsApp simulator: chat with the bot as a customer of the
 * signed-in owner's business, through the exact same pipeline the Cloud API
 * webhook uses. Only available when WHATSAPP_MODE=mock.
 */
export function simulatorRouter() {
  const r = express.Router();
  r.use((_req, res, next) => {
    if (!isMock()) {
      res.status(404).json({ error: 'The simulator is only available when WHATSAPP_MODE=mock.' });
      return;
    }
    next();
  });

  const phoneOf = (v: unknown) => {
    const p = normalizePhone(String(v ?? ''));
    if (!p) throw new InputError('Enter a valid 10-digit mobile number.');
    return p;
  };

  r.get('/messages', (req, res) => {
    const phone = phoneOf(req.query.phone);
    const mock = getTransport() as MockTransport;
    const inbound = all<{ body: string; type: string; created_at: number }>(
      "SELECT body, type, created_at FROM messages WHERE tenant_id = ? AND phone = ? AND direction = 'in' ORDER BY id DESC LIMIT 200",
      tid(),
      phone,
    ).map((m) => ({ dir: 'in' as const, at: m.created_at, text: m.body.replace(/ \{[^}]*\}$/, ''), media: m.type === 'image' || m.type === 'document' }));
    const outbound = mock.messagesFor(phone).map((m) => ({ dir: 'out' as const, at: m.at, msg: m.msg as OutboundMessage }));
    const merged = [...inbound, ...outbound].sort((a, b) => a.at - b.at).slice(-200);
    res.json({ phone, messages: merged });
  });

  r.post('/send', async (req, res) => {
    const b = body(req.body);
    const phone = phoneOf(b.phone);
    const replyId = str(b, 'replyId', { max: 256 });
    await handleInbound({
      from: phone,
      id: `sim.${Date.now()}.${++seq}`,
      profileName: str(b, 'name', { max: 60 }),
      timestamp: Date.now(),
      kind: replyId ? 'reply' : 'text',
      text: str(b, 'text', { max: 1000 }),
      replyId,
      rawType: replyId ? 'interactive' : 'text',
    });
    res.json({ ok: true });
  });

  /** Sends an image as the customer (e.g. a payment screenshot). */
  r.post('/media', async (req, res) => {
    const b = body(req.body);
    const phone = phoneOf(b.phone);
    const { data, mime } = dataUrl(b.image);
    const file = saveMedia(data, mime);
    await handleInbound({
      from: phone,
      id: `sim.${Date.now()}.${++seq}`,
      profileName: str(b, 'name', { max: 60 }),
      timestamp: Date.now(),
      kind: 'media',
      text: str(b, 'caption', { max: 200 }),
      replyId: '',
      rawType: mime === 'application/pdf' ? 'document' : 'image',
      mediaId: `sim:${file}`,
      mediaFile: file,
      mimeType: mime,
    });
    res.json({ ok: true });
  });

  r.post('/reset', (req, res) => {
    const phone = phoneOf(body(req.body).phone);
    (getTransport() as MockTransport).clear(phone);
    run('DELETE FROM messages WHERE tenant_id = ? AND phone = ?', tid(), phone);
    resetSession(phone);
    res.json({ ok: true });
  });

  return r;
}
