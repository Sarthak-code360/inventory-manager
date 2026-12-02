import { Router } from 'express';
import type { Location, Person } from '../../shared/types.js';
import { getDb, type Queryable } from '../db/index.js';
import { LOCATION_LABEL } from '../db/queries.js';
import { audit, requireAuth, requireRole } from '../auth.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { locationSchema, parseId, personSchema } from '../validation.js';

export const listsRouter = Router();
listsRouter.use(requireAuth);

// ---------- Locations ----------
const LOCATION_SELECT = `
SELECT l.id, l.room, l.rack, l.shelf, l.bin, ${LOCATION_LABEL('l')} AS label, l.active,
  (SELECT count(*)::int FROM items i WHERE i.location_id = l.id AND i.archived_at IS NULL) AS item_count
FROM locations l`;

async function getLocation(q: Queryable, id: number) {
  const { rows } = await q.query<Location>(`${LOCATION_SELECT} WHERE l.id = $1`, [id]);
  if (!rows[0]) throw notFound('Location not found');
  return rows[0];
}

listsRouter.get('/locations', async (_req, res) => {
  const { rows } = await getDb().query<Location>(
    `${LOCATION_SELECT} ORDER BY lower(l.room), lower(l.rack), lower(l.shelf), lower(l.bin)`,
  );
  res.json({ locations: rows });
});

listsRouter.post('/locations', requireRole('editor'), async (req, res) => {
  const b = locationSchema.parse(req.body);
  const location = await getDb().tx(async (q) => {
    const { rows } = await q.query<{ id: number }>(
      'INSERT INTO locations (room, rack, shelf, bin, active) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [b.room, b.rack, b.shelf, b.bin, b.active],
    );
    await audit(q, req, 'create', 'location', rows[0].id, b);
    return getLocation(q, rows[0].id);
  });
  res.status(201).json({ location });
});

listsRouter.patch('/locations/:id', requireRole('editor'), async (req, res) => {
  const id = parseId(req.params.id);
  const b = locationSchema.partial().parse(req.body);
  const location = await getDb().tx(async (q) => {
    const cur = await getLocation(q, id);
    const n = { ...cur, ...b };
    await q.query('UPDATE locations SET room = $1, rack = $2, shelf = $3, bin = $4, active = $5 WHERE id = $6', [
      n.room,
      n.rack,
      n.shelf,
      n.bin,
      n.active,
      id,
    ]);
    await audit(q, req, 'update', 'location', id, b);
    return getLocation(q, id);
  });
  res.json({ location });
});

listsRouter.delete('/locations/:id', requireRole('admin'), async (req, res) => {
  const id = parseId(req.params.id);
  await getDb().tx(async (q) => {
    await getLocation(q, id);
    const used = await q.query<{ n: number }>('SELECT count(*)::int AS n FROM items WHERE location_id = $1', [id]);
    if (used.rows[0].n > 0) throw conflict('This location is used by items (including archived ones). Deactivate it instead.');
    await q.query('DELETE FROM locations WHERE id = $1', [id]);
    await audit(q, req, 'delete', 'location', id);
  });
  res.json({ ok: true });
});

// ---------- People ----------
const PERSON_SELECT = `
SELECT p.id, p.name, p.email, p.active,
  (SELECT count(*)::int FROM assignments a WHERE a.person_id = p.id AND a.returned_at IS NULL) AS open_assignments,
  (SELECT count(*)::int FROM assignments a WHERE a.person_id = p.id) AS total_assignments
FROM people p`;

async function getPerson(q: Queryable, id: number) {
  const { rows } = await q.query<Person>(`${PERSON_SELECT} WHERE p.id = $1`, [id]);
  if (!rows[0]) throw notFound('Person not found');
  return rows[0];
}

listsRouter.get('/people', async (_req, res) => {
  const { rows } = await getDb().query<Person>(`${PERSON_SELECT} ORDER BY lower(p.name)`);
  res.json({ people: rows });
});

listsRouter.post('/people', requireRole('editor'), async (req, res) => {
  const b = personSchema.parse(req.body);
  const person = await getDb().tx(async (q) => {
    const { rows } = await q.query<{ id: number }>(
      'INSERT INTO people (name, email, active) VALUES ($1, $2, $3) RETURNING id',
      [b.name, b.email, b.active],
    );
    await audit(q, req, 'create', 'person', rows[0].id, b);
    return getPerson(q, rows[0].id);
  });
  res.status(201).json({ person });
});

listsRouter.patch('/people/:id', requireRole('editor'), async (req, res) => {
  const id = parseId(req.params.id);
  const b = personSchema.partial().parse(req.body);
  const person = await getDb().tx(async (q) => {
    const cur = await getPerson(q, id);
    if (b.active === false && cur.open_assignments > 0) {
      throw badRequest(`${cur.name} still holds items. Record the returns before deactivating.`);
    }
    const n = { ...cur, ...b };
    await q.query('UPDATE people SET name = $1, email = $2, active = $3 WHERE id = $4', [n.name, n.email, n.active, id]);
    await audit(q, req, 'update', 'person', id, b);
    return getPerson(q, id);
  });
  res.json({ person });
});

listsRouter.delete('/people/:id', requireRole('admin'), async (req, res) => {
  const id = parseId(req.params.id);
  await getDb().tx(async (q) => {
    await getPerson(q, id);
    const used = await q.query<{ n: number }>('SELECT count(*)::int AS n FROM assignments WHERE person_id = $1', [id]);
    if (used.rows[0].n > 0) throw conflict('This person has assignment history, so they can only be deactivated (their history is kept).');
    await q.query('DELETE FROM people WHERE id = $1', [id]);
    await audit(q, req, 'delete', 'person', id);
  });
  res.json({ ok: true });
});
