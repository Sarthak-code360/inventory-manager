import { Router } from 'express';
import { CATEGORIES, type Category, type StockEvent, type Assignment } from '../../shared/types.js';
import { getDb, type Queryable } from '../db/index.js';
import { getItem, listItems, lockItem, recordStockEvent } from '../db/queries.js';
import { audit, requireAuth, requireRole } from '../auth.js';
import { badRequest, conflict } from '../errors.js';
import { imageUpload, storeImage } from '../images.js';
import { createItemSchema, parseId, stockSchema, updateItemSchema } from '../validation.js';
import { ASSIGNMENT_SELECT } from './assignments.js';

export const itemsRouter = Router();
itemsRouter.use(requireAuth);

/** Finds the typed location (case-insensitive) or adds it to the Lists sheet; returns its id. */
async function resolveLocation(q: Queryable, loc: { room: string; rack: string; shelf: string; bin: string }) {
  const { rows } = await q.query<{ id: number }>(
    `INSERT INTO locations (room, rack, shelf, bin) VALUES ($1, $2, $3, $4)
     ON CONFLICT (lower(room), lower(rack), lower(shelf), lower(bin)) DO UPDATE SET active = TRUE
     RETURNING id`,
    [loc.room, loc.rack, loc.shelf, loc.bin],
  );
  return rows[0].id;
}

itemsRouter.get('/', async (req, res) => {
  const category = req.query.category;
  if (category !== undefined && !CATEGORIES.includes(category as Category)) throw badRequest('Unknown category');
  const items = await listItems(getDb(), {
    category: category as string | undefined,
    includeArchived: req.query.include_archived === '1',
  });
  res.json({ items });
});

itemsRouter.get('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  const db = getDb();
  const item = await getItem(db, id);
  const [assignments, events] = await Promise.all([
    db.query<Assignment>(`${ASSIGNMENT_SELECT} WHERE a.item_id = $1 ORDER BY a.returned_at IS NULL DESC, a.issued_at DESC, a.id DESC`, [id]),
    db.query<StockEvent>(
      `SELECT e.id, e.kind, e.delta_total, e.delta_not_working, e.delta_in_use, e.qty_total_after,
         e.not_working_after, e.note, u.name AS user_name, e.created_at
       FROM stock_events e LEFT JOIN users u ON u.id = e.user_id
       WHERE e.item_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT 200`,
      [id],
    ),
  ]);
  res.json({ item, assignments: assignments.rows, events: events.rows });
});

/** Create an item (multipart form: fields + optional "image" photo). */
itemsRouter.post('/', requireRole('editor'), imageUpload, async (req, res) => {
  const b = createItemSchema.parse(req.body);
  const item = await getDb().tx(async (q) => {
    const locationId = await resolveLocation(q, b.location);
    const counter = await q.query<{ n: number }>(
      'UPDATE category_counters SET next_val = next_val + 1 WHERE category = $1 RETURNING next_val - 1 AS n',
      [b.category],
    );
    const code = `${b.category}-${String(counter.rows[0].n).padStart(4, '0')}`;
    const imageId = req.file ? await storeImage(q, req.file.buffer, req.user!.id) : null;
    const { rows } = await q.query<{ id: number }>(
      `INSERT INTO items (item_code, category, name, image_id, location_id, vendor_name, procurement_url,
         qty_total, qty_not_working, is_consumable, notes, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12) RETURNING id`,
      [
        code,
        b.category,
        b.name,
        imageId,
        locationId,
        b.vendor_name,
        b.procurement_url,
        b.qty_total,
        b.qty_not_working,
        b.is_consumable,
        b.notes,
        req.user!.id,
      ],
    );
    const id = rows[0].id;
    await recordStockEvent(q, {
      item_id: id,
      kind: 'create',
      delta_total: b.qty_total,
      delta_not_working: b.qty_not_working,
      user_id: req.user!.id,
    });
    await audit(q, req, 'create', 'item', code, { name: b.name });
    return getItem(q, id);
  });
  res.status(201).json({ item });
});

