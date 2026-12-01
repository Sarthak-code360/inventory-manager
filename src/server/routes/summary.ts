import { Router } from 'express';
import { CATEGORIES, type CategorySummary, type Summary, type SummaryItem } from '../../shared/types.js';
import { getDb } from '../db/index.js';
import { listItems } from '../db/queries.js';
import { requireAuth } from '../auth.js';

export const summaryRouter = Router();
summaryRouter.use(requireAuth);

export async function buildSummary(): Promise<Summary> {
  // Built from the exact same rows the category sheets show, so totals always match their sums.
  const items = await listItems(getDb());
  const categories: CategorySummary[] = CATEGORIES.map((category) => {
    const rows = items.filter((i) => i.category === category);
    return {
      category,
      items: rows.length,
      total: rows.reduce((s, i) => s + i.qty_total, 0),
      in_use: rows.reduce((s, i) => s + i.qty_in_use, 0),
      not_working: rows.reduce((s, i) => s + i.qty_not_working, 0),
      available: rows.reduce((s, i) => s + i.qty_available, 0),
    };
  });
  const totals = categories.reduce(
    (t, c) => ({
      items: t.items + c.items,
      total: t.total + c.total,
      in_use: t.in_use + c.in_use,
      not_working: t.not_working + c.not_working,
      available: t.available + c.available,
    }),
    { items: 0, total: 0, in_use: 0, not_working: 0, available: 0 },
  );
  const slim = (i: (typeof items)[number]): SummaryItem => ({
    id: i.id,
    item_code: i.item_code,
    category: i.category,
    name: i.name,
    location_label: i.location_label,
    qty_total: i.qty_total,
    qty_in_use: i.qty_in_use,
    qty_not_working: i.qty_not_working,
    qty_available: i.qty_available,
  });
  return {
    categories,
    totals,
    zero_available: items.filter((i) => i.qty_available <= 0).map(slim),
    not_working: items.filter((i) => i.qty_not_working > 0).map(slim),
    incomplete: items.filter((i) => i.missing_fields.length > 0).length,
  };
}

summaryRouter.get('/', async (_req, res) => {
  res.json(await buildSummary());
});
