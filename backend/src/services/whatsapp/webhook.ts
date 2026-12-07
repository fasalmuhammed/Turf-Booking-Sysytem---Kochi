import crypto from 'node:crypto';
import { config } from '../../config/index.js';
import { safeEqual } from '../../utils/misc.js';
import type { InboundMessage } from './types.js';

interface CloudMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  interactive?: {
    type: 'button_reply' | 'list_reply';
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string; description?: string };
  };
  button?: { payload: string; text: string };
  image?: { id: string; caption?: string; mime_type?: string };
  document?: { id: string; filename?: string; caption?: string; mime_type?: string };
}

export interface ParsedInbound {
  phoneNumberId: string;
  message: InboundMessage;
}

/** Extracts customer messages (with the receiving business number) from a Cloud API webhook payload. */
export function parseWebhook(body: unknown): ParsedInbound[] {
  const out: ParsedInbound[] = [];
  const entries = (body as { entry?: unknown[] })?.entry ?? [];
  for (const entry of entries as { changes?: { value?: Record<string, unknown> }[] }[]) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const phoneNumberId = String((value.metadata as { phone_number_id?: string } | undefined)?.phone_number_id ?? '');
      const contacts = (value.contacts as { wa_id: string; profile?: { name?: string } }[] | undefined) ?? [];
      const names = new Map(contacts.map((c) => [c.wa_id, c.profile?.name ?? '']));
      for (const m of (value.messages as CloudMessage[] | undefined) ?? []) {
        if (!m?.from || !m.id) continue;
        const base = {
          from: String(m.from).replace(/\D/g, ''),
          id: String(m.id),
          profileName: names.get(m.from) ?? '',
          timestamp: Number(m.timestamp) * 1000 || Date.now(),
          rawType: m.type,
        };
        let message: InboundMessage;
        if (m.type === 'text' && m.text) {
          message = { ...base, kind: 'text', text: String(m.text.body ?? ''), replyId: '' };
        } else if (m.type === 'interactive' && m.interactive) {
          const r = m.interactive.button_reply ?? m.interactive.list_reply;
          message = { ...base, kind: 'reply', text: r?.title ?? '', replyId: r?.id ?? '' };
        } else if (m.type === 'button' && m.button) {
          message = { ...base, kind: 'reply', text: m.button.text, replyId: m.button.payload };
        } else if ((m.type === 'image' && m.image) || (m.type === 'document' && m.document)) {
          const media = m.image ?? m.document!;
          message = { ...base, kind: 'media', text: media.caption ?? '', replyId: '', mediaId: media.id, mimeType: media.mime_type };
        } else {
          message = { ...base, kind: 'other', text: '', replyId: '' };
        }
        out.push({ phoneNumberId, message });
      }
    }
  }
  return out;
}

export function verifySignature(rawBody: Buffer | undefined, header: string | undefined): boolean {
  // Without an app secret, unsigned posts are only accepted in local simulator development.
  if (!config.whatsapp.appSecret) return !config.isProduction && config.whatsapp.mode !== 'cloud';
  if (!rawBody || !header?.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', config.whatsapp.appSecret).update(rawBody).digest('hex');
  return safeEqual(expected, header);
}
