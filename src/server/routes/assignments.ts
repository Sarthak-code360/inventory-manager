import { Router } from 'express';
import type { Assignment } from '../../shared/types.js';
import { getDb, type Queryable } from '../db/index.js';
import { getItem, lockItem, recordStockEvent } from '../db/queries.js';
import { audit, requireAuth, requireRole } from '../auth.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { issueSchema, maxDate, parseId, returnSchema, today } from '../validation.js';

export const assignmentsRouter = Router();
assignmentsRouter.use(requireAuth);

export const ASSIGNMENT_SELECT = `
SELECT a.id, a.item_id, i.item_code, i.name AS item_name, i.category, a.person_id, p.name AS person_name,
  a.qty, a.issued_at::text AS issued_at, a.returned_at::text AS returned_at, a.returned_broken,
  a.note, a.return_note, ui.name AS issued_by_name, ur.name AS returned_by_name
FROM assignments a
JOIN items i ON i.id = a.item_id
JOIN people p ON p.id = a.person_id
LEFT JOIN users ui ON ui.id = a.issued_by
LEFT JOIN users ur ON ur.id = a.returned_by`;

async function getAssignment(q: Queryable, id: number) {
  const { rows } = await q.query<Assignment>(`${ASSIGNMENT_SELECT} WHERE a.id = $1`, [id]);
  if (!rows[0]) throw notFound('Assignment not found');
  return rows[0];
}

/**
 * Everyone an item can be issued to: the People list plus active sign-in Users (editors/viewers/
 * admins), merged. The owner account is never included. A user whose name already matches a person
 * is shown once (as the person).
 */
assignmentsRouter.get('/recipients', requireRole('editor'), async (_req, res) => {
  const { rows } = await getDb().query<{ token: string; name: string; grp: string; detail: string }>(
    `SELECT token, name, grp, detail FROM (
       SELECT 'p:' || p.id AS token, p.name AS name, 'People' AS grp, '' AS detail
         FROM people p WHERE p.active
       UNION ALL
       SELECT 'u:' || u.id, u.name, 'Users', u.role
         FROM users u
        WHERE u.active AND u.role <> 'dev'
          AND NOT EXISTS (SELECT 1 FROM people p WHERE p.active AND lower(p.name) = lower(u.name))
     ) r ORDER BY grp, lower(name)`,
  );
  res.json({ recipients: rows });
});

/** Resolves a recipient token to a people.id, creating/reactivating a person for a user if needed. */
async function resolveRecipient(q: Queryable, token: string): Promise<{ id: number; name: string }> {
  const [kind, idStr] = token.split(':');
  const id = Number(idStr);
  if (kind === 'p') {
    const r = await q.query<{ name: string; active: boolean }>('SELECT name, active FROM people WHERE id = $1', [id]);
    if (!r.rows[0]) throw badRequest('Pick a person from the list', { recipient: 'Unknown person' });
    if (!r.rows[0].active) throw badRequest(`${r.rows[0].name} is no longer active`, { recipient: 'Inactive' });
    return { id, name: r.rows[0].name };
  }
  const u = await q.query<{ name: string; active: boolean; role: string }>('SELECT name, active, role FROM users WHERE id = $1', [id]);
  if (!u.rows[0] || u.rows[0].role === 'dev') throw badRequest('Pick a person from the list', { recipient: 'Unknown person' });
  if (!u.rows[0].active) throw badRequest(`${u.rows[0].name} is no longer active`, { recipient: 'Inactive' });
  const existing = await q.query<{ id: number }>('SELECT id FROM people WHERE lower(name) = lower($1)', [u.rows[0].name]);
  if (existing.rows[0]) {
    await q.query('UPDATE people SET active = TRUE WHERE id = $1', [existing.rows[0].id]);
    return { id: existing.rows[0].id, name: u.rows[0].name };
  }
  const ins = await q.query<{ id: number }>('INSERT INTO people (name) VALUES ($1) RETURNING id', [u.rows[0].name]);
  return { id: ins.rows[0].id, name: u.rows[0].name };
}

assignmentsRouter.get('/', async (req, res) => {
  const where: string[] = [];
  const params: unknown[] = [];
  const status = String(req.query.status ?? 'all');
  if (status === 'open') where.push('a.returned_at IS NULL');
  else if (status === 'returned') where.push('a.returned_at IS NOT NULL');
  else if (status !== 'all') throw badRequest('status must be open, returned or all');
  if (req.query.person_id) {
    params.push(parseId(req.query.person_id));
    where.push(`a.person_id = $${params.length}`);
  }
  if (req.query.item_id) {
    params.push(parseId(req.query.item_id));
    where.push(`a.item_id = $${params.length}`);
  }
  const { rows } = await getDb().query<Assignment>(
    `${ASSIGNMENT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY a.returned_at IS NULL DESC, a.issued_at DESC, a.id DESC LIMIT 10000`,
    params,
  );
  res.json({ assignments: rows });
});

