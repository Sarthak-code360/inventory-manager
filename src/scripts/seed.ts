/**
 * Loads demo data (locations, people, items with placeholder photos, a few assignments)
 * into an EMPTY inventory. Refuses to run if any items exist, so it can never mix with real data.
 *   npm run seed            (development)
 *   npm run seed:prod       (after npm run build)
 */
import sharp from 'sharp';
import { openDb, setDb } from '../server/db/index.js';
import { migrate } from '../server/db/migrations.js';
import { ensureAdmin } from '../server/bootstrap.js';
import { storeImage } from '../server/images.js';

const LOCATIONS = [
  ['Lab', 'Rack A', 'Shelf 1', 'Bin 1'],
  ['Lab', 'Rack A', 'Shelf 1', 'Bin 2'],
  ['Lab', 'Rack B', 'Shelf 2', 'Bin 4'],
  ['Lab', 'Bench 1', '', ''],
  ['Workshop', 'Rack C', 'Shelf 1', ''],
  ['Workshop', 'Rack C', 'Shelf 2', 'Bin 3'],
  ['Workshop', 'Printer table', '', ''],
  ['Office', 'Cabinet 1', 'Shelf 1', ''],
  ['Office', 'Open floor', '', ''],
];

const PEOPLE = ['Rahul', 'Priya', 'Aman', 'Neha', 'Vikram'];

type Seed = [cat: string, name: string, loc: number, total: number, notWorking: number, consumable: boolean, color: string];
const ITEMS: Seed[] = [
  ['ELE', 'ESP32-WROOM-32 dev board', 0, 5, 0, false, '#1f6feb'],
  ['ELE', 'BLDC motor 2212 1000KV', 1, 4, 0, false, '#8250df'],
  ['ELE', 'L298N motor driver', 1, 6, 1, false, '#cf222e'],
  ['ELE', 'Digital multimeter', 2, 3, 0, false, '#bf8700'],
  ['ELE', 'Soldering station 60W', 3, 2, 1, false, '#1a7f37'],
  ['ELE', 'Jumper wires M-M 20 cm (pack of 40)', 0, 30, 0, true, '#0969da'],
  ['HW', 'M2 × 6 mm screw', 5, 200, 0, true, '#57606a'],
  ['HW', 'M3 × 10 mm screw', 5, 300, 0, true, '#6e7781'],
  ['HW', 'M4.5 × 12 mm screw', 5, 150, 0, true, '#8c959f'],
  ['HW', 'M6 × 20 mm screw', 5, 80, 0, true, '#424a53'],
  ['HW', '608ZZ bearing', 4, 20, 0, false, '#953800'],
  ['HW', '3D printer (Ender 3 V2)', 6, 2, 1, false, '#0550ae'],
  ['HW', 'PLA filament 1 kg, white', 6, 8, 0, true, '#d0d7de'],
  ['HW', 'Flush cutters', 4, 5, 0, false, '#a40e26'],
  ['OFF', 'A4 paper (ream of 500)', 7, 20, 0, true, '#f6f8fa'],
  ['OFF', 'Whiteboard marker, black', 7, 24, 0, true, '#24292f'],
  ['OFF', 'Stapler', 7, 4, 0, false, '#cf222e'],
  ['OFF', 'Office chair', 8, 12, 1, false, '#116329'],
];

// [item index, person index, qty, days ago]
const ISSUES: [number, number, number, number][] = [
  [0, 0, 1, 12],
  [0, 1, 1, 5],
  [3, 0, 1, 30],
  [3, 1, 1, 20],
  [3, 2, 1, 2],
  [1, 3, 2, 8],
  [13, 4, 1, 3],
  [16, 2, 1, 40],
];

async function placeholder(color: string, n: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">
    <rect width="600" height="600" fill="${color}"/>
    <rect x="${120 + (n % 3) * 20}" y="160" width="360" height="280" rx="40" fill="#fff" fill-opacity="0.35"/>
    <circle cx="300" cy="300" r="${70 + (n % 4) * 10}" fill="#fff" fill-opacity="0.55"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const dateAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const db = await openDb();
  setDb(db);
  await migrate(db);
  await ensureAdmin();
  const existing = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM items');
  if (existing.rows[0].n > 0) {
    console.log('Inventory already has items - demo data NOT loaded.');
    await db.close();
    return;
  }
  const admin = (await db.query<{ id: number }>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")).rows[0].id;

  await db.tx(async (q) => {
    const locIds: number[] = [];
    for (const [room, rack, shelf, bin] of LOCATIONS) {
      const r = await q.query<{ id: number }>(
        `INSERT INTO locations (room, rack, shelf, bin) VALUES ($1, $2, $3, $4)
         ON CONFLICT (lower(room), lower(rack), lower(shelf), lower(bin)) DO UPDATE SET active = TRUE RETURNING id`,
        [room, rack, shelf, bin],
      );
      locIds.push(r.rows[0].id);
    }
    const personIds: number[] = [];
    for (const name of PEOPLE) {
      const r = await q.query<{ id: number }>(
        'INSERT INTO people (name) VALUES ($1) ON CONFLICT (lower(name)) DO UPDATE SET active = TRUE RETURNING id',
        [name],
      );
      personIds.push(r.rows[0].id);
    }
    const itemIds: number[] = [];
    for (const [n, [cat, name, loc, total, nw, consumable, color]] of ITEMS.entries()) {
      const c = await q.query<{ n: number }>(
        'UPDATE category_counters SET next_val = next_val + 1 WHERE category = $1 RETURNING next_val - 1 AS n',
        [cat],
      );
      const code = `${cat}-${String(c.rows[0].n).padStart(4, '0')}`;
      const imageId = await storeImage(q, await placeholder(color, n), admin);
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const r = await q.query<{ id: number }>(
        `INSERT INTO items (item_code, category, name, image_id, location_id, vendor_name, procurement_url,
           qty_total, qty_not_working, is_consumable, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, 'Demo Vendor', $6, $7, $8, $9, $10, $10) RETURNING id`,
        [code, cat, name, imageId, locIds[loc], `https://example.com/products/${slug}`, total, nw, consumable, admin],
      );
      itemIds.push(r.rows[0].id);
      await q.query(
        `INSERT INTO stock_events (item_id, kind, delta_total, delta_not_working, qty_total_after, not_working_after, user_id, note)
         VALUES ($1, 'create', $2, $3, $2, $3, $4, 'Demo data')`,
        [r.rows[0].id, total, nw, admin],
      );
    }
    for (const [i, p, qty, ago] of ISSUES) {
      const a = await q.query<{ id: number }>(
        'INSERT INTO assignments (item_id, person_id, qty, issued_at, issued_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [itemIds[i], personIds[p], qty, dateAgo(ago), admin],
      );
      await q.query(
        `INSERT INTO stock_events (item_id, kind, delta_in_use, qty_total_after, not_working_after, assignment_id, user_id, note)
         SELECT $1, 'issue', $2, qty_total, qty_not_working, $3, $4, $5 FROM items WHERE id = $1`,
        [itemIds[i], qty, a.rows[0].id, admin, `To ${PEOPLE[p]}`],
      );
    }
  });
  console.log(`Demo data loaded: ${LOCATIONS.length} locations, ${PEOPLE.length} people, ${ITEMS.length} items.`);
  await db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
