import sharp from 'sharp';
import request from 'supertest';
import type { Express } from 'express';
import { openDb, setDb, type Db } from '../src/server/db/index.js';
import { migrate } from '../src/server/db/migrations.js';
import { createApp } from '../src/server/app.js';
import { hashPassword } from '../src/server/auth.js';

export const PASSWORD = 'correct-horse-battery';

export async function setup(): Promise<{ app: Express; db: Db }> {
  const db = await openDb({ memory: true });
  setDb(db);
  await migrate(db);
  const hash = await hashPassword(PASSWORD);
  for (const [email, role] of [
    ['admin@test.local', 'admin'],
    ['editor@test.local', 'editor'],
    ['viewer@test.local', 'viewer'],
  ]) {
    await db.query('INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4)', [email, role, role, hash]);
  }
  return { app: createApp(), db };
}

/** A supertest agent that is signed in and sends the CSRF header. */
export async function login(app: Express, email: string) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/login')
    .set('X-Requested-With', 'inventory-app')
    .send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  const h = { 'X-Requested-With': 'inventory-app' };
  return {
    agent,
    get: (url: string) => agent.get(url),
    post: (url: string, body?: object) => agent.post(url).set(h).send(body),
    patch: (url: string, body?: object) => agent.patch(url).set(h).send(body),
    put: (url: string) => agent.put(url).set(h),
    del: (url: string) => agent.delete(url).set(h),
    multipart: (url: string) => agent.post(url).set(h),
  };
}

export async function pngBuffer(color = '#3366cc', w = 400, h = 300) {
  return sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
}
