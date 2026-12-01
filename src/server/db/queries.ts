import type { Item } from '../../shared/types.js';
import type { Queryable } from './index.js';
import { notFound } from '../errors.js';

export const LOCATION_LABEL = (alias: string) =>
  `concat_ws(' / ', ${alias}.room, NULLIF(${alias}.rack, ''), NULLIF(${alias}.shelf, ''), NULLIF(${alias}.bin, ''))`;

/** Every item column the sheets show, with In use / Assigned to / Available calculated from the log. */
export const ITEM_SELECT = `
WITH holders AS (
  SELECT a.item_id, p.id AS person_id, p.name, SUM(a.qty)::int AS qty
  FROM assignments a JOIN people p ON p.id = a.person_id
  WHERE a.returned_at IS NULL
  GROUP BY a.item_id, p.id, p.name
), agg AS (
  SELECT item_id,
    SUM(qty)::int AS in_use,
    string_agg(name || ' (' || qty || ')', ', ' ORDER BY lower(name)) AS assigned_to,
    json_agg(json_build_object('person_id', person_id, 'name', name, 'qty', qty) ORDER BY lower(name)) AS holders
  FROM holders GROUP BY item_id
)
SELECT i.id, i.item_code, i.category, i.name, i.image_id::text AS image_id, i.location_id,
  CASE WHEN l.id IS NULL THEN NULL ELSE ${LOCATION_LABEL('l')} END AS location_label,
  i.vendor_name, i.procurement_url, i.qty_total,
  COALESCE(agg.in_use, 0)::int AS qty_in_use,
  COALESCE(agg.assigned_to, '') AS assigned_to,
  COALESCE(agg.holders, '[]'::json) AS holders,
  i.qty_not_working,
  (i.qty_total - COALESCE(agg.in_use, 0) - i.qty_not_working)::int AS qty_available,
  i.is_consumable, i.notes, i.archived_at, i.created_at, i.updated_at
FROM items i
LEFT JOIN agg ON agg.item_id = i.id
LEFT JOIN locations l ON l.id = i.location_id`;

type ItemRow = Omit<Item, 'missing_fields' | 'holders'> & { holders: unknown };

export function toItem(row: ItemRow): Item {
  const holders = typeof row.holders === 'string' ? JSON.parse(row.holders) : row.holders;
  const missing: string[] = [];
  if (!row.name?.trim()) missing.push('Item name');
  if (!row.image_id) missing.push('Image');
  if (!row.location_id) missing.push('Location');
  if (!row.procurement_url) missing.push('Procurement link');
  return { ...row, holders: Array.isArray(holders) ? holders : [], missing_fields: missing };
}

export async function getItem(q: Queryable, id: number): Promise<Item> {
  const { rows } = await q.query<ItemRow>(`${ITEM_SELECT} WHERE i.id = $1`, [id]);
  if (!rows[0]) throw notFound('Item not found');
  return toItem(rows[0]);
}

export async function listItems(
  q: Queryable,
  opts: { category?: string; includeArchived?: boolean } = {},
): Promise<Item[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.category) {
    params.push(opts.category);
    where.push(`i.category = $${params.length}`);
  }
  if (!opts.includeArchived) where.push('i.archived_at IS NULL');
  const sql = `${ITEM_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.item_code`;
  const { rows } = await q.query<ItemRow>(sql, params);
  return rows.map(toItem);
}

/**
 * Locks the item row for the rest of the transaction and returns its current quantities.
 * All quantity-changing operations go through this so concurrent edits cannot oversubscribe stock.
 */
export async function lockItem(q: Queryable, id: number) {
  const { rows } = await q.query<{
    id: number;
    item_code: string;
    name: string;
    qty_total: number;
    qty_not_working: number;
    is_consumable: boolean;
    archived_at: string | null;
  }>(
    'SELECT id, item_code, name, qty_total, qty_not_working, is_consumable, archived_at FROM items WHERE id = $1 FOR UPDATE',
    [id],
  );
  const item = rows[0];
  if (!item) throw notFound('Item not found');
  const inUse = await q.query<{ in_use: number }>(
    'SELECT COALESCE(SUM(qty), 0)::int AS in_use FROM assignments WHERE item_id = $1 AND returned_at IS NULL',
    [id],
  );
  const in_use = inUse.rows[0].in_use;
  return { ...item, in_use, available: item.qty_total - in_use - item.qty_not_working };
}

export async function recordStockEvent(
  q: Queryable,
  e: {
    item_id: number;
    kind: string;
    delta_total?: number;
    delta_not_working?: number;
    delta_in_use?: number;
    note?: string;
    assignment_id?: number | null;
    user_id: number | null;
  },
) {
  await q.query(
    `INSERT INTO stock_events (item_id, kind, delta_total, delta_not_working, delta_in_use,
       qty_total_after, not_working_after, note, assignment_id, user_id)
     SELECT $1, $2, $3, $4, $5, qty_total, qty_not_working, $6, $7, $8 FROM items WHERE id = $1`,
    [
      e.item_id,
      e.kind,
      e.delta_total ?? 0,
      e.delta_not_working ?? 0,
      e.delta_in_use ?? 0,
      e.note ?? '',
      e.assignment_id ?? null,
      e.user_id,
    ],
  );
}
