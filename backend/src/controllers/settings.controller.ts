import fs from 'node:fs';
import type { Request, Response } from 'express';
import { config } from '../config/index.js';
import { run } from '../database/index.js';
import { logActivity } from '../services/activity.js';
import { emitChange } from '../services/notifications/events.js';
import { mediaPath, MIME, saveMedia } from '../services/payment/payments.js';
import { validateSettings } from '../services/settings-schema.js';
import { getAllSettings, setSettings } from '../services/settings.js';
import { getTenant } from '../services/tenants.js';
import { isMock } from '../services/whatsapp/client.js';
import { tid } from '../tenant.js';
import { body, dataUrl, InputError } from '../utils/validate.js';
import { ownerId } from './helpers.js';

export function get(_req: Request, res: Response) {
  const t = getTenant()!;
  res.json({
    settings: getAllSettings(),
    whatsapp: {
      mode: isMock() ? 'simulator' : 'cloud',
      phoneNumberId: t.wa_phone_number_id ?? '',
      connected: Boolean(t.wa_phone_number_id || config.whatsapp.phoneNumberId),
    },
  });
}

export function update(req: Request, res: Response) {
  const values = validateSettings(body(req.body), getAllSettings());
  setSettings(values);
  if (values.turf_name) run('UPDATE tenants SET name = ? WHERE id = ?', values.turf_name, tid());
  logActivity(null, 'owner', ownerId(req), 'settings_changed', Object.keys(values).join(', '));
  emitChange(tid(), { kind: 'settings' });
  res.json({ settings: getAllSettings() });
}

export function uploadQr(req: Request, res: Response) {
  const { data, mime } = dataUrl(body(req.body).image);
  if (mime === 'application/pdf') throw new InputError('Please upload an image of your QR code.');
  setSettings({ upi_qr_file: saveMedia(data, mime, 'qr') });
  logActivity(null, 'owner', ownerId(req), 'settings_changed', 'upi_qr');
  res.json({ settings: getAllSettings() });
}

export function removeQr(req: Request, res: Response) {
  setSettings({ upi_qr_file: '' });
  logActivity(null, 'owner', ownerId(req), 'settings_changed', 'upi_qr removed');
  res.json({ settings: getAllSettings() });
}

export function getQr(_req: Request, res: Response) {
  const file = mediaPath(getAllSettings().upi_qr_file);
  if (!file) {
    res.status(404).json({ error: 'No QR code uploaded.', code: 'not_found' });
    return;
  }
  res.setHeader('Content-Type', MIME[file.split('.').pop()!] ?? 'image/png');
  fs.createReadStream(file).pipe(res);
}
