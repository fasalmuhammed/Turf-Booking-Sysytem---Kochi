import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { get, run } from '../db/index.js';
import { runWithTenant } from '../tenant.js';
import { randomToken, safeEqual, sha256 } from '../utils/misc.js';

const SESSION_COOKIE = 'cx_session';
const SESSION_TTL_MS = 30 * 24 * 3_600_000; // owners stay signed in on their phone for 30 days
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export interface OwnerUser {
  id: number;
  tenantId: number;
  username: string;
  name: string;
  csrf: string;
  viaBearer: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    owner?: OwnerUser;
    rawBody?: Buffer;
  }
}

/* ------------------------------ Passwords ------------------------------ */

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, n, r, p, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return crypto.timingSafeEqual(expected, actual);
}

export function passwordProblems(pw: string): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain letters and numbers.';
  return null;
}

export function createOwner(tenantId: number, username: string, password: string, name = ''): number {
  const u = username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw new Error('Username must be 3–40 letters, numbers, dots, dashes or underscores.');
  const problem = passwordProblems(password);
  if (problem) throw new Error(problem);
  if (get('SELECT 1 FROM owners WHERE username = ?', u)) throw new Error(`Username "${u}" is already taken.`);
  return run('INSERT INTO owners (tenant_id, username, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)', tenantId, u, name.trim() || u, hashPassword(password), Date.now()).lastId;
}

export const ownerCount = () => get<{ n: number }>('SELECT COUNT(*) AS n FROM owners')!.n;

export function changePassword(ownerId: number, current: string, next: string, keepToken?: string): string | null {
  const row = get<{ password_hash: string }>('SELECT password_hash FROM owners WHERE id = ?', ownerId);
  if (!row || !verifyPassword(current, row.password_hash)) return 'Current password is incorrect.';
  const problem = passwordProblems(next);
  if (problem) return problem;
  run('UPDATE owners SET password_hash = ? WHERE id = ?', hashPassword(next), ownerId);
  // sign out every other device
  run('DELETE FROM owner_sessions WHERE owner_id = ? AND token_hash <> ?', ownerId, keepToken ? sha256(keepToken) : '');
  return null;
}

export function setPassword(ownerId: number, password: string) {
  const problem = passwordProblems(password);
  if (problem) throw new Error(problem);
  run('UPDATE owners SET password_hash = ? WHERE id = ?', hashPassword(password), ownerId);
  run('DELETE FROM owner_sessions WHERE owner_id = ?', ownerId);
}

/* ---------------------------- Login lockout ---------------------------- */

const failures = new Map<string, { count: number; first: number }>();
const LOCK_WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;

function isLockedOut(key: string, nowMs = Date.now()): boolean {
  const f = failures.get(key);
  if (!f) return false;
  if (nowMs - f.first > LOCK_WINDOW_MS) {
    failures.delete(key);
    return false;
  }
  return f.count >= MAX_FAILURES;
}

function recordFailure(key: string, nowMs = Date.now()) {
  const f = failures.get(key);
  if (!f || nowMs - f.first > LOCK_WINDOW_MS) failures.set(key, { count: 1, first: nowMs });
  else f.count++;
}

export const resetLockouts = () => failures.clear();

/* ------------------------------- Sessions ------------------------------ */

const DUMMY_HASH = hashPassword(randomToken(12));

export function attemptLogin(username: string, password: string, ip: string): { ok: true; token: string; csrf: string } | { ok: false; error: string } {
  const u = username.trim().toLowerCase();
  const keys = [`ip:${ip}`, `user:${u}`];
  if (keys.some((k) => isLockedOut(k))) return { ok: false, error: 'Too many failed attempts. Please wait 15 minutes and try again.' };
  const owner = get<{ id: number; tenant_id: number; password_hash: string }>(
    'SELECT o.id, o.tenant_id, o.password_hash FROM owners o JOIN tenants t ON t.id = o.tenant_id WHERE o.username = ? AND t.active = 1',
    u,
  );
  // always hash so response time doesn't reveal whether the user exists
  const ok = owner ? verifyPassword(password, owner.password_hash) : (verifyPassword(password, DUMMY_HASH), false);
  if (!owner || !ok) {
    keys.forEach((k) => recordFailure(k));
    return { ok: false, error: 'Incorrect username or password.' };
  }
  keys.forEach((k) => failures.delete(k));
  const token = randomToken(32);
  const csrf = randomToken(24);
  const now = Date.now();
  run('INSERT INTO owner_sessions (token_hash, owner_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)', sha256(token), owner.id, csrf, now + SESSION_TTL_MS, now);
  run('UPDATE owners SET last_login_at = ? WHERE id = ?', now, owner.id);
  run("INSERT INTO activity_log (tenant_id, actor, actor_id, action, details, created_at) VALUES (?, 'owner', ?, 'login', ?, ?)", owner.tenant_id, owner.id, `ip=${ip}`, now);
  return { ok: true, token, csrf };
}

export function logout(token: string | undefined) {
  if (token) run('DELETE FROM owner_sessions WHERE token_hash = ?', sha256(token));
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* ignore malformed */
    }
  }
  return out;
}

function requestToken(req: Request): { token: string; bearer: boolean } | null {
  const auth = req.header('authorization');
  if (auth?.startsWith('Bearer ')) return { token: auth.slice(7).trim(), bearer: true };
  const c = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  return c ? { token: c, bearer: false } : null;
}

export const sessionToken = (req: Request) => requestToken(req)?.token;

const secureCookies = () => config.isProduction || config.publicBaseUrl.startsWith('https://');

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: secureCookies(), path: '/', maxAge: SESSION_TTL_MS });
}

export const clearSessionCookie = (res: Response) => res.clearCookie(SESSION_COOKIE, { path: '/' });

export function loadOwner(req: Request): OwnerUser | undefined {
  const t = requestToken(req);
  if (!t) return undefined;
  const row = get<{ owner_id: number; tenant_id: number; username: string; name: string; csrf_token: string; expires_at: number }>(
    `SELECT s.owner_id, o.tenant_id, o.username, o.name, s.csrf_token, s.expires_at
       FROM owner_sessions s JOIN owners o ON o.id = s.owner_id JOIN tenants tn ON tn.id = o.tenant_id
      WHERE s.token_hash = ? AND tn.active = 1`,
    sha256(t.token),
  );
  if (!row || row.expires_at <= Date.now()) return undefined;
  return { id: row.owner_id, tenantId: row.tenant_id, username: row.username, name: row.name, csrf: row.csrf_token, viaBearer: t.bearer };
}

/**
 * Authenticates the owner and runs the rest of the request inside their
 * tenant, so every query is automatically scoped to their business.
 * Cookie sessions must send the CSRF token on state-changing requests.
 */
export function requireOwner(req: Request, res: Response, next: NextFunction) {
  const owner = loadOwner(req);
  if (!owner) {
    res.status(401).json({ error: 'Please sign in.' });
    return;
  }
  if (!owner.viaBearer && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const sent = req.header('x-csrf-token') ?? '';
    if (!sent || !safeEqual(sent, owner.csrf)) {
      res.status(403).json({ error: 'Session check failed. Please reload the app.' });
      return;
    }
  }
  req.owner = owner;
  runWithTenant(owner.tenantId, () => next());
}

export const purgeExpiredSessions = (nowMs = Date.now()) => run('DELETE FROM owner_sessions WHERE expires_at < ?', nowMs);
