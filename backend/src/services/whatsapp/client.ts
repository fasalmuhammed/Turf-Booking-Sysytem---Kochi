import { config } from '../../config/index.js';
import { all, run } from '../../database/index.js';
import { waCredentials } from '../tenants.js';
import { tid } from '../../tenant.js';
import { truncate } from '../../utils/misc.js';
import { LIMITS, renderPlain, type OutboundMessage } from './types.js';

export interface WhatsAppTransport {
  send(to: string, msg: OutboundMessage): Promise<string | null>;
  markRead?(messageId: string): Promise<void>;
  downloadMedia?(mediaId: string): Promise<{ data: Buffer; mime: string } | null>;
}

/** Converts our message shape into a Cloud API payload, enforcing Meta's length limits. */
export function toCloudPayload(to: string, m: OutboundMessage): Record<string, unknown> {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to };
  const header = (h?: string) => (h ? { header: { type: 'text', text: truncate(h, LIMITS.header) } } : {});
  const footer = (f?: string) => (f ? { footer: { text: truncate(f, LIMITS.footer) } } : {});
  switch (m.kind) {
    case 'text':
      return { ...base, type: 'text', text: { body: truncate(m.text, LIMITS.text), preview_url: true } };
    case 'image':
      return { ...base, type: 'image', image: { link: m.url, ...(m.caption ? { caption: truncate(m.caption, LIMITS.caption) } : {}) } };
    case 'buttons':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'button',
          ...header(m.header),
          body: { text: truncate(m.body, LIMITS.body) },
          ...footer(m.footer),
          action: {
            buttons: m.buttons.slice(0, LIMITS.maxButtons).map((b) => ({
              type: 'reply',
              reply: { id: b.id.slice(0, LIMITS.replyId), title: truncate(b.title, LIMITS.buttonTitle) },
            })),
          },
        },
      };
    case 'list': {
      let budget = LIMITS.maxRows;
      const sections = m.sections
        .map((s) => {
          const rows = s.rows.slice(0, Math.max(0, budget));
          budget -= rows.length;
          return {
            ...(s.title ? { title: truncate(s.title, LIMITS.sectionTitle) } : {}),
            rows: rows.map((r) => ({
              id: r.id.slice(0, LIMITS.replyId),
              title: truncate(r.title, LIMITS.rowTitle),
              ...(r.description ? { description: truncate(r.description, LIMITS.rowDescription) } : {}),
            })),
          };
        })
        .filter((s) => s.rows.length > 0);
      if (sections.length > 1) sections.forEach((s, i) => ((s as { title?: string }).title ??= `Options ${i + 1}`));
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'list',
          ...header(m.header),
          body: { text: truncate(m.body, LIMITS.body) },
          ...footer(m.footer),
          action: { button: truncate(m.button, LIMITS.listButton), sections },
        },
      };
    }
    case 'cta':
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'cta_url',
          ...header(m.header),
          body: { text: truncate(m.body, LIMITS.body) },
          ...footer(m.footer),
          action: { name: 'cta_url', parameters: { display_text: truncate(m.displayText, LIMITS.buttonTitle), url: m.url } },
        },
      };
    case 'template':
      return {
        ...base,
        type: 'template',
        template: {
          name: m.name,
          language: { code: m.lang },
          components: m.params.length ? [{ type: 'body', parameters: m.params.map((text) => ({ type: 'text', text })) }] : [],
        },
      };
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Plain-language fix for the Cloud API errors we actually run into; '' for anything else. */
export function metaErrorHint(status: number, code?: number): string {
  if (status === 401 || code === 190)
    return 'the WhatsApp access token is expired or invalid: paste a new one into backend/.env (WHATSAPP_TOKEN) and restart. Temporary tokens from API Setup expire within a day; use a System User token for a permanent one. Check with: npm run whatsapp:check -- <client>';
  if (code === 131030)
    return 'this number is not on the test number’s recipient list: add it in Meta → WhatsApp → API Setup → "To" (test numbers can only message listed recipients)';
  if (code === 131047)
    return 'more than 24 hours since the customer last wrote: only an approved template can be sent now';
  return '';
}

