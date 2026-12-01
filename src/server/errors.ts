import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import multer from 'multer';
import { logger } from './logger.js';

export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = 'error',
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, fields?: Record<string, string>) => new AppError(400, msg, 'bad_request', fields);
export const notFound = (what = 'Not found') => new AppError(404, what, 'not_found');
export const conflict = (msg: string) => new AppError(409, msg, 'conflict');
export const forbidden = (msg = 'You do not have permission to do that') => new AppError(403, msg, 'forbidden');
export const unauthorized = (msg = 'Please sign in') => new AppError(401, msg, 'unauthorized');

interface PgError {
  code?: string;
  constraint?: string;
  message?: string;
}

const constraintMessages: Record<string, string> = {
  items_name_per_category_uq: 'An item with this name already exists in this category',
  users_email_uq: 'A user with this email already exists',
  people_name_uq: 'A person with this name already exists',
  locations_uq: 'This location already exists',
  items_not_working_le_total: 'Not working cannot be more than Total',
  assignments_return_after_issue: 'Date returned must be on or after Date issued',
};

function fromPg(err: PgError): AppError | null {
  if (!err || typeof err.code !== 'string' || !/^[0-9A-Z]{5}$/.test(err.code)) return null;
  const known = err.constraint ? constraintMessages[err.constraint] : undefined;
  switch (err.code) {
    case '23505':
      return conflict(known ?? 'That value already exists');
    case '23514': // check_violation (also raised by our quantity trigger)
      return badRequest(known ?? err.message ?? 'Value not allowed');
    case '23503':
      return badRequest('Referenced record does not exist or is still in use');
    case '23001':
      return conflict(err.message ?? 'Not allowed');
    case '22P02':
    case '22003':
      return badRequest('Invalid value');
    default:
      return null;
  }
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let e: AppError;
  if (err instanceof AppError) e = err;
  else if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of err.issues) {
      const key = issue.path.join('.') || '_';
      if (!fields[key]) fields[key] = issue.message;
    }
    const first = err.issues[0];
    e = badRequest(first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'Invalid input', fields);
  } else if (err instanceof multer.MulterError) {
    e = badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'Image is too large (max 15 MB)' : `Upload error: ${err.message}`);
  } else if (err?.type === 'entity.parse.failed') {
    e = badRequest('Malformed JSON body');
  } else if (err?.type === 'entity.too.large') {
    e = new AppError(413, 'Request body too large', 'too_large');
  } else {
    e = fromPg(err) ?? new AppError(500, 'Something went wrong. Please try again.', 'internal');
  }
  if (e.status >= 500) {
    logger.error('request failed', { method: req.method, path: req.path, err: err?.message, stack: err?.stack });
  }
  if (res.headersSent) return;
  res.status(e.status).json({ error: { message: e.message, code: e.code, fields: e.fields } });
};