/** Edit item details. Quantities are changed only through /stock (admin) and assignments. */
itemsRouter.patch('/:id', requireRole('editor'), async (req, res) => {
  const id = parseId(req.params.id);
  const b = updateItemSchema.parse(req.body);
  const item = await getDb().tx(async (q) => {
    const cur = await lockItem(q, id);
    if (cur.archived_at) throw conflict('Archived items cannot be edited. Restore it first.');
    if (b.procurement_url === null) throw badRequest('Procurement link is required', { procurement_url: 'Required' });
    if (b.is_consumable === true && !cur.is_consumable && cur.in_use > 0) {
      throw conflict('Record the returns of this item before marking it as a consumable');
    }
    const { location, ...rest } = b;
    const cols: Record<string, unknown> = { ...rest };
    if (location) cols.location_id = await resolveLocation(q, location);
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [k, v] of Object.entries(cols)) {
      if (v === undefined) continue;
      params.push(v);
      sets.push(`${k} = $${params.length}`);
    }
    params.push(req.user!.id, id);
    await q.query(
      `UPDATE items SET ${sets.join(', ')}, updated_at = now(), updated_by = $${params.length - 1} WHERE id = $${params.length}`,
      params,
    );
    await audit(q, req, 'update', 'item', cur.item_code, b);
    return getItem(q, id);
  });
  res.json({ item });
});

itemsRouter.put('/:id/image', requireRole('editor'), imageUpload, async (req, res) => {
  const id = parseId(req.params.id);
  if (!req.file) throw badRequest('Choose a photo to upload');
  const item = await getDb().tx(async (q) => {
    const cur = await lockItem(q, id);
    if (cur.archived_at) throw conflict('Archived items cannot be edited. Restore it first.');
    const old = await q.query<{ image_id: string | null }>('SELECT image_id::text AS image_id FROM items WHERE id = $1', [id]);
    const imageId = await storeImage(q, req.file!.buffer, req.user!.id);
    await q.query('UPDATE items SET image_id = $1, updated_at = now(), updated_by = $2 WHERE id = $3', [
      imageId,
      req.user!.id,
      id,
    ]);
    const oldId = old.rows[0]?.image_id;
    if (oldId) {
      await q.query('DELETE FROM images WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM items WHERE image_id = $1)', [oldId]);
    }
    await audit(q, req, 'update_image', 'item', cur.item_code);
    return getItem(q, id);
  });
  res.json({ item });
});

/** Quantity changes owned by the inventory owner (admin), per "How quantities change". */
itemsRouter.post('/:id/stock', requireRole('editor'), async (req, res) => {
  const id = parseId(req.params.id);
  const b = stockSchema.parse(req.body);
  const item = await getDb().tx(async (q) => {
    const cur = await lockItem(q, id);
    if (cur.archived_at) throw conflict('Archived items cannot be changed. Restore it first.');
    let dTotal = 0;
    let dNw = 0;
    if (b.action === 'correct') {
      const body = b as { qty_total: number; qty_not_working: number };
      if (body.qty_not_working + cur.in_use > body.qty_total) {
        throw badRequest(
          `Total must be at least In use (${cur.in_use}) + Not working (${body.qty_not_working}) = ${cur.in_use + body.qty_not_working}`,
        );
      }
      dTotal = body.qty_total - cur.qty_total;
      dNw = body.qty_not_working - cur.qty_not_working;
    } else {
      const n = (b as { qty: number }).qty;
      switch (b.action) {
        case 'receive':
          dTotal = n;
          break;
        case 'mark_broken':
          if (n > cur.available) throw badRequest(`Only ${cur.available} available unit(s) can be marked as not working`);
          dNw = n;
          break;
        case 'repair':
          if (n > cur.qty_not_working) throw badRequest(`Only ${cur.qty_not_working} unit(s) are marked as not working`);
          dNw = -n;
          break;
        case 'discard':
          if (n > cur.qty_not_working) throw badRequest(`Only ${cur.qty_not_working} broken unit(s) can be thrown away`);
          dNw = -n;
          dTotal = -n;
          break;
        case 'consume':
          if (n > cur.available) throw badRequest(`Only ${cur.available} unit(s) are available to use up`);
          dTotal = -n;
          break;
        default:
          throw badRequest('Unknown action');
      }
    }
    await q.query(
      `UPDATE items SET qty_total = qty_total + $1, qty_not_working = qty_not_working + $2,
         updated_at = now(), updated_by = $3 WHERE id = $4`,
      [dTotal, dNw, req.user!.id, id],
    );
    await recordStockEvent(q, {
      item_id: id,
      kind: b.action,
      delta_total: dTotal,
      delta_not_working: dNw,
      note: b.note,
      user_id: req.user!.id,
    });
    await audit(q, req, 'stock_' + b.action, 'item', cur.item_code, { delta_total: dTotal, delta_not_working: dNw, note: b.note });
    return getItem(q, id);
  });
  res.json({ item });
});

