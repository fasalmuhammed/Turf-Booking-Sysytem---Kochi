import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config/index.js';
import { all, get, run } from '../database/index.js';
import { bearerToken } from '../middleware/auth.js';
import { ownerFromToken } from '../services/auth.service.js';
import { saveMedia } from '../services/payment/payments.js';
import { listTenants } from '../services/tenants.js';
import { handleInbound } from '../services/whatsapp/bot/engine.js';
import { resetSession } from '../services/whatsapp/bot/session.js';
import { getTransport, isMock, MockTransport } from '../services/whatsapp/client.js';
import type { OutboundMessage } from '../services/whatsapp/types.js';
import { runWithTenant, tid } from '../tenant.js';
import { normalizePhone } from '../utils/misc.js';
import { body, dataUrl, InputError, str } from '../utils/validate.js';

let seq = 0;

/**
 * WhatsApp simulator: chat with the bot as a customer, through the exact same
 * pipeline the Cloud API webhook uses. Only exists when WHATSAPP_MODE=simulator.
 * In development it needs no login and talks to the first business (or
 * ?tenant=<slug>); in production it requires the owner's token.
 */
export function simulatorTenant(req: Request, res: Response, next: NextFunction) {
  if (!isMock()) {
    res.status(404).json({ error: 'The simulator is only available when WHATSAPP_MODE=simulator.', code: 'not_found' });
    return;
  }
  const owner = ownerFromToken(bearerToken(req));
  let tenantId = owner?.tenantId;
  if (!tenantId && !config.isProduction) {
    const slug = String(req.query.tenant ?? '');
    const tenants = listTenants();
    tenantId = (slug ? tenants.find((t) => t.slug === slug) : tenants[0])?.id;
  }
  if (!tenantId) {
    res.status(401).json({ error: 'Please sign in.', code: 'unauthorized' });
    return;
  }
  runWithTenant(tenantId, () => next());
}

const phoneOf = (v: unknown) => {
  const p = normalizePhone(String(v ?? ''));
  if (!p) throw new InputError('Enter a valid 10-digit mobile number.');
  return p;
};

const mock = () => getTransport() as MockTransport;

function inbound(phone: string, name: string, text: string, replyId = '') {
  return handleInbound({
    from: phone,
    id: `sim.${Date.now()}.${++seq}`,
    profileName: name,
    timestamp: Date.now(),
    kind: replyId ? 'reply' : 'text',
    text,
    replyId,
    rawType: replyId ? 'interactive' : 'text',
  });
}

export function info(_req: Request, res: Response) {
  const t = get<{ name: string; slug: string }>('SELECT name, slug FROM tenants WHERE id = ?', tid())!;
  res.json({ business: t.name, slug: t.slug, mode: 'simulator' });
}

export function messages(req: Request, res: Response) {
  const phone = phoneOf(req.query.phone);
  const incoming = all<{ body: string; type: string; created_at: number }>(
    "SELECT body, type, created_at FROM messages WHERE tenant_id = ? AND phone = ? AND direction = 'in' ORDER BY id DESC LIMIT 200",
    tid(),
    phone,
  ).map((m) => ({ dir: 'in' as const, at: m.created_at, text: m.body.replace(/ \{[^}]*\}$/, ''), media: m.type === 'image' || m.type === 'document' }));
  const outgoing = mock()
    .messagesFor(phone)
    .map((m) => ({ dir: 'out' as const, at: m.at, msg: m.msg as OutboundMessage }));
  res.json({ phone, messages: [...incoming, ...outgoing].sort((a, b) => a.at - b.at).slice(-200) });
}

export async function send(req: Request, res: Response) {
  const b = body(req.body);
  const replyId = str(b, 'replyId', { max: 256 });
  const text = str(b, 'text', { max: 1000 });
  if (!text && !replyId) throw new InputError('Type a message.');
  await inbound(phoneOf(b.phone), str(b, 'name', { max: 60 }), text, replyId);
  res.json({ ok: true });
}

/** Sends an image as the customer (e.g. a payment screenshot). */
export async function media(req: Request, res: Response) {
  const b = body(req.body);
  const { data, mime } = dataUrl(b.image);
  const file = saveMedia(data, mime);
  await handleInbound({
    from: phoneOf(b.phone),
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
}

/**
 * "Simulate payment": the customer sends a made-up 12-digit UPI reference, as
 * if they had paid. No money moves. The payment is flagged `simulated` so the
 * owner app labels it "Demo payment · not real" before the owner verifies it.
 */
export async function simulatePayment(req: Request, res: Response) {
  const b = body(req.body);
  const phone = phoneOf(b.phone);
  const ref = `99${crypto.randomInt(0, 1e10).toString().padStart(10, '0')}`;
  await inbound(phone, str(b, 'name', { max: 60 }), ref);
  const marked = run("UPDATE payments SET simulated = 1 WHERE tenant_id = ? AND reference = ? AND status = 'pending'", tid(), ref).changes;
  res.json({ ok: true, reference: ref, recorded: marked > 0 });
}

export function reset(req: Request, res: Response) {
  const phone = phoneOf(body(req.body).phone);
  mock().clear(phone);
  run('DELETE FROM messages WHERE tenant_id = ? AND phone = ?', tid(), phone);
  resetSession(phone);
  res.json({ ok: true });
}
