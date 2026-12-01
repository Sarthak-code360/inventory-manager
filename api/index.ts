// Vercel serverless entry: initialises the database once per cold start, then hands the
// request to the same Express app used in development and in the standalone server.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { openDb, setDb } from '../src/server/db/index.js';
import { migrate } from '../src/server/db/migrations.js';
import { ensureAdmin, ensureOwner } from '../src/server/bootstrap.js';
import { createApp } from '../src/server/app.js';
import { logger } from '../src/server/logger.js';

let ready: Promise<ReturnType<typeof createApp>> | null = null;

function init() {
  ready ??= (async () => {
    const db = await openDb();
    setDb(db);
    await migrate(db);
    await ensureAdmin();
    await ensureOwner();
    return createApp();
  })().catch((err) => {
    ready = null; // let the next request retry instead of caching the failure
    logger.error('startup failed', { err: err?.message ?? String(err) });
    throw err;
  });
  return ready;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await init();
  (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
}
