import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Item } from '../src/shared/types.js';
import { csvCell } from '../src/server/routes/export.js';
import { PASSWORD, login, pngBuffer, setup } from './helpers.js';

let app: Express;
let db: Awaited<ReturnType<typeof setup>>['db'];
let admin: Awaited<ReturnType<typeof login>>;
let editor: Awaited<ReturnType<typeof login>>;
let viewer: Awaited<ReturnType<typeof login>>;
let locationId: number;
let rahul: number;
let priya: number;

async function createItem(
  who: typeof admin,
  fields: Record<string, string | number | boolean>,
  withImage = true,
): Promise<request.Response> {
  let r = who.multipart('/api/items');
  const all = { location: 'Lab / Rack B / Shelf 2 / Bin 4', procurement_url: 'https://vendor.example/p/1', vendor_name: 'Robu', qty_not_working: 0, ...fields };
  for (const [k, v] of Object.entries(all)) r = r.field(k, String(v));
  if (withImage) r = r.attach('image', await pngBuffer(), { filename: 'photo.png', contentType: 'image/png' });
  return r;
}

beforeAll(async () => {
  ({ app, db } = await setup());
  admin = await login(app, 'admin@test.local');
  editor = await login(app, 'editor@test.local');
  viewer = await login(app, 'viewer@test.local');
  locationId = (await admin.post('/api/locations', { room: 'Lab', rack: 'Rack B', shelf: 'Shelf 2', bin: 'Bin 4' })).body.location.id;
  rahul = (await admin.post('/api/people', { name: 'Rahul' })).body.person.id;
  priya = (await admin.post('/api/people', { name: 'Priya' })).body.person.id;
});