/** Official Meta WhatsApp Cloud API. Credentials are per tenant (falling back to .env). */
export class CloudApiTransport implements WhatsAppTransport {
  private async call(path: string, init: RequestInit, attempt = 1): Promise<Response> {
    const { token } = waCredentials();
    try {
      const res = await fetch(`https://graph.facebook.com/${config.whatsapp.apiVersion}/${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        signal: AbortSignal.timeout(15_000),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await sleep(400 * attempt * attempt);
        return this.call(path, init, attempt + 1);
      }
      return res;
    } catch (err) {
      // network failure / timeout: retry with backoff, then let the outbox retry later
      if (attempt < 3) {
        await sleep(400 * attempt * attempt);
        return this.call(path, init, attempt + 1);
      }
      throw err;
    }
  }

  async send(to: string, msg: OutboundMessage): Promise<string | null> {
    const { phoneNumberId } = waCredentials();
    const res = await this.call(`${phoneNumberId}/messages`, { method: 'POST', body: JSON.stringify(toCloudPayload(to, msg)) });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { code?: number } };
    if (!res.ok) {
      const hint = metaErrorHint(res.status, json.error?.code);
      throw new Error(`WhatsApp API ${res.status}: ${JSON.stringify(json.error ?? json)}${hint ? `\n   → ${hint}` : ''}`);
    }
    return json.messages?.[0]?.id ?? null;
  }

  async markRead(messageId: string) {
    const { phoneNumberId } = waCredentials();
    await this.call(`${phoneNumberId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: messageId }),
    }).catch(() => undefined);
  }

  /** Downloads an inbound image/document (payment screenshot) so the owner can view it later. */
  async downloadMedia(mediaId: string) {
    const meta = await this.call(encodeURIComponent(mediaId), { method: 'GET' });
    if (!meta.ok) return null;
    const { url, mime_type } = (await meta.json()) as { url: string; mime_type: string };
    const { token } = waCredentials();
    const file = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    if (!file.ok) return null;
    return { data: Buffer.from(await file.arrayBuffer()), mime: mime_type.split(';')[0]!.trim() };
  }
}

/** In-memory transport for development, tests and the WhatsApp simulator. */
export class MockTransport implements WhatsAppTransport {
  outbox = new Map<string, { id: string; at: number; msg: OutboundMessage }[]>();
  /** set to make the next N sends fail (tests network failures) */
  failNext = 0;
  private seq = 0;

  key(to: string) {
    return `${tid()}:${to}`;
  }

  async send(to: string, msg: OutboundMessage) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('mock network failure');
    }
    const id = `mock.${Date.now()}.${++this.seq}`;
    const k = this.key(to);
    const list = this.outbox.get(k) ?? [];
    list.push({ id, at: Date.now(), msg });
    if (list.length > 300) list.splice(0, list.length - 300);
    this.outbox.set(k, list);
    if (!config.isProduction && !config.isTest) console.log(`\n📤 [t${tid()}] → ${to}\n${renderPlain(msg).replace(/^/gm, '   ')}`);
    return id;
  }

  messagesFor(to: string) {
    return this.outbox.get(this.key(to)) ?? [];
  }

  clear(to?: string) {
    if (to) this.outbox.delete(this.key(to));
    else this.outbox.clear();
  }
}

let transport: WhatsAppTransport = config.whatsapp.mode === 'cloud' ? new CloudApiTransport() : new MockTransport();

export const getTransport = () => transport;
export const setTransport = (t: WhatsAppTransport) => {
  transport = t;
};
export const isMock = () => transport instanceof MockTransport;

/**
 * Sends a message and records it in the conversation log. Never throws:
 * failures are kept with their payload and retried by the scheduler.
 */
export async function sendMessage(to: string, msg: OutboundMessage): Promise<boolean> {
  let waId: string | null = null;
  let ok = true;
  try {
    waId = await transport.send(to, msg);
  } catch (err) {
    ok = false;
    console.error(`[whatsapp] send to ${to} failed:`, (err as Error).message);
  }
  try {
    run(
      `INSERT INTO messages (tenant_id, phone, direction, wa_message_id, type, body, status, payload, created_at)
       VALUES (?, ?, 'out', ?, ?, ?, ?, ?, ?)`,
      tid(),
      to,
      waId,
      msg.kind,
      renderPlain(msg),
      ok ? 'sent' : 'failed',
      ok ? null : JSON.stringify(msg),
      Date.now(),
    );
  } catch (err) {
    console.error('[whatsapp] failed to log message', err);
  }
  return ok;
}

/** Retries failed sends of the current tenant (up to 4 attempts within an hour). */
export async function retryFailedSends(nowMs = Date.now()): Promise<number> {
  const rows = all<{ id: number; phone: string; payload: string; attempts: number }>(
    "SELECT id, phone, payload, attempts FROM messages WHERE tenant_id = ? AND status = 'failed' AND payload IS NOT NULL AND attempts < 4 AND created_at > ? ORDER BY id LIMIT 20",
    tid(),
    nowMs - 3_600_000,
  );
  let sent = 0;
  for (const r of rows) {
    try {
      const waId = await transport.send(r.phone, JSON.parse(r.payload) as OutboundMessage);
      run("UPDATE messages SET status = 'sent', wa_message_id = ?, payload = NULL, attempts = attempts + 1 WHERE id = ?", waId, r.id);
      sent++;
    } catch {
      run('UPDATE messages SET attempts = attempts + 1 WHERE id = ?', r.id);
    }
  }
  return sent;
}
