import { config } from './config.js';
import { logger } from './logger.js';
import { openDb, setDb } from './db/index.js';
import { migrate } from './db/migrations.js';
import { ensureAdmin, ensureOwner } from './bootstrap.js';
import { createApp } from './app.js';

async function main() {
  const db = await openDb();
  setDb(db);
  await migrate(db);
  await ensureAdmin();
  await ensureOwner();

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info(`inventory dashboard listening on http://localhost:${config.port}`);
  });
  server.requestTimeout = 60_000;
  server.headersTimeout = 30_000;

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info(`${signal} received, shutting down`);
    server.close(async () => {
      await db.close().catch(() => undefined);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (err) => logger.error('unhandled rejection', { err: String(err) }));
}

main().catch((err) => {
  logger.error('failed to start', { err: err?.message ?? String(err) });
  process.exit(1);
});