describe('auth & security', () => {
  it('rejects anonymous access', async () => {
    expect((await request(app).get('/api/items')).status).toBe(401);
    expect((await request(app).get('/api/summary')).status).toBe(401);
  });

  it('rejects wrong password with a generic message', async () => {
    const r = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'inventory-app')
      .send({ email: 'admin@test.local', password: 'nope-nope-nope' });
    expect(r.status).toBe(401);
    expect(r.body.error.message).toBe('Email or password is incorrect');
  });

  it('blocks writes without the CSRF header and from foreign origins', async () => {
    expect((await admin.agent.post('/api/people').send({ name: 'X' })).status).toBe(403);
    const r = await admin.agent
      .post('/api/people')
      .set('X-Requested-With', 'inventory-app')
      .set('Origin', 'https://evil.example')
      .send({ name: 'X' });
    expect(r.status).toBe(403);
  });

  it('sets an httpOnly session cookie and security headers', async () => {
    const r = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'inventory-app')
      .send({ email: 'viewer@test.local', password: 'correct-horse-battery' });
    expect(r.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(r.headers['set-cookie'][0]).toMatch(/SameSite=Lax/i);
    expect(r.headers['content-security-policy']).toContain("default-src 'self'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });

  it('logout invalidates the session server-side', async () => {
    const s = await login(app, 'viewer@test.local');
    expect((await s.get('/api/items')).status).toBe(200);
    await s.post('/api/auth/logout');
    expect((await s.get('/api/items')).status).toBe(401);
  });

  it('neutralises CSV formula injection', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-5')).toBe('-5');
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  });
});

describe('items', () => {
  let esp: Item;

  it('creates an item with an auto ID, image thumbnail and calculated fields', async () => {
    const r = await createItem(editor, { category: 'ELE', name: 'ESP32-WROOM-32 dev board', qty_total: 5 });
    expect(r.status).toBe(201);
    esp = r.body.item;
    expect(esp.item_code).toBe('ELE-0001');
    expect(esp.location_label).toBe('Lab / Rack B / Shelf 2 / Bin 4');
    expect(esp).toMatchObject({ qty_total: 5, qty_in_use: 0, qty_not_working: 0, qty_available: 5, assigned_to: '' });
    expect(esp.missing_fields).toEqual([]);
    const thumb = await viewer.get(`/api/images/${esp.image_id}/thumb`);
    expect(thumb.status).toBe(200);
    expect(thumb.headers['content-type']).toBe('image/webp');
    const full = await viewer.get(`/api/images/${esp.image_id}/full`);
    expect(full.status).toBe(200);
    expect(full.body.length).toBeGreaterThan(thumb.body.length);
  });

  it('uses per-category prefixes and never reuses IDs', async () => {
    const hw = await createItem(admin, { category: 'HW', name: 'M3 screw 10mm', qty_total: 200, is_consumable: true });
    expect(hw.body.item.item_code).toBe('HW-0001');
    const off = await createItem(admin, { category: 'OFF', name: 'Stapler', qty_total: 2 });
    expect(off.body.item.item_code).toBe('OFF-0001');
    const tmp = await createItem(admin, { category: 'OFF', name: 'Old chair', qty_total: 1 });
    await admin.post(`/api/items/${tmp.body.item.id}/archive`);
    const next = await createItem(admin, { category: 'OFF', name: 'A4 paper', qty_total: 10 });
    expect(next.body.item.item_code).toBe('OFF-0003');
  });

  it('location is free text: reuses a matching location, or adds a new one to Lists', async () => {
    const same = await createItem(editor, { category: 'ELE', name: 'Logic analyser', qty_total: 1, location: '  lab /rack b/ Shelf 2 /BIN 4 ' });
    expect(same.status).toBe(201);
    expect(same.body.item.location_id).toBe(locationId);
    const fresh = await editor.patch(`/api/items/${same.body.item.id}`, { location: 'Store Room / Cupboard 3' });
    expect(fresh.body.item.location_label).toBe('Store Room / Cupboard 3');
    const locs = (await viewer.get('/api/locations')).body.locations;
    expect(locs.some((l: { label: string }) => l.label === 'Store Room / Cupboard 3')).toBe(true);
    const bad = await createItem(editor, { category: 'ELE', name: 'Bad loc', qty_total: 1, location: 'a / b / c / d / e' });
    expect(bad.status).toBe(400);
    await admin.post(`/api/items/${same.body.item.id}/archive`);
  });

  it('enforces unique names per category and https links', async () => {
    expect((await createItem(admin, { category: 'ELE', name: 'esp32-wroom-32 DEV board', qty_total: 1 })).status).toBe(409);
    const bad = await createItem(admin, { category: 'ELE', name: 'Multimeter', qty_total: 1, procurement_url: 'http://x.com' });
    expect(bad.status).toBe(400);
    const js = await createItem(admin, { category: 'ELE', name: 'Multimeter', qty_total: 1, procurement_url: 'javascript:alert(1)' });
    expect(js.status).toBe(400);
  });

  it('rejects non-image uploads', async () => {
    const r = await admin
      .multipart('/api/items')
      .field('category', 'ELE')
      .field('name', 'Fake')
      .field('location', 'Lab')
      .field('procurement_url', 'https://a.example')
      .field('qty_total', '1')
      .attach('image', Buffer.from('<script>alert(1)</script>'), { filename: 'x.png', contentType: 'image/png' });
    expect(r.status).toBe(400);
  });

  it('flags rows with required fields missing (image added later)', async () => {
    const r = await createItem(admin, { category: 'ELE', name: 'BLDC motor', qty_total: 3 }, false);
    expect(r.body.item.missing_fields).toEqual(['Image']);
    const up = await admin
      .put(`/api/items/${r.body.item.id}/image`)
      .attach('image', await pngBuffer('#aa0000'), { filename: 'm.png', contentType: 'image/png' });
    expect(up.status).toBe(200);
    expect(up.body.item.missing_fields).toEqual([]);
  });

  it('issuing 2 units raises In use by 2, lowers Available by 2 and shows "Name (2)"', async () => {
    const r = await editor.post('/api/assignments', { item_id: esp.id, person_id: rahul, qty: 2 });
    expect(r.status).toBe(201);
    expect(r.body.item).toMatchObject({ qty_in_use: 2, qty_available: 3, assigned_to: 'Rahul (2)' });
    const r2 = await editor.post('/api/assignments', { item_id: esp.id, person_id: priya, qty: 1 });
    expect(r2.body.item.assigned_to).toBe('Priya (1), Rahul (2)');
    expect(r2.body.item.qty_available).toBe(2);
  });

  it('blocks issuing more units than are available', async () => {
    const r = await editor.post('/api/assignments', { item_id: esp.id, person_id: priya, qty: 3 });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/Only 2/);
  });

  it('serialises concurrent issues so stock is never oversubscribed', async () => {
    const results = await Promise.all(
      [1, 2, 3, 4].map(() => editor.post('/api/assignments', { item_id: esp.id, person_id: priya, qty: 1 })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    const item = (await viewer.get(`/api/items/${esp.id}`)).body.item as Item;
    expect(item.qty_available).toBe(0);
    expect(item.qty_in_use).toBe(5);
  });

  it('recording a return lowers In use and restores Available', async () => {
    const open = (await viewer.get(`/api/assignments?status=open&item_id=${esp.id}&person_id=${priya}`)).body.assignments;
    const r = await editor.post(`/api/assignments/${open[0].id}/return`, {});
    expect(r.status).toBe(200);
    expect(r.body.item).toMatchObject({ qty_in_use: 4, qty_available: 1 });
    expect((await editor.post(`/api/assignments/${open[0].id}/return`, {})).status).toBe(409);
  });

  it('a broken return raises Not working and leaves Available unchanged', async () => {
    const open = (await viewer.get(`/api/assignments?status=open&item_id=${esp.id}&person_id=${rahul}`)).body.assignments;
    const r = await editor.post(`/api/assignments/${open[0].id}/return`, { broken_qty: 1 });
    expect(r.body.item).toMatchObject({ qty_in_use: 2, qty_not_working: 1, qty_available: 2 });
  });

  it('rejects a return dated before the issue date', async () => {
    const a = await editor.post('/api/assignments', { item_id: esp.id, person_id: rahul, qty: 1, issued_at: '2026-06-10' });
    const r = await editor.post(`/api/assignments/${a.body.assignment.id}/return`, { returned_at: '2026-06-09' });
    expect(r.status).toBe(400);
    expect((await editor.post(`/api/assignments/${a.body.assignment.id}/return`, { returned_at: '2026-06-10' })).status).toBe(200);
  });

  it('raising Not working by 1 lowers Available by 1; repair and discard work', async () => {
    const before = (await viewer.get(`/api/items/${esp.id}`)).body.item as Item;
    const r = await admin.post(`/api/items/${esp.id}/stock`, { action: 'mark_broken', qty: 1 });
    expect(r.body.item.qty_not_working).toBe(before.qty_not_working + 1);
    expect(r.body.item.qty_available).toBe(before.qty_available - 1);
    const rep = await admin.post(`/api/items/${esp.id}/stock`, { action: 'repair', qty: 1 });
    expect(rep.body.item.qty_available).toBe(before.qty_available);
    const dis = await admin.post(`/api/items/${esp.id}/stock`, { action: 'discard', qty: 1 });
    expect(dis.body.item).toMatchObject({ qty_total: before.qty_total - 1, qty_not_working: before.qty_not_working - 1 });
    const rec = await admin.post(`/api/items/${esp.id}/stock`, { action: 'receive', qty: 4 });
    expect(rec.body.item.qty_total).toBe(before.qty_total + 3);
  });

  it('In use + Not working can never exceed Total (API and database trigger)', async () => {
    const item = (await viewer.get(`/api/items/${esp.id}`)).body.item as Item;
    const r = await admin.post(`/api/items/${esp.id}/stock`, {
      action: 'correct',
      qty_total: item.qty_in_use,
      qty_not_working: 1,
      note: 'stock-take',
    });
    expect(r.status).toBe(400);
    const tooMany = await admin.post(`/api/items/${esp.id}/stock`, { action: 'mark_broken', qty: item.qty_available + 1 });
    expect(tooMany.status).toBe(400);
  });

  it('consumables are used up, not issued', async () => {
    const hw = (await viewer.get('/api/items?category=HW')).body.items[0] as Item;
    expect((await editor.post('/api/assignments', { item_id: hw.id, person_id: rahul, qty: 5 })).status).toBe(409);
    const r = await admin.post(`/api/items/${hw.id}/stock`, { action: 'consume', qty: 50 });
    expect(r.body.item.qty_total).toBe(150);
  });

  it('cannot archive an item with units issued; archived items are hidden but kept', async () => {
    expect((await admin.post(`/api/items/${esp.id}/archive`)).status).toBe(409);
    const all = (await viewer.get('/api/items?category=OFF&include_archived=1')).body.items as Item[];
    expect(all.some((i) => i.archived_at)).toBe(true);
    const active = (await viewer.get('/api/items?category=OFF')).body.items as Item[];
    expect(active.some((i) => i.archived_at)).toBe(false);
  });

  it('item details show assignment and stock history', async () => {
    const r = await viewer.get(`/api/items/${esp.id}`);
    expect(r.body.assignments.length).toBeGreaterThan(3);
    expect(r.body.events.map((e: { kind: string }) => e.kind)).toContain('create');
  });
});

describe('summary & export', () => {
  it('summary totals equal the sums of the three category sheets', async () => {
    const s = (await viewer.get('/api/summary')).body;
    for (const c of s.categories) {
      const items = (await viewer.get(`/api/items?category=${c.category}`)).body.items as Item[];
      expect(c.items).toBe(items.length);
      expect(c.total).toBe(items.reduce((n, i) => n + i.qty_total, 0));
      expect(c.in_use).toBe(items.reduce((n, i) => n + i.qty_in_use, 0));
      expect(c.not_working).toBe(items.reduce((n, i) => n + i.qty_not_working, 0));
      expect(c.available).toBe(items.reduce((n, i) => n + i.qty_available, 0));
    }
    expect(s.totals.total).toBe(s.categories.reduce((n: number, c: { total: number }) => n + c.total, 0));
  });

  it('downloads each sheet as CSV', async () => {
    for (const sheet of ['electronics', 'hardware', 'office', 'assignments', 'summary', 'locations', 'people']) {
      const r = await viewer.get(`/api/export/${sheet}.csv`);
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toMatch(/text\/csv/);
      expect(r.headers['content-disposition']).toMatch(/attachment/);
    }
    const ele = await viewer.get('/api/export/electronics.csv');
    expect(ele.text).toContain('Item ID,Item name,Image,Location in office');
    expect(ele.text).toContain('ELE-0001');
  });

  it('person lookup lists what someone holds now', async () => {
    const r = await viewer.get(`/api/assignments?status=open&person_id=${priya}`);
    expect(r.body.assignments.length).toBeGreaterThan(0);
    expect(r.body.assignments.every((a: { person_name: string; returned_at: null }) => a.person_name === 'Priya' && !a.returned_at)).toBe(true);
  });
});

describe('permissions', () => {
  it('a viewer cannot edit anything', async () => {
    const item = (await viewer.get('/api/items?category=ELE')).body.items[0] as Item;
    const attempts = [
      await createItem(viewer, { category: 'ELE', name: 'Viewer item', qty_total: 1 }),
      await viewer.patch(`/api/items/${item.id}`, { name: 'Hacked' }),
      await viewer.post(`/api/items/${item.id}/stock`, { action: 'receive', qty: 1 }),
      await viewer.post('/api/assignments', { item_id: item.id, person_id: rahul, qty: 1 }),
      await viewer.post('/api/locations', { room: 'X' }),
      await viewer.post('/api/people', { name: 'X' }),
      await viewer.post(`/api/items/${item.id}/archive`),
      await viewer.get('/api/users'),
    ];
    for (const r of attempts) expect(r.status).toBe(403);
  });

  it('an editor can edit details, change stock, archive and add list entries, but not delete lists or manage users', async () => {
    const item = (await viewer.get('/api/items?category=ELE')).body.items[0] as Item;
    expect((await editor.patch(`/api/items/${item.id}`, { notes: 'Keep dry' })).status).toBe(200);
    expect((await editor.post(`/api/items/${item.id}/stock`, { action: 'receive', qty: 1 })).status).toBe(200);
    const loc = await editor.post('/api/locations', { room: 'Store' });
    expect(loc.status).toBe(201);
    expect((await editor.post('/api/people', { name: ' Editor-added person ' })).status).toBe(201);
    expect((await editor.del(`/api/locations/${loc.body.location.id}`)).status).toBe(403); // delete stays admin-only
    expect((await editor.get('/api/users')).status).toBe(403);
  });

  it('item detail edits cannot change quantities', async () => {
    const item = (await viewer.get('/api/items?category=ELE')).body.items[0] as Item;
    const r = await editor.patch(`/api/items/${item.id}`, { qty_total: 999, notes: 'x' });
    expect(r.status).toBe(200);
    expect(r.body.item.qty_total).toBe(item.qty_total);
  });

  it('admin manages users; the last admin cannot be demoted', async () => {
    const r = await admin.post('/api/users', { email: 'new@test.local', name: 'New', role: 'viewer', password: 'a-long-password-1' });
    expect(r.status).toBe(201);
    expect(r.body.user.must_change_password).toBe(true);
    const me = (await admin.get('/api/auth/me')).body.user;
    expect((await admin.patch(`/api/users/${me.id}`, { role: 'viewer' })).status).toBe(400);
  });

  it('a user with a temporary password must change it first', async () => {
    const s = await login(app, 'new@test.local').catch(() => null);
    // login helper uses the shared test password; new user has its own
    expect(s).toBeNull();
    const agent = request.agent(app);
    await agent.post('/api/auth/login').set('X-Requested-With', 'inventory-app').send({ email: 'new@test.local', password: 'a-long-password-1' });
    expect((await agent.get('/api/items')).status).toBe(403);
    const c = await agent
      .post('/api/auth/password')
      .set('X-Requested-With', 'inventory-app')
      .send({ current_password: 'a-long-password-1', new_password: 'another-long-password' });
    expect(c.status).toBe(200);
    expect((await agent.get('/api/items')).status).toBe(200);
  });

  it('people with open assignments cannot be deactivated', async () => {
    expect((await admin.patch(`/api/people/${priya}`, { active: false })).status).toBe(400);
  });
});

describe('delete', () => {
  it('editors and admins can delete an item (not viewers); blocked while units are issued; ID not reused', async () => {
    const r = await createItem(admin, { category: 'OFF', name: 'Desk lamp', qty_total: 2 });
    const it = r.body.item as Item;
    const a = await editor.post('/api/assignments', { item_id: it.id, person_id: rahul, qty: 1 });
    expect((await viewer.del(`/api/items/${it.id}`)).status).toBe(403);
    expect((await editor.del(`/api/items/${it.id}`)).status).toBe(409); // blocked: a unit is issued
    await editor.post(`/api/assignments/${a.body.assignment.id}/return`, {});
    expect((await editor.del(`/api/items/${it.id}`)).status).toBe(200);
    expect((await viewer.get(`/api/items/${it.id}`)).status).toBe(404);
    expect((await viewer.get(`/api/images/${it.image_id}/thumb`)).status).toBe(404);
    const next = await createItem(admin, { category: 'OFF', name: 'Desk lamp', qty_total: 1 });
    expect(next.body.item.item_code).not.toBe(it.item_code);
  });

  it('admin can delete an open assignment made by mistake; Available is restored', async () => {
    const it = (await createItem(admin, { category: 'HW', name: 'Hex key set', qty_total: 3 })).body.item as Item;
    const a = await editor.post('/api/assignments', { item_id: it.id, person_id: priya, qty: 2 });
    expect((await editor.del(`/api/assignments/${a.body.assignment.id}`)).status).toBe(403);
    const r = await admin.del(`/api/assignments/${a.body.assignment.id}`);
    expect(r.status).toBe(200);
    expect(r.body.item).toMatchObject({ qty_in_use: 0, qty_available: 3, assigned_to: '' });
    const b = await editor.post('/api/assignments', { item_id: it.id, person_id: priya, qty: 1 });
    await editor.post(`/api/assignments/${b.body.assignment.id}/return`, {});
    expect((await admin.del(`/api/assignments/${b.body.assignment.id}`)).status).toBe(409);
  });

  it('admin can delete users but not themselves; records they made remain', async () => {
    const u = await admin.post('/api/users', { email: 'temp@test.local', name: 'Temp', role: 'editor', password: 'temp-password-123' });
    expect((await editor.del(`/api/users/${u.body.user.id}`)).status).toBe(403);
    expect((await admin.del(`/api/users/${u.body.user.id}`)).status).toBe(200);
    const me = (await admin.get('/api/auth/me')).body.user;
    expect((await admin.del(`/api/users/${me.id}`)).status).toBe(400);
    // deleting the editor who issued items keeps the assignments
    const ed = (await admin.get('/api/users')).body.users.find((x: { email: string }) => x.email === 'editor@test.local');
    const before = (await viewer.get('/api/assignments?status=all')).body.assignments.length;
    expect((await admin.del(`/api/users/${ed.id}`)).status).toBe(200);
    expect((await viewer.get('/api/assignments?status=all')).body.assignments.length).toBe(before);
    expect((await editor.get('/api/items')).status).toBe(401);
  });

  it('people and locations can be deleted only when unused', async () => {
    const p = (await admin.post('/api/people', { name: 'Shortterm' })).body.person;
    expect(p.total_assignments).toBe(0);
    expect((await admin.del(`/api/people/${p.id}`)).status).toBe(200);
    expect((await admin.del(`/api/people/${rahul}`)).status).toBe(409);
    const l = (await admin.post('/api/locations', { room: 'Attic' })).body.location;
    expect((await admin.del(`/api/locations/${l.id}`)).status).toBe(200);
    expect((await admin.del(`/api/locations/${locationId}`)).status).toBe(409);
  });
});

describe('owner (dev) role', () => {
  let owner: Awaited<ReturnType<typeof login>>;
  let devId: number;

  it('is seeded like an env-managed account and has full access', async () => {
    const hash = await (await import('../src/server/auth.js')).hashPassword(PASSWORD);
    await db.query("INSERT INTO users (email, name, role, password_hash) VALUES ('owner@test.local', 'Owner', 'dev', $1)", [hash]);
    devId = (await db.query<{ id: number }>("SELECT id FROM users WHERE email = 'owner@test.local'")).rows[0].id;
    owner = await login(app, 'owner@test.local');
    // dev can reach admin-only endpoints
    expect((await owner.get('/api/users')).status).toBe(200);
    const loc = await owner.post('/api/locations', { room: 'Vault' });
    expect(loc.status).toBe(201);
  });

  it('is hidden from the admin Users list but visible to itself', async () => {
    const adminList = (await admin.get('/api/users')).body.users as { role: string }[];
    expect(adminList.some((u) => u.role === 'dev')).toBe(false);
    const ownerList = (await owner.get('/api/users')).body.users as { role: string }[];
    expect(ownerList.some((u) => u.role === 'dev')).toBe(true);
  });

  it('cannot be seen, changed or deleted by an admin (stays hidden as 404)', async () => {
    expect((await admin.patch(`/api/users/${devId}`, { active: false })).status).toBe(404);
    expect((await admin.del(`/api/users/${devId}`)).status).toBe(404);
  });

  it('cannot be created or assigned through the app', async () => {
    const r = await admin.post('/api/users', { email: 'x@test.local', name: 'X', role: 'dev', password: 'a-long-password-1' });
    expect(r.status).toBe(400);
    const anyUser = (await admin.get('/api/users')).body.users[0];
    expect((await admin.patch(`/api/users/${anyUser.id}`, { role: 'dev' })).status).toBe(400);
  });
});

describe('recipients (people + users merged)', () => {
  it('lists People and active Users together, but never the owner', async () => {
    const r = await admin.get('/api/assignments/recipients');
    expect(r.status).toBe(200);
    const recs = r.body.recipients as { name: string; grp: string; detail: string }[];
    expect(recs.some((x) => x.name === 'Rahul' && x.grp === 'People')).toBe(true);
    expect(recs.some((x) => x.grp === 'Users')).toBe(true);
    expect(recs.some((x) => x.detail === 'dev')).toBe(false);
    expect(recs.some((x) => x.name === 'Owner')).toBe(false);
  });

  it('issuing to a user token promotes that user to a person', async () => {
    const item = (await createItem(admin, { category: 'HW', name: 'Allen key set', qty_total: 2 })).body.item as Item;
    const users = (await admin.get('/api/users')).body.users as { id: number; email: string }[];
    const viewerUser = users.find((u) => u.email === 'viewer@test.local')!;
    const r = await admin.post('/api/assignments', { item_id: item.id, recipient: `u:${viewerUser.id}`, qty: 1 });
    expect(r.status).toBe(201);
    expect(r.body.item.assigned_to).toContain('viewer');
    const recs = (await admin.get('/api/assignments/recipients')).body.recipients as { name: string; grp: string }[];
    const match = recs.filter((x) => x.name === 'viewer');
    expect(match).toHaveLength(1);
    expect(match[0].grp).toBe('People');
  });

  it('a viewer cannot list recipients', async () => {
    expect((await viewer.get('/api/assignments/recipients')).status).toBe(403);
  });
});
