import fs from 'node:fs';
import pg from 'pg';
import { config } from '../config.js';
import { logger } from '../logger.js';

/** Minimal query interface shared by PostgreSQL (pg) and embedded PGlite. */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Runs a multi-statement SQL script with no parameters. */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  kind: 'postgres' | 'pglite';
  /** Runs fn inside a transaction; rolls back on any thrown error. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// Keep DATE columns as plain 'YYYY-MM-DD' strings; never shift them through JS Date/timezones.
pg.types.setTypeParser(1082, (v: string) => v);
// int8 (count/sum) -> number. Inventory counts are far below 2^53.
pg.types.setTypeParser(20, (v: string) => Number(v));

function createPgDb(url: string): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max: config.pgPoolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: config.pgSslNoVerify ? { rejectUnauthorized: false } : undefined,
  });
  pool.on('error', (err) => logger.error('postgres pool error', { err: err.message }));
  return {
    kind: 'postgres',
    query: async (sql, params) => {
      const r = await pool.query(sql, params as unknown[]);
      return { rows: r.rows };
    },
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({
          query: async (sql, params) => ({ rows: (await client.query(sql, params as unknown[])).rows }),
          exec: async (sql) => {
            await client.query(sql);
          },
        });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    exec: async (sql) => {
      await pool.query(sql);
    },
    close: () => pool.end(),
  };
}

async function createPgliteDb(dataDir: string | null): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  const db = dataDir ? new PGlite(dataDir) : new PGlite();
  await db.waitReady;

  // PGlite is a single session: serialize every statement and transaction so concurrent
  // requests can never observe (or roll back) another request's uncommitted work.
  let chain: Promise<unknown> = Promise.resolve();
  const lock = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };

  return {
    kind: 'pglite',
    query: (sql, params) =>
      lock(async () => {
        const r = await db.query(sql, params as unknown[]);
        return { rows: r.rows as never[] };
      }),
    tx: (fn) =>
      lock(() =>
        db.transaction(async (t) =>
          fn({
            query: async (sql, params) => {
              const r = await t.query(sql, params as unknown[]);
              return { rows: r.rows as never[] };
            },
            exec: async (sql) => {
              await t.exec(sql);
            },
          }),
        ),
      ),
    exec: (sql) =>
      lock(async () => {
        await db.exec(sql);
      }),
    close: () => db.close(),
  };
}

let instance: Db | null = null;

/** Opens the database. `memory: true` gives a throwaway embedded DB (tests). */
export async function openDb(opts: { memory?: boolean } = {}): Promise<Db> {
  if (opts.memory) return createPgliteDb(null);
  if (config.databaseUrl) {
    logger.info('using PostgreSQL from DATABASE_URL');
    return createPgDb(config.databaseUrl);
  }
  if (config.isProd && process.env.ALLOW_EMBEDDED_DB !== 'true') {
    throw new Error(
      'DATABASE_URL is not set. In production, use PostgreSQL (e.g. a free Neon database), or set ' +
        'ALLOW_EMBEDDED_DB=true only if DATA_DIR is on a persistent disk.',
    );
  }
  logger.warn(`DATABASE_URL not set - using embedded Postgres (PGlite) at ${config.dataDir}/pg`);
  return createPgliteDb(`${config.dataDir}/pg`);
}

export function setDb(db: Db) {
  instance = db;
}

export function getDb(): Db {
  if (!instance) throw new Error('database not initialised');
  return instance;
}
