import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { Role, User } from '../shared/types.js';
import { getDb } from './db/index.js';
import { config } from './config.js';
import { forbidden, unauthorized, AppError } from './errors.js';

const scrypt = promisify(crypto.scrypt) as (
  pw: crypto.BinaryLike,
  salt: crypto.BinaryLike,
  len: number,
  opts: crypto.ScryptOptions,
) => Promise<Buffer>;

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEYLEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, KEYLEN, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** Hash used to keep login timing equal when the email does not exist. */
let dummyHash: Promise<string> | null = null;
export function getDummyHash() {
  dummyHash ??= hashPassword(crypto.randomBytes(16).toString('hex'));
  return dummyHash;
}

export const COOKIE_NAME = config.cookieSecure ? '__Host-inv_session' : 'inv_session';

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export async function createSession(userId: number, req: Request, res: Response) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.sessionTtlHours * 3600_000);
  await getDb().query(
    'INSERT INTO sessions (id, user_id, expires_at, user_agent, ip) VALUES ($1, $2, $3, $4, $5)',
    [sha256(token), userId, expires, (req.get('user-agent') ?? '').slice(0, 300), req.ip ?? ''],
  );
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    expires,
  });
}

export async function destroySession(req: Request, res: Response) {
  const token = req.cookies?.[COOKIE_NAME];
  if (typeof token === 'string') await getDb().query('DELETE FROM sessions WHERE id = $1', [sha256(token)]);
  res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/' });
}

export async function destroyUserSessions(userId: number, exceptReq?: Request) {
  const keep = exceptReq?.cookies?.[COOKIE_NAME];
  if (typeof keep === 'string') {
    await getDb().query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [userId, sha256(keep)]);
  } else {
    await getDb().query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  }
}

export const USER_COLUMNS =
  'u.id, u.email, u.name, u.role, u.active, u.must_change_password, u.last_login_at, u.created_at';

declare module 'express-serve-static-core' {
  interface Request {
    user?: User;
  }
}

/** Loads the signed-in user (if any) from the session cookie. Never rejects the request itself. */
export const loadUser: RequestHandler = async (req, _res, next) => {
  const token = req.cookies?.[COOKIE_NAME];
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return next();
  const id = sha256(token);
  const { rows } = await getDb().query<User & { last_seen_at: Date }>(
    `SELECT ${USER_COLUMNS}, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now() AND u.active
       AND s.last_seen_at > now() - make_interval(hours => $2)`,
    [id, config.sessionIdleHours],
  );
  const row = rows[0];
  if (row) {
    // Sliding idle timeout; write at most once a minute.
    if (Date.now() - new Date(row.last_seen_at).getTime() > 60_000) {
      await getDb().query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [id]);
    }
    const { last_seen_at: _ignored, ...user } = row;
    req.user = user;
  }
  next();
};

const rank: Record<Role, number> = { viewer: 1, editor: 2, admin: 3, dev: 4 };

/** Requires a signed-in user with at least the given role. */
export function requireRole(min: Role): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(unauthorized());
    if (req.user.must_change_password && (req.baseUrl + req.path) !== '/api/auth/password') {
      return next(new AppError(403, 'You must change your password first', 'password_change_required'));
    }
    if (rank[req.user.role] < rank[min]) return next(forbidden());
    next();
  };
}

export const requireAuth = requireRole('viewer');

/**
 * CSRF defence for cookie-authenticated writes: the browser must send our custom header
 * (cross-site forms cannot) and, when present, Origin must be this site.
 */
export const csrfGuard: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'inventory-app') return next(forbidden('Missing request header'));
  const origin = req.get('origin');
  if (origin) {
    const self = `${req.protocol}://${req.get('host')}`;
    const ok = origin === self || config.allowedOrigins.includes(origin);
    if (!ok) return next(forbidden('Cross-site request blocked'));
  }
  const site = req.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none' && !origin) return next(forbidden('Cross-site request blocked'));
  next();
};

export async function audit(
  q: { query: (sql: string, p?: unknown[]) => Promise<unknown> },
  req: Request,
  action: string,
  entity: string,
  entityId: string | number,
  details: Record<string, unknown> = {},
) {
  await q.query(
    'INSERT INTO audit_log (user_id, action, entity, entity_id, details, ip) VALUES ($1, $2, $3, $4, $5, $6)',
    [req.user?.id ?? null, action, entity, String(entityId), JSON.stringify(details), req.ip ?? ''],
  );
}
