import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { logger } from './logger.js';
import { csrfGuard, loadUser } from './auth.js';
import { AppError, errorHandler, notFound } from './errors.js';
import { getDb } from './db/index.js';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { listsRouter } from './routes/lists.js';
import { itemsRouter } from './routes/items.js';
import { assignmentsRouter } from './routes/assignments.js';
import { summaryRouter } from './routes/summary.js';
import { exportRouter } from './routes/export.js';
import { imagesRouter } from './routes/images.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Behind one reverse proxy (Render, Railway, nginx): trust X-Forwarded-* from it only.
  app.set('trust proxy', process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : config.isProd ? 1 : false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'img-src': ["'self'", 'blob:', 'data:'],
          'script-src': ["'self'"],
          'style-src': ["'self'"],
          'connect-src': ["'self'"],
          'object-src': ["'none'"],
          'frame-ancestors': ["'none'"],
          'form-action': ["'self'"],
          'upgrade-insecure-requests': config.cookieSecure ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      strictTransportSecurity: config.cookieSecure ? { maxAge: 31536000, includeSubDomains: true } : false,
    }),
  );
  app.use(compression());

  // Request log (no bodies, no cookies).
  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      if (req.path === '/api/health') return;
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      logger.info('http', { method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms), user: req.user?.id });
    });
    next();
  });

  app.get('/api/health', async (_req, res) => {
    try {
      await getDb().query('SELECT 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  const api = express.Router();
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.isTest ? 100_000 : 600,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (_req, _res, next) => next(new AppError(429, 'Too many requests, slow down a little', 'rate_limited')),
    }),
  );
  api.use(express.json({ limit: '100kb' }));
  api.use(cookieParser());
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use(csrfGuard);
  api.use(loadUser);
  api.use('/auth', authRouter);
  api.use('/users', usersRouter);
  api.use('/items', itemsRouter);
  api.use('/assignments', assignmentsRouter);
  api.use('/summary', summaryRouter);
  api.use('/export', exportRouter);
  api.use('/images', imagesRouter);
  api.use('/', listsRouter); // /locations, /people
  api.use((_req, _res, next) => next(notFound('Unknown API endpoint')));
  app.use('/api', api);

  // Serve the built web app (single-page app with client-side routing).
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(here, '../../client'), path.resolve(here, '../../dist/client'), path.resolve('dist/client')];
  const clientDir = candidates.find((d) => fs.existsSync(path.join(d, 'index.html')));
  if (clientDir) {
    app.use(
      '/assets',
      express.static(path.join(clientDir, 'assets'), { immutable: true, maxAge: '1y', index: false, fallthrough: false }),
    );
    app.use(express.static(clientDir, { index: false, maxAge: '1h' }));
    const indexHtml = path.join(clientDir, 'index.html');
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  } else if (!config.isTest) {
    logger.warn('client build not found - run "npm run build" (API still available)');
  }

  app.use(errorHandler);
  return app;
}
