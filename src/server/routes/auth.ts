import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { User } from '../../shared/types.js';
import { getDb } from '../db/index.js';
import {
  USER_COLUMNS,
  audit,
  createSession,
  destroySession,
  destroyUserSessions,
  getDummyHash,
  hashPassword,
  requireAuth,
  verifyPassword,
} from '../auth.js';
import { AppError, badRequest, unauthorized } from '../errors.js';
import { changePasswordSchema, loginSchema } from '../validation.js';
import { config } from '../config.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req, _res, next) =>
    next(new AppError(429, 'Too many failed sign-in attempts. Try again in 15 minutes.', 'rate_limited')),
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const { rows } = await getDb().query<User & { password_hash: string }>(
    `SELECT ${USER_COLUMNS}, u.password_hash FROM users u WHERE lower(u.email) = lower($1)`,
    [email],
  );
  const row = rows[0];
  // Always run one hash so response time doesn't reveal whether the email exists.
  const ok = await verifyPassword(password, row?.password_hash ?? (await getDummyHash()));
  if (!row || !ok || !row.active) throw unauthorized('Email or password is incorrect');
  await getDb().query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
  // Opportunistic cleanup of expired sessions.
  await getDb().query("DELETE FROM sessions WHERE expires_at < now() OR last_seen_at < now() - interval '30 days'");
  await createSession(row.id, req, res);
  req.user = row;
  await audit(getDb(), req, 'login', 'user', row.id);
  const { password_hash: _ph, ...user } = row;
  res.json({ user });
});

authRouter.post('/logout', async (req, res) => {
  await destroySession(req, res);
  res.json({ ok: true });
});

authRouter.get('/me', (req, res) => {
  res.json({ user: req.user ?? null });
});

authRouter.post('/password', requireAuth, async (req, res) => {
  const { current_password, new_password } = changePasswordSchema.parse(req.body);
  const { rows } = await getDb().query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [
    req.user!.id,
  ]);
  if (!rows[0] || !(await verifyPassword(current_password, rows[0].password_hash))) {
    throw badRequest('Current password is incorrect', { current_password: 'Incorrect password' });
  }
  if (current_password === new_password) throw badRequest('New password must be different from the current one');
  await getDb().query(
    'UPDATE users SET password_hash = $1, must_change_password = FALSE, updated_at = now() WHERE id = $2',
    [await hashPassword(new_password), req.user!.id],
  );
  await destroyUserSessions(req.user!.id, req);
  await audit(getDb(), req, 'change_password', 'user', req.user!.id);
  res.json({ ok: true });
});