/** Issue units of an item to a person. Blocks issuing more than is available (validation rule 2). */
assignmentsRouter.post('/', requireRole('editor'), async (req, res) => {
  const b = issueSchema.parse(req.body);
  const issuedAt = b.issued_at ?? today();
  if (issuedAt > maxDate()) throw badRequest('Date issued cannot be in the future', { issued_at: 'Future date' });

  const result = await getDb().tx(async (q) => {
    const item = await lockItem(q, b.item_id);
    if (item.archived_at) throw conflict('Archived items cannot be issued');
    if (item.is_consumable) {
      throw conflict('Consumables are not issued and returned. Ask the inventory owner to record them as used up.');
    }
    const recipient = await resolveRecipient(q, b.recipient ?? `p:${b.person_id}`);
    if (b.qty > item.available) {
      throw badRequest(
        item.available === 0
          ? `No units of ${item.name} are available`
          : `Only ${item.available} unit(s) of ${item.name} are available`,
        { qty: `Max ${item.available}` },
      );
    }
    const { rows } = await q.query<{ id: number }>(
      `INSERT INTO assignments (item_id, person_id, qty, issued_at, note, issued_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [b.item_id, recipient.id, b.qty, issuedAt, b.note, req.user!.id],
    );
    await recordStockEvent(q, {
      item_id: b.item_id,
      kind: 'issue',
      delta_in_use: b.qty,
      note: `To ${recipient.name}${b.note ? ' - ' + b.note : ''}`,
      assignment_id: rows[0].id,
      user_id: req.user!.id,
    });
    await audit(q, req, 'issue', 'assignment', rows[0].id, { item: item.item_code, person: recipient.name, qty: b.qty });
    return { assignment: await getAssignment(q, rows[0].id), item: await getItem(q, b.item_id) };
  });
  res.status(201).json(result);
});

/** Record a return. Broken units returned go to Not working; Available is unchanged for them. */
assignmentsRouter.post('/:id/return', requireRole('editor'), async (req, res) => {
  const id = parseId(req.params.id);
  const b = returnSchema.parse(req.body);
  const returnedAt = b.returned_at ?? today();
  if (returnedAt > maxDate()) throw badRequest('Date returned cannot be in the future', { returned_at: 'Future date' });

  const result = await getDb().tx(async (q) => {
    const peek = await getAssignment(q, id);
    // Lock order: item first, then assignment - same as issuing - so the two cannot deadlock.
    const item = await lockItem(q, peek.item_id);
    const { rows } = await q.query<{ qty: number; issued_at: string; returned_at: string | null }>(
      'SELECT qty, issued_at::text AS issued_at, returned_at::text AS returned_at FROM assignments WHERE id = $1 FOR UPDATE',
      [id],
    );
    const a = rows[0];
    if (a.returned_at) throw conflict('This assignment has already been returned');
    if (returnedAt < a.issued_at) {
      throw badRequest(`Date returned must be on or after Date issued (${a.issued_at})`, { returned_at: 'Before issue date' });
    }
    if (b.broken_qty > a.qty) throw badRequest(`Broken units cannot be more than the ${a.qty} returned`, { broken_qty: 'Too many' });

    await q.query(
      'UPDATE assignments SET returned_at = $1, returned_broken = $2, return_note = $3, returned_by = $4 WHERE id = $5',
      [returnedAt, b.broken_qty, b.note, req.user!.id, id],
    );
    if (b.broken_qty > 0) {
      await q.query('UPDATE items SET qty_not_working = qty_not_working + $1, updated_at = now(), updated_by = $2 WHERE id = $3', [
        b.broken_qty,
        req.user!.id,
        item.id,
      ]);
    }
    await recordStockEvent(q, {
      item_id: item.id,
      kind: b.broken_qty > 0 ? 'return_broken' : 'return',
      delta_in_use: -a.qty,
      delta_not_working: b.broken_qty,
      note: `From ${peek.person_name}${b.broken_qty ? ` (${b.broken_qty} not working)` : ''}${b.note ? ' - ' + b.note : ''}`,
      assignment_id: id,
      user_id: req.user!.id,
    });
    await audit(q, req, 'return', 'assignment', id, { item: item.item_code, broken: b.broken_qty });
    return { assignment: await getAssignment(q, id), item: await getItem(q, item.id) };
  });
  res.json(result);
});

/** Delete an open assignment recorded by mistake (admin). Units go back to Available. */
assignmentsRouter.delete('/:id', requireRole('admin'), async (req, res) => {
  const id = parseId(req.params.id);
  const result = await getDb().tx(async (q) => {
    const peek = await getAssignment(q, id);
    const item = await lockItem(q, peek.item_id);
    const { rows } = await q.query<{ returned_at: string | null }>(
      'SELECT returned_at::text AS returned_at FROM assignments WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (rows[0].returned_at) throw conflict('Returned records are kept as history and cannot be deleted');
    await q.query('DELETE FROM assignments WHERE id = $1', [id]);
    await recordStockEvent(q, {
      item_id: item.id,
      kind: 'issue_deleted',
      delta_in_use: -peek.qty,
      note: `Deleted issue of ${peek.qty} to ${peek.person_name} (entered by mistake)`,
      user_id: req.user!.id,
    });
    await audit(q, req, 'delete', 'assignment', id, { item: item.item_code, person: peek.person_name, qty: peek.qty });
    return { item: await getItem(q, item.id) };
  });
  res.json(result);
});
