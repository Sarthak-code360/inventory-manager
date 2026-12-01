import { Router } from 'express';
import type { User } from '../../shared/types.js';
import { getDb } from '../db/index.js';
import { USER_COLUMNS, audit, destroyUserSessions, hashPassword, requireRole } from '../auth.js';
import { badRequest, notFound } from '../errors.js';
import { createUserSchema, parseId, updateUserSchema } from '../validation.js';

export const usersRouter = Router();
usersRouter.use(requireRole('admin'));

usersRouter.get('/', async (req, res) => {
  // The owner account is never listed to admins.
  const hideOwner = req.user!.role !== 'dev' ? "WHERE u.role <> 'dev'" : '';
  const { rows } = await getDb().query<User>(`SELECT ${USER_COLUMNS} FROM users u ${hideOwner} ORDER BY u.active DESC, lower(u.name)`);
  res.json({ users: rows });
});

usersRouter.post('/', async (req, res) => {
  const body = createUserSchema.parse(req.body);
  const hash = await hashPassword(body.password);
  const user = await getDb().tx(async (q) => {
    const { rows } = await q.query<User>(
      `INSERT INTO users (email, name, role, password_hash, must_change_password)
       VALUES ($1, $2, $3, $4, TRUE) RETURNING id`,
      [body.email, body.name, body.role, hash],
    );
    await audit(q, req, 'create', 'user', rows[0].id, { email: body.email, role: body.role });
    return (await q.query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1`, [rows[0].id])).rows[0];
  });
  res.status(201).json({ user });
});

usersRouter.patch('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  const body = updateUserSchema.parse(req.body);
  const isSelf = id === req.user!.id;
  if (isSelf && (body.role && body.role !== 'admin')) throw badRequest('You cannot remove your own admin role');
  if (isSelf && body.active === false) throw badRequest('You cannot deactivate your own account');

  const user = await getDb().tx(async (q) => {
    const cur = await q.query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1 FOR UPDATE`, [id]);
    if (!cur.rows[0] || (cur.rows[0].role === 'dev' && req.user!.role !== 'dev')) throw notFound('User not found');
    if (cur.rows[0].role === 'dev') throw badRequest('Owner accounts are managed in configuration, not here');
    const sets: string[] = [];
    const params: unknown[] = [];
    const add = (col: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };
    if (body.name !== undefined) add('name', body.name);
    if (body.role !== undefined) add('role', body.role);
    if (body.active !== undefined) add('active', body.active);
    if (body.password !== undefined) {
      add('password_hash', await hashPassword(body.password));
      add('must_change_password', true);
    }
    if (!sets.length) throw badRequest('Nothing to update');
    params.push(id);
    await q.query(`UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length}`, params);
    // Never leave the system without an active admin.
    const admins = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE role IN ('admin','dev') AND active");
    if (admins.rows[0].n < 1) throw badRequest('At least one active admin is required');
    await audit(q, req, 'update', 'user', id, { ...body, password: body.password ? '(reset)' : undefined });
    return (await q.query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1`, [id])).rows[0];
  });
  // Role changes, deactivation and password resets take effect immediately.
  if (body.password !== undefined || body.active === false || body.role !== undefined) {
    await destroyUserSessions(id, isSelf ? req : undefined);
  }
  res.json({ user });
});

/** Delete a user account (admin). What they recorded stays; only the "by" name is cleared. */
usersRouter.delete('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (id === req.user!.id) throw badRequest('You cannot delete your own account');
  await getDb().tx(async (q) => {
    const cur = await q.query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1 FOR UPDATE`, [id]);
    if (!cur.rows[0] || (cur.rows[0].role === 'dev' && req.user!.role !== 'dev')) throw notFound('User not found');
    if (cur.rows[0].role === 'dev') throw badRequest('Owner accounts are managed in configuration, not here');
    await q.query('DELETE FROM users WHERE id = $1', [id]);
    const admins = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE role IN ('admin','dev') AND active");
    if (admins.rows[0].n < 1) throw badRequest('At least one active admin is required');
    await audit(q, req, 'delete', 'user', id, { email: cur.rows[0].email, name: cur.rows[0].name });
  });
  res.json({ ok: true });
});
