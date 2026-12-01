import crypto from 'node:crypto';
import multer from 'multer';
import sharp, { type OutputInfo } from 'sharp';
import { config } from './config.js';
import { badRequest } from './errors.js';
import type { Queryable } from './db/index.js';

sharp.cache(false);
sharp.concurrency(2);

/** In-memory upload of a single "image" field; the bytes are decoded and re-encoded before storage. */
export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 30, fieldSize: 10_000 },
  fileFilter: (_req, file, cb) => {
    if (!/^image\//.test(file.mimetype)) return cb(badRequest('Only image files can be uploaded'));
    cb(null, true);
  },
}).single('image');

/**
 * Decodes an uploaded photo, auto-rotates it (mobile cameras), strips all metadata
 * (including GPS), and stores a full-size and a thumbnail WebP. Returns the image id.
 */
export async function storeImage(q: Queryable, input: Buffer, userId: number | null): Promise<string> {
  let full: { data: Buffer; info: OutputInfo };
  let thumb: Buffer;
  try {
    const base = sharp(input, { failOn: 'error', limitInputPixels: 80_000_000 }).rotate();
    full = await base
      .clone()
      .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 70 })
      .toBuffer({ resolveWithObject: true });
    // 120px so the 60px thumbnail stays sharp on high-DPI screens.
    thumb = await base.clone().resize(120, 120, { fit: 'cover', position: 'attention' }).webp({ quality: 62 }).toBuffer();
  } catch {
    throw badRequest('That file is not a supported image (use JPEG, PNG, WebP, GIF or AVIF)');
  }
  const id = crypto.randomUUID();
  await q.query(
    `INSERT INTO images (id, full_data, thumb_data, mime, width, height, created_by)
     VALUES ($1, $2, $3, 'image/webp', $4, $5, $6)`,
    [id, full.data, thumb, full.info.width, full.info.height, userId],
  );
  return id;
}
