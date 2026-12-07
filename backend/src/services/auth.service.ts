import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { get, run } from '../database/index.js';
import { randomToken, sha256 } from '../utils/misc.js';

const BCRYPT_ROUNDS = 10;

export interface OwnerUser {
  id: number;
  tenantId: number;
  username: string;
  name: string;
  /** session id (the JWT's `sid` claim); revoking the session revokes the token */
  sid: string;
}

/* ------------------------------ Passwords ------------------------------ */

export const hashPassword = (password: string): string => bcrypt.hashSync(password, BCRYPT_ROUNDS);

/** Verifies bcrypt hashes, and the scrypt hashes written by earlier versions (rehashed on next login). */
export function verifyPassword(password: string, stored: string): boolean {
  if (stored.startsWith('$2')) return bcrypt.compareSync(password, stored);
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

export function changePassword(ownerId: number, current: string, next: string, keepSid?: string): string | null {
  const row = get<{ password_hash: string }>('SELECT password_hash FROM owners WHERE id = ?', ownerId);
  if (!row || !verifyPassword(current, row.password_hash)) return 'Current password is incorrect.';
  const problem = passwordProblems(next);
  if (problem) return problem;
  run('UPDATE owners SET password_hash = ? WHERE id = ?', hashPassword(next), ownerId);
  // sign out every other device
  run('DELETE FROM owner_sessions WHERE owner_id = ? AND token_hash <> ?', ownerId, keepSid ? sha256(keepSid) : '');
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

/* ------------------------------ JWT sessions ----------------------------- */

const DUMMY_HASH = hashPassword(randomToken(12));

interface Claims {
  sub: string;
  tid: number;
  sid: string;
  exp: number;
}

function issueToken(ownerId: number, tenantId: number): { token: string; expiresAt: number } {
  const sid = randomToken(18);
  const token = jwt.sign({ tid: tenantId, sid }, config.jwt.secret, {
    algorithm: 'HS256',
    subject: String(ownerId),
    expiresIn: config.jwt.expiresIn as jwt.SignOptions['expiresIn'],
    issuer: 'claudex',
  });
  const { exp } = jwt.decode(token) as Claims;
  const now = Date.now();
  // the session row lets logout and password changes revoke a token before it expires
  run('INSERT INTO owner_sessions (token_hash, owner_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)', sha256(sid), ownerId, '-', exp * 1000, now);
  return { token, expiresAt: exp * 1000 };
}

export function attemptLogin(
  username: string,
  password: string,
  ip: string,
): { ok: true; token: string; expiresAt: number } | { ok: false; error: string } {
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
  if (!owner.password_hash.startsWith('$2')) run('UPDATE owners SET password_hash = ? WHERE id = ?', hashPassword(password), owner.id);
  const now = Date.now();
  run('UPDATE owners SET last_login_at = ? WHERE id = ?', now, owner.id);
  run("INSERT INTO activity_log (tenant_id, actor, actor_id, action, details, created_at) VALUES (?, 'owner', ?, 'login', ?, ?)", owner.tenant_id, owner.id, `ip=${ip}`, now);
  return { ok: true, ...issueToken(owner.id, owner.tenant_id) };
}

/** Resolves a JWT to its owner, or undefined when invalid, expired or revoked. */
export function ownerFromToken(token: string | undefined): OwnerUser | undefined {
  if (!token) return undefined;
  let claims: Claims;
  try {
    claims = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'], issuer: 'claudex' }) as Claims;
  } catch {
    return undefined;
  }
  if (typeof claims.sid !== 'string') return undefined;
  const row = get<{ owner_id: number; tenant_id: number; username: string; name: string; expires_at: number }>(
    `SELECT s.owner_id, o.tenant_id, o.username, o.name, s.expires_at
       FROM owner_sessions s JOIN owners o ON o.id = s.owner_id JOIN tenants tn ON tn.id = o.tenant_id
      WHERE s.token_hash = ? AND tn.active = 1`,
    sha256(claims.sid),
  );
  if (!row || row.expires_at <= Date.now() || String(row.owner_id) !== claims.sub) return undefined;
  return { id: row.owner_id, tenantId: row.tenant_id, username: row.username, name: row.name, sid: claims.sid };
}

export const revokeSession = (sid: string) => run('DELETE FROM owner_sessions WHERE token_hash = ?', sha256(sid));

export const purgeExpiredSessions = (nowMs = Date.now()) => run('DELETE FROM owner_sessions WHERE expires_at < ?', nowMs);
