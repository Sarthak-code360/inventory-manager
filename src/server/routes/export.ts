import { Router, type Request } from 'express';
import { CATEGORY_INFO, CATEGORIES, type Assignment, type Location, type Person } from '../../shared/types.js';
import { getDb } from '../db/index.js';
import { LOCATION_LABEL, listItems } from '../db/queries.js';
import { requireAuth } from '../auth.js';
import { notFound } from '../errors.js';
import { ASSIGNMENT_SELECT } from './assignments.js';
import { buildSummary } from './summary.js';

export const exportRouter = Router();
exportRouter.use(requireAuth);

/** RFC 4180 cell, with spreadsheet formula injection neutralised. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  // BOM so Excel opens UTF-8 (names with non-ASCII characters) correctly.
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function send(req: Request, res: import('express').Response, name: string, csv: string) {
  const date = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}-${date}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(csv);
}

const ITEM_HEADER = [
  'Item ID',
  'Item name',
  'Image',
  'Location in office',
  'Vendor',
  'Procurement link',
  'Qty: Total',
  'Qty: In use',
  'Assigned to',
  'Qty: Not working',
  'Qty: Available',
  'Consumable',
  'Description',
  'Archived',
];

exportRouter.get('/:sheet', async (req, res) => {
  const sheet = req.params.sheet.replace(/\.csv$/, '');
  const base = `${req.protocol}://${req.get('host')}`;
  const category = CATEGORIES.find((c) => CATEGORY_INFO[c].slug === sheet);
  if (category) {
    const items = await listItems(getDb(), { category, includeArchived: req.query.include_archived === '1' });
    const rows = items.map((i) => [
      i.item_code,
      i.name,
      i.image_id ? `${base}/api/images/${i.image_id}/full` : '',
      i.location_label ?? '',
      i.vendor_name,
      i.procurement_url ?? '',
      i.qty_total,
      i.qty_in_use,
      i.assigned_to,
      i.qty_not_working,
      i.qty_available,
      i.is_consumable ? 'Yes' : 'No',
      i.notes,
      i.archived_at ? 'Yes' : 'No',
    ]);
    return send(req, res, CATEGORY_INFO[category].name.toLowerCase().replace(/\s+/g, '-'), toCsv(ITEM_HEADER, rows));
  }
  switch (sheet) {
    case 'assignments': {
      const { rows } = await getDb().query<Assignment>(`${ASSIGNMENT_SELECT} ORDER BY a.issued_at DESC, a.id DESC`);
      return send(
        req,
        res,
        'assignments',
        toCsv(
          ['Assignment #', 'Item ID', 'Item name', 'Person', 'Qty', 'Date issued', 'Date returned', 'Returned not working', 'Status', 'Issue note', 'Return note', 'Issued by', 'Returned by'],
          rows.map((a) => [
            a.id,
            a.item_code,
            a.item_name,
            a.person_name,
            a.qty,
            a.issued_at,
            a.returned_at ?? '',
            a.returned_at ? a.returned_broken : '',
            a.returned_at ? 'Returned' : 'Open',
            a.note,
            a.return_note,
            a.issued_by_name ?? '',
            a.returned_by_name ?? '',
          ]),
        ),
      );
    }
    case 'summary': {
      const s = await buildSummary();
      const rows: unknown[][] = s.categories.map((c) => [CATEGORY_INFO[c.category].name, c.items, c.total, c.in_use, c.not_working, c.available]);
      rows.push(['All categories', s.totals.items, s.totals.total, s.totals.in_use, s.totals.not_working, s.totals.available]);
      rows.push([]);
      rows.push(['Items with 0 available']);
      for (const i of s.zero_available) rows.push([i.item_code, i.name, i.qty_total, i.qty_in_use, i.qty_not_working, i.qty_available]);
      rows.push([]);
      rows.push(['Items with any not working']);
      for (const i of s.not_working) rows.push([i.item_code, i.name, i.qty_total, i.qty_in_use, i.qty_not_working, i.qty_available]);
      return send(req, res, 'summary', toCsv(['Category', 'Items', 'Total units', 'In use', 'Not working', 'Available'], rows));
    }
    case 'locations': {
      const { rows } = await getDb().query<Location>(
        `SELECT l.id, l.room, l.rack, l.shelf, l.bin, ${LOCATION_LABEL('l')} AS label, l.active FROM locations l ORDER BY 7 DESC, 6`,
      );
      return send(req, res, 'locations', toCsv(['Location', 'Room', 'Rack', 'Shelf', 'Bin', 'Active'], rows.map((l) => [l.label, l.room, l.rack, l.shelf, l.bin, l.active ? 'Yes' : 'No'])));
    }
    case 'people': {
      const { rows } = await getDb().query<Person>('SELECT id, name, email, active FROM people ORDER BY lower(name)');
      return send(req, res, 'people', toCsv(['Name', 'Email', 'Active'], rows.map((p) => [p.name, p.email, p.active ? 'Yes' : 'No'])));
    }
  }
  throw notFound('Unknown sheet');
});
