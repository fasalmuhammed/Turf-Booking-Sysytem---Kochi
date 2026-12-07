import type { Request, Response } from 'express';
import { isExpoPushToken, listNotifications, markAllRead, removePushToken, savePushToken, unreadCount } from '../services/notifications/notifications.js';
import { body, InputError, str } from '../utils/validate.js';
import { ownerId } from './helpers.js';

export function list(_req: Request, res: Response) {
  res.json({ notifications: listNotifications(50), unread: unreadCount() });
}

export function readAll(_req: Request, res: Response) {
  markAllRead();
  res.json({ ok: true });
}

/** Registers this device's Expo push token (from expo-notifications getExpoPushTokenAsync). */
export function registerPushToken(req: Request, res: Response) {
  const b = body(req.body);
  const token = str(b, 'token', { max: 200, required: true });
  if (!isExpoPushToken(token)) throw new InputError('Invalid Expo push token.');
  savePushToken(ownerId(req), token, str(b, 'platform', { max: 20 }));
  res.json({ ok: true });
}

export function unregisterPushToken(req: Request, res: Response) {
  removePushToken(str(body(req.body), 'token', { max: 200 }));
  res.json({ ok: true });
}