itemsRouter.post('/:id/archive', requireRole('editor'), async (req, res) => {
  const id = parseId(req.params.id);
  const item = await getDb().tx(async (q) => {
    const cur = await lockItem(q, id);
    if (cur.archived_at) throw conflict('Item is already archived');
    if (cur.in_use > 0) throw conflict(`${cur.in_use} unit(s) are still issued. Record the returns before archiving.`);
    await q.query('UPDATE items SET archived_at = now(), archived_by = $1, updated_at = now(), updated_by = $1 WHERE id = $2', [
      req.user!.id,
      id,
    ]);
    await recordStockEvent(q, { item_id: id, kind: 'archive', user_id: req.user!.id });
    await audit(q, req, 'archive', 'item', cur.item_code);
    return getItem(q, id);
  });
  res.json({ item });
});

itemsRouter.post('/:id/restore', requireRole('editor'), async (req, res) => {
  const id = parseId(req.params.id);
  const item = await getDb().tx(async (q) => {
    const cur = await lockItem(q, id);
    if (!cur.archived_at) throw conflict('Item is not archived');
    await q.query('UPDATE items SET archived_at = NULL, archived_by = NULL, updated_at = now(), updated_by = $1 WHERE id = $2', [
      req.user!.id,
      id,
    ]);
    await recordStockEvent(q, { item_id: id, kind: 'restore', user_id: req.user!.id });
    await audit(q, req, 'restore', 'item', cur.item_code);
    return getItem(q, id);
  });
  res.json({ item });
});

/**
 * Permanently delete an item (admin). Its assignment and stock history go with it, so the
 * UI recommends Archive for anything that has been issued. Its Item ID is never reused.
 */
itemsRouter.delete('/:id', requireRole('editor'), async (req, res) => {
  const id = parseId(req.params.id);
  await getDb().tx(async (q) => {
    const cur = await lockItem(q, id);
    if (cur.in_use > 0) throw conflict(`${cur.in_use} unit(s) are still issued. Record the returns before deleting.`);
    const img = await q.query<{ image_id: string | null }>('SELECT image_id::text AS image_id FROM items WHERE id = $1', [id]);
    const hist = await q.query<{ n: number }>('SELECT count(*)::int AS n FROM assignments WHERE item_id = $1', [id]);
    await q.query('DELETE FROM items WHERE id = $1', [id]);
    const imageId = img.rows[0]?.image_id;
    if (imageId) await q.query('DELETE FROM images WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM items WHERE image_id = $1)', [imageId]);
    await audit(q, req, 'delete', 'item', cur.item_code, { name: cur.name, assignments_deleted: hist.rows[0].n });
  });
  res.json({ ok: true });
});
