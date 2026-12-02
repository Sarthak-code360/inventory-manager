import { z } from 'zod';
import { CATEGORIES, ROLES, STOCK_ACTIONS } from '../shared/types.js';
import { badRequest } from './errors.js';

const trimmed = (max: number) => z.string().trim().max(max, `must be at most ${max} characters`);
const requiredText = (max: number) => trimmed(max).min(1, 'is required');

/**
 * Free-text location written as "Room / Rack / Shelf / Bin" (Rack, Shelf and Bin optional).
 * Parsed into parts so the same place typed twice maps to the same location.
 */
export const locationText = z
  .string()
  .trim()
  .min(1, 'Location is required')
  .max(330)
  .transform((v, ctx) => {
    const parts = v.split('/').map((p) => p.trim().replace(/\s+/g, ' ')).filter(Boolean);
    if (!parts.length) {
      ctx.addIssue({ code: 'custom', message: 'Location is required' });
      return z.NEVER;
    }
    if (parts.length > 4) {
      ctx.addIssue({ code: 'custom', message: 'Use at most 4 parts: Room / Rack / Shelf / Bin' });
      return z.NEVER;
    }
    if (parts.some((p) => p.length > 80)) {
      ctx.addIssue({ code: 'custom', message: 'Each part must be at most 80 characters' });
      return z.NEVER;
    }
    const [room, rack = '', shelf = '', bin = ''] = parts;
    return { room, rack, shelf, bin };
  });

export const httpsUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => {
    if (!v.startsWith('https://') || /\s/.test(v)) return false;
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
    } catch {
      return false;
    }
  }, 'must be a full link starting with https://');

const wholeNumber = (label: string) =>
  z.coerce
    .number({ message: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(0, `${label} cannot be negative`)
    .max(1_000_000, `${label} is too large`);

const boolish = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0', 'on', ''])])
  .transform((v) => v === true || v === 'true' || v === '1' || v === 'on');

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date (YYYY-MM-DD)')
  .refine((v) => !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().startsWith(v), 'is not a valid date');

export const createItemSchema = z
  .object({
    category: z.enum(CATEGORIES),
    name: requiredText(200),
    location: locationText,
    vendor_name: trimmed(200).default(''),
    procurement_url: httpsUrl,
    qty_total: wholeNumber('Total'),
    qty_not_working: wholeNumber('Not working').default(0),
    is_consumable: boolish.default(false),
    notes: trimmed(2000).default(''),
  })
  .refine((v) => v.qty_not_working <= v.qty_total, {
    message: 'Not working cannot be more than Total',
    path: ['qty_not_working'],
  });

export const updateItemSchema = z
  .object({
    name: requiredText(200),
    location: locationText,
    vendor_name: trimmed(200),
    procurement_url: z.union([z.literal(''), httpsUrl]).transform((v) => v || null),
    is_consumable: boolish,
    notes: trimmed(2000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const stockSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.enum(STOCK_ACTIONS.filter((a) => a !== 'correct') as [string, ...string[]]),
    qty: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(1_000_000),
    note: trimmed(500).default(''),
  }),
  z.object({
    action: z.literal('correct'),
    qty_total: wholeNumber('Total'),
    qty_not_working: wholeNumber('Not working'),
    note: requiredText(500),
  }),
]);

export const issueSchema = z
  .object({
    item_id: z.coerce.number().int().positive(),
    // Either a person id (existing path) or a recipient token "p:<id>" (person) / "u:<id>" (sign-in user).
    person_id: z.coerce.number().int().positive().optional(),
    recipient: z
      .string()
      .trim()
      .regex(/^[pu]:[0-9]{1,9}$/, 'Pick a person')
      .optional(),
    qty: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(1_000_000),
    issued_at: isoDate.optional(),
    note: trimmed(500).default(''),
  })
  .refine((v) => v.person_id || v.recipient, { message: 'Pick a person', path: ['recipient'] });

export const returnSchema = z.object({
  returned_at: isoDate.optional(),
  broken_qty: z.coerce.number().int().min(0).default(0),
  note: trimmed(500).default(''),
});

export const locationSchema = z.object({
  room: requiredText(80),
  rack: trimmed(80).default(''),
  shelf: trimmed(80).default(''),
  bin: trimmed(80).default(''),
  active: z.boolean().default(true),
});

export const personSchema = z.object({
  name: requiredText(120),
  email: z.union([z.literal(''), z.string().trim().email().max(254)]).default(''),
  active: z.boolean().default(true),
});

export const password = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(200, 'Password is too long');

export const loginSchema = z.object({
  email: z.string().trim().max(254),
  password: z.string().max(200),
});

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: requiredText(120),
  role: z.enum(ROLES),
  password,
});

export const updateUserSchema = z
  .object({
    name: requiredText(120),
    role: z.enum(ROLES),
    active: z.boolean(),
    password,
  })
  .partial();

export const changePasswordSchema = z.object({
  current_password: z.string().max(200),
  new_password: password,
});

export function parseId(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) throw badRequest('Invalid id');
  return n;
}

/** Today's date in the server's timezone as YYYY-MM-DD. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Latest acceptable date for issue/return: tomorrow, to tolerate client/server timezone skew. */
export function maxDate(): string {
  const d = new Date(Date.now() + 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
