import crypto from 'node:crypto';
import { getDb } from './db/index.js';
import { hashPassword } from './auth.js';
import { config } from './config.js';
import { logger } from './logger.js';

/** Creates the first admin when the database has no users. */
export async function ensureAdmin(): Promise<void> {
  const db = getDb();
  const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
  if (rows[0].n > 0) return;

  let { email, password } = config.admin;
  let generated = false;
  if (!email || !password) {
    if (config.isProd) {
      throw new Error('No users exist yet. Set ADMIN_EMAIL and ADMIN_PASSWORD to create the first admin account.');
    }
    email ||= 'admin@example.com';
    password = crypto.randomBytes(12).toString('base64url');
    generated = true;
  }
  if (password.length < 10) throw new Error('ADMIN_PASSWORD must be at least 10 characters');
  await db.query(
    `INSERT INTO users (email, name, role, password_hash, must_change_password) VALUES ($1, $2, 'admin', $3, $4)`,
    [email.toLowerCase(), config.admin.name, await hashPassword(password), generated],
  );
  if (generated) {
    logger.warn('==============================================================');
    logger.warn(`Created first admin account: ${email}`);
    logger.warn(`Temporary password (shown once): ${password}`);
    logger.warn('You will be asked to change it after signing in.');
    logger.warn('==============================================================');
  } else {
    logger.info(`created first admin account ${email}`);
  }
}

/**
 * Ensures the owner account from DEV_EMAIL / DEV_PASSWORD exists. It sits above admin, is
 * managed only here (never in the app), and does not appear in the admin Users screen.
 */
export async function ensureOwner(): Promise<void> {
  const { email, password, name } = config.owner;
  if (!email) return;
  const db = getDb();
  const existing = await db.query<{ id: number }>('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
  if (existing.rows[0]) {
    if (password) {
      if (password.length < 10) throw new Error('DEV_PASSWORD must be at least 10 characters');
      await db.query(
        "UPDATE users SET role = 'dev', active = TRUE, password_hash = $2, must_change_password = FALSE, updated_at = now() WHERE id = $1",
        [existing.rows[0].id, await hashPassword(password)],
      );
    } else {
      await db.query("UPDATE users SET role = 'dev', active = TRUE WHERE id = $1", [existing.rows[0].id]);
    }
    return;
  }
  if (!password) {
    logger.warn('DEV_EMAIL is set but DEV_PASSWORD is missing; owner account not created');
    return;
  }
  if (password.length < 10) throw new Error('DEV_PASSWORD must be at least 10 characters');
  await db.query(
    "INSERT INTO users (email, name, role, password_hash, must_change_password) VALUES ($1, $2, 'dev', $3, FALSE)",
    [email.toLowerCase(), name, await hashPassword(password)],
  );
  logger.info('owner account ensured');
}
