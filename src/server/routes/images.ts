import { Router } from 'express';
import { getDb } from '../db/index.js';
import { requireAuth } from '../auth.js';
import { notFound } from '../errors.js';

export const imagesRouter = Router();
imagesRouter.use(requireAuth);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

imagesRouter.get('/:id/:size', async (req, res) => {
  const { id, size } = req.params;
  if (!UUID.test(id) || (size !== 'thumb' && size !== 'full')) throw notFound('Image not found');
  const col = size === 'thumb' ? 'thumb_data' : 'full_data';
  const { rows } = await getDb().query<{ data: Uint8Array; mime: string }>(
    `SELECT ${col} AS data, mime FROM images WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw notFound('Image not found');
  const buf = Buffer.from(rows[0].data);
  res.setHeader('Content-Type', rows[0].mime);
  res.setHeader('Content-Length', String(buf.length));
  // Image ids are random and content never changes, so the browser can cache them for good.
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('Content-Disposition', 'inline');
  res.send(buf);
});
