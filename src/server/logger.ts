// Tiny structured logger: one JSON line per event in production, readable lines in development.
type Level = 'debug' | 'info' | 'warn' | 'error';
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const minLevel: Level =
  (process.env.LOG_LEVEL as Level) || (process.env.VITEST ? 'error' : process.env.NODE_ENV === 'production' ? 'info' : 'debug');
const json = process.env.NODE_ENV === 'production';

function log(level: Level, msg: string, meta?: Record<string, unknown>) {
  if (order[level] < order[minLevel]) return;
  const line = json
    ? JSON.stringify({ time: new Date().toISOString(), level, msg, ...meta })
    : `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`;
  (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(line + '\n');
}

export const logger = {
  debug: (m: string, meta?: Record<string, unknown>) => log('debug', m, meta),
  info: (m: string, meta?: Record<string, unknown>) => log('info', m, meta),
  warn: (m: string, meta?: Record<string, unknown>) => log('warn', m, meta),
  error: (m: string, meta?: Record<string, unknown>) => log('error', m, meta),
};
