import path from 'node:path';

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

function int(v: string | undefined, fallback: number): number {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const env = process.env;
const isProd = env.NODE_ENV === 'production';

export const config = {
  isProd,
  isTest: env.NODE_ENV === 'test' || !!env.VITEST,
  port: int(env.PORT, 3000),
  databaseUrl: env.DATABASE_URL?.trim() || '',
  dataDir: path.resolve(env.DATA_DIR || './data'),
  pgSslNoVerify: bool(env.PGSSL_NO_VERIFY, false),
  cookieSecure: bool(env.COOKIE_SECURE, isProd),
  allowedOrigins: (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean),
  sessionTtlHours: int(env.SESSION_TTL_HOURS, 168),
  sessionIdleHours: int(env.SESSION_IDLE_HOURS, 24),
  admin: {
    email: env.ADMIN_EMAIL?.trim() || '',
    password: env.ADMIN_PASSWORD || '',
    name: env.ADMIN_NAME?.trim() || 'Inventory Owner',
  },
  // Owner account, seeded only from the environment; above admin, and never shown in the app.
  owner: {
    email: env.DEV_EMAIL?.trim() || '',
    password: env.DEV_PASSWORD || '',
    name: env.DEV_NAME?.trim() || 'Owner',
  },
  pgPoolMax: int(env.PG_POOL_MAX, env.VERCEL ? 1 : 10),
  maxUploadBytes: 15 * 1024 * 1024,
};

export type Config = typeof config;
