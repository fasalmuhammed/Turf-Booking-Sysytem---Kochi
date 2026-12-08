import type { Request, Response } from 'express';
import { bearerToken } from '../middleware/auth.js';
import { logActivity } from '../services/activity.js';
import { attemptLogin, changePassword, ownerFromToken, revokeSession } from '../services/auth.service.js';
import { unreadCount } from '../services/notifications/notifications.js';
import { getAllSettings, ops } from '../services/settings.js';
import { groundJson, listGrounds } from '../services/grounds.js';
import { getTenant } from '../services/tenants.js';
import { isMock } from '../services/whatsapp/client.js';
import { runWithTenant } from '../tenant.js';
import { body, InputError, str } from '../utils/validate.js';
import { ownerId } from './helpers.js';

function profile(owner: { id: number; username: string; name: string }) {
  const t = getTenant()!;
  const s = getAllSettings();
  return {
    owner: { id: owner.id, username: owner.username, name: owner.name },
    tenant: { id: t.id, name: s.turf_name || t.name, slug: t.slug },
    whatsappMode: isMock() ? 'simulator' : 'cloud',
    unread: unreadCount(),
    ops: ops(),
    grounds: listGrounds().map(groundJson),
  };
}

export function login(req: Request, res: Response) {
  const b = body(req.body);
  const result = attemptLogin(str(b, 'username', { max: 64 }), String(b.password ?? '').slice(0, 200), req.ip ?? 'unknown');
  if (!result.ok) {
    res.status(401).json({ error: result.error, code: 'bad_credentials' });
    return;
  }
  const owner = ownerFromToken(result.token)!;
  res.json({ token: result.token, expiresAt: result.expiresAt, ...runWithTenant(owner.tenantId, () => profile(owner)) });
}

export function logout(req: Request, res: Response) {
  const owner = ownerFromToken(bearerToken(req));
  if (owner) revokeSession(owner.sid);
  res.json({ ok: true });
}

export function me(req: Request, res: Response) {
  res.json(profile(req.owner!));
}

export function updatePassword(req: Request, res: Response) {
  const b = body(req.body);
  const problem = changePassword(ownerId(req), String(b.current ?? ''), String(b.next ?? ''), req.owner!.sid);
  if (problem) throw new InputError(problem);
  logActivity(null, 'owner', ownerId(req), 'password_changed');
  res.json({ ok: true });
}
